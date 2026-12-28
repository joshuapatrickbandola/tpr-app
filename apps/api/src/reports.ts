import {
  correctSubmitTime,
  hasStarted,
  optionProblem,
  reportAnswersSchema,
  reportEditing,
  reportStatus,
  type FormOption,
  type ReportAnswers,
  type ReportForm,
  type SaveReport,
  type Subject,
  type SyncOutcome,
  type Tier,
} from '@tpr/shared';
import { select, type Database } from './database';
import { moveUp, placementThatDay } from './placements';
import { findReachable, listSessions, type Session } from './sessions';
import type { Access } from './tutees';

interface Place {
  sessionId: number;
  tuteeId: string;
  subject: Subject;
}

type SubmitTime = ReturnType<typeof correctSubmitTime>;
/** Whose assignments to look in. */
type Tutor = Pick<Access, 'versionId' | 'userId'>;

interface Assigned {
  firstName: string;
  lastName: string;
  grade: number;
  healthNote: string | null;
  assignmentsAllowed: boolean;
  group: number;
  slot: number;
  tier: Tier | null;
  lesson: number | null;
  moduleTitle: string | null;
  continued: boolean;
  nextTitle: string | null;
  nextContinued: boolean;
  refresherTitle: string | null;
  beforeAssessment: boolean;
}

type SavedReport = Omit<ReportAnswers, 'optionIds'> & {
  id: string;
  version: number;
  submittedAt: string | Date;
  optionIds: number[];
};

/** The report for a place, if this tutor may see it. Only looks at their own assignment. */
async function findReport(db: Database, access: Tutor, place: Place): Promise<SavedReport | null> {
  const [report] = await select<SavedReport>(
    db,
    `SELECT r.id, r.version, r.finished, r.worksheet, r.understanding, r.participation,
            r.last_plan_helped AS "lastPlanHelped", r.ready, r.notes, r.submitted_at AS "submittedAt",
            ARRAY(SELECT option_id FROM report_options WHERE report_id = r.id ORDER BY option_id) AS "optionIds"
     FROM reports r JOIN assignments a USING (session_id, tutee_id, subject)
     WHERE r.session_id = $1 AND r.tutee_id = $2 AND r.subject = $3 AND a.tutor_id = $4`,
    [place.sessionId, place.tuteeId, place.subject, access.userId],
  );
  return report ?? null;
}

export function listOptions(db: Database, versionId: number, subject: Subject): Promise<FormOption[]> {
  return select<FormOption>(
    db,
    `SELECT id, question, label, exclusive, needs_assignments AS "needsAssignments", active
     FROM form_options WHERE version_id = $1 AND (subject IS NULL OR subject = $2) ORDER BY question, sort`,
    [versionId, subject],
  );
}

async function findAssigned(db: Database, access: Tutor, place: Place): Promise<Assigned | null> {
  // A sent report keeps the tier and lesson it had that day.
  const [assigned] = await select<Assigned>(
    db,
    `SELECT t.first_name AS "firstName", t.last_name AS "lastName", g.grade, t.health_note AS "healthNote",
            t.assignments_allowed AS "assignmentsAllowed", g.number AS "group", g.slot, p.tier, p.lesson,
            m.title AS "moduleTitle", coalesce(l.continued, false) AS continued,
            nm.title AS "nextTitle", coalesce(nl.continued, false) AS "nextContinued",
            rm.title AS "refresherTitle", that_day.awaiting_assessment AS "beforeAssessment"
     FROM assignments a
     JOIN tutees t ON t.id = a.tutee_id
     JOIN groups g ON g.id = a.group_id
     LEFT JOIN LATERAL (${placementThatDay('$5')}) that_day ON true
     LEFT JOIN reports rep ON (rep.session_id, rep.tutee_id, rep.subject) = (a.session_id, a.tutee_id, a.subject)
     CROSS JOIN LATERAL (SELECT coalesce(rep.tier, that_day.tier) AS tier, coalesce(rep.lesson, that_day.lesson) AS lesson) p
     -- Only the very next report gets the reminder.
     LEFT JOIN modules rm ON rm.id = that_day.refresher_module_id AND that_day.report_id = (
       SELECT r.id FROM reports r JOIN sessions s ON s.id = r.session_id JOIN rounds ro ON ro.id = s.round_id
       WHERE ro.version_id = $5 AND r.tutee_id = a.tutee_id AND r.subject = a.subject
         AND s.held_on < (SELECT held_on FROM sessions WHERE id = a.session_id)
       ORDER BY s.held_on DESC LIMIT 1)
     LEFT JOIN path_lessons l ON (l.version_id, l.subject, l.tier, l.grade, l.lesson) = ($5, a.subject, p.tier, g.grade, p.lesson)
     LEFT JOIN modules m ON m.id = l.module_id
     LEFT JOIN path_lessons nl ON (nl.version_id, nl.subject, nl.tier, nl.grade, nl.lesson) = ($5, a.subject, p.tier, g.grade, p.lesson + 1)
     LEFT JOIN modules nm ON nm.id = nl.module_id
     WHERE a.session_id = $1 AND a.tutee_id = $2 AND a.subject = $3 AND a.tutor_id = $4`,
    [place.sessionId, place.tuteeId, place.subject, access.userId, access.versionId],
  );
  return assigned ?? null;
}

