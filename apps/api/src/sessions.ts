import { currentSession, dateProblem, manilaDay, sessionDeadlines, suggestDate, type SessionList, type SessionTimes } from '@tpr/shared';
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
export function findReachable(
  { sessions, current }: { sessions: Session[]; current: Session | null },
  id: number,
): Session | null {
  return sessions.find((s) => s.id === id && current !== null && s.heldOn <= current.heldOn) ?? null;
}

/** The round whose groups count now: the current session's, or the newest one before there are sessions. */
export async function findRound(db: Database, versionId: number, current: Session | null): Promise<number | null> {
  if (current) return current.roundId;
  const [round] = await select<{ id: number }>(db, 'SELECT id FROM rounds WHERE version_id = $1 ORDER BY starts_on DESC LIMIT 1', [versionId]);
  return round?.id ?? null;
}

/** What ERDA needs to review sessions and make the next one. It goes in the newest round. */
export async function getSessionList(db: Database, versionId: number): Promise<SessionList> {
  const now = new Date();
  const [{ sessions, current }, [counts]] = await Promise.all([
    listSessions(db, versionId, now),
    select<{ tutees: number; notReady: number; number: number }>(
      db,
      `WITH round AS (SELECT id FROM rounds WHERE version_id = $1 ORDER BY starts_on DESC LIMIT 1)
       SELECT count(*)::int AS tutees,
              (count(*) FILTER (WHERE
                (SELECT count(DISTINCT subject) FROM placements p WHERE p.version_id = $1 AND p.tutee_id = e.tutee_id) < 2
                OR (SELECT count(*) FROM group_members gm
                    WHERE gm.tutee_id = e.tutee_id AND gm.round_id = (SELECT id FROM round) AND gm.left_at IS NULL) < 2))::int AS "notReady",
              (SELECT coalesce(max(number), 0) + 1 FROM sessions WHERE round_id = (SELECT id FROM round))::int AS number
       FROM enrollments e WHERE e.version_id = $1 AND e.left_at IS NULL`,
      [versionId],
    ),
  ]);
  const { number, ...rest } = counts!;
  return {
    sessions: sessions.map((s) => ({
      id: s.id,
      number: s.number,
      heldOn: s.heldOn,
      state: s.extendedUntil < now ? 'closed' : s === current ? 'current' : 'upcoming',
    })),
    next: { number, heldOn: suggestDate(sessions[0]?.heldOn ?? null, manilaDay(now)) },
    ...rest,
  };
}

/**
 * Makes the next session with a copy of the last one's assignments, or returns why it couldn't.
 * Leaves out tutors and tutees who left, and tutees who changed groups, because that is another table.
 */
export async function createSession(db: Database, place: { versionId: number; userId: string }, heldOn: string): Promise<string | null> {
  const { sessions, notReady, tutees } = await getSessionList(db, place.versionId);
  if (tutees === 0) return 'Add tutees first.';
  if (notReady > 0) return `${notReady} ${notReady === 1 ? 'tutee needs' : 'tutees need'} both tiers and both groups first.`;
  const problem = dateProblem(heldOn, sessions[0]?.heldOn ?? null, manilaDay(new Date()));
  if (problem) return problem;

  const { dueAt, extendedUntil } = sessionDeadlines(heldOn);
  const rows = await select(
    db,
    `WITH last AS (
       SELECT s.id, s.held_on FROM sessions s JOIN rounds r ON r.id = s.round_id
       WHERE r.version_id = $1 ORDER BY s.held_on DESC LIMIT 1
     ), created AS (
       INSERT INTO sessions (round_id, number, held_on, due_at, extended_until, created_by)
       SELECT r.id, (SELECT coalesce(max(number), 0) + 1 FROM sessions WHERE round_id = r.id), $2::date, $3::timestamptz, $4::timestamptz, $5::uuid
       FROM (SELECT id FROM rounds WHERE version_id = $1 ORDER BY starts_on DESC LIMIT 1) r
       WHERE NOT EXISTS (SELECT FROM last WHERE held_on >= $2::date)
       RETURNING id
     ), copied AS (
       INSERT INTO assignments (session_id, tutee_id, subject, group_id, tutor_id, assigned_by)
       SELECT created.id, a.tutee_id, a.subject, a.group_id, a.tutor_id, $5::uuid
       FROM created CROSS JOIN last
       JOIN assignments a ON a.session_id = last.id
       JOIN enrollments e ON e.version_id = $1 AND e.tutee_id = a.tutee_id AND e.left_at IS NULL
       JOIN group_members gm ON gm.tutee_id = a.tutee_id AND gm.group_id = a.group_id AND gm.left_at IS NULL
       JOIN version_members m ON m.version_id = $1 AND m.user_id = a.tutor_id AND m.removed_at IS NULL
     )
     SELECT id FROM created`,
    [place.versionId, heldOn, dueAt.toISOString(), extendedUntil.toISOString(), place.userId],
  ).catch((error: { code?: string }) => {
    if (error.code === '23505') return []; // someone else made it at the same moment
    throw error;
  });
  return rows.length > 0 ? null : 'Someone else just added a session. Check the list.';
}
