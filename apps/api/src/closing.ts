import { hasStarted, isReportDue, type Closing, type Presence } from '@tpr/shared';
import { select, type Database } from './database';
import { listSessions } from './sessions';

interface Who {
  versionId: number;
  userId: string;
}

/** SQL for whether some other open version has an ERDA deputy who has joined, or this one person when `who` is given. */
const otherDeputy = (who = '') => `EXISTS (
  SELECT FROM version_members m JOIN versions o ON o.id = m.version_id
  WHERE o.status = 'open' AND o.id <> $1 AND m.division = 'ERDA' AND m.staff_kind = 'deputy' AND m.removed_at IS NULL AND m.joined_at IS NOT NULL ${who})`;

/** What ERDA should look at before closing. The server can't know what still waits on people's phones. */
export async function getClosing(db: Database, { versionId, userId }: Who): Promise<Closing> {
  const now = new Date();
  const [{ sessions }, due, [other]] = await Promise.all([
    listSessions(db, versionId, now),
    select<Closing['missing'][number] & { sessionId: number; tuteePresence: Presence | null; tutorPresence: Presence | null }>(
      db,
      `SELECT s.id AS "sessionId", s.number AS session, u.full_name AS "tutorName", t.first_name AS "firstName", t.last_name AS "lastName", a.subject,
              ta.status AS "tuteePresence", va.status AS "tutorPresence"
       FROM assignments a
       JOIN sessions s ON s.id = a.session_id
       JOIN rounds r ON r.id = s.round_id
       JOIN groups g ON g.id = a.group_id
       JOIN tutees t ON t.id = a.tutee_id
       JOIN users u ON u.id = a.tutor_id
       LEFT JOIN tutee_attendance ta ON ta.session_id = a.session_id AND ta.tutee_id = a.tutee_id
       LEFT JOIN tutor_attendance va ON va.session_id = a.session_id AND va.tutor_id = a.tutor_id AND va.grade = g.grade
       WHERE r.version_id = $1
         AND NOT EXISTS (SELECT FROM reports p WHERE (p.session_id, p.tutee_id, p.subject) = (a.session_id, a.tutee_id, a.subject))
       ORDER BY s.held_on DESC, u.full_name, t.last_name, t.first_name, a.subject`,
      [versionId],
    ),
    select<{ held: number; hasOther: boolean; canRead: boolean }>(
      db,
      `SELECT (SELECT count(*)::int FROM held_reports WHERE version_id = $1 AND decided_at IS NULL) AS held,
              ${otherDeputy()} AS "hasOther", ${otherDeputy('AND m.user_id = $2')} AS "canRead"`,
      [versionId, userId],
    ),
  ]);
  const started = new Set(sessions.filter((s) => hasStarted(s, now)).map((s) => s.id));
  return {
    missing: due
      .filter((d) => started.has(d.sessionId) && isReportDue(d.tuteePresence, d.tutorPresence))
      .map(({ session, tutorName, firstName, lastName, subject }) => ({ session, tutorName, firstName, lastName, subject })),
    upcoming: sessions.length - started.size,
    ...other!,
  };
}

/**
 * Makes a version read-only and ends its code. Work submitted before now is still accepted when it arrives.
 * Another open version must have an ERDA deputy, or nobody could read this one or make the next.
 * Locking the open versions stops two people from closing the last two at once.
 */
export async function closeVersion(db: Database, { versionId, userId }: Who): Promise<'closed' | 'not_open' | 'last_open'> {
  const closed = await select(
    db,
    `WITH still_open AS (SELECT id FROM versions WHERE status = 'open' ORDER BY id FOR UPDATE
     ), closed AS (
       UPDATE versions SET status = 'closed', closed_at = now(), join_code = NULL, code_active = false
       WHERE id = $1 AND id IN (SELECT id FROM still_open) AND EXISTS (
         SELECT FROM version_members m JOIN still_open o ON o.id = m.version_id
         WHERE o.id <> $1 AND m.division = 'ERDA' AND m.staff_kind = 'deputy' AND m.removed_at IS NULL AND m.joined_at IS NOT NULL)
       RETURNING id
     ), logged AS (
       INSERT INTO audit_log (version_id, user_id, action, entity, entity_id, happened_at)
       SELECT id, $2::uuid, 'close_version', 'version', id::text, now() FROM closed
     )
     SELECT id FROM closed`,
    [versionId, userId],
  );
  if (closed.length > 0) return 'closed';
  return (await select(db, `SELECT id FROM versions WHERE id = $1 AND status = 'open'`, [versionId])).length > 0 ? 'last_open' : 'not_open';
}
