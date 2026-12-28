import { seed, setDay, STAFF, TUTEES, TUTORS } from '@tpr/db/testing';
import { addedTuteeSchema, sessionListSchema, tuteeListSchema, tuteeProfileSchema } from '@tpr/shared';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { bucket, createTestApi, env } from './helpers';

let api: Awaited<ReturnType<typeof createTestApi>>;
let open: number;
let closed: number;
const who: Record<string, string> = {};
const SAMPLE = TUTEES[0]!;
const PRIVATE = { parentName: 'Sample Parent', parentContact: '0900 555 0100', address: '1 Sample Street', preferredHospital: '' };
const NEW = { firstName: 'Zed', lastName: 'Sampler', grade: 5, birthDate: '2016-05-04', assignmentsAllowed: false, healthNote: 'Sample allergy', private: PRIVATE };

const rows = async <Row>(sql: string) => (await api.db.query<Row>(sql)).rows;
const one = async <Row>(sql: string) => (await rows<Row>(sql))[0]!;
const call = (method: string, path: string, body: unknown = {}, as = 'erda', v = open) =>
  api.app.request(`/api/v/${v}${path}`, { method, headers: { 'Content-Type': 'application/json', cookie: who[as]! }, body: JSON.stringify(body) }, env);
const add = async (changes: object = {}) => addedTuteeSchema.parse(await (await call('POST', '/tutees', { ...NEW, ...changes })).json());
const profile = async (id: string, as = 'erda') => tuteeProfileSchema.parse(await (await api.get(`/v/${open}/tutees/${id}`, who[as])).json());
const list = async (as = 'erda') => tuteeListSchema.parse(await (await api.get(`/v/${open}/tutees`, who[as])).json()).tutees;
const notReady = async () => sessionListSchema.parse(await (await api.get(`/v/${open}/sessions`, who.erda)).json()).notReady;

beforeAll(async () => {
  api = await createTestApi();
  await seed(api.db);
  await setDay(api.db, 'saturday');
  open = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'open'`)).id;
  closed = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'closed'`)).id;
  for (const s of STAFF) who[s.staff_kind === 'pool' ? `${s.division} pool` : s.division] = await api.signInAs(s.email);
  who.erda = who['ERDA pool']!; // a pool can do all of this
  who.tutor = await api.signInAs(TUTORS[1]!.email);
});
beforeEach(async () => {
  bucket.clear();
  const added = `(SELECT id FROM tutees WHERE last_name = 'Sampler')`;
  for (const table of ['group_members', 'placements', 'tutee_private', 'enrollments']) await api.db.exec(`DELETE FROM ${table} WHERE tutee_id IN ${added}`);
  await api.db.exec(`DELETE FROM tutees WHERE last_name = 'Sampler'; DELETE FROM audit_log`);
});
afterAll(() => api.db.close());

it('adds a tutee, who needs both tiers and groups before the next session', async () => {
  expect(await notReady()).toBe(0);
  const { id, returning } = await add();
  expect(returning).toBe(false);
  expect(await profile(id)).toMatchObject({ firstName: 'Zed', grade: 5, birthDate: '2016-05-04', assignmentsAllowed: false, healthNote: 'Sample allergy' });
  expect((await list()).filter((t) => t.needsSetup).map((t) => t.id)).toEqual([id]);
  expect(await notReady()).toBe(1);

  expect((await call('PUT', `/tutees/${id}/tier`, { subject: 'math', tier: 'basic', lesson: 1 })).status).toBe(204);
  expect((await call('PUT', `/tutees/${id}/tier`, { subject: 'english', tier: 'advanced', lesson: 3 })).status).toBe(204);
  expect((await call('PUT', `/tutees/${id}/tier`, { subject: 'math', tier: 'foundational', lesson: 1 })).status).toBe(409);
  for (const subject of ['math', 'english']) expect((await call('PUT', `/tutees/${id}/groups`, { subject, group: 2, was: null })).status).toBe(204);
  expect(await notReady()).toBe(0);
  const { subjects } = await profile(id);
  expect(subjects).toMatchObject([
    { subject: 'math', tier: 'basic', lesson: 1, group: 2 },
    { subject: 'english', tier: 'advanced', lesson: 3, group: 2 },
  ]);
});

