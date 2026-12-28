import { seed, setDay, STAFF, TUTORS } from '@tpr/db/testing';
import { boardSchema, type Assign, type Subject } from '@tpr/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApi, env } from './helpers';

let api: Awaited<ReturnType<typeof createTestApi>>;
let version: number;
let session: number;
const cookies: Record<string, string> = {};
const spare = TUTORS[100]!.id; // has no tutees
const other = TUTORS[101]!.id;

const one = async <Row>(sql: string) => (await api.db.query<Row>(sql)).rows[0]!;
const board = async () => boardSchema.parse(await (await api.get(`/v/${version}/board`, cookies['DEE deputy']!)).json());
const seats = async (subject: Subject, group: number, grade = 5) =>
  (await board()).assignments.filter((a) => a.subject === subject && a.group === group && a.grade === grade);
const present = (tutor: string, grade = 5) =>
  api.db.exec(`INSERT INTO tutor_attendance (session_id, tutor_id, grade, status, marked_by)
               VALUES (${session}, '${tutor}', ${grade}, 'present', '${STAFF[0]!.id}')`);

async function put(items: Assign['items'], tutorId: string | null, who = 'DEE deputy', changes: Partial<Assign> = {}, headers = {}) {
  const res = await api.app.request(
    `/api/v/${version}/assignments`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookies[who]!, ...headers },
      body: JSON.stringify({ sessionId: session, tutorId, items, ...changes }),
    },
    env,
  );
  return { status: res.status, error: res.status === 204 ? '' : ((await res.json()) as { error: string }).error };
}
const item = (a: { tuteeId: string; subject: Subject; tutorId: string }) => ({ tuteeId: a.tuteeId, subject: a.subject, was: a.tutorId as string | null });

beforeAll(async () => {
  api = await createTestApi();
  await seed(api.db);
  await setDay(api.db, 'saturday');
  version = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'open'`)).id;
  for (const s of STAFF) cookies[`${s.division} ${s.staff_kind}`] = await api.signInAs(s.email);
  cookies.tutor = await api.signInAs(TUTORS[1]!.email);
  await api.db.exec('UPDATE version_members SET joined_at = now() WHERE joined_at IS NULL');
  session = (await board()).session!.id;
  await api.db.exec('CREATE TABLE at_first AS SELECT * FROM assignments');
});
beforeEach(() =>
  api.db.exec(`DELETE FROM reports; DELETE FROM tutor_attendance; DELETE FROM assignments; INSERT INTO assignments SELECT * FROM at_first`),
);
afterAll(() => api.db.close());

describe('assigning tutors', () => {
  it('gives a tutee to a present tutor, and to nobody', async () => {
    const [first] = await seats('math', 1);
    await present(spare);
    expect((await put([item(first!)], spare)).status).toBe(204);
    const find = async () => (await seats('math', 1)).find((a) => a.tuteeId === first!.tuteeId);
    expect(await find()).toMatchObject({ tutorId: spare, tutorName: TUTORS[100]!.full_name, hasReport: false });
    expect((await put([{ ...item(first!), was: spare }], null, 'ERDA pool')).status).toBe(204);
    expect(await find()).toBeUndefined();
    expect((await put([{ ...item(first!), was: null }], spare)).status).toBe(204);
    expect(await find()).toMatchObject({ tutorId: spare });
  });

  it('gives several to one tutor, all or none', async () => {
    const rows = await seats('math', 1);
    await present(spare);
    const items = rows.map(item);
    expect(await put([...items.slice(1), { ...items[0]!, was: other }], spare)).toMatchObject({ status: 409, error: expect.stringContaining('Someone else') });
    expect((await seats('math', 1)).some((a) => a.tutorId === spare)).toBe(false);
    expect((await put(items, spare)).status).toBe(204);
    expect((await seats('math', 1)).every((a) => a.tutorId === spare)).toBe(true);
  });

  it('never puts a tutor at two tables in one slot', async () => {
    await present(spare);
    await present(spare, 6);
    const [m1] = await seats('math', 1);
    expect((await put([item(m1!)], spare)).status).toBe(204);
    // Slot 1 also has M2 and E4. Slot 2 has M4 and E1.
    for (const [subject, group] of [['math', 2], ['english', 4]] as const) {
      const [seat] = await seats(subject, group);
      expect(await put([item(seat!)], spare)).toMatchObject({ status: 409, error: expect.stringContaining('another table') });
    }
    expect((await put([item((await seats('math', 4))[0]!)], spare)).status).toBe(204);
    expect((await put([item((await seats('math', 2, 6))[0]!)], spare)).status).toBe(204); // the afternoon
    // Two groups at once in one request.
    await present(other);
    const both = [(await seats('math', 2))[0]!, (await seats('math', 3))[0]!].map(item);
    expect((await put(both, other)).status).toBe(409);
    expect((await board()).assignments.some((a) => a.tutorId === other)).toBe(false);
  });

  it('needs the tutor to be marked present for that half', async () => {
    const items = [item((await seats('math', 1))[0]!)];
    expect(await put(items, spare)).toMatchObject({ status: 409, error: expect.stringContaining('present') });
    await present(spare, 6);
    expect((await put(items, spare)).status).toBe(409);
    await present(spare);
    await api.db.exec(`UPDATE version_members SET removed_at = now() WHERE user_id = '${spare}'`);
    expect((await put(items, spare)).status).toBe(409);
    await api.db.exec(`UPDATE version_members SET removed_at = NULL WHERE user_id = '${spare}'`);
  });

  it('locks once the report is in', async () => {
    const [first] = await seats('math', 1);
    await present(spare);
    await api.db.exec(`INSERT INTO reports (id, session_id, tutee_id, subject, tutor_id, module_id, tier, lesson, finished, understanding, participation, ready, submitted_at)
      SELECT gen_random_uuid(), ${session}, '${first!.tuteeId}', 'math', '${first!.tutorId}', id, 'basic', 1, 0, 0, 0, 'yes', now() FROM modules WHERE version_id = ${version} LIMIT 1`);
    expect((await seats('math', 1)).find((a) => a.tuteeId === first!.tuteeId)?.hasReport).toBe(true);
    expect((await put([item(first!)], spare)).status).toBe(409);
    expect((await put([item(first!)], null)).status).toBe(409);
    // The database refuses too, even without the API's check.
    await expect(api.db.exec(`UPDATE assignments SET tutor_id = '${spare}' WHERE session_id = ${session} AND tutee_id = '${first!.tuteeId}' AND subject = 'math'`)).rejects.toMatchObject({ code: 'TPR02' });
  });

  it('is only for DEE and ERDA, in the current session, with valid requests', async () => {
    const items = [item((await seats('math', 1))[0]!)];
    await present(spare);
    for (const who of ['tutor', 'DLR deputy']) expect((await put(items, spare, who)).status).toBe(404);
    expect((await put(items, spare, 'DEE deputy', {}, { 'X-View': 'tutor' })).status).toBe(404);
    const old = (await one<{ id: number }>(`SELECT s.id FROM sessions s JOIN rounds r ON r.id = s.round_id WHERE r.version_id = ${version} AND s.number = 6`)).id;
    expect((await put(items, spare, 'DEE deputy', { sessionId: old })).status).toBe(409);
    expect((await put([], spare)).status).toBe(400);
    expect((await put([...items, ...items], spare)).status).toBe(400);
    expect((await put([{ ...items[0]!, tuteeId: crypto.randomUUID() }], spare)).status).toBe(409);
  });
});
