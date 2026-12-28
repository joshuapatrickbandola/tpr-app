import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';

const env = { GOOGLE_CLIENT_ID: 'test-client', ALLOWED_EMAIL_DOMAIN: 'student.ateneo.edu' };
const REFUSED = 'Use your @student.ateneo.edu account.';

let app: ReturnType<typeof createApp>;
let googleKey: CryptoKey;
let otherKey: CryptoKey;

beforeAll(async () => {
  const google = await generateKeyPair('RS256');
  googleKey = google.privateKey;
  otherKey = (await generateKeyPair('RS256')).privateKey;
  const jwk = { ...(await exportJWK(google.publicKey)), kid: 'k1', alg: 'RS256' };
  app = createApp(createLocalJWKSet({ keys: [jwk] }));
});

async function start() {
  const res = await app.request('/auth/google/start', {}, env);
  const { nonce } = (await res.json()) as { nonce: string };
  return { nonce, cookie: res.headers.get('set-cookie')!.split(';')[0]! };
}

function sign(claims: JWTPayload, key = googleKey) {
  return new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).sign(key);
}

function good(nonce: string): JWTPayload {
  const now = Math.floor(Date.now() / 1000);
  return {
    iss: 'https://accounts.google.com',
    aud: 'test-client',
    sub: '1234567890',
    iat: now,
    exp: now + 3600,
    nonce,
    email: 'Sample.Tutor@student.ateneo.edu',
    email_verified: true,
    hd: 'student.ateneo.edu',
    name: 'Sample Tutor',
  };
}

function send(credential: unknown, cookie?: string) {
  return app.request(
    '/auth/google',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: JSON.stringify({ credential }),
    },
    env,
  );
}

async function signInWith(changes: JWTPayload, key?: CryptoKey) {
  const { nonce, cookie } = await start();
  return send(await sign({ ...good(nonce), ...changes }, key), cookie);
}

describe('POST /auth/google', () => {
  it('accepts a verified student account', async () => {
    const res = await signInWith({});
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ email: 'sample.tutor@student.ateneo.edu', name: 'Sample Tutor' });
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
  ])('refuses %s', async (_name, changes) => {
    const res = await signInWith(changes);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: REFUSED });
  });

  it.each<[string, JWTPayload]>([
    ['another app', { aud: 'other-client' }],
    ['another issuer', { iss: 'https://accounts.example.com' }],
    ['the past (expired)', { exp: Math.floor(Date.now() / 1000) - 60 }],
    ['another sign-in (wrong nonce)', { nonce: 'other' }],
    ['a sign-in without a nonce', { nonce: undefined }],
    ['a sign-in without an expiry', { exp: undefined }],
  ])('refuses a token from %s', async (_name, changes) => {
    expect((await signInWith(changes)).status).toBe(401);
  });

  it('refuses a token Google did not sign', async () => {
    expect((await signInWith({}, otherKey)).status).toBe(401);
  });

  it('refuses text that is not a token', async () => {
    expect((await send('nonsense', (await start()).cookie)).status).toBe(401);
  });

  it('refuses a valid token from a browser that did not start the sign-in', async () => {
    const { nonce } = await start();
    expect((await send(await sign(good(nonce)))).status).toBe(400);
  });

  it('clears the nonce after a try', async () => {
    expect((await signInWith({})).headers.get('set-cookie')).toMatch(/^tpr_nonce=;.*Max-Age=0/);
  });

  it('reports an outage as a server error when Google keys cannot be fetched', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = createApp(async () => {
      throw new TypeError('network');
    });
    const res = await broken.request(
      '/auth/google',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: 'tpr_nonce=x' },
        body: JSON.stringify({ credential: await sign(good('x')) }),
      },
      env,
    );
    expect(res.status).toBe(500);
    log.mockRestore();
  });
});

describe('GET /auth/google/start', () => {
  it('hides the nonce cookie from scripts and secures it on HTTPS', async () => {
    const res = await app.request('https://tpr.example/auth/google/start', {}, env);
    const cookie = res.headers.get('set-cookie');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Strict');
  });

  it('says what is missing when the client ID is not set', async () => {
    const res = await app.request('/auth/google/start', {}, { ...env, GOOGLE_CLIENT_ID: '' });
    expect(res.status).toBe(500);
    expect(await res.text()).toContain('GOOGLE_CLIENT_ID');
  });
});
