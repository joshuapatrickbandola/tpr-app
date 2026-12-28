import { select, type Database } from './database';
import type { FileStore } from './files';
import { visibleSubjects, type Access } from './tutees';
import { listSessions } from './sessions';

// One key per tutee. A new photo replaces the old one, so no old photo can be left behind.
const keyOf = (tuteeId: string) => `photos/${tuteeId}.jpg`;

/** Adds or replaces a photo. The first one needs a parent's written consent, which is recorded with it. */
export async function savePhoto(
  db: Database,
  store: FileStore,
  { versionId, userId }: Access,
  { tuteeId, data, consent }: { tuteeId: string; data: ArrayBuffer; consent: boolean },
): Promise<'saved' | 'no_tutee' | 'no_consent'> {
  const [tutee] = await select<{ saved: boolean }>(
    db,
    `WITH saved AS (
       UPDATE tutees t SET photo_key = $4, photo_consent = true FROM enrollments e
       WHERE e.version_id = $1 AND e.tutee_id = $2::uuid AND e.left_at IS NULL AND t.id = e.tutee_id AND (t.photo_consent OR $5::boolean)
       RETURNING t.id
     ), logged AS (
       INSERT INTO audit_log (version_id, user_id, action, entity, entity_id, happened_at)
       SELECT $1, $3::uuid, 'save_photo', 'tutee', id::text, now() FROM saved
     )
     SELECT EXISTS (SELECT FROM saved) AS saved FROM enrollments WHERE version_id = $1 AND tutee_id = $2::uuid AND left_at IS NULL`,
    [versionId, tuteeId, userId, keyOf(tuteeId), consent],
  );
  if (!tutee) return 'no_tutee';
  if (!tutee.saved) return 'no_consent';
  // Stored second. If this fails, the database still points here, so trying again or removing it works.
  await store.put(keyOf(tuteeId), data, { httpMetadata: { contentType: 'image/jpeg' } });
  return 'saved';
}

/** Deletes a photo and its consent, so another one needs consent again. False when the tutee isn't here. */
export async function removePhoto(db: Database, store: FileStore, { versionId, userId }: Access, tuteeId: string): Promise<boolean> {
  const [tutee] = await select(db, 'SELECT 1 FROM enrollments WHERE version_id = $1 AND tutee_id = $2 AND left_at IS NULL', [versionId, tuteeId]);
  if (!tutee) return false;
  // Deleted first. If this fails, the app still shows the photo and they can try again.
  await store.delete(keyOf(tuteeId));
  await select(
    db,
    `WITH removed AS (
       UPDATE tutees SET photo_key = NULL, photo_consent = false WHERE id = $2::uuid AND photo_consent RETURNING id
     )
     INSERT INTO audit_log (version_id, user_id, action, entity, entity_id, happened_at)
     SELECT $1, $3::uuid, 'remove_photo', 'tutee', id::text, now() FROM removed`,
    [versionId, tuteeId, userId],
  );
  return true;
}

/** Null when there is no photo, or this person can't see the tutee. The two must look the same. */
export async function openPhoto(db: Database, store: FileStore, access: Access, tuteeId: string): Promise<{ body: ReadableStream; size: number } | null> {
  const { current } = await listSessions(db, access.versionId, new Date());
  if (!(await visibleSubjects(db, access, current, tuteeId))) return null;
  const [tutee] = await select<{ key: string }>(
    db,
    `SELECT t.photo_key AS key FROM tutees t JOIN enrollments e ON e.tutee_id = t.id
     WHERE e.version_id = $1 AND t.id = $2 AND e.left_at IS NULL AND t.photo_key IS NOT NULL`,
    [access.versionId, tuteeId],
  );
  return tutee ? store.get(tutee.key) : null;
}
