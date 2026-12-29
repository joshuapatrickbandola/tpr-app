import { seed, STAFF, TUTEES, TUTORS } from '@tpr/db/testing';
import { copyPreviewSchema, createdVersionSchema, meSchema, sessionListSchema, syllabusSchema, tuteeListSchema, versionPageSchema } from '@tpr/shared';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { bucket, createTestApi, env } from './helpers';

const NEXT = 'sample.next@student.ateneo.edu';
let api: Awaited<ReturnType<typeof createTestApi>>;
let open: number;
let closed: number;
let body: Record<string, unknown>;
let number = 0;
const who: Record<string, string> = {};

const rows = async <Row>(sql: string) => (await api.db.query<Row>(sql)).rows;
const one = async <Row>(sql: string) => (await rows<Row>(sql))[0]!;
const count = async (from: string) => (await one<{ n: number }>(`SELECT count(*)::int AS n FROM ${from}`)).n;
const send = (changes: object = {}, as = 'deputy') => api.post('/versions', { ...body, ...changes }, who[as]);
const create = async (changes: object = {}) => createdVersionSchema.parse(await (await send(changes)).json()).id;
const versionsOf = async (as: string) => meSchema.parse(await (await api.get('/me', who[as])).json()).versions;
/** Everything in one version that a copy could touch, with the shared people and files. */
const TABLES = ['modules', 'path_lessons', 'form_options', 'version_members', 'enrollments', 'placements', 'rounds'];
const picture = async (v: number) =>
  JSON.stringify([
    await one(`SELECT * FROM versions WHERE id = ${v}`),
    ...(await Promise.all(TABLES.map((t) => rows(`SELECT * FROM ${t} WHERE version_id = ${v} ORDER BY ${t}::text`)))),
    await rows(`SELECT f.* FROM module_files f JOIN modules m ON m.id = f.module_id WHERE m.version_id = ${v} ORDER BY f.id`),
  ]);

beforeAll(async () => {
  api = await createTestApi();
  await seed(api.db);
  open = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'open'`)).id;
  closed = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'closed'`)).id;
  for (const s of STAFF) who[s.division === 'ERDA' ? s.staff_kind : s.division] = await api.signInAs(s.email);
  who.tutor = await api.signInAs(TUTORS[1]!.email);
  who.next = await api.signInAs(NEXT);
  const module = await one<{ id: number }>(`SELECT id FROM modules WHERE version_id = ${open} AND subject = 'math' AND number = 1`);
  await api.db.exec(`INSERT INTO module_files (module_id, kind, file_key, version) VALUES
    (${module.id}, 'tutor_copy', 'modules/old.pdf', 1), (${module.id}, 'tutor_copy', 'modules/new.pdf', 2), (${module.id}, 'student_copy', 'modules/student.pdf', 1)`);
});
beforeEach(() => {
  body = {
    copyFrom: open, empty: false, name: `Sample Term ${number++}`, startsOn: '2027-02-06', endsOn: '2027-05-29',
    deputies: { ERDA: NEXT, DEE: '', DLR: '' }, replaceModules: [], people: [], leaveOutTutors: [], tutees: [], leaveOutTutees: [], newSchoolYear: false, keepTiers: true,
  };
});
afterAll(() => api.db.close());

it('copies the setup into a draft and leaves the old version exactly as it was', async () => {
  const before = await picture(open);
  const id = await create();
  expect(await picture(open)).toBe(before);
  const page = versionPageSchema.parse(await (await api.get(`/v/${id}/version`, who.deputy)).json());
  expect(page).toMatchObject({ status: 'draft', code: null, modules: 18, deputies: 1, people: TUTORS.length, tutees: TUTEES.length, needTiers: 0, needGroups: TUTEES.length });
  expect(await one(`SELECT copied_from, code_active, join_code FROM versions WHERE id = ${id}`)).toEqual({ copied_from: open, code_active: false, join_code: null });

  for (const table of ['path_lessons', 'form_options']) expect(await count(`${table} WHERE version_id = ${id}`)).toBe(await count(`${table} WHERE version_id = ${open}`));
  // Lessons lead to the new version's own modules, with the same titles.
  const lessons = (v: number) => rows(`SELECT l.subject, l.tier, l.grade, l.lesson, l.continued, m.title FROM path_lessons l
    JOIN modules m ON m.id = l.module_id AND m.version_id = l.version_id WHERE l.version_id = ${v} ORDER BY 1, 2, 3, 4`);
  expect(await lessons(id)).toEqual(await lessons(open));
  expect(await count(`groups g JOIN rounds r ON r.id = g.round_id WHERE r.version_id = ${id}`)).toBe(24);
  expect(await count(`placements WHERE version_id = ${id} AND lesson = 1 AND report_id IS NULL`)).toBe(TUTEES.length * 2);
});

