import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DAY_NAMES, setDay } from '../seed/day.ts';
import { ROLE_NAMES, setRole } from '../seed/role.ts';
import { seed } from '../seed/seed.ts';
import { createTestDatabase } from './database.ts';

let db: PGlite;
const rows = async (sql: string) => (await db.query(sql)).rows;
const count = async (sql: string) => ((await db.query(`SELECT count(*)::int AS n FROM ${sql}`)).rows[0] as { n: number }).n;

const OPEN = `(SELECT id FROM versions WHERE status = 'open')`;

beforeAll(async () => {
  db = await createTestDatabase();
  await seed(db);
});
afterAll(() => db.close());

describe('sample data', () => {
  it('has the people the handoff asks for', async () => {
    expect(await rows(`SELECT grade, count(*)::int AS n FROM enrollments WHERE version_id = ${OPEN} GROUP BY 1 ORDER BY 1`))
      .toEqual([{ grade: 5, n: 30 }, { grade: 6, n: 30 }]);
    expect(await count(`version_members WHERE version_id = ${OPEN} AND division IS NULL`)).toBe(106);
    expect(
      await rows(`SELECT division, staff_kind, count(*)::int AS n FROM version_members
                  WHERE version_id = ${OPEN} AND division IS NOT NULL GROUP BY 1, 2 ORDER BY 1, 2`),
    ).toEqual(['ERDA', 'DEE', 'DLR'].flatMap((division) => ['deputy', 'pool'].map((staff_kind) => ({ division, staff_kind, n: 1 }))));
  });

  it('has 8 Saturday sessions and one closed earlier version', async () => {
    const sessions = `sessions JOIN rounds r ON r.id = round_id WHERE r.version_id = ${OPEN}`;
    expect(await count(sessions)).toBe(8);
    expect(await count(`sessions WHERE extract(isodow FROM held_on) <> 6`)).toBe(0);
    expect(await rows(`SELECT name FROM versions WHERE status = 'closed'`)).toEqual([{ name: '2526 Second Term' }]);
  });

  it('uses only sample emails and gives everyone a different name', async () => {
    expect(await count(`users WHERE email NOT LIKE 'sample.%@student.ateneo.edu'`)).toBe(0);
    expect(await count(`(SELECT DISTINCT full_name FROM users)`)).toBe(112);
  });

  it('puts 5 tutees in every group, with Math and English in the same cohort', async () => {
    expect(await rows('SELECT DISTINCT count(*)::int AS n FROM group_members GROUP BY group_id')).toEqual([{ n: 5 }]);
    expect(await count(`groups g WHERE NOT EXISTS (SELECT FROM group_members WHERE group_id = g.id)`)).toBe(0);
    expect(
      await count(`(SELECT FROM group_members m JOIN groups g ON g.id = m.group_id
                    GROUP BY m.round_id, m.tutee_id HAVING count(DISTINCT g.cohort) <> 1 OR count(DISTINCT g.slot) <> 2)`),
    ).toBe(0);
  });

  it('gives every tutee a tier in both subjects', async () => {
    expect(await count(`enrollments e WHERE (SELECT count(DISTINCT subject) FROM placements p
                        WHERE p.version_id = e.version_id AND p.tutee_id = e.tutee_id) <> 2`)).toBe(0);
  });

  it('assigns a member of the version to every tutee, never at two tables in one slot', async () => {
    expect(await count('assignments')).toBe(8 * 120 + 2 * 60);
    expect(
      await count(`assignments a JOIN sessions s ON s.id = a.session_id JOIN rounds r ON r.id = s.round_id
                   LEFT JOIN version_members m ON m.version_id = r.version_id AND m.user_id = a.tutor_id
                   WHERE m.user_id IS NULL`),
    ).toBe(0);
    expect(
      await count(`(SELECT FROM assignments a JOIN groups g ON g.id = a.group_id
                    GROUP BY a.session_id, a.tutor_id, g.grade, g.slot HAVING count(DISTINCT g.id) > 1)`),
    ).toBe(0);
  });

  it('marks only lesson 3 of English path A as continued', async () => {
    expect(
      await rows(`SELECT p.subject, p.tier, p.grade, p.lesson, m.number FROM path_lessons p JOIN modules m ON m.id = p.module_id
                  WHERE p.continued AND p.version_id = ${OPEN} ORDER BY p.tier, p.grade`),
    ).toEqual([
      { subject: 'english', tier: 'foundational', grade: 5, lesson: 3, number: 2 },
      { subject: 'english', tier: 'foundational', grade: 6, lesson: 3, number: 2 },
      { subject: 'english', tier: 'basic', grade: 5, lesson: 3, number: 2 },
    ]);
  });

  it('refuses to run again and changes nothing', async () => {
    await expect(seed(db)).rejects.toThrow('already has records');
    expect(await count('users')).toBe(112);
  });
});