/** Null when the session, tutee and subject aren't this tutor's. */
export async function getReportForm(db: Database, access: Access, place: Place): Promise<ReportForm | null> {
  const now = new Date();
  const session = findReachable(await listSessions(db, access.versionId, now), place.sessionId);
  if (!session) return null;
  const [assigned, saved, options, plan, others] = await Promise.all([
    findAssigned(db, access, place),
    findReport(db, access, place),
    listOptions(db, access.versionId, place.subject),
    select<{ labels: string[] }>(
      db,
      `SELECT ARRAY(SELECT o.label FROM report_options ro JOIN form_options o ON o.id = ro.option_id
                    WHERE ro.report_id = r.id AND o.question = 'intervention' AND NOT o.exclusive ORDER BY o.sort) AS labels
       FROM reports r JOIN sessions s ON s.id = r.session_id JOIN rounds ro ON ro.id = s.round_id
       WHERE ro.version_id = $1 AND r.tutee_id = $2 AND r.subject = $3 AND s.held_on < $4::date
       ORDER BY s.held_on DESC LIMIT 1`,
      [access.versionId, place.tuteeId, place.subject, session.heldOn],
    ),
    select<ReportForm['others'][number]>(
      db,
      `SELECT a.tutee_id AS "tuteeId", t.first_name AS "firstName", a.subject,
              ARRAY(SELECT o.id FROM reports r JOIN report_options ro ON ro.report_id = r.id
                    JOIN form_options o ON o.id = ro.option_id
                    WHERE (r.session_id, r.tutee_id, r.subject) = (a.session_id, a.tutee_id, a.subject)
                      AND o.question = 'activity' AND o.active ORDER BY o.sort) AS "activityIds"
       FROM assignments a JOIN tutees t ON t.id = a.tutee_id
       WHERE a.session_id = $1 AND a.tutor_id = $2 AND (a.tutee_id, a.subject) <> ($3, $4::subject)
       ORDER BY t.first_name`,
      [place.sessionId, access.userId, place.tuteeId, place.subject],
    ),
  ]);
  if (!assigned) return null;

  const { tier, lesson, moduleTitle } = assigned;
  return {
    session: {
      id: session.id,
      number: session.number,
      heldOn: session.heldOn,
      dueAt: session.dueAt.toISOString(),
      extendedUntil: session.extendedUntil.toISOString(),
    },
    tutee: {
      id: place.tuteeId,
      firstName: assigned.firstName,
      lastName: assigned.lastName,
      grade: assigned.grade,
      healthNote: assigned.healthNote,
      assignmentsAllowed: assigned.assignmentsAllowed,
    },
    subject: place.subject,
    group: assigned.group,
    slot: assigned.slot,
    lesson:
      tier && lesson && moduleTitle
        ? {
            tier,
            number: lesson,
            moduleTitle,
            continued: assigned.continued,
            refresher: assigned.refresherTitle
              ? { moduleTitle: assigned.refresherTitle, beforeAssessment: assigned.beforeAssessment }
              : null,
            next: assigned.nextTitle ? { moduleTitle: assigned.nextTitle, continued: assigned.nextContinued } : null,
          }
        : null,
    options: options.filter((o) => o.active || saved?.optionIds.includes(o.id)),
    lastPlan: plan[0]?.labels ?? [],
    others,
    editing: reportEditing(session, saved !== null, now),
    report: saved && {
      ...saved,
      submittedAt: new Date(saved.submittedAt).toISOString(),
      status: reportStatus(session, { isDue: true, submittedAt: new Date(saved.submittedAt) }, now),
    },
  };
}

