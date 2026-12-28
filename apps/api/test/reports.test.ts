import { seed, setDay, STAFF, TUTORS } from '@tpr/db/testing';
import { reportFormSchema, type ReportForm, type SaveReport } from '@tpr/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApi } from './helpers';

const TUTOR = TUTORS[1]!;

let api: Awaited<ReturnType<typeof createTestApi>>;
let version: number;
let cookie: string;
let tutee: string;
const session: Record<number, number> = {};

const one = async <Row>(sql: string) => (await api.db.query<Row>(sql)).rows[0]!;
const formPath = (number: number, id = tutee, subject = 'math') => `/v/${version}/reports/${session[number]}/${id}/${subject}`;
const load = async (number: number): Promise<ReportForm> =>
  reportFormSchema.parse(await (await api.get(formPath(number), cookie)).json());
const optionId = async (label: string) =>
  (await one<{ id: number }>(`SELECT id FROM form_options WHERE version_id = ${version} AND label = '${label}' ORDER BY id LIMIT 1`)).id;

async function answers(number: number, changes: Partial<SaveReport> = {}): Promise<SaveReport> {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    sessionId: session[number]!,
    tuteeId: tutee,
    subject: 'math',
    baseVersion: 0,
    finished: 1,
    worksheet: null,
    understanding: 0,
    participation: 2,
    lastPlanHelped: null,
    ready: 'yes',
    notes: '  Sample note.  ',
    optionIds: [await optionId('Lesson proper'), await optionId('Slower pacing')],
    openedAt: null,
    submittedAt: now,
    sentAt: now,
    ...changes,
  };
}
const save = async (number: number, changes: Partial<SaveReport> = {}, who = cookie) =>
  api.post(`/v/${version}/reports`, await answers(number, changes), who);
const saved = () => one<{ n: number }>('SELECT count(*)::int AS n FROM reports').then((r) => r.n);

