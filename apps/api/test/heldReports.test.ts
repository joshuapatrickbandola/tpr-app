import { seed, setDay, STAFF, TUTORS } from '@tpr/db/testing';
import { heldReportsSchema, overviewSchema, syncResponseSchema } from '@tpr/shared';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { createTestApi } from './helpers';

const FIRST = TUTORS[1]!;
let api: Awaited<ReturnType<typeof createTestApi>>;
let version: number;
let session: number;
let tutee: string;
let erda: string;
let first: string;
let second: string;
let secondId: string;
let activity: number;

const one = async <Row>(sql: string) => (await api.db.query<Row>(sql)).rows[0]!;
const list = async () => heldReportsSchema.parse(await (await api.get(`/v/${version}/held-reports`, erda)).json());
const decide = (id: string, accept: unknown, cookie = erda) => api.post(`/v/${version}/held-reports/${id}`, { accept }, cookie);
const assign = (tutor: string) =>
  api.db.exec(`UPDATE assignments SET tutor_id = '${tutor}' WHERE session_id = ${session} AND tutee_id = '${tutee}' AND subject = 'math'`);
const seat = async () =>
  (await one<{ tutor_id: string }>(`SELECT tutor_id FROM assignments WHERE session_id = ${session} AND tutee_id = '${tutee}' AND subject = 'math'`)).tutor_id;
const lessons = async () =>
  (await api.db.query<{ lesson: number }>(`SELECT lesson FROM placements WHERE version_id = ${version} AND tutee_id = '${tutee}' AND subject = 'math' ORDER BY id`)).rows.map((p) => p.lesson);
const reports = async () => (await one<{ n: number }>('SELECT count(*)::int AS n FROM reports')).n;

async function send(email: string, cookie: string, notes = ' Sample note. ') {
  const now = new Date().toISOString();
  const report = {
    id: crypto.randomUUID(), sessionId: session, tuteeId: tutee, subject: 'math', baseVersion: 0, finished: 0, worksheet: null, understanding: 1,
    participation: 2, lastPlanHelped: null, ready: 'yes', notes, optionIds: [activity], openedAt: null, submittedAt: now,
  };
  const res = await api.post(`/v/${version}/sync`, { account: email, sentAt: now, entries: [{ mutationId: crypto.randomUUID(), kind: 'report', report }] }, cookie);
  return syncResponseSchema.parse(await res.json()).results[0]!.outcome.status;
}

