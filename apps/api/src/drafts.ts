import { select, type Database } from './database';
import type { FileStore } from './files';
import { newCode } from './versions';

interface Who {
  versionId: number;
  userId: string;
}

const isDraft = async (db: Database, versionId: number) =>
  (await select(db, `SELECT id FROM versions WHERE id = $1 AND status = 'draft'`, [versionId])).length > 0;

/**
 * Opens a draft and turns on its code. Its ERDA could already enter the draft, so they stay in without the code.
 * It needs an ERDA deputy who has signed in, because a mistyped email would leave the version with nobody to run it.
 */
export async function openDraft(db: Database, { versionId, userId }: Who): Promise<'opened' | 'not_draft' | 'no_deputy'> {
  const opened = await select(
    db,
    `WITH opened AS (
       UPDATE versions v SET status = 'open', join_code = $3, code_active = true
       WHERE v.id = $1 AND v.status = 'draft' AND EXISTS (
         SELECT FROM version_members m JOIN users u ON u.id = m.user_id
         WHERE m.version_id = v.id AND m.division = 'ERDA' AND m.staff_kind = 'deputy' AND m.removed_at IS NULL AND u.google_sub IS NOT NULL)
       RETURNING v.id
     ), joined AS (
       UPDATE version_members m SET joined_at = coalesce(m.joined_at, now()) FROM opened, users u
       WHERE m.version_id = opened.id AND u.id = m.user_id AND m.division = 'ERDA' AND m.removed_at IS NULL AND u.google_sub IS NOT NULL
     ), logged AS (
       INSERT INTO audit_log (version_id, user_id, action, entity, entity_id, happened_at)
       SELECT id, $2::uuid, 'open_version', 'version', id::text, now() FROM opened
     )
     SELECT id FROM opened`,
    [versionId, userId, newCode()],
  );
  if (opened.length > 0) return 'opened';
  return (await isDraft(db, versionId)) ? 'no_deputy' : 'not_draft';
}

/**
 * Deletes a draft and everything that belongs only to it, in one statement. Nothing goes if someone has written in it.
 * Tutees and users stay, and so do PDFs that another version uses.
 */
export async function deleteDraft(db: Database, store: FileStore | undefined, { versionId, userId }: Who): Promise<'deleted' | 'not_draft' | 'has_records'> {
  const [gone] = await select<{ keys: string[] }>(
    db,
    `WITH draft AS (
       SELECT v.id FROM versions v WHERE v.id = $1 AND v.status = 'draft'
         AND NOT EXISTS (SELECT FROM reports r JOIN sessions s ON s.id = r.session_id JOIN rounds o ON o.id = s.round_id WHERE o.version_id = v.id)
         AND NOT EXISTS (SELECT FROM held_reports WHERE version_id = v.id)
         AND NOT EXISTS (SELECT FROM comments WHERE version_id = v.id)
         AND NOT EXISTS (SELECT FROM module_feedback f JOIN rounds o ON o.id = f.round_id WHERE o.version_id = v.id)
       FOR UPDATE
     ), draft_rounds AS (SELECT id FROM rounds WHERE version_id IN (SELECT id FROM draft)
     ), draft_sessions AS (SELECT id FROM sessions WHERE round_id IN (SELECT id FROM draft_rounds)
     ), d1 AS (DELETE FROM assignments WHERE session_id IN (SELECT id FROM draft_sessions)
     ), d2 AS (DELETE FROM tutee_attendance WHERE session_id IN (SELECT id FROM draft_sessions)
     ), d3 AS (DELETE FROM tutor_attendance WHERE session_id IN (SELECT id FROM draft_sessions)
     ), d4 AS (DELETE FROM sessions WHERE id IN (SELECT id FROM draft_sessions)
     ), d5 AS (DELETE FROM group_members WHERE round_id IN (SELECT id FROM draft_rounds)
     ), d6 AS (DELETE FROM groups WHERE round_id IN (SELECT id FROM draft_rounds)
     ), d7 AS (DELETE FROM rounds WHERE id IN (SELECT id FROM draft_rounds)
     ), d8 AS (DELETE FROM placements WHERE version_id IN (SELECT id FROM draft)
     ), d9 AS (DELETE FROM assessments WHERE version_id IN (SELECT id FROM draft)
     ), d10 AS (DELETE FROM enrollments WHERE version_id IN (SELECT id FROM draft)
     ), d11 AS (DELETE FROM join_requests WHERE version_id IN (SELECT id FROM draft)
     ), d12 AS (DELETE FROM version_members WHERE version_id IN (SELECT id FROM draft)
     ), d13 AS (DELETE FROM form_options WHERE version_id IN (SELECT id FROM draft)
     ), d14 AS (DELETE FROM path_lessons WHERE version_id IN (SELECT id FROM draft)
     ), files AS (
       DELETE FROM module_files f USING modules m WHERE m.id = f.module_id AND m.version_id IN (SELECT id FROM draft) RETURNING f.file_key
     ), d15 AS (DELETE FROM modules WHERE version_id IN (SELECT id FROM draft)
     ), copies AS (UPDATE versions SET copied_from = NULL WHERE copied_from IN (SELECT id FROM draft)
     ), old_log AS (UPDATE audit_log SET version_id = NULL WHERE version_id IN (SELECT id FROM draft)
     ), logged AS (
       INSERT INTO audit_log (user_id, action, entity, entity_id, happened_at)
       SELECT $2::uuid, 'delete_draft', 'version', id::text, now() FROM draft
     ), deleted AS (DELETE FROM versions WHERE id IN (SELECT id FROM draft) RETURNING id
     )
     SELECT coalesce((SELECT array_agg(DISTINCT file_key) FROM files), '{}') AS keys FROM deleted`,
    [versionId, userId],
  );
  if (!gone) return (await isDraft(db, versionId)) ? 'has_records' : 'not_draft';
  if (store && gone.keys.length > 0) {
    const used = await select<{ file_key: string }>(db, 'SELECT DISTINCT file_key FROM module_files WHERE file_key = ANY ($1::text[])', [gone.keys]);
    const unused = gone.keys.filter((key) => !used.some((u) => u.file_key === key));
    // The draft is gone either way. A file that couldn't be deleted is only wasted space.
    await Promise.all(unused.map((key) => store.delete(key).catch(() => undefined)));
  }
  return 'deleted';
}
