import { seed, setDay, STAFF, TUTORS } from '@tpr/db/testing';
import { addDays, boardSchema, sessionListSchema, tuteeProfileSchema, type MoveGroup } from '@tpr/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApi, env } from './helpers';

let api: Awaited<ReturnType<typeof createTestApi>>;
let version: number;
let closed: number;
let s7: number;
let s8: number;
let tutee: string; // in M1
let last: string;
const cookies: Record<string, string> = {};
const others = ['tutor', 'DEE deputy', 'DLR deputy'];

const all = async <Row>(sql: string) => (await api.db.query<Row>(sql)).rows;
const one = async <Row>(sql: string) => (await all<Row>(sql))[0]!;
const count = async (sql: string) => (await one<{ n: number }>(`SELECT count(*)::int AS n FROM ${sql}`)).n;
const list = async () => sessionListSchema.parse(await (await api.get(`/v/${version}/sessions`, cookies['ERDA pool']!)).json());
const outcome = async (res: Response) => ({ status: res.status, error: res.status === 204 ? '' : ((await res.json()) as { error: string }).error });
const create = async (heldOn: string, who = 'ERDA deputy', v = version) => outcome(await api.post(`/v/${v}/sessions`, { heldOn }, cookies[who]!));
const move = async (body: MoveGroup, who = 'ERDA deputy', id = tutee) =>
  outcome(
    await api.app.request(
      `/api/v/${version}/tutees/${id}/groups`,
      { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: cookies[who]! }, body: JSON.stringify(body) },
      env,
    ),
  );
const groupOf = async (subject: 'math' | 'english') => {
  const board = boardSchema.parse(await (await api.get(`/v/${version}/board`, cookies['ERDA deputy']!)).json());
  return board.tutees.find((t) => t.id === tutee)![subject];
};
const assigned = (session: number) => count(`assignments WHERE session_id = ${session} AND tutee_id = '${tutee}' AND subject = 'math'`);
const report = (session: number) =>
  api.db.exec(`INSERT INTO reports (id, session_id, tutee_id, subject, tutor_id, module_id, tier, lesson, finished, understanding, participation, ready, submitted_at)
    SELECT gen_random_uuid(), session_id, tutee_id, subject, tutor_id, (SELECT id FROM modules WHERE version_id = ${version} LIMIT 1), 'basic', 1, 0, 0, 0, 'yes', now()
    FROM assignments WHERE session_id = ${session} AND tutee_id = '${tutee}' AND subject = 'math'`);

beforeAll(async () => {
  api = await createTestApi();
  await seed(api.db);
  await setDay(api.db, 'saturday');
  version = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'open'`)).id;
  closed = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'closed'`)).id;
  for (const s of STAFF) cookies[`${s.division} ${s.staff_kind}`] = await api.signInAs(s.email);
  cookies.tutor = await api.signInAs(TUTORS[1]!.email);
  await api.db.exec('UPDATE version_members SET joined_at = now() WHERE joined_at IS NULL');
  const rows = await all<{ id: number; number: number }>(`SELECT s.id, s.number FROM sessions s JOIN rounds r ON r.id = s.round_id WHERE r.version_id = ${version}`);
  s7 = rows.find((s) => s.number === 7)!.id;
  s8 = rows.find((s) => s.number === 8)!.id;
  last = (await one<{ d: string }>(`SELECT held_on::text AS d FROM sessions WHERE id = ${s8}`)).d;
  tutee = (await one<{ tutee_id: string }>(`SELECT a.tutee_id FROM assignments a JOIN groups g ON g.id = a.group_id
    WHERE a.session_id = ${s7} AND g.grade = 5 AND g.subject = 'math' AND g.number = 1 ORDER BY 1 LIMIT 1`)).tutee_id;
  await api.db.exec('CREATE TABLE at_first AS SELECT * FROM assignments; CREATE TABLE members_at_first AS SELECT * FROM group_members');
});
beforeEach(() =>
  api.db.exec(`DELETE FROM reports; DELETE FROM assignments; DELETE FROM audit_log; DELETE FROM sessions WHERE number > 8; INSERT INTO assignments SELECT * FROM at_first;
    DELETE FROM group_members; INSERT INTO group_members SELECT * FROM members_at_first`),
);
afterAll(() => api.db.close());

