import { seed, setDay, STAFF, TUTEES, TUTORS } from '@tpr/db/testing';
import { deletedSchema, deletingSchema, meSchema, syncResponseSchema } from '@tpr/shared';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { addOldTerms } from '../speed/history';
import { bucket, createTestApi, env } from './helpers';

const DEPUTY = STAFF.find((s) => s.division === 'ERDA' && s.staff_kind === 'deputy')!;
const RETURNING = TUTEES[0]!.id;
const GONE_PERSON = '00000000-0000-4000-8000-0000000000aa';
let api: Awaited<ReturnType<typeof createTestApi>>;
let open: number;
let old: number;
let before: Record<string, unknown[]>;
const who: Record<string, string> = {};

const rows = async <Row>(sql: string) => (await api.db.query<Row>(sql)).rows;
const one = async <Row>(sql: string) => (await rows<Row>(sql))[0]!;
const count = async (from: string) => (await one<{ n: number }>(`SELECT count(*)::int AS n FROM ${from}`)).n;
const remove = (v = old, as = 'deputy') => api.post(`/v/${v}/delete`, {}, who[as]);
const look = (v = old, as = 'deputy') => api.get(`/v/${v}/deleting`, who[as]);
/** Every row of every table, except the log, logins and sent-entry records. */
async function everything() {
  const tables = await rows<{ t: string }>(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    AND table_name NOT IN ('audit_log', 'logins', 'mutations') ORDER BY 1`);
  const all: Record<string, unknown[]> = {};
  for (const { t } of tables) all[t] = await rows(`SELECT * FROM ${t} ORDER BY ${t}::text`);
  return all;
}

beforeAll(async () => {
  api = await createTestApi();
  await seed(api.db);
  await setDay(api.db, 'saturday');
  open = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'open'`)).id;
  for (const s of STAFF) who[s.division === 'ERDA' ? s.staff_kind : s.division] = await api.signInAs(s.email);
  who.tutor = await api.signInAs(TUTORS[1]!.email);
  const module = await one<{ id: number }>(`SELECT id FROM modules WHERE version_id = ${open} LIMIT 1`);
  await api.db.exec(`INSERT INTO module_files (module_id, kind, file_key, version) VALUES (${module.id}, 'tutor_copy', 'modules/shared.pdf', 1);
    UPDATE tutees SET photo_key = 'photos/returning', photo_consent = true WHERE id = '${RETURNING}';
    INSERT INTO users (id, email, full_name) VALUES ('${GONE_PERSON}', 'sample.gone@student.ateneo.edu', 'Sample Gone')`);
  before = await everything();

  // A closed term with something in every table, and one tutee who is still in the program.
  await addOldTerms(api.db, open, 1);
  old = (await one<{ id: number }>('SELECT max(id) AS id FROM versions')).id;
  await api.db.exec(`
    CREATE TEMP TABLE x AS SELECT s.id AS session_id, a.tutee_id, a.subject, a.tutor_id, r.id AS round_id, (SELECT min(id) FROM modules WHERE version_id = ${old}) AS module_id
      FROM rounds r JOIN sessions s ON s.round_id = r.id AND s.number = 1 JOIN assignments a ON a.session_id = s.id WHERE r.version_id = ${old} LIMIT 1;
    INSERT INTO enrollments (version_id, tutee_id, grade, left_at) VALUES (${old}, '${RETURNING}', 5, now());
    INSERT INTO placements (version_id, tutee_id, subject, tier, lesson) VALUES (${old}, '${RETURNING}', 'math', 'basic', 1);
    UPDATE tutees SET photo_key = 'photos/' || id, photo_consent = true, health_note = 'Sample' WHERE id = (SELECT tutee_id FROM x);
    INSERT INTO tutee_private (tutee_id, parent_name) SELECT tutee_id, 'Sample Parent' FROM x;
    INSERT INTO version_members (version_id, user_id, joined_at) VALUES (${old}, '${GONE_PERSON}', now());
    UPDATE users SET contact_number = '0900 555 0999', facebook_url = 'https://example.com', emergency_name = 'Sample', emergency_contact = '0900 555 0998' WHERE id = '${GONE_PERSON}';
    INSERT INTO held_reports (version_id, session_id, tutee_id, subject, tutor_id, answers, submitted_at)
      SELECT ${old}, session_id, tutee_id, subject, tutor_id, '{}', now() FROM x;
    WITH a AS (INSERT INTO assessments (version_id, tutee_id, subject, to_tier, recorded_by) SELECT ${old}, tutee_id, subject, 'basic', tutor_id FROM x RETURNING id, tutee_id, subject)
      INSERT INTO placements (version_id, tutee_id, subject, tier, lesson, assessment_id, refresher_module_id) SELECT ${old}, a.tutee_id, a.subject, 'basic', 1, a.id, x.module_id FROM a, x;
    INSERT INTO comments (id, version_id, author_id, about, body, tutee_id, session_id, module_id) SELECT gen_random_uuid(), ${old}, tutor_id, 'tutee', 'Sample', tutee_id, session_id, module_id FROM x;
    INSERT INTO join_requests (version_id, user_id, asked_role) SELECT ${old}, tutor_id, 'tutor' FROM x;
    INSERT INTO module_files (module_id, kind, file_key, version) SELECT module_id, 'tutor_copy', 'modules/shared.pdf', 1 FROM x UNION ALL SELECT module_id, 'student_copy', 'modules/old.pdf', 1 FROM x;
    UPDATE versions SET copied_from = ${old} WHERE id = ${open}; DROP TABLE x;`);
  for (const { key } of await rows<{ key: string }>(`SELECT photo_key AS key FROM tutees WHERE photo_key IS NOT NULL UNION SELECT file_key FROM module_files`)) bucket.set(key, new ArrayBuffer(1));
});
afterAll(() => api.db.close());

