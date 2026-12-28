import { hasStarted, isReportDue, reportStatus, type Bootstrap, type Presence, type Subject, type Tier } from '@tpr/shared';
import { select, type Database } from './database';
import { listSessions } from './sessions';
import type { Access } from './tutees';

interface Row {
  tuteeId: string;
  firstName: string;
  lastName: string;
  subject: Subject;
  group: number;
  tier: Tier | null;
  submittedAt: string | Date | null;
  tuteePresence: Presence | null;
  tutorPresence: Presence | null;
  moduleId: number | null;
  hasFeedback: boolean;
}

/**
 * A tutor's own work for one session: this one, or a past one they pick.
 * Returns null for a session that doesn't exist here or hasn't come up yet.
 */
export async function bootstrap(db: Database, access: Access, askedFor: number | null): Promise<Bootstrap | null> {
  const now = new Date();
  const { sessions, current } = await listSessions(db, access.versionId, now);
  const reachable = sessions.filter((s) => current && s.heldOn <= current.heldOn);
  const session = askedFor === null ? current : reachable.find((s) => s.id === askedFor);
  if (askedFor !== null && !session) return null;
  if (!session) return { sessions: [], sessionId: null, reports: [], moduleReportsDue: 0 };

  const rows = await select<Row>(
    db,
    `SELECT a.tutee_id AS "tuteeId", t.first_name AS "firstName", t.last_name AS "lastName", a.subject,
            g.number AS "group", coalesce(rep.tier, p.tier) AS tier, rep.submitted_at AS "submittedAt",
            ta.status AS "tuteePresence", va.status AS "tutorPresence", l.module_id AS "moduleId",
            EXISTS (SELECT FROM module_feedback f
                    WHERE f.tutor_id = $2 AND f.module_id = l.module_id AND f.round_id = g.round_id) AS "hasFeedback"
     FROM assignments a
     JOIN tutees t ON t.id = a.tutee_id
     JOIN groups g ON g.id = a.group_id
     LEFT JOIN reports rep ON (rep.session_id, rep.tutee_id, rep.subject) = (a.session_id, a.tutee_id, a.subject)
     LEFT JOIN tutee_attendance ta ON ta.session_id = a.session_id AND ta.tutee_id = a.tutee_id
     LEFT JOIN tutor_attendance va ON va.session_id = a.session_id AND va.tutor_id = a.tutor_id AND va.grade = g.grade
     LEFT JOIN LATERAL (
       SELECT tier, lesson FROM placements
       WHERE version_id = $3 AND tutee_id = a.tutee_id AND subject = a.subject ORDER BY id DESC LIMIT 1
     ) p ON true
     LEFT JOIN path_lessons l ON l.version_id = $3 AND l.subject = a.subject AND l.tier = p.tier
       AND l.grade = g.grade AND l.lesson = p.lesson
     WHERE a.session_id = $1 AND a.tutor_id = $2
     ORDER BY g.slot, t.last_name, t.first_name`,
    [session.id, access.userId, access.versionId],
  );

  const wantsFeedback = session === current && hasStarted(session, now);
  const modules = new Set(rows.filter((row) => row.moduleId && !row.hasFeedback).map((row) => row.moduleId));
  return {
    sessions: reachable.map(({ id, number, heldOn, dueAt, extendedUntil }) => ({
      id,
      number,
      heldOn,
      dueAt: dueAt.toISOString(),
      extendedUntil: extendedUntil.toISOString(),
    })),
    sessionId: session.id,
    reports: rows.map(({ tuteeId, firstName, lastName, subject, group, tier, submittedAt, tuteePresence, tutorPresence }) => ({
      tuteeId,
      firstName,
      lastName,
      subject,
      group,
      tier,
      status: reportStatus(
        session,
        { isDue: isReportDue(tuteePresence, tutorPresence), submittedAt: submittedAt ? new Date(submittedAt) : null },
        now,
      ),
    })),
    moduleReportsDue: wantsFeedback ? modules.size : 0,
  };
}
