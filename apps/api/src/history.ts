import { can, reportStatus, type Question, type Subject, type Tier, type TuteeProfile, type TuteeReport } from '@tpr/shared';
import { select, type Database } from './database';
import { listSessions } from './sessions';
import { visibleSubjects, type Access } from './tutees';

/**
 * The subjects whose reports this person may read, for a tutee whose `visible` subjects they can see.
 * Null for DEE, who see tutees but no reports.
 */
function readableSubjects({ actor }: Access, visible: Subject[]): Subject[] | null {
  return actor.as === 'tutor' || can(actor, 'seeAllReports') ? visible : null;
}

/** A tutee's reports in this version, newest first. Includes the ones earlier tutors sent. */
export async function listTuteeReports(
  db: Database,
  access: Access,
  tuteeId: string,
  visible: Subject[],
): Promise<TuteeProfile['reports']> {
  const subjects = readableSubjects(access, visible);
  if (!subjects) return undefined;
  return select(
    db,
    `SELECT s.id AS "sessionId", s.number AS session, r.subject, u.full_name AS "tutorName"
     FROM reports r JOIN sessions s ON s.id = r.session_id JOIN rounds ro ON ro.id = s.round_id
     JOIN users u ON u.id = r.tutor_id
     WHERE ro.version_id = $1 AND r.tutee_id = $2 AND r.subject = ANY ($3::text[]::subject[])
     ORDER BY s.held_on DESC, r.subject`,
    [access.versionId, tuteeId, subjects],
  );
}

interface Row {
  firstName: string;
  lastName: string;
  tutorName: string;
  tier: Tier;
  lesson: number;
  moduleTitle: string;
  continued: boolean;
  submittedAt: string | Date;
  picked: { question: Question; label: string }[];
  answers: Omit<TuteeReport['report'], 'submittedAt' | 'status'>;
}

/** Null when there is no such report or this person can't read it. The two must look the same. */
export async function getTuteeReport(
  db: Database,
  access: Access,
  place: { sessionId: number; tuteeId: string; subject: Subject },
): Promise<TuteeReport | null> {
  const now = new Date();
  const { sessions, current } = await listSessions(db, access.versionId, now);
  const session = sessions.find((s) => s.id === place.sessionId);
  const visible = await visibleSubjects(db, access, current, place.tuteeId);
  if (!session || !visible || !readableSubjects(access, visible)?.includes(place.subject)) return null;

  const [row] = await select<Row>(
    db,
    `SELECT t.first_name AS "firstName", t.last_name AS "lastName", u.full_name AS "tutorName", r.tier, r.lesson,
            m.title AS "moduleTitle", coalesce(l.continued, false) AS continued, r.submitted_at AS "submittedAt",
            (SELECT coalesce(json_agg(json_build_object('question', o.question, 'label', o.label) ORDER BY o.sort), '[]')
             FROM report_options ro JOIN form_options o ON o.id = ro.option_id WHERE ro.report_id = r.id) AS picked,
            json_build_object('finished', r.finished, 'worksheet', r.worksheet, 'understanding', r.understanding,
              'participation', r.participation, 'lastPlanHelped', r.last_plan_helped, 'ready', r.ready,
              'notes', r.notes) AS answers
     FROM reports r
     JOIN assignments a USING (session_id, tutee_id, subject)
     JOIN groups g ON g.id = a.group_id
     JOIN enrollments e ON e.version_id = $4 AND e.tutee_id = r.tutee_id AND e.left_at IS NULL
     JOIN tutees t ON t.id = r.tutee_id
     JOIN users u ON u.id = r.tutor_id
     JOIN modules m ON m.id = r.module_id
     LEFT JOIN path_lessons l ON (l.version_id, l.subject, l.tier, l.grade, l.lesson) = ($4, r.subject, r.tier, g.grade, r.lesson)
     WHERE r.session_id = $1 AND r.tutee_id = $2 AND r.subject = $3`,
    [place.sessionId, place.tuteeId, place.subject, access.versionId],
  );
  if (!row) return null;
  const submittedAt = new Date(row.submittedAt);
  return {
    session: session.number,
    subject: place.subject,
    tutee: { firstName: row.firstName, lastName: row.lastName },
    tutorName: row.tutorName,
    lesson: { tier: row.tier, number: row.lesson, moduleTitle: row.moduleTitle, continued: row.continued },
    picked: row.picked,
    report: {
      ...row.answers,
      submittedAt: submittedAt.toISOString(),
      status: reportStatus(session, { isDue: true, submittedAt }, now),
    },
  };
}
