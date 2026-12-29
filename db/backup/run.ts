import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { runner } from 'node-pg-migrate';
import pg from 'pg';
import { getPlatformProxy } from 'wrangler';
import { DATABASE_FILE, differences, listTables, loadBackup, pack, readBackup, unpack, type Backup } from './backup.ts';
import { filesIn, returnFiles, saveFiles, type Bucket } from './files.ts';

const MIGRATIONS = fileURLToPath(new URL('../migrations/', import.meta.url));
/** Git ignores this folder. */
const EXPORTS = fileURLToPath(new URL('../../exports/', import.meta.url));
const CONFIG = fileURLToPath(new URL('../../apps/api/wrangler.jsonc', import.meta.url));

// The real copy has its own settings, bucket and backups, so the two can't mix.
const args = process.argv.slice(2);
const isLive = args.includes('--live');
const VARS = isLive ? '.live.vars' : '.dev.vars';
const START = isLive ? 'live-' : 'tpr-';

function setting(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} in apps/api/${VARS} first.`);
  return value;
}

async function connected<T>(url: string, work: (db: pg.Client) => Promise<T>): Promise<T> {
  const db = new pg.Client({ connectionString: url });
  try {
    await db.connect();
    return await work(db);
  } finally {
    await db.end().catch(() => {});
  }
}

/** Uses this copy's bucket, through the Cloudflare account signed in to wrangler. */
async function withBucket<T>(work: (bucket: Bucket) => Promise<T>): Promise<T> {
  const { env, dispose } = await getPlatformProxy<{ FILES: Bucket }>({ configPath: CONFIG, envFiles: [], persist: false, ...(isLive && { environment: 'live' }) });
  try {
    return await work(env.FILES);
  } finally {
    await dispose();
  }
}

/** The chosen backup folder, or the newest. One that stopped halfway has no database file, so it doesn't count. */
function findBackup(chosen: string | undefined): string {
  const folders = existsSync(EXPORTS) ? readdirSync(EXPORTS).filter((name) => name.startsWith(START) && existsSync(join(EXPORTS, name, DATABASE_FILE))) : [];
  const name = chosen ? folders.find((f) => f === basename(chosen)) : folders.sort().at(-1);
  if (!name) throw new Error(chosen ? `There is no backup of this copy called ${basename(chosen)} in the exports folder.` : 'There is no backup of this copy in the exports folder.');
  return join(EXPORTS, name);
}

/** Restores the backup into a temporary database in memory, to be sure it works. */
async function tryOut(backup: Backup): Promise<void> {
  const db = new PGlite();
  try {
    for (const name of backup.migrations) await db.exec(readFileSync(`${MIGRATIONS}${name}.sql`, 'utf8'));
    await loadBackup(db, backup);
    mustMatch(backup, await readBackup(db, backup.migrations));
  } finally {
    await db.close();
  }
}

function mustMatch(backup: Backup, restored: Backup): void {
  const wrong = differences(backup, restored);
  if (wrong.length > 0) throw new Error(`The restored records are different in: ${wrong.join(', ')}. Don't rely on this backup.`);
}

function describe({ tables, takenAt }: Backup): string {
  const count = (name: string) => tables[name]?.length ?? 0;
  const all = Object.values(tables).reduce((sum, rows) => sum + rows.length, 0);
  const taken = new Date(takenAt).toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'long', timeStyle: 'short' });
  return `${taken}: ${count('versions')} versions, ${count('users')} people, ${count('tutees')} tutees, ${count('reports')} reports, ${all} records in all.`;
}

async function backUp(): Promise<void> {
  const password = setting('BACKUP_PASSWORD');
  if (password.length < 12) throw new Error('Make BACKUP_PASSWORD at least 12 characters long.');
  const backup = await connected(setting('DATABASE_URL'), (db) => readBackup(db));
  const file = pack(backup, password);
  await tryOut(unpack(file, password));
  // Like tpr-2026-12-29-140500, so the names sort by time.
  const time = new Date(backup.takenAt).toLocaleString('sv-SE', { timeZone: 'Asia/Manila' }).replaceAll(':', '').replace(' ', '-');
  const folder = join(EXPORTS, `${START}${time}`);
  mkdirSync(EXPORTS, { recursive: true });
  mkdirSync(folder); // fails if it exists, so it never goes over another backup
  const keys = filesIn(backup);
  const { missing, bytes } = keys.length > 0 ? await withBucket((bucket) => saveFiles(bucket, folder, keys, password)) : { missing: [], bytes: 0 };
  writeFileSync(join(folder, DATABASE_FILE), file, { flag: 'wx' }); // last, because it marks the backup as finished
  console.log(`Backed up ${describe(backup)}`);
  console.log(`Photos and PDFs: ${keys.length - missing.length} (${(bytes / 1024 / 1024).toFixed(1)} MB)`);
  if (missing.length > 0) console.log(`In the app's records but not in Cloudflare: ${missing.length}\n  ${missing.join('\n  ')}`);
  console.log('Tested: the records were restored into a temporary database and matched, and every photo and PDF opened.');
  console.log(`Saved in exports/${basename(folder)}`);
}

async function restore(chosen: string | undefined): Promise<void> {
  const password = setting('BACKUP_PASSWORD');
  const url = setting('RESTORE_DATABASE_URL');
  const folder = findBackup(chosen);
  const backup = unpack(readFileSync(join(folder, DATABASE_FILE)), password);
  await connected(url, async (db) => {
    if ((await listTables(db)).length > 0) throw new Error('RESTORE_DATABASE_URL already has tables, so nothing was changed. Use a new, empty database.');
    const migrate = (count?: number) =>
      runner({ dbClient: db, dir: MIGRATIONS, direction: 'up', migrationsTable: 'pgmigrations', log: () => {}, ...(count !== undefined && { count }) });
    // The tables as they were then, then the records, then anything newer.
    const made = await migrate(backup.migrations.length);
    if (made.map((m) => m.name).join() !== backup.migrations.join()) throw new Error("This backup doesn't fit this copy of the code. Get the latest code and try again.");
    await loadBackup(db, backup);
    mustMatch(backup, await readBackup(db));
    await migrate();
  });
  console.log(`Restored ${basename(folder)}, from ${describe(backup)}`);
  console.log('Every record matched. Everyone has to sign in again when the app uses this database.');
}

/** Puts lost photos and PDFs back in the app's bucket. The app's records now decide which ones it needs. */
async function restoreFiles(chosen: string | undefined): Promise<void> {
  const password = setting('BACKUP_PASSWORD');
  const folder = findBackup(chosen);
  const keys = filesIn(await connected(setting('DATABASE_URL'), (db) => readBackup(db)));
  const { returned, there, notInBackup } = await withBucket((bucket) => returnFiles(bucket, folder, keys, password));
  console.log(`Using ${basename(folder)}. Photos and PDFs already in Cloudflare: ${there}. Put back: ${returned.length}.`);
  if (notInBackup.length > 0) console.log(`Lost, and not in this backup: ${notInBackup.length}\n  ${notInBackup.join('\n  ')}`);
}

const [command, choice] = args.filter((arg) => arg !== '--live');
try {
  if (command === 'backup') await backUp();
  else if (command === 'restore') await restore(choice);
  else if (command === 'restore-files') await restoreFiles(choice);
  else throw new Error('Use "backup", "restore" or "restore-files".');
} catch (error) {
  // The message only, because connection errors can carry the database password.
  console.error(error instanceof Error ? error.message : 'Something went wrong.');
  process.exitCode = 1;
}
