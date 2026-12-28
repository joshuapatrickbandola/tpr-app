import type { Board, BoardAssignment, BoardTutee, BoardTutor, MarkTutee, MarkTutor, Presence, Subject, SyncOutcome } from '@tpr/shared';
import { select, type Database } from './database';
import { findReachable, findRound, listSessions, type Session } from './sessions';

const latestTier = (subject: Subject) =>
  `(SELECT tier FROM placements WHERE version_id = $1 AND tutee_id = e.tutee_id AND subject = '${subject}' ORDER BY id DESC LIMIT 1)`;

type Row = Omit<BoardTutee, 'conflict'> & { hasConflict: boolean; firstBy: string | null; secondBy: string | null };

/** Every tutee and tutor in the version, with attendance and assignments for the current session. */
export async function getBoard(db: Database, versionId: number): Promise<Board> {
  const { current } = await listSessions(db, versionId, new Date());
  const round = await findRound(db, versionId, current);
  const tuteeRows = select<Row>(
    db,
    `SELECT t.id, t.first_name AS "firstName", t.last_name AS "lastName", e.grade, g.math, g.english,
            ${latestTier('math')} AS "mathTier", ${latestTier('english')} AS "englishTier",
            a.status, coalesce(a.version, 0) AS version, a.conflict_status IS NOT NULL AS "hasConflict",
            u1.full_name AS "firstBy", u2.full_name AS "secondBy"
     FROM enrollments e
     JOIN tutees t ON t.id = e.tutee_id
     LEFT JOIN LATERAL (
       SELECT max(g.number) FILTER (WHERE g.subject = 'math') AS math, max(g.number) FILTER (WHERE g.subject = 'english') AS english
       FROM group_members gm JOIN groups g ON g.id = gm.group_id
       WHERE gm.tutee_id = e.tutee_id AND gm.round_id = $3 AND gm.left_at IS NULL
     ) g ON true
     LEFT JOIN tutee_attendance a ON a.tutee_id = e.tutee_id AND a.session_id = $2
     LEFT JOIN users u1 ON u1.id = a.marked_by
     LEFT JOIN users u2 ON u2.id = a.conflict_by
     WHERE e.version_id = $1 AND e.left_at IS NULL
     ORDER BY e.grade, t.last_name, t.first_name`,
    [versionId, current?.id ?? null, round],
  );
  const tutorRows = select<BoardTutor>(
    db,
    `SELECT u.id, u.full_name AS name,
            coalesce((SELECT json_agg(DISTINCT g.grade) FROM assignments a JOIN groups g ON g.id = a.group_id
                      WHERE a.session_id = $2 AND a.tutor_id = u.id), '[]') AS assigned,
            coalesce((SELECT json_agg(json_build_object('grade', ta.grade, 'status', ta.status, 'version', ta.version))
                      FROM tutor_attendance ta WHERE ta.session_id = $2 AND ta.tutor_id = u.id), '[]') AS marks
     FROM version_members m JOIN users u ON u.id = m.user_id
     WHERE m.version_id = $1 AND m.removed_at IS NULL
     ORDER BY u.full_name`,
    [versionId, current?.id ?? null],
  );
  const assignmentRows = select<BoardAssignment>(
    db,
    `SELECT a.tutee_id AS "tuteeId", a.subject, g.grade, g.number AS "group", a.tutor_id AS "tutorId", u.full_name AS "tutorName",
            EXISTS (SELECT FROM reports r
                    WHERE (r.session_id, r.tutee_id, r.subject) = (a.session_id, a.tutee_id, a.subject)) AS "hasReport"
     FROM assignments a JOIN groups g ON g.id = a.group_id JOIN users u ON u.id = a.tutor_id
     WHERE a.session_id = $1`,
    [current?.id ?? null],
  );
  const [rows, tutors, assignments] = await Promise.all([tuteeRows, tutorRows, assignmentRows]);
  return {
    tutors,
    assignments,
    session: current && { id: current.id, number: current.number, heldOn: current.heldOn },
    tutees: rows.map(({ hasConflict, firstBy, secondBy, ...tutee }) => ({
      ...tutee,
      conflict: hasConflict ? { firstBy: firstBy ?? '', secondBy: secondBy ?? '' } : null,
    })),
  };
}

const WRONG_SESSION = 'This session is not in your version.';

interface MarkContext {
  versionId: number;
  userId: string;
  mutationId: string;
  sessions: Session[];
  current: Session | null;
}

/**
 * Saves one mark. Someone who saw the newest answer can change it, which also settles a disagreement.
 * A different answer from someone who hadn't seen it is kept beside the first one, for someone to settle.
 */
