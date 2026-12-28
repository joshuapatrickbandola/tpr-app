import { reportStatus, type HeldReports, type ReportAnswers, type Subject, type Tier, type TuteeReport } from '@tpr/shared';
import { select, type Database } from './database';
import { moveUp, placementThatDay } from './placements';
import { listSessions } from './sessions';

const CHANGED = 'This report can no longer be decided this way. Go back to see the list.';

interface Row {
  id: string;
  sessionId: number;
  subject: Subject;
  firstName: string;
  lastName: string;
  tutorName: string;
  assignedTo: string | null;
  isIn: boolean;
  isElsewhere: boolean;
  tier: Tier | null;
  lesson: number | null;
  moduleTitle: string | null;
  continued: boolean;
  submittedAt: string | Date;
  picked: TuteeReport['picked'];
  answers: ReportAnswers;
}

function whyBlocked(row: Row): string | null {
  if (row.isIn) return `${row.assignedTo}'s report is already in for this session, so this one can only be dismissed.`;
  if (!row.assignedTo) return 'This tutee has no tutor for this session any more, so this report can only be dismissed.';
  if (!row.moduleTitle) return 'This tutee had no tier for this session, so this report can only be dismissed.';
  return row.isElsewhere ? `${row.tutorName} is now at another table in this slot, so this report can't be accepted.` : null;
}

export async function listHeldReports(db: Database, versionId: number): Promise<HeldReports> {
  const now = new Date();
  const [{ sessions }, rows] = await Promise.all([
    listSessions(db, versionId, now),
    select<Row>(
      db,
      `SELECT h.id, h.session_id AS "sessionId", h.subject, t.first_name AS "firstName", t.last_name AS "lastName",
              w.full_name AS "tutorName", n.full_name AS "assignedTo", r.id IS NOT NULL AS "isIn",
              EXISTS (SELECT FROM assignments o JOIN groups og ON og.id = o.group_id
                      WHERE o.session_id = h.session_id AND o.tutor_id = h.tutor_id AND og.id <> g.id
                        AND (og.grade, og.slot) = (g.grade, g.slot) AND (o.tutee_id, o.subject) <> (h.tutee_id, h.subject)) AS "isElsewhere",
              p.tier, p.lesson, m.title AS "moduleTitle", coalesce(l.continued, false) AS continued,
              h.submitted_at AS "submittedAt", h.answers,
              (SELECT coalesce(json_agg(json_build_object('question', o.question, 'label', o.label) ORDER BY o.sort), '[]')
               FROM form_options o WHERE o.version_id = $1 AND h.answers->'optionIds' @> to_jsonb(o.id)) AS picked
       FROM held_reports h
       JOIN tutees t ON t.id = h.tutee_id
       JOIN users w ON w.id = h.tutor_id
       LEFT JOIN assignments a ON (a.session_id, a.tutee_id, a.subject) = (h.session_id, h.tutee_id, h.subject)
       LEFT JOIN users n ON n.id = a.tutor_id
       LEFT JOIN groups g ON g.id = a.group_id
       LEFT JOIN reports r ON (r.session_id, r.tutee_id, r.subject) = (h.session_id, h.tutee_id, h.subject)
       LEFT JOIN LATERAL (${placementThatDay('$1')}) p ON true
       LEFT JOIN path_lessons l ON (l.version_id, l.subject, l.tier, l.grade, l.lesson) = ($1, h.subject, p.tier, g.grade, p.lesson)
       LEFT JOIN modules m ON m.id = l.module_id
       WHERE h.version_id = $1 AND h.decided_at IS NULL
       ORDER BY h.received_at, h.id`,
      [versionId],
    ),
  ]);
  return rows.map((row) => {
    const session = sessions.find((s) => s.id === row.sessionId)!;
    const submittedAt = new Date(row.submittedAt);
    const { optionIds: _, ...answers } = row.answers;
    return {
      id: row.id,
      session: session.number,
      subject: row.subject,
      tutee: { firstName: row.firstName, lastName: row.lastName },
      tutorName: row.tutorName,
      assignedTo: row.assignedTo,
      lesson:
        row.tier && row.lesson && row.moduleTitle
          ? { tier: row.tier, number: row.lesson, moduleTitle: row.moduleTitle, continued: row.continued }
          : null,
      blocked: whyBlocked(row),
      picked: row.picked,
      report: { ...answers, submittedAt: submittedAt.toISOString(), status: reportStatus(session, { isDue: true, submittedAt }, now) },
    };
  });
}

