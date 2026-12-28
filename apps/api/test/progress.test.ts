import { seed, setDay, STAFF, TUTORS } from '@tpr/db/testing';
import { assessmentListSchema, bootstrapSchema, overviewSchema, reportFormSchema, syncResponseSchema, type Subject } from '@tpr/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApi } from './helpers';

const TUTOR = TUTORS[1]!;
let api: Awaited<ReturnType<typeof createTestApi>>;
let version: number;
let cookie: string;
let erda: string;
let tutee: string;
let activity: number;
const session: Record<number, number> = {};

type Ready = 'yes' | 'no' | 'review';
const one = async <Row>(sql: string) => (await api.db.query<Row>(sql)).rows[0]!;

/** Everything the tutee was placed at, oldest first, such as "basic 3" or "basic 6 waits". */
const history = async () =>
  (
    await api.db.query<{ tier: string; lesson: number; waits: boolean }>(
      `SELECT tier, lesson, awaiting_assessment AS waits FROM placements WHERE version_id = ${version} AND tutee_id = '${tutee}' AND subject = 'math' ORDER BY id`,
    )
  ).rows.map((p) => `${p.tier} ${p.lesson}${p.waits ? ' waits' : ''}`);

const form = async (number: number) =>
  reportFormSchema.parse(await (await api.get(`/v/${version}/reports/${session[number]}/${tutee}/math`, cookie)).json());

async function save(number: number, ready: Ready, { baseVersion = 0, id = crypto.randomUUID(), mutationId = crypto.randomUUID(), subject = 'math' as Subject } = {}) {
  const now = new Date().toISOString();
  const report = {
    id, sessionId: session[number], tuteeId: tutee, subject, baseVersion, finished: 0, worksheet: null, understanding: 0,
    participation: 2, lastPlanHelped: null, ready, notes: '', optionIds: [activity], openedAt: null, submittedAt: now,
  };
  const res = await api.post(`/v/${version}/sync`, { account: TUTOR.email, sentAt: now, entries: [{ mutationId, kind: 'report', report }] }, cookie);
  const [result] = syncResponseSchema.parse(await res.json()).results;
  expect(result!.outcome).toEqual({ status: 'saved', version: baseVersion + 1 });
}
const startAt = (lesson: number, tier = 'basic') =>
  api.db.exec(`DELETE FROM placements WHERE tutee_id = '${tutee}' AND subject = 'math' AND version_id = ${version};
    INSERT INTO placements (version_id, tutee_id, subject, tier, lesson) VALUES (${version}, '${tutee}', 'math', '${tier}', ${lesson})`);

