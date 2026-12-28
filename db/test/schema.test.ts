import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

// A temporary Postgres in memory. These tests never touch the real database.
const db = new PGlite();
const folder = new URL('../migrations/', import.meta.url);

const TUTOR = '00000000-0000-4000-8000-000000000001';
const TUTEE = '00000000-0000-4000-8000-000000000002';
const REPORT = '00000000-0000-4000-8000-000000000003';
const OTHER = '00000000-0000-4000-8000-000000000004';

const UNIQUE = '23505';
const FOREIGN_KEY = '23503';
const CHECK = '23514';

/** Runs the SQL and returns the Postgres error code, or 'accepted'. */
async function attempt(sql: string): Promise<string> {
  try {
    await db.exec(sql);
    return 'accepted';
  } catch (error) {
    return (error as { code: string }).code;
  }
}

const report = (id: string, extra: { subject?: string; tier?: string; finished?: number } = {}) => `
  INSERT INTO reports (id, session_id, tutee_id, subject, tutor_id, module_id, tier, lesson,
                       finished, understanding, participation, ready, submitted_at)
  VALUES ('${id}', 1, '${TUTEE}', '${extra.subject ?? 'math'}', '${TUTOR}', 1, '${extra.tier ?? 'basic'}', 1,
          ${extra.finished ?? 0}, 0, 0, 'yes', now())`;

beforeAll(async () => {
  for (const file of readdirSync(folder).sort()) await db.exec(readFileSync(new URL(file, folder), 'utf8'));
  // Made-up records that every test can build on.
  await db.exec(`
    INSERT INTO users (id, email, full_name) VALUES ('${TUTOR}', 'sample.tutor@student.ateneo.edu', 'Sample Tutor');
    INSERT INTO versions (name, starts_on, ends_on, status, join_code, code_active, created_by) VALUES
      ('Sample Term', '2026-10-03', '2027-01-30', 'open', '7K4M92QX', true, '${TUTOR}'),
      ('Other Term', '2027-02-06', '2027-05-29', 'draft', NULL, false, '${TUTOR}');
    INSERT INTO tutees (id, first_name, last_name) VALUES ('${TUTEE}', 'Sample', 'Tutee');
    INSERT INTO rounds (version_id, name, starts_on) VALUES (1, 'Round 1', '2026-10-03');
    INSERT INTO sessions (round_id, number, held_on, due_at, extended_until, created_by)
      VALUES (1, 1, '2026-10-03', '2026-10-03 23:59:59+08', '2026-10-05 23:59:59+08', '${TUTOR}');
    INSERT INTO groups (round_id, grade, subject, number)
      SELECT 1, 5, s, n FROM unnest(enum_range(NULL::subject)) s, generate_series(1, 6) n ORDER BY s, n;
    INSERT INTO modules (version_id, subject, number, title) VALUES (1, 'math', 1, 'Number Sense');
    INSERT INTO assignments (session_id, tutee_id, subject, group_id, tutor_id, assigned_by)
      VALUES (1, '${TUTEE}', 'math', 1, '${TUTOR}', '${TUTOR}');
  `);
});
beforeEach(() => db.exec('BEGIN'));
afterEach(() => db.exec('ROLLBACK'));
afterAll(() => db.close());

describe('groups', () => {
  it('works out the cohort and slot from the subject and number', async () => {
    const { rows } = await db.query(
      `SELECT subject, cohort, slot, array_agg(number ORDER BY number) AS numbers
       FROM groups GROUP BY 1, 2, 3 ORDER BY 1, 2`,
    );
    expect(rows).toEqual([
      { subject: 'math', cohort: 'A', slot: 1, numbers: [1, 2, 3] },
      { subject: 'math', cohort: 'B', slot: 2, numbers: [4, 5, 6] },
      { subject: 'english', cohort: 'A', slot: 2, numbers: [1, 2, 3] },
      { subject: 'english', cohort: 'B', slot: 1, numbers: [4, 5, 6] },
    ]);
  });

  it('allows one active group per subject, and a new one after leaving', async () => {
    const join = (group: number) =>
      `INSERT INTO group_members (tutee_id, group_id, subject, round_id) VALUES ('${TUTEE}', ${group}, 'math', 1)`;
    expect(await attempt(`${join(1)}; UPDATE group_members SET left_at = now(); ${join(2)}`)).toBe('accepted');
    expect(await attempt(join(3))).toBe(UNIQUE);
  });

  it('refuses a Math membership in an English group', async () => {
    const english = `(SELECT id FROM groups WHERE subject = 'english' AND number = 1)`;
    expect(
      await attempt(`INSERT INTO group_members (tutee_id, group_id, subject, round_id)
                     VALUES ('${TUTEE}', ${english}, 'math', 1)`),
    ).toBe(FOREIGN_KEY);
  });
});

