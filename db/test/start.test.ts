import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import readXlsxFile from 'read-excel-file/node';
import { afterAll, beforeAll, expect, it } from 'vitest';
import writeXlsxFile from 'write-excel-file/node';
import { applyCheck } from '../start/corrections.ts';
import { lessonAfter, planStart, volunteerKey, type Answer, type Saturday, type Tabs } from '../start/progress.ts';
import { saveStart, type Term } from '../start/save.ts';
import { readCheck, readStart, writeCheck, type Check } from '../start/sheets.ts';
import { createTestDatabase } from './database.ts';

const DAYS = ['2026-10-17', '2026-10-24', '2026-11-07'];
const on = (day: string, time = '10:00') => new Date(`${day}T${time}:00Z`);
const came = (answer: Answer | null): Saturday => ({ present: true, answer });
const away: Saturday = { present: false, answer: null };

/** Made-up people: Ana has every report, Ben has gaps, Cara has no tier, Dan sits with Cara. */
function tabs(): Tabs {
  const noDetails = { allow_assignments: 'Yes', conditions: 'None', parent_name: null, phone: null, address: null, preferred_hospital: null };
  const noContact = { contact: null, fb_link: null, contact_person: null, contact_information: null };
  const report = (student: string, session: string | null, subject: string, module: string, next_module: string, written: string) => ({
    student, session, subject, participation: 'Consistently Participates', module, next_module, time_edited: on(written),
  });
  return {
    Students: [
      { ...noDetails, student_id: 'S0', fullname: 'Sample, Row', grade_level: 'Grade 5' },
      { ...noDetails, student_id: 'S1', fullname: 'Apple, Ana', grade_level: 'Grade 5', parent_name: 'Alma Apple', phone: '0900 555 0101', preferred_hospital: 'N/A' },
      { ...noDetails, student_id: 'S2', fullname: 'Bean, Ben', grade_level: 'Grade 5', allow_assignments: 'No', address: 'x'.repeat(301) },
      { ...noDetails, student_id: 'S3', fullname: 'Corn, Cara', grade_level: 'Grade 6' },
      { ...noDetails, student_id: 'S4', fullname: 'Date, Dan', grade_level: 'Grade 6', allow_assignments: 'Depends' },
    ],
    Volunteers: [
      { ...noContact, volunteer_id: 'V0', email: 'sample@example.com', fullname: 'Sample Row', role: 'Tutor' },
      { ...noContact, volunteer_id: 'V1', email: 'Tina.Tutor@student.ateneo.edu ', fullname: 'Tina  Tutor', role: 'Tutor' },
      { ...noContact, volunteer_id: 'V2', email: 'dee@student.ateneo.edu', fullname: 'Person, Dee', role: 'DEE', contact: '0900 555 0102', fb_link: 'just a name' },
      { ...noContact, volunteer_id: 'V3', email: 'tina.tutor@student.ateneo.edu', fullname: 'Tino Tutor', role: 'Tutor' },
    ],
    Sessions: [
      { session_id: 'A1', date: on(DAYS[0]!), time: 'Morning', students: 'S1 ; S2', volunteers: 'V1 ; V2' },
      { session_id: 'A2', date: on(DAYS[0]!), time: 'Afternoon', students: 'S3 ; S4', volunteers: 'V1' },
      { session_id: 'B1', date: on(DAYS[1]!), time: 'Morning', students: 'S1 ; S4', volunteers: null },
      { session_id: 'C1', date: on(DAYS[2]!), time: 'Morning', students: 'S1 ; S2 ; S3', volunteers: 'V0 ; V2' },
      { session_id: 'Z1', date: on('2026-10-10'), time: 'Morning', students: null, volunteers: 'V1' },
    ],
    Groups: [
      { name: 'M1', type: 'Students', students: 'S1 ; S2' },
      { name: 'E2', type: 'Students', students: 'S1 ; S2' },
      { name: 'E2', type: 'Students', students: 'S2' },
      { name: 'M4', type: 'Students', students: 'S3 ; S4' },
      { name: 'E5', type: 'Students', students: 'S3 ; S4' },
      { name: 'M1', type: 'Tutors', students: null },
    ],
    Modules: [
      { module_id: 'M01', title: '01 Number Sense' },
      { module_id: 'M02', title: '02 Addition and Subtraction' },
      { module_id: 'M07', title: '07 Introduction to Fractions' },
      { module_id: 'E01', title: '01 Parts of Speech I' },
    ],
    Reports: [
      report('S1', 'A1', 'Math', 'M01', 'Yes', '2026-10-17'),
      report('S1', 'B1', 'Math', 'M02', 'No', '2026-10-24'),
      // The later answer counts, wherever it sits in the file.
      report('S1', 'C1', 'Math', 'M02', 'Needs review', '2026-11-09'),
      report('S1', 'C1', 'Math', 'M02', 'No', '2026-11-08'),
      // Written before the form changed: the module and answer are one column early.
      { ...report('S2', 'A1', 'Math', 'No', 'Worksheet part 3', '2026-10-17'), participation: 'M01' },
      // Ben wasn't marked on October 24, but has a report.
      report('S2', 'B1', 'English', 'E01', 'Yes', '2026-10-24'),
      // Its session was deleted.
      report('S3', 'GONE', 'Math', 'M07', 'No', '2026-10-19'),
      report('S4', 'Z1', 'Math', 'M01', 'No', '2026-10-10'),
    ],
    'G5 Roster': [
      { Student: 'Apple, Ana', 'Math tier': 'Foundational', 'English tier': 'Basic' },
      { Student: 'Bean, Ben', 'Math tier': 'Basic', 'English tier': 'Basic' },
    ],
    'G6 Roster': [
      { Student: 'Corn, Cara', 'Math tier': '—', 'English tier': '—' },
      { Student: 'Date, Dan', 'Math tier': '—', 'English tier': 'Advanced' },
    ],
  };
}
const find = (id: string, from = tabs()) => planStart(from, DAYS).tutees.find((t) => t.id === id)!;

