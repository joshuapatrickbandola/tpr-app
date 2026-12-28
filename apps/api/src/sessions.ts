import { currentSession, type SessionTimes } from '@tpr/shared';
import { select, type Database } from './database';

export interface Session extends SessionTimes {
  id: number;
  number: number;
  roundId: number;
}

/** Every session in a version, newest first, and the one "this session" refers to. */
export async function listSessions(
  db: Database,
  versionId: number,
  now: Date,
): Promise<{ sessions: Session[]; current: Session | null }> {
  const rows = await select<Omit<Session, 'dueAt' | 'extendedUntil'> & { dueAt: string | Date; extendedUntil: string | Date }>(
    db,
    `SELECT s.id, s.number, s.round_id AS "roundId", s.held_on::text AS "heldOn",
            s.due_at AS "dueAt", s.extended_until AS "extendedUntil"
     FROM sessions s JOIN rounds r ON r.id = s.round_id WHERE r.version_id = $1 ORDER BY s.held_on DESC`,
    [versionId],
  );
  const sessions = rows.map((row) => ({
    ...row,
    dueAt: new Date(row.dueAt),
    extendedUntil: new Date(row.extendedUntil),
  }));
  return { sessions, current: currentSession(sessions, now) };
}

/** A session up to the current one. Null if it isn't in this version or hasn't come up yet. */
export async function reachableSession(db: Database, versionId: number, id: number, now: Date): Promise<Session | null> {
  const { sessions, current } = await listSessions(db, versionId, now);
  return sessions.find((s) => s.id === id && current !== null && s.heldOn <= current.heldOn) ?? null;
}