describe('reports', () => {
  it('accepts a report for an assignment', async () => {
    expect(await attempt(report(REPORT))).toBe('accepted');
  });

  it('refuses a second report for the same tutee, subject and session', async () => {
    expect(await attempt(`${report(REPORT)}; ${report(OTHER)}`)).toBe(UNIQUE);
  });

  it('refuses a report without an assignment', async () => {
    expect(await attempt(report(REPORT, { subject: 'english' }))).toBe(FOREIGN_KEY);
  });

  it('refuses an answer that is not a choice on the form', async () => {
    expect(await attempt(report(REPORT, { finished: 4 }))).toBe(CHECK);
  });

  it('keeps an assignment that has a report', async () => {
    expect(await attempt(`${report(REPORT)}; DELETE FROM assignments`)).toBe(FOREIGN_KEY);
  });
});

describe('tiers and placements', () => {
  it.each([
    ['reports', report(REPORT, { tier: 'advanced' })],
    [
      'placements',
      `INSERT INTO placements (version_id, tutee_id, subject, tier, lesson) VALUES (1, '${TUTEE}', 'math', 'advanced', 1)`,
    ],
    [
      'assessments',
      `INSERT INTO assessments (version_id, tutee_id, subject, to_tier, recorded_by)
       VALUES (1, '${TUTEE}', 'math', 'advanced', '${TUTOR}')`,
    ],
    [
      'lesson paths',
      `INSERT INTO path_lessons (version_id, subject, tier, grade, lesson, module_id) VALUES (1, 'math', 'advanced', 5, 1, 1)`,
    ],
  ])('refuses Advanced Math in %s', async (_name, sql) => {
    expect(await attempt(sql)).toBe(CHECK);
  });

  it('allows Advanced English', async () => {
    expect(
      await attempt(`INSERT INTO placements (version_id, tutee_id, subject, tier, lesson)
                     VALUES (1, '${TUTEE}', 'english', 'advanced', 1)`),
    ).toBe('accepted');
  });

  it('moves a tutee only once per report', async () => {
    const move = `INSERT INTO placements (version_id, tutee_id, subject, tier, lesson, report_id)
                  VALUES (1, '${TUTEE}', 'math', 'basic', 2, '${REPORT}')`;
    expect(await attempt(`${report(REPORT)}; ${move}; ${move}`)).toBe(UNIQUE);
  });

  it('refuses a lesson path that uses another version’s module', async () => {
    expect(
      await attempt(`INSERT INTO path_lessons (version_id, subject, tier, grade, lesson, module_id)
                     VALUES (2, 'math', 'basic', 5, 1, 1)`),
    ).toBe(FOREIGN_KEY);
  });
});

describe('people and versions', () => {
  it.each([
    ['an email with capitals', `INSERT INTO users (email, full_name) VALUES ('Sample@student.ateneo.edu', 'Sample')`, CHECK],
    ['a repeated email', `INSERT INTO users (email, full_name) VALUES ('sample.tutor@student.ateneo.edu', 'Sample')`, UNIQUE],
    ['a code with lookalike characters', `UPDATE versions SET join_code = '7K4M92Q0' WHERE id = 1`, CHECK],
    ['an active code on a closed version', `UPDATE versions SET status = 'closed' WHERE id = 1`, CHECK],
    ['a version that ends before it starts', `UPDATE versions SET ends_on = '2026-01-01' WHERE id = 1`, CHECK],
    [
      'a division without deputy or pool',
      `INSERT INTO version_members (version_id, user_id, division) VALUES (1, '${TUTOR}', 'ERDA')`,
      CHECK,
    ],
    ['a photo without consent', `UPDATE tutees SET photo_key = 'sample.jpg'`, CHECK],
    [
      'module feedback with no answers',
      `INSERT INTO module_feedback (id, tutor_id, module_id, round_id) VALUES ('${OTHER}', '${TUTOR}', 1, 1)`,
      CHECK,
    ],
  ])('refuses %s', async (_name, sql, code) => {
    expect(await attempt(sql)).toBe(code);
  });

  it('allows one waiting join request at a time', async () => {
    const ask = `INSERT INTO join_requests (version_id, user_id, asked_role) VALUES (1, '${TUTOR}', 'tutor')`;
    expect(await attempt(`${ask}; UPDATE join_requests SET status = 'declined'; ${ask}`)).toBe('accepted');
    expect(await attempt(ask)).toBe(UNIQUE);
  });
});