it('moves up one lesson for each Saturday attended, unless the report says not ready', () => {
  expect(lessonAfter([came('yes'), came(null), came('review')])).toEqual({ lesson: 4, refresher: true });
  expect(lessonAfter([came('yes'), came('no'), came(null)])).toEqual({ lesson: 3, refresher: false });
  expect(lessonAfter([away, came('review'), away])).toEqual({ lesson: 2, refresher: true });
  expect(lessonAfter([away, away, away])).toEqual({ lesson: 1, refresher: false });
});

it('works out Math and English separately', () => {
  const ana = find('S1');
  expect(ana.math).toMatchObject({ group: 1, tier: 'foundational', lesson: 3, module: 3, refresher: true });
  expect(ana.math.check).toEqual(['Reports for 2026-11-07 disagree. The latest one was used.']);
  // Grade 5 Basic goes through English module 2 twice.
  expect(ana.english).toMatchObject({ group: 2, tier: 'basic', lesson: 4, module: 3, refresher: false });
});

it('reads old columns, counts a report as present, and points out a tier that reports disagree with', () => {
  const ben = find('S2');
  expect(ben.math.saturdays).toEqual([came('no'), came(null), came(null)]);
  expect(ben.math).toMatchObject({ tier: 'basic', lesson: 3, module: 7 });
  expect(ben.math.check[0]).toBe('Tutors taught foundational modules, but the groupings file says basic.');
});

it('takes a missing tier from reports, then from the group, and says so', () => {
  const cara = find('S3');
  expect(cara.math).toMatchObject({ tier: 'intermediate', tierFrom: 'reports', lesson: 2, module: 8 });
  expect(cara.math.saturdays).toEqual([came('no'), away, came(null)]);
  expect(cara.english).toMatchObject({ tier: 'advanced', tierFrom: 'group' });
  expect(cara.english.check[0]).toMatch(/most of the group's tier/);
  const dan = find('S4');
  expect(dan.math).toMatchObject({ tier: null, tierFrom: 'nowhere', lesson: null, module: null });
});

it('leaves out sample rows and keeps names out of the notes', () => {
  const { tutees, volunteers, notes } = planStart(tabs(), DAYS);
  expect(tutees.map((t) => t.id)).toEqual(['S1', 'S2', 'S3', 'S4']);
  expect(volunteers.map((v) => v.email)).toEqual(['tina.tutor@student.ateneo.edu', 'dee@student.ateneo.edu', 'tina.tutor@student.ateneo.edu']);
  expect(volunteers[0]!.name).toBe('Tina Tutor');
  expect(volunteers[2]!.check).toHaveLength(1);
  expect(notes).toEqual([
    '1 reports had answers in the wrong columns. They were read from the right ones.',
    '1 reports had no session. Each was matched to a Saturday by the day it was written.',
    "1 reports aren't from one of the 3 Saturdays, so they weren't counted.",
    'Row 2 of Students has no group, so it was left out.',
    'Row 2 of Volunteers has no student.ateneo.edu email, so it was left out.',
    'Rows 3 and 5 of Volunteers have the same email.',
  ]);
});

it('stops when a Saturday has no attendance, or groups clash', () => {
  const unmarked = tabs();
  unmarked.Sessions = unmarked.Sessions.filter((s) => s.session_id !== 'C1');
  expect(() => planStart(unmarked, DAYS)).toThrow('Nobody is marked present on 2026-11-07.');
  const halves = tabs();
  halves.Groups[4]!.name = 'E1';
  expect(() => planStart(halves, DAYS)).toThrow(/different halves/);
  const twice = tabs();
  twice.Groups.push({ name: 'M2', type: 'Students', students: 'S1' });
  expect(() => planStart(twice, DAYS)).toThrow(/two groups/);
});

let folder: string;
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'tpr-start-'));
});
afterAll(() => rm(folder, { recursive: true }));

