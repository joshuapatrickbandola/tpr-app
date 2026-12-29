import { seed, STAFF, TUTEES, TUTORS } from '@tpr/db/testing';
import { copyPreviewSchema, createdVersionSchema, meSchema, versionPageSchema } from '@tpr/shared';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { bucket, createTestApi, env } from './helpers';

const NEXT = 'sample.next@student.ateneo.edu';
let api: Awaited<ReturnType<typeof createTestApi>>;
let open: number;
let closed: number;
let number = 0;
const who: Record<string, string> = {};

const rows = async <Row>(sql: string) => (await api.db.query<Row>(sql)).rows;
const one = async <Row>(sql: string) => (await rows<Row>(sql))[0]!;
const count = async (from: string) => (await one<{ n: number }>(`SELECT count(*)::int AS n FROM ${from}`)).n;
const openIt = (v: number, as = 'deputy') => api.post(`/v/${v}/open`, {}, who[as]);
const remove = (v: number, as = 'deputy') => api.app.request(`/api/v/${v}/draft`, { method: 'DELETE', headers: { cookie: who[as]! } }, env);
const versions = async (as: string) => meSchema.parse(await (await api.get('/me', who[as])).json()).versions;
async function draft(ERDA = NEXT, changes: object = {}) {
  const res = await api.post('/versions', {
    copyFrom: open, empty: false, name: `Draft ${number++}`, startsOn: '2027-06-05', endsOn: '2027-10-30', deputies: { ERDA, DEE: '', DLR: '' },
    replaceModules: [], people: [], leaveOutTutors: [], tutees: [], leaveOutTutees: [], newSchoolYear: false, keepTiers: true, ...changes,
  }, who.deputy);
  return createdVersionSchema.parse(await res.json()).id;
}
/** Every row of every table, except the log. */
async function everything() {
  const tables = await rows<{ t: string }>(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    AND table_name NOT IN ('audit_log', 'logins') ORDER BY 1`);
  const all: Record<string, unknown> = {};
  for (const { t } of tables) all[t] = await rows(`SELECT * FROM ${t} ORDER BY ${t}::text`);
  return all;
}

beforeAll(async () => {
  api = await createTestApi();
  await seed(api.db);
  open = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'open'`)).id;
  closed = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'closed'`)).id;
  for (const s of STAFF) who[s.division === 'ERDA' ? s.staff_kind : s.division] = await api.signInAs(s.email);
  who.tutor = await api.signInAs(TUTORS[1]!.email);
  who.next = await api.signInAs(NEXT);
  const module = await one<{ id: number }>(`SELECT id FROM modules WHERE version_id = ${open} LIMIT 1`);
  await api.db.exec(`INSERT INTO module_files (module_id, kind, file_key, version) VALUES (${module.id}, 'tutor_copy', 'modules/shared.pdf', 1)`);
});
afterAll(() => api.db.close());

it('opens a draft: the code works, its ERDA stays in, and others need the code', async () => {
  const id = await draft();
  const page = async (as: string) => versionPageSchema.parse(await (await api.get(`/v/${id}/version`, who[as])).json());
  expect(await page('deputy')).toMatchObject({ status: 'draft', onList: false });
  expect(await page('next')).toMatchObject({ status: 'draft', onList: true });
  expect((await openIt(id)).status).toBe(204);

  const now = await page('next');
  expect(now.status).toBe('open');
  expect((await versions('next')).map((v) => v.id)).toContain(id);
  expect((await api.get(`/v/${id}/version`, who.deputy)).status).toBe(404); // made it, but isn't on its list
  expect((await api.get(`/v/${id}/bootstrap`, who.tutor)).status).toBe(404);
  expect((await api.post('/join', { code: now.code }, who.tutor)).status).toBe(200);
  expect((await versions('tutor')).map((v) => v.id)).toEqual([open, id]); // the running term still comes first
  expect((await openIt(id, 'next')).status).toBe(409);
  expect((await remove(id, 'next')).status).toBe(409);
  expect(await count(`versions WHERE id = ${id}`)).toBe(1);
});

it('will not open for an ERDA deputy who has never signed in', async () => {
  const id = await draft('sample.mistyped@student.ateneo.edu');
  const res = await openIt(id);
  expect(res.status).toBe(409);
  expect(((await res.json()) as { error: string }).error).toMatch(/hasn't signed in/);
  expect(await one(`SELECT status, code_active FROM versions WHERE id = ${id}`)).toEqual({ status: 'draft', code_active: false });
  await api.signInAs('sample.mistyped@student.ateneo.edu');
  expect((await openIt(id)).status).toBe(204);
});

it('deletes a draft completely, and changes nothing else', async () => {
  await api.db.exec(`INSERT INTO users (email, full_name) VALUES ('${NEXT}', 'x') ON CONFLICT DO NOTHING`);
  const before = await everything();
  const id = await draft();
  // A draft with as much in it as ERDA can add before it opens.
  const tutee = TUTEES[0]!.id;
  const put = (path: string, data: object) =>
    api.app.request(`/api/v/${id}/${path}`, { method: 'PUT', headers: { cookie: who.next!, 'Content-Type': 'application/json' }, body: JSON.stringify(data) }, env);
  expect((await put(`tutees/${tutee}/groups`, { subject: 'math', group: 1, was: null })).status).toBe(204);
  const module = await one<{ id: number }>(`SELECT id FROM modules WHERE version_id = ${id} ORDER BY id DESC LIMIT 1`);
  bucket.set('modules/shared.pdf', new ArrayBuffer(1));
  const headers = { cookie: who.next!, 'Content-Type': 'application/pdf', 'Content-Length': '8' };
  expect((await api.app.request(`/api/v/${id}/modules/${module.id}/files?kind=student_copy`, { method: 'POST', headers, body: '%PDF-1.7' }, env)).status).toBe(204);
  await api.db.exec(`WITH s AS (INSERT INTO sessions (round_id, number, held_on, due_at, extended_until, created_by)
      SELECT r.id, 1, '2027-06-05', '2027-06-06', '2027-06-07', '${STAFF[0]!.id}' FROM rounds r WHERE r.version_id = ${id} RETURNING id)
    INSERT INTO tutee_attendance (session_id, tutee_id, status, marked_by) SELECT id, '${tutee}', 'present', '${STAFF[0]!.id}' FROM s`);
  expect(bucket.size).toBe(2);
  const copy = createdVersionSchema.parse(await (await api.post('/versions', {
    copyFrom: id, empty: false, name: 'Copy of the draft', startsOn: '2027-06-05', endsOn: '2027-10-30', deputies: { ERDA: NEXT, DEE: '', DLR: '' },
    replaceModules: [{ id: module.id, title: 'New' }], people: [], leaveOutTutors: [], tutees: [], leaveOutTutees: [], newSchoolYear: false, keepTiers: false,
  }, who.next)).json()).id;

  expect((await remove(id)).status).toBe(204);
  expect([...bucket.keys()]).toEqual(['modules/shared.pdf']); // the other version still uses it
  expect(await one(`SELECT copied_from FROM versions WHERE id = ${copy}`)).toEqual({ copied_from: null });
  expect((await remove(copy, 'next')).status).toBe(204);
  expect(await everything()).toEqual(before);
  expect((await versions('deputy')).some((v) => v.id === id)).toBe(false);
  expect(await count(`audit_log WHERE action = 'delete_draft' AND entity_id = '${id}'`)).toBe(1);
  bucket.clear();
});

it('keeps a draft that someone has written in', async () => {
  const id = await draft();
  await api.db.exec(`INSERT INTO comments (id, version_id, author_id, about, body) VALUES (gen_random_uuid(), ${id}, '${STAFF[0]!.id}', 'app', 'Sample')`);
  const before = await everything();
  expect((await remove(id)).status).toBe(409);
  expect(await everything()).toEqual(before);
});

it('is only for ERDA deputies, and only for drafts', async () => {
  const id = await draft(NEXT, { people: [{ name: 'Sample Pool', email: 'sample.draftpool@student.ateneo.edu', role: 'ERDA pool' }] });
  who.draftPool = await api.signInAs('sample.draftpool@student.ateneo.edu');
  expect((await api.get(`/v/${id}/version`, who.draftPool)).status).toBe(200);
  for (const as of ['draftPool', 'pool', 'DEE', 'DLR', 'tutor']) {
    expect((await openIt(id, as)).status).toBe(404);
    expect((await remove(id, as)).status).toBe(404);
  }
  const before = await everything();
  expect((await remove(open)).status).toBe(409);
  expect((await openIt(open)).status).toBe(409);
  expect((await remove(closed)).status).toBe(404);
  expect((await openIt(closed)).status).toBe(404);
  expect(await everything()).toEqual(before);
  expect(copyPreviewSchema.parse(await (await api.get(`/v/${id}/copy-preview`, who.deputy)).json()).modules).toHaveLength(18);
});
