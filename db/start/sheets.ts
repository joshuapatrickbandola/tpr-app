import type { Subject } from '@tpr/shared';
import readXlsxFile from 'read-excel-file/node';
import writeXlsxFile, { type SheetData } from 'write-excel-file/node';
import { MODULES } from '../seed/modules.ts';
import type { Plan, Progress, Row, Saturday, Tabs } from './progress.ts';

const FROM_APP = {
  Students: ['student_id', 'fullname', 'grade_level'],
  Volunteers: ['email', 'fullname', 'role'],
  Sessions: ['session_id', 'date', 'students'],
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

export const YOURS = { tier: 'Your tier', lesson: 'Your lesson', role: 'Your role' };

/** The file to read through and correct before anything is saved. */
export async function writeCheck(file: string, plan: Plan, saturdays: string[]): Promise<void> {
  const subjectTab = (subject: Subject): SheetData => [
    [
      ...['ID', 'Tutee', 'Grade', 'Group', 'Tier', 'Tier from', ...saturdays, 'Next lesson', 'Module', 'Please check'].map((h) => heading(h)),
      heading(YOURS.tier, true),
      heading(YOURS.lesson, true),
    ],
    ...plan.tutees.map((t) => {
      const p = t[subject];
      const module = p.module === null ? '' : `${p.module} ${MODULES[subject][p.module - 1]!.title}${p.refresher ? ' (refresher first)' : ''}`;
      return [
        cell(t.id),
        cell(t.name),
        cell(t.grade),
        cell(`${subject === 'math' ? 'M' : 'E'}${p.group}`),
        cell(p.tier && capital(p.tier)),
        cell(FROM[p.tierFrom]),
        ...p.saturdays.map((s) => cell(saturdayText(s))),
        cell(p.lesson),
        cell(module),
        cell(p.check.join(' ')),
        null,
        null,
      ];
    }),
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