it('never copies records or staff', async () => {
  const id = await create();
  expect(await count(`sessions s JOIN rounds r ON r.id = s.round_id WHERE r.version_id = ${id}`)).toBe(0);
  for (const table of ['comments', 'assessments', 'held_reports', 'join_requests']) expect(await count(`${table} WHERE version_id = ${id}`)).toBe(0);
  expect(await count(`module_feedback f JOIN rounds r ON r.id = f.round_id WHERE r.version_id = ${id}`)).toBe(0);
  const staff = await rows(`SELECT u.email, m.division, m.staff_kind, m.joined_at FROM version_members m JOIN users u ON u.id = m.user_id
    WHERE m.version_id = ${id} AND m.division IS NOT NULL`);
  expect(staff).toEqual([{ email: NEXT, division: 'ERDA', staff_kind: 'deputy', joined_at: null }]);
  expect(await count(`version_members WHERE version_id = ${id} AND joined_at IS NOT NULL`)).toBe(0); // everyone uses the new code
});

it('shares PDFs, and replacing one in the copy leaves the old version alone', async () => {
  const id = await create();
  const math1 = async (v: number) =>
    syllabusSchema.parse(await (await api.get(`/v/${v}/modules`, who.deputy)).json()).modules.find((m) => m.subject === 'math' && m.number === 1)!;
  const copy = await math1(id);
  const keys = (module: number) => rows(`SELECT kind, file_key, version FROM module_files WHERE module_id = ${module} ORDER BY kind, version`);
  expect(await keys(copy.id)).toEqual([
    { kind: 'student_copy', file_key: 'modules/student.pdf', version: 1 },
    { kind: 'tutor_copy', file_key: 'modules/new.pdf', version: 1 },
  ]);
  const old = await math1(open);
  const before = await keys(old.id);
  bucket.set('modules/new.pdf', new ArrayBuffer(1));
  const headers = { cookie: who.deputy!, 'Content-Type': 'application/pdf', 'Content-Length': '8' };
  const res = await api.app.request(`/api/v/${id}/modules/${copy.id}/files?kind=tutor_copy`, { method: 'POST', headers, body: '%PDF-1.7' }, env);
  expect(res.status).toBe(204);
  expect(await keys(old.id)).toEqual(before);
  expect(bucket.has('modules/new.pdf')).toBe(true);
  expect((await math1(open)).files).toEqual(old.files);
  bucket.clear();
});

it('moves Grade 5 up and leaves Grade 6 out in a new school year, and can leave tiers for later', async () => {
  const preview = copyPreviewSchema.parse(await (await api.get(`/v/${open}/copy-preview`, who.deputy)).json());
  expect(preview.tutors).toHaveLength(TUTORS.length);
  expect(preview.tutees).toHaveLength(TUTEES.length);
  const grade5 = preview.tutees.filter((t) => t.grade === 5).length;
  const id = await create({ newSchoolYear: true, keepTiers: false });
  const { tutees } = tuteeListSchema.parse(await (await api.get(`/v/${id}/tutees`, who.deputy)).json());
  expect(tutees).toHaveLength(grade5);
  expect(tutees.every((t) => t.grade === 6 && t.needsSetup)).toBe(true);
  expect(await count(`placements WHERE version_id = ${id}`)).toBe(0);
  // Then the draft can be finished with the usual screens.
  const path = `/v/${id}/tutees/${tutees[0]!.id}`;
  const put = (what: string, data: object) =>
    api.app.request(`/api${path}/${what}`, { method: 'PUT', headers: { cookie: who.next!, 'Content-Type': 'application/json' }, body: JSON.stringify(data) }, env);
  expect((await put('tier', { subject: 'math', tier: 'basic', lesson: 1 })).status).toBe(204);
  expect((await put('groups', { subject: 'math', group: 1, was: null })).status).toBe(204);
  expect(sessionListSchema.parse(await (await api.get(`/v/${id}/sessions`, who.next)).json())).toMatchObject({ sessions: [], notReady: grade5 });
});

