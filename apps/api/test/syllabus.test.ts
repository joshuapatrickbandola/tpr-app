import { seed, setDay, STAFF, TUTORS } from '@tpr/db/testing';
import { syllabusSchema } from '@tpr/shared';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { createTestApi, env } from './helpers';

let api: Awaited<ReturnType<typeof createTestApi>>;
let version: number;
let dlr: string;
let session: number;

const one = async <Row>(sql: string) => (await api.db.query<Row>(sql)).rows[0]!;
const raw = async (who = dlr) => (await api.get(`/v/${version}/modules`, who)).text();
const load = async () => syllabusSchema.parse(JSON.parse(await raw()));
const number = async (n: number) => (await load()).modules.find((m) => m.subject === 'math' && m.number === n)!;

/** Sends Math reports on module 1 for this many tutees, from the sample assignments. */
async function report(tutees: number) {
  await api.db.exec(`WITH r AS (
      INSERT INTO reports (id, session_id, tutee_id, subject, tutor_id, module_id, tier, lesson, finished, understanding, participation, ready, notes, submitted_at)
      SELECT gen_random_uuid(), session_id, tutee_id, subject, tutor_id, (SELECT id FROM modules WHERE version_id = ${version} AND subject = 'math' AND number = 1),
             'foundational', 1, CASE WHEN row_number() OVER (ORDER BY tutee_id) = 1 THEN 0 ELSE 2 END, 1, 0, 'no', 'Secret note.', now()
      FROM assignments WHERE session_id = ${session} AND subject = 'math' ORDER BY tutee_id LIMIT ${tutees} RETURNING id)
    INSERT INTO report_options (report_id, option_id)
    SELECT r.id, o.id FROM r, form_options o WHERE o.version_id = ${version} AND o.label = 'Basic number facts'`);
}

