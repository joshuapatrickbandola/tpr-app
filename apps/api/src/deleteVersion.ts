import type { Deleting } from '@tpr/shared';
import { select, type Database } from './database';
import type { FileStore } from './files';

interface Who {
  versionId: number;
  userId: string;
}

/** SQL for whether a tutee was ever in a version other than $1. Those tutees stay, because that version has their records. */
const isElsewhere = (tutee: string) => `EXISTS (SELECT FROM enrollments o WHERE o.tutee_id = ${tutee} AND o.version_id <> $1)`;

/** What deleting a closed version takes with it. Null when it isn't closed. */
export async function getDeleting(db: Database, versionId: number): Promise<Deleting | null> {
  const [row] = await select<Deleting>(
    db,
    `SELECT (v.closed_at AT TIME ZONE 'Asia/Manila')::date::text AS "closedOn",
            (SELECT count(*)::int FROM reports p JOIN sessions s ON s.id = p.session_id JOIN rounds r ON r.id = s.round_id WHERE r.version_id = v.id)
              + (SELECT count(*)::int FROM held_reports WHERE version_id = v.id AND accepted IS DISTINCT FROM true) AS reports,
            (SELECT count(*)::int FROM comments WHERE version_id = v.id)
              + (SELECT count(*)::int FROM module_feedback f JOIN rounds r ON r.id = f.round_id WHERE r.version_id = v.id) AS comments,
            (SELECT count(*)::int FROM enrollments e WHERE e.version_id = v.id AND NOT ${isElsewhere('e.tutee_id')}) AS "tuteesGone",
            (SELECT count(*)::int FROM enrollments e WHERE e.version_id = v.id AND ${isElsewhere('e.tutee_id')}) AS "tuteesStay"
     FROM versions v WHERE v.id = $1 AND v.status = 'closed'`,
    [versionId],
  );
  return row ?? null;
}

/**
 * Deletes a draft or a closed version and everything that belongs only to it, in one statement. Null when nothing was deleted.
 * A draft goes only if nobody has written in it, and its tutees stay.
 * With a closed version, tutees in no other version go too, with their private details and photo.
 * Volunteers keep their name and email. Those in no other version lose their contact details.
 * PDFs that another version uses stay.
 */
