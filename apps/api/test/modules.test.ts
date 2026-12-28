import { seed, setDay, STAFF, TUTORS } from '@tpr/db/testing';
import { bootstrapSchema, myModulesSchema, syncResponseSchema } from '@tpr/shared';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { createTestApi } from './helpers';

const TUTOR = TUTORS[1]!;
const OTHER = TUTORS[2]!;
let api: Awaited<ReturnType<typeof createTestApi>>;
let version: number;
let cookie: string;

const one = async <Row>(sql: string) => (await api.db.query<Row>(sql)).rows[0]!;
const load = async (who = cookie) => myModulesSchema.parse(await (await api.get(`/v/${version}/my-modules`, who)).json());
const count = async () => (await one<{ n: number }>('SELECT count(*)::int AS n FROM module_feedback')).n;

async function entry(changes: Record<string, unknown> = {}) {
  const { roundId, modules } = await load();
  return {
    mutationId: crypto.randomUUID(),
    kind: 'moduleFeedback',
    feedback: { moduleId: modules[0]!.id, roundId, baseVersion: 0, unclear: '', improve: '', worked: ' Clear pictures. ', submittedAt: new Date().toISOString(), ...changes },
  };
}
async function send(item: unknown, who = cookie, email = TUTOR.email) {
  const res = await api.post(`/v/${version}/sync`, { account: email, sentAt: new Date().toISOString(), entries: [item] }, who);
  return syncResponseSchema.parse(await res.json()).results[0]!.outcome;
}

beforeAll(async () => {
  api = await createTestApi();
  await seed(api.db);
  version = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'open'`)).id;
  await api.db.exec('UPDATE version_members SET joined_at = now() WHERE joined_at IS NULL');
  cookie = await api.signInAs(TUTOR.email);
});
beforeEach(async () => {
  await api.db.exec('DELETE FROM module_feedback; DELETE FROM placements WHERE report_id IS NOT NULL; DELETE FROM reports');
  await setDay(api.db, 'saturday');
});
afterAll(() => api.db.close());

it("lists the modules of a tutor's own tutees this session, with their objectives", async () => {
  const { modules } = await load();
  expect(modules.flatMap((m) => m.tutees)).toHaveLength(2); // two Math tutees
  for (const m of modules) expect(m).toMatchObject({ subject: 'math', title: expect.any(String), objectives: expect.arrayContaining([expect.any(String)]), feedback: null });
});

it('saves feedback once, and a retry changes nothing', async () => {
  const due = async () => bootstrapSchema.parse(await (await api.get(`/v/${version}/bootstrap`, cookie)).json()).modulesDue;
  const item = await entry();
  expect(await due()).toContain(item.feedback.moduleId);
  expect(await send(item)).toEqual({ status: 'saved', version: 1 });
  expect(await send(item)).toEqual({ status: 'saved', version: 1 });
  expect(await count()).toBe(1);
  expect((await load()).modules[0]!.feedback).toEqual({ unclear: '', improve: '', worked: 'Clear pictures.', version: 1 });
  expect(await due()).not.toContain(item.feedback.moduleId);
});

it('can be edited, but not from an old version', async () => {
  await send(await entry());
  expect(await send(await entry({ baseVersion: 1, worked: '', unclear: 'Step 2.' }))).toEqual({ status: 'saved', version: 2 });
  expect((await send(await entry({ baseVersion: 1 }))).status).toBe('conflict');
  expect((await send(await entry({ baseVersion: 0 }))).status).toBe('conflict');
  expect((await load()).modules[0]!.feedback).toMatchObject({ unclear: 'Step 2.', worked: '', version: 2 });
});

it("keeps each tutor's feedback apart", async () => {
  const other = await api.signInAs(OTHER.email);
  const item = await entry();
  await send(item);
  expect(JSON.stringify(await load(other))).not.toContain('Clear pictures.');
  expect(await send({ ...item, mutationId: crypto.randomUUID() }, other, OTHER.email)).toEqual({ status: 'saved', version: 1 });
  expect(await count()).toBe(2);
});

it('still shows a module after the tutee moves on, so its feedback can be edited', async () => {
  const item = await entry();
  await send(item);
  await api.db.exec(`DELETE FROM assignments WHERE tutor_id = '${TUTOR.id}' AND session_id IN (SELECT id FROM sessions WHERE number >= 7)`);
  const module = (await load()).modules.find((m) => m.id === item.feedback.moduleId);
  expect(module).toMatchObject({ tutees: [], feedback: { version: 1 } });
  expect((await send(await entry({ moduleId: item.feedback.moduleId, baseVersion: 1 }))).status).toBe('saved');
});

it("refuses empty feedback, and modules or rounds from another version", async () => {
  const closed = await one<{ m: number; r: number }>(`SELECT m.id AS m, r.id AS r FROM modules m JOIN rounds r ON r.version_id = m.version_id WHERE m.version_id <> ${version} LIMIT 1`);
  const item = { mutationId: crypto.randomUUID(), kind: 'moduleFeedback' };
  const good = { moduleId: (await one<{ id: number }>(`SELECT id FROM modules WHERE version_id = ${version} LIMIT 1`)).id, roundId: (await load()).roundId, baseVersion: 0, unclear: '', improve: '', worked: 'x', submittedAt: new Date().toISOString() };
  for (const bad of [{ worked: ' ' }, { moduleId: closed.m }, { roundId: closed.r }]) {
    expect((await send({ ...item, feedback: { ...good, ...bad } })).status).toBe('refused');
  }
  expect(await count()).toBe(0);
});

it('accepts feedback given before access ended, but not after', async () => {
  const good = { moduleId: (await one<{ id: number }>(`SELECT id FROM modules WHERE version_id = ${version} LIMIT 1`)).id, roundId: (await load()).roundId, baseVersion: 0, unclear: '', improve: '', worked: 'x' };
  await api.db.exec(`UPDATE version_members SET removed_at = now() - interval '1 hour' WHERE version_id = ${version} AND user_id = '${TUTOR.id}'`);
  const at = (hours: number) => ({ mutationId: crypto.randomUUID(), kind: 'moduleFeedback', feedback: { ...good, submittedAt: new Date(Date.now() - hours * 3_600_000).toISOString() } });
  expect((await send(at(0))).status).toBe('refused');
  expect((await send(at(2))).status).toBe('saved');
  await api.db.exec(`UPDATE version_members SET removed_at = NULL WHERE version_id = ${version} AND user_id = '${TUTOR.id}'`);
});

it('needs tutor view for staff', async () => {
  const deputy = await api.signInAs(STAFF[0]!.email);
  expect((await api.get(`/v/${version}/my-modules`, deputy)).status).toBe(403);
  expect((await api.get(`/v/${version}/my-modules`, deputy, { 'X-View': 'tutor' })).status).toBe(200);
});
