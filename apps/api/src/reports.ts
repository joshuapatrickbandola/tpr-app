import {
  correctSubmitTime,
  optionProblem,
  reportEditing,
  reportStatus,
  type FormOption,
  type ReportAnswers,
  type ReportForm,
  type SaveReport,
  type Subject,
  type Tier,
} from '@tpr/shared';
import { select, type Database } from './database';
import { reachableSession, type Session } from './sessions';
import type { Access } from './tutees';

interface Place {
  sessionId: number;
  tuteeId: string;
  subject: Subject;
}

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
}

type SavedReport = Omit<ReportAnswers, 'optionIds'> & {
  id: string;
  version: number;
  submittedAt: string | Date;
  optionIds: number[];
};

/** The report for a place, if this tutor may see it. Only looks at their own assignment. */
async function findReport(db: Database, access: Access, place: Place): Promise<SavedReport | null> {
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

function listOptions(db: Database, access: Access, subject: Subject): Promise<FormOption[]> {
  return select<FormOption>(
    db,
    `SELECT id, question, label, exclusive, needs_assignments AS "needsAssignments", active
     FROM form_options WHERE version_id = $1 AND (subject IS NULL OR subject = $2) ORDER BY question, sort`,
    [access.versionId, subject],
  );
}

async function findAssigned(db: Database, access: Access, place: Place): Promise<Assigned | null> {
  // A sent report keeps the tier and lesson it had that day.
  const [assigned] = await select<Assigned>(
    db,
    `SELECT t.first_name AS "firstName", t.last_name AS "lastName", g.grade, t.health_note AS "healthNote",
            t.assignments_allowed AS "assignmentsAllowed", g.number AS "group", g.slot, p.tier, p.lesson,
            m.title AS "moduleTitle", coalesce(l.continued, false) AS continued,
            nm.title AS "nextTitle", coalesce(nl.continued, false) AS "nextContinued"
     FROM assignments a
     JOIN tutees t ON t.id = a.tutee_id
     JOIN groups g ON g.id = a.group_id
     LEFT JOIN LATERAL (
       SELECT tier, lesson FROM (
         SELECT tier, lesson, 1 AS choice, 0::bigint AS id FROM reports
         WHERE (session_id, tutee_id, subject) = (a.session_id, a.tutee_id, a.subject)
         UNION ALL
         SELECT tier, lesson, 2, id FROM placements
         WHERE version_id = $5 AND tutee_id = a.tutee_id AND subject = a.subject
       ) either ORDER BY choice, id DESC LIMIT 1
     ) p ON true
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
  const session = await reachableSession(db, access.versionId, place.sessionId, now);
  if (!session) return null;
  const [assigned, saved, options, plan, others] = await Promise.all([
    findAssigned(db, access, place),
    findReport(db, access, place),
    listOptions(db, access, place.subject),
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
    session: { id: session.id, number: session.number, heldOn: session.heldOn },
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

export type SaveResult =
  | { ok: true; version: number }
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'refused' | 'conflict' | 'invalid'; error: string };

const CHANGED = 'This report was already saved or changed somewhere else. Go back and open it again to see it.';

export async function saveReport(db: Database, access: Access, input: SaveReport): Promise<SaveResult> {
  const receivedAt = new Date();
  const session = await reachableSession(db, access.versionId, input.sessionId, receivedAt);
  if (!session) return { ok: false, reason: 'not_found' };
  const [assigned, saved, options] = await Promise.all([
    findAssigned(db, access, input),
    findReport(db, access, input),
    listOptions(db, access, input.subject),
  ]);
  if (!assigned) return { ok: false, reason: 'not_found' };
  if (!assigned.moduleTitle) return { ok: false, reason: 'refused', error: 'ERDA needs to set a tier for this tutee first.' };

  const editing = reportEditing(session, saved !== null, receivedAt);
  if (editing === 'not_yet') return { ok: false, reason: 'refused', error: 'Reports open on the day of the session.' };
  if (editing === 'closed') return { ok: false, reason: 'refused', error: 'Editing closed on Monday.' };
  if ((saved?.version ?? 0) !== input.baseVersion) return { ok: false, reason: 'conflict', error: CHANGED };

  const problem = optionProblem(input.optionIds, options, {
    assignmentsAllowed: assigned.assignmentsAllowed,
    alreadyPicked: saved?.optionIds ?? [],
  });
  if (problem) return { ok: false, reason: 'invalid', error: problem };

  const version = await writeReport(db, access, input, session, receivedAt);
  return version === null ? { ok: false, reason: 'conflict', error: CHANGED } : { ok: true, version };
}

/**
 * Saves the report and its choices in one statement, so it is all saved or not at all.
 * An edit keeps the first submit time, tier and lesson. Null if someone else got there first.
 */
async function writeReport(
  db: Database,
  access: Access,
  input: SaveReport,
  session: Session,
  receivedAt: Date,
): Promise<number | null> {
  const time = correctSubmitTime(
    {
      openedAt: input.openedAt ? new Date(input.openedAt) : null,
      submittedAt: new Date(input.submittedAt),
      sentAt: new Date(input.sentAt),
    },
    receivedAt,
    session,
  );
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
       JOIN LATERAL (
         SELECT tier, lesson FROM placements
         WHERE version_id = $18 AND tutee_id = a.tutee_id AND subject = a.subject ORDER BY id DESC LIMIT 1
       ) p ON true
       JOIN path_lessons l ON (l.version_id, l.subject, l.tier, l.grade, l.lesson) = ($18, a.subject, p.tier, g.grade, p.lesson)
       WHERE a.session_id = $2 AND a.tutee_id = $3::uuid AND a.subject = $4::subject AND a.tutor_id = $5::uuid
       ON CONFLICT (session_id, tutee_id, subject) DO UPDATE SET
         finished = excluded.finished, worksheet = excluded.worksheet, understanding = excluded.understanding,
         participation = excluded.participation, last_plan_helped = excluded.last_plan_helped,
         ready = excluded.ready, notes = excluded.notes, version = reports.version + 1
       WHERE reports.version = $19 AND reports.tutor_id = excluded.tutor_id
       RETURNING id, version
     ), removed AS (
       DELETE FROM report_options WHERE report_id IN (SELECT id FROM saved) AND option_id <> ALL ($20::int[])
     ), added AS (
       INSERT INTO report_options (report_id, option_id)
       SELECT saved.id, picked.id FROM saved, unnest($20::int[]) AS picked (id)
       ON CONFLICT DO NOTHING
     )
     SELECT version FROM saved`,
    [
      input.id,
      input.sessionId,
      input.tuteeId,
      input.subject,
      access.userId,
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
      access.versionId,
      input.baseVersion,
      input.optionIds,
    ],
  );
  return row?.version ?? null;
}