/** What saving needs to know, looked up once for a whole batch. */
export interface SaveContext {
  versionId: number;
  userId: string;
  mutationId: string;
  /** By the device's clock. */
  sentAt: Date;
  receivedAt: Date;
  /** Null while the person still has access. */
  accessEndedAt: Date | null;
  sessions: Session[];
  current: Session | null;
  optionsFor: (subject: Subject) => Promise<FormOption[]>;
}

const CONFLICT: SyncOutcome = {
  status: 'conflict',
  error: 'This report was already saved or changed somewhere else. Open it to choose which one to keep.',
};
const refused = (error: string): SyncOutcome => ({ status: 'refused', error });

export async function saveReport(db: Database, context: SaveContext, input: SaveReport): Promise<SyncOutcome> {
  const { receivedAt, accessEndedAt } = context;
  const session = findReachable(context, input.sessionId);
  if (!session) return refused('This session is not in your version.');
  if (!hasStarted(session, receivedAt)) return refused('Reports open on the day of the session.');
  const time = correctSubmitTime(
    {
      openedAt: input.openedAt ? new Date(input.openedAt) : null,
      submittedAt: new Date(input.submittedAt),
      sentAt: context.sentAt,
    },
    receivedAt,
    session,
  );
  if (accessEndedAt && time.submittedAt > accessEndedAt) return refused('You no longer have access to this version.');

  const [assigned, saved, options] = await Promise.all([
    findAssigned(db, context, input),
    findReport(db, context, input),
    context.optionsFor(input.subject),
  ]);
  if (!assigned) return holdReport(db, context, input, time, options);
  if (!assigned.moduleTitle) return refused('ERDA needs to set a tier for this tutee first.');
  // An edit made in time still counts when it arrives later.
  if (reportEditing(session, saved !== null, time.submittedAt) === 'closed') return refused('Editing closed on Monday.');
  if ((saved?.version ?? 0) !== input.baseVersion) return CONFLICT;

  const problem = optionProblem(input.optionIds, options, {
    assignmentsAllowed: assigned.assignmentsAllowed,
    alreadyPicked: saved?.optionIds ?? [],
  });
  if (problem) return refused(problem);

  const version = await writeReport(db, context, input, time);
  if (version !== null) return { status: 'saved', version };
  // The tutee may have been given to someone else a moment ago.
  return (await findAssigned(db, context, input)) ? CONFLICT : holdReport(db, context, input, time, options);
}

/**
 * Keeps a report whose tutee isn't this tutor's any more, for ERDA to accept or dismiss.
 * Sending it again before ERDA decides replaces the answers.
 */
async function holdReport(
  db: Database,
  { versionId, userId, mutationId, receivedAt }: SaveContext,
  input: SaveReport,
  time: SubmitTime,
  options: FormOption[],
): Promise<SyncOutcome> {
  const problem = optionProblem(input.optionIds, options, { assignmentsAllowed: true, alreadyPicked: input.optionIds });
  if (problem) return refused(problem);
  const answers = reportAnswersSchema.parse(input); // drops everything that isn't an answer
  const rows = await select(
    db,
    `WITH held AS (
       INSERT INTO held_reports (version_id, session_id, tutee_id, subject, tutor_id, answers, opened_at, submitted_at,
                                 received_at, clock_offset_ms, time_flagged)
       SELECT $1, $2::int, tutee_id, $4::subject, $5::uuid, $6::jsonb, $7::timestamptz, $8::timestamptz,
              $9::timestamptz, $10::int, $11::boolean
       FROM enrollments WHERE version_id = $1 AND tutee_id = $3::uuid
       ON CONFLICT (session_id, tutee_id, subject, tutor_id) DO UPDATE SET answers = excluded.answers
       WHERE held_reports.decided_at IS NULL
       RETURNING id
     ), logged AS (
       INSERT INTO mutations (id, user_id, kind, result) SELECT $12::uuid, $5::uuid, 'report', '{"status":"held"}' FROM held
     )
     SELECT id FROM held`,
    [
      versionId,
      input.sessionId,
      input.tuteeId,
      input.subject,
      userId,
      JSON.stringify(answers),
      time.openedAt?.toISOString() ?? null,
      time.submittedAt.toISOString(),
      receivedAt.toISOString(),
      time.clockOffsetMs,
      time.flagged,
      mutationId,
    ],
  );
  return rows.length > 0 ? { status: 'held' } : refused("This tutee isn't assigned to you.");
}

