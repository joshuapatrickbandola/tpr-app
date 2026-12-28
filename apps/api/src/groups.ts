import { cohortOf, manilaDay, type MoveGroup } from '@tpr/shared';
import { select, type Database } from './database';
import { findRound, listSessions } from './sessions';

const CHANGED = 'Someone else changed this first. Check the group, then try again.';

/**
 * Moves a tutee to another group, or returns why it couldn't. Every group is at another table, so their tutor
 * is cleared for today and later sessions, unless the report is in. Past sessions stay as they were.
 */
export async function moveGroup(
  db: Database,
  { versionId, userId }: { versionId: number; userId: string },
  tuteeId: string,
  { subject, group, was }: MoveGroup,
): Promise<{ error: string; missing?: true } | null> {
  const now = new Date();
  const { current } = await listSessions(db, versionId, now);
  const round = await findRound(db, versionId, current);
  const [tutee] = await select<{ now: number | null; other: number | null }>(
    db,
    `SELECT max(g.number) FILTER (WHERE gm.subject = $4::subject) AS now, max(g.number) FILTER (WHERE gm.subject <> $4::subject) AS other
     FROM enrollments e
     LEFT JOIN group_members gm ON gm.tutee_id = e.tutee_id AND gm.round_id = $3 AND gm.left_at IS NULL
     LEFT JOIN groups g ON g.id = gm.group_id
     WHERE e.version_id = $1 AND e.tutee_id = $2::uuid AND e.left_at IS NULL GROUP BY e.tutee_id`,
    [versionId, tuteeId, round, subject],
  );
  if (!tutee) return { error: 'Not found.', missing: true };
  if (tutee.now !== was) return { error: CHANGED };
  if (group === was) return null;
  if (tutee.other !== null && cohortOf(tutee.other) !== cohortOf(group)) {
    return { error: 'Math and English would be in the same slot. Choose a group in the same half of the schedule.' };
  }

  const rows = await select(
    db,
    `WITH target AS (
       SELECT g.id, g.subject, g.round_id FROM groups g
       JOIN enrollments e ON e.version_id = $1 AND e.tutee_id = $2::uuid AND e.left_at IS NULL AND e.grade = g.grade
       WHERE g.round_id = $3 AND g.subject = $4::subject AND g.number = $5
     ), ended AS (
       UPDATE group_members gm SET left_at = now() FROM groups old
       WHERE old.id = gm.group_id AND gm.tutee_id = $2::uuid AND gm.round_id = $3 AND gm.subject = $4::subject
         AND gm.left_at IS NULL AND old.number = $6 AND EXISTS (SELECT FROM target)
       RETURNING gm.id
     ), joined AS (
       INSERT INTO group_members (tutee_id, group_id, subject, round_id)
       SELECT $2::uuid, id, subject, round_id FROM target WHERE $6::int IS NULL OR EXISTS (SELECT FROM ended)
       RETURNING tutee_id
     ), cleared AS (
       DELETE FROM assignments a USING sessions s
       WHERE s.id = a.session_id AND s.round_id = $3 AND s.held_on >= $7::date AND a.tutee_id = $2::uuid AND a.subject = $4::subject
         AND EXISTS (SELECT FROM joined)
         AND NOT EXISTS (SELECT FROM reports r WHERE (r.session_id, r.tutee_id, r.subject) = (a.session_id, a.tutee_id, a.subject))
     ), logged AS (
       INSERT INTO audit_log (version_id, user_id, action, entity, entity_id, happened_at)
       SELECT $1, $8::uuid, 'move_group', 'tutee', tutee_id::text, now() FROM joined
     )
     SELECT 1 FROM joined`,
    [versionId, tuteeId, round, subject, group, was, manilaDay(now), userId],
  ).catch((error: { code?: string }) => {
    // Two people moved them, or a report arrived, at the same moment.
    if (error.code === '23505' || error.code === '23503') return [];
    throw error;
  });
  return rows.length > 0 ? null : { error: CHANGED };
}