/** Accepts or dismisses a held report, or returns why it couldn't. */
export async function decideHeldReport(
  db: Database,
  { versionId, userId }: { versionId: number; userId: string },
  id: string,
  accept: boolean,
): Promise<string | null> {
  const rows = accept
    ? await acceptReport(db, versionId, userId, id)
    : await select(
        db,
        `UPDATE held_reports SET decided_by = $3::uuid, decided_at = now(), accepted = false
         WHERE id = $1::uuid AND version_id = $2 AND decided_at IS NULL RETURNING id`,
        [id, versionId, userId],
      );
  return rows.length > 0 ? null : CHANGED;
}

/**
 * Gives the tutee back to the report's tutor for that session, saves the report and moves the tutee, all in one statement.
 * The assignment changes first, so the database's own rules can still stop it. See db/migrations/0005_assignment_rules.sql.
 */
async function acceptReport(db: Database, versionId: number, userId: string, id: string): Promise<unknown[]> {
  return select(
    db,
    `WITH held AS (
       SELECT h.*, p.tier, p.lesson, l.module_id
       FROM held_reports h
       JOIN assignments a ON (a.session_id, a.tutee_id, a.subject) = (h.session_id, h.tutee_id, h.subject)
       JOIN groups g ON g.id = a.group_id
       JOIN LATERAL (${placementThatDay('$2')}) p ON true
       JOIN path_lessons l ON (l.version_id, l.subject, l.tier, l.grade, l.lesson) = ($2, h.subject, p.tier, g.grade, p.lesson)
       WHERE h.id = $1::uuid AND h.version_id = $2 AND h.decided_at IS NULL
       FOR UPDATE OF h
     ), seat AS (
       UPDATE assignments a SET tutor_id = held.tutor_id, assigned_by = $3::uuid, version = a.version + 1
       FROM held WHERE (a.session_id, a.tutee_id, a.subject) = (held.session_id, held.tutee_id, held.subject)
       RETURNING a.session_id, a.tutee_id, a.subject
     ), saved AS (
       INSERT INTO reports (id, session_id, tutee_id, subject, tutor_id, module_id, tier, lesson, finished, worksheet,
                            understanding, participation, last_plan_helped, ready, notes, opened_at, submitted_at,
                            received_at, clock_offset_ms, time_flagged)
       SELECT h.id, h.session_id, h.tutee_id, h.subject, h.tutor_id, h.module_id, h.tier, h.lesson,
              (h.answers->>'finished')::smallint, (h.answers->>'worksheet')::smallint, (h.answers->>'understanding')::smallint,
              (h.answers->>'participation')::smallint, (h.answers->>'lastPlanHelped')::smallint,
              (h.answers->>'ready')::readiness, btrim(h.answers->>'notes', E' \\n\\r\\t'), h.opened_at, h.submitted_at,
              h.received_at, h.clock_offset_ms, h.time_flagged
       FROM held h JOIN seat USING (session_id, tutee_id, subject)
       RETURNING id, session_id, tutee_id, subject, tier, lesson, module_id, ready
     ), ${moveUp('$2')}, picked AS (
       INSERT INTO report_options (report_id, option_id)
       SELECT held.id, o.id FROM saved JOIN held USING (id)
       JOIN form_options o ON o.version_id = $2 AND held.answers->'optionIds' @> to_jsonb(o.id)
     ), decided AS (
       UPDATE held_reports h SET decided_by = $3::uuid, decided_at = now(), accepted = true FROM saved WHERE h.id = saved.id
     )
     SELECT id FROM saved`,
    [id, versionId, userId],
  ).catch((error: { code?: string }) => {
    // The tutor is at another table, or another report is in, perhaps since the list was opened.
    if (['TPR01', 'TPR02', '23505'].includes(error.code ?? '')) return [];
    throw error;
  });
}
