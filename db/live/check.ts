import { listTables } from '../backup/records.ts';
import type { Database } from '../seed/seed.ts';

/** The database an address opens. Neon's pooled address is the same one with "-pooler" in it. */
export function placeOf(address: string): string {
  try {
    const { hostname, pathname } = new URL(address);
    return `${hostname.replace('-pooler.', '.')}${pathname}`.toLowerCase();
  } catch {
    throw new Error("DATABASE_URL isn't a database address. Copy it from Neon again.");
  }
}

/** Why this can't be the real database, or null. A new, empty one is fine. */
export async function whyNotReal(db: Database, address: string, testAddress: string | undefined): Promise<string | null> {
  if (testAddress && placeOf(address) === placeOf(testAddress)) {
    return 'The database in .live.vars is the test one from .dev.vars. Make a separate one in Neon for real people.';
  }
  if (!(await listTables(db)).includes('users')) return null;
  // Every made-up person has an email like this one.
  const { rows } = await db.query(`SELECT count(*)::int AS n FROM users WHERE email LIKE 'sample.%@student.ateneo.edu'`);
  const { n } = rows[0] as { n: number };
  return n > 0 ? `This database has ${n} made-up people in it, so it isn't the real one.` : null;
}

/** The migrations it still needs, from the files here. */
export async function missingMigrations(db: Database, files: string[]): Promise<string[]> {
  const has = (await listTables(db)).includes('pgmigrations');
  const done = has ? ((await db.query('SELECT name FROM pgmigrations')).rows as { name: string }[]).map((r) => r.name) : [];
  return files.map((file) => file.replace(/\.sql$/, '')).filter((name) => !done.includes(name)).sort();
}