beforeAll(async () => {
  api = await createTestApi();
  await seed(api.db);
  version = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'open'`)).id;
  const { rows } = await api.db.query<{ id: number; number: number }>(
    `SELECT s.id, s.number FROM sessions s JOIN rounds r ON r.id = s.round_id WHERE r.version_id = ${version}`,
  );
  for (const s of rows) session[s.number] = s.id;
  cookie = await api.signInAs(TUTOR.email);
  tutee = (await one<{ tutee_id: string }>(`SELECT tutee_id FROM assignments WHERE tutor_id = '${TUTOR.id}' ORDER BY tutee_id LIMIT 1`)).tutee_id;
});
beforeEach(async () => {
  await api.db.exec(`DELETE FROM reports; UPDATE tutees SET assignments_allowed = true; UPDATE form_options SET active = true`);
  await setDay(api.db, 'saturday');
});
afterAll(() => api.db.close());

describe('the form', () => {
  it('fills in the tutee, lesson and choices for the subject', async () => {
    const form = await load(7);
    expect(form).toMatchObject({ subject: 'math', slot: 1, editing: 'open', report: null, lastPlan: [], tutee: { id: tutee } });
    expect(form.lesson?.moduleTitle).toEqual(expect.any(String));
    const difficulties = form.options.filter((o) => o.question === 'difficulty').map((o) => o.label);
    expect(difficulties).toContain('Basic number facts');
    expect(difficulties).not.toContain('Grammar rules');
    expect(form.others).toHaveLength(1);
  });

  it('shows the plan from the report before', async () => {
    await save(5);
    expect((await load(7)).lastPlan).toEqual(['Slower pacing']);
    expect((await load(5)).lastPlan).toEqual([]);
  });

  it('is only for the assigned tutor, tutee, subject and past or current session', async () => {
    const other = await one<{ tutee_id: string }>(`SELECT tutee_id FROM assignments WHERE tutor_id = '${TUTORS[7]!.id}' LIMIT 1`);
    for (const path of [formPath(7, other.tutee_id), formPath(7, tutee, 'english'), formPath(8), formPath(7, 'x'), formPath(7, tutee, 'art')]) {
      expect((await api.get(path, cookie)).status).toBe(404);
    }
    const deputy = await api.signInAs(STAFF[0]!.email);
    expect((await api.get(formPath(7), deputy)).status).toBe(403);
    expect((await api.get(formPath(7), deputy, { 'X-View': 'tutor' })).status).toBe(404);
  });
});

describe('sending a report', () => {
  it('saves it on time, with its choices, tier and lesson', async () => {
    const res = await save(7);
    expect(await res.json()).toEqual({ version: 1 });
    const form = await load(7);
    expect(form.report).toMatchObject({ version: 1, status: 'on_time', finished: 1, worksheet: null, ready: 'yes', notes: 'Sample note.' });
    expect(form.report!.optionIds).toHaveLength(2);
    expect(await one('SELECT lesson, tier FROM reports')).toEqual({ lesson: form.lesson!.number, tier: form.lesson!.tier });
  });

  it('works for both subjects', async () => {
    const id = (await one<{ tutor_id: string }>(`SELECT tutor_id FROM assignments WHERE tutee_id = '${tutee}' AND subject = 'english' AND session_id = ${session[7]}`)).tutor_id;
    await api.db.exec(`UPDATE assignments SET tutor_id = '${TUTOR.id}' WHERE tutee_id = '${tutee}' AND subject = 'english' AND session_id = ${session[7]}`);
    expect((await save(7)).status).toBe(200);
    const english = await one<{ id: number }>(`SELECT id FROM form_options WHERE version_id = ${version} AND label = 'Grammar rules'`);
    const activity = await optionId('Worksheet');
    expect((await save(7, { subject: 'english', optionIds: [activity, english.id] })).status).toBe(200);
    expect(await saved()).toBe(2);
    await api.db.exec(`UPDATE assignments SET tutor_id = '${id}' WHERE tutee_id = '${tutee}' AND subject = 'english' AND session_id = ${session[7]}`);
  });

  it('marks a missing report from a past session as late', async () => {
    expect((await save(6)).status).toBe(200);
    expect((await load(6)).report?.status).toBe('late');
    expect((await load(6)).editing).toBe('closed');
  });

  it('is refused before the session day', async () => {
    await setDay(api.db, 'friday');
    expect((await load(7)).editing).toBe('not_yet');
    expect((await save(7)).status).toBe(409);
    expect(await saved()).toBe(0);
  });

  it('uses the time Submit was tapped, corrects the clock and flags impossible times', async () => {
    await setDay(api.db, 'monday');
    const hours = (n: number) => new Date(Date.now() + n * 3_600_000).toISOString();
    // Tapped 48 hours before it was sent, on a phone running 5 hours fast.
    await save(7, { submittedAt: hours(5 - 48), sentAt: hours(5), openedAt: hours(5 - 49) });
    const row = await one<{ flagged: boolean; early: boolean; offset: number; opened: boolean }>(
      `SELECT time_flagged AS flagged, received_at - submitted_at BETWEEN '47:59' AND '48:01' AS early,
              round(clock_offset_ms / 3600000.0)::int AS offset, opened_at < submitted_at AS opened FROM reports`,
    );
    expect(row).toEqual({ flagged: false, early: true, offset: -5, opened: true });

    await api.db.exec('DELETE FROM reports');
    await save(7, { submittedAt: hours(-24 * 5) });
    expect(await one('SELECT time_flagged FROM reports')).toEqual({ time_flagged: true });
  });

  it('refuses choices that break the rules, and saves nothing', async () => {
    const activity = await optionId('Lesson proper');
    const takeHome = await optionId('Take-home practice');
    const none = await optionId('None needed');
    const foreign = (await one<{ id: number }>(`SELECT id FROM form_options WHERE version_id <> ${version} LIMIT 1`)).id;
    const english = await optionId('Grammar rules');
    for (const optionIds of [[], [takeHome], [activity, none, takeHome], [activity, foreign], [activity, english], [activity, activity]]) {
      expect((await save(7, { optionIds })).status).toBe(422);
    }
    expect((await save(7, { optionIds: [activity, takeHome] })).status).toBe(200);
    await api.db.exec('DELETE FROM reports; UPDATE tutees SET assignments_allowed = false');
    expect((await save(7, { optionIds: [activity, takeHome] })).status).toBe(422);
    expect((await save(7, { finished: 4 })).status).toBe(422);
    expect((await save(7, { ready: 'maybe' as 'yes' })).status).toBe(422);
    expect(await saved()).toBe(0);
  });

  it("is refused for another tutor's tutee", async () => {
    const other = await api.signInAs(TUTORS[7]!.email);
    expect((await save(7, {}, other)).status).toBe(404);
    expect(await saved()).toBe(0);
  });
});

describe('editing a report', () => {
  it('replaces the answers and keeps the submit time', async () => {
    await save(7);
    const before = await one<{ submitted_at: Date }>('SELECT submitted_at FROM reports');
    const worksheet = await optionId('Worksheet');
    expect(await (await save(7, { baseVersion: 1, ready: 'no', notes: '', optionIds: [worksheet] })).json()).toEqual({ version: 2 });
    expect((await load(7)).report).toMatchObject({ version: 2, ready: 'no', notes: '', optionIds: [worksheet] });
    expect(await one('SELECT submitted_at FROM reports')).toEqual(before);
    expect(await saved()).toBe(1);
  });

  it('is refused from an old version, or as a second new report', async () => {
    await save(7);
    await save(7, { baseVersion: 1, ready: 'no' });
    expect((await save(7, { baseVersion: 1, ready: 'review' })).status).toBe(409);
    expect((await save(7, { baseVersion: 0, ready: 'review' })).status).toBe(409);
    expect((await load(7)).report).toMatchObject({ version: 2, ready: 'no' });
  });

  it('is open through Monday, then closes', async () => {
    await save(7);
    await setDay(api.db, 'monday');
    expect((await save(7, { baseVersion: 1 })).status).toBe(200);
    await setDay(api.db, 'tuesday');
    expect((await load(7)).editing).toBe('closed');
    expect((await save(7, { baseVersion: 2 })).status).toBe(409);
  });

  it('keeps a retired choice the report already had, but offers it to no one else', async () => {
    const slower = await optionId('Slower pacing');
    await save(7);
    await api.db.exec(`UPDATE form_options SET active = false WHERE id = ${slower}`);
    expect((await load(7)).options.map((o) => o.id)).toContain(slower);
    expect((await load(6)).options.map((o) => o.id)).not.toContain(slower);
    expect((await save(7, { baseVersion: 1 })).status).toBe(200);
    expect((await save(6)).status).toBe(422);
  });
});