async function save(name: string, of: (keyof Tabs)[], from: Tabs): Promise<string> {
  const file = join(folder, name);
  const cells = (tab: keyof Tabs) => {
    const headings = Object.keys(from[tab][0]!);
    return [headings.map((value) => ({ value })), ...from[tab].map((r) => headings.map((h) => (r[h] == null ? null : { value: r[h] as string | Date })))];
  };
  await writeXlsxFile(of.map((sheet) => ({ sheet, data: cells(sheet), dateFormat: 'yyyy-mm-dd hh:mm:ss' }))).toFile(file);
  return file;
}

it('gives the same plan from real Excel files, and writes a sheet to correct', async () => {
  const app = await save('app.xlsx', ['Students', 'Volunteers', 'Sessions', 'Reports', 'Groups', 'Modules'], tabs());
  const groupings = await save('groupings.xlsx', ['G5 Roster', 'G6 Roster'], tabs());
  const plan = planStart(await readStart(app, groupings), DAYS);
  expect(plan).toEqual(planStart(tabs(), DAYS));

  const file = join(folder, 'check.xlsx');
  await writeCheck(file, plan, DAYS);
  const sheets = await readXlsxFile(file);
  expect(sheets.map((s) => s.sheet)).toEqual(['Math', 'English', 'Volunteers', 'Notes']);
  const [headings, ana] = sheets[0]!.data;
  expect(headings).toEqual(['ID', 'Tutee', 'Grade', 'Group', 'Tier', 'Tier from', ...DAYS, 'Next lesson', 'Module', 'Please check', 'Your tier', 'Your lesson']);
  expect(ana!.slice(0, 11)).toEqual(['S1', 'Apple, Ana', 5, 'M1', 'Foundational', 'Groupings file', 'Ready', 'Not ready', 'Ready, with a refresher', 3, '3 Multiplication (refresher first)']);
  await expect(readStart(groupings, groupings)).rejects.toThrow('The file has no "Students" tab.');

  // Nothing typed yet, then an old sheet after the attendance changed.
  const check = await readCheck(file, plan);
  expect(check.tutees.math.get('S1')).toMatchObject({ row: 2, tier: '', lesson: '' });
  expect(check.roles.get('dee@student.ateneo.edu person, dee')).toEqual({ row: 3, role: '' });
  const changed = tabs();
  changed.Sessions[2]!.students = 'S1';
  await expect(readCheck(file, planStart(changed, DAYS))).rejects.toThrow(/^Row 5 of the "Math" tab changed outside the yellow columns/);
});

const TERM: Term = { name: 'Made-up term', startsOn: DAYS[0]!, endsOn: '2027-03-13', saturdays: DAYS };

/** What was typed in the yellow columns. The second Tina is fixed first. */
function corrected({ math = {}, roles = {} }: { math?: Record<string, { tier?: string; lesson?: string }>; roles?: Record<string, string> } = {}) {
  const fixed = tabs();
  fixed.Volunteers[3]!.email = 'tino.tutor@student.ateneo.edu';
  const plan = planStart(fixed, DAYS);
  const typed = (all: Record<string, { tier?: string; lesson?: string }>) =>
    new Map(plan.tutees.map((t, i) => [t.id, { row: i + 2, tier: '', lesson: '', ...all[t.id] }]));
  const role: Record<string, string> = { 'dee@student.ateneo.edu': 'dee pool', 'tino.tutor@student.ateneo.edu': 'ERDA Deputy', ...roles };
  const check: Check = {
    tutees: { math: typed({ S4: { tier: 'Basic' }, ...math }), english: typed({}) },
    roles: new Map(plan.volunteers.map((v, i) => [volunteerKey(v.email, v.name), { row: i + 2, role: role[v.email] ?? '' }])),
  };
  return { fixed, plan, check };
}

