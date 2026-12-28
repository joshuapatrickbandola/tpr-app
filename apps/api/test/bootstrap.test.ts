import { seed, setDay, STAFF, TUTORS } from '@tpr/db/testing';
import { bootstrapSchema } from '@tpr/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApi } from './helpers';

const TUTOR = TUTORS[1]!;
const DEPUTY = STAFF[0]!;

let api: Awaited<ReturnType<typeof createTestApi>>;
let version: number;
let cookie: string;
const session: Record<number, number> = {}; // session number to ID
let tutees: string[];

const ask = (query = '', who = cookie, headers = {}) => api.get(`/v/${version}/bootstrap${query}`, who, headers);
const load = async (query = '') => bootstrapSchema.parse(await (await ask(query)).json());
const statuses = async (query = '') => (await load(query)).reports.map((r) => r.status);

beforeAll(async () => {
  api = await createTestApi();
  await seed(api.db);
  version = (await api.db.query<{ id: number }>(`SELECT id FROM versions WHERE status = 'open'`)).rows[0]!.id;
  const rows = await api.db.query<{ id: number; number: number }>(
    `SELECT s.id, s.number FROM sessions s JOIN rounds r ON r.id = s.round_id WHERE r.version_id = ${version}`,
  );
  for (const s of rows.rows) session[s.number] = s.id;
  cookie = await api.signInAs(TUTOR.email);
  await setDay(api.db, 'saturday');
  tutees = (await load()).reports.map((r) => r.tuteeId);
});
beforeEach(() => api.db.exec('DELETE FROM tutee_attendance; DELETE FROM tutor_attendance; DELETE FROM module_feedback; DELETE FROM reports'));
afterAll(() => api.db.close());

describe('GET /bootstrap', () => {
  it('gives a tutor their own reports for this session, Slot 1 first', async () => {
    const work = await load();
    expect(work.sessionId).toBe(session[7]);
    expect(work.sessions.map((s) => s.number)).toEqual([7, 6, 5, 4, 3, 2, 1]); // not Session 8 yet
    expect(work.reports).toHaveLength(2);
    expect(work.reports.map((r) => [r.subject, r.group])).toEqual([['math', 1], ['math', 4]]);
    expect(work.reports[0]).toMatchObject({ firstName: expect.any(String), tier: expect.any(String), status: 'due' });
    expect(work.moduleReportsDue).toBeGreaterThan(0);
  });

  it.each([
    ['friday', 7, 'upcoming'],
    ['saturday', 7, 'due'],
    ['monday', 7, 'due'],
    ['tuesday', 8, 'upcoming'],
  ])('on %s, shows Session %i as %s', async (day, number, status) => {
    await setDay(api.db, day);
    const work = await load();
    expect(work.sessionId).toBe(session[number]);
    expect(work.reports.map((r) => r.status)).toEqual([status, status]);
    if (status === 'upcoming') expect(work.moduleReportsDue).toBe(0);
    await setDay(api.db, 'saturday');
  });

  it('shows missing reports in past sessions, only where the tutor was assigned', async () => {
    expect(await statuses(`?session=${session[6]}`)).toEqual(['missing', 'missing']);
    const move = (tutor: string) =>
      api.db.exec(`UPDATE assignments SET tutor_id = '${tutor}' WHERE session_id = ${session[6]} AND tutee_id = '${tutees[0]}' AND subject = 'math'`);
    await move(TUTORS[90]!.id);
    expect(await statuses(`?session=${session[6]}`)).toEqual(['missing']);
    await move(TUTOR.id);
  });

  it('leaves out reports when the tutee or the tutor was absent', async () => {
    await api.db.exec(`INSERT INTO tutee_attendance (session_id, tutee_id, status, marked_by)
                       VALUES (${session[7]}, '${tutees[0]}', 'absent', '${DEPUTY.id}')`);
    expect(await statuses()).toEqual(['not_due', 'due']);
    await api.db.exec(`INSERT INTO tutor_attendance (session_id, tutor_id, grade, status, marked_by)
                       VALUES (${session[7]}, '${TUTOR.id}', 5, 'absent', '${DEPUTY.id}')`);
    expect(await statuses()).toEqual(['not_due', 'not_due']);
  });

  it('shows a submitted report by when Submit was tapped', async () => {
    await api.db.exec(`INSERT INTO reports (id, session_id, tutee_id, subject, tutor_id, module_id, tier, lesson, finished,
                                            understanding, participation, ready, submitted_at)
      SELECT gen_random_uuid(), ${session[6]}, '${tutees[0]}', 'math', '${TUTOR.id}', min(id), 'basic', 1, 0, 0, 0, 'yes',
             (SELECT due_at + interval '1 day' FROM sessions WHERE id = ${session[6]})
      FROM modules WHERE version_id = ${version}`);
    const work = await load(`?session=${session[6]}`);
    expect(work.reports.map((r) => r.status)).toEqual(['extended', 'missing']);
    expect(work.reports[0]!.tier).toBe('basic'); // the tier on that day
  });

  it('stops counting a module once the tutor gives feedback on it', async () => {
    const before = (await load()).moduleReportsDue;
    await api.db.exec(`INSERT INTO module_feedback (id, tutor_id, module_id, round_id, worked)
      SELECT gen_random_uuid(), '${TUTOR.id}', m.id, r.id, 'Clear pictures.'
      FROM modules m JOIN rounds r ON r.version_id = m.version_id WHERE m.version_id = ${version}`);
    expect(before).toBeGreaterThan(0);
    expect((await load()).moduleReportsDue).toBe(0);
  });

  it('refuses sessions from the future, from another version or that make no sense', async () => {
    const other = await api.db.query<{ id: number }>(
      `SELECT s.id FROM sessions s JOIN rounds r ON r.id = s.round_id WHERE r.version_id <> ${version} LIMIT 1`,
    );
    for (const id of [session[8], other.rows[0]!.id, 999999, 'x', '1;2', '']) {
      expect((await ask(`?session=${id}`)).status).toBe(404);
    }
  });

  it('works for staff only in tutor view', async () => {
    const deputy = await api.signInAs(DEPUTY.email);
    expect((await ask('', deputy)).status).toBe(403);
    const res = await ask('', deputy, { 'X-View': 'tutor' });
    expect(((await res.json()) as { reports: unknown[] }).reports).toEqual([]);
  });
});