beforeAll(async () => {
  api = await createTestApi();
  await seed(api.db);
  version = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'open'`)).id;
  session = (await one<{ id: number }>(`SELECT s.id FROM sessions s JOIN rounds r ON r.id = s.round_id WHERE r.version_id = ${version} AND s.number = 7`)).id;
  await api.db.exec('UPDATE version_members SET joined_at = now() WHERE joined_at IS NULL');
  dlr = await api.signInAs(STAFF.find((s) => s.division === 'DLR')!.email);
});
beforeEach(async () => {
  await api.db.exec('DELETE FROM module_feedback; DELETE FROM reports');
  await setDay(api.db, 'saturday');
});
afterAll(() => api.db.close());

it('lists the syllabus and how many copies the next session needs', async () => {
  const { next, modules, lessons } = await load();
  expect(next?.number).toBe(8);
  expect(modules.filter((m) => m.subject === 'math').map((m) => m.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  expect(modules.filter((m) => m.subject === 'english')).toHaveLength(6);
  expect(lessons).toHaveLength((3 + 4) * 2 * 6);

  const sum = (list: { tutees: number }[]) => list.reduce((n, x) => n + x.tutees, 0);
  const { n } = await one<{ n: number }>(`SELECT count(*)::int AS n FROM (
    SELECT DISTINCT ON (tutee_id, subject) awaiting_assessment AS waits FROM placements WHERE version_id = ${version} ORDER BY tutee_id, subject, id DESC) p WHERE NOT waits`);
  expect(sum(modules)).toBe(n);
  expect(sum(lessons)).toBe(n);
  for (const m of modules) expect(m.tutors).toBeLessThanOrEqual(m.tutees);
  expect(modules.some((m) => m.tutors > 0)).toBe(true);
});

it('leaves out tutees waiting for an assessment', async () => {
  const count = async () => (await load()).modules.reduce((n, m) => n + m.tutees, 0);
  const before = await count();
  await api.db.exec(`INSERT INTO placements (version_id, tutee_id, subject, tier, lesson, awaiting_assessment)
    SELECT ${version}, tutee_id, 'math', 'basic', 6, true FROM enrollments WHERE version_id = ${version} ORDER BY tutee_id LIMIT 1`);
  expect(await count()).toBe(before - 1);
  await api.db.exec('DELETE FROM placements WHERE awaiting_assessment');
});

it('hides results from fewer than 3 reports', async () => {
  expect((await number(1)).results).toBe('none');
  await report(2);
  expect((await number(1)).results).toBe('few');
  await api.db.exec('DELETE FROM reports');
  await report(3);
  expect((await number(1)).results).toEqual({ reports: 3, finished: 1, canDo: 3, difficult: [{ label: 'Basic number facts', reports: 3 }] });
  expect((await load()).resultsFrom).toBe(7);
});

it('names the tutor who gave feedback, but never a tutee', async () => {
  await report(5);
  await api.db.exec(`INSERT INTO module_feedback (id, tutor_id, module_id, round_id, worked)
    SELECT gen_random_uuid(), '${TUTORS[1]!.id}', m.id, r.id, 'Clear pictures.' FROM modules m JOIN rounds r ON r.version_id = m.version_id
    WHERE m.version_id = ${version} AND m.subject = 'math' AND m.number = 1`);
  const { full_name } = await one<{ full_name: string }>(`SELECT full_name FROM users WHERE id = '${TUTORS[1]!.id}'`);
  expect((await number(1)).feedback).toEqual([{ tutorName: full_name, unclear: '', improve: '', worked: 'Clear pictures.' }]);
  const text = await raw();
  expect(text).not.toContain('Secret note.');
  expect(text).not.toMatch(/tuteeId|tutee_id|firstName|lastName/);
  const { rows } = await api.db.query<{ id: string }>('SELECT id FROM tutees');
  for (const { id } of rows) expect(text).not.toContain(id);
});

it('is for DLR and ERDA only', async () => {
  const as = (division: string) => api.signInAs(STAFF.find((s) => s.division === division)!.email);
  expect((await api.get(`/v/${version}/modules`, await as('ERDA'))).status).toBe(200);
  expect((await api.get(`/v/${version}/modules`, await as('DEE'))).status).toBe(404);
  expect((await api.get(`/v/${version}/modules`, await api.signInAs(TUTORS[1]!.email))).status).toBe(404);
  expect((await api.get(`/v/${version}/modules`, dlr, { 'X-View': 'tutor' })).status).toBe(404);
});

it('lets only DLR write objectives, and tells the second of two people', async () => {
  const module = await number(3);
  const put = (body: object, who = dlr, id = module.id, v = version) =>
    api.app.request(`/api/v/${v}/modules/${id}/objectives`, { method: 'PUT', headers: { cookie: who, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, env);
  const was = module.objectives;
  const objectives = [' Multiply by 2 ', '', 'Multiply by 5', 'Multiply by 2'];

  for (const s of STAFF.filter((x) => x.division !== 'DLR')) expect((await put({ objectives, was }, await api.signInAs(s.email))).status).toBe(404);
  expect((await put({ objectives, was }, await api.signInAs(TUTORS[1]!.email))).status).toBe(404);
  const others = await one<{ id: number; v: number }>(`SELECT id, version_id AS v FROM modules WHERE version_id <> ${version} LIMIT 1`);
  expect((await put({ objectives, was }, dlr, others.id)).status).toBe(404);
  expect((await put({ objectives, was }, dlr, others.id, others.v)).status).toBe(404);
  expect((await put({ objectives: ['x'.repeat(201)], was })).status).toBe(400);
  expect((await number(3)).objectives).toEqual(was);

  expect((await put({ objectives, was })).status).toBe(204);
  expect((await number(3)).objectives).toEqual(['Multiply by 2', 'Multiply by 5']);
  expect((await put({ objectives: ['Late'], was })).status).toBe(409);
  expect((await number(3)).objectives).toEqual(['Multiply by 2', 'Multiply by 5']);
  expect((await put({ objectives: [], was: ['Multiply by 2', 'Multiply by 5'] })).status).toBe(204); // back to not written
  expect((await put({ objectives: was, was: [] })).status).toBe(204);
  expect(await one(`SELECT action, entity_id FROM audit_log WHERE action = 'save_objectives' LIMIT 1`)).toEqual({ action: 'save_objectives', entity_id: String(module.id) });
});
