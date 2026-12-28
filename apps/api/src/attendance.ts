import type { Board, BoardTutee, MarkTutee, Presence, SyncOutcome } from '@tpr/shared';
import { select, type Database } from './database';
import { findReachable, listSessions, type Session } from './sessions';

type Row = Omit<BoardTutee, 'conflict'> & { hasConflict: boolean; firstBy: string | null; secondBy: string | null };

/** Everyone in the version, with their groups and attendance for the current session. */
export async function getBoard(db: Database, versionId: number): Promise<Board> {
  const { current } = await listSessions(db, versionId, new Date());
  const rows = await select<Row>(
    db,
    `SELECT t.id, t.first_name AS "firstName", t.last_name AS "lastName", e.grade, g.math, g.english,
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
    [versionId, current?.id ?? null, current?.roundId ?? null],
  );
  return {
    session: current && { id: current.id, number: current.number, heldOn: current.heldOn },
    tutees: rows.map(({ hasConflict, firstBy, secondBy, ...tutee }) => ({
      ...tutee,
      conflict: hasConflict ? { firstBy: firstBy ?? '', secondBy: secondBy ?? '' } : null,
    })),
  };
}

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
  if (!findReachable(context, mark.sessionId)) return { status: 'refused', error: 'This session is not in your version.' };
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
