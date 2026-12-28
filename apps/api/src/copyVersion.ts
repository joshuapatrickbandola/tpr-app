import type { CopyPreview, CreateVersion, Division } from '@tpr/shared';
import { select, type Database } from './database';

/** What a copy of this version would bring. */
export async function previewCopy(db: Database, versionId: number): Promise<CopyPreview> {
  const [preview] = await select<CopyPreview>(
    db,
    `SELECT v.name,
            (SELECT count(*)::int FROM modules WHERE version_id = v.id) AS modules,
            (SELECT count(*)::int FROM version_members WHERE version_id = v.id AND division IS NULL AND removed_at IS NULL) AS tutors,
            (SELECT count(*)::int FROM enrollments WHERE version_id = v.id AND left_at IS NULL AND grade = 5) AS grade5,
            (SELECT count(*)::int FROM enrollments WHERE version_id = v.id AND left_at IS NULL AND grade = 6) AS grade6
     FROM versions v WHERE v.id = $1`,
    [versionId],
  );
  return preview!;
}

/**
 * Saves a draft copied from another version, in one statement, so it is all saved or not at all.
 * The old version is only read. Reports, attendance, assignments, sessions, comments and feedback stay behind.
 * PDFs aren't copied: both versions point to the same file until someone replaces one, which adds a new file.
 * Returns the new version's ID, or null when the name is taken.
 */
export async function createVersion(db: Database, userId: string, input: CreateVersion): Promise<number | null> {
  const deputies = (['ERDA', 'DEE', 'DLR'] as Division[]).flatMap((division) => {
    const email = input.deputies[division];
    return email ? [{ division, email }] : [];
  });
  const rows = await select<{ id: number }>(
    db,
    `WITH v AS (
       INSERT INTO versions (name, starts_on, ends_on, copied_from, created_by) VALUES ($2, $3::date, $4::date, $1, $5::uuid) RETURNING id
     ), people AS (
       -- Google gives the real name when they first sign in.
       INSERT INTO users (email, full_name) SELECT email, split_part(email, '@', 1) FROM unnest($6::text[]) AS e (email)
       ON CONFLICT (email) DO UPDATE SET email = excluded.email RETURNING id, email
     ), staff AS (
       INSERT INTO version_members (version_id, user_id, division, staff_kind)
       SELECT v.id, people.id, d.division, 'deputy' FROM v, unnest($6::text[], $7::text[]::division[]) AS d (email, division) JOIN people USING (email)
     ), tutors AS (
       INSERT INTO version_members (version_id, user_id)
       SELECT v.id, m.user_id FROM v, version_members m
       WHERE m.version_id = $1 AND m.division IS NULL AND m.removed_at IS NULL AND m.user_id NOT IN (SELECT id FROM people)
     ), added AS (
       INSERT INTO modules (version_id, subject, number, title, objectives)
       SELECT v.id, m.subject, m.number, m.title, m.objectives FROM v, modules m WHERE m.version_id = $1 RETURNING id, subject, number
     ), pairs AS (
       SELECT old.id AS old_id, added.id AS new_id FROM modules old JOIN added USING (subject, number) WHERE old.version_id = $1
     ), files AS (
       INSERT INTO module_files (module_id, kind, file_key, uploaded_by, uploaded_at)
       SELECT pairs.new_id, f.kind, f.file_key, f.uploaded_by, f.uploaded_at
       FROM pairs JOIN (SELECT DISTINCT ON (module_id, kind) * FROM module_files ORDER BY module_id, kind, version DESC) f ON f.module_id = pairs.old_id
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
       WHERE version_id = $1 AND left_at IS NULL AND NOT ($8::boolean AND grade = 6)
     ), enrolled AS (
       INSERT INTO enrollments (version_id, tutee_id, grade) SELECT v.id, tutee_id, grade FROM v, kept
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
      deputies.map((d) => d.email), deputies.map((d) => d.division), input.newSchoolYear, input.keepTiers,
    ],
  ).catch((error: { code?: string; constraint?: string }) => {
    if (error.code === '23505' && error.constraint === 'versions_name_key') return [];
    throw error;
  });
  return rows[0]?.id ?? null;
}
