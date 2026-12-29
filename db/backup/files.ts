import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Backup } from './backup.ts';
import { lock, unlock } from './lock.ts';

/** The part of a Cloudflare R2 bucket this uses. Tests have one in memory. */
export interface Bucket {
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
  head(key: string): Promise<unknown>;
  put(key: string, data: ArrayBuffer | Uint8Array, options: { httpMetadata: { contentType: string } }): Promise<unknown>;
}

/** The photos and PDFs the records point to. */
export function filesIn({ tables }: Pick<Backup, 'tables'>): string[] {
  const values = (table: string, column: string) =>
    (tables[table] ?? []).map((row) => (JSON.parse(row) as Record<string, unknown>)[column]).filter((key) => typeof key === 'string');
  return [...new Set([...values('module_files', 'file_key'), ...values('tutees', 'photo_key')])].sort();
}

const pathOf = (folder: string, key: string) => join(folder, 'files', `${key.replace(/[^A-Za-z0-9.-]/g, '_')}.locked`);

/** Runs a few at a time, because a PDF can be 20 MB. */
async function eachOf(keys: string[], work: (key: string) => Promise<void>): Promise<void> {
  const left = [...keys];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let key = left.shift(); key !== undefined; key = left.shift()) await work(key);
  }));
}

/** Copies files into the backup folder, then opens each copy to be sure it works. Returns the ones the bucket doesn't have. */
export async function saveFiles(bucket: Bucket, folder: string, keys: string[], password: string): Promise<{ missing: string[]; bytes: number }> {
  mkdirSync(join(folder, 'files'), { recursive: true });
  const missing: string[] = [];
  let bytes = 0;
  await eachOf(keys, async (key) => {
    const stored = await bucket.get(key);
    if (!stored) return void missing.push(key);
    const data = Buffer.from(await stored.arrayBuffer());
    const path = pathOf(folder, key);
    writeFileSync(path, lock(key, data, password), { flag: 'wx' });
    if (!unlock(key, readFileSync(path), password).equals(data)) throw new Error("A photo or PDF wasn't copied correctly. Run the backup again.");
    bytes += data.length;
  });
  return { missing: missing.sort(), bytes };
}

/**
 * Puts back the files that `keys` lists and the bucket has lost. It never replaces one that is there.
 * `keys` comes from the app's records now, so a photo deleted on purpose doesn't return.
 */
export async function returnFiles(bucket: Bucket, folder: string, keys: string[], password: string): Promise<{ returned: string[]; there: number; notInBackup: string[] }> {
  const returned: string[] = [];
  const notInBackup: string[] = [];
  let there = 0;
  await eachOf(keys, async (key) => {
    if (await bucket.head(key)) return void there++;
    const path = pathOf(folder, key);
    if (!existsSync(path)) return void notInBackup.push(key);
    const data = unlock(key, readFileSync(path), password);
    await bucket.put(key, data, { httpMetadata: { contentType: key.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg' } });
    returned.push(key);
  });
  return { returned: returned.sort(), there, notInBackup: notInBackup.sort() };
}