it('uses the corrections', () => {
  const { plan, check } = corrected({ math: { S1: { lesson: '5' }, S2: { tier: 'foundational' } } });
  const { tutees, volunteers } = applyCheck(plan, check);
  const math = (id: string) => tutees.find((t) => t.id === id)!.math;
  expect(math('S1')).toMatchObject({ tier: 'foundational', lesson: 5, module: 5, refresher: false });
  expect(math('S2')).toMatchObject({ tier: 'foundational', lesson: 3, module: 3 });
  // Dan had no tier, so his lesson comes from the two Saturdays he attended.
  expect(math('S4')).toMatchObject({ tier: 'basic', lesson: 3, module: 7 });
  expect(volunteers.map((v) => v.role)).toEqual([
    { division: null, staffKind: null },
    { division: 'DEE', staffKind: 'pool' },
    { division: 'ERDA', staffKind: 'deputy' },
  ]);
});

it('lists every problem by row, and never by name', () => {
  const { plan, check } = corrected({
    math: { S1: { tier: 'advanced' }, S2: { lesson: '7' }, S4: {} },
    roles: { 'dee@student.ateneo.edu': '', 'tino.tutor@student.ateneo.edu': 'boss' },
  });
  check.tutees.math.get('S4')!.tier = '';
  expect(() => applyCheck(plan, check)).toThrow(
    [
      'Row 2 of Math: "Your tier" can be foundational, basic, intermediate.',
      'Row 3 of Math: "Your lesson" can be 1 to 6.',
      'Row 5 of Math needs a tier in "Your tier".',
      'Row 3 of Volunteers needs "DEE deputy" or "DEE pool" in "Your role".',
      'Row 4 of Volunteers: "Your role" can be Tutor, Leave out, or a division and then deputy or pool, such as ERDA deputy.',
    ].join('\n'),
  );
  const noErda = corrected({ roles: { 'tino.tutor@student.ateneo.edu': 'ERDA pool' } });
  expect(() => applyCheck(noErda.plan, noErda.check)).toThrow('Give at least one volunteer the role ERDA deputy.');
});

it('leaves out one of two rows with the same email, and keeps the details of the other', async () => {
  const { fixed, check } = corrected();
  fixed.Volunteers.push({ ...fixed.Volunteers[2]!, volunteer_id: 'V8', fullname: 'Someone Else', contact: '0900 555 0199' });
  const plan = planStart(fixed, DAYS);
  check.roles.set(volunteerKey('dee@student.ateneo.edu', 'Someone Else'), { row: 5, role: '' });
  expect(() => applyCheck(plan, check)).toThrow(/Two volunteers have the same email/);
  check.roles.get(volunteerKey('dee@student.ateneo.edu', 'Someone Else'))!.role = 'leave out';
  const db = await createTestDatabase();
  await saveStart(db, applyCheck(plan, check), fixed, TERM);
  const { rows } = await db.query(`SELECT full_name, contact_number FROM users WHERE email = 'dee@student.ateneo.edu'`);
  expect(rows).toEqual([{ full_name: 'Dee Person', contact_number: '0900 555 0102' }]);
  await db.close();
});

it('counts someone listed twice once, with the attendance of both rows', async () => {
  const { fixed, check } = corrected();
  fixed.Volunteers.push({ ...fixed.Volunteers[1]!, volunteer_id: 'V9', fullname: 'tina tutor' });
  fixed.Sessions[2]!.volunteers = 'V9';
  const plan = planStart(fixed, DAYS);
  expect(plan.notes).toContain('Rows 3 and 6 of Volunteers are the same person, so they count once.');
  const db = await createTestDatabase();
  await saveStart(db, applyCheck(plan, check), fixed, TERM);
  const { rows } = await db.query(`SELECT count(*)::int AS n FROM tutor_attendance a JOIN users u ON u.id = a.tutor_id WHERE u.full_name = 'Tina Tutor'`);
  expect(rows).toEqual([{ n: 3 }]);
  await db.close();
});

