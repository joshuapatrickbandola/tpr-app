import { seed, STAFF, TUTEES, TUTORS } from '@tpr/db/testing';
import type { TuteeList, TuteeProfile } from '@tpr/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApi } from './helpers';

const TUTOR_VIEW = { 'X-View': 'tutor' };

let api: Awaited<ReturnType<typeof createTestApi>>;
let open: number;
let closed: number;
const cookies: Record<string, string> = {};

async function one<Row>(sql: string): Promise<Row> {
  return (await api.db.query<Row>(sql)).rows[0]!;
}
const as = (who: string, path: string, headers = {}, version = open) => api.get(`/v/${version}${path}`, cookies[who], headers);
const ids = async (res: Response | Promise<Response>) => ((await (await res).json()) as TuteeList).tutees.map((t) => t.id);

// Sample Tutor 2 teaches Math only. This is one of their tutees, and one they don't teach.
let mine: string;
const others = TUTEES[29]!.id;

beforeAll(async () => {
  api = await createTestApi();
  await seed(api.db);
  open = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'open'`)).id;
  closed = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'closed'`)).id;
  mine = (await one<{ tutee_id: string }>(`SELECT tutee_id FROM assignments WHERE tutor_id = '${TUTORS[1]!.id}' LIMIT 1`)).tutee_id;
  cookies.tutor = await api.signInAs(TUTORS[1]!.email);
  cookies.tutorInBoth = await api.signInAs(TUTORS[3]!.email);
  cookies.pastErda = await api.signInAs(TUTORS[0]!.email);
  cookies.unlisted = await api.signInAs('sample.unlisted@student.ateneo.edu');
  for (const s of STAFF) cookies[`${s.division} ${s.staff_kind}`] = await api.signInAs(s.email);
});
afterAll(() => api.db.close());

describe('a tutor', () => {
  it('sees only assigned tutees', async () => {
    const seen = await ids(as('tutor', '/tutees'));
    expect(seen).toContain(mine);
    expect(seen).toHaveLength(2);
    expect((await as('tutor', `/tutees/${others}`)).status).toBe(404);
  });

  it('sees the profile for the assigned subject only', async () => {
    const res = await as('tutor', `/tutees/${mine}`);
    const profile = (await res.json()) as { subjects: { subject: string }[] };
    expect(Object.keys(profile).sort()).toEqual(
      ['age', 'assignmentsAllowed', 'attendance', 'firstName', 'grade', 'hasPhoto', 'healthNote', 'id', 'lastName', 'reports', 'subjects'].sort(),
    );
    expect(profile.subjects.map((s) => s.subject)).toEqual(['math']);
    expect(profile.subjects[0]).toMatchObject({
      group: expect.any(Number),
      tier: expect.any(String),
      lesson: expect.any(Number),
      moduleTitle: expect.any(String),
    });
  });

  it('sees which session and subjects the list is for', async () => {
    const list = (await (await as('tutor', '/tutees')).json()) as TuteeList;
    expect(list.session).toEqual(expect.any(Number));
    expect(list.tutees.map((t) => t.subjects)).toEqual([['math'], ['math']]);
  });

  it("sees the current session's attendance, and not another session's", async () => {
    const attendance = async () => ((await (await as('tutor', `/tutees/${mine}`)).json()) as TuteeProfile).attendance!;
    await api.db.exec('DELETE FROM tutee_attendance');
    const { session, status } = await attendance();
    expect(status).toBeNull();
    const mark = (which: string, presence: string) =>
      api.db.exec(`INSERT INTO tutee_attendance (session_id, tutee_id, status, marked_by)
                   SELECT s.id, '${mine}', '${presence}', '${STAFF[0]!.id}' FROM sessions s JOIN rounds r ON r.id = s.round_id
                   WHERE r.version_id = ${open} AND s.number ${which} ${session}`);
    await mark('<>', 'present');
    expect(await attendance()).toEqual({ session, status: null });
    await mark('=', 'absent');
    expect(await attendance()).toEqual({ session, status: 'absent' });
  });

  it('cannot open private details, even for an assigned tutee', async () => {
    expect((await as('tutor', `/tutees/${mine}/private`)).status).toBe(404);
  });

  it('loses a tutee who is assigned to someone else in the current session', async () => {
    const current = `(SELECT s.id FROM sessions s JOIN rounds r ON r.id = s.round_id WHERE r.version_id = ${open}
                      ORDER BY s.extended_until < now(), CASE WHEN s.extended_until >= now() THEN s.held_on END, s.held_on DESC LIMIT 1)`;
    const give = (tutor: string) =>
      api.db.exec(`UPDATE assignments SET tutor_id = '${tutor}' WHERE tutee_id = '${mine}' AND subject = 'math' AND session_id = ${current}`);
    await give(TUTORS[80]!.id);
    expect((await as('tutor', `/tutees/${mine}`)).status).toBe(404); // still theirs in other sessions
    await give(TUTORS[1]!.id);
    expect((await as('tutor', `/tutees/${mine}`)).status).toBe(200);
  });
});

