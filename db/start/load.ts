import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import pg from 'pg';
import { applyCheck } from './corrections.ts';
import { planStart } from './progress.ts';
import { saveStart } from './save.ts';
import { readCheck, readStart } from './sheets.ts';
import { APP_FILE, CHECK_FILE, GROUPINGS_FILE, TERM } from './term.ts';

/** Saves the corrected plan into the real, empty database. */
try {
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL in apps/api/.live.vars first.');
  if (!existsSync(CHECK_FILE)) throw new Error('Run npm run start:check first, and read through exports/Start check.xlsx.');
  const tabs = await readStart(APP_FILE, GROUPINGS_FILE);
  const plan = planStart(tabs, TERM.saturdays);
  const check = await readCheck(CHECK_FILE, plan);
  const final = applyCheck(plan, check);

  const typed = (['math', 'english'] as const).flatMap((s) => [...check.tutees[s].values()]).filter((t) => t.tier || t.lesson).length;
  const staff = (kind: string) => final.volunteers.filter((v) => v.role.staffKind === kind).length;
  console.log(`${TERM.name}, ${TERM.startsOn} to ${TERM.endsOn}`);
  console.log(`${final.tutees.length} tutees, with ${typed} of your tier and lesson corrections`);
  console.log(`${final.volunteers.length} volunteers, with ${staff('deputy')} deputies and ${staff('pool')} pools`);
  console.log(`${TERM.saturdays.length} past Saturdays with attendance`);
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await ask.question('Type SAVE to put this in the real database: ');
  ask.close();
  if (answer.trim() !== 'SAVE') throw new Error('Nothing was saved.');

  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  try {
    await db.connect();
    const notes = await saveStart(db, final, tabs, TERM);
    console.log(['Saved.', ...notes].join('\n'));
  } finally {
    await db.end().catch(() => {});
  }
} catch (error) {
  // The message only, because database errors can carry the password or a person's details.
  console.error(error instanceof Error ? error.message : 'Something went wrong.');
  process.exitCode = 1;
}
