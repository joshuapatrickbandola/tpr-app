import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { runner } from 'node-pg-migrate';
import pg from 'pg';
import { differences, listTables, loadBackup, lock, readBackup, unlock, type Backup } from './backup.ts';

const MIGRATIONS = fileURLToPath(new URL('../migrations/', import.meta.url));
/** Git ignores this folder. */
const EXPORTS = fileURLToPath(new URL('../../exports/', import.meta.url));
const ENDING = '.tprbackup';

function setting(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} in apps/api/.dev.vars first.`);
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
  const file = lock(backup, password);
  await tryOut(unlock(file, password));
  mkdirSync(EXPORTS, { recursive: true });
  // Like 2026-12-29-140500, so the names sort by time.
  const time = new Date(backup.takenAt).toLocaleString('sv-SE', { timeZone: 'Asia/Manila' }).replaceAll(':', '').replace(' ', '-');
  const path = `${EXPORTS}tpr-${time}${ENDING}`;
  writeFileSync(path, file, { flag: 'wx' }); // never over another backup
  console.log(`Backed up ${describe(backup)}`);
  console.log('Tested: it was restored into a temporary database, and every record matched.');
  console.log(`Saved in exports/${basename(path)} (${Math.ceil(file.length / 1024)} KB). Photos and PDFs are not in it.`);
}

async function restore(chosen: string | undefined): Promise<void> {
  const password = setting('BACKUP_PASSWORD');
  const url = setting('RESTORE_DATABASE_URL');
  const newest = readdirSync(EXPORTS, { withFileTypes: true }).map((f) => f.name).filter((n) => n.endsWith(ENDING)).sort().at(-1);
  const name = chosen ?? newest;
  if (!name) throw new Error('There is no backup in the exports folder.');
  const backup = unlock(readFileSync(isAbsolute(name) ? name : `${EXPORTS}${basename(name)}`), password);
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
  console.log(`Restored ${basename(name)}, from ${describe(backup)}`);
  console.log('Every record matched. Everyone has to sign in again when the app uses this database.');
}

const [command, choice] = process.argv.slice(2);
try {
  if (command === 'backup') await backUp();
  else if (command === 'restore') await restore(choice);
  else throw new Error('Use "backup" or "restore".');
} catch (error) {
  // The message only, because connection errors can carry the database password.
  console.error(error instanceof Error ? error.message : 'Something went wrong.');
  process.exitCode = 1;
}
