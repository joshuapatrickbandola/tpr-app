import type { MyModule, MyModules, SaveFeedback, SyncOutcome } from '@tpr/shared';
import { select, type Database } from './database';
import { NEWEST_FILES } from './files';
import { placementThatDay } from './placements';
import { findRound, listSessions } from './sessions';

/** What a tutor teaches this session, with what they taught before in the round, so they can still edit that feedback. */
export async function listMyModules(db: Database, { versionId, userId }: { versionId: number; userId: string }): Promise<MyModules> {
  const { current } = await listSessions(db, versionId, new Date());
  const roundId = await findRound(db, versionId, current);
  if (roundId === null) return { roundId, modules: [] };
  const modules = await select<MyModule>(
    db,
    `WITH mine AS (
       SELECT a.session_id, t.first_name, coalesce(rep.module_id, l.module_id) AS module_id
       FROM assignments a
       JOIN sessions s ON s.id = a.session_id
       JOIN tutees t ON t.id = a.tutee_id
       JOIN groups g ON g.id = a.group_id
       LEFT JOIN reports rep ON (rep.session_id, rep.tutee_id, rep.subject) = (a.session_id, a.tutee_id, a.subject)
       LEFT JOIN LATERAL (${placementThatDay('$1')}) p ON true
       LEFT JOIN path_lessons l ON (l.version_id, l.subject, l.tier, l.grade, l.lesson) = ($1, a.subject, p.tier, g.grade, p.lesson)
       WHERE a.tutor_id = $2 AND s.round_id = $3 AND (a.session_id = $4 OR rep.id IS NOT NULL)
     )
     SELECT m.id, m.subject, m.number, m.title, m.objectives, ${NEWEST_FILES} AS files,
            coalesce(array_agg(mine.first_name ORDER BY mine.first_name) FILTER (WHERE mine.session_id = $4), '{}') AS tutees,
            CASE WHEN f.id IS NOT NULL THEN
              json_build_object('unclear', f.unclear, 'improve', f.improve, 'worked', f.worked, 'version', f.version) END AS feedback
     FROM modules m
     LEFT JOIN mine ON mine.module_id = m.id
     LEFT JOIN module_feedback f ON f.module_id = m.id AND f.tutor_id = $2 AND f.round_id = $3
     WHERE m.version_id = $1 AND (mine.module_id IS NOT NULL OR f.id IS NOT NULL)
     GROUP BY m.id, f.id ORDER BY m.subject, m.number`,
    [versionId, userId, roundId, current?.id ?? null],
  );
  return { roundId, modules };
}

/**
 * Saves feedback for one tutor, module and round. It doesn't check assignments,
 * so nothing is lost when a tutee is reassigned while the feedback waits offline.
 */
export async function saveFeedback(
  db: Database,
  { versionId, userId, mutationId }: { versionId: number; userId: string; mutationId: string },
  input: SaveFeedback,
): Promise<SyncOutcome> {
  const [row] = await select<{ isHere: boolean; version: number | null }>(
    db,
    `WITH place AS (
       SELECT m.id AS module_id, r.id AS round_id FROM modules m JOIN rounds r ON r.version_id = m.version_id
       WHERE m.version_id = $1 AND m.id = $3 AND r.id = $4
     ), saved AS (
       INSERT INTO module_feedback AS f (id, tutor_id, module_id, round_id, unclear, improve, worked)
       SELECT gen_random_uuid(), $2::uuid, module_id, round_id, $5, $6, $7 FROM place
       ON CONFLICT (tutor_id, module_id, round_id) DO UPDATE SET
         unclear = excluded.unclear, improve = excluded.improve, worked = excluded.worked, version = f.version + 1
       WHERE f.version = $8
       RETURNING version
     ), logged AS (
       INSERT INTO mutations (id, user_id, kind, result)
       SELECT $9::uuid, $2::uuid, 'moduleFeedback', jsonb_build_object('status', 'saved', 'version', version) FROM saved
     )
     SELECT EXISTS (SELECT FROM place) AS "isHere", (SELECT version FROM saved) AS version`,
    [versionId, userId, input.moduleId, input.roundId, input.unclear.trim(), input.improve.trim(), input.worked.trim(), input.baseVersion, mutationId],
  );
  if (!row!.isHere) return { status: 'refused', error: 'This module is not in your version.' };
  return row!.version === null
    ? { status: 'conflict', error: 'You changed this feedback on another device. Open it to choose what to keep.' }
    : { status: 'saved', version: row!.version };
}
