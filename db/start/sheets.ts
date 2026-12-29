import type { Subject } from '@tpr/shared';
import readXlsxFile from 'read-excel-file/node';
import writeXlsxFile, { type SheetData } from 'write-excel-file/node';
import { MODULES } from '../seed/modules.ts';
import { volunteerKey, type Plan, type Progress, type Row, type Saturday, type Tabs } from './progress.ts';

const FROM_APP = {
  Students: ['student_id', 'fullname', 'grade_level', 'allow_assignments', 'conditions', 'parent_name', 'phone', 'address', 'preferred_hospital'],
  Volunteers: ['volunteer_id', 'email', 'fullname', 'role', 'contact', 'fb_link', 'contact_person', 'contact_information'],
  Sessions: ['session_id', 'date', 'time', 'students', 'volunteers'],
  Reports: ['student', 'session', 'subject', 'participation', 'module', 'next_module', 'time_edited'],
  Groups: ['name', 'type', 'students'],
  Modules: ['module_id', 'title'],
};
const FROM_GROUPINGS = {
  'G5 Roster': ['Student', 'Math tier', 'English tier'],
  'G6 Roster': ['Student', 'Math tier', 'English tier'],
};

async function readTabs(file: string, wanted: Record<string, string[]>): Promise<Record<string, Row[]>> {
  const sheets = await readXlsxFile(file);
  return Object.fromEntries(
    Object.entries(wanted).map(([tab, headings]) => {
      const [first, ...rows] = sheets.find((s) => s.sheet === tab)?.data ?? [];
      if (!first) throw new Error(`The file has no "${tab}" tab.`);
      const names = first.map((h) => String(h ?? '').trim());
      const missing = headings.filter((h) => !names.includes(h));
      if (missing.length > 0) throw new Error(`The "${tab}" tab has no column called ${missing.join(' or ')}.`);
      // Rows below the list can hold formulas and notes, so a row needs its first wanted column.
      return [
        tab,
        rows
          .map((row): Row => Object.fromEntries(names.map((name, i) => [name, row[i] ?? null])))
          .filter((row) => row[headings[0]!] !== null && row[headings[0]!] !== ''),
      ];
    }),
  );
}

export async function readStart(appFile: string, groupingsFile: string): Promise<Tabs> {
  const [app, groupings] = await Promise.all([readTabs(appFile, FROM_APP), readTabs(groupingsFile, FROM_GROUPINGS)]);
  return { ...app, ...groupings } as Tabs;
}

const FROM: Record<Progress['tierFrom'], string> = {
  groupings: 'Groupings file',
  reports: "Tutors' reports",
  group: 'Rest of the group',
  nowhere: 'Not found',
};
const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

function saturdayText({ present, answer }: Saturday): string {
  if (!present) return 'Absent';
  if (answer === null) return 'Present, no report';
  return { yes: 'Ready', review: 'Ready, with a refresher', no: 'Not ready' }[answer];
}

const heading = (value: string, yours = false) => ({
  value,
  fontWeight: 'bold' as const,
  wrap: true,
  backgroundColor: yours ? '#FFF2B3' : '#DDEBDD',
});
const cell = (value: string | number | null) => (value === null || value === '' ? null : { value, wrap: true });

const YOURS = { tier: 'Your tier', lesson: 'Your lesson', role: 'Your role' };

type Value = string | number | null;

/** What the program worked out, one row for each tutee, starting with the ID. */
function tuteeRows(plan: Plan, subject: Subject): Value[][] {
  return plan.tutees.map((t) => {
    const p = t[subject];
    const module = p.module === null ? '' : `${p.module} ${MODULES[subject][p.module - 1]!.title}${p.refresher ? ' (refresher first)' : ''}`;
    return [
      t.id,
      t.name,
      t.grade,
      `${subject === 'math' ? 'M' : 'E'}${p.group}`,
      p.tier && capital(p.tier),
      FROM[p.tierFrom],
      ...p.saturdays.map(saturdayText),
      p.lesson,
      module,
      p.check.join(' '),
    ];
  });
}

