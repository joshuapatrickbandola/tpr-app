import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { planStart, type Plan } from './progress.ts';
import { readStart, writeCheck } from './sheets.ts';

const SATURDAYS = ['2026-10-17', '2026-10-24', '2026-11-07'];
const inExports = (name: string) => fileURLToPath(new URL(`../../exports/${name}`, import.meta.url));

/** Counts only, never a name. */
function summary({ tutees, volunteers, notes }: Plan): string[] {
  const count = (values: (string | number | null)[]) =>
    [...new Set(values)].sort().map((value) => `${value ?? 'none'}: ${values.filter((v) => v === value).length}`).join(', ');
  return [
    `${tutees.length} tutees and ${volunteers.length} volunteers`,
    ...(['math', 'english'] as const).flatMap((subject) => {
      const all = tutees.map((t) => t[subject]);
      return [
        `${subject === 'math' ? 'Math' : 'English'}`,
        `  Tiers: ${count(all.map((p) => p.tier))}`,
        `  Tiers from: ${count(all.map((p) => p.tierFrom))}`,
        `  Next lesson: ${count(all.map((p) => p.lesson))}`,
        `  To check: ${all.filter((p) => p.check.length > 0).length}`,
      ];
    }),
    `Volunteer roles: ${count(volunteers.map((v) => v.role))}`,
    ...notes,
  ];
}

try {
  const file = inExports('Start check.xlsx');
  const countsOnly = process.argv.includes('--counts');
  // It may hold corrections, so it is never replaced.
  if (!countsOnly && existsSync(file)) throw new Error('exports/Start check.xlsx is already there. Rename or delete it to make a new one.');
  const plan = planStart(await readStart(inExports('ERDA_TPR.xlsx'), inExports('Tutee Groupings.xlsx')), SATURDAYS);
  if (!countsOnly) await writeCheck(file, plan, SATURDAYS);
  console.log(summary(plan).join('\n'));
  if (!countsOnly) console.log('\nSaved as exports/Start check.xlsx. Nothing went into a database.');
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Something went wrong.');
  process.exitCode = 1;
}
