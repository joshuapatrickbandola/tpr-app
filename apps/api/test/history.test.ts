import { seed, setDay, STAFF, TUTORS } from '@tpr/db/testing';
import { tuteeProfileSchema, tuteeReportSchema } from '@tpr/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApi } from './helpers';

const TUTOR = TUTORS[1]!; // teaches Math only
const EARLIER = TUTORS[80]!;

let api: Awaited<ReturnType<typeof createTestApi>>;
let version: number;
let closed: number;
let tutee: string;
const session: Record<number, number> = {};
const cookies: Record<string, string> = {};

const one = async <Row>(sql: string) => (await api.db.query<Row>(sql)).rows[0]!;
const assign = (tutor: string, number: number) =>
  api.db.exec(`UPDATE assignments SET tutor_id = '${tutor}' WHERE tutee_id = '${tutee}' AND subject = 'math' AND session_id = ${session[number]}`);
const profile = async (who: string, headers = {}) =>
  (await (await api.get(`/v/${version}/tutees/${tutee}`, cookies[who], headers)).json()) as { reports?: unknown[] };
const open = (who: string, number: number, subject = 'math', headers = {}, v = version) =>
  api.get(`/v/${v}/tutees/${tutee}/reports/${session[number]}/${subject}`, cookies[who], headers);

/** Session 5 Math by an earlier tutor, Session 6 English by its own tutor, and Session 7 Math by this one. */
beforeAll(async () => {
  api = await createTestApi();
  await seed(api.db);
  await setDay(api.db, 'saturday');
  version = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'open'`)).id;
  closed = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'closed'`)).id;
  const { rows } = await api.db.query<{ id: number; number: number }>(
    `SELECT s.id, s.number FROM sessions s JOIN rounds r ON r.id = s.round_id WHERE r.version_id = ${version}`,
  );
  for (const s of rows) session[s.number] = s.id;
  tutee = (await one<{ tutee_id: string }>(`SELECT tutee_id FROM assignments WHERE tutor_id = '${TUTOR.id}' ORDER BY tutee_id LIMIT 1`)).tutee_id;
  await assign(EARLIER.id, 5);
  for (const [number, subject] of [[5, 'math'], [6, 'english'], [7, 'math']] as const) {
    await api.db.exec(`
      INSERT INTO reports (id, session_id, tutee_id, subject, tutor_id, module_id, tier, lesson, finished, understanding,
                           participation, ready, notes, submitted_at)
      SELECT gen_random_uuid(), a.session_id, a.tutee_id, a.subject, a.tutor_id,
             (SELECT id FROM modules WHERE version_id = ${version} AND subject = a.subject ORDER BY id LIMIT 1),
             'basic', 2, 1, 0, 2, 'review', 'Sample note ${number}.', s.due_at
      FROM assignments a JOIN sessions s ON s.id = a.session_id
      WHERE a.session_id = ${session[number]} AND a.tutee_id = '${tutee}' AND a.subject = '${subject}'`);
  }
  await api.db.exec(`INSERT INTO report_options (report_id, option_id)
    SELECT r.id, o.id FROM reports r, form_options o
    WHERE r.session_id = ${session[5]} AND o.version_id = ${version} AND o.label IN ('Lesson proper', 'Slower pacing')`);
  cookies.tutor = await api.signInAs(TUTOR.email);
  cookies.earlier = await api.signInAs(EARLIER.email);
  cookies.unlisted = await api.signInAs('sample.unlisted@student.ateneo.edu');
  for (const s of STAFF) cookies[`${s.division} ${s.staff_kind}`] = await api.signInAs(s.email);
});
afterAll(() => api.db.close());

describe('the assigned tutor', () => {
  it("sees every report for their subject, with earlier tutors' names", async () => {
    const { reports } = tuteeProfileSchema.parse(await profile('tutor'));
    expect(reports).toEqual([
      { sessionId: session[7], session: 7, subject: 'math', tutorName: TUTOR.full_name },
      { sessionId: session[5], session: 5, subject: 'math', tutorName: EARLIER.full_name },
    ]);
  });

  it("opens an earlier tutor's report, with its choices and the lesson of that day", async () => {
    const report = tuteeReportSchema.parse(await (await open('tutor', 5)).json());
    expect(report).toMatchObject({
      session: 5,
      tutorName: EARLIER.full_name,
      lesson: { tier: 'basic', number: 2 },
      report: { notes: 'Sample note 5.', status: 'on_time', worksheet: null },
    });
    expect(report.picked).toHaveLength(2);
    expect(report.picked).toContainEqual({ question: 'activity', label: 'Lesson proper' });
  });

  it("can't open the other subject, a missing report, or anything once reassigned", async () => {
    expect((await open('tutor', 6, 'english')).status).toBe(404);
    expect((await open('tutor', 6)).status).toBe(404);
    // Session 7 has a report, so the app can't reassign it. This checks reading on its own.
    await api.db.exec('ALTER TABLE assignments DISABLE TRIGGER check_assignment');
    await assign(TUTORS[79]!.id, 7);
    expect((await open('tutor', 5)).status).toBe(404);
    await assign(TUTOR.id, 7);
    await api.db.exec('ALTER TABLE assignments ENABLE TRIGGER check_assignment');
    expect((await open('tutor', 5)).status).toBe(200);
  });
});

it('refuses everyone else, including a past tutor', async () => {
  for (const who of ['earlier', 'unlisted', 'DLR deputy', 'DLR pool']) {
    for (const number of [5, 7]) expect((await open(who, number)).status).toBe(404);
  }
});

it.each(['ERDA deputy', 'ERDA pool'])('%s sees every report in both subjects', async (who) => {
  expect((await profile(who)).reports).toHaveLength(3);
  expect((await open(who, 6, 'english')).status).toBe(200);
  expect((await open(who, 6, 'english', { 'X-View': 'tutor' })).status).toBe(404);
});

it.each(['DEE deputy', 'DEE pool'])('%s sees the tutee but no reports field at all', async (who) => {
  expect(await profile(who)).toHaveProperty('healthNote');
  expect(await profile(who)).not.toHaveProperty('reports');
  expect((await open(who, 7)).status).toBe(404);
});

it("doesn't open a report through another version", async () => {
  expect((await open('ERDA deputy', 7, 'math', {}, closed)).status).toBe(404);
});