it('leaves out people who were removed or left', async () => {
  await api.db.exec(`UPDATE version_members SET removed_at = now() WHERE version_id = ${open} AND user_id = '${TUTORS[9]!.id}';
    UPDATE enrollments SET left_at = now() WHERE version_id = ${open} AND tutee_id = '${TUTEES[0]!.id}'`);
  const id = await create();
  expect(await count(`version_members WHERE version_id = ${id} AND user_id = '${TUTORS[9]!.id}'`)).toBe(0);
  expect(await count(`enrollments WHERE version_id = ${id} AND tutee_id = '${TUTEES[0]!.id}'`)).toBe(0);
  expect(await count(`placements WHERE version_id = ${id} AND tutee_id = '${TUTEES[0]!.id}'`)).toBe(0);
  await api.db.exec(`UPDATE version_members SET removed_at = NULL; UPDATE enrollments SET left_at = NULL`);
});

it('makes a tutor a deputy, adds someone new by email, and gives them their real name when they sign in', async () => {
  const id = await create({ deputies: { ERDA: TUTORS[3]!.email.toUpperCase(), DEE: 'sample.brandnew@student.ateneo.edu', DLR: null } });
  expect(await one(`SELECT division, staff_kind FROM version_members WHERE version_id = ${id} AND user_id = '${TUTORS[3]!.id}'`)).toEqual({ division: 'ERDA', staff_kind: 'deputy' });
  const name = async (email: string) => (await one<{ full_name: string }>(`SELECT full_name FROM users WHERE email = '${email}'`)).full_name;
  expect(await name('sample.brandnew@student.ateneo.edu')).toBe('sample.brandnew');
  await api.signInAs('sample.brandnew@student.ateneo.edu');
  expect(await name('sample.brandnew@student.ateneo.edu')).toBe('Sample New');
  await api.signInAs(TUTORS[3]!.email);
  expect(await name(TUTORS[3]!.email)).toBe(TUTORS[3]!.full_name);
});

it('lets in only its ERDA and the deputy who made it', async () => {
  const id = await create({ deputies: { ERDA: NEXT, DEE: STAFF.find((s) => s.division === 'DEE')!.email, DLR: null } });
  const has = async (as: string) => (await versionsOf(as)).some((v) => v.id === id);
  expect(await has('deputy')).toBe(true);
  expect(await has('next')).toBe(true);
  for (const as of ['pool', 'DEE', 'DLR', 'tutor']) {
    expect(await has(as)).toBe(false);
    expect((await api.get(`/v/${id}/tutees`, who[as])).status).toBe(404);
  }
  expect((await versionsOf('deputy'))[0]!.id).toBe(open); // the open one still comes first
});

it('refuses a taken name and other emails, and saves nothing', async () => {
  const id = await create();
  const versions = await count('versions');
  const users = await count('users');
  const { name } = await one<{ name: string }>(`SELECT name FROM versions WHERE id = ${id}`);
  expect((await send({ name, deputies: { ERDA: 'sample.unsaved@student.ateneo.edu', DEE: '', DLR: '' } })).status).toBe(409);
  expect((await send({ deputies: { ERDA: 'sample.one@gmail.com', DEE: '', DLR: '' } })).status).toBe(400);
  expect((await send({ endsOn: '2027-01-01' })).status).toBe(400);
  expect(await count('versions')).toBe(versions);
  expect(await count('users')).toBe(users);
});

it('is only for the ERDA deputy, from a version that is not closed', async () => {
  const versions = await count('versions');
  for (const as of ['pool', 'DEE', 'DLR', 'tutor', 'next']) {
    if (as !== 'next') expect((await api.get(`/v/${open}/copy-preview`, who[as])).status).toBe(404);
    expect((await send({}, as)).status).toBe(404);
  }
  expect((await send({ copyFrom: closed })).status).toBe(404);
  expect((await send({ copyFrom: 99999 })).status).toBe(404);
  expect(await count('versions')).toBe(versions);
});