it('shows the birthday only to people who can edit it, and the setup note only to ERDA', async () => {
  expect(await profile(SAMPLE.id)).toHaveProperty('birthDate');
  expect(await profile(SAMPLE.id, 'DEE')).not.toHaveProperty('birthDate');
  expect((await list('DEE')).every((t) => t.needsSetup === undefined)).toBe(true);
  const mine = (await list('tutor'))[0]!;
  expect(mine.needsSetup).toBeUndefined();
  expect(await profile(mine.id, 'tutor')).not.toHaveProperty('birthDate');
});

it('refuses a second tutee with the same name, unless their birthdays differ', async () => {
  const { id } = await add();
  expect((await call('POST', '/tutees', { ...NEW, firstName: 'zed' })).status).toBe(409);
  expect((await call('POST', '/tutees', { ...NEW, birthDate: null })).status).toBe(409);
  expect((await add({ birthDate: '2016-05-05' })).id).not.toBe(id);
});

it('brings back a tutee who left with their profile, and keeps what was left empty', async () => {
  const { id } = await add();
  await call('PUT', `/tutees/${id}/groups`, { subject: 'math', group: 2, was: null });
  expect((await call('DELETE', `/tutees/${id}`)).status).toBe(204);
  expect((await api.get(`/v/${open}/tutees/${id}`, who.erda)).status).toBe(404);
  const back = await add({ healthNote: '', private: { ...PRIVATE, address: '', preferredHospital: 'Sample Hospital' } });
  expect(back).toEqual({ id, returning: true });
  expect(await profile(id)).toMatchObject({ healthNote: 'Sample allergy', subjects: [{ group: null }, { group: null }] });
  expect(await one(`SELECT address, preferred_hospital FROM tutee_private WHERE tutee_id = '${id}'`)).toEqual({
    address: '1 Sample Street',
    preferred_hospital: 'Sample Hospital',
  });
});

it('edits details, but not the grade once they have a tier or group', async () => {
  const { id } = await add();
  const { private: _, ...details } = NEW;
  const edit = async (changes: object) => (await call('PATCH', `/tutees/${id}`, { ...details, ...changes })).status;
  expect(await edit({ firstName: 'Zoe', grade: 6, healthNote: '' })).toBe(204);
  expect(await profile(id)).toMatchObject({ firstName: 'Zoe', grade: 6, healthNote: null });
  await call('PUT', `/tutees/${id}/tier`, { subject: 'math', tier: 'basic', lesson: 1 });
  expect(await edit({ grade: 5 })).toBe(409);
  expect(await edit({ firstName: 'Zia', grade: 6 })).toBe(204);
  expect(await edit({ birthDate: '2999-01-01' })).toBe(400);
});

it('edits private details without putting them in the log', async () => {
  const { id } = await add();
  expect((await call('PUT', `/tutees/${id}/private`, { ...PRIVATE, address: '2 Other Street' })).status).toBe(204);
  expect(await (await api.get(`/v/${open}/tutees/${id}/private`, who.erda)).json()).toMatchObject({ address: '2 Other Street', preferredHospital: null });
  expect(await (await api.get(`/v/${open}/tutees/${id}/private`, who.DEE)).json()).not.toHaveProperty('address');
  const log = await rows<{ action: string }>('SELECT * FROM audit_log ORDER BY id');
  expect(log.map((l) => l.action)).toEqual(['add_tutee', 'edit_private_details', 'open_private_details', 'open_private_details']);
  expect(JSON.stringify(log)).not.toMatch(/Street|Parent|0900|allergy|Zed/);
});

