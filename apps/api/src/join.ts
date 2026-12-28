import { normalizeJoinCode, type AskedRole, type JoinResult } from '@tpr/shared';
import { select, type Database } from './database';

const WINDOW_MINUTES = 15;
const TRIES_PER_PERSON = 10;
// Higher, because a whole room of tutors can share one Wi-Fi address.
const TRIES_PER_ADDRESS = 100;

export type CodeCheck = { ok: true; version: { id: number; name: string } } | { ok: false; reason: 'wrong' | 'too_many' };

/** Finds the open version for a typed code. `userId` is null before someone signs in. Wrong, old and switched-off codes all look the same. */
export async function checkCode(db: Database, userId: string | null, address: string | null, typed: string): Promise<CodeCheck> {
  const [tries] = await select<{ person: number; address: number }>(
    db,
    `SELECT count(*) FILTER (WHERE user_id = $1)::int AS person, count(*) FILTER (WHERE address = $2)::int AS address
     FROM join_tries WHERE tried_at > now() - make_interval(mins => $3)`,
    [userId, address, WINDOW_MINUTES],
  );
  if (tries!.person >= TRIES_PER_PERSON || tries!.address >= TRIES_PER_ADDRESS) return { ok: false, reason: 'too_many' };

  const code = normalizeJoinCode(typed);
  const [version] = code
    ? await select<{ id: number; name: string }>(
        db,
        `SELECT id, name FROM versions WHERE join_code = $1 AND code_active AND status = 'open'`,
        [code],
      )
    : [];
  if (version) return { ok: true, version };

  await db.query('INSERT INTO join_tries (user_id, address) VALUES ($1, $2)', [userId, address]);
  await db.query(`DELETE FROM join_tries WHERE tried_at < now() - interval '1 day'`);
  return { ok: false, reason: 'wrong' };
}

/** Enters the version if ERDA listed this person. Otherwise it reveals only the version's name. */
export async function enter(db: Database, userId: string, version: { id: number; name: string }): Promise<JoinResult> {
  const entered = await select(
    db,
    `UPDATE version_members SET joined_at = coalesce(joined_at, now())
     WHERE version_id = $1 AND user_id = $2 AND removed_at IS NULL RETURNING user_id`,
    [version.id, userId],
  );
  return { result: entered.length ? 'in' : 'not_listed', versionName: version.name };
}

/** Asking again while waiting updates the role they asked for. */
export async function askToJoin(db: Database, userId: string, versionId: number, role: AskedRole): Promise<void> {
  await db.query(
    `INSERT INTO join_requests (version_id, user_id, asked_role) VALUES ($1, $2, $3)
     ON CONFLICT (version_id, user_id) WHERE status = 'waiting' DO UPDATE SET asked_role = excluded.asked_role`,
    [versionId, userId, role],
  );
}
