import { googleSignInSchema, joinRequestSchema, joinSchema, type SignInStart } from '@tpr/shared';
import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';
import type { JWTVerifyGetKey } from 'jose';
import { verifyGoogleSignIn } from './auth';
import type { Database } from './database';
import { askToJoin, checkCode, enter } from './join';
import { endLogin, findLogin, findOrCreateUser, startLogin, type User } from './logins';
import { describeMe } from './me';

export interface Env {
  GOOGLE_CLIENT_ID?: string;
  DATABASE_URL?: string;
  ALLOWED_EMAIL_DOMAIN: string;
}

interface AppEnv {
  Bindings: Env;
  Variables: { db: Database; user: User };
}

const NONCE_COOKIE = 'tpr_nonce';
const NONCE_SECONDS = 60 * 60;
const TRY_AGAIN = "Sign-in didn't work. Please try again.";
const CODE_ERRORS = {
  wrong: { status: 404, error: "That code doesn't match an open version. Check it with your ERDA." },
  too_many: { status: 429, error: 'Too many tries. Wait 15 minutes, then try again.' },
} as const;

export function createApp(googleKeys: JWTVerifyGetKey, connect: (url: string) => Database) {
  const app = new Hono<AppEnv>().basePath('/api');

  app.onError((error, c) => {
    // Log the kind of error only. Messages could contain personal details.
    console.error('Request failed:', error.name);
    return c.json({ error: 'Something went wrong. Please try again.' }, 500);
  });

  app.use(async (c, next) => {
    c.header('Cache-Control', 'no-store');
    if (!c.env.GOOGLE_CLIENT_ID || !c.env.DATABASE_URL) {
      return c.json({ error: 'GOOGLE_CLIENT_ID or DATABASE_URL is not set. See apps/api/.dev.vars.example.' }, 500);
    }
    c.set('db', connect(c.env.DATABASE_URL));
    return next();
  });

  const signedIn = createMiddleware<AppEnv>(async (c, next) => {
    const user = await findLogin(c, c.var.db);
    if (!user) return c.json({ error: 'Sign in to continue.' }, 401);
    c.set('user', user);
    return next();
  });

  // Starts a sign-in. The nonce ties Google's reply to this browser.
  app.get('/auth/google/start', (c) => {
    const nonce = crypto.randomUUID();
    setCookie(c, NONCE_COOKIE, nonce, {
      httpOnly: true,
      sameSite: 'Strict',
      secure: new URL(c.req.url).protocol === 'https:',
      path: '/',
      maxAge: NONCE_SECONDS,
    });
    const start: SignInStart = { clientId: c.env.GOOGLE_CLIENT_ID!, nonce, allowedDomain: c.env.ALLOWED_EMAIL_DOMAIN };
    return c.json(start);
  });

  app.post('/auth/google', async (c) => {
    const nonce = getCookie(c, NONCE_COOKIE);
    deleteCookie(c, NONCE_COOKIE, { path: '/' }); // each nonce gets one try

    const body = googleSignInSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success || !nonce) return c.json({ error: TRY_AGAIN }, 400);

    const allowedDomain = c.env.ALLOWED_EMAIL_DOMAIN;
    const result = await verifyGoogleSignIn(body.data.credential, googleKeys, {
      clientId: c.env.GOOGLE_CLIENT_ID!,
      nonce,
      allowedDomain,
    });
    if (!result.ok) {
      return result.reason === 'wrong_account'
        ? c.json({ error: `Use your @${allowedDomain} account.` }, 403)
        : c.json({ error: TRY_AGAIN }, 401);
    }

    const user = await findOrCreateUser(c.var.db, result.identity);
    if (!user?.active) return c.json({ error: "This account can't sign in. Ask your ERDA for help." }, 403);
    await startLogin(c, c.var.db, user.id);
    return c.body(null, 204);
  });

  app.post('/auth/logout', async (c) => {
    await endLogin(c, c.var.db);
    return c.body(null, 204);
  });

  app.get('/me', signedIn, async (c) => c.json(await describeMe(c.var.db, c.var.user)));

  app.post('/join', signedIn, async (c) => {
    const body = joinSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'Type the version code.' }, 400);
    const check = await checkCode(c.var.db, c.var.user.id, c.req.header('CF-Connecting-IP') ?? null, body.data.code);
    if (!check.ok) return c.json({ error: CODE_ERRORS[check.reason].error }, CODE_ERRORS[check.reason].status);
    return c.json(await enter(c.var.db, c.var.user.id, check.version));
  });

  // Asks for the code again, so nobody can send requests to a version they weren't invited to.
  app.post('/join/requests', signedIn, async (c) => {
    const body = joinRequestSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'Choose how you want to join.' }, 400);
    const { db, user } = c.var;
    const check = await checkCode(db, user.id, c.req.header('CF-Connecting-IP') ?? null, body.data.code);
    if (!check.ok) return c.json({ error: CODE_ERRORS[check.reason].error }, CODE_ERRORS[check.reason].status);
    // ERDA may have added them since they typed the code.
    const entry = await enter(db, user.id, check.version);
    if (entry.result === 'not_listed') await askToJoin(db, user.id, check.version.id, body.data.role);
    return c.json(entry);
  });

  return app;
}
