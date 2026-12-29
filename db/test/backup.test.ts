import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { differences, loadBackup, lock, readBackup, unlock, type Backup } from '../backup/backup.ts';
import { STAFF, TUTEES } from '../seed/people.ts';
import { OPEN_VERSION, seed } from '../seed/seed.ts';
import { createTestDatabase } from './database.ts';

const PASSWORD = 'sample backup password';
const ODD = `Ñiño said "hi", it's 100% \\ {ok}\n\tnew line 😀`;
let from: PGlite;
let backup: Backup;

beforeAll(async () => {
  from = await createTestDatabase();
  await seed(from);
  const user = STAFF[0]!.id;
  // Values that are easy to damage: odd letters, exact times, an empty box, JSON, and links between rows.
  await from.exec(`INSERT INTO comments (id, version_id, author_id, about, body, created_at)
      SELECT gen_random_uuid(), id, '${user}', 'app', E'${ODD.replaceAll('\\', '\\\\').replaceAll("'", "''")}', '2026-11-14 16:59:59.123456+08' FROM versions WHERE name = '${OPEN_VERSION}';
    INSERT INTO mutations (id, user_id, kind, result) VALUES (gen_random_uuid(), '${user}', 'report', '{"status":"saved","version":1,"list":[1,null]}');
    INSERT INTO audit_log (id, action, entity, happened_at) VALUES (9007199254740993, 'sample', 'version', now());
    UPDATE tutees SET health_note = '', birth_date = '2015-02-28' WHERE id = '${TUTEES[0]!.id}';
    UPDATE versions SET copied_from = (SELECT max(id) FROM versions) WHERE id = (SELECT min(id) FROM versions);
    INSERT INTO logins (token_hash, user_id, expires_at) VALUES ('x', '${user}', now() + interval '1 day');
    SELECT nextval('versions_id_seq'); SELECT nextval('versions_id_seq');`);
  backup = await readBackup(from, []);
});
afterAll(() => from.close());

it('brings back every record exactly, and new records get new numbers', async () => {
  const to = await createTestDatabase();
  await loadBackup(to, unlock(lock(backup, PASSWORD), PASSWORD));
  const again = await readBackup(to, []);
  expect(Object.values(again.tables).flat().length).toBeGreaterThan(1500);
  expect(differences(backup, again)).toEqual([]);
  expect((await to.query('SELECT body, created_at::text AS at FROM comments')).rows).toEqual((await from.query('SELECT body, created_at::text AS at FROM comments')).rows);
  expect((await to.query<{ body: string }>('SELECT body FROM comments')).rows[0]!.body).toBe(ODD);

  // Numbers of deleted versions aren't used again.
  const id = (db: PGlite) => db.query<{ id: string }>(`SELECT nextval('versions_id_seq')::text AS id`).then((r) => r.rows[0]!.id);
  expect(await id(to)).toBe(await id(from));
  // Nobody is still signed in.
  expect(Object.keys(backup.tables)).not.toContain('logins');
  expect((await to.query('SELECT FROM logins')).rows).toEqual([]);
  // The rules between tables still work.
  await expect(to.query('DELETE FROM tutees')).rejects.toThrow(/foreign key/);
  await to.close();
});

it('adds nothing to a database that has records, or when a row is wrong', async () => {
  await expect(loadBackup(from, backup)).rejects.toThrow(/already has records/);
  expect(differences(backup, { ...(await readBackup(from, [])), counters: backup.counters })).toEqual([]);

  const to = await createTestDatabase();
  const broken = { ...backup, tables: { ...backup.tables, tutees: backup.tables.tutees!.slice(1) } };
  await expect(loadBackup(to, broken)).rejects.toThrow(/foreign key/);
  expect((await to.query('SELECT FROM users')).rows).toEqual([]);
  const { comments: _, ...fewer } = backup.tables;
  await expect(loadBackup(to, { ...backup, tables: fewer })).rejects.toThrow(/don't match/);
  await to.close();
});

it('notices one changed, missing or extra record', () => {
  const change = (tutees: string[]) => differences(backup, { ...backup, tables: { ...backup.tables, tutees } });
  const [first, ...rest] = backup.tables.tutees!;
  expect(change([first!.replace('"active":true', '"active":false'), ...rest])).toEqual(['tutees']);
  expect(change(rest)).toEqual(['tutees']);
  expect(change([first!, first!, ...rest])).toEqual(['tutees']);
  expect(differences(backup, { ...backup, counters: {} })).toEqual(Object.keys(backup.counters));
});

it('locks the file, and opens it only whole and with the right password', () => {
  const file = lock(backup, PASSWORD);
  expect(file.includes(TUTEES[0]!.last_name)).toBe(false);
  expect(lock(backup, PASSWORD).equals(file)).toBe(false);
  expect(() => unlock(file, 'another password')).toThrow(/password is wrong/);
  const damaged = Buffer.from(file);
  damaged[damaged.length - 1]! ^= 1;
  expect(() => unlock(damaged, PASSWORD)).toThrow(/damaged/);
  expect(() => unlock(file.subarray(0, 60), PASSWORD)).toThrow(/damaged/);
  expect(() => unlock(Buffer.from('hello'), PASSWORD)).toThrow(/isn't a TPR backup/);
});
