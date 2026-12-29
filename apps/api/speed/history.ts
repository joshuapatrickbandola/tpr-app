import type { createTestDatabase } from '@tpr/db/testing';

type TestDatabase = Awaited<ReturnType<typeof createTestDatabase>>;

// Only for a temporary database. Both functions turn off the foreign key checks to go faster.

/** Fills in the open term up to Session 6. */
export async function fillOpenTerm(db: TestDatabase, open: number): Promise<void> {
  await db.exec(`SET session_replication_role = replica; ${recordsFor(open, 6)} SET session_replication_role = DEFAULT; ANALYZE;`);
}

/** Adds closed terms with made-up records, each like a full real one: 60 tutees, 106 tutors, 16 sessions and every report. */
export async function addOldTerms(db: TestDatabase, open: number, terms: number): Promise<void> {
  await db.exec(`SET session_replication_role = replica;
    CREATE TEMP TABLE people AS SELECT user_id, division, staff_kind, row_number() OVER (ORDER BY division, staff_kind, user_id) AS n FROM version_members WHERE version_id = ${open};
    CREATE TEMP TABLE kids AS SELECT tutee_id, grade, row_number() OVER (ORDER BY tutee_id) AS n FROM enrollments WHERE version_id = ${open};
    CREATE TEMP TABLE seats AS SELECT DISTINCT a.tutee_id, a.subject, g.grade, g.number, a.tutor_id FROM assignments a JOIN groups g ON g.id = a.group_id
      JOIN sessions s ON s.id = a.session_id JOIN rounds r ON r.id = s.round_id WHERE r.version_id = ${open} AND s.number = 1;`);
  for (let term = 1; term <= terms; term++) {
    // Half the tutors and all the tutees are new each term.
    await db.exec(`
      CREATE TEMP TABLE t AS WITH v AS (
        INSERT INTO versions (name, starts_on, ends_on, status, created_by, closed_at)
        SELECT 'Old Term ${term}', date '2026-01-01' - ${term * 180}, date '2026-01-01' - ${term * 180 - 170}, 'closed', user_id, now() FROM people LIMIT 1 RETURNING id
      ), r AS (INSERT INTO rounds (version_id, name, starts_on) SELECT id, 'Round 1', date '2026-01-01' - ${term * 180} FROM v RETURNING id)
      SELECT v.id AS version_id, r.id AS round_id FROM v, r;
      CREATE TEMP TABLE new_people AS SELECT user_id AS old_id, division, staff_kind, CASE WHEN n % 2 = 0 THEN gen_random_uuid() ELSE user_id END AS id FROM people;
      CREATE TEMP TABLE new_kids AS SELECT tutee_id AS old_id, grade, gen_random_uuid() AS id FROM kids;
      INSERT INTO users (id, email, full_name) SELECT id, 'sample.' || replace(id::text, '-', '') || '@student.ateneo.edu', 'Sample Person' FROM new_people WHERE id <> old_id;
      INSERT INTO tutees (id, first_name, last_name) SELECT id, 'Sample', 'Tutee ' || left(id::text, 8) FROM new_kids;
      INSERT INTO version_members (version_id, user_id, division, staff_kind, joined_at) SELECT t.version_id, p.id, division, staff_kind, now() FROM t, new_people p;
      INSERT INTO enrollments (version_id, tutee_id, grade) SELECT t.version_id, id, grade FROM t, new_kids;
      INSERT INTO modules (version_id, subject, number, title, objectives) SELECT t.version_id, subject, number, title, objectives FROM t, modules m WHERE m.version_id = ${open};
      INSERT INTO path_lessons SELECT t.version_id, l.subject, l.tier, l.grade, l.lesson, n.id, l.continued FROM t, path_lessons l
        JOIN modules o ON o.id = l.module_id JOIN modules n ON (n.subject, n.number) = (o.subject, o.number) WHERE l.version_id = ${open} AND n.version_id = t.version_id;
      INSERT INTO form_options (version_id, question, subject, label, sort, exclusive, needs_assignments)
        SELECT t.version_id, question, subject, label, sort, exclusive, needs_assignments FROM t, form_options WHERE form_options.version_id = ${open};
      INSERT INTO groups (round_id, grade, subject, number) SELECT t.round_id, g, s, n FROM t, unnest(ARRAY[5, 6]) g, unnest(enum_range(NULL::subject)) s, generate_series(1, 6) n;
      INSERT INTO sessions (round_id, number, held_on, due_at, extended_until, created_by)
        SELECT t.round_id, n, d, d + interval '1 day', d + interval '3 days', (SELECT id FROM new_people LIMIT 1)
        FROM t, generate_series(1, 16) n, LATERAL (SELECT date '2026-01-01' - ${term * 180} + n::int * 7 AS d) x;
      INSERT INTO group_members (tutee_id, group_id, subject, round_id) SELECT k.id, g.id, s.subject, t.round_id FROM t, seats s
        JOIN new_kids k ON k.old_id = s.tutee_id JOIN groups g ON (g.grade, g.subject, g.number) = (s.grade, s.subject, s.number) WHERE g.round_id = t.round_id;
      INSERT INTO assignments (session_id, tutee_id, subject, group_id, tutor_id, assigned_by)
        SELECT ses.id, k.id, s.subject, g.id, p.id, p.id FROM t JOIN sessions ses ON ses.round_id = t.round_id, seats s
        JOIN new_kids k ON k.old_id = s.tutee_id JOIN new_people p ON p.old_id = s.tutor_id JOIN groups g ON (g.grade, g.subject, g.number) = (s.grade, s.subject, s.number) WHERE g.round_id = t.round_id;
      INSERT INTO tutee_attendance (session_id, tutee_id, status, marked_by) SELECT ses.id, k.id, 'present', (SELECT id FROM new_people LIMIT 1) FROM t JOIN sessions ses ON ses.round_id = t.round_id, new_kids k;
      INSERT INTO tutor_attendance (session_id, tutor_id, grade, status, marked_by)
        SELECT DISTINCT a.session_id, a.tutor_id, g.grade, 'present'::presence, a.tutor_id FROM t JOIN sessions ses ON ses.round_id = t.round_id JOIN assignments a ON a.session_id = ses.id JOIN groups g ON g.id = a.group_id;`);
    const { rows } = await db.query<{ version_id: number }>('SELECT version_id FROM t');
    await db.exec(`${recordsFor(rows[0]!.version_id, 16)} DROP TABLE t; DROP TABLE new_people; DROP TABLE new_kids;`);
  }
  await db.exec('SET session_replication_role = DEFAULT; ANALYZE;');
}

