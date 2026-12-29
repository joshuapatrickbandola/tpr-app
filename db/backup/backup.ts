import { gunzipSync, gzipSync } from 'node:zlib';
import { lock, unlock } from './lock.ts';
import type { Backup } from './records.ts';

// The demo uses records.ts in the browser, so nothing in it may need Node.
export * from './records.ts';

/** Its name inside a backup folder. */
export const DATABASE_FILE = 'database.tprbackup';

export const pack = (backup: Backup, password: string): Buffer => lock(DATABASE_FILE, gzipSync(JSON.stringify(backup)), password);
export const unpack = (file: Buffer, password: string): Backup => JSON.parse(gunzipSync(unlock(DATABASE_FILE, file, password)).toString()) as Backup;
