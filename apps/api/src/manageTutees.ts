import { manilaDay, type AddedTutee, type AddTutee, type PrivateDetails, type StartingTier, type TuteeDetails } from '@tpr/shared';
import { select, type Database } from './database';
import type { FileStore } from './files';
import { removePhoto } from './photos';
import type { Access } from './tutees';

/** Why a change wasn't made. */
export type TuteeProblem = 'no_tutee' | 'already_here' | 'grade_settled' | 'has_tier' | 'no_path';

/**
 * Adds a tutee to this version. A returning tutee keeps one profile: someone with the same name and birthday,
 * or who left this version and has no birthday saved, is brought back. Answers left empty keep what was saved.
 */
export async function addTutee(db: Database, { versionId, userId }: Access, input: AddTutee): Promise<AddedTutee | TuteeProblem> {
  const matches = await select<{ id: string; birthDate: string | null; here: boolean; active: boolean }>(
    db,
    `SELECT t.id, t.birth_date::text AS "birthDate", e.tutee_id IS NOT NULL AS here, e.tutee_id IS NOT NULL AND e.left_at IS NULL AS active
     FROM tutees t LEFT JOIN enrollments e ON e.tutee_id = t.id AND e.version_id = $1
     WHERE lower(t.first_name) = lower($2) AND lower(t.last_name) = lower($3)`,
    [versionId, input.firstName, input.lastName],
  );
  const same = matches.filter((m) => m.birthDate !== null && m.birthDate === input.birthDate);
  const unsure = matches.filter((m) => m.birthDate === null || input.birthDate === null);
  if ([...same, ...unsure].some((m) => m.active)) return 'already_here';
  const returning = same[0] ?? unsure.find((m) => m.here);
  const id = returning?.id ?? crypto.randomUUID();
  const { parentName, parentContact, address, preferredHospital } = input.private;
  await db.query(
    `WITH tutee AS (
       INSERT INTO tutees AS t (id, first_name, last_name, birth_date, assignments_allowed, health_note)
       VALUES ($3::uuid, $4, $5, $6::date, $7, $8)
       ON CONFLICT (id) DO UPDATE SET birth_date = coalesce(excluded.birth_date, t.birth_date),
         assignments_allowed = excluded.assignments_allowed, health_note = coalesce(excluded.health_note, t.health_note)
       RETURNING id
     ), private AS (
       INSERT INTO tutee_private AS p (tutee_id, parent_name, parent_contact, address, preferred_hospital)
       SELECT id, $10, $11, $12, $13 FROM tutee
       ON CONFLICT (tutee_id) DO UPDATE SET parent_name = coalesce(excluded.parent_name, p.parent_name),
         parent_contact = coalesce(excluded.parent_contact, p.parent_contact), address = coalesce(excluded.address, p.address),
         preferred_hospital = coalesce(excluded.preferred_hospital, p.preferred_hospital)
     ), enrolled AS (
       INSERT INTO enrollments (version_id, tutee_id, grade) SELECT $1, id, $9::smallint FROM tutee
       ON CONFLICT (version_id, tutee_id) DO UPDATE SET left_at = NULL, grade = excluded.grade
     )
     INSERT INTO audit_log (version_id, user_id, action, entity, entity_id, happened_at)
     SELECT $1, $2::uuid, 'add_tutee', 'tutee', id::text, now() FROM tutee`,
    [
      versionId, userId, id, input.firstName, input.lastName, input.birthDate, input.assignmentsAllowed, input.healthNote, input.grade,
      parentName, parentContact, address, preferredHospital,
    ],
  );
  return { id, returning: returning !== undefined };
}

/** The grade decides the groups and lessons, so it stays once the tutee has either. */
export async function editTutee(db: Database, { versionId, userId }: Access, tuteeId: string, input: TuteeDetails): Promise<TuteeProblem | null> {
  const [now] = await select<{ grade: number; settled: boolean }>(
    db,
    `SELECT grade, EXISTS (SELECT FROM placements WHERE version_id = $1 AND tutee_id = $2)
         OR EXISTS (SELECT FROM group_members gm JOIN rounds r ON r.id = gm.round_id WHERE r.version_id = $1 AND gm.tutee_id = $2) AS settled
     FROM enrollments WHERE version_id = $1 AND tutee_id = $2 AND left_at IS NULL`,
    [versionId, tuteeId],
  );
  if (!now) return 'no_tutee';
  if (now.settled && now.grade !== input.grade) return 'grade_settled';
  await db.query(
    `WITH place AS (
       UPDATE enrollments SET grade = $4::smallint WHERE version_id = $1 AND tutee_id = $2::uuid AND left_at IS NULL RETURNING tutee_id
     ), changed AS (
       UPDATE tutees t SET first_name = $5, last_name = $6, birth_date = $7::date, assignments_allowed = $8, health_note = $9
       FROM place WHERE t.id = place.tutee_id RETURNING t.id
     )
     INSERT INTO audit_log (version_id, user_id, action, entity, entity_id, happened_at)
     SELECT $1, $3::uuid, 'edit_tutee', 'tutee', id::text, now() FROM changed`,
    [versionId, tuteeId, userId, input.grade, input.firstName, input.lastName, input.birthDate, input.assignmentsAllowed, input.healthNote],
  );
  return null;
}