/**
 * Every report of a version's first sessions, each with 5 choices, a lesson move, a sent-entry record and a log line.
 * Each tutor also leaves a comment and feedback on one module.
 */
const recordsFor = (version: number, sessions: number) => `
  CREATE TEMP TABLE added AS
    SELECT gen_random_uuid() AS id, a.session_id, a.tutee_id, a.subject, a.tutor_id, m.id AS module_id, 1 + s.number % 6 AS lesson, s.due_at, r.id AS round_id
    FROM rounds r JOIN sessions s ON s.round_id = r.id AND s.number <= ${sessions} JOIN assignments a ON a.session_id = s.id
    JOIN modules m ON m.version_id = r.version_id AND m.subject = a.subject AND m.number = 1 + s.number % 6 WHERE r.version_id = ${version} ORDER BY s.number;
  INSERT INTO reports (id, session_id, tutee_id, subject, tutor_id, module_id, tier, lesson, finished, understanding, participation, ready, notes, opened_at, submitted_at)
    SELECT id, session_id, tutee_id, subject, tutor_id, module_id, 'basic', lesson, 1, 1, 1, 'yes', repeat('Sample note. ', 20), due_at, due_at FROM added;
  INSERT INTO report_options (report_id, option_id)
    SELECT added.id, o.id FROM added, (SELECT id FROM form_options WHERE version_id = ${version} ORDER BY id LIMIT 5) o;
  INSERT INTO placements (version_id, tutee_id, subject, tier, lesson, report_id)
    SELECT ${version}, tutee_id, subject, 'basic', lesson, id FROM added ORDER BY due_at;
  INSERT INTO mutations (id, user_id, kind, result) SELECT gen_random_uuid(), tutor_id, 'report', '{"status":"saved","version":1}' FROM added;
  INSERT INTO audit_log (version_id, user_id, action, entity, entity_id, happened_at) SELECT ${version}, tutor_id, 'sample', 'report', id::text, due_at FROM added;
  INSERT INTO module_feedback (id, tutor_id, module_id, round_id, worked)
    SELECT gen_random_uuid(), tutor_id, min(module_id), min(round_id), repeat('Sample feedback. ', 10) FROM added GROUP BY tutor_id;
  INSERT INTO comments (id, version_id, author_id, about, body)
    SELECT gen_random_uuid(), ${version}, tutor_id, 'app', repeat('Sample comment. ', 10) FROM added GROUP BY tutor_id;
  DROP TABLE added;`;
