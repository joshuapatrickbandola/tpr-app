import { OPEN_VERSION, seed, setDay, STAFF, TUTORS } from '@tpr/db/testing';
import { memberListSchema, memberProfileSchema, meSchema, overviewSchema, type MemberRole } from '@tpr/shared';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { createTestApi, env } from './helpers';

const CODE = '7K4M-92QX';
const NEW = 'sample.new@student.ateneo.edu';
const TUTOR: MemberRole = { division: null, staffKind: null };
const ERDA_POOL: MemberRole = { division: 'ERDA', staffKind: 'pool' };
const ERDA_DEPUTY: MemberRole = { division: 'ERDA', staffKind: 'deputy' };
const staff = (division: string, kind = 'deputy') => STAFF.find((s) => s.division === division && s.staff_kind === kind)!;
const DEPUTY = staff('ERDA');
const POOL = staff('ERDA', 'pool');

let api: Awaited<ReturnType<typeof createTestApi>>;
let open: number;
let closed: number;
let newcomer: string;
const who: Record<string, string> = {};

const rows = async <Row>(sql: string) => (await api.db.query<Row>(sql)).rows;
const one = async <Row>(sql: string) => (await rows<Row>(sql))[0]!;
const call = (method: string, path: string, body: unknown, as = 'deputy', v = open) =>
  api.app.request(`/api/v/${v}${path}`, { method, headers: { 'Content-Type': 'application/json', cookie: who[as]! }, body: JSON.stringify(body) }, env);
const list = async () => memberListSchema.parse(await (await api.get(`/v/${open}/members`, who.deputy)).json());
const versionsOf = async (cookie: string) => meSchema.parse(await (await api.get('/me', cookie)).json()).versions;
const ask = async (role = 'tutor') => {
  await api.post('/join/requests', { code: CODE, role }, newcomer);
  return (await list()).requests[0]!;
};
const setTo = (id: string, role: MemberRole, as?: string) => call('PUT', `/members/${id}`, { role }, as);
const remove = (id: string, as?: string) => call('DELETE', `/members/${id}`, {}, as);

beforeAll(async () => {
  api = await createTestApi();
  await seed(api.db);
  open = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'open'`)).id;
  closed = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'closed'`)).id;
  who.deputy = await api.signInAs(DEPUTY.email);
  who.pool = await api.signInAs(POOL.email);
  who.dee = await api.signInAs(staff('DEE').email);
  who.dlr = await api.signInAs(staff('DLR').email);
  who.tutor = await api.signInAs(TUTORS[1]!.email);
});
beforeEach(async () => {
  newcomer = await api.signInAs(NEW);
  await api.db.exec(`
    DELETE FROM join_requests; DELETE FROM audit_log;
    DELETE FROM version_members WHERE user_id IN (SELECT id FROM users WHERE email LIKE 'sample.new%');
    UPDATE version_members SET removed_at = NULL WHERE version_id = ${open};
    UPDATE version_members SET division = 'ERDA', staff_kind = 'deputy' WHERE version_id = ${open} AND user_id = '${DEPUTY.id}';
    UPDATE version_members SET division = 'ERDA', staff_kind = 'pool' WHERE version_id = ${open} AND user_id = '${POOL.id}';`);
});
afterAll(() => api.db.close());

it('lists everyone on the open version, and nobody waiting', async () => {
  const { requests, members } = await list();
  expect(requests).toEqual([]);
  expect(members).toHaveLength(TUTORS.length + STAFF.length);
  expect(members.find((m) => m.id === POOL.id)).toMatchObject({ email: POOL.email, ...ERDA_POOL, joined: true });
});

it('lets someone in with the role ERDA chose, not the one they asked for', async () => {
  const request = await ask('deputy');
  expect(request).toMatchObject({ email: NEW, askedRole: 'deputy' });
  const overview = overviewSchema.parse(await (await api.get(`/v/${open}/overview`, who.deputy)).json());
  expect(overview.requests).toBe(1);
  expect(await versionsOf(newcomer)).toEqual([]);

  expect((await call('PATCH', `/requests/${request.id}`, { role: { division: 'DEE', staffKind: 'pool' } }, 'pool')).status).toBe(204);
  expect(await versionsOf(newcomer)).toEqual([expect.objectContaining({ name: OPEN_VERSION, division: 'DEE', staffKind: 'pool' })]);
  expect((await list()).requests).toEqual([]);
  expect((await call('PATCH', `/requests/${request.id}`, { role: null })).status).toBe(404); // already decided
  expect(await versionsOf(newcomer)).toHaveLength(1);
});

