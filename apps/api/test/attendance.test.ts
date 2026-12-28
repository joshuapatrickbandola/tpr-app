import { seed, setDay, STAFF, TUTEES, TUTORS } from '@tpr/db/testing';
import { boardSchema, syncResponseSchema, type MarkTutee, type MarkTutor } from '@tpr/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApi } from './helpers';

let api: Awaited<ReturnType<typeof createTestApi>>;
let version: number;
let closed: number;
let session: number;
const tutee = TUTEES[0]!.id;
const people: Record<string, { email: string; name: string; cookie: string }> = {};

const one = async <Row>(sql: string) => (await api.db.query<Row>(sql)).rows[0]!;
const getBoard = (who: string, headers = {}, v = version) => api.get(`/v/${v}/board`, people[who]!.cookie, headers);
const board = async () => boardSchema.parse(await (await getBoard('DEE deputy')).json());
const row = async () => (await board()).tutees.find((t) => t.id === tutee)!;

async function mark(who: string, status: 'present' | 'absent', baseVersion: number, changes: Partial<MarkTutee> = {}, mutationId = crypto.randomUUID()) {
  const now = new Date().toISOString();
  const entry = { mutationId, kind: 'attendance', mark: { sessionId: session, tuteeId: tutee, status, baseVersion, markedAt: now, ...changes } };
  const { email, cookie } = people[who]!;
  const res = await api.post(`/v/${version}/sync`, { account: email, sentAt: now, entries: [entry] }, cookie);
  return syncResponseSchema.parse(await res.json()).results[0]!.outcome;
}

beforeAll(async () => {
  api = await createTestApi();
  await seed(api.db);
  await setDay(api.db, 'saturday');
  version = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'open'`)).id;
  closed = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'closed'`)).id;
  const add = async (who: string, email: string, name: string) => (people[who] = { email, name, cookie: await api.signInAs(email) });
  for (const s of STAFF) await add(`${s.division} ${s.staff_kind}`, s.email, s.full_name);
  await add('tutor', TUTORS[1]!.email, TUTORS[1]!.full_name);
  await api.db.exec('UPDATE version_members SET joined_at = now() WHERE joined_at IS NULL');
  session = (await board()).session!.id;
});
beforeEach(() => api.db.exec('DELETE FROM tutee_attendance; DELETE FROM tutor_attendance'));
afterAll(() => api.db.close());

describe('the board', () => {
  it('lists every tutee with both groups, for DEE and ERDA only', async () => {
    const { session: current, tutees } = await board();
    expect(current?.number).toBe(7);
    expect(tutees).toHaveLength(60);
    expect(tutees[0]).toMatchObject({ math: expect.any(Number), english: expect.any(Number), status: null, version: 0, conflict: null });
    for (const who of ['DEE pool', 'ERDA deputy', 'ERDA pool']) expect((await getBoard(who)).status).toBe(200);
    for (const who of ['DLR deputy', 'DLR pool', 'tutor']) expect((await getBoard(who)).status).toBe(404);
    expect((await getBoard('DEE deputy', { 'X-View': 'tutor' })).status).toBe(404);
    expect((await getBoard('ERDA deputy', {}, closed)).status).toBe(404);
  });

  it('sends names and groups only, with no health or family details', async () => {
    const res = (await (await getBoard('ERDA deputy')).json()) as { tutees: object[]; tutors: object[] };
    expect(Object.keys(res.tutors[0]!).sort()).toEqual(['assigned', 'id', 'marks', 'name']);
    expect(Object.keys(res.tutees[0]!).sort()).toEqual(
      ['conflict', 'english', 'englishTier', 'firstName', 'grade', 'id', 'lastName', 'math', 'mathTier', 'status', 'version'].sort(),
    );
  });
});

