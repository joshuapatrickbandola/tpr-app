import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

/** A temporary Postgres in memory with every migration applied. It never touches the real database. */
export async function createTestDatabase(): Promise<PGlite> {
  const db = new PGlite();
  const folder = new URL('../migrations/', import.meta.url);
  for (const file of readdirSync(folder).sort()) await db.exec(readFileSync(new URL(file, folder), 'utf8'));
  return db;
}
