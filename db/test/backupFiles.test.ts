import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { filesIn, returnFiles, saveFiles, type Bucket } from '../backup/files.ts';

const PASSWORD = 'sample backup password';
const PDF = 'modules/one.pdf';
const PHOTO = 'photos/sample.jpg';
const stored = new Map<string, { data: Buffer; type: string }>();
const bucket: Bucket = {
  get: async (key) => {
    const file = stored.get(key);
    return file ? { arrayBuffer: async () => Uint8Array.from(file.data).buffer } : null;
  },
  head: async (key) => stored.get(key) ?? null,
  put: async (key, data, { httpMetadata }) => stored.set(key, { data: Buffer.from(data as Uint8Array), type: httpMetadata.contentType }),
};
let folder: string;

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'tpr-backup-test-'));
});
afterAll(() => rmSync(folder, { recursive: true }));
beforeEach(() => {
  stored.clear();
  stored.set(PDF, { data: Buffer.from('%PDF-1.7 sample words'), type: 'application/pdf' });
  stored.set(PHOTO, { data: Buffer.from([255, 216, 0, 10, 13]), type: 'image/jpeg' });
});

it('finds each photo and PDF once', () => {
  const tables = { module_files: [`{"file_key":"${PDF}"}`, `{"file_key":"${PDF}"}`], tutees: [`{"photo_key":null}`, `{"photo_key":"${PHOTO}"}`] };
  expect(filesIn({ tables })).toEqual([PDF, PHOTO]);
});

it('saves locked copies, and puts back only lost files that the app still uses', async () => {
  const before = new Map(stored);
  expect(await saveFiles(bucket, folder, [PDF, PHOTO, 'modules/gone.pdf'], PASSWORD)).toEqual({ missing: ['modules/gone.pdf'], bytes: 26 });
  const names = readdirSync(join(folder, 'files'));
  expect(names).toHaveLength(2);
  for (const name of names) expect(readFileSync(join(folder, 'files', name)).includes('sample words')).toBe(false);

  expect(await returnFiles(bucket, folder, [PDF, PHOTO], PASSWORD)).toEqual({ returned: [], there: 2, notInBackup: [] });
  // One lost, one replaced since the backup, and one that was never in it.
  stored.delete(PDF);
  const newer = { data: Buffer.from('newer'), type: 'image/jpeg' };
  stored.set(PHOTO, newer);
  expect(await returnFiles(bucket, folder, [PDF, PHOTO, 'modules/new.pdf'], PASSWORD)).toEqual({ returned: [PDF], there: 1, notInBackup: ['modules/new.pdf'] });
  expect(stored.get(PDF)).toEqual(before.get(PDF));
  expect(stored.get(PHOTO)).toBe(newer);

  // A photo deleted in the app isn't in its records, so it stays deleted.
  stored.delete(PHOTO);
  await returnFiles(bucket, folder, [PDF], PASSWORD);
  expect(stored.has(PHOTO)).toBe(false);
});

it('puts nothing back from a damaged or swapped copy, or with the wrong password', async () => {
  const [pdf, photo] = readdirSync(join(folder, 'files')).sort().map((name) => join(folder, 'files', name));
  stored.clear();
  await expect(returnFiles(bucket, folder, [PDF], 'another password')).rejects.toThrow(/password is wrong/);
  writeFileSync(pdf!, readFileSync(photo!));
  await expect(returnFiles(bucket, folder, [PDF], PASSWORD)).rejects.toThrow(/damaged/);
  expect(stored.size).toBe(0);
});
