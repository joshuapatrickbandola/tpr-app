import { select, type Database } from './database';
import { deleteVersion } from './deleteVersion';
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

/** Deletes a draft that nobody has written in. */
export async function deleteDraft(db: Database, store: FileStore | undefined, who: Who): Promise<'deleted' | 'not_draft' | 'has_records'> {
  if (await deleteVersion(db, store, who, 'draft')) return 'deleted';
  return (await isDraft(db, who.versionId)) ? 'has_records' : 'not_draft';
}
