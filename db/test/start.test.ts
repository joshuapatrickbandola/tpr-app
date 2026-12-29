import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import readXlsxFile from 'read-excel-file/node';
import { afterAll, beforeAll, expect, it } from 'vitest';
import writeXlsxFile from 'write-excel-file/node';
import { lessonAfter, planStart, type Answer, type Saturday, type Tabs } from '../start/progress.ts';
import { readStart, writeCheck } from '../start/sheets.ts';

const DAYS = ['2026-10-17', '2026-10-24', '2026-11-07'];
const on = (day: string, time = '10:00') => new Date(`${day}T${time}:00Z`);
const came = (answer: Answer | null): Saturday => ({ present: true, answer });
const away: Saturday = { present: false, answer: null };

/** Made-up people: Ana has every report, Ben has gaps, Cara has no tier, Dan sits with Cara. */
function tabs(): Tabs {
  const report = (student: string, session: string | null, subject: string, module: string, next_module: string, written: string) => ({
    student, session, subject, participation: 'Consistently Participates', module, next_module, time_edited: on(written),
  });
  return {
    Students: [
      { student_id: 'S0', fullname: 'Sample, Row', grade_level: 'Grade 5' },
      { student_id: 'S1', fullname: 'Apple, Ana', grade_level: 'Grade 5' },
      { student_id: 'S2', fullname: 'Bean, Ben', grade_level: 'Grade 5' },
      { student_id: 'S3', fullname: 'Corn, Cara', grade_level: 'Grade 6' },
      { student_id: 'S4', fullname: 'Date, Dan', grade_level: 'Grade 6' },
    ],
    Volunteers: [
      { email: 'sample@example.com', fullname: 'Sample Row', role: 'Tutor' },
      { email: 'Tina.Tutor@student.ateneo.edu ', fullname: 'Tina  Tutor', role: 'Tutor' },
      { email: 'dee@student.ateneo.edu', fullname: 'Dee Person', role: 'DEE' },
      { email: 'tina.tutor@student.ateneo.edu', fullname: 'Tino Tutor', role: 'Tutor' },
    ],
    Sessions: [
      { session_id: 'A1', date: on(DAYS[0]!), students: 'S1 ; S2' },
      { session_id: 'A2', date: on(DAYS[0]!), students: 'S3 ; S4' },
      { session_id: 'B1', date: on(DAYS[1]!), students: 'S1 ; S4' },
      { session_id: 'C1', date: on(DAYS[2]!), students: 'S1 ; S2 ; S3' },
      { session_id: 'Z1', date: on('2026-10-10'), students: null },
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
});
