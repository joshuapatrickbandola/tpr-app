import { CLOSED_VERSION, OPEN_VERSION, seed, setRole, STAFF, TUTORS } from '@tpr/db/testing';
import { meSchema } from '@tpr/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApi } from './helpers';

const CODE = '7K4M-92QX';
const ME = 'sample.me@student.ateneo.edu';

let api: Awaited<ReturnType<typeof createTestApi>>;
const me = async (cookie: string) => meSchema.parse(await (await api.get('/me', cookie)).json());

beforeAll(async () => {
  api = await createTestApi();
  await seed(api.db);
});
beforeEach(() => api.db.exec(`DELETE FROM join_tries; DELETE FROM join_requests; UPDATE versions SET code_active = true WHERE status = 'open'`));
afterAll(() => api.db.close());

describe('joining with a code', () => {
  it.each([
    ['tutor', null, null],
    ['erda-deputy', 'ERDA', 'deputy'],
    ['erda-pool', 'ERDA', 'pool'],
    ['dee-deputy', 'DEE', 'deputy'],
    ['dee-pool', 'DEE', 'pool'],
    ['dlr-deputy', 'DLR', 'deputy'],
    ['dlr-pool', 'DLR', 'pool'],
  ])('lets a listed %s in with the role ERDA gave', async (role, division, staffKind) => {
    await setRole(api.db, ME, 'none');
    await setRole(api.db, ME, role);
    const cookie = await api.signInAs(ME);
    expect((await me(cookie)).versions).toEqual([]); // not before typing the code

    const res = await api.post('/join', { code: CODE.toLowerCase() }, cookie);
    expect(await res.json()).toEqual({ result: 'in', versionName: OPEN_VERSION });
    expect((await me(cookie)).versions[0]).toMatchObject({ name: OPEN_VERSION, division, staffKind, readOnly: false });
  });

  it('gives an unlisted account the version name and nothing else', async () => {
    await setRole(api.db, ME, 'none');
    const cookie = await api.signInAs(ME);
    const res = await api.post('/join', { code: CODE }, cookie);
    expect(await res.json()).toEqual({ result: 'not_listed', versionName: OPEN_VERSION });
    expect(await me(cookie)).toMatchObject({ versions: [], waiting: [] });
  });

  it('treats someone ERDA removed as unlisted', async () => {
    await setRole(api.db, ME, 'tutor');
    const cookie = await api.signInAs(ME);
    await api.post('/join', { code: CODE }, cookie);
    await api.db.exec(`UPDATE version_members SET removed_at = now() WHERE user_id = (SELECT id FROM users WHERE email = '${ME}')`);
    expect((await me(cookie)).versions).toEqual([]);
    expect(await (await api.post('/join', { code: CODE }, cookie)).json()).toMatchObject({ result: 'not_listed' });
  });

  it('needs a sign-in', async () => {
    expect((await api.post('/join', { code: CODE })).status).toBe(401);
    expect((await api.post('/join/requests', { code: CODE, role: 'tutor' })).status).toBe(401);
  });
});

describe('asking to join', () => {
  it('saves one waiting request and still shows nothing', async () => {
    await setRole(api.db, ME, 'none');
    const cookie = await api.signInAs(ME);
    for (const role of ['tutor', 'pool']) {
      expect((await api.post('/join/requests', { code: CODE, role }, cookie)).status).toBe(200);
    }
    expect((await api.db.query('SELECT asked_role, status FROM join_requests')).rows).toEqual([
      { asked_role: 'pool', status: 'waiting' },
    ]);
    expect(await me(cookie)).toMatchObject({ versions: [], waiting: [OPEN_VERSION] });
  });

  it('refuses a wrong code or an unknown role', async () => {
    const cookie = await api.signInAs(ME);
    expect((await api.post('/join/requests', { code: 'AAAA-AAAA', role: 'tutor' }, cookie)).status).toBe(404);
    expect((await api.post('/join/requests', { code: CODE, role: 'admin' }, cookie)).status).toBe(400);
    expect((await api.db.query('SELECT FROM join_requests')).rows).toEqual([]);
  });
});