beforeAll(async () => {
  api = await createTestApi();
  await seed(api.db);
  version = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'open'`)).id;
  const { rows } = await api.db.query<{ id: number; number: number }>(
    `SELECT s.id, s.number FROM sessions s JOIN rounds r ON r.id = s.round_id WHERE r.version_id = ${version}`,
  );
  for (const s of rows) session[s.number] = s.id;
  cookie = await api.signInAs(TUTOR.email);
  erda = await api.signInAs(STAFF.find((s) => s.division === 'ERDA' && s.staff_kind === 'pool')!.email);
  await api.db.exec('UPDATE version_members SET joined_at = now() WHERE joined_at IS NULL');
  tutee = (await one<{ tutee_id: string }>(`SELECT tutee_id FROM assignments WHERE tutor_id = '${TUTOR.id}' ORDER BY tutee_id LIMIT 1`)).tutee_id;
  activity = (await one<{ id: number }>(`SELECT id FROM form_options WHERE version_id = ${version} AND label = 'Lesson proper'`)).id;
});
beforeEach(async () => {
  await api.db.exec('DELETE FROM placements WHERE report_id IS NOT NULL OR assessment_id IS NOT NULL; DELETE FROM assessments; DELETE FROM reports');
  await startAt(3);
  await setDay(api.db, 'saturday');
});
afterAll(() => api.db.close());

it('moves up one lesson on "Yes", and stays on "No"', async () => {
  await save(7, 'yes');
  expect(await history()).toEqual(['basic 3', 'basic 4']);
  await api.db.exec('DELETE FROM placements WHERE report_id IS NOT NULL; DELETE FROM reports');
  await startAt(3);
  await save(7, 'no');
  expect(await history()).toEqual(['basic 3']);
});

it('moves back exactly once when "Yes" becomes "No", and never moves twice', async () => {
  const id = crypto.randomUUID();
  await save(7, 'yes', { id });
  await save(7, 'yes', { id, baseVersion: 1 });
  expect(await history()).toEqual(['basic 3', 'basic 4']);
  await save(7, 'no', { id, baseVersion: 2 });
  await save(7, 'no', { id, baseVersion: 3 });
  expect((await history()).at(-1)).toBe('basic 3');
  await save(7, 'review', { id, baseVersion: 4 });
  expect(await history()).toEqual(['basic 3', 'basic 4']);
});

it('moves up when "No" becomes "Yes"', async () => {
  const id = crypto.randomUUID();
  await save(7, 'no', { id });
  await save(7, 'yes', { id, baseVersion: 1 });
  expect(await history()).toEqual(['basic 3', 'basic 4']);
});

it("doesn't move again when the same send is repeated", async () => {
  const mutationId = crypto.randomUUID();
  const id = crypto.randomUUID();
  await save(7, 'yes', { mutationId, id });
  await save(7, 'yes', { mutationId, id });
  expect(await history()).toEqual(['basic 3', 'basic 4']);
});

it('waits for an assessment after lesson 6, in the same tier', async () => {
  await startAt(6);
  const id = crypto.randomUUID();
  await save(7, 'yes', { id });
  expect(await history()).toEqual(['basic 6', 'basic 6 waits']);
  await save(7, 'no', { id, baseVersion: 1 });
  expect((await history()).at(-1)).toBe('basic 6');
  await save(7, 'yes', { id, baseVersion: 2 });
  expect(await history()).toEqual(['basic 6', 'basic 6 waits']);
});

it('keeps the report about its own lesson after the tutee moves', async () => {
  const before = await form(7);
  await save(7, 'yes');
  const after = await form(7);
  expect(after.lesson).toEqual(before.lesson);
  expect(after.lesson!.number).toBe(3);
  await setDay(api.db, 'tuesday');
  expect((await form(8)).lesson!.number).toBe(4);
});

it('reminds only the next session about a refresher', async () => {
  const { lesson } = await form(6);
  await save(6, 'review');
  expect((await form(6)).lesson!.refresher).toBeNull();
  expect((await form(7)).lesson!.refresher).toEqual({ moduleTitle: lesson!.moduleTitle, beforeAssessment: false });
  await save(7, 'no');
  expect((await form(7)).lesson!.refresher).not.toBeNull(); // still there while editing
  await setDay(api.db, 'tuesday');
  expect((await form(8)).lesson!.refresher).toBeNull();
});

it('asks for the refresher before the assessment on lesson 6', async () => {
  await startAt(6);
  await save(6, 'review');
  expect((await form(7)).lesson).toMatchObject({ number: 6, refresher: { beforeAssessment: true } });
});

it("lets a newer session's answer win over a late report", async () => {
  await save(7, 'yes');
  expect((await form(6)).lesson!.number).toBe(3); // what they were on then
  await save(6, 'yes');
  expect(await history()).toEqual(['basic 3', 'basic 4']);
  expect(await one(`SELECT lesson FROM reports WHERE session_id = ${session[6]}`)).toEqual({ lesson: 3 });
});

it('leaves an assessment alone when an older report is edited', async () => {
  await startAt(6);
  const id = crypto.randomUUID();
  await save(7, 'yes', { id });
  await api.db.exec(`INSERT INTO placements (version_id, tutee_id, subject, tier, lesson) VALUES (${version}, '${tutee}', 'math', 'intermediate', 5)`);
  await save(7, 'no', { id, baseVersion: 1 });
  expect((await history()).at(-1)).toBe('intermediate 5');
});

it('keeps asking for feedback on the module that was taught, not the next one', async () => {
  const due = async () => bootstrapSchema.parse(await (await api.get(`/v/${version}/bootstrap`, cookie)).json()).modulesDue.length;
  const before = await due();
  await save(7, 'yes');
  expect(await due()).toBe(before);
});

describe('tier assessments', () => {
  const list = async () => assessmentListSchema.parse(await (await api.get(`/v/${version}/assessments`, erda)).json());
  const record = (placementId: number, tier: string, lesson: number | null = null, who = erda) =>
    api.post(`/v/${version}/assessments`, { placementId, tier, lesson }, who);

  it('lists who finished lesson 6, and starts Foundational to Basic Math at module 7', async () => {
    await startAt(6, 'foundational');
    expect(await list()).toEqual([]);
    await save(7, 'review');
    const [waiting] = await list();
    expect(waiting).toMatchObject({ tuteeId: tutee, subject: 'math', tier: 'foundational', review: 'More Order of Operations' });
    expect(waiting!.options.map((o) => [o.tier, o.start])).toEqual([['foundational', 1], ['basic', 3], ['intermediate', 1]]);
    expect(waiting!.options[1]!.lessons[2]!.moduleTitle).toBe('Introduction to Fractions');
    expect((await record(waiting!.placementId, 'basic')).status).toBe(204);
    expect(await history()).toEqual(['foundational 6', 'foundational 6 waits', 'basic 3']);
    expect(await list()).toEqual([]);
    expect(await one('SELECT from_tier, to_tier, subject FROM assessments')).toEqual({ from_tier: 'foundational', to_tier: 'basic', subject: 'math' });
  });

  it('can be recorded only once, and not in a tier Math lacks', async () => {
    await startAt(6);
    await save(7, 'yes');
    const { placementId } = (await list())[0]!;
    expect((await record(placementId, 'advanced')).status).toBe(409);
    const both = await Promise.all([record(placementId, 'basic'), record(placementId, 'intermediate')]);
    expect(both.map((r) => r.status).sort()).toEqual([204, 409]);
    expect((await one<{ n: number }>('SELECT count(*)::int AS n FROM assessments')).n).toBe(1);
  });

  it("needs a starting lesson when the tiers share their lessons, such as Grade 5 English Foundational to Basic", async () => {
    await api.db.exec(`INSERT INTO placements (version_id, tutee_id, subject, tier, lesson, awaiting_assessment)
      SELECT ${version}, tutee_id, 'english', 'foundational', 6, true FROM enrollments WHERE version_id = ${version} AND grade = 5 ORDER BY tutee_id LIMIT 1`);
    const { placementId, options, tuteeId } = (await list())[0]!;
    expect(options.map((o) => o.start)).toEqual([1, null, 6, 6]);
    const refused = await record(placementId, 'basic');
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: 'Choose the starting lesson.' });
    expect((await record(placementId, 'basic', 4)).status).toBe(204);
    expect(await one(`SELECT tier, lesson FROM placements WHERE tutee_id = '${tuteeId}' AND subject = 'english' ORDER BY id DESC LIMIT 1`)).toEqual({ tier: 'basic', lesson: 4 });
  });

  it("doesn't change a report about a day before the assessment", async () => {
    await startAt(6);
    await save(6, 'yes');
    await setDay(api.db, 'monday'); // Session 7 was two days ago and its report isn't in
    await record((await list())[0]!.placementId, 'intermediate');
    expect((await form(7)).lesson).toMatchObject({ tier: 'basic', number: 6 });
    await save(7, 'yes');
    expect((await history()).at(-1)).toBe('intermediate 5');
    await setDay(api.db, 'tuesday');
    expect((await form(8)).lesson).toMatchObject({ tier: 'intermediate', number: 5, refresher: null });
  });

  it('is only for ERDA', async () => {
    await startAt(6);
    await save(7, 'yes');
    const { placementId } = (await list())[0]!;
    const dee = await api.signInAs(STAFF.find((s) => s.division === 'DEE')!.email);
    for (const who of [cookie, dee]) {
      expect((await api.get(`/v/${version}/assessments`, who)).status).toBe(404);
      expect((await record(placementId, 'basic', null, who)).status).toBe(404);
    }
  });
});

describe("ERDA's overview", () => {
  const overview = async (query = '') => overviewSchema.parse(await (await api.get(`/v/${version}/overview${query}`, erda)).json());
  beforeEach(() => api.db.exec('DELETE FROM placements WHERE awaiting_assessment; DELETE FROM tutee_attendance; DELETE FROM tutor_attendance'));

  it('counts due and sent reports, refreshers and follow-ups', async () => {
    const before = await overview();
    expect(before).toMatchObject({ sessionId: session[7], isOver: false, conflicts: [], assessments: 0, needTutor: 120 });
    expect(before.reports).toHaveLength(120);
    expect(before.sessions.map((s) => s.number)).toEqual([7, 6, 5, 4, 3, 2, 1]);
    const { id } = await one<{ id: number }>(`SELECT id FROM form_options WHERE version_id = ${version} AND label = 'Contact the parent'`);
    await save(7, 'review');
    await api.db.exec(`INSERT INTO report_options (report_id, option_id) SELECT id, ${id} FROM reports`);
    const after = await overview();
    expect(after.reports.filter((r) => r.isIn)).toEqual([
      expect.objectContaining({ tuteeId: tutee, subject: 'math', review: expect.any(String), followUps: ['Contact the parent'] }),
    ]);
    expect(after.needTutor).toBe(119); // a sent report doesn't need a tutor
  });

  it("leaves out absent people's reports, and shows disagreements and assessments", async () => {
    const someone = STAFF[0]!.id;
    await startAt(6);
    await save(6, 'yes');
    await api.db.exec(`INSERT INTO tutee_attendance (session_id, tutee_id, status, marked_by, conflict_status, conflict_by)
      VALUES (${session[7]}, '${tutee}', 'absent', '${someone}', 'present', '${STAFF[1]!.id}');
      INSERT INTO tutor_attendance (session_id, tutor_id, grade, status, marked_by)
      SELECT DISTINCT ${session[7]}, a.tutor_id, g.grade, 'present'::presence, '${someone}'::uuid FROM assignments a JOIN groups g ON g.id = a.group_id WHERE a.session_id = ${session[7]}`);
    const now = await overview();
    expect(now.reports).toHaveLength(118);
    expect(now).toMatchObject({ needTutor: 0, assessments: 1 });
    expect(now.conflicts).toHaveLength(1);
  });

  it('keeps showing the last session from Tuesday, with its missing reports', async () => {
    await setDay(api.db, 'tuesday');
    expect(await overview()).toMatchObject({ sessionId: session[7], isOver: true, needTutor: 0 });
    expect(await overview(`?session=${session[5]}`)).toMatchObject({ sessionId: session[5], isOver: true });
    for (const query of [`?session=${session[8]}`, '?session=99999', '?session=x']) {
      expect((await api.get(`/v/${version}/overview${query}`, erda)).status).toBe(404);
    }
  });

  it('is only for ERDA, with no health or contact details', async () => {
    const dee = await api.signInAs(STAFF.find((s) => s.division === 'DEE')!.email);
    const dlr = await api.signInAs(STAFF.find((s) => s.division === 'DLR')!.email);
    for (const who of [cookie, dee, dlr]) expect((await api.get(`/v/${version}/overview`, who)).status).toBe(404);
    expect((await api.get(`/v/${version}/overview`, erda, { 'X-View': 'tutor' })).status).toBe(404);
    const { reports } = (await (await api.get(`/v/${version}/overview`, erda)).json()) as { reports: object[] };
    expect(Object.keys(reports[0]!).sort()).toEqual(
      ['firstName', 'followUps', 'grade', 'isIn', 'lastName', 'review', 'subject', 'tuteeId', 'tutorId', 'tutorName'],
    );
  });
});
