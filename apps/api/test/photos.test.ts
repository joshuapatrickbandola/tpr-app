import { seed, STAFF, TUTEES, TUTORS } from '@tpr/db/testing';
import { LARGEST_PHOTO, tuteeListSchema, tuteeProfileSchema } from '@tpr/shared';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { bucket, createTestApi, env } from './helpers';

let api: Awaited<ReturnType<typeof createTestApi>>;
let open: number;
let closed: number;
let mine: string; // a tutee of Sample Tutor 2
const others = TUTEES[29]!.id;
const who: Record<string, string> = {};

const one = async <Row>(sql: string) => (await api.db.query<Row>(sql)).rows[0]!;

/** A tiny file with the parts of a 256px JPEG. `last` tells two photos apart. */
function jpeg(last = 1, note = '') {
  const letters = [...note].map((letter) => letter.charCodeAt(0));
  const detail = note ? [0xff, 0xe1, 0, letters.length + 2, ...letters] : [];
  return Uint8Array.from([0xff, 0xd8, ...detail, 0xff, 0xc0, 0, 11, 8, 1, 0, 1, 0, 1, 1, 0x11, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, last, 0xff, 0xd9]);
}
function put(photo: Uint8Array<ArrayBuffer>, { as = 'ERDA', id = mine, v = open, consent = true, type = 'image/jpeg', size = photo.length, view = '' } = {}) {
  const headers = { cookie: who[as]!, 'Content-Type': type, 'Content-Length': String(size), ...(view && { 'X-View': view }) };
  return api.app.request(`/api/v/${v}/tutees/${id}/photo${consent ? '?consent=yes' : ''}`, { method: 'PUT', headers, body: photo }, env);
}
const remove = (as = 'ERDA', id = mine, v = open) =>
  api.app.request(`/api/v/${v}/tutees/${id}/photo`, { method: 'DELETE', headers: { cookie: who[as]! } }, env);
const see = (as: string, id = mine, query = '', v = open) => api.get(`/v/${v}/tutees/${id}/photo${query}`, who[as] ?? '');
const row = (id = mine) => one<{ photo_key: string | null; photo_consent: boolean }>(`SELECT photo_key, photo_consent FROM tutees WHERE id = '${id}'`);

beforeAll(async () => {
  api = await createTestApi();
  await seed(api.db);
  open = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'open'`)).id;
  closed = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'closed'`)).id;
  mine = (await one<{ tutee_id: string }>(`SELECT tutee_id FROM assignments WHERE tutor_id = '${TUTORS[1]!.id}' LIMIT 1`)).tutee_id;
  who.tutor = await api.signInAs(TUTORS[1]!.email);
  who.unlisted = await api.signInAs('sample.unlisted@student.ateneo.edu');
  for (const s of STAFF) who[s.division] ??= await api.signInAs(s.email);
});
beforeEach(async () => {
  bucket.clear();
  await api.db.exec(`UPDATE tutees SET photo_key = NULL, photo_consent = false; DELETE FROM audit_log`);
});
afterAll(() => api.db.close());

it('needs consent for the first photo, and removes location data', async () => {
  expect((await put(jpeg(), { consent: false })).status).toBe(409);
  expect(bucket.size).toBe(0);
  expect((await put(jpeg(1, 'Exif GPS'))).status).toBe(204);
  const res = await see('tutor');
  expect(new Uint8Array(await res.arrayBuffer())).toEqual(jpeg(1));
  expect(res.headers.get('Content-Type')).toBe('image/jpeg');
  expect(res.headers.get('Cache-Control')).toBe('no-store');
  expect((await put(jpeg(2), { consent: false })).status).toBe(204); // consent is already recorded
  expect(new Uint8Array(await (await see('tutor')).arrayBuffer())).toEqual(jpeg(2));
  expect(bucket.size).toBe(1); // nothing left of the first one
});

it('says who has a photo', async () => {
  await put(jpeg());
  const list = tuteeListSchema.parse(await (await api.get(`/v/${open}/tutees`, who.ERDA)).json());
  expect(list.tutees.filter((t) => t.hasPhoto).map((t) => t.id)).toEqual([mine]);
  expect(tuteeProfileSchema.parse(await (await api.get(`/v/${open}/tutees/${mine}`, who.tutor)).json()).hasPhoto).toBe(true);
});

it('is seen only by people who can see the tutee', async () => {
  await put(jpeg());
  await put(jpeg(), { id: others });
  for (const as of ['tutor', 'DEE', 'ERDA']) expect((await see(as)).status).toBe(200);
  for (const as of ['DLR', 'unlisted']) expect((await see(as)).status).toBe(404);
  expect((await see('nobody')).status).toBe(401);
  expect((await see('tutor', others)).status).toBe(404);
  expect((await see('ERDA', mine, '?view=tutor')).status).toBe(404); // not assigned to them
  await api.db.exec(`UPDATE enrollments SET left_at = now() WHERE tutee_id = '${mine}'`);
  expect((await see('ERDA')).status).toBe(404);
  expect((await put(jpeg())).status).toBe(404);
  expect((await remove()).status).toBe(404);
  await api.db.exec(`UPDATE enrollments SET left_at = NULL WHERE tutee_id = '${mine}'`);
});

it('is changed only by ERDA, in an open version', async () => {
  for (const as of ['tutor', 'DEE', 'DLR']) {
    expect((await put(jpeg(), { as })).status).toBe(404);
    expect((await remove(as)).status).toBe(404);
  }
  expect((await put(jpeg(), { view: 'tutor' })).status).toBe(404);
  expect((await put(jpeg(), { v: closed })).status).toBe(404);
  expect((await remove('ERDA', mine, closed)).status).toBe(404);
  expect(bucket.size).toBe(0);
});

it("refuses what isn't a small JPEG", async () => {
  const wrong = jpeg();
  wrong[8] = 2; // now 512px tall
  expect((await put(wrong)).status).toBe(400);
  expect((await put(jpeg(), { type: 'image/png' })).status).toBe(400);
  expect((await put(jpeg(), { size: LARGEST_PHOTO + 1 })).status).toBe(400);
  expect((await put(new TextEncoder().encode('<svg>'))).status).toBe(400);
  expect(bucket.size).toBe(0);
  expect((await row()).photo_key).toBeNull();
});

it('deletes the file and the consent together, and logs both changes', async () => {
  await put(jpeg());
  expect((await remove()).status).toBe(204);
  expect(bucket.size).toBe(0);
  expect(await row()).toEqual({ photo_key: null, photo_consent: false });
  expect((await see('ERDA')).status).toBe(404);
  expect((await put(jpeg(), { consent: false })).status).toBe(409);
  const log = (await api.db.query('SELECT action, entity_id FROM audit_log ORDER BY id')).rows;
  expect(log).toEqual([{ action: 'save_photo', entity_id: mine }, { action: 'remove_photo', entity_id: mine }]);
});

it('keeps pointing at a photo that could not be deleted, so they can try again', async () => {
  await put(jpeg());
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const failing = vi.spyOn(env.FILES, 'delete').mockRejectedValueOnce(new Error('R2 is down'));
  expect((await remove()).status).toBe(500);
  expect((await row()).photo_key).not.toBeNull();
  failing.mockRestore();
  expect((await remove()).status).toBe(204);
  expect(bucket.size).toBe(0);
});