/**
 * Saves the report, its choices, the tutee's move and the mutation in one statement, so it is all saved or not at all.
 * An edit keeps the first submit time, tier and lesson. Null if someone else got there first.
 */
async function writeReport(
  db: Database,
  { versionId, userId, mutationId, receivedAt }: SaveContext,
  input: SaveReport,
  time: SubmitTime,
): Promise<number | null> {
  const [row] = await select<{ version: number }>(
    db,
    `WITH saved AS (
       INSERT INTO reports (id, session_id, tutee_id, subject, tutor_id, module_id, tier, lesson, finished, worksheet,
                            understanding, participation, last_plan_helped, ready, notes, opened_at, submitted_at,
                            received_at, clock_offset_ms, time_flagged)
       SELECT $1::uuid, a.session_id, a.tutee_id, a.subject, a.tutor_id, l.module_id, p.tier, p.lesson, $6::smallint, $7::smallint,
              $8::smallint, $9::smallint, $10::smallint, $11::readiness, $12, $13::timestamptz, $14::timestamptz,
              $15::timestamptz, $16::int, $17::boolean
       FROM assignments a
       JOIN groups g ON g.id = a.group_id
       JOIN LATERAL (${placementThatDay('$18')}) p ON true
       JOIN path_lessons l ON (l.version_id, l.subject, l.tier, l.grade, l.lesson) = ($18, a.subject, p.tier, g.grade, p.lesson)
       WHERE a.session_id = $2 AND a.tutee_id = $3::uuid AND a.subject = $4::subject AND a.tutor_id = $5::uuid
       FOR SHARE OF a -- waits for a reassignment that is happening now, then checks the tutor again
       ON CONFLICT (session_id, tutee_id, subject) DO UPDATE SET
         finished = excluded.finished, worksheet = excluded.worksheet, understanding = excluded.understanding,
         participation = excluded.participation, last_plan_helped = excluded.last_plan_helped,
         ready = excluded.ready, notes = excluded.notes, version = reports.version + 1
       WHERE reports.version = $19 AND reports.tutor_id = excluded.tutor_id
       RETURNING id, version, session_id, tutee_id, subject, tier, lesson, module_id, ready
     ), ${moveUp('$18')}, removed AS (
       DELETE FROM report_options WHERE report_id IN (SELECT id FROM saved) AND option_id <> ALL ($20::int[])
     ), added AS (
       INSERT INTO report_options (report_id, option_id)
       SELECT saved.id, picked.id FROM saved, unnest($20::int[]) AS picked (id)
       ON CONFLICT DO NOTHING
     ), logged AS (
       INSERT INTO mutations (id, user_id, kind, result)
       SELECT $21::uuid, $5::uuid, 'report', jsonb_build_object('status', 'saved', 'version', version) FROM saved
     )
     SELECT version FROM saved`,
    [
      input.id,
      input.sessionId,
      input.tuteeId,
      input.subject,
      userId,
      input.finished,
      input.worksheet,
      input.understanding,
      input.participation,
      input.lastPlanHelped,
      input.ready,
      input.notes.trim(),
      time.openedAt?.toISOString() ?? null,
      time.submittedAt.toISOString(),
      receivedAt.toISOString(),
      time.clockOffsetMs,
      time.flagged,
      versionId,
      input.baseVersion,
      input.optionIds,
      mutationId,
    ],
  );
  return row?.version ?? null;
}
