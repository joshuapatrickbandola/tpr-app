import { can, currentSession, type Actor, type Subject, type TuteePrivate, type TuteeProfile, type TuteeSummary } from '@tpr/shared';
import { select, type Database } from './database';

/** Everything a query needs to know about who is asking, and where. */
export interface Access {
  versionId: number;
  userId: string;
  actor: Actor;
}

/** The tutees and subjects this person may see. "all" means everyone in the version. */
async function visibleTutees(db: Database, { versionId, userId, actor }: Access): Promise<'all' | Map<string, Subject[]>> {
  if (can(actor, 'seeAllTutees')) return 'all';
  const assigned = new Map<string, Subject[]>();
  if (actor.as !== 'tutor') return assigned;

  const sessions = await select<{ id: number; extended_until: string | Date }>(
    db,
    'SELECT s.id, s.extended_until FROM sessions s JOIN rounds r ON r.id = s.round_id WHERE r.version_id = $1',
    [versionId],
  );
  const current = currentSession(
    sessions.map((s) => ({ id: s.id, extendedUntil: new Date(s.extended_until) })),
    new Date(),
  );
  if (!current) return assigned;
  const rows = await select<{ tutee_id: string; subject: Subject }>(
    db,
    'SELECT tutee_id, subject FROM assignments WHERE session_id = $1 AND tutor_id = $2',
    [current.id, userId],
  );
  for (const row of rows) assigned.set(row.tutee_id, [...(assigned.get(row.tutee_id) ?? []), row.subject]);
  return assigned;
}

export async function listTutees(db: Database, access: Access): Promise<TuteeSummary[]> {
  const visible = await visibleTutees(db, access);
  return select<TuteeSummary>(
    db,
    `SELECT t.id, t.first_name AS "firstName", t.last_name AS "lastName", e.grade
     FROM enrollments e JOIN tutees t ON t.id = e.tutee_id
     WHERE e.version_id = $1 AND e.left_at IS NULL AND ($2::uuid[] IS NULL OR t.id = ANY ($2::uuid[]))
     ORDER BY e.grade, t.last_name, t.first_name`,
    [access.versionId, visible === 'all' ? null : [...visible.keys()]],
  );
}

/** Null when the tutee isn't in this version or this person can't see them. The two must look the same. */
export async function getTutee(db: Database, access: Access, tuteeId: string): Promise<TuteeProfile | null> {
  const visible = await visibleTutees(db, access);
  const allowed: Subject[] | undefined = visible === 'all' ? ['math', 'english'] : visible.get(tuteeId);
  if (!allowed) return null;

  const [tutee] = await select<Omit<TuteeProfile, 'subjects'>>(
    db,
    `SELECT t.id, t.first_name AS "firstName", t.last_name AS "lastName", e.grade,
            extract(year FROM age((now() AT TIME ZONE 'Asia/Manila')::date, t.birth_date))::int AS age,
            t.photo_key IS NOT NULL AS "hasPhoto", t.health_note AS "healthNote",
            t.assignments_allowed AS "assignmentsAllowed"
     FROM enrollments e JOIN tutees t ON t.id = e.tutee_id
     WHERE e.version_id = $1 AND e.tutee_id = $2 AND e.left_at IS NULL`,
    [access.versionId, tuteeId],
  );
  if (!tutee) return null;

  const subjects = await select<TuteeProfile['subjects'][number]>(
    db,
    `SELECT s.subject, g.number AS "group", p.tier, p.lesson, m.title AS "moduleTitle",
            coalesce(l.continued, false) AS continued, coalesce(p.awaiting_assessment, false) AS "awaitingAssessment"
     FROM unnest($4::text[]::subject[]) AS s (subject)
     LEFT JOIN LATERAL (
       SELECT g.number FROM group_members gm
       JOIN groups g ON g.id = gm.group_id JOIN rounds r ON r.id = gm.round_id
       WHERE r.version_id = $1 AND gm.tutee_id = $2 AND gm.subject = s.subject AND gm.left_at IS NULL
       ORDER BY r.starts_on DESC LIMIT 1
     ) g ON true
     LEFT JOIN LATERAL (
       SELECT tier, lesson, awaiting_assessment FROM placements
       WHERE version_id = $1 AND tutee_id = $2 AND subject = s.subject ORDER BY id DESC LIMIT 1
     ) p ON true
     LEFT JOIN path_lessons l ON l.version_id = $1 AND l.subject = s.subject AND l.tier = p.tier
       AND l.grade = $3 AND l.lesson = p.lesson
     LEFT JOIN modules m ON m.id = l.module_id
     ORDER BY s.subject`,
    [access.versionId, tuteeId, tutee.grade, allowed],
  );
  return { ...tutee, subjects };
}

/** Reads the private details and logs it in one statement, so they can't be opened without a record. */
export async function openPrivateDetails(db: Database, access: Access, tuteeId: string): Promise<TuteePrivate | null> {
  if (!can(access.actor, 'seePrivateDetails')) return null;
  const address = can(access.actor, 'seeAddress') ? ', p.address' : '';
  const [details] = await select<TuteePrivate>(
    db,
    `WITH tutee AS (
       SELECT tutee_id FROM enrollments WHERE version_id = $1 AND tutee_id = $2 AND left_at IS NULL
     ), logged AS (
       INSERT INTO audit_log (version_id, user_id, action, entity, entity_id, happened_at)
       SELECT $1, $3, 'open_private_details', 'tutee', tutee_id::text, now() FROM tutee
     )
     SELECT p.parent_name AS "parentName", p.parent_contact AS "parentContact",
            p.preferred_hospital AS "preferredHospital"${address}
     FROM tutee LEFT JOIN tutee_private p USING (tutee_id)`,
    [access.versionId, tuteeId, access.userId],
  );
  return details ?? null;
}
