import { CLOSED_VERSION, OPEN_VERSION, seed, STAFF, TUTEES, TUTORS } from '@tpr/db/testing';
import { normalizeJoinCode, versionListSchema, versionPageSchema } from '@tpr/shared';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { createTestApi, env } from './helpers';

const OLD = '7K4M92QX';
let api: Awaited<ReturnType<typeof createTestApi>>;
let open: number;
let closed: number;
const who: Record<string, string> = {};

const one = async <Row>(sql: string) => (await api.db.query<Row>(sql)).rows[0]!;
const code = (method: 'POST' | 'DELETE', as = 'pool', v = open) =>
  api.app.request(`/api/v/${v}/code`, { method, headers: { cookie: who[as]! } }, env);
const page = async (as = 'pool', v = open) => versionPageSchema.parse(await (await api.get(`/v/${v}/version`, who[as])).json());
const join = async (typed: string, as = 'unlisted') => (await api.post('/join', { code: typed }, who[as])).status;

beforeAll(async () => {
  api = await createTestApi();
  await seed(api.db);
  open = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'open'`)).id;
  closed = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'closed'`)).id;
  for (const s of STAFF) who[s.division === 'ERDA' ? s.staff_kind : s.division] = await api.signInAs(s.email);
  who.tutor = await api.signInAs(TUTORS[1]!.email);
  who.unlisted = await api.signInAs('sample.unlisted@student.ateneo.edu');
});
beforeEach(() => api.db.exec(`DELETE FROM join_tries; DELETE FROM audit_log; UPDATE versions SET join_code = '${OLD}', code_active = true WHERE id = ${open}`));
afterAll(() => api.db.close());

it('lists only the versions someone can enter, with dates', async () => {
  const list = async (as: string) => versionListSchema.parse(await (await api.get('/versions', who[as])).json());
  expect((await list('deputy')).map((v) => [v.name, v.status])).toEqual([[OPEN_VERSION, 'open'], [CLOSED_VERSION, 'closed']]);
  expect((await list('pool')).map((v) => v.name)).toEqual([OPEN_VERSION]);
  expect(await list('unlisted')).toEqual([]);
  expect((await list('pool'))[0]!.startsOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect((await api.get('/versions')).status).toBe(401);
});

it('sums up what is set up', async () => {
  expect(await page()).toMatchObject({
    name: OPEN_VERSION, status: 'open', code: OLD, requests: 0, deputies: 3, people: TUTORS.length + 3, tutees: TUTEES.length, needTiers: 0, needGroups: 0,
  });
  const tutee = TUTEES[0]!.id;
  await api.db.exec(`UPDATE group_members SET left_at = now() WHERE subject = 'math' AND tutee_id = '${tutee}'`);
  expect(await page()).toMatchObject({ needTiers: 0, needGroups: 1 });
  await api.db.exec(`UPDATE enrollments SET left_at = now() WHERE tutee_id = '${tutee}'`);
  expect(await page()).toMatchObject({ tutees: TUTEES.length - 1, needGroups: 0 });
});

it('replaces the code, and the old one stops working', async () => {
  expect(await join(OLD)).toBe(200);
  expect((await code('POST')).status).toBe(204);
  const now = (await page()).code!;
  expect(now).not.toBe(OLD);
  expect(normalizeJoinCode(now)).toBe(now);
  expect(await join(OLD)).toBe(404);
  expect(await join(now)).toBe(200);
});

it('turns the code off without ending anyone\'s access, then on with a new one', async () => {
  expect((await code('DELETE')).status).toBe(204);
  expect((await page()).code).toBeNull();
  expect(await join(OLD)).toBe(404);
  expect((await api.get(`/v/${open}/tutees`, who.tutor)).status).toBe(200);
  expect((await code('POST')).status).toBe(204);
  expect(await join(OLD)).toBe(404);
  expect(await join((await page()).code!)).toBe(200);
  const log = (await api.db.query('SELECT action, entity_id FROM audit_log ORDER BY id')).rows;
  expect(log).toEqual([{ action: 'turn_code_off', entity_id: String(open) }, { action: 'new_code', entity_id: String(open) }]);
});

it('is only for ERDA, and a closed version has no code', async () => {
  for (const as of ['tutor', 'DEE', 'DLR', 'unlisted']) {
    expect((await api.get(`/v/${open}/version`, who[as])).status).toBe(404);
    expect((await code('POST', as)).status).toBe(404);
    expect((await code('DELETE', as)).status).toBe(404);
  }
  expect((await api.get(`/v/${open}/version`, who.deputy, { 'X-View': 'tutor' })).status).toBe(404);
  expect(await page('deputy', closed)).not.toHaveProperty('code');
  expect((await code('POST', 'deputy', closed)).status).toBe(404);
  expect((await page()).code).toBe(OLD);
});