export async function deleteVersion(
  db: Database,
  store: FileStore | undefined,
  { versionId, userId }: Who,
  status: 'draft' | 'closed',
): Promise<{ filesLeft: number } | null> {
  const [gone] = await select<{ keys: string[] }>(
    db,
    `WITH gone AS (
       SELECT v.id, v.status FROM versions v WHERE v.id = $1 AND v.status = $3::version_status AND (v.status = 'closed' OR (
         NOT EXISTS (SELECT FROM reports r JOIN sessions s ON s.id = r.session_id JOIN rounds o ON o.id = s.round_id WHERE o.version_id = v.id)
         AND NOT EXISTS (SELECT FROM held_reports WHERE version_id = v.id)
         AND NOT EXISTS (SELECT FROM comments WHERE version_id = v.id)
         AND NOT EXISTS (SELECT FROM module_feedback f JOIN rounds o ON o.id = f.round_id WHERE o.version_id = v.id)))
       FOR UPDATE
     ), gone_rounds AS (SELECT id FROM rounds WHERE version_id IN (SELECT id FROM gone)
     ), gone_sessions AS (SELECT id FROM sessions WHERE round_id IN (SELECT id FROM gone_rounds)
     ), gone_reports AS (SELECT id FROM reports WHERE session_id IN (SELECT id FROM gone_sessions)
     ), gone_tutees AS (
       SELECT e.tutee_id AS id FROM enrollments e JOIN gone ON gone.id = e.version_id AND gone.status = 'closed' WHERE NOT ${isElsewhere('e.tutee_id')}
     ), d1 AS (DELETE FROM report_options WHERE report_id IN (SELECT id FROM gone_reports)
     ), d2 AS (DELETE FROM placements WHERE version_id IN (SELECT id FROM gone)
     ), d3 AS (DELETE FROM assessments WHERE version_id IN (SELECT id FROM gone)
     ), d4 AS (DELETE FROM reports WHERE id IN (SELECT id FROM gone_reports)
     ), d5 AS (DELETE FROM held_reports WHERE version_id IN (SELECT id FROM gone)
     ), d6 AS (DELETE FROM comments WHERE version_id IN (SELECT id FROM gone)
     ), d7 AS (DELETE FROM module_feedback WHERE round_id IN (SELECT id FROM gone_rounds)
     ), d8 AS (DELETE FROM assignments WHERE session_id IN (SELECT id FROM gone_sessions)
     ), d9 AS (DELETE FROM tutee_attendance WHERE session_id IN (SELECT id FROM gone_sessions)
     ), d10 AS (DELETE FROM tutor_attendance WHERE session_id IN (SELECT id FROM gone_sessions)
     ), d11 AS (DELETE FROM sessions WHERE id IN (SELECT id FROM gone_sessions)
     ), d12 AS (DELETE FROM group_members WHERE round_id IN (SELECT id FROM gone_rounds)
     ), d13 AS (DELETE FROM groups WHERE round_id IN (SELECT id FROM gone_rounds)
     ), d14 AS (DELETE FROM rounds WHERE id IN (SELECT id FROM gone_rounds)
     ), d15 AS (DELETE FROM enrollments WHERE version_id IN (SELECT id FROM gone)
     ), d16 AS (DELETE FROM join_requests WHERE version_id IN (SELECT id FROM gone)
     ), d17 AS (DELETE FROM form_options WHERE version_id IN (SELECT id FROM gone)
     ), d18 AS (DELETE FROM path_lessons WHERE version_id IN (SELECT id FROM gone)
     ), files AS (
       DELETE FROM module_files f USING modules m WHERE m.id = f.module_id AND m.version_id IN (SELECT id FROM gone) RETURNING f.file_key AS key
     ), d19 AS (DELETE FROM modules WHERE version_id IN (SELECT id FROM gone)
     ), photos AS (DELETE FROM tutees WHERE id IN (SELECT id FROM gone_tutees) RETURNING photo_key AS key
     ), members AS (DELETE FROM version_members WHERE version_id IN (SELECT id FROM gone) RETURNING user_id
     ), contacts AS (
       UPDATE users u SET contact_number = NULL, facebook_url = NULL, emergency_name = NULL, emergency_contact = NULL
       FROM members, gone WHERE u.id = members.user_id AND gone.status = 'closed'
         AND NOT EXISTS (SELECT FROM version_members o WHERE o.user_id = u.id AND o.version_id <> $1)
     ), copies AS (UPDATE versions SET copied_from = NULL WHERE copied_from IN (SELECT id FROM gone)
     ), old_log AS (UPDATE audit_log SET version_id = NULL WHERE version_id IN (SELECT id FROM gone)
     ), logged AS (
       INSERT INTO audit_log (user_id, action, entity, entity_id, happened_at)
       SELECT $2::uuid, CASE status WHEN 'draft' THEN 'delete_draft' ELSE 'delete_version' END, 'version', id::text, now() FROM gone
     ), deleted AS (DELETE FROM versions WHERE id IN (SELECT id FROM gone) RETURNING id
     )
     SELECT coalesce((SELECT array_agg(DISTINCT key) FROM (SELECT key FROM files UNION SELECT key FROM photos) k WHERE key IS NOT NULL), '{}') AS keys
     FROM deleted`,
    [versionId, userId, status],
  );
  if (!gone) return null;
  return { filesLeft: store && gone.keys.length > 0 ? await deleteFiles(db, store, userId, gone.keys) : 0 };
}

/**
 * Deletes stored files that no version uses any more, and returns how many couldn't be deleted.
 * Those are logged by their random name, because nothing else in the database remembers them.
 */
async function deleteFiles(db: Database, store: FileStore, userId: string, keys: string[]): Promise<number> {
  const used = await select<{ file_key: string }>(db, 'SELECT DISTINCT file_key FROM module_files WHERE file_key = ANY ($1::text[])', [keys]);
  const unused = keys.filter((key) => !used.some((u) => u.file_key === key));
  const remove = (key: string) => store.delete(key).then(() => true, () => false);
  const left: string[] = [];
  // A few at a time, because Cloudflare limits how many run at once.
  for (let i = 0; i < unused.length; i += 5) {
    const some = unused.slice(i, i + 5);
    const done = await Promise.all(some.map(async (key) => (await remove(key)) || remove(key)));
    left.push(...some.filter((_, n) => !done[n]));
  }
  if (left.length > 0) {
    await db.query(
      `INSERT INTO audit_log (user_id, action, entity, entity_id, happened_at) SELECT $1::uuid, 'file_not_deleted', 'file', key, now() FROM unnest($2::text[]) key`,
      [userId, left],
    );
  }
  return left.length;
}
