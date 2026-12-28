import type { JWTPayload } from 'jose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { createTestApi, env, loginCookie } from './helpers';

let api: Awaited<ReturnType<typeof createTestApi>>;
const users = async () => (await api.db.query('SELECT email, google_sub, full_name FROM users ORDER BY email')).rows;

beforeAll(async () => {
  api = await createTestApi();
});
beforeEach(() => api.db.exec('DELETE FROM users'));
afterAll(() => api.db.close());

describe('POST /api/auth/google', () => {
  it('signs in a verified student account and remembers it', async () => {
    const res = await api.signInWith({});
    expect(res.status).toBe(204);
    const me = await api.get('/me', loginCookie(res));
    expect(await me.json()).toEqual({
      email: 'sample.new@student.ateneo.edu',
      name: 'Sample New',
      versions: [],
      waiting: [],
    });
  });

  it.each<[string, JWTPayload]>([
    ['a personal Gmail', { email: 'sample@gmail.com', hd: undefined }],
    ['an @ateneo.edu address', { email: 'sample@ateneo.edu', hd: 'ateneo.edu' }],
    ['a look-alike domain', { email: 'sample@student.ateneo.edu.ph', hd: 'student.ateneo.edu.ph' }],
    ['a look-alike email with the right hd', { email: 'sample@student.ateneo.edu.example.com' }],
    ['an unverified email', { email_verified: false }],
    ['a missing email_verified', { email_verified: undefined }],
    ['a token without hd', { hd: undefined }],
    ['a token without email', { email: undefined }],
  ])('refuses %s and creates no user', async (_name, changes) => {
    const res = await api.signInWith(changes);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'Use your @student.ateneo.edu account.' });
    expect(res.headers.get('set-cookie')).not.toContain('tpr_login');
    expect(await users()).toEqual([]);
  });

  it.each<[string, JWTPayload]>([
    ['another app', { aud: 'other-client' }],
    ['another issuer', { iss: 'https://accounts.example.com' }],
    ['the past (expired)', { exp: Math.floor(Date.now() / 1000) - 60 }],
    ['another sign-in (wrong nonce)', { nonce: 'other' }],
    ['a sign-in without a nonce', { nonce: undefined }],
    ['a sign-in without an expiry', { exp: undefined }],
  ])('refuses a token from %s', async (_name, changes) => {
    expect((await api.signInWith(changes)).status).toBe(401);
    expect(await users()).toEqual([]);
  });

  it('refuses a token Google did not sign', async () => {
    expect((await api.signInWith({}, true)).status).toBe(401);
  });

  it('refuses text that is not a token', async () => {
    expect((await api.post('/auth/google', { credential: 'nonsense' }, (await api.start()).cookie)).status).toBe(401);
  });

  it('refuses a valid token from a browser that did not start the sign-in', async () => {
    const { nonce } = await api.start();
    expect((await api.post('/auth/google', { credential: await api.sign(api.claims(nonce)) })).status).toBe(400);
  });

  it('clears the nonce after a try', async () => {
    expect((await api.signInWith({})).headers.getSetCookie()).toContainEqual(expect.stringMatching(/^tpr_nonce=;.*Max-Age=0/));
  });

  it('reports an outage as a server error when Google keys cannot be fetched', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = createApp(
      async () => {
        throw new TypeError('network');
      },
      () => api.db,
    );
    const res = await broken.request(
      '/api/auth/google',
      { method: 'POST', headers: { Cookie: 'tpr_nonce=x' }, body: JSON.stringify({ credential: await api.sign(api.claims('x')) }) },
      env,
    );
    expect(res.status).toBe(500);
    log.mockRestore();
  });
});

describe('matching people', () => {
  it('claims the place ERDA prepared for an email, keeping the name ERDA typed', async () => {
    await api.db.exec(`INSERT INTO users (email, full_name) VALUES ('sample.new@student.ateneo.edu', 'Typed By Erda')`);
    expect((await api.signInWith({})).status).toBe(204);
    expect(await users()).toEqual([
      { email: 'sample.new@student.ateneo.edu', google_sub: '1234567890', full_name: 'Typed By Erda' },
    ]);
  });

  it('knows someone by their Google ID after their email changes', async () => {
    await api.signInWith({});
    await api.signInWith({ email: 'sample.renamed@student.ateneo.edu' });
    expect(await users()).toMatchObject([{ email: 'sample.renamed@student.ateneo.edu', google_sub: '1234567890' }]);
  });

  it('refuses a different Google account that reuses an email', async () => {
    await api.signInWith({});
    expect((await api.signInWith({ sub: 'someone-else' })).status).toBe(403);
    expect(await users()).toMatchObject([{ google_sub: '1234567890' }]);
  });
});

describe('staying signed in', () => {
  it('protects the cookie from scripts and other sites, and stores only its hash', async () => {
    const res = await api.signInWith({});
    const cookie = res.headers.getSetCookie().find((c) => c.startsWith('tpr_login='));
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    const { rows } = await api.db.query<{ token_hash: string }>('SELECT token_hash FROM logins');
    expect(rows).toHaveLength(1);
    expect(loginCookie(res)).not.toContain(rows[0]!.token_hash);
  });

  it('refuses a missing, made-up, expired or signed-out login', async () => {
    expect((await api.get('/me')).status).toBe(401);
    expect((await api.get('/me', 'tpr_login=made-up')).status).toBe(401);

    const expired = await api.signInAs('sample.a@student.ateneo.edu');
    await api.db.exec(`UPDATE logins SET expires_at = now() - interval '1 second'`);
    expect((await api.get('/me', expired)).status).toBe(401);

    const ended = await api.signInAs('sample.b@student.ateneo.edu');
    expect((await api.post('/auth/logout', {}, ended)).status).toBe(204);
    expect((await api.get('/me', ended)).status).toBe(401);
  });

  it('stops working at once when an account is turned off', async () => {
    const cookie = await api.signInAs('sample.a@student.ateneo.edu');
    await api.db.exec('UPDATE users SET active = false');
    expect((await api.get('/me', cookie)).status).toBe(401);
    expect((await api.signInWith({ email: 'sample.a@student.ateneo.edu', sub: 'sub-sample.a@student.ateneo.edu' })).status).toBe(403);
  });
});

describe('GET /api/auth/google/start', () => {
  it('hides the nonce cookie from scripts and secures it on HTTPS', async () => {
    const cookie = (await api.app.request('https://tpr.example/api/auth/google/start', {}, env)).headers.get('set-cookie');
    for (const part of ['HttpOnly', 'Secure', 'SameSite=Strict']) expect(cookie).toContain(part);
  });

  it.each(['GOOGLE_CLIENT_ID', 'DATABASE_URL'])('says what is missing when %s is not set', async (setting) => {
    const res = await api.app.request('/api/auth/google/start', {}, { ...env, [setting]: '' });
    expect(res.status).toBe(500);
    expect(await res.text()).toContain(setting);
  });
});