it('saves the term into an empty database, once', async () => {
  const db = await createTestDatabase();
  const { fixed, plan, check } = corrected();
  const final = applyCheck(plan, check);
  const all = async (sql: string) => (await db.query(sql)).rows;

  // A failure part of the way leaves nothing behind.
  const unnamed = { ...final, tutees: final.tutees.map((t) => ({ ...t, name: t.id === 'S4' ? 'Dan' : t.name })) };
  await expect(saveStart(db, unnamed, fixed, TERM)).rejects.toThrow('Row 6 of Students needs a name written as "Last, First".');
  expect(await all('SELECT id FROM users')).toEqual([]);

  expect(await saveStart(db, final, fixed, TERM)).toEqual([
    "Row 4 of Volunteers: the app can't use the Facebook link, so it was left out.",
    'Row 4 of Students: the address is too long, so it was left out.',
    'Row 6 of Students has another answer about assignments, so it was saved as allowed.',
  ]);
  expect(await all(`SELECT u.full_name, m.division, m.staff_kind, m.joined_at IS NOT NULL AS joined, u.contact_number, u.facebook_url
    FROM users u JOIN version_members m ON m.user_id = u.id ORDER BY u.full_name`)).toEqual([
    { full_name: 'Dee Person', division: 'DEE', staff_kind: 'pool', joined: false, contact_number: '0900 555 0102', facebook_url: null },
    { full_name: 'Tina Tutor', division: null, staff_kind: null, joined: false, contact_number: null, facebook_url: null },
    { full_name: 'Tino Tutor', division: 'ERDA', staff_kind: 'deputy', joined: true, contact_number: null, facebook_url: null },
  ]);
  expect(await all(`SELECT t.first_name, t.last_name, e.grade, t.assignments_allowed AS allowed, t.health_note, p.parent_name, p.preferred_hospital, p.address
    FROM tutees t JOIN enrollments e ON e.tutee_id = t.id JOIN tutee_private p ON p.tutee_id = t.id ORDER BY t.last_name LIMIT 2`)).toEqual([
    { first_name: 'Ana', last_name: 'Apple', grade: 5, allowed: true, health_note: null, parent_name: 'Alma Apple', preferred_hospital: null, address: null },
    { first_name: 'Ben', last_name: 'Bean', grade: 5, allowed: false, health_note: null, parent_name: null, preferred_hospital: null, address: null },
  ]);
  expect(await all(`SELECT t.last_name AS who, p.subject, g.number AS "group", p.tier, p.lesson, l.module_id = m.id AS repeats, m.number AS refresher
    FROM placements p JOIN tutees t ON t.id = p.tutee_id JOIN enrollments e ON e.tutee_id = t.id
    JOIN group_members gm ON gm.tutee_id = t.id AND gm.subject = p.subject JOIN groups g ON g.id = gm.group_id AND g.grade = e.grade
    JOIN path_lessons l ON l.subject = p.subject AND l.tier = p.tier AND l.grade = e.grade AND l.lesson = p.lesson
    LEFT JOIN modules m ON m.id = p.refresher_module_id WHERE t.last_name IN ('Apple', 'Date') ORDER BY 1, 2`)).toEqual([
    { who: 'Apple', subject: 'math', group: 1, tier: 'foundational', lesson: 3, repeats: false, refresher: 2 },
    { who: 'Apple', subject: 'english', group: 2, tier: 'basic', lesson: 4, repeats: null, refresher: null },
    { who: 'Date', subject: 'math', group: 4, tier: 'basic', lesson: 3, repeats: null, refresher: null },
    { who: 'Date', subject: 'english', group: 5, tier: 'advanced', lesson: 3, repeats: null, refresher: null },
  ]);
  expect(await all(`SELECT s.number, s.held_on::text AS day, string_agg(t.last_name, ' ' ORDER BY t.last_name) FILTER (WHERE a.status = 'present') AS present,
      count(*)::int AS marked FROM sessions s JOIN tutee_attendance a ON a.session_id = s.id JOIN tutees t ON t.id = a.tutee_id GROUP BY s.id ORDER BY 1`)).toEqual([
    { number: 1, day: DAYS[0], present: 'Apple Bean Corn Date', marked: 4 },
    { number: 2, day: DAYS[1], present: 'Apple Bean Date', marked: 4 },
    { number: 3, day: DAYS[2], present: 'Apple Bean Corn', marked: 4 },
  ]);
  expect(await all(`SELECT s.number, u.full_name AS who, a.grade FROM tutor_attendance a JOIN users u ON u.id = a.tutor_id JOIN sessions s ON s.id = a.session_id ORDER BY 1, 2, 3`)).toEqual([
    { number: 1, who: 'Dee Person', grade: 5 },
    { number: 1, who: 'Tina Tutor', grade: 5 },
    { number: 1, who: 'Tina Tutor', grade: 6 },
    { number: 3, who: 'Dee Person', grade: 5 },
  ]);
  expect(await all('SELECT (SELECT count(*)::int FROM assignments) AS assignments, (SELECT count(*)::int FROM reports) AS reports')).toEqual([{ assignments: 0, reports: 0 }]);
  await expect(saveStart(db, final, fixed, TERM)).rejects.toThrow('The database already has records, so nothing was saved.');
  await db.close();
});
