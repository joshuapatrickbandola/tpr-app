import type { PGlite } from '@electric-sql/pglite';
import { PGlite as Empty } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { missingMigrations, placeOf, whyNotReal } from '../live/check.ts';
import { seed } from '../seed/seed.ts';
import { createTestDatabase } from './database.ts';

const LIVE = 'postgresql://me:one@ep-live.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';
const TEST = 'postgresql://me:two@ep-test.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';
let db: PGlite;
beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(() => db.close());

it('accepts a new database and one with real people', async () => {
  const empty = new Empty();
  expect(await whyNotReal(empty, LIVE, TEST)).toBeNull();
  await empty.close();
  await db.exec(`INSERT INTO users (email, full_name) VALUES ('someone.else@student.ateneo.edu', 'x')`);
  expect(await whyNotReal(db, LIVE, TEST)).toBeNull();
  expect(await whyNotReal(db, LIVE, undefined)).toBeNull();
});

it('refuses the test database, however its address is written', async () => {
  for (const same of [TEST, TEST.replace(':two@', ':other@'), TEST.replace('ep-test.', 'ep-test-pooler.'), TEST.replace('?sslmode=require', '')]) {
    expect(await whyNotReal(db, same, TEST)).toMatch(/is the test one/);
  }
  expect(await whyNotReal(db, TEST.replace('/neondb', '/other'), TEST)).toBeNull();
  expect(() => placeOf('my secret password')).toThrow(/isn't a database address/);
});

it('refuses a database with made-up people', async () => {
  const seeded = await createTestDatabase();
  await seed(seeded);
  expect(await whyNotReal(seeded, LIVE, TEST)).toMatch(/112 made-up people/);
  await seeded.close();
});

it('lists the migrations that have not run', async () => {
  const files = ['0002_b.sql', '0001_a.sql'];
  expect(await missingMigrations(db, files)).toEqual(['0001_a', '0002_b']);
  await db.exec(`CREATE TABLE pgmigrations (name text); INSERT INTO pgmigrations VALUES ('0001_a')`);
  expect(await missingMigrations(db, files)).toEqual(['0002_b']);
});