describe('a joining link', () => {
  const open = (code: string, headers = {}) => api.post('/join/invitation', { code }, '', headers);

  it("shows only the version's name before signing in", async () => {
    const res = await open(CODE);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ versionName: OPEN_VERSION });
    expect((await api.db.query('SELECT FROM join_tries')).rows).toEqual([]);
  });

  it('gives the same answer for every code that does not work', async () => {
    const wrong = await open('AAAA-AAAA');
    expect(wrong.status).toBe(404);
    await api.db.exec(`UPDATE versions SET code_active = false`);
    expect(await (await open(CODE)).json()).toEqual(await wrong.json());
  });

  it('counts wrong codes for the address', async () => {
    const from = { 'CF-Connecting-IP': '192.0.2.9' };
    await api.db.exec(`INSERT INTO join_tries (address) SELECT '192.0.2.9' FROM generate_series(1, 99)`);
    expect((await open('AAAA-AAAA', from)).status).toBe(404);
    expect((await open(CODE, from)).status).toBe(429);
    expect((await open(CODE, { 'CF-Connecting-IP': '192.0.2.10' })).status).toBe(200);
  });
});

describe('wrong codes', () => {
  it('gives the same answer for wrong, badly typed and switched-off codes', async () => {
    const cookie = await api.signInAs(ME);
    const answer = async (code: string) => {
      const res = await api.post('/join', { code }, cookie);
      return [res.status, await res.json()];
    };
    const wrong = await answer('AAAA-AAAA');
    expect(wrong[0]).toBe(404);
    expect(await answer('0')).toEqual(wrong);
    await api.db.exec(`UPDATE versions SET code_active = false`);
    expect(await answer(CODE)).toEqual(wrong);
  });

  it('stops a person after 10 wrong tries, even with the right code', async () => {
    const cookie = await api.signInAs(ME);
    for (let i = 0; i < 10; i++) expect((await api.post('/join', { code: 'AAAA-AAAA' }, cookie)).status).toBe(404);
    expect((await api.post('/join', { code: CODE }, cookie)).status).toBe(429);
    const someoneElse = await api.signInAs(TUTORS[9]!.email);
    expect((await api.post('/join', { code: CODE }, someoneElse)).status).toBe(200);

    await api.db.exec(`UPDATE join_tries SET tried_at = now() - interval '16 minutes'`);
    expect((await api.post('/join', { code: CODE }, cookie)).status).toBe(200);
  });

  it('stops an address after 100 wrong tries', async () => {
    const cookie = await api.signInAs(ME);
    await api.db.exec(`INSERT INTO join_tries (user_id, address) SELECT '${TUTORS[0]!.id}', '192.0.2.1' FROM generate_series(1, 100)`);
    const from = (address: string) => api.post('/join', { code: CODE }, cookie, { 'CF-Connecting-IP': address });
    expect((await from('192.0.2.1')).status).toBe(429);
    expect((await from('192.0.2.2')).status).toBe(200);
  });
});

describe('versions in GET /me', () => {
  const names = async (email: string) =>
    (await me(await api.signInAs(email))).versions.map((v) => [v.name, v.division, v.readOnly]);

  it('shows the closed version, read-only, to the current ERDA deputy but not the pool', async () => {
    const staff = (division: string, kind: string) => STAFF.find((s) => s.division === division && s.staff_kind === kind)!.email;
    expect(await names(staff('ERDA', 'deputy'))).toEqual([
      [OPEN_VERSION, 'ERDA', false],
      [CLOSED_VERSION, 'ERDA', true],
    ]);
    expect(await names(staff('ERDA', 'pool'))).toEqual([[OPEN_VERSION, 'ERDA', false]]);
    expect(await names(staff('DEE', 'deputy'))).toEqual([[OPEN_VERSION, 'DEE', false]]);
  });

  it('uses the role from each version', async () => {
    // Tutor 1 was last term's ERDA deputy, and can't read that version now. Tutor 4 was a tutor in both.
    expect(await names(TUTORS[0]!.email)).toEqual([[OPEN_VERSION, null, false]]);
    expect(await names(TUTORS[3]!.email)).toEqual([[OPEN_VERSION, null, false]]);
  });
});
