import { divisionOf, type CopyPreview, type CreateVersion, type Division } from '@tpr/shared';
import { select, type Database } from './database';

/** What a copy of this version would bring. */
export async function previewCopy(db: Database, versionId: number): Promise<CopyPreview> {
  const [[version], modules, tutors, tutees] = await Promise.all([
    select<{ name: string }>(db, 'SELECT name FROM versions WHERE id = $1', [versionId]),
    select<CopyPreview['modules'][number]>(
      db,
      `SELECT id, subject, number, title, EXISTS (SELECT FROM module_files WHERE module_id = m.id) AS "hasPdfs"
       FROM modules m WHERE version_id = $1 ORDER BY subject, number`,
      [versionId],
    ),
    select<CopyPreview['tutors'][number]>(
      db,
      `SELECT u.id, u.full_name AS name, u.email FROM version_members m JOIN users u ON u.id = m.user_id
       WHERE m.version_id = $1 AND m.division IS NULL AND m.removed_at IS NULL ORDER BY u.full_name, u.email`,
      [versionId],
    ),
    select<CopyPreview['tutees'][number]>(
      db,
      `SELECT t.id, t.first_name AS "firstName", t.last_name AS "lastName", e.grade FROM enrollments e JOIN tutees t ON t.id = e.tutee_id
       WHERE e.version_id = $1 AND e.left_at IS NULL ORDER BY t.last_name, t.first_name, t.id`,
      [versionId],
    ),
  ]);
  return { ...version!, modules, tutors, tutees };
}

export type CreateResult = { id: number } | { problem: string };

/**
 * Finds the profile each new tutee should use. Someone from the old version who left, or isn't coming along,
 * keeps the profile they had. Someone who is coming along can't be added again.
 */
async function findProfiles(db: Database, input: CreateVersion): Promise<{ ids: string[] } | { problem: string }> {
  if (input.tutees.length === 0) return { ids: [] };
  const known = await select<{ id: string; name: string; grade: number; left: boolean }>(
    db,
    `SELECT t.id, lower(t.first_name || ' ' || t.last_name) AS name, e.grade, e.left_at IS NOT NULL AS left
     FROM enrollments e JOIN tutees t ON t.id = e.tutee_id WHERE e.version_id = $1 ORDER BY e.left_at DESC NULLS FIRST`,
    [input.copyFrom],
  );
  const ids: string[] = [];
  for (const { firstName, lastName } of input.tutees) {
    const same = known.filter((k) => k.name === `${firstName} ${lastName}`.toLowerCase());
    if (!input.empty && same.some((k) => !k.left && !input.leaveOutTutees.includes(k.id) && !(input.newSchoolYear && k.grade === 6))) {
      return { problem: `${firstName} ${lastName} is already coming along. Go back and take them off the list of new tutees.` };
    }
    ids.push(same[0]?.id ?? crypto.randomUUID());
  }
  return { ids };
}

/**
 * Saves a draft copied from another version, in one statement, so it is all saved or not at all.
 * The old version is only read. Reports, attendance, assignments, sessions, comments and feedback stay behind.
 * An empty version takes only the form choices and the tiers' module numbers.
 * PDFs aren't copied: both versions point to the same file until someone replaces one, which adds a new file.
 */
