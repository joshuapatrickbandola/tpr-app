import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { differences, loadBackup, readBackup, type Backup } from '../../../db/backup/records.ts';
import { buildTestDatabase } from '../../../db/test/database.ts';
import { fillSample } from '../build/makeSample';
import { ROLES } from '../src/roles';
import { shiftDays } from '../src/shiftDays';

let sample: Backup;
let db: PGlite;
const rows = async <Row,>(sql: string) => (await db.query<Row>(sql)).rows;

beforeAll(async () => {
  const made = await fillSample();
  sample = await readBackup(made, []);
  await made.close();
  // As the browser does it.
  db = await buildTestDatabase();
  await loadBackup(db, JSON.parse(JSON.stringify(sample)) as Backup);
});
afterAll(() => db.close());

it('arrives whole', async () => {
  expect(differences(sample, await readBackup(db, []))).toEqual([]);
});

it('has only made-up people, and every role a visitor can pick', async () => {
  const users = await rows<{ email: string }>('SELECT email FROM users');
  expect(users.filter(({ email }) => !/^sample\.[a-z0-9.]+@student\.ateneo\.edu$/.test(email))).toEqual([]);
  expect(ROLES.filter(({ email }) => !users.some((u) => u.email === email))).toEqual([]);
});

it('has something to do on every main screen', async () => {
  const [n] = await rows<Record<string, number>>(`SELECT (SELECT count(*)::int FROM reports) AS reports,
    (SELECT count(*)::int FROM (SELECT DISTINCT ON (tutee_id, subject) awaiting_assessment AS w FROM placements p JOIN versions v ON v.id = p.version_id WHERE v.status = 'open' ORDER BY tutee_id, subject, p.id DESC) x WHERE w) AS waiting,
    (SELECT count(*)::int FROM comments) AS comments, (SELECT count(*)::int FROM module_feedback) AS feedback, (SELECT count(*)::int FROM join_requests WHERE status = 'waiting') AS joining`);
  expect(n!.reports).toBeGreaterThan(600);
  expect(n!.reports).toBeLessThan(720); // some tutees were absent, and a few reports are missing
  expect(n).toMatchObject({ waiting: 3, comments: 4, feedback: 24, joining: 1 });
});

it('moves to any day with Session 7 on it, and keeps every report in its place', async () => {
  const placed = `SELECT s.number, count(*)::int AS n, count(*) FILTER (WHERE p.submitted_at <= s.due_at)::int AS on_time,
      count(*) FILTER (WHERE p.submitted_at < s.held_on::timestamp AT TIME ZONE 'Asia/Manila')::int AS early
    FROM reports p JOIN sessions s ON s.id = p.session_id GROUP BY 1 ORDER BY 1`;
  await db.exec(`UPDATE sessions SET held_on = held_on - 400, due_at = due_at - interval '400 days', extended_until = extended_until - interval '400 days';
    UPDATE reports SET submitted_at = submitted_at - interval '400 days', opened_at = opened_at - interval '400 days', received_at = received_at - interval '400 days'`);
  const before = await rows<{ early: number; on_time: number; n: number }>(placed);
  expect(before.every((s) => s.early === 0 && s.on_time > s.n * 0.8 && s.on_time < s.n)).toBe(true);
  await shiftDays(db);
  expect(await rows(placed)).toEqual(before);
  const [seven] = await rows<{ today: boolean }>(`SELECT s.held_on = (now() AT TIME ZONE 'Asia/Manila')::date AS today FROM sessions s JOIN rounds r ON r.id = s.round_id JOIN versions v ON v.id = r.version_id WHERE v.status = 'open' AND s.number = 7`);
  expect(seven).toEqual({ today: true });
});
