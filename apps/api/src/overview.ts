import { hasStarted, isReportDue, needsTutor, type Overview, type OverviewReport, type Presence } from '@tpr/shared';
import { getBoard } from './attendance';
import { select, type Database } from './database';
import { listSessions } from './sessions';

type Row = OverviewReport & { tuteePresence: Presence | null; tutorPresence: Presence | null };

/**
 * One session's summary for ERDA. Without `askedFor`, it is the newest session that has started, so missing
 * reports stay on screen from Tuesday until the next Saturday. Null if they asked for a session that isn't there.
 */
export async function getOverview(db: Database, versionId: number, askedFor: number | null): Promise<Overview | null> {
  const now = new Date();
  const { sessions, current } = await listSessions(db, versionId, now);
  const started = sessions.filter((s) => hasStarted(s, now));
  const listed = started.length > 0 ? started : sessions.slice(-1);
  const session = askedFor === null ? listed[0] : listed.find((s) => s.id === askedFor);
  if (askedFor !== null && !session) return null;

  const [rows, board, [waiting], [held], [requests], [comments]] = await Promise.all([
    select<Row>(
      db,
      `SELECT a.tutee_id AS "tuteeId", t.first_name AS "firstName", t.last_name AS "lastName", g.grade, a.subject,
              a.tutor_id AS "tutorId", u.full_name AS "tutorName", r.id IS NOT NULL AS "isIn",
              ta.status AS "tuteePresence", va.status AS "tutorPresence",
              CASE WHEN r.ready = 'review' THEN m.title END AS review,
              coalesce((SELECT json_agg(o.label ORDER BY o.sort) FROM report_options ro JOIN form_options o ON o.id = ro.option_id
                        WHERE ro.report_id = r.id AND o.question = 'follow_up' AND NOT o.exclusive), '[]') AS "followUps"
       FROM assignments a
       JOIN tutees t ON t.id = a.tutee_id
       JOIN users u ON u.id = a.tutor_id
       JOIN groups g ON g.id = a.group_id
       LEFT JOIN reports r ON (r.session_id, r.tutee_id, r.subject) = (a.session_id, a.tutee_id, a.subject)
       LEFT JOIN modules m ON m.id = r.module_id
       LEFT JOIN tutee_attendance ta ON ta.session_id = a.session_id AND ta.tutee_id = a.tutee_id
       LEFT JOIN tutor_attendance va ON va.session_id = a.session_id AND va.tutor_id = a.tutor_id AND va.grade = g.grade
       WHERE a.session_id = $1 ORDER BY t.last_name, t.first_name, a.subject`,
      [session?.id ?? null],
    ),
    session && session === current && hasStarted(session, now) ? getBoard(db, versionId) : null,
    select<{ n: number }>(
      db,
      `SELECT count(*)::int AS n FROM (
         SELECT DISTINCT ON (p.tutee_id, p.subject) p.awaiting_assessment FROM placements p
         JOIN enrollments e ON e.version_id = p.version_id AND e.tutee_id = p.tutee_id AND e.left_at IS NULL
         WHERE p.version_id = $1 ORDER BY p.tutee_id, p.subject, p.id DESC
       ) newest WHERE awaiting_assessment`,
      [versionId],
    ),
    select<{ n: number }>(db, 'SELECT count(*)::int AS n FROM held_reports WHERE version_id = $1 AND decided_at IS NULL', [versionId]),
    select<{ n: number }>(db, `SELECT count(*)::int AS n FROM join_requests WHERE version_id = $1 AND status = 'waiting'`, [versionId]),
    select<{ n: number }>(db, 'SELECT count(*)::int AS n FROM comments WHERE version_id = $1 AND resolved_at IS NULL', [versionId]),
  ]);

  const assigned = new Map(board?.assignments.map((a) => [`${a.tuteeId} ${a.subject}`, a]));
  return {
    sessions: listed.map(({ id, number, heldOn }) => ({ id, number, heldOn })),
    sessionId: session?.id ?? null,
    isOver: session !== undefined && now > session.extendedUntil,
    reports: rows
      .filter((r) => r.isIn || isReportDue(r.tuteePresence, r.tutorPresence))
      .map(({ tuteePresence: _, tutorPresence: __, ...report }) => report),
    needTutor: (board?.tutees ?? []).reduce(
      (n, t) => n + (['math', 'english'] as const).filter((s) => needsTutor(board!, t, assigned.get(`${t.id} ${s}`))).length,
      0,
    ),
    conflicts: (board?.tutees ?? []).filter((t) => t.conflict).map((t) => `${t.lastName}, ${t.firstName}`),
    assessments: waiting!.n,
    held: held!.n,
    requests: requests!.n,
    comments: comments!.n,
  };
}