describe('marking a tutee', () => {
  it('saves a mark, and a change by anyone who saw it', async () => {
    expect(await mark('DEE deputy', 'present', 0)).toEqual({ status: 'saved', version: 1 });
    expect(await mark('ERDA pool', 'absent', 1)).toEqual({ status: 'saved', version: 2 });
    expect(await row()).toMatchObject({ status: 'absent', version: 2, conflict: null });
  });

  it('keeps both answers when two people disagree without seeing each other, and uses the first', async () => {
    await mark('DEE deputy', 'present', 0);
    expect(await mark('DEE pool', 'absent', 0)).toEqual({ status: 'saved', version: 0 });
    expect(await row()).toMatchObject({
      status: 'present',
      version: 2,
      conflict: { firstBy: people['DEE deputy']!.name, secondBy: people['DEE pool']!.name },
    });
    // A third person who also hasn't seen it changes nothing.
    await mark('ERDA deputy', 'absent', 0);
    expect(await row()).toMatchObject({ status: 'present', version: 2, conflict: { secondBy: people['DEE pool']!.name } });
  });

  it('lets anyone who sees the disagreement settle it, either way', async () => {
    for (const answer of ['present', 'absent'] as const) {
      await api.db.exec('DELETE FROM tutee_attendance');
      await mark('DEE deputy', 'present', 0);
      await mark('DEE pool', 'absent', 0);
      await mark('ERDA pool', answer, 2);
      expect(await row()).toMatchObject({ status: answer, version: 3, conflict: null });
    }
  });

  it('is not a disagreement when both say the same, or one person changes their own', async () => {
    await mark('DEE deputy', 'present', 0);
    expect(await mark('DEE pool', 'present', 0)).toEqual({ status: 'saved', version: 1 });
    await mark('DEE deputy', 'absent', 0); // from their other phone
    expect(await row()).toMatchObject({ status: 'absent', version: 2, conflict: null });
  });

  it('saves a retry only once', async () => {
    const id = crypto.randomUUID();
    await mark('DEE deputy', 'present', 0, {}, id);
    await mark('DEE deputy', 'absent', 1);
    expect(await mark('DEE deputy', 'present', 0, {}, id)).toEqual({ status: 'saved', version: 1 });
    expect((await row()).status).toBe('absent');
  });

  it('is refused for tutors, DLR, other versions and unknown sessions', async () => {
    for (const who of ['tutor', 'DLR deputy']) expect((await mark(who, 'present', 0)).status).toBe('refused');
    expect((await mark('DEE deputy', 'present', 0, { tuteeId: crypto.randomUUID() })).status).toBe('refused');
    const other = (await one<{ id: number }>(`SELECT s.id FROM sessions s JOIN rounds r ON r.id = s.round_id WHERE r.version_id = ${closed} LIMIT 1`)).id;
    expect((await mark('DEE deputy', 'present', 0, { sessionId: other })).status).toBe('refused');
    expect((await mark('DEE deputy', 'maybe' as 'present', 0)).status).toBe('refused');
    expect(await one('SELECT count(*)::int AS n FROM tutee_attendance')).toEqual({ n: 0 });
  });

  it('accepts a mark made before the person was removed, but not after', async () => {
    const where = `WHERE user_id = '${STAFF.find((s) => s.division === 'DEE' && s.staff_kind === 'pool')!.id}'`;
    await api.db.exec(`UPDATE version_members SET removed_at = now() - interval '1 hour' ${where}`);
    expect((await mark('DEE pool', 'present', 0)).status).toBe('refused');
    const before = new Date(Date.now() - 2 * 3_600_000).toISOString();
    expect((await mark('DEE pool', 'present', 0, { markedAt: before })).status).toBe('saved');
    await api.db.exec(`UPDATE version_members SET removed_at = NULL ${where}`);
  });
});