/** The file to read through and correct before anything is saved. */
export async function writeCheck(file: string, plan: Plan, saturdays: string[]): Promise<void> {
  const subjectTab = (subject: Subject): SheetData => [
    [
      ...['ID', 'Tutee', 'Grade', 'Group', 'Tier', 'Tier from', ...saturdays, 'Next lesson', 'Module', 'Please check'].map((h) => heading(h)),
      heading(YOURS.tier, true),
      heading(YOURS.lesson, true),
    ],
    ...tuteeRows(plan, subject).map((row) => [...row.map(cell), null, null]),
  ];
  const widths = (...all: number[]) => all.map((width) => ({ width }));
  const tutees = widths(13, 34, 7, 7, 14, 17, ...saturdays.map(() => 18), 8, 32, 50, 14, 10);
  await writeXlsxFile([
    { sheet: 'Math', data: subjectTab('math'), columns: tutees, stickyRowsCount: 1, stickyColumnsCount: 2 },
    { sheet: 'English', data: subjectTab('english'), columns: tutees, stickyRowsCount: 1, stickyColumnsCount: 2 },
    {
      sheet: 'Volunteers',
      data: [
        [...['Volunteer', 'Email', 'Role', 'Please check'].map((h) => heading(h)), heading(YOURS.role, true)],
        ...plan.volunteers.map((v) => [cell(v.name), cell(v.email), cell(v.role), cell(v.check.join(' ')), null]),
      ],
      columns: widths(34, 40, 10, 40, 16),
      stickyRowsCount: 1,
    },
    { sheet: 'Notes', data: [[heading('What was left out or fixed')], ...plan.notes.map((n) => [cell(n)])], columns: widths(100) },
  ]).toFile(file);
}

export interface Check {
  /** By tutee ID. `row` is the row in the sheet, for messages without names. */
  tutees: Record<Subject, Map<string, { row: number; tier: string; lesson: string }>>;
  /** By `volunteerKey`. */
  roles: Map<string, { row: number; role: string }>;
}

/** Reads the corrections back. The rest of the sheet must still match the plan, so nothing old gets saved. */
export async function readCheck(file: string, plan: Plan): Promise<Check> {
  const sheets = await readXlsxFile(file);
  const text = (value: unknown) => (value == null ? '' : String(value).trim());
  const open = (tab: string, headings: string[]) => {
    const [first, ...rows] = sheets.find((s) => s.sheet === tab)?.data ?? [];
    const at = headings.map((h) => first?.findIndex((name) => text(name) === h) ?? -1);
    if (at.includes(-1)) throw new Error(`The "${tab}" tab of the check sheet is missing a column. Make a new one.`);
    return { rows, at };
  };
  const readTutees = (tab: string, subject: Subject) => {
    const { rows, at } = open(tab, ['ID', YOURS.tier, YOURS.lesson]);
    const typed = new Map(rows.map((r, i) => [text(r[at[0]!]), { row: i + 2, cells: r, tier: text(r[at[1]!]), lesson: text(r[at[2]!]) }]));
    const expected = tuteeRows(plan, subject);
    for (const cells of expected) {
      const found = typed.get(text(cells[0]));
      if (!found) throw new Error(`A tutee is missing from the "${tab}" tab of the check sheet.`);
      if (cells.some((value, i) => text(value) !== text(found.cells[i]))) {
        throw new Error(`Row ${found.row} of the "${tab}" tab changed outside the yellow columns, or your other files changed after the sheet was made.`);
      }
    }
    return new Map(expected.map(([id]) => [String(id), typed.get(String(id))!]));
  };
  const { rows, at } = open('Volunteers', ['Volunteer', 'Email', YOURS.role]);
  return {
    tutees: { math: readTutees('Math', 'math'), english: readTutees('English', 'english') },
    roles: new Map(rows.map((r, i) => [volunteerKey(text(r[at[1]!]), text(r[at[0]!])), { row: i + 2, role: text(r[at[2]!]) }])),
  };
}
