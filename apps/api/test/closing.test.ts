import { seed, setDay, STAFF, TUTORS } from '@tpr/db/testing';
import { closingSchema, createdVersionSchema, meSchema, syncResponseSchema } from '@tpr/shared';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { createTestApi } from './helpers';

const DEPUTY = STAFF.find((s) => s.division === 'ERDA' && s.staff_kind === 'deputy')!;
const NEXT = 'sample.next@student.ateneo.edu';
let api: Awaited<ReturnType<typeof createTestApi>>;
let version: number;
let next: number;
const who: Record<string, string> = {};

const one = async <Row>(sql: string) => (await api.db.query<Row>(sql)).rows[0]!;
const count = async (from: string) => (await one<{ n: number }>(`SELECT count(*)::int AS n FROM ${from}`)).n;
const load = async (as = 'deputy') => closingSchema.parse(await (await api.get(`/v/${version}/closing`, who[as])).json());
const close = (as = 'deputy', v = version) => api.post(`/v/${v}/close`, {}, who[as]);
const status = async (v = version) => (await one<{ status: string }>(`SELECT status FROM versions WHERE id = ${v}`)).status;

beforeAll(async () => {
  api = await createTestApi();
  await seed(api.db);
  version = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'open'`)).id;
  for (const s of STAFF) who[s.division === 'ERDA' ? s.staff_kind : s.division] = await api.signInAs(s.email);
  who.tutor = await api.signInAs(TUTORS[1]!.email);
  who.next = await api.signInAs(NEXT);
  next = createdVersionSchema.parse(await (await api.post('/versions', {
    copyFrom: version, empty: false, name: 'Sample Next', startsOn: '2027-06-05', endsOn: '2027-10-30', deputies: { ERDA: NEXT, DEE: '', DLR: '' },
    replaceModules: [], people: [], leaveOutTutors: [], tutees: [], leaveOutTutees: [], newSchoolYear: false, keepTiers: true,
  }, who.deputy)).json()).id;
});
beforeEach(async () => {
  await api.db.exec(`UPDATE versions SET status = 'open', closed_at = NULL, join_code = '7K4M92QX', code_active = true WHERE id = ${version};
    UPDATE versions SET status = 'draft', join_code = NULL, code_active = false WHERE id = ${next}; UPDATE version_members SET removed_at = NULL`);
  await setDay(api.db, 'saturday');
});
afterAll(() => api.db.close());

it('refuses to close the only open version, so nobody is locked out', async () => {
  expect(await load()).toMatchObject({ hasOther: false, canRead: false });
  expect((await close()).status).toBe(409);
  await api.db.exec(`UPDATE versions SET status = 'open' WHERE id = ${next}; UPDATE version_members SET joined_at = NULL WHERE version_id = ${next}`);
  expect((await close()).status).toBe(409); // open, but its ERDA deputy hasn't joined
  expect(await status()).toBe('open');
});

it('closes for everyone except the ERDA deputy of the next version, who can only read it', async () => {
  expect((await api.post(`/v/${next}/open`, {}, who.deputy)).status).toBe(204);
  expect(await load()).toMatchObject({ hasOther: true, canRead: false });
  const otherBefore = JSON.stringify((await api.db.query(`SELECT * FROM versions WHERE id = ${next}`)).rows);
  expect((await close()).status).toBe(204);
  expect(await one(`SELECT status, join_code, code_active, closed_at IS NOT NULL AS dated FROM versions WHERE id = ${version}`)).toEqual({
    status: 'closed', join_code: null, code_active: false, dated: true,
  });
  expect(JSON.stringify((await api.db.query(`SELECT * FROM versions WHERE id = ${next}`)).rows)).toBe(otherBefore);
  for (const as of ['deputy', 'pool', 'DEE', 'DLR', 'tutor']) expect((await api.get(`/v/${version}/version`, who[as])).status).toBe(404);
  const { versions } = meSchema.parse(await (await api.get('/me', who.next)).json());
  expect(versions.find((v) => v.id === version)).toMatchObject({ status: 'closed', readOnly: true });
  expect((await api.get(`/v/${version}/tutees`, who.next)).status).toBe(200);
  expect((await api.post(`/v/${version}/sessions`, { heldOn: '2027-03-06' }, who.next)).status).toBe(404);
  expect((await api.post('/join', { code: '7K4M92QX' }, who.next)).status).toBe(404);
  expect((await close('next')).status).toBe(404); // already closed
  expect((await close('next', next)).status).toBe(409); // now the last one open
  expect(await count(`audit_log WHERE action = 'close_version' AND entity_id = '${version}'`)).toBe(1);
});

it('lists the reports that are due and missing, and only warns', async () => {
  await api.post(`/v/${next}/open`, {}, who.deputy);
  const before = await load();
  const inOne = `session_id IN (SELECT s.id FROM sessions s JOIN rounds r ON r.id = s.round_id WHERE r.version_id = ${version} AND s.number = 7)`;
  expect(before.upcoming).toBe(1);
  expect(before.missing.filter((m) => m.session === 7)).toHaveLength(await count(`assignments WHERE ${inOne}`));
  expect(before.missing.some((m) => m.session === 8)).toBe(false);
  expect(Object.keys(before.missing[0]!).sort()).toEqual(['firstName', 'lastName', 'session', 'subject', 'tutorName']);
  // An absent tutee's reports aren't due.
  const { tutee_id } = await one<{ tutee_id: string }>(`SELECT tutee_id FROM assignments WHERE ${inOne} AND subject = 'math' LIMIT 1`);
  await api.db.exec(`INSERT INTO tutee_attendance (session_id, tutee_id, status, marked_by)
    SELECT session_id, tutee_id, 'absent', '${DEPUTY.id}' FROM assignments WHERE ${inOne} AND tutee_id = '${tutee_id}' LIMIT 1`);
  const theirs = await count(`assignments WHERE ${inOne} AND tutee_id = '${tutee_id}'`);
  expect((await load()).missing).toHaveLength(before.missing.length - theirs);
  expect((await close()).status).toBe(204);
});

it('still accepts a report submitted before closing, but not one from after', async () => {
  const mine = await one<{ session_id: number; tutee_id: string }>(`SELECT a.session_id, a.tutee_id FROM assignments a JOIN sessions s ON s.id = a.session_id
    WHERE a.tutor_id = '${TUTORS[1]!.id}' AND a.subject = 'math' AND s.number = 7 LIMIT 1`);
  const option = async (label: string) => (await one<{ id: number }>(`SELECT id FROM form_options WHERE version_id = ${version} AND label = '${label}' LIMIT 1`)).id;
  const optionIds = [await option('Lesson proper'), await option('Slower pacing')];
  await api.post(`/v/${next}/open`, {}, who.deputy);
  expect((await close()).status).toBe(204);
  await api.db.exec(`UPDATE versions SET closed_at = now() - interval '1 minute' WHERE id = ${version}`);
  const send = async (minutesAgo: number) => {
    const at = new Date(Date.now() - minutesAgo * 60_000).toISOString();
    const report = {
      id: crypto.randomUUID(), sessionId: mine.session_id, tuteeId: mine.tutee_id, subject: 'math', baseVersion: 0, finished: 1, worksheet: null,
      understanding: 0, participation: 2, lastPlanHelped: null, ready: 'yes', notes: 'Sample note.', optionIds, openedAt: null, submittedAt: at,
    };
    const res = await api.post(`/v/${version}/sync`, { account: TUTORS[1]!.email, sentAt: new Date().toISOString(), entries: [{ mutationId: crypto.randomUUID(), kind: 'report', report }] }, who.tutor);
    return syncResponseSchema.parse(await res.json()).results[0]!.outcome;
  };
  expect(await send(0)).toEqual({ status: 'refused', error: 'You no longer have access to this version.' });
  expect(await send(5)).toMatchObject({ status: 'saved' });
  expect(await count(`reports WHERE session_id = ${mine.session_id}`)).toBe(1);
});

it('is only for ERDA deputies', async () => {
  for (const as of ['pool', 'DEE', 'DLR', 'tutor', 'next']) {
    expect((await api.get(`/v/${version}/closing`, who[as])).status).toBe(404);
    expect((await close(as)).status).toBe(404);
  }
  expect((await close('deputy', next)).status).toBe(409); // a draft
  expect(await status()).toBe('open');
});
