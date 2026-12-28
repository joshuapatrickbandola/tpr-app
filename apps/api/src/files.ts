import { type FileKind } from '@tpr/shared';
import { select, type Database } from './database';

/** The part of a Cloudflare R2 bucket this app uses. Tests have one in memory. */
export interface FileStore {
  put(key: string, data: ArrayBuffer, options: { httpMetadata: { contentType: string } }): Promise<unknown>;
  get(key: string): Promise<{ body: ReadableStream; size: number } | null>;
  delete(key: string): Promise<void>;
}

/** SQL for the newest PDF of each kind for a module (alias `m`), as JSON. */
export const NEWEST_FILES = `(
  SELECT coalesce(json_agg(json_build_object('id', x.id, 'kind', x.kind, 'uploadedAt', x.uploaded_at)), '[]')
  FROM (SELECT DISTINCT ON (kind) id, kind, uploaded_at FROM module_files WHERE module_id = m.id ORDER BY kind, version DESC) x)`;

/**
 * Adds a PDF to a module, or replaces the one it has. Returns why it couldn't.
 * Every upload gets its own key and row, so a term that shares the old file keeps it.
 */
export async function addModuleFile(
  db: Database,
  store: FileStore,
  { versionId, userId }: { versionId: number; userId: string },
  { moduleId, kind, data }: { moduleId: number; kind: FileKind; data: ArrayBuffer },
): Promise<'saved' | 'no_module' | 'try_again'> {
  const [module] = await select(db, 'SELECT id FROM modules WHERE id = $1 AND version_id = $2', [moduleId, versionId]);
  if (!module) return 'no_module';
  const key = `modules/${crypto.randomUUID()}.pdf`;
  await store.put(key, data, { httpMetadata: { contentType: 'application/pdf' } });
  try {
    await select(
      db,
      `INSERT INTO module_files (module_id, kind, file_key, version, uploaded_by)
       SELECT $1::int, $2::text, $3::text, coalesce(max(version), 0) + 1, $4::uuid FROM module_files WHERE module_id = $1 AND kind = $2`,
      [moduleId, kind, key, userId],
    );
    return 'saved';
  } catch (error) {
    await store.delete(key).catch(() => undefined);
    if ((error as { code?: string }).code === '23505') return 'try_again'; // two people uploaded at the same moment
    throw error;
  }
}

const NAMES: Record<FileKind, string> = { tutor_copy: 'tutor copy', student_copy: 'student copy', play_activity: 'play-based activity' };

/** One PDF of a module in this version. Null when there isn't one. */
export async function openModuleFile(
  db: Database,
  store: FileStore,
  versionId: number,
  fileId: number,
): Promise<{ body: ReadableStream; size: number; name: string } | null> {
  const [file] = await select<{ key: string; title: string; kind: FileKind }>(
    db,
    `SELECT f.file_key AS key, m.title, f.kind FROM module_files f JOIN modules m ON m.id = f.module_id
     WHERE f.id = $1 AND m.version_id = $2`,
    [fileId, versionId],
  );
  const stored = file && (await store.get(file.key));
  if (!stored) return null;
  // Only plain letters, because this goes in a header.
  const name = `${file.title}, ${NAMES[file.kind]}`.replace(/[^A-Za-z0-9 ,.-]/g, '');
  return { body: stored.body, size: stored.size, name: `${name}.pdf` };
}
