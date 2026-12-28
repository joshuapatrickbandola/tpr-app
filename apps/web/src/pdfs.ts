import type { MyModules } from '@tpr/shared';
import { ApiError, getFile } from './api';
import { store, type Store } from './store';

interface Place {
  account: string;
  versionId: number;
}

export const filePath = (versionId: number, fileId: number | string) => `/v/${versionId}/files/${fileId}`;

const inVersion = ({ account, versionId }: Place, db: Store) =>
  db.pdfs.where('[account+versionId+fileId]').between([account, versionId, 0], [account, versionId, Number.MAX_SAFE_INTEGER]);

export async function savedPdfs(place: Place, db = store): Promise<Set<number>> {
  return new Set((await inVersion(place, db).primaryKeys()).map(([, , fileId]) => fileId));
}

const running = new Set<string>();

/**
 * Keeps the PDFs for this session's tutees on the device, and deletes the ones that were replaced or aren't needed now.
 * It never throws. What is missing gets another try the next time the module list loads.
 */
export async function savePdfs(place: Place, { modules }: Pick<MyModules, 'modules'>, db = store, fetchPdf = getFile): Promise<void> {
  const key = `${place.account} ${place.versionId}`;
  // Some people set their phone to save data. They can still open each PDF online.
  const { connection } = navigator as { connection?: { saveData?: boolean } };
  if (running.has(key) || connection?.saveData) return;
  running.add(key);
  try {
    const wanted = modules.filter((m) => m.tutees.length > 0).flatMap((m) => m.files.map((f) => f.id));
    await inVersion(place, db).filter((row) => !wanted.includes(row.fileId)).delete();
    const saved = await savedPdfs(place, db);
    for (const fileId of wanted.filter((id) => !saved.has(id))) {
      try {
        const data = await fetchPdf(filePath(place.versionId, fileId));
        await db.pdfs.put({ ...place, fileId, data, savedAt: Date.now() });
      } catch (problem) {
        // One missing file shouldn't stop the rest. No internet or no space should.
        if (!(problem instanceof ApiError && problem.status !== undefined && problem.status < 500)) return;
      }
    }
  } catch {
    // Storage is blocked. PDFs still open online.
  } finally {
    running.delete(key);
  }
}

/** The copy on this device, or the one online. */
export async function openPdf(place: Place, fileId: number, db = store): Promise<ArrayBuffer> {
  const row = await db.pdfs.get([place.account, place.versionId, fileId]).catch(() => undefined);
  return row?.data ?? getFile(filePath(place.versionId, fileId));
}
