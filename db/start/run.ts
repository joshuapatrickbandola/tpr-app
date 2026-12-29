import { existsSync } from 'node:fs';
import { planStart, type Plan } from './progress.ts';
import { readStart, writeCheck } from './sheets.ts';
import { APP_FILE, CHECK_FILE, GROUPINGS_FILE, TERM } from './term.ts';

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
  const countsOnly = process.argv.includes('--counts');
  // It may hold corrections, so it is never replaced.
  if (!countsOnly && existsSync(CHECK_FILE)) throw new Error('exports/Start check.xlsx is already there. Rename or delete it to make a new one.');
  const plan = planStart(await readStart(APP_FILE, GROUPINGS_FILE), TERM.saturdays);
  if (!countsOnly) await writeCheck(CHECK_FILE, plan, TERM.saturdays);
  console.log(summary(plan).join('\n'));
  if (!countsOnly) console.log('\nSaved as exports/Start check.xlsx. Nothing went into a database.');
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Something went wrong.');
  process.exitCode = 1;
}