beforeAll(async () => {
  api = await createTestApi();
  await seed(api.db);
  version = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'open'`)).id;
  session = (await one<{ id: number }>(`SELECT s.id FROM sessions s JOIN rounds r ON r.id = s.round_id WHERE r.version_id = ${version} AND s.number = 7`)).id;
  await api.db.exec('UPDATE version_members SET joined_at = now() WHERE joined_at IS NULL');
  first = await api.signInAs(FIRST.email);
  erda = await api.signInAs(STAFF.find((s) => s.division === 'ERDA' && s.staff_kind === 'pool')!.email);
  tutee = (await one<{ tutee_id: string }>(`SELECT tutee_id FROM assignments WHERE tutor_id = '${FIRST.id}' AND subject = 'math' ORDER BY tutee_id LIMIT 1`)).tutee_id;
  // Someone with nobody in this session, so they can take the tutee.
  const free = TUTORS[80]!;
  secondId = free.id;
  second = await api.signInAs(free.email);
  activity = (await one<{ id: number }>(`SELECT id FROM form_options WHERE version_id = ${version} AND label = 'Lesson proper'`)).id;
});
beforeEach(async () => {
  await api.db.exec(`DELETE FROM placements WHERE report_id IS NOT NULL; DELETE FROM reports; DELETE FROM held_reports;
    DELETE FROM assignments WHERE session_id = ${session} AND tutor_id = '${secondId}' AND tutee_id <> '${tutee}';
    DELETE FROM placements WHERE tutee_id = '${tutee}' AND subject = 'math' AND version_id = ${version};
    INSERT INTO placements (version_id, tutee_id, subject, tier, lesson) VALUES (${version}, '${tutee}', 'math', 'basic', 3)`);
  await setDay(api.db, 'saturday');
  await assign(secondId);
  expect(await send(FIRST.email, first)).toBe('held');
});
afterAll(() => api.db.close());

it('lists a held report with its answers, and counts it on Today', async () => {
  const [held, ...rest] = await list();
  expect(rest).toEqual([]);
  expect(held).toMatchObject({
    session: 7, subject: 'math', blocked: null, lesson: { tier: 'basic', number: 3 },
    picked: [{ question: 'activity', label: 'Lesson proper' }], report: { ready: 'yes', understanding: 1, status: 'on_time' },
  });
  expect(held!.assignedTo).not.toBe(held!.tutorName);
  expect(overviewSchema.parse(await (await api.get(`/v/${version}/overview`, erda)).json()).held).toBe(1);
});

it('makes an accepted report the tutee\'s report, gives the tutee back and moves them once', async () => {
  const { id } = (await list())[0]!;
  expect((await decide(id, true)).status).toBe(204);
  expect(await seat()).toBe(FIRST.id);
  expect(await lessons()).toEqual([3, 4]);
  expect(await one('SELECT tutor_id, tier, lesson, notes, ready, version FROM reports')).toEqual({
    tutor_id: FIRST.id, tier: 'basic', lesson: 3, notes: 'Sample note.', ready: 'yes', version: 1,
  });
  expect(await one('SELECT option_id FROM report_options')).toEqual({ option_id: activity });
  expect(await one('SELECT accepted FROM held_reports')).toEqual({ accepted: true });
  expect(await list()).toEqual([]);

  for (const again of [true, false]) expect((await decide(id, again)).status).toBe(409);
  expect(await lessons()).toEqual([3, 4]);
  expect(await reports()).toBe(1);
  // The other tutor's own report now waits for ERDA instead.
  expect(await send(TUTORS[80]!.email, second)).toBe('held');
  expect((await list())[0]!.blocked).toContain('already in');
});

it('leaves everything else alone when dismissed', async () => {
  const { id } = (await list())[0]!;
  expect((await decide(id, false)).status).toBe(204);
  expect(await list()).toEqual([]);
  expect(await seat()).toBe(secondId);
  expect(await lessons()).toEqual([3]);
  expect(await reports()).toBe(0);
  expect((await decide(id, true)).status).toBe(409);
  expect(await send(TUTORS[80]!.email, second)).toBe('saved');
});

it("can't replace a report that is already in, but can be dismissed", async () => {
  expect(await send(TUTORS[80]!.email, second, 'Theirs.')).toBe('saved');
  const { id, blocked } = (await list())[0]!;
  expect(blocked).toContain('already in');
  expect((await decide(id, true)).status).toBe(409);
  expect(await seat()).toBe(secondId);
  expect(await one('SELECT notes FROM reports')).toEqual({ notes: 'Theirs.' });
  expect(await one('SELECT accepted FROM held_reports')).toEqual({ accepted: null });
  expect((await decide(id, false)).status).toBe(204);
});

it("can't put a tutor at two tables in one slot", async () => {
  // Another tutee, in the same grade and slot but at another table, goes to the first tutor.
  const other = await one<{ tutee_id: string; subject: string; tutor_id: string }>(`SELECT o.tutee_id, o.subject, o.tutor_id FROM assignments a
    JOIN groups g ON g.id = a.group_id JOIN assignments o ON o.session_id = a.session_id
    JOIN groups og ON og.id = o.group_id AND (og.grade, og.slot) = (g.grade, g.slot) AND og.id <> g.id
    WHERE a.session_id = ${session} AND a.tutee_id = '${tutee}' AND a.subject = 'math' LIMIT 1`);
  const move = (tutor: string) =>
    api.db.exec(`UPDATE assignments SET tutor_id = '${tutor}' WHERE session_id = ${session} AND tutee_id = '${other.tutee_id}' AND subject = '${other.subject}'`);
  // Their other tutees at the first table would block the move, so set those aside.
  await api.db.exec(`CREATE TEMP TABLE aside AS SELECT * FROM assignments WHERE session_id = ${session} AND tutor_id = '${FIRST.id}';
    DELETE FROM assignments WHERE session_id = ${session} AND tutor_id = '${FIRST.id}'`);
  await move(FIRST.id);
  const { id, blocked } = (await list())[0]!;
  expect(blocked).toContain('another table');
  expect((await decide(id, true)).status).toBe(409);
  expect(await seat()).toBe(secondId);
  expect(await reports()).toBe(0);
  await move(other.tutor_id);
  await api.db.exec('INSERT INTO assignments SELECT * FROM aside; DROP TABLE aside');
});

it("is only for ERDA, and refuses what isn't valid", async () => {
  const { id } = (await list())[0]!;
  for (const division of ['DEE', 'DLR']) {
    const who = await api.signInAs(STAFF.find((s) => s.division === division)!.email);
    expect((await api.get(`/v/${version}/held-reports`, who)).status).toBe(404);
    expect((await decide(id, true, who)).status).toBe(404);
  }
  expect((await decide(id, true, first)).status).toBe(404);
  expect((await decide(id, 'yes')).status).toBe(400);
  expect((await decide(crypto.randomUUID(), true)).status).toBe(409);
  expect(await list()).toHaveLength(1);
});