it('ends groups and assignments from today on when a tutee leaves, and deletes their photo', async () => {
  const mine = `FROM assignments a JOIN sessions s ON s.id = a.session_id JOIN rounds r ON r.id = s.round_id WHERE r.version_id = ${open} AND a.tutee_id = '${SAMPLE.id}'`;
  const today = `s.held_on >= (now() AT TIME ZONE 'Asia/Manila')::date`;
  const count = async (rest: string) => (await one<{ n: number }>(`SELECT count(*)::int AS n ${mine} AND ${rest}`)).n;
  const past = await count(`NOT ${today}`);
  expect(past).toBeGreaterThan(0);
  expect(await count(today)).toBeGreaterThan(0);
  const reports = async () => (await one<{ n: number }>(`SELECT count(*)::int AS n FROM reports WHERE tutee_id = '${SAMPLE.id}'`)).n;
  const before = await reports();
  const photo = async () => {
    bucket.set(`photos/${SAMPLE.id}.jpg`, new ArrayBuffer(1));
    await api.db.exec(`UPDATE tutees SET photo_consent = true, photo_key = 'photos/${SAMPLE.id}.jpg' WHERE id = '${SAMPLE.id}'`);
  };
  await photo();

  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(env.FILES, 'delete').mockRejectedValueOnce(new Error('R2 is down'));
  expect((await call('DELETE', `/tutees/${SAMPLE.id}`)).status).toBe(500);
  expect((await list()).some((t) => t.id === SAMPLE.id)).toBe(true); // still listed, so they can try again

  expect((await call('DELETE', `/tutees/${SAMPLE.id}`)).status).toBe(204);
  expect(bucket.size).toBe(0);
  expect(await one(`SELECT photo_key, photo_consent FROM tutees WHERE id = '${SAMPLE.id}'`)).toEqual({ photo_key: null, photo_consent: false });
  expect(await count(`NOT ${today}`)).toBe(past);
  expect(await count(today)).toBe(0);
  expect(await reports()).toBe(before);
  expect((await list()).some((t) => t.id === SAMPLE.id)).toBe(false);
  expect(await notReady()).toBe(0);
  expect((await call('DELETE', `/tutees/${SAMPLE.id}`)).status).toBe(404);
});

it('keeps the photo of someone still in another version that is not closed', async () => {
  const { id } = await add();
  const draft = (
    await one<{ id: number }>(
      `INSERT INTO versions (name, starts_on, ends_on, created_by) VALUES ('Sample Draft', '2027-02-01', '2027-05-01', '${STAFF[0]!.id}') RETURNING id`,
    )
  ).id;
  await api.db.exec(`INSERT INTO enrollments (version_id, tutee_id, grade) VALUES (${draft}, '${id}', 5);
    UPDATE tutees SET photo_consent = true, photo_key = 'photos/${id}.jpg' WHERE id = '${id}'`);
  bucket.set(`photos/${id}.jpg`, new ArrayBuffer(1));
  expect((await call('DELETE', `/tutees/${id}`)).status).toBe(204);
  expect(bucket.size).toBe(1);
  await api.db.exec(`DELETE FROM enrollments WHERE version_id = ${draft}; DELETE FROM versions WHERE id = ${draft}`);
});

it('is only for ERDA, in an open version', async () => {
  const { private: _, ...details } = NEW;
  const id = TUTEES[1]!.id;
  const tries = [
    ['POST', '/tutees', NEW],
    ['PATCH', `/tutees/${id}`, details],
    ['DELETE', `/tutees/${id}`, {}],
    ['PUT', `/tutees/${id}/private`, PRIVATE],
    ['PUT', `/tutees/${id}/tier`, { subject: 'math', tier: 'basic', lesson: 1 }],
  ] as const;
  for (const [method, path, body] of tries) {
    for (const as of ['tutor', 'DEE', 'DLR']) expect((await call(method, path, body, as)).status).toBe(404);
    expect((await call(method, path, body, 'ERDA', closed)).status).toBe(404);
  }
  expect(await rows(`SELECT FROM tutees WHERE last_name = 'Sampler'`)).toEqual([]);
  expect(await rows('SELECT FROM audit_log')).toEqual([]);
});