it('leaves out the tutors and tutees ERDA chose, and adds the new ones', async () => {
  const before = await picture(open);
  const id = await create({
    leaveOutTutors: [TUTORS[5]!.id],
    leaveOutTutees: [TUTEES[2]!.id],
    people: [
      { name: 'Sample Tutor', email: 'sample.newtutor@student.ateneo.edu', role: 'tutor' },
      { name: 'Sample Pool', email: 'sample.newpool@student.ateneo.edu', role: 'DEE pool' },
      { name: 'Ignored', email: TUTORS[6]!.email, role: 'ERDA pool' }, // a returning tutor with a new role
    ],
    tutees: [{ lastName: 'Sample', firstName: 'Newest', grade: 5 }],
  });
  expect(await picture(open)).toBe(before);
  const people = await rows<{ email: string; name: string; division: string | null; staff_kind: string | null }>(
    `SELECT u.email, u.full_name AS name, m.division, m.staff_kind FROM version_members m JOIN users u ON u.id = m.user_id WHERE m.version_id = ${id}`,
  );
  expect(people).toHaveLength(TUTORS.length - 1 + 2 + 1); // one left out, two new, and the ERDA deputy
  const find = (email: string) => people.find((p) => p.email === email);
  expect(find(TUTORS[5]!.email)).toBeUndefined();
  expect(find('sample.newtutor@student.ateneo.edu')).toMatchObject({ name: 'Sample Tutor', division: null, staff_kind: null });
  expect(find('sample.newpool@student.ateneo.edu')).toMatchObject({ division: 'DEE', staff_kind: 'pool' });
  expect(find(TUTORS[6]!.email)).toMatchObject({ name: TUTORS[6]!.full_name, division: 'ERDA', staff_kind: 'pool' });
  const { tutees } = tuteeListSchema.parse(await (await api.get(`/v/${id}/tutees`, who.deputy)).json());
  expect(tutees).toHaveLength(TUTEES.length);
  expect(tutees.some((t) => t.id === TUTEES[2]!.id)).toBe(false);
  const added = tutees.find((t) => t.firstName === 'Newest')!;
  expect(added).toMatchObject({ lastName: 'Sample', grade: 5, needsSetup: true });
  expect((await api.get(`/v/${id}/tutees/${added.id}`, who.deputy)).status).toBe(200);
  expect(await count(`placements WHERE version_id = ${id} AND tutee_id IN ('${added.id}', '${TUTEES[2]!.id}')`)).toBe(0);
});

it('uses the old profile for a pasted tutee who was left out, and refuses one who is coming along', async () => {
  const [t] = await rows<{ id: string; first_name: string; last_name: string }>(`SELECT id, first_name, last_name FROM tutees WHERE id = '${TUTEES[3]!.id}'`);
  const tutees = [{ lastName: t!.last_name.toUpperCase(), firstName: t!.first_name, grade: 6 }];
  const total = await count('tutees');
  const versions = await count('versions');
  expect((await send({ tutees })).status).toBe(409);
  expect(await count('versions')).toBe(versions);
  const id = await create({ tutees, leaveOutTutees: [t!.id] });
  expect(await count('tutees')).toBe(total);
  expect(await one(`SELECT grade FROM enrollments WHERE version_id = ${id} AND tutee_id = '${t!.id}'`)).toEqual({ grade: 6 });
  expect(await one(`SELECT last_name FROM tutees WHERE id = '${t!.id}'`)).toEqual({ last_name: t!.last_name });
});

it('refuses a pasted email from outside the school', async () => {
  const versions = await count('versions');
  expect((await send({ people: [{ name: 'Sample', email: 'sample.one@example.com', role: 'tutor' }] })).status).toBe(400);
  expect((await send({ people: [{ name: 'Sample', email: 'sample.dep@student.ateneo.edu', role: 'ERDA deputy' }] })).status).toBe(400);
  expect(await count('versions')).toBe(versions);
});