describe('sessions', () => {
  it('lists them newest first and suggests the next one', async () => {
    const { sessions, ...rest } = await list();
    expect(rest).toEqual({ next: { number: 9, heldOn: addDays(last, 7) }, notReady: 0, tutees: 60 });
    expect(sessions.slice(0, 3).map((s) => [s.number, s.state])).toEqual([[8, 'upcoming'], [7, 'current'], [6, 'closed']]);
  });

  it("copies the last session's assignments, with the right deadlines", async () => {
    const day = addDays(last, 7);
    expect((await create(day, 'ERDA pool')).status).toBe(204);
    const made = await one<{ id: number; due: string; until: string; day: string }>(
      `SELECT id, held_on::text AS day, (due_at AT TIME ZONE 'Asia/Manila')::text AS due, (extended_until AT TIME ZONE 'Asia/Manila')::text AS until FROM sessions WHERE number = 9`,
    );
    expect(made).toMatchObject({ day, due: `${day} 23:59:59.999`, until: `${addDays(day, 2)} 23:59:59.999` });
    expect(await count(`assignments n JOIN assignments o USING (tutee_id, subject, tutor_id, group_id) WHERE n.session_id = ${made.id} AND o.session_id = ${s8}`)).toBe(120);
    expect(await create(day)).toMatchObject({ status: 409 });
    expect(await count(`sessions WHERE number > 8`)).toBe(1);
  });

  it('leaves out tutors who left, and tutees who left or changed groups', async () => {
    const [first, second] = await all<{ tutor_id: string; tutee_id: string; subject: string }>(
      `SELECT DISTINCT ON (tutor_id) tutor_id, tutee_id, subject FROM assignments WHERE session_id = ${s8} AND tutee_id <> '${tutee}'
         AND tutor_id NOT IN (SELECT tutor_id FROM assignments WHERE session_id = ${s8} AND tutee_id = '${tutee}') ORDER BY tutor_id`,
    );
    const taught = await count(`assignments WHERE session_id = ${s8} AND tutor_id = '${first!.tutor_id}'`);
    await report(s8); // keeps the old group in Session 8, so only the copy can leave it out
    expect((await move({ subject: 'math', group: 2, was: 1 })).status).toBe(204);
    await api.db.exec(`UPDATE version_members SET removed_at = now() WHERE user_id = '${first!.tutor_id}';
      UPDATE enrollments SET left_at = now() WHERE tutee_id = '${second!.tutee_id}'`);
    const mine = await count(`assignments WHERE session_id = ${s8} AND tutee_id = '${second!.tutee_id}' AND tutor_id <> '${first!.tutor_id}'`);
    expect((await create(addDays(last, 7))).status).toBe(204);
    expect(await count(`assignments a JOIN sessions s ON s.id = a.session_id WHERE s.number = 9`)).toBe(120 - taught - mine - 1);
    await api.db.exec(`UPDATE version_members SET removed_at = NULL WHERE user_id = '${first!.tutor_id}'; UPDATE enrollments SET left_at = NULL`);
  });

  it('refuses until everyone has both tiers and both groups', async () => {
    await api.db.exec(`DELETE FROM group_members WHERE tutee_id = '${tutee}' AND subject = 'math'`);
    expect((await list()).notReady).toBe(1);
    expect(await create(addDays(last, 7))).toMatchObject({ status: 409, error: expect.stringContaining('1 tutee needs') });
    await api.db.exec(`INSERT INTO group_members SELECT * FROM members_at_first WHERE tutee_id = '${tutee}' AND subject = 'math';
      CREATE TABLE kept AS SELECT * FROM placements WHERE tutee_id = '${tutee}' AND subject = 'english' AND version_id = ${version};
      DELETE FROM placements WHERE id IN (SELECT id FROM kept)`);
    expect((await create(addDays(last, 7))).status).toBe(409);
    await api.db.exec('INSERT INTO placements SELECT * FROM kept; DROP TABLE kept');
  });

  it('refuses wrong days, other roles and a closed version', async () => {
    for (const day of [last, addDays(last, -1), addDays(last, 400)]) expect((await create(day)).status).toBe(409);
    expect((await create('next week')).status).toBe(400);
    for (const who of others) {
      expect((await create(addDays(last, 7), who)).status).toBe(404);
      expect((await api.get(`/v/${version}/sessions`, cookies[who]!)).status).toBe(404);
    }
    expect((await create(addDays(last, 7), 'ERDA deputy', closed)).status).toBe(404);
    expect(await count('sessions WHERE number > 8')).toBe(0);
  });
});

