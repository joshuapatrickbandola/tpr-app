import { seed, setDay, STAFF, TUTORS } from '@tpr/db/testing';
import { commentListSchema, myCommentsSchema, overviewSchema, syncResponseSchema } from '@tpr/shared';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { createTestApi, env } from './helpers';

const TUTOR = TUTORS[1]!;
let api: Awaited<ReturnType<typeof createTestApi>>;
let version: number;
let cookie: string;
let erda: string;

const one = async <Row>(sql: string) => (await api.db.query<Row>(sql)).rows[0]!;
const mine = async (who = cookie) => myCommentsSchema.parse(await (await api.get(`/v/${version}/my-comments`, who)).json());
const all = async () => commentListSchema.parse(await (await api.get(`/v/${version}/comments`, erda)).json());
const resolve = (id: string, resolved: unknown, who = erda) => api.app.request(`http://localhost/api/v/${version}/comments/${id}`, {
  method: 'PATCH', headers: { cookie: who, 'Content-Type': 'application/json' }, body: JSON.stringify({ resolved }),
}, env);
async function send(about: string, targetId: unknown, { body = ' Sample comment. ', mutationId = crypto.randomUUID(), hoursAgo = 0 } = {}) {
  const now = Date.now();
  const comment = { about, targetId, body, submittedAt: new Date(now - hoursAgo * 3_600_000).toISOString() };
  const res = await api.post(`/v/${version}/sync`, { account: TUTOR.email, sentAt: new Date(now).toISOString(), entries: [{ mutationId, kind: 'comment', comment }] }, cookie);
  return syncResponseSchema.parse(await res.json()).results[0]!.outcome.status;
}

beforeAll(async () => {
  api = await createTestApi();
  await seed(api.db);
  version = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'open'`)).id;
  await api.db.exec('UPDATE version_members SET joined_at = now() WHERE joined_at IS NULL');
  cookie = await api.signInAs(TUTOR.email);
  erda = await api.signInAs(STAFF.find((s) => s.division === 'ERDA')!.email);
  await setDay(api.db, 'saturday');
});
beforeEach(() => api.db.exec('DELETE FROM comments'));
afterAll(() => api.db.close());

it("offers only the tutor's own tutees, and sessions that have started", async () => {
  const { choices, comments } = await mine();
  expect(comments).toEqual([]);
  expect(choices.tutee).toHaveLength(2);
  expect(choices.tutor.some((t) => t.id === TUTOR.id)).toBe(false);
  expect(choices.module).toHaveLength(18);
  expect(choices.session[0]!.name).toBe('Session 7');
  expect(JSON.stringify(choices)).not.toContain('@');
});

it('saves a comment about each kind of thing, for ERDA to read', async () => {
  const { choices } = await mine();
  for (const about of ['tutee', 'tutor', 'module', 'session'] as const) expect(await send(about, choices[about][0]!.id)).toBe('saved');
  expect(await send('app', null)).toBe('saved');
  const list = await all();
  const target = (about: string) => list.find((c) => c.about === about)!.target;
  for (const about of ['tutee', 'tutor', 'module', 'session'] as const) expect(target(about)).toBe(choices[about][0]!.name);
  expect(list[0]).toMatchObject({ body: 'Sample comment.', resolved: false, authorName: expect.any(String) });
  expect((await mine()).comments).toHaveLength(5);
  expect(overviewSchema.parse(await (await api.get(`/v/${version}/overview`, erda)).json()).comments).toBe(5);
});

it('saves a retry once, with the time it was written', async () => {
  const mutationId = crypto.randomUUID();
  expect(await send('app', null, { mutationId, hoursAgo: 5 })).toBe('saved');
  expect(await send('app', null, { mutationId, hoursAgo: 5 })).toBe('saved');
  const list = await all();
  expect(list.map((c) => c.id)).toEqual([mutationId]);
  expect(Math.round((Date.now() - Date.parse(list[0]!.sentAt)) / 3_600_000)).toBe(5);
});

it("keeps a comment about a tutee who isn't theirs, without telling them the name", async () => {
  const other = await one<{ id: string; last_name: string }>(`SELECT t.id, t.last_name FROM tutees t JOIN enrollments e ON e.tutee_id = t.id AND e.version_id = ${version}
    WHERE NOT EXISTS (SELECT FROM assignments a WHERE a.tutee_id = t.id AND a.tutor_id = '${TUTOR.id}') LIMIT 1`);
  expect(await send('tutee', other.id)).toBe('saved');
  expect((await mine()).comments[0]!.target).toBeNull();
  expect((await all())[0]!.target).toContain(other.last_name);
});

it('refuses empty comments, mismatched kinds, and things from another version', async () => {
  const closed = await one<{ m: number; s: number }>(`SELECT (SELECT id FROM modules WHERE version_id <> ${version} LIMIT 1) AS m,
    (SELECT s.id FROM sessions s JOIN rounds r ON r.id = s.round_id WHERE r.version_id <> ${version} LIMIT 1) AS s`);
  expect(await send('app', null, { body: ' \n ' })).toBe('refused');
  for (const [about, id] of [['tutee', crypto.randomUUID()], ['tutor', crypto.randomUUID()], ['module', closed.m], ['session', closed.s], ['tutee', 1], ['app', 1], ['erda', null]] as const) {
    expect(await send(about, id)).toBe('refused');
  }
  expect(await all()).toEqual([]);
});

it('lets ERDA resolve and reopen, and shows the tutor', async () => {
  await send('app', null);
  const { id } = (await all())[0]!;
  expect((await resolve(id, true)).status).toBe(204);
  expect((await resolve(id, true)).status).toBe(204);
  expect((await mine()).comments[0]!.resolved).toBe(true);
  expect(await one('SELECT resolved_by IS NOT NULL AS who FROM comments')).toEqual({ who: true });
  expect((await resolve(id, false)).status).toBe(204);
  expect((await all())[0]!.resolved).toBe(false);
  expect((await resolve(crypto.randomUUID(), true)).status).toBe(404);
  expect((await resolve(id, 'yes')).status).toBe(400);
});

it("can't be read by anyone but ERDA and the writer", async () => {
  await send('app', null, { body: 'Private words.' });
  const { id } = (await all())[0]!;
  const others = await Promise.all([...['DEE', 'DLR'].map((d) => STAFF.find((s) => s.division === d)!.email), TUTORS[2]!.email].map((email) => api.signInAs(email)));
  for (const who of [...others, cookie]) {
    expect((await api.get(`/v/${version}/comments`, who)).status).toBe(404);
    expect((await resolve(id, true, who)).status).toBe(404);
  }
  expect((await api.get(`/v/${version}/comments`, erda, { 'X-View': 'tutor' })).status).toBe(404);
  expect((await mine(others[2])).comments).toEqual([]);
});
