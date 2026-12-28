import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildTestDatabase, COPY_VARIABLE } from './database.ts';

/** Builds the test database once per run. Every test file then loads its own copy. */
export default async function setup() {
  const db = await buildTestDatabase();
  const copy = await db.dumpDataDir('none');
  await db.close();
  const folder = mkdtempSync(join(tmpdir(), 'tpr-test-'));
  const file = join(folder, 'database.tar');
  writeFileSync(file, Buffer.from(await copy.arrayBuffer()));
  process.env[COPY_VARIABLE] = file;
  return () => rmSync(folder, { recursive: true, force: true });
}