describe('DEE', () => {
  it.each(['DEE deputy', 'DEE pool'])('%s sees every tutee and both subjects', async (who) => {
    expect(await ids(as(who, '/tutees'))).toHaveLength(60);
    const profile = (await (await as(who, `/tutees/${others}`)).json()) as { subjects: unknown[] };
    expect(profile.subjects).toHaveLength(2);
  });

  it.each(['DEE deputy', 'DEE pool'])('%s gets private details with no address field at all', async (who) => {
    const res = await as(who, `/tutees/${mine}/private`);
    expect(res.status).toBe(200);
    expect(Object.keys((await res.json()) as object).sort()).toEqual(['parentContact', 'parentName', 'preferredHospital']);
  });
});

describe('ERDA', () => {
  it.each(['ERDA deputy', 'ERDA pool'])('%s sees every tutee and the address', async (who) => {
    expect(await ids(as(who, '/tutees'))).toHaveLength(60);
    expect(await (await as(who, `/tutees/${mine}/private`)).json()).toMatchObject({
      address: expect.stringContaining('Sample Street'),
      parentName: expect.any(String),
    });
  });
});

describe('DLR', () => {
  it.each(['DLR deputy', 'DLR pool'])('%s sees no tutees', async (who) => {
    expect(await ids(as(who, '/tutees'))).toEqual([]);
    expect((await as(who, `/tutees/${mine}`)).status).toBe(404);
    expect((await as(who, `/tutees/${mine}/private`)).status).toBe(404);
  });
});

describe('tutor view', () => {
  it.each(['ERDA deputy', 'DEE deputy', 'DLR deputy'])('gives the %s tutor access only', async (who) => {
    expect(await ids(as(who, '/tutees', TUTOR_VIEW))).toEqual([]); // they teach no one
    expect((await as(who, `/tutees/${mine}`, TUTOR_VIEW)).status).toBe(404);
    expect((await as(who, `/tutees/${mine}/private`, TUTOR_VIEW)).status).toBe(404);
  });
});

describe('the log', () => {
  it('records who opened private details, without the details, and skips refused tries', async () => {
    await api.db.exec('DELETE FROM audit_log');
    await as('DEE deputy', `/tutees/${mine}/private`);
    await as('tutor', `/tutees/${mine}/private`);
    await as('ERDA deputy', '/tutees/00000000-0000-4000-8000-00000000dead/private');
    const { rows } = await api.db.query('SELECT version_id, user_id, action, entity, entity_id FROM audit_log');
    expect(rows).toEqual([
      {
        version_id: open,
        user_id: STAFF.find((s) => s.division === 'DEE' && s.staff_kind === 'deputy')!.id,
        action: 'open_private_details',
        entity: 'tutee',
        entity_id: mine,
      },
    ]);
  });
});

describe('versions', () => {
  it('hides everything from someone who is signed out or not on the list', async () => {
    expect((await api.get(`/v/${open}/tutees`)).status).toBe(401);
    for (const path of ['/tutees', `/tutees/${mine}`, `/tutees/${mine}/private`]) {
      expect((await as('unlisted', path)).status).toBe(404);
    }
  });

  it('refuses another version when a tutor changes the URL', async () => {
    expect((await as('tutorInBoth', '/tutees', {}, open)).status).toBe(200);
    expect((await as('tutorInBoth', '/tutees', {}, closed)).status).toBe(404);
    expect((await as('tutor', '/tutees', {}, 999)).status).toBe(404);
  });

  it('opens a closed version for the current ERDA deputy only', async () => {
    expect(await ids(as('ERDA deputy', '/tutees', {}, closed))).toHaveLength(30);
    expect((await as('ERDA deputy', '/tutees', TUTOR_VIEW, closed)).status).toBe(404);
    for (const who of ['ERDA pool', 'DEE deputy', 'pastErda']) {
      expect((await as(who, '/tutees', {}, closed)).status).toBe(404);
    }
  });

  it('refuses a tutee who is not in that version', async () => {
    // Grade 5 this term, so they weren't in last term's version.
    expect((await as('ERDA deputy', `/tutees/${TUTEES[0]!.id}`, {}, closed)).status).toBe(404);
    expect((await as('ERDA deputy', `/tutees/${TUTEES[0]!.id}/private`, {}, closed)).status).toBe(404);
  });

  it('refuses an ID that is not an ID', async () => {
    expect((await as('ERDA deputy', '/tutees/1')).status).toBe(404);
    expect((await api.get('/v/abc/tutees', cookies['ERDA deputy'])).status).toBe(404);
  });
});