it('declines without letting them in, and lets them ask again', async () => {
  const request = await ask();
  expect((await call('PATCH', `/requests/${request.id}`, { role: null })).status).toBe(204);
  expect(await versionsOf(newcomer)).toEqual([]);
  expect((await ask()).id).not.toBe(request.id);
});

it('does not change the role of someone already on the list', async () => {
  await api.db.exec(`INSERT INTO join_requests (version_id, user_id, asked_role) VALUES (${open}, '${DEPUTY.id}', 'tutor')`);
  const [request] = (await list()).requests;
  expect((await call('PATCH', `/requests/${request!.id}`, { role: TUTOR }, 'pool')).status).toBe(204);
  expect((await list()).members.find((m) => m.id === DEPUTY.id)).toMatchObject(ERDA_DEPUTY);
});

it('adds someone who has never signed in, who can then enter with the code', async () => {
  const email = 'Sample.New.Two@student.ateneo.edu';
  expect((await call('PUT', '/members', { name: ' Sample Two ', email, role: TUTOR })).status).toBe(204);
  const added = (await list()).members.find((m) => m.email === email.toLowerCase());
  expect(added).toMatchObject({ name: 'Sample Two', joined: false });
  const cookie = await api.signInAs(email.toLowerCase());
  expect(await versionsOf(cookie)).toEqual([]);
  expect(await (await api.post('/join', { code: CODE }, cookie)).json()).toMatchObject({ result: 'in' });
  expect((await call('PUT', '/members', { name: 'Again', email, role: ERDA_POOL })).status).toBe(409);
  expect((await list()).members.find((m) => m.id === added!.id)).toMatchObject({ name: 'Sample Two', ...TUTOR });
});

it('approves a waiting person who is added by email', async () => {
  await ask();
  expect((await call('PUT', '/members', { name: 'Ignored', email: NEW, role: TUTOR })).status).toBe(204);
  expect((await list()).requests).toEqual([]);
  expect(await versionsOf(newcomer)).toHaveLength(1);
});

it('refuses other email addresses and half a role', async () => {
  for (const email of ['sample.new@gmail.com', 'sample.new@student.ateneo.edu.ph', 'nobody']) {
    expect((await call('PUT', '/members', { name: 'Sample', email, role: TUTOR })).status).toBe(400);
  }
  expect((await call('PUT', '/members', { name: 'Sample', email: NEW, role: { division: 'DEE', staffKind: null } })).status).toBe(400);
  expect((await setTo(TUTORS[5]!.id, { division: 'DEE', staffKind: null })).status).toBe(400);
});

it('lets only an ERDA deputy make, change or remove an ERDA deputy', async () => {
  const request = await ask('deputy');
  expect((await call('PATCH', `/requests/${request.id}`, { role: ERDA_DEPUTY }, 'pool')).status).toBe(409);
  expect((await list()).requests).toHaveLength(1);
  expect((await call('PUT', '/members', { name: 'Sample', email: NEW, role: ERDA_DEPUTY }, 'pool')).status).toBe(409);
  expect((await setTo(POOL.id, ERDA_DEPUTY, 'pool')).status).toBe(409);
  expect((await setTo(DEPUTY.id, TUTOR, 'pool')).status).toBe(409);
  expect((await remove(DEPUTY.id, 'pool')).status).toBe(409);
  expect((await setTo(TUTORS[5]!.id, { division: 'DLR', staffKind: 'deputy' }, 'pool')).status).toBe(204);
  await setTo(TUTORS[5]!.id, TUTOR);
});

it('keeps an ERDA deputy who has joined in an open version', async () => {
  expect((await remove(DEPUTY.id)).status).toBe(409);
  expect((await setTo(DEPUTY.id, ERDA_POOL)).status).toBe(409);
  expect((await setTo(DEPUTY.id, ERDA_DEPUTY)).status).toBe(204);
  // A deputy who hasn't entered yet can't run the version.
  await call('PUT', '/members', { name: 'Sample', email: NEW, role: ERDA_DEPUTY });
  expect((await remove(DEPUTY.id)).status).toBe(409);
  await api.post('/join', { code: CODE }, newcomer);
  expect((await setTo(DEPUTY.id, ERDA_POOL)).status).toBe(204);
  expect((await versionsOf(who.deputy!))[0]).toMatchObject(ERDA_POOL);
});

