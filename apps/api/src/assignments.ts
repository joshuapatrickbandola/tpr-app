import type { Assign } from '@tpr/shared';
import { select, type Database } from './database';
import { listSessions } from './sessions';

const CHANGED = 'Someone else changed this first. Check the list, then try again.';
const LOCKED = 'A report is already in, so this can no longer change.';
const TAKEN = 'This tutor is already at another table in that slot.';
const NOT_HERE = "This tutor isn't marked present for this half.";

/** The database checks these two itself. See db/migrations/0005_assignment_rules.sql. */
const RULES: Record<string, string> = { TPR01: TAKEN, TPR02: LOCKED };

/** Saves the assignments, or returns why it couldn't. */
export async function assign(db: Database, place: { versionId: number; userId: string }, input: Assign): Promise<string | null> {
  const { versionId, userId } = place;
  const { current } = await listSessions(db, versionId, new Date());
  if (current?.id !== input.sessionId) return 'A different session is open now. Check the list, then try again.';

  const items = [input.items.map((i) => i.tuteeId), input.items.map((i) => i.subject), input.items.map((i) => i.was)];
  const wanted = `wanted AS (
       SELECT * FROM unnest($2::text[]::uuid[], $3::text[]::subject[], $4::text[]::uuid[]) AS w (tutee_id, subject, was)
     ), unchanged AS (
       SELECT count(*) = (SELECT count(*) FROM wanted) AS all_of_them
       FROM wanted w JOIN enrollments e ON e.version_id = $5 AND e.tutee_id = w.tutee_id AND e.left_at IS NULL
       LEFT JOIN assignments a ON (a.session_id, a.tutee_id, a.subject) = ($1::int, w.tutee_id, w.subject)
       WHERE a.tutor_id IS NOT DISTINCT FROM w.was
         AND NOT EXISTS (SELECT FROM reports r WHERE (r.session_id, r.tutee_id, r.subject) = ($1::int, w.tutee_id, w.subject))
     )`;
  let saved: unknown[];
  try {
    saved =
      input.tutorId === null
        ? await select(
            db,
            `WITH ${wanted}
             DELETE FROM assignments a USING wanted w
             WHERE (a.session_id, a.tutee_id, a.subject, a.tutor_id) = ($1::int, w.tutee_id, w.subject, w.was)
               AND (SELECT all_of_them FROM unchanged)
             RETURNING a.tutee_id`,
            [current.id, ...items, versionId],
          )
        : await select(
            db,
            `WITH ${wanted}
             INSERT INTO assignments AS a (session_id, tutee_id, subject, group_id, tutor_id, assigned_by)
             SELECT $1::int, w.tutee_id, w.subject, gm.group_id, m.user_id, $7::uuid
             FROM wanted w
             JOIN group_members gm ON gm.tutee_id = w.tutee_id AND gm.subject = w.subject AND gm.round_id = $6 AND gm.left_at IS NULL
             JOIN groups g ON g.id = gm.group_id
             JOIN version_members m ON m.version_id = $5 AND m.user_id = $8::uuid AND m.removed_at IS NULL
             JOIN tutor_attendance ta ON (ta.session_id, ta.tutor_id, ta.grade) = ($1::int, m.user_id, g.grade) AND ta.status = 'present'
             WHERE (SELECT all_of_them FROM unchanged)
             ON CONFLICT (session_id, tutee_id, subject) DO UPDATE SET
               tutor_id = excluded.tutor_id, group_id = excluded.group_id, assigned_by = excluded.assigned_by, version = a.version + 1
             WHERE a.tutor_id = (SELECT w.was FROM wanted w WHERE (w.tutee_id, w.subject) = (a.tutee_id, a.subject))
             RETURNING a.tutee_id`,
            [current.id, ...items, versionId, current.roundId, userId, input.tutorId],
          );
  } catch (error) {
    const rule = RULES[(error as { code?: string }).code ?? ''];
    if (rule) return rule;
    // A report that arrived at this moment keeps its assignment.
    if ((error as { code?: string }).code === '23503') return LOCKED;
    throw error;
  }
  if (saved.length === input.items.length) return null;
  if (input.tutorId === null) return CHANGED;

  const [present] = await select(
    db,
    `SELECT 1 FROM tutor_attendance ta JOIN enrollments e ON e.version_id = $3 AND e.tutee_id = $4::uuid AND e.grade = ta.grade
     JOIN version_members m ON m.version_id = $3 AND m.user_id = ta.tutor_id AND m.removed_at IS NULL
     WHERE ta.session_id = $1 AND ta.tutor_id = $2::uuid AND ta.status = 'present'`,
    [current.id, input.tutorId, versionId, input.items[0]!.tuteeId],
  );
  return present ? CHANGED : NOT_HERE;
}
