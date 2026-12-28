import { seed, setDay, STAFF, TUTORS } from '@tpr/db/testing';
import { reportFormSchema, syncResponseSchema, type ReportForm, type SaveReport } from '@tpr/shared';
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

type Changes = Partial<SaveReport> & { sentAt?: string; mutationId?: string };

async function answers(number: number, changes: Partial<SaveReport> = {}): Promise<SaveReport> {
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
    submittedAt: new Date().toISOString(),
    ...changes,
  };
}
const emails = new Map<string, string>();
async function signIn(email: string) {
  const login = await api.signInAs(email);
  emails.set(login, email);
  return login;
}
const send = (entries: unknown[], who = cookie, { sentAt = new Date().toISOString(), v = version, account = emails.get(who) ?? '' } = {}) =>
  api.post(`/v/${v}/sync`, { account, sentAt, entries }, who);
const outcomes = async (res: Response | Promise<Response>) =>
  syncResponseSchema.parse(await (await res).json()).results.map((r) => r.outcome);

/** Sends one report and returns what the server did with it. */
async function save(number: number, { sentAt, mutationId = crypto.randomUUID(), ...changes }: Changes = {}, who = cookie) {
  const entry = { mutationId, kind: 'report', report: await answers(number, changes) };
  return (await outcomes(send([entry], who, { sentAt })))[0]!;
}
const saved = () => one<{ n: number }>('SELECT count(*)::int AS n FROM reports').then((r) => r.n);