it('is only for the ERDA deputy, and only for closed versions', async () => {
  const now = await everything();
  for (const as of ['pool', 'DEE', 'DLR', 'tutor']) {
    expect((await look(old, as)).status).toBe(404);
    expect((await remove(old, as)).status).toBe(404);
  }
  expect((await api.post(`/v/${old}/delete`, {}, who.deputy, { 'X-View': 'tutor' })).status).toBe(404);
  expect((await look(open)).status).toBe(404);
  expect((await remove(open)).status).toBe(409);
  expect((await api.app.request(`/api/v/${old}/draft`, { method: 'DELETE', headers: { cookie: who.deputy! } }, env)).status).toBe(404);
  expect(await everything()).toEqual(now);
});

it('says what goes before anything is deleted', async () => {
  expect(deletingSchema.parse(await (await look()).json())).toEqual({
    closedOn: expect.stringMatching(/^\d{4}-\d\d-\d\d$/),
    reports: 60 * 2 * 16 + 1,
    comments: (await count(`comments WHERE version_id = ${old}`)) + (await count(`module_feedback f JOIN rounds r ON r.id = f.round_id WHERE r.version_id = ${old}`)),
    tuteesGone: 60,
    tuteesStay: 1,
  });
});

it('deletes everything of that version, and changes nothing else', async () => {
  expect(bucket.size).toBe(4);
  const filled = await everything();
  // Otherwise a table could be missed below without anyone noticing.
  expect(Object.keys(before).filter((table) => filled[table]!.length <= before[table]!.length)).toEqual(['join_tries']);
  const users = filled.users!;
  const res = await remove();
  expect(res.status).toBe(200);
  expect(deletedSchema.parse(await res.json())).toEqual({ filesLeft: 0 });

  const { users: usersAfter, ...after } = await everything();
  const { users: _, ...expected } = before;
  for (const table of Object.keys(expected)) expect(after[table], table).toEqual(expected[table]);
  expect([...bucket.keys()].sort()).toEqual(['modules/shared.pdf', 'photos/returning']);

  // Nobody's account goes. Only someone in no other version loses their contact details.
  expect(usersAfter).toHaveLength(users.length);
  expect(usersAfter).toEqual(expect.arrayContaining(before.users!));
  expect(before.users).toContainEqual(expect.objectContaining({ id: DEPUTY.id, contact_number: expect.any(String) }));

  expect(await count(`audit_log WHERE action = 'delete_version' AND entity_id = '${old}' AND user_id = '${DEPUTY.id}'`)).toBe(1);
  expect(await count(`audit_log WHERE version_id = ${old}`)).toBe(0);
  expect((await remove()).status).toBe(404);
  const { versions } = meSchema.parse(await (await api.get('/me', who.deputy)).json());
  expect(versions.some((v) => v.id === old)).toBe(false);
});

it('turns away late work for a deleted version, without failing', async () => {
  const body = { account: TUTORS[1]!.email, sentAt: new Date().toISOString(), entries: [{ mutationId: crypto.randomUUID(), kind: 'comment', comment: {} }] };
  expect((await api.post(`/v/${old}/sync`, body, who.tutor)).status).toBe(404); // the phone stops trying
  expect(syncResponseSchema.parse(await (await api.post(`/v/${open}/sync`, body, who.tutor)).json()).results).toHaveLength(1);
});

it('says when a stored file stays behind, and remembers which', async () => {
  const closed = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'closed'`)).id;
  await api.db.exec(`INSERT INTO module_files (module_id, kind, file_key, version) SELECT min(id), 'student_copy', 'modules/stuck.pdf', 1 FROM modules WHERE version_id = ${closed}`);
  const deleting = vi.spyOn(env.FILES, 'delete').mockRejectedValue(new Error('no'));
  expect(deletedSchema.parse(await (await remove(closed)).json())).toEqual({ filesLeft: 1 });
  deleting.mockRestore();
  expect(await one(`SELECT entity_id FROM audit_log WHERE action = 'file_not_deleted'`)).toEqual({ entity_id: 'modules/stuck.pdf' });
  expect(await count('tutees')).toBe(TUTEES.length); // that term's tutees are all in the open one
});
