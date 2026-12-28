import { seed, STAFF, TUTORS } from '@tpr/db/testing';
import { LARGEST_PDF, myModulesSchema, syllabusSchema } from '@tpr/shared';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { bucket, createTestApi, env } from './helpers';

let api: Awaited<ReturnType<typeof createTestApi>>;
let version: number;
let module: number;
let dlr: string;
let tutor: string;

const one = async <Row>(sql: string) => (await api.db.query<Row>(sql)).rows[0]!;
function upload(text: string, { kind = 'tutor_copy', who = dlr, id = module, type = 'application/pdf', size = new Blob([text]).size as number | null, v = version } = {}) {
  const headers = { cookie: who, 'Content-Type': type, ...(size !== null && { 'Content-Length': String(size) }) };
  return api.app.request(`http://localhost/api/v/${v}/modules/${id}/files?kind=${kind}`, { method: 'POST', headers, body: text }, env);
}
const files = async () =>
  syllabusSchema.parse(await (await api.get(`/v/${version}/modules`, dlr)).json()).modules.find((m) => m.id === module)!.files;

beforeAll(async () => {
  api = await createTestApi();
  await seed(api.db);
  version = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'open'`)).id;
  await api.db.exec('UPDATE version_members SET joined_at = now() WHERE joined_at IS NULL');
  dlr = await api.signInAs(STAFF.find((s) => s.division === 'DLR')!.email);
  tutor = await api.signInAs(TUTORS[1]!.email);
  module = myModulesSchema.parse(await (await api.get(`/v/${version}/my-modules`, tutor)).json()).modules[0]!.id;
});
beforeEach(async () => {
  bucket.clear();
  await api.db.exec('DELETE FROM module_files');
});
afterAll(() => api.db.close());

it('lets DLR add a PDF that the tutor can then open', async () => {
  expect((await upload('%PDF-1.7 one')).status).toBe(204);
  const [file, ...rest] = await files();
  expect(rest).toEqual([]);
  expect(file).toMatchObject({ kind: 'tutor_copy' });
  const mine = myModulesSchema.parse(await (await api.get(`/v/${version}/my-modules`, tutor)).json());
  expect(mine.modules.find((m) => m.id === module)!.files).toEqual([file]);
  const res = await api.get(`/v/${version}/files/${file!.id}`, tutor);
  expect(await res.text()).toBe('%PDF-1.7 one');
  expect(res.headers.get('Content-Type')).toBe('application/pdf');
  expect(res.headers.get('Content-Disposition')).toMatch(/^inline; filename="[A-Za-z0-9 ,.-]+\.pdf"$/);
  expect(res.headers.get('Cache-Control')).toBe('no-store');
});

it('gives a replacement a new ID and file, and leaves the old file alone', async () => {
  await upload('%PDF-1.7 one');
  const old = (await files())[0]!;
  // A copied term shares the same file.
  const closed = await one<{ v: number; m: number }>(`SELECT version_id AS v, id AS m FROM modules WHERE version_id <> ${version} LIMIT 1`);
  await api.db.exec(`INSERT INTO module_files (module_id, kind, file_key) SELECT ${closed.m}, kind, file_key FROM module_files WHERE id = ${old.id}`);
  await upload('%PDF-1.7 two');
  await upload('%PDF-1.7 play', { kind: 'play_activity' });
  const now = await files();
  expect(now.map((f) => f.kind).sort()).toEqual(['play_activity', 'tutor_copy']);
  const newest = now.find((f) => f.kind === 'tutor_copy')!;
  expect(newest.id).not.toBe(old.id);
  expect(await (await api.get(`/v/${version}/files/${newest.id}`, tutor)).text()).toBe('%PDF-1.7 two');
  const copied = await one<{ file_key: string }>(`SELECT file_key FROM module_files WHERE module_id = ${closed.m}`);
  expect(new TextDecoder().decode(bucket.get(copied.file_key))).toBe('%PDF-1.7 one');
});

it("refuses what isn't a PDF or is too large, and stores nothing", async () => {
  expect((await upload('<html>')).status).toBe(400);
  expect((await upload('%PDF-1.7', { type: 'text/html' })).status).toBe(400);
  expect((await upload('%PDF-1.7', { kind: 'other' })).status).toBe(400);
  expect((await upload('%PDF-1.7', { size: null })).status).toBe(400);
  expect((await upload('%PDF-1.7', { size: LARGEST_PDF + 1 })).status).toBe(413);
  expect(bucket.size).toBe(0);
  expect(await files()).toEqual([]);
});

it('is uploaded only by DLR and ERDA, and only to their own version', async () => {
  const as = (division: string) => api.signInAs(STAFF.find((s) => s.division === division)!.email);
  for (const who of [tutor, await as('DEE')]) expect((await upload('%PDF-1.7', { who })).status).toBe(404);
  expect((await upload('%PDF-1.7', { who: await as('ERDA') })).status).toBe(204);
  const other = await one<{ v: number; m: number }>(`SELECT version_id AS v, id AS m FROM modules WHERE version_id <> ${version} LIMIT 1`);
  expect((await upload('%PDF-1.7', { id: other.m })).status).toBe(404);
  expect((await upload('%PDF-1.7', { id: other.m, v: other.v, who: await as('ERDA') })).status).toBe(404); // closed, so read-only
  expect(bucket.size).toBe(1);
});

it('opens only for people in the version', async () => {
  await upload('%PDF-1.7');
  const { id } = (await files())[0]!;
  expect((await api.get(`/v/${version}/files/${id}`)).status).toBe(401);
  expect((await api.get(`/v/${version}/files/${id}`, await api.signInAs('sample.unlisted@student.ateneo.edu'))).status).toBe(404);
  const other = await one<{ m: number }>(`SELECT id AS m FROM modules WHERE version_id <> ${version} LIMIT 1`);
  await api.db.exec(`INSERT INTO module_files (module_id, kind, file_key) SELECT ${other.m}, kind, file_key FROM module_files WHERE id = ${id}`);
  const theirs = await one<{ id: number }>(`SELECT id FROM module_files WHERE module_id = ${other.m}`);
  expect((await api.get(`/v/${version}/files/${theirs.id}`, tutor)).status).toBe(404);
  bucket.clear(); // the database knows it, but the bucket doesn't
  expect((await api.get(`/v/${version}/files/${id}`, tutor)).status).toBe(404);
});
