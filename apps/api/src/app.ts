import { googleSignInSchema, type SignedIn, type SignInStart } from '@tpr/shared';
import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { JWTVerifyGetKey } from 'jose';
import { verifyGoogleSignIn } from './auth';

export interface Env {
  GOOGLE_CLIENT_ID?: string;
  ALLOWED_EMAIL_DOMAIN: string;
}

const NONCE_COOKIE = 'tpr_nonce';
const NONCE_SECONDS = 60 * 60;
const TRY_AGAIN = "Sign-in didn't work. Please try again.";

export function createApp(googleKeys: JWTVerifyGetKey) {
  const app = new Hono<{ Bindings: Env }>();

  app.onError((error, c) => {
    // Log the kind of error only. Messages could contain personal details.
    console.error('Request failed:', error.name);
    return c.json({ error: 'Something went wrong. Please try again.' }, 500);
  });

  // Starts a sign-in. The nonce ties Google's reply to this browser.
  app.get('/auth/google/start', (c) => {
    c.header('Cache-Control', 'no-store');
    const clientId = c.env.GOOGLE_CLIENT_ID;
    if (!clientId) {
      return c.json({ error: 'GOOGLE_CLIENT_ID is not set. See apps/api/.dev.vars.example.' }, 500);
    }
    const nonce = crypto.randomUUID();
    setCookie(c, NONCE_COOKIE, nonce, {
      httpOnly: true,
      sameSite: 'Strict',
      secure: new URL(c.req.url).protocol === 'https:',
      path: '/',
      maxAge: NONCE_SECONDS,
    });
    return c.json({ clientId, nonce, allowedDomain: c.env.ALLOWED_EMAIL_DOMAIN } satisfies SignInStart);
  });

  // Sign-in test: checks the account and reports the result.
  // It saves nothing and starts no session yet.
  app.post('/auth/google', async (c) => {
    c.header('Cache-Control', 'no-store');
    const nonce = getCookie(c, NONCE_COOKIE);
    deleteCookie(c, NONCE_COOKIE, { path: '/' }); // each nonce gets one try

    const body = googleSignInSchema.safeParse(await c.req.json().catch(() => null));
    const clientId = c.env.GOOGLE_CLIENT_ID;
    if (!body.success || !nonce || !clientId) return c.json({ error: TRY_AGAIN }, 400);

    const allowedDomain = c.env.ALLOWED_EMAIL_DOMAIN;
    const result = await verifyGoogleSignIn(body.data.credential, googleKeys, { clientId, nonce, allowedDomain });
    if (!result.ok) {
      return result.reason === 'wrong_account'
        ? c.json({ error: `Use your @${allowedDomain} account.` }, 403)
        : c.json({ error: TRY_AGAIN }, 401);
    }
    const { email, name } = result.identity;
    return c.json({ email, name } satisfies SignedIn);
  });

  return app;
}
