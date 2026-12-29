import { gunzipSync, gzipSync } from 'node:zlib';
import type { Database } from '../seed/seed.ts';
import { lock, unlock } from './lock.ts';

export interface Backup {
  takenAt: string;
  /** The migrations it had, in order. A restore starts from the same ones. */
  migrations: string[];
  /** Each row as the JSON text Postgres made, so nothing is rounded on the way. */
  tables: Record<string, string[]>;
  /** The last number each counter gave out, so a deleted record's number isn't used again. */
  counters: Record<string, string>;
}

/** Everyone signs in again after a restore, so an old login can't come back to life. */
const LEFT_OUT = ['logins', 'join_tries'];
const MIGRATIONS = 'pgmigrations';
const ROWS_AT_ONCE = 5000;

async function select<Row>(db: Database, sql: string, params: unknown[] = []): Promise<Row[]> {
  return (await db.query(sql, params)).rows as Row[];
}

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;

export async function listTables(db: Database): Promise<string[]> {
  const rows = await select<{ name: string }>(db, `SELECT tablename::text AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`);
  return rows.map((r) => r.name);
}

/** Tables that others point to come first. */
async function inOrder(db: Database, tables: string[]): Promise<string[]> {
  const links = await select<{ name: string; needs: string }>(
    db,
    `SELECT DISTINCT c.relname::text AS name, n.relname::text AS needs FROM pg_constraint k
     JOIN pg_class c ON c.oid = k.conrelid JOIN pg_class n ON n.oid = k.confrelid
     WHERE k.contype = 'f' AND k.connamespace = 'public'::regnamespace AND k.conrelid <> k.confrelid`,
  );
  const done: string[] = [];
  while (done.length < tables.length) {
    const ready = tables.filter((t) => !done.includes(t) && links.every((l) => l.name !== t || done.includes(l.needs) || !tables.includes(l.needs)));
    if (ready.length === 0) throw new Error('Some tables point at each other, so they have no safe order.');
    done.push(...ready);
  }
  return done;
}

/** Reads everything as it was at one moment, even while people use the app. It can't change anything. */
export async function readBackup(db: Database, migrations?: string[]): Promise<Backup> {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    await db.query(`SET LOCAL timezone = 'UTC'`);
    const names = await listTables(db);
    const tables: Backup['tables'] = {};
    for (const name of names) {
      if (name === MIGRATIONS || LEFT_OUT.includes(name)) continue;
      tables[name] = (await select<{ row: string }>(db, `SELECT to_json(t)::text AS row FROM ${quoted(name)} t`)).map((r) => r.row);
    }
    const counters = await select<{ name: string; last: string }>(
      db,
      `SELECT sequencename::text AS name, last_value::text AS last FROM pg_sequences WHERE schemaname = 'public' AND last_value IS NOT NULL ORDER BY 1`,
    );
    return {
      takenAt: new Date().toISOString(),
      migrations: migrations ?? (await select<{ name: string }>(db, `SELECT name FROM ${MIGRATIONS} ORDER BY id`)).map((r) => r.name),
      tables,
      counters: Object.fromEntries(counters.filter((c) => !c.name.startsWith(MIGRATIONS)).map((c) => [c.name, c.last])),
    };
  } finally {
    await db.query('ROLLBACK'); // it only read
  }
}

/** Puts a backup in a database that has the same tables and no records. All of it goes in, or none. */
export async function loadBackup(db: Database, backup: Backup): Promise<void> {
  await db.query('BEGIN');
  try {
    await db.query(`SET LOCAL timezone = 'UTC'`);
    const tables = Object.keys(backup.tables);
    const here = (await listTables(db)).filter((t) => t !== MIGRATIONS && !LEFT_OUT.includes(t));
    if (here.join() !== [...tables].sort().join()) throw new Error("This backup's tables don't match the database's tables.");
    for (const name of await inOrder(db, here)) {
      const [found] = await select<{ used: boolean }>(db, `SELECT EXISTS (SELECT FROM ${quoted(name)}) AS used`);
      if (found!.used) throw new Error('This database already has records, so nothing was restored.');
      const rows = backup.tables[name]!;
      // Postgres works out some columns itself, and refuses them here.
      const [{ columns }] = (await select<{ columns: string }>(
        db,
        `SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum) AS columns FROM pg_attribute
         WHERE attrelid = $1::regclass AND attnum > 0 AND NOT attisdropped AND attgenerated = ''`,
        [`public.${quoted(name)}`],
      )) as [{ columns: string }];
      for (let i = 0; i < rows.length; i += ROWS_AT_ONCE) {
        const some = `[${rows.slice(i, i + ROWS_AT_ONCE).join(',')}]`;
        await db.query(`INSERT INTO ${quoted(name)} (${columns}) SELECT ${columns} FROM json_populate_recordset(NULL::${quoted(name)}, $1::json)`, [some]);
      }
    }
    for (const [name, last] of Object.entries(backup.counters)) await db.query('SELECT setval($1::regclass, $2::bigint)', [`public.${quoted(name)}`, last]);
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

/** The tables and counters that aren't exactly the same in both. */
export function differences(a: Backup, b: Backup): string[] {
  const same = (x: string[], y: string[]) => [...x].sort().join('\n') === [...y].sort().join('\n');
  const tables = [...new Set([...Object.keys(a.tables), ...Object.keys(b.tables)])].filter((t) => !a.tables[t] || !b.tables[t] || !same(a.tables[t], b.tables[t]));
  const counters = [...new Set([...Object.keys(a.counters), ...Object.keys(b.counters)])].filter((c) => a.counters[c] !== b.counters[c]);
  return [...tables, ...counters];
}

/** Its name inside a backup folder. */
export const DATABASE_FILE = 'database.tprbackup';

export const pack = (backup: Backup, password: string): Buffer => lock(DATABASE_FILE, gzipSync(JSON.stringify(backup)), password);
export const unpack = (file: Buffer, password: string): Backup => JSON.parse(gunzipSync(unlock(DATABASE_FILE, file, password)).toString()) as Backup;