export async function markTutee(db: Database, context: MarkContext, mark: MarkTutee): Promise<SyncOutcome> {
  if (!findReachable(context, mark.sessionId)) return { status: 'refused', error: WRONG_SESSION };
  // "sees": they saw this answer, or they are only changing their own.
  const sees = '(a.version = $5 OR (a.marked_by = excluded.marked_by AND a.conflict_status IS NULL))';
  const differs = 'a.status <> excluded.status';
  const [saved] = await select<{ version: number }>(
    db,
    `WITH saved AS (
       INSERT INTO tutee_attendance AS a (session_id, tutee_id, status, marked_by)
       SELECT $1, e.tutee_id, $3::presence, $4::uuid FROM enrollments e
       WHERE e.version_id = $6 AND e.tutee_id = $2::uuid AND e.left_at IS NULL
       ON CONFLICT (session_id, tutee_id) DO UPDATE SET
         status = CASE WHEN ${sees} THEN excluded.status ELSE a.status END,
         marked_by = CASE WHEN ${sees} THEN excluded.marked_by ELSE a.marked_by END,
         conflict_status = CASE WHEN ${sees} THEN NULL WHEN ${differs} THEN excluded.status ELSE a.conflict_status END,
         conflict_by = CASE WHEN ${sees} THEN NULL
                            WHEN ${differs} AND a.conflict_status IS NULL THEN excluded.marked_by ELSE a.conflict_by END,
         version = a.version + CASE WHEN ${sees} THEN (${differs} OR a.conflict_status IS NOT NULL)::int
                                    ELSE (${differs} AND a.conflict_status IS NULL)::int END,
         updated_at = now()
       -- Beside someone else's answer, their starting version stays, so their next tap can't settle it unseen.
       RETURNING CASE WHEN conflict_status IS NULL THEN version ELSE $5 END AS version
     ), logged AS (
       INSERT INTO mutations (id, user_id, kind, result)
       SELECT $7::uuid, $4::uuid, 'attendance', jsonb_build_object('status', 'saved', 'version', version) FROM saved
     )
     SELECT version FROM saved`,
    [mark.sessionId, mark.tuteeId, mark.status satisfies Presence, context.userId, mark.baseVersion, context.versionId, context.mutationId],
  );
  return saved ? { status: 'saved', version: saved.version } : { status: 'refused', error: 'This tutee is not in your version.' };
}

/**
 * Saves one tutor's mark for one half. A different answer from someone who hadn't seen the newest one
 * isn't saved. They get told, and can mark again.
 */
export async function markTutor(db: Database, context: MarkContext, mark: MarkTutor): Promise<SyncOutcome> {
  if (!findReachable(context, mark.sessionId)) return { status: 'refused', error: WRONG_SESSION };
  const [saved] = await select<{ version: number }>(
    db,
    `WITH saved AS (
       INSERT INTO tutor_attendance AS a (session_id, tutor_id, grade, status, marked_by)
       SELECT $1, m.user_id, $8::smallint, $3::presence, $4::uuid FROM version_members m
       WHERE m.version_id = $6 AND m.user_id = $2::uuid AND m.removed_at IS NULL
       ON CONFLICT (session_id, tutor_id, grade) DO UPDATE SET
         status = excluded.status,
         marked_by = CASE WHEN a.status = excluded.status THEN a.marked_by ELSE excluded.marked_by END,
         version = a.version + (a.status <> excluded.status)::int,
         updated_at = now()
       WHERE a.version = $5 OR a.marked_by = excluded.marked_by OR a.status = excluded.status
       RETURNING version
     ), logged AS (
       INSERT INTO mutations (id, user_id, kind, result)
       SELECT $7::uuid, $4::uuid, 'tutorAttendance', jsonb_build_object('status', 'saved', 'version', version) FROM saved
     )
     SELECT version FROM saved`,
    [mark.sessionId, mark.tutorId, mark.status, context.userId, mark.baseVersion, context.versionId, context.mutationId, mark.grade],
  );
  if (saved) return { status: 'saved', version: saved.version };
  const [member] = await select(
    db,
    'SELECT 1 FROM version_members WHERE version_id = $1 AND user_id = $2 AND removed_at IS NULL',
    [context.versionId, mark.tutorId],
  );
  if (!member) return { status: 'refused', error: 'This tutor is not in your version.' };
  const other = mark.status === 'present' ? 'absent' : 'present';
  return { status: 'conflict', error: `Someone else already marked them ${other}, so that stays. If it's wrong, mark them again.` };
}