export async function createVersion(db: Database, userId: string, input: CreateVersion): Promise<CreateResult> {
  const deputies = (['ERDA', 'DEE', 'DLR'] as Division[]).flatMap((division) => {
    const email = input.deputies[division];
    // Google gives the real name when they first sign in.
    return email ? [{ division, email, kind: 'deputy', name: email.split('@')[0]! }] : [];
  });
  const added = input.people.map(({ name, email, role }) => ({ division: divisionOf(role), email, kind: role === 'tutor' ? null : 'pool', name }));
  const people = [...deputies, ...added];
  if (input.empty) {
    const untitled = await select(db, 'SELECT id FROM modules WHERE version_id = $1 AND id <> ALL ($2::int[]) LIMIT 1', [
      input.copyFrom,
      input.replaceModules.map((m) => m.id),
    ]);
    if (untitled.length > 0) return { problem: 'Type a title for every module.' };
  }
  const profiles = await findProfiles(db, input);
  if ('problem' in profiles) return profiles;
  const rows = await select<{ id: number }>(
    db,
    `WITH v AS (
       INSERT INTO versions (name, starts_on, ends_on, copied_from, created_by) VALUES ($2, $3::date, $4::date, CASE WHEN NOT $20::boolean THEN $1::int END, $5::uuid) RETURNING id
     ), people AS (
       INSERT INTO users (email, full_name) SELECT * FROM unnest($6::text[], $10::text[])
       ON CONFLICT (email) DO UPDATE SET email = excluded.email RETURNING id, email
     ), staff AS (
       INSERT INTO version_members (version_id, user_id, division, staff_kind)
       SELECT v.id, people.id, p.division, p.kind
       FROM v, unnest($6::text[], $7::text[]::division[], $11::text[]::staff_kind[]) AS p (email, division, kind) JOIN people USING (email)
     ), tutors AS (
       INSERT INTO version_members (version_id, user_id)
       SELECT v.id, m.user_id FROM v, version_members m
       WHERE m.version_id = $1 AND m.division IS NULL AND m.removed_at IS NULL AND m.user_id NOT IN (SELECT id FROM people)
         AND m.user_id <> ALL ($12::uuid[]) AND NOT $20::boolean
     ), added AS (
       INSERT INTO modules (version_id, subject, number, title, objectives)
       SELECT v.id, m.subject, m.number, coalesce(new.title, m.title), CASE WHEN new.id IS NULL THEN m.objectives ELSE '{}' END
       FROM v, modules m LEFT JOIN unnest($18::int[], $19::text[]) AS new (id, title) ON new.id = m.id WHERE m.version_id = $1 RETURNING id, subject, number
     ), pairs AS (
       SELECT old.id AS old_id, added.id AS new_id FROM modules old JOIN added USING (subject, number) WHERE old.version_id = $1
     ), files AS (
       INSERT INTO module_files (module_id, kind, file_key, uploaded_by, uploaded_at)
       SELECT pairs.new_id, f.kind, f.file_key, f.uploaded_by, f.uploaded_at
       FROM pairs JOIN (SELECT DISTINCT ON (module_id, kind) * FROM module_files ORDER BY module_id, kind, version DESC) f ON f.module_id = pairs.old_id
       WHERE pairs.old_id <> ALL ($18::int[])
     ), paths AS (
       INSERT INTO path_lessons (version_id, subject, tier, grade, lesson, module_id, continued)
       SELECT v.id, l.subject, l.tier, l.grade, l.lesson, pairs.new_id, l.continued
       FROM v, path_lessons l JOIN pairs ON pairs.old_id = l.module_id WHERE l.version_id = $1
     ), choices AS (
       INSERT INTO form_options (version_id, question, subject, label, sort, exclusive, active, needs_assignments)
       SELECT v.id, o.question, o.subject, o.label, o.sort, o.exclusive, o.active, o.needs_assignments FROM v, form_options o WHERE o.version_id = $1
     ), round AS (
       INSERT INTO rounds (version_id, name, starts_on, ends_on) SELECT id, 'Round 1', $3::date, $4::date FROM v RETURNING id
     ), empty_groups AS (
       INSERT INTO groups (round_id, grade, subject, number)
       SELECT round.id, grade, subject, number
       FROM round, unnest(ARRAY[5, 6]) AS grade, unnest(enum_range(NULL::subject)) AS subject, generate_series(1, 6) AS number
     ), kept AS (
       -- In a new school year, Grade 5 becomes Grade 6 and Grade 6 leaves.
       SELECT tutee_id, CASE WHEN $8::boolean THEN 6 ELSE grade END AS grade FROM enrollments
       WHERE version_id = $1 AND left_at IS NULL AND NOT ($8::boolean AND grade = 6) AND tutee_id <> ALL ($13::uuid[])
         AND NOT $20::boolean
     ), profiles AS (
       INSERT INTO tutees (id, first_name, last_name) SELECT * FROM unnest($14::uuid[], $15::text[], $16::text[])
       ON CONFLICT (id) DO UPDATE SET id = excluded.id RETURNING id
     ), private AS (
       INSERT INTO tutee_private (tutee_id) SELECT id FROM profiles ON CONFLICT DO NOTHING
     ), enrolled AS (
       INSERT INTO enrollments (version_id, tutee_id, grade)
       SELECT v.id, tutee_id, grade FROM v, kept
       UNION ALL SELECT v.id, profiles.id, t.grade FROM v, profiles JOIN unnest($14::uuid[], $17::smallint[]) AS t (id, grade) USING (id)
     ), placed AS (
       INSERT INTO placements (version_id, tutee_id, subject, tier, lesson)
       SELECT v.id, p.tutee_id, p.subject, p.tier, 1
       FROM v, (SELECT DISTINCT ON (tutee_id, subject) tutee_id, subject, tier FROM placements WHERE version_id = $1 ORDER BY tutee_id, subject, id DESC) p
       WHERE $9::boolean AND p.tutee_id IN (SELECT tutee_id FROM kept)
     ), logged AS (
       INSERT INTO audit_log (version_id, user_id, action, entity, entity_id, happened_at)
       SELECT id, $5::uuid, 'create_version', 'version', id::text, now() FROM v
     )
     SELECT id FROM v`,
    [
      input.copyFrom, input.name, input.startsOn, input.endsOn, userId,
      people.map((p) => p.email), people.map((p) => p.division), input.newSchoolYear, input.keepTiers,
      people.map((p) => p.name), people.map((p) => p.kind), input.leaveOutTutors, input.leaveOutTutees,
      profiles.ids, input.tutees.map((t) => t.firstName), input.tutees.map((t) => t.lastName), input.tutees.map((t) => t.grade),
      input.replaceModules.map((m) => m.id), input.replaceModules.map((m) => m.title), input.empty,
    ],
  ).catch((error: { code?: string; constraint?: string }) => {
    if (error.code === '23505' && error.constraint === 'versions_name_key') return [];
    throw error;
  });
  return rows[0] ?? { problem: 'There is already a version with this name. Go back and choose another.' };
}