describe('test role', () => {
  const EMAIL = 'Sample.Me@student.ateneo.edu';
  const mine = () =>
    rows(`SELECT division, staff_kind FROM version_members JOIN users ON id = user_id WHERE email = 'sample.me@student.ateneo.edu'`);

  it('switches one account between roles, and off the list', async () => {
    await setRole(db, EMAIL, 'tutor');
    expect(await mine()).toEqual([{ division: null, staff_kind: null }]);
    await setRole(db, EMAIL, 'erda-pool');
    expect(await mine()).toEqual([{ division: 'ERDA', staff_kind: 'pool' }]);
    await setRole(db, EMAIL, 'none');
    expect(await mine()).toEqual([]);
    for (const role of ROLE_NAMES) await setRole(db, EMAIL, role);
  });

  it('takes over Sample Tutor 1’s tutees, and gives them back', async () => {
    const taught = (email: string) => count(`assignments JOIN users ON id = tutor_id WHERE email = '${email}'`);
    await setRole(db, EMAIL, 'none');
    const before = await taught('sample.tutor001@student.ateneo.edu');
    await setRole(db, EMAIL, 'tutor');
    expect(await taught('sample.me@student.ateneo.edu')).toBe(before);
    expect(await taught('sample.tutor001@student.ateneo.edu')).toBe(0);
    await setRole(db, EMAIL, 'none');
    expect(await taught('sample.tutor001@student.ateneo.edu')).toBe(before);
  });

  it('refuses unknown roles, a missing email and a database without the sample data', async () => {
    await expect(setRole(db, EMAIL, 'admin')).rejects.toThrow('Choose one of');
    await expect(setRole(db, '', 'tutor')).rejects.toThrow('MY_EMAIL');
    const empty = await createTestDatabase();
    await expect(setRole(empty, EMAIL, 'tutor')).rejects.toThrow('sample data');
    await empty.close();
  });
});

describe('pretend day', () => {
  it('moves Session 7 around today and keeps the sessions a week apart', async () => {
    for (const [name, daysAgo] of [['friday', -1], ['saturday', 0], ['monday', 2], ['tuesday', 3]] as const) {
      await setDay(db, name);
      expect(
        await rows(`SELECT (now() AT TIME ZONE 'Asia/Manila')::date - held_on AS ago,
                           to_char(due_at AT TIME ZONE 'Asia/Manila', 'HH24:MI') AS due,
                           (extended_until AT TIME ZONE 'Asia/Manila')::date - held_on AS extension
                    FROM sessions JOIN rounds r ON r.id = round_id WHERE r.version_id = ${OPEN} AND number = 7`),
      ).toEqual([{ ago: daysAgo, due: '23:59', extension: 2 }]);
    }
    expect(await rows(`SELECT max(held_on) - min(held_on) AS span FROM sessions JOIN rounds r ON r.id = round_id
                       WHERE r.version_id = ${OPEN}`)).toEqual([{ span: 49 }]);
    await expect(setDay(db, 'sunday')).rejects.toThrow(DAY_NAMES.join(', '));
  });
});
