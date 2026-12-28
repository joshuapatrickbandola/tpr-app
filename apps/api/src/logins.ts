import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { GoogleIdentity } from './auth';
import { select, type Database } from './database';

const COOKIE = 'tpr_login';
const DAYS = 30;

export interface User {
  id: string;
  email: string;
  name: string;
}

async function hash(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Finds or creates the user for a checked Google account.
 * People are matched by Google's ID. Email is used once, to claim a place ERDA prepared for them.
 */
export async function findOrCreateUser(
  db: Database,
  { sub, email, name }: GoogleIdentity,
): Promise<{ id: string; active: boolean } | null> {
  const [known] = await select<{ id: string; active: boolean }>(
    db,
    'SELECT id, active FROM users WHERE google_sub = $1',
    [sub],
  );
  if (known) {
    await db.query(
      `UPDATE users SET email = $2
       WHERE id = $1 AND email <> $2 AND NOT EXISTS (SELECT FROM users WHERE email = $2)`,
      [known.id, email],
    );
    return known;
  }
  // No row comes back if the email already belongs to a different Google account.
  const [added] = await select<{ id: string; active: boolean }>(
    db,
    `INSERT INTO users (email, google_sub, full_name) VALUES ($1, $2, $3)
     ON CONFLICT (email) DO UPDATE SET google_sub = excluded.google_sub,
       -- Someone added by email only has the start of it as a name until now.
       full_name = CASE WHEN users.full_name = split_part(users.email, '@', 1) THEN excluded.full_name ELSE users.full_name END
     WHERE users.google_sub IS NULL OR users.google_sub = excluded.google_sub
     RETURNING id, active`,
    [email, sub, name || email.split('@')[0]],
  );
  return added ?? null;
}

export async function startLogin(c: Context, db: Database, userId: string): Promise<void> {
  const token = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
  await db.query('DELETE FROM logins WHERE user_id = $1 AND expires_at < now()', [userId]);
  await db.query(
    `INSERT INTO logins (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))`,
    [await hash(token), userId, DAYS],
  );
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    sameSite: 'Strict',
    secure: new URL(c.req.url).protocol === 'https:',
    path: '/',
    maxAge: DAYS * 24 * 60 * 60,
  });
}

export async function findLogin(c: Context, db: Database): Promise<User | null> {
  const token = getCookie(c, COOKIE);
  if (!token) return null;
  const [user] = await select<User>(
    db,
    `SELECT u.id, u.email, u.full_name AS name FROM logins l JOIN users u ON u.id = l.user_id
     WHERE l.token_hash = $1 AND l.expires_at > now() AND u.active`,
    [await hash(token)],
  );
  return user ?? null;
}

export async function endLogin(c: Context, db: Database): Promise<void> {
  const token = getCookie(c, COOKIE);
  if (token) await db.query('DELETE FROM logins WHERE token_hash = $1', [await hash(token)]);
  deleteCookie(c, COOKIE, { path: '/' });
}
