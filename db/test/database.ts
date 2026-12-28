import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

/** Where globalSetup.ts leaves the ready-made copy. */
export const COPY_VARIABLE = 'TPR_TEST_DATABASE';

/** Builds a temporary Postgres in memory from the migrations. It never touches the real database. */
export async function buildTestDatabase(): Promise<PGlite> {
  const db = new PGlite();
  const folder = new URL('../migrations/', import.meta.url);
  for (const file of readdirSync(folder).sort()) await db.exec(readFileSync(new URL(file, folder), 'utf8'));
  return db;
}

/** A database of its own for one test file. Loading the copy is about nine times faster than building one. */
export async function createTestDatabase(): Promise<PGlite> {
  const copy = process.env[COPY_VARIABLE];
  if (!copy) return buildTestDatabase();
  const db = new PGlite({ loadDataDir: new Blob([readFileSync(copy)]) });
  await db.waitReady;
  return db;
}