it('puts a new module in the place of an old one, in every tier, and leaves the old version alone', async () => {
  const before = await picture(open);
  const { modules } = copyPreviewSchema.parse(await (await api.get(`/v/${open}/copy-preview`, who.deputy)).json());
  expect(modules).toHaveLength(18);
  const math = (number: number) => modules.find((m) => m.subject === 'math' && m.number === number)!;
  expect(math(1).hasPdfs).toBe(true);
  const other = await one<{ id: number; title: string }>(`SELECT id, title FROM modules WHERE version_id = ${closed} LIMIT 1`);
  const id = await create({
    replaceModules: [{ id: math(1).id, title: ' Sample Decimals ' }, { id: math(7).id, title: 'Sample Ratios' }, { id: other.id, title: 'Not from this version' }],
  });
  expect(await picture(open)).toBe(before);
  const copied = await rows<{ number: number; title: string; objectives: string[]; files: number }>(
    `SELECT number, title, objectives, (SELECT count(*)::int FROM module_files WHERE module_id = m.id) AS files
     FROM modules m WHERE version_id = ${id} AND subject = 'math' ORDER BY number`,
  );
  expect(copied[0]).toEqual({ number: 1, title: 'Sample Decimals', objectives: [], files: 0 });
  expect(copied[6]).toEqual({ number: 7, title: 'Sample Ratios', objectives: [], files: 0 });
  expect(copied[1]!.title).toBe(math(2).title);
  expect(copied[1]!.objectives.length).toBeGreaterThan(0);
  expect(await count(`modules WHERE version_id = ${id}`)).toBe(18);
  expect(await count(`modules WHERE title = 'Not from this version'`)).toBe(0);
  // Every tier still has six lessons, and the new module sits where the old one did.
  const places = (v: number, title: string) => rows(`SELECT l.tier, l.grade, l.lesson, l.continued FROM path_lessons l JOIN modules m ON m.id = l.module_id
    WHERE l.version_id = ${v} AND m.subject = 'math' AND m.title = '${title}' ORDER BY 1, 2, 3`);
  expect(await places(id, 'Sample Ratios')).toEqual(await places(open, math(7).title));
  expect(await places(id, 'Sample Ratios')).toHaveLength(4); // Basic and Intermediate, two grades
  expect(await count(`path_lessons WHERE version_id = ${id}`)).toBe(await count(`path_lessons WHERE version_id = ${open}`));
});

it('starts an empty version with new modules, the usual tiers and form, and nobody but the people typed in', async () => {
  const before = await picture(open);
  const { modules } = copyPreviewSchema.parse(await (await api.get(`/v/${open}/copy-preview`, who.deputy)).json());
  const replaceModules = modules.map((m) => ({ id: m.id, title: `New ${m.subject} ${m.number}` }));
  const versions = await count('versions');
  expect((await send({ empty: true, replaceModules: replaceModules.slice(1) })).status).toBe(409);
  expect(await count('versions')).toBe(versions);

  const back = await one<{ first_name: string; last_name: string }>(`SELECT first_name, last_name FROM tutees WHERE id = '${TUTEES[4]!.id}'`);
  const id = await create({
    empty: true,
    replaceModules,
    people: [{ name: 'Sample Fresh', email: 'sample.fresh@student.ateneo.edu', role: 'tutor' }],
    tutees: [{ lastName: 'Sample', firstName: 'Fresh', grade: 5 }, { lastName: back.last_name, firstName: back.first_name, grade: 6 }],
    keepTiers: true, // there is nobody to keep them for
  });
  expect(await picture(open)).toBe(before);
  expect(await one(`SELECT copied_from FROM versions WHERE id = ${id}`)).toEqual({ copied_from: null });
  expect(await count(`version_members WHERE version_id = ${id}`)).toBe(2); // the ERDA deputy and the new tutor
  const enrolled = await rows<{ tutee_id: string }>(`SELECT tutee_id FROM enrollments WHERE version_id = ${id}`);
  expect(enrolled).toHaveLength(2);
  expect(enrolled.some((e) => e.tutee_id === TUTEES[4]!.id)).toBe(true); // keeps their profile
  expect(await count(`placements WHERE version_id = ${id}`)).toBe(0);
  expect(await count(`modules WHERE version_id = ${id} AND title LIKE 'New %' AND objectives = '{}'`)).toBe(18);
  expect(await count(`module_files f JOIN modules m ON m.id = f.module_id WHERE m.version_id = ${id}`)).toBe(0);
  expect(await count(`form_options WHERE version_id = ${id}`)).toBe(await count(`form_options WHERE version_id = ${open}`));
  // The tiers use the same module numbers, and a tutee can be set up.
  const lessons = (v: number) => rows(`SELECT l.subject, l.tier, l.grade, l.lesson, l.continued, m.number FROM path_lessons l
    JOIN modules m ON m.id = l.module_id AND m.version_id = l.version_id WHERE l.version_id = ${v} ORDER BY 1, 2, 3, 4`);
  expect(await lessons(id)).toEqual(await lessons(open));
  const res = await api.app.request(`/api/v/${id}/tutees/${TUTEES[4]!.id}/tier`, {
    method: 'PUT', headers: { cookie: who.next!, 'Content-Type': 'application/json' }, body: JSON.stringify({ subject: 'math', tier: 'basic', lesson: 1 }),
  }, env);
  expect(res.status).toBe(204);
});