describe('moving groups', () => {
  it('moves the tutee, keeps the history, and clears the tutor from today on', async () => {
    expect(await move({ subject: 'math', group: 3, was: 1 }, 'ERDA pool')).toEqual({ status: 204, error: '' });
    expect(await groupOf('math')).toBe(3);
    expect(await count(`group_members WHERE tutee_id = '${tutee}' AND subject = 'math' AND left_at IS NOT NULL`)).toBe(
      (await count(`members_at_first WHERE tutee_id = '${tutee}' AND subject = 'math' AND left_at IS NOT NULL`)) + 1,
    );
    expect([await assigned(s7), await assigned(s8)]).toEqual([0, 0]);
    expect(await count(`assignments WHERE tutee_id = '${tutee}' AND subject = 'english' AND session_id IN (${s7}, ${s8})`)).toBe(2);
    expect(await count(`assignments WHERE tutee_id = '${tutee}' AND subject = 'math'`)).toBeGreaterThan(5); // past sessions stay
    expect(await one('SELECT action, entity_id FROM audit_log')).toEqual({ action: 'move_group', entity_id: tutee });
  });

  it('keeps the tutor of a report that is in', async () => {
    await report(s7);
    expect((await move({ subject: 'math', group: 2, was: 1 })).status).toBe(204);
    expect([await assigned(s7), await assigned(s8)]).toEqual([1, 0]);
  });

  it('refuses a group in the other cohort', async () => {
    for (const group of [4, 5, 6]) expect(await move({ subject: 'math', group, was: 1 })).toMatchObject({ status: 409, error: expect.stringContaining('same slot') });
    expect(await groupOf('math')).toBe(1);
    expect(await assigned(s7)).toBe(1);
  });

  it('sets a first group', async () => {
    await api.db.exec(`DELETE FROM group_members WHERE tutee_id = '${tutee}'`);
    expect((await move({ subject: 'english', group: 5, was: null })).status).toBe(204);
    expect((await move({ subject: 'math', group: 1, was: null })).status).toBe(409);
    expect((await move({ subject: 'math', group: 6, was: null })).status).toBe(204);
    expect([await groupOf('math'), await groupOf('english')]).toEqual([6, 5]);
  });

  it('refuses an old screen, other roles and unknown tutees', async () => {
    expect((await move({ subject: 'math', group: 3, was: 2 })).status).toBe(409);
    expect((await move({ subject: 'math', group: 3, was: null })).status).toBe(409);
    expect((await move({ subject: 'math', group: 7, was: 1 })).status).toBe(400);
    for (const who of others) expect((await move({ subject: 'math', group: 3, was: 1 }, who)).status).toBe(404);
    expect((await move({ subject: 'math', group: 3, was: 1 }, 'ERDA deputy', crypto.randomUUID())).status).toBe(404);
    expect(await groupOf('math')).toBe(1);
  });

  it('shows group sizes only to ERDA', async () => {
    const profile = async (who: string) => tuteeProfileSchema.parse(await (await api.get(`/v/${version}/tutees/${tutee}`, cookies[who]!)).json());
    expect((await profile('ERDA pool')).groupSizes).toEqual({ math: [5, 5, 5, 5, 5, 5], english: [5, 5, 5, 5, 5, 5] });
    expect((await profile('DEE deputy')).groupSizes).toBeUndefined();
  });
});