beforeAll(async () => {
  api = await createTestApi();
  await seed(api.db);
  version = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'open'`)).id;
  const { rows } = await api.db.query<{ id: number; number: number }>(
    `SELECT s.id, s.number FROM sessions s JOIN rounds r ON r.id = s.round_id WHERE r.version_id = ${version}`,
  );
  for (const s of rows) session[s.number] = s.id;
  cookie = await signIn(TUTOR.email);
  tutee = (await one<{ tutee_id: string }>(`SELECT tutee_id FROM assignments WHERE tutor_id = '${TUTOR.id}' ORDER BY tutee_id LIMIT 1`)).tutee_id;
});
beforeEach(async () => {
  await api.db.exec(`DELETE FROM placements WHERE report_id IS NOT NULL; DELETE FROM reports; DELETE FROM held_reports; UPDATE tutees SET assignments_allowed = true; UPDATE form_options SET active = true`);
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
    const deputy = await signIn(STAFF[0]!.email);
    expect((await api.get(formPath(7), deputy)).status).toBe(403);
    expect((await api.get(formPath(7), deputy, { 'X-View': 'tutor' })).status).toBe(404);
  });
});

describe('sending a report', () => {
  it('saves it on time, with its choices, tier and lesson', async () => {
    expect(await save(7)).toEqual({ status: 'saved', version: 1 });
    const form = await load(7);
    expect(form.report).toMatchObject({ version: 1, status: 'on_time', finished: 1, worksheet: null, ready: 'yes', notes: 'Sample note.' });
    expect(form.report!.optionIds).toHaveLength(2);
    expect(await one('SELECT lesson, tier FROM reports')).toEqual({ lesson: form.lesson!.number, tier: form.lesson!.tier });
  });

  it('works for both subjects', async () => {
    const id = (await one<{ tutor_id: string }>(`SELECT tutor_id FROM assignments WHERE tutee_id = '${tutee}' AND subject = 'english' AND session_id = ${session[7]}`)).tutor_id;
    // Their other tutee sits in that slot, so someone else takes that one first.
    const swap = (from: string, to: string) =>
      api.db.exec(`UPDATE assignments SET tutor_id = '${to}' WHERE tutor_id = '${from}' AND tutee_id <> '${tutee}' AND session_id = ${session[7]}`);
    await swap(TUTOR.id, TUTORS[100]!.id);
    await api.db.exec(`UPDATE assignments SET tutor_id = '${TUTOR.id}' WHERE tutee_id = '${tutee}' AND subject = 'english' AND session_id = ${session[7]}`);
    expect((await save(7)).status).toBe('saved');
    const english = await one<{ id: number }>(`SELECT id FROM form_options WHERE version_id = ${version} AND label = 'Grammar rules'`);
    const activity = await optionId('Worksheet');
    expect((await save(7, { subject: 'english', optionIds: [activity, english.id] })).status).toBe('saved');
    expect(await saved()).toBe(2);
    await api.db.exec(`DELETE FROM placements WHERE report_id IS NOT NULL; DELETE FROM reports; UPDATE assignments SET tutor_id = '${id}' WHERE tutee_id = '${tutee}' AND subject = 'english' AND session_id = ${session[7]}`);
    await swap(TUTORS[100]!.id, TUTOR.id);
  });

  it('marks a missing report from a past session as late', async () => {
    expect((await save(6)).status).toBe('saved');
    expect((await load(6)).report?.status).toBe('late');
    expect((await load(6)).editing).toBe('closed');
  });

  it('is refused before the session day', async () => {
    await setDay(api.db, 'friday');
    expect((await load(7)).editing).toBe('not_yet');
    expect((await save(7)).status).toBe('refused');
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

    await api.db.exec('DELETE FROM placements WHERE report_id IS NOT NULL; DELETE FROM reports');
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
      expect((await save(7, { optionIds })).status).toBe('refused');
    }
    expect((await save(7, { optionIds: [activity, takeHome] })).status).toBe('saved');
    await api.db.exec('DELETE FROM placements WHERE report_id IS NOT NULL; DELETE FROM reports; UPDATE tutees SET assignments_allowed = false');
    expect((await save(7, { optionIds: [activity, takeHome] })).status).toBe('refused');
    expect((await save(7, { finished: 4 })).status).toBe('refused');
    expect((await save(7, { ready: 'maybe' as 'yes' })).status).toBe('refused');
    expect(await saved()).toBe(0);
  });

  it("doesn't count from another tutor", async () => {
    const other = await signIn(TUTORS[7]!.email);
    expect((await save(7, {}, other)).status).toBe('held');
    expect(await saved()).toBe(0);
  });
});

describe('editing a report', () => {
  it('replaces the answers and keeps the submit time', async () => {
    await save(7);
    const before = await one<{ submitted_at: Date }>('SELECT submitted_at FROM reports');
    const worksheet = await optionId('Worksheet');
    expect(await save(7, { baseVersion: 1, ready: 'no', notes: '', optionIds: [worksheet] })).toEqual({ status: 'saved', version: 2 });
    expect((await load(7)).report).toMatchObject({ version: 2, ready: 'no', notes: '', optionIds: [worksheet] });
    expect(await one('SELECT submitted_at FROM reports')).toEqual(before);
    expect(await saved()).toBe(1);
  });

  it('is refused from an old version, or as a second new report', async () => {
    await save(7);
    await save(7, { baseVersion: 1, ready: 'no' });
    expect((await save(7, { baseVersion: 1, ready: 'review' })).status).toBe('conflict');
    expect((await save(7, { baseVersion: 0, ready: 'review' })).status).toBe('conflict');
    expect((await load(7)).report).toMatchObject({ version: 2, ready: 'no' });
  });

  it('is open through Monday, then closes', async () => {
    await save(7);
    await setDay(api.db, 'monday');
    expect((await save(7, { baseVersion: 1 })).status).toBe('saved');
    await setDay(api.db, 'tuesday');
    expect((await load(7)).editing).toBe('closed');
    expect((await save(7, { baseVersion: 2 })).status).toBe('refused');
    const monday = new Date(Date.now() - 86_400_000).toISOString();
    expect((await save(7, { baseVersion: 2, submittedAt: monday })).status).toBe('saved'); // tapped in time
  });

  it('keeps a retired choice the report already had, but offers it to no one else', async () => {
    const slower = await optionId('Slower pacing');
    await save(7);
    await api.db.exec(`UPDATE form_options SET active = false WHERE id = ${slower}`);
    expect((await load(7)).options.map((o) => o.id)).toContain(slower);
    expect((await load(6)).options.map((o) => o.id)).not.toContain(slower);
    expect((await save(7, { baseVersion: 1 })).status).toBe('saved');
    expect((await save(6)).status).toBe('refused');
  });
});

describe('syncing', () => {
  const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
  const entry = async (number: number, changes: Partial<SaveReport> = {}) => ({
    mutationId: crypto.randomUUID(),
    kind: 'report',
    report: await answers(number, changes),
  });
  const held = () =>
    api.db.query<{ answers: { notes: string }; submitted_at: Date; tutor_id: string }>('SELECT * FROM held_reports').then((r) => r.rows);
  const assign = (tutor: string) =>
    api.db.exec(`UPDATE assignments SET tutor_id = '${tutor}' WHERE tutee_id = '${tutee}' AND subject = 'math' AND session_id = ${session[7]}`);

  it('gives a retry the first answer and saves nothing twice', async () => {
    const first = await entry(7);
    expect(await outcomes(send([first]))).toEqual([{ status: 'saved', version: 1 }]);
    await save(7, { baseVersion: 1, ready: 'no' });
    expect(await outcomes(send([first]))).toEqual([{ status: 'saved', version: 1 }]);
    expect((await load(7)).report).toMatchObject({ version: 2, ready: 'no' });
    expect(await saved()).toBe(1);
  });

  it('saves once when two tries arrive together', async () => {
    const same = await entry(7);
    const both = await Promise.all([outcomes(send([same])), outcomes(send([same]))]);
    expect(both.flat()).toEqual([{ status: 'saved', version: 1 }, { status: 'saved', version: 1 }]);
    expect(await saved()).toBe(1);
  });

  it('marks a report from Saturday on time when it arrives on Tuesday', async () => {
    await setDay(api.db, 'tuesday');
    await save(7, { submittedAt: ago(72) });
    expect((await load(7)).report?.status).toBe('on_time');
  });

  it("doesn't let a bad entry block the others", async () => {
    const good = await entry(7);
    const later = await entry(6);
    const bad = [
      { mutationId: crypto.randomUUID(), kind: 'report', report: { notes: 'half a report' } },
      { mutationId: crypto.randomUUID(), kind: 'something_else' },
      await entry(5, { optionIds: [999999] }),
      { ...(await entry(5)), report: await answers(5, { id: good.report.id }) }, // the database itself refuses this one
    ];
    const results = await outcomes(send([good, ...bad, later]));
    expect(results.map((r) => r.status)).toEqual(['saved', 'refused', 'refused', 'refused', 'failed', 'saved']);
    expect(await saved()).toBe(2);
  });

  it('holds a report whose tutee was reassigned, and lets the new tutor send theirs', async () => {
    await assign(TUTORS[80]!.id);
    const late = await entry(7, { submittedAt: ago(1) });
    expect(await outcomes(send([late]))).toEqual([{ status: 'held' }]);
    expect(await outcomes(send([late]))).toEqual([{ status: 'held' }]);
    expect((await save(7, { notes: 'Changed.' })).status).toBe('held');
    const rows = await held();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ tutor_id: TUTOR.id, answers: { notes: 'Changed.', ready: 'yes' } });
    expect(Object.keys(rows[0]!.answers)).not.toContain('tuteeId');
    expect(rows[0]!.submitted_at.toISOString().slice(0, 16)).toBe(late.report.submittedAt.slice(0, 16));
    expect(await saved()).toBe(0);

    expect((await save(7, {}, await signIn(TUTORS[80]!.email))).status).toBe('saved');
    await api.db.exec('DELETE FROM placements WHERE report_id IS NOT NULL; DELETE FROM reports');
    await assign(TUTOR.id);
  });

  it("won't change a held report after ERDA decides, or hold one for a tutee outside the version", async () => {
    await assign(TUTORS[80]!.id);
    await save(7);
    await api.db.exec(`UPDATE held_reports SET decided_at = now(), accepted = false, decided_by = '${STAFF[0]!.id}'`);
    expect((await save(7, { notes: 'Changed.' })).status).toBe('refused');
    expect((await save(7, { tuteeId: crypto.randomUUID() })).status).toBe('refused');
    expect((await held()).map((r) => r.answers.notes)).toEqual(['  Sample note.  ']);
    await assign(TUTOR.id);
  });

  it.each([
    ['the version closed', `UPDATE versions SET status = 'closed', code_active = false, closed_at = now() - interval '1 hour'`, `UPDATE versions SET status = 'open', closed_at = NULL`, 'id'],
    ['they were removed', `UPDATE version_members SET removed_at = now() - interval '1 hour'`, 'UPDATE version_members SET removed_at = NULL', 'version_id'],
  ])('accepts work submitted before %s, but not after', async (_name, end, undo, column) => {
    await api.db.exec(`${end} WHERE ${column} = ${version}`);
    expect((await save(7)).status).toBe('refused');
    expect((await save(7, { submittedAt: ago(2) })).status).toBe('saved');
    await api.db.exec(`${undo} WHERE ${column} = ${version}`);
  });

  it('is only for people who have entered the version', async () => {
    const entries = [await entry(7)];
    expect((await send(entries, '')).status).toBe(401);
    expect((await send(entries, await signIn('sample.unlisted@student.ateneo.edu'))).status).toBe(404);
    const closed = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'closed'`)).id;
    // They were in last term's version too, but this session wasn't.
    expect((await outcomes(send(entries, cookie, { v: closed })))[0]!.status).toBe('refused');
    expect((await send([])).status).toBe(400);
    expect((await send(Array(11).fill(entries[0]))).status).toBe(400);
    expect(await saved()).toBe(0);
  });

  it("refuses work that belongs to another account on the same device", async () => {
    expect((await send([await entry(7)], cookie, { account: TUTORS[2]!.email })).status).toBe(401);
    expect(await saved()).toBe(0);
  });

  it("doesn't show one person's result to another, or keep report text in it", async () => {
    const mine = await entry(7);
    await send([mine]);
    expect((await outcomes(send([mine], await signIn(TUTORS[80]!.email))))[0]!.status).toBe('failed');
    const { rows } = await api.db.query('SELECT DISTINCT result FROM mutations ORDER BY 1');
    expect(JSON.stringify(rows)).not.toContain('note');
  });
});