it('ends access at once and frees their tutees from today on, except where a report is in', async () => {
  const tutor = TUTORS[1]!;
  const mine = `FROM assignments a JOIN sessions s ON s.id = a.session_id WHERE a.tutor_id = '${tutor.id}'`;
  await setDay(api.db, 'saturday');
  const today = `(now() AT TIME ZONE 'Asia/Manila')::date`;
  const count = async (rest: string) => (await one<{ n: number }>(`SELECT count(*)::int AS n ${mine} ${rest}`)).n;
  const hasReport = 'EXISTS (SELECT FROM reports r WHERE (r.session_id, r.tutee_id, r.subject) = (a.session_id, a.tutee_id, a.subject))';
  const past = await count(`AND s.held_on < ${today}`);
  expect(past).toBeGreaterThan(0);
  const reported = await count(`AND ${hasReport}`);
  expect(await count(`AND s.held_on >= ${today} AND NOT ${hasReport}`)).toBeGreaterThan(0);

  const profile = memberProfileSchema.parse(await (await api.get(`/v/${open}/members/${tutor.id}`, who.deputy)).json());
  expect(profile).toMatchObject({ email: tutor.email, ...TUTOR, joined: true });
  expect((await remove(tutor.id)).status).toBe(204);
  expect(await versionsOf(who.tutor!)).toEqual([]);
  expect((await api.get(`/v/${open}/tutees`, who.tutor)).status).toBe(404);
  expect(await count(`AND s.held_on >= ${today} AND NOT ${hasReport}`)).toBe(0);
  expect(await count(`AND s.held_on < ${today}`)).toBe(past);
  expect(await count(`AND ${hasReport}`)).toBe(reported);
  expect((await remove(tutor.id)).status).toBe(404);
  // Adding them back works, and they don't need the code again.
  expect((await call('PUT', '/members', { name: 'Sample', email: tutor.email, role: TUTOR })).status).toBe(204);
  expect(await versionsOf(who.tutor!)).toHaveLength(1);
});

it('lets only an ERDA deputy fill in contact details, which all of ERDA can read', async () => {
  const { id } = TUTORS[5]!;
  const typed = { contactNumber: '0900 555 0100', facebookUrl: 'facebook.com/sample', emergencyName: 'Sample Contact', emergencyContact: '' };
  const saveAs = async (as: string, v = open, body: object = typed, to = id) => (await call('PUT', `/members/${to}/contact`, body, as, v)).status;
  for (const as of ['pool', 'dee', 'dlr', 'tutor']) expect(await saveAs(as)).toBe(404);
  expect(await saveAs('deputy', closed)).toBe(404);
  expect(await saveAs('deputy', open, { ...typed, facebookUrl: 'javascript:alert(1)' })).toBe(400);
  expect(await saveAs('deputy', open, typed, '00000000-0000-4000-8009-000000000000')).toBe(404);
  expect(await rows('SELECT FROM audit_log')).toEqual([]);
  expect(await saveAs('deputy')).toBe(204);
  const profile = memberProfileSchema.parse(await (await api.get(`/v/${open}/members/${id}`, who.pool)).json());
  expect(profile.contact).toEqual({ ...typed, facebookUrl: 'https://facebook.com/sample', emergencyContact: null });
  expect(await (await api.get(`/v/${open}/members`, who.pool)).text()).not.toContain('0900');
  expect(await rows('SELECT action, entity_id FROM audit_log')).toEqual([{ action: 'edit_contact', entity_id: id }]);
});

it('is only for ERDA, in an open version', async () => {
  const request = await ask();
  for (const as of ['tutor', 'dee', 'dlr']) {
    expect((await api.get(`/v/${open}/members`, who[as])).status).toBe(404);
    expect((await api.get(`/v/${open}/members/${POOL.id}`, who[as])).status).toBe(404);
    expect((await call('PUT', '/members', { name: 'Sample', email: NEW, role: TUTOR }, as)).status).toBe(404);
    expect((await setTo(POOL.id, TUTOR, as)).status).toBe(404);
    expect((await remove(POOL.id, as)).status).toBe(404);
    expect((await call('PATCH', `/requests/${request.id}`, { role: TUTOR }, as)).status).toBe(404);
  }
  expect((await api.get(`/v/${open}/members`, who.deputy, { 'X-View': 'tutor' })).status).toBe(404);
  expect((await call('PUT', '/members', { name: 'Sample', email: NEW, role: TUTOR }, 'deputy', closed)).status).toBe(404);
  expect((await list()).requests).toHaveLength(1);
});

it('logs each change without names or emails', async () => {
  const request = await ask();
  await call('PATCH', `/requests/${request.id}`, { role: TUTOR });
  const { id } = (await list()).members.find((m) => m.email === NEW)!;
  await setTo(id, ERDA_POOL);
  await remove(id);
  expect(await rows('SELECT action, entity, entity_id, user_id FROM audit_log ORDER BY id')).toEqual(
    ['approve_request', 'change_role', 'remove_member'].map((action) => ({ action, entity: 'user', entity_id: id, user_id: DEPUTY.id })),
  );
});