describe('marking a tutor', () => {
  const tutor = TUTORS[5]!.id;
  const find = async (id = tutor) => (await board()).tutors.find((t) => t.id === id)!;

  async function markTutor(who: string, status: 'present' | 'absent', baseVersion: number, changes: Partial<MarkTutor> = {}, mutationId = crypto.randomUUID()) {
    const now = new Date().toISOString();
    const entry = {
      mutationId,
      kind: 'tutorAttendance',
      mark: { sessionId: session, tutorId: tutor, grade: 5, status, baseVersion, markedAt: now, ...changes },
    };
    const { email, cookie } = people[who]!;
    const res = await api.post(`/v/${version}/sync`, { account: email, sentAt: now, entries: [entry] }, cookie);
    return syncResponseSchema.parse(await res.json()).results[0]!.outcome;
  }

  it('lists tutors and staff with the halves they are assigned in', async () => {
    const { tutors } = await board();
    expect(tutors).toHaveLength(TUTORS.length + STAFF.length);
    const { rows } = await api.db.query<{ id: string; grade: number }>(
      `SELECT DISTINCT a.tutor_id AS id, g.grade FROM assignments a JOIN groups g ON g.id = a.group_id WHERE a.session_id = ${session}`,
    );
    expect(tutors.flatMap((t) => t.assigned.map((grade) => `${t.id} ${grade}`)).sort()).toEqual(rows.map((r) => `${r.id} ${r.grade}`).sort());
  });

  it('marks each half on its own', async () => {
    expect(await markTutor('DEE deputy', 'present', 0)).toEqual({ status: 'saved', version: 1 });
    expect((await find()).marks).toEqual([{ grade: 5, status: 'present', version: 1 }]);
    await markTutor('ERDA pool', 'absent', 1);
    await markTutor('ERDA pool', 'present', 0, { grade: 6 });
    expect((await find()).marks.sort((a, b) => a.grade - b.grade)).toEqual([
      { grade: 5, status: 'absent', version: 2 },
      { grade: 6, status: 'present', version: 1 },
    ]);
  });

  it("keeps the newest answer when someone who hadn't seen it says otherwise, and tells them", async () => {
    await markTutor('DEE deputy', 'present', 0);
    await markTutor('DEE deputy', 'absent', 1);
    expect(await markTutor('DEE pool', 'present', 1)).toMatchObject({ status: 'conflict', error: expect.stringContaining('absent') });
    expect(await markTutor('DEE pool', 'absent', 0)).toEqual({ status: 'saved', version: 2 }); // they agree
    expect((await find()).marks).toEqual([{ grade: 5, status: 'absent', version: 2 }]);
    expect(await markTutor('DEE pool', 'present', 2)).toEqual({ status: 'saved', version: 3 });
  });

  it('saves a retry only once', async () => {
    const id = crypto.randomUUID();
    await markTutor('DEE deputy', 'present', 0, {}, id);
    await markTutor('DEE deputy', 'absent', 1);
    expect(await markTutor('DEE deputy', 'present', 0, {}, id)).toEqual({ status: 'saved', version: 1 });
    expect((await find()).marks[0]!.status).toBe('absent');
  });

  it('is refused for tutors, DLR, people outside the version, and halves that do not exist', async () => {
    for (const who of ['tutor', 'DLR deputy']) expect((await markTutor(who, 'present', 0)).status).toBe('refused');
    expect((await markTutor('DEE deputy', 'present', 0, { tutorId: crypto.randomUUID() })).status).toBe('refused');
    expect((await markTutor('DEE deputy', 'present', 0, { grade: 7 as 5 })).status).toBe('refused');
    expect((await markTutor('DEE deputy', 'present', 0, { sessionId: 99999 })).status).toBe('refused');
    await api.db.exec(`UPDATE version_members SET removed_at = now() WHERE user_id = '${tutor}' AND version_id = ${version}`);
    expect((await markTutor('DEE deputy', 'present', 0)).status).toBe('refused');
    expect(await find()).toBeUndefined();
    await api.db.exec(`UPDATE version_members SET removed_at = NULL WHERE user_id = '${tutor}' AND version_id = ${version}`);
  });
});
