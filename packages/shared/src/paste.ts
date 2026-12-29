import type { Division } from './versions.ts';

/** Deputies aren't here: they are set by email, one for each division. */
export const NEW_ROLES = ['tutor', 'ERDA pool', 'DEE pool', 'DLR pool'] as const;
export type NewRole = (typeof NEW_ROLES)[number];

export interface NewPerson {
  name: string;
  email: string;
  role: NewRole;
}
export interface NewTutee {
  lastName: string;
  firstName: string;
  grade: 5 | 6;
}

export function divisionOf(role: NewRole): Division | null {
  return role === 'tutor' ? null : (role.split(' ')[0] as Division);
}

/** Every line read, or the first line that needs fixing. */
export type Pasted<T> = { rows: T[]; problem: null } | { rows: null; problem: string };

/** One row per line, with commas or, when copied from a spreadsheet, tabs. Blank lines are skipped. */
function readLines<T>(text: string, read: (cells: string[]) => T | string): Pasted<T> {
  const rows: T[] = [];
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const row = read(line.split(line.includes('\t') ? '\t' : ',').map((cell) => cell.trim()));
    if (typeof row === 'string') return { rows: null, problem: `Line ${i + 1}: ${row}` };
    rows.push(row);
  }
  return { rows, problem: null };
}

/** One title per line, in order. A number in front, such as "3." or "3)", is dropped. */
export function readTitles(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^\d+[.)]\s*/, ''))
    .filter(Boolean);
}

/** "Name, email, role". A name may have commas in it. Without a role they are a tutor. */
export function readPeople(text: string): Pasted<NewPerson> {
  return readLines(text, (cells) => {
    const at = cells.findIndex((cell) => cell.includes('@'));
    const name = cells.slice(0, Math.max(at, 0)).filter(Boolean).join(', ');
    if (!name) return 'write it as Name, email, tutor.';
    const typed = cells.slice(at + 1).filter(Boolean).join(' ').replace(/\s+/g, ' ').toLowerCase() || 'tutor';
    if (typed === 'pool') return 'say which pool, such as DEE pool.';
    const role = NEW_ROLES.find((r) => r.toLowerCase() === typed);
    return role ? { name, email: cells[at]!.toLowerCase(), role } : 'end it with tutor, ERDA pool, DEE pool or DLR pool.';
  });
}

/** "Last name, First name, Grade" */
export function readTutees(text: string): Pasted<NewTutee> {
  return readLines(text, (cells) => {
    const [lastName, firstName, typed, ...more] = cells;
    if (!lastName || !firstName || !typed || more.some(Boolean)) return 'write it as Last name, First name, Grade.';
    const grade = /^(?:grade\s*)?([56])$/i.exec(typed)?.[1];
    return grade ? { lastName, firstName, grade: grade === '5' ? 5 : 6 } : 'the grade must be 5 or 6.';
  });
}
