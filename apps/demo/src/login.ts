import type { Database } from '../../api/src/database';

/** Signs in as a sample person and returns the cookie. Only the demo has this, and only for the database in its own browser. */
export async function signInAs(db: Database, email: string): Promise<string> {
  const token = crypto.randomUUID();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const hash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  await db.query(`INSERT INTO logins (token_hash, user_id, expires_at) SELECT $1, id, now() + interval '30 days' FROM users WHERE email = $2`, [hash, email]);
  return `tpr_login=${token}`;
}
