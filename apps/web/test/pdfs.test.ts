import 'fake-indexeddb/auto';
import type { MyModule } from '@tpr/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '../src/api';
import { clearCopies, keepOnly } from '../src/cache';
import { openPdf, savedPdfs, savePdfs } from '../src/pdfs';
import { Store } from '../src/store';

const place = { account: 'sample.tutor@student.ateneo.edu', versionId: 1 };
const module = (files: number[], tutees = ['Ana']): MyModule => ({
  id: files[0] ?? 0, subject: 'math', number: 1, title: 'Division', objectives: [], tutees, feedback: null,
  files: files.map((id) => ({ id, kind: 'tutor_copy', uploadedAt: '2027-01-16T10:00:00.000Z' })),
});
const bytes = (text: string) => Uint8Array.from(text, (letter) => letter.charCodeAt(0)).buffer;

let name = 0;
let db: Store;
let asked: string[];
const fetchPdf = async (path: string) => {
  asked.push(path);
  return bytes(path);
};
const save = (modules: MyModule[], from: (path: string) => Promise<ArrayBuffer> = fetchPdf) => savePdfs(place, { modules }, db, from);
const saved = async () => [...(await savedPdfs(place, db))];

beforeEach(() => {
  db = new Store(`pdfs-${name++}`);
  asked = [];
  vi.stubGlobal('navigator', {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  db.close();
});

it("saves the PDFs for this session's tutees once, and drops the ones that were replaced", async () => {
  await save([module([1, 2]), module([3], [])]); // nobody is on the second one now
  expect(await saved()).toEqual([1, 2]);
  await save([module([1, 4])]);
  expect(await saved()).toEqual([1, 4]);
  expect(asked).toEqual(['/v/1/files/1', '/v/1/files/2', '/v/1/files/4']);
});

it('skips a file that is gone, but stops without internet and tries again later', async () => {
  const gone = async (path: string) => (path.endsWith('/1') ? Promise.reject(new ApiError('Not found.', 404)) : fetchPdf(path));
  await save([module([1, 2])], gone);
  expect(await saved()).toEqual([2]);
  const offline = vi.fn(async () => Promise.reject(new ApiError('offline')));
  await save([module([2, 5, 6])], offline);
  expect(offline).toHaveBeenCalledTimes(1);
  await save([module([2, 5, 6])]);
  expect(await saved()).toEqual([2, 5, 6]);
});

it('opens the saved copy without internet', async () => {
  await save([module([1])]);
  vi.stubGlobal('fetch', async () => Promise.reject(new TypeError('Failed to fetch')));
  expect(new Uint8Array(await openPdf(place, 1, db))).toEqual(new Uint8Array(bytes('/v/1/files/1')));
  await expect(openPdf(place, 2, db)).rejects.toThrow(ApiError);
});

it('downloads nothing by itself when the phone is set to save data', async () => {
  vi.stubGlobal('navigator', { connection: { saveData: true } });
  await save([module([1])]);
  expect(asked).toEqual([]);
});

it('deletes them when access ends, for another account, and on signing out', async () => {
  const again = () => save([module([1])]);
  await again();
  await keepOnly(place.account, [1], db);
  expect(await saved()).toEqual([1]);
  await keepOnly(place.account, [2], db);
  expect(await saved()).toEqual([]);
  await again();
  await keepOnly('someone.else@student.ateneo.edu', [1], db);
  expect(await saved()).toEqual([]);
  await again();
  await clearCopies(db);
  expect(await saved()).toEqual([]);
});
