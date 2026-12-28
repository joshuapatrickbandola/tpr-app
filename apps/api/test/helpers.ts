import { createTestDatabase } from '@tpr/db/testing';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose';
import { createApp } from '../src/app';
import type { FileStore } from '../src/files';

/** An R2 bucket in memory. */
export const bucket = new Map<string, ArrayBuffer>();
const files: FileStore = {
  put: async (key, data) => bucket.set(key, data),
  get: async (key) => {
    const data = bucket.get(key);
    return data ? { body: new Blob([data]).stream(), size: data.byteLength } : null;
  },
  delete: async (key) => void bucket.delete(key),
};

export const env = {
  FILES: files,
  GOOGLE_CLIENT_ID: 'test-client',
  DATABASE_URL: 'postgresql://test',
  ALLOWED_EMAIL_DOMAIN: 'student.ateneo.edu',
};

/** The API with pretend Google keys and a temporary database. */
export async function createTestApi() {
  const google = await generateKeyPair('RS256');
  const other = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(google.publicKey)), kid: 'k1', alg: 'RS256' };
  const db = await createTestDatabase();
  const app = createApp(createLocalJWKSet({ keys: [jwk] }), () => db);

  const post = (path: string, body: unknown, cookie = '', headers: Record<string, string> = {}) =>
    app.request(
      `/api${path}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie, ...headers },
        body: JSON.stringify(body),
      },
      env,
    );
  const get = (path: string, cookie = '', headers: Record<string, string> = {}) =>
    app.request(`/api${path}`, { headers: { Cookie: cookie, ...headers } }, env);

  async function start() {
    const res = await get('/auth/google/start');
    const { nonce } = (await res.json()) as { nonce: string };
    return { nonce, cookie: res.headers.get('set-cookie')!.split(';')[0]! };
  }

  /** A token as Google would send it. Set `forged` to sign it with someone else's key. */
  function sign(claims: JWTPayload, forged = false) {
    const key = forged ? other.privateKey : google.privateKey;
    return new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).sign(key);
  }

  function claims(nonce: string): JWTPayload {
    const now = Math.floor(Date.now() / 1000);
    return {
      iss: 'https://accounts.google.com',
      aud: 'test-client',
      sub: '1234567890',
      iat: now,
      exp: now + 3600,
      nonce,
      email: 'Sample.New@student.ateneo.edu',
      email_verified: true,
      hd: 'student.ateneo.edu',
      name: 'Sample New',
    };
  }

  async function signInWith(changes: JWTPayload, forged = false) {
    const { nonce, cookie } = await start();
    return post('/auth/google', { credential: await sign({ ...claims(nonce), ...changes }, forged) }, cookie);
  }

  /** Signs in as this email and returns the login cookie. */
  async function signInAs(email: string) {
    const res = await signInWith({ email, sub: `sub-${email}` });
    if (res.status !== 204) throw new Error(`Sign-in failed: ${res.status}`);
    return loginCookie(res);
  }

  return { app, db, get, post, start, sign, claims, signInWith, signInAs };
}

export function loginCookie(res: Response): string {
  return res.headers.getSetCookie().find((c) => c.startsWith('tpr_login='))!.split(';')[0]!;
}