export async function editPrivateDetails(db: Database, { versionId, userId }: Access, tuteeId: string, input: PrivateDetails): Promise<TuteeProblem | null> {
  const saved = await select(
    db,
    `WITH saved AS (
       INSERT INTO tutee_private (tutee_id, parent_name, parent_contact, address, preferred_hospital)
       SELECT tutee_id, $4, $5, $6, $7 FROM enrollments WHERE version_id = $1 AND tutee_id = $2::uuid AND left_at IS NULL
       ON CONFLICT (tutee_id) DO UPDATE SET parent_name = excluded.parent_name, parent_contact = excluded.parent_contact,
         address = excluded.address, preferred_hospital = excluded.preferred_hospital
       RETURNING tutee_id
     ), logged AS (
       INSERT INTO audit_log (version_id, user_id, action, entity, entity_id, happened_at)
       SELECT $1, $3::uuid, 'edit_private_details', 'tutee', tutee_id::text, now() FROM saved
     )
     SELECT tutee_id FROM saved`,
    [versionId, tuteeId, userId, input.parentName, input.parentContact, input.address, input.preferredHospital],
  );
  return saved.length > 0 ? null : 'no_tutee';
}

/** The first tier in a subject. After that, only reports and assessments move a tutee. */
export async function setStartingTier(
  db: Database,
  { versionId, userId }: Access,
  tuteeId: string,
  { subject, tier, lesson }: StartingTier,
): Promise<TuteeProblem | null> {
  const [tutee] = await select<{ hasTier: boolean; hasPath: boolean }>(
    db,
    `SELECT EXISTS (SELECT FROM placements WHERE version_id = $1 AND tutee_id = $2 AND subject = $3::subject) AS "hasTier",
            EXISTS (SELECT FROM path_lessons l WHERE (l.version_id, l.subject, l.tier, l.grade, l.lesson) = ($1, $3::subject, $4::tier, e.grade, $5::smallint)) AS "hasPath"
     FROM enrollments e WHERE version_id = $1 AND tutee_id = $2 AND left_at IS NULL`,
    [versionId, tuteeId, subject, tier, lesson],
  );
  if (!tutee) return 'no_tutee';
  if (tutee.hasTier) return 'has_tier';
  if (!tutee.hasPath) return 'no_path';
  const placed = await select(
    db,
    `WITH placed AS (
       INSERT INTO placements (version_id, tutee_id, subject, tier, lesson)
       SELECT $1, $2::uuid, $3::subject, $4::tier, $5::smallint
       WHERE NOT EXISTS (SELECT FROM placements WHERE version_id = $1 AND tutee_id = $2::uuid AND subject = $3::subject)
       RETURNING tutee_id
     ), logged AS (
       INSERT INTO audit_log (version_id, user_id, action, entity, entity_id, happened_at)
       SELECT $1, $6::uuid, 'set_tier', 'tutee', tutee_id::text, now() FROM placed
     )
     SELECT tutee_id FROM placed`,
    [versionId, tuteeId, subject, tier, lesson, userId],
  );
  return placed.length > 0 ? null : 'has_tier';
}

/**
 * Marks that a tutee left. Their groups end, and so do their assignments from today on, except where a report is in.
 * Their photo goes too, unless they are still in another version that isn't closed.
 */
export async function leaveVersion(db: Database, store: FileStore, access: Access, tuteeId: string): Promise<TuteeProblem | null> {
  const { versionId, userId } = access;
  const [tutee] = await select<{ hasPhoto: boolean; elsewhere: boolean }>(
    db,
    `SELECT t.photo_consent AS "hasPhoto",
            EXISTS (SELECT FROM enrollments o JOIN versions v ON v.id = o.version_id
                    WHERE o.tutee_id = t.id AND o.version_id <> $1 AND o.left_at IS NULL AND v.status <> 'closed') AS elsewhere
     FROM enrollments e JOIN tutees t ON t.id = e.tutee_id WHERE e.version_id = $1 AND e.tutee_id = $2 AND e.left_at IS NULL`,
    [versionId, tuteeId],
  );
  if (!tutee) return 'no_tutee';
  // First, because it needs their place here. If anything fails, they are still listed and ERDA can try again.
  if (tutee.hasPhoto && !tutee.elsewhere) await removePhoto(db, store, access, tuteeId);
  await db.query(
    `WITH gone AS (
       UPDATE enrollments SET left_at = now() WHERE version_id = $1 AND tutee_id = $2::uuid AND left_at IS NULL RETURNING tutee_id
     ), ended AS (
       UPDATE group_members gm SET left_at = now() FROM gone, rounds r
       WHERE r.id = gm.round_id AND r.version_id = $1 AND gm.tutee_id = gone.tutee_id AND gm.left_at IS NULL
     ), cleared AS (
       DELETE FROM assignments a USING gone, sessions s JOIN rounds r ON r.id = s.round_id
       WHERE s.id = a.session_id AND r.version_id = $1 AND s.held_on >= $4::date AND a.tutee_id = gone.tutee_id
         AND NOT EXISTS (SELECT FROM reports p WHERE (p.session_id, p.tutee_id, p.subject) = (a.session_id, a.tutee_id, a.subject))
     )
     INSERT INTO audit_log (version_id, user_id, action, entity, entity_id, happened_at)
     SELECT $1, $3::uuid, 'tutee_left', 'tutee', tutee_id::text, now() FROM gone`,
    [versionId, tuteeId, userId, manilaDay(new Date())],
  );
  return null;
}
