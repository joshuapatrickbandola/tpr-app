import { fileURLToPath } from 'node:url';
import type { Term } from './save.ts';

const inExports = (name: string) => fileURLToPath(new URL(`../../exports/${name}`, import.meta.url));

export const APP_FILE = inExports('ERDA_TPR.xlsx');
export const GROUPINGS_FILE = inExports('Tutee Groupings.xlsx');
export const CHECK_FILE = inExports('Start check.xlsx');

export const TERM: Term = {
  name: '2627 Second Semester',
  // It starts with the first semester's Saturdays, because their attendance is part of it.
  startsOn: '2026-10-17',
  endsOn: '2027-03-13',
  saturdays: ['2026-10-17', '2026-10-24', '2026-11-07'],
};
