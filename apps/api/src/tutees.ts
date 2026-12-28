import { can, type Actor, type Presence, type Subject, type TuteePrivate, type TuteeList, type TuteeProfile, type TuteeSummary } from '@tpr/shared';
import { select, type Database } from './database';
import { listTuteeReports } from './history';
import { findRound, listSessions, type Session } from './sessions';

const BOTH: Subject[] = ['math', 'english'];

/** Everything a query needs to know about who is asking, and where. */
export interface Access {
  versionId: number;
  userId: string;
  actor: Actor;
}

/** The tutees and subjects this person may see. "all" means everyone in the version. */
async function visibleTutees(
  db: Database,
  { userId, actor }: Access,
  current: Session | null,
): Promise<'all' | Map<string, Subject[]>> {
  if (can(actor, 'seeAllTutees')) return 'all';
  const assigned = new Map<string, Subject[]>();
  if (actor.as !== 'tutor' || !current) return assigned;
  const rows = await select<{ tutee_id: string; subject: Subject }>(
    db,
    'SELECT tutee_id, subject FROM assignments WHERE session_id = $1 AND tutor_id = $2 ORDER BY subject',
    [current.id, userId],
  );
  for (const row of rows) assigned.set(row.tutee_id, [...(assigned.get(row.tutee_id) ?? []), row.subject]);
  return assigned;
}

/** The subjects this person may see for one tutee. Undefined means they can't see the tutee. */
export async function visibleSubjects(
  db: Database,
  access: Access,
  current: Session | null,
  tuteeId: string,
): Promise<Subject[] | undefined> {
  const visible = await visibleTutees(db, access, current);
  return visible === 'all' ? BOTH : visible.get(tuteeId);
}

export async function listTutees(db: Database, access: Access): Promise<TuteeList> {
  const { current } = await listSessions(db, access.versionId, new Date());
  const visible = await visibleTutees(db, access, current);
  const tutees = await select<TuteeSummary & { hasPhoto: boolean; needsSetup: boolean }>(
    db,
    `SELECT t.id, t.first_name AS "firstName", t.last_name AS "lastName", e.grade, t.photo_key IS NOT NULL AS "hasPhoto",
            (SELECT count(DISTINCT subject) FROM placements p WHERE p.version_id = $1 AND p.tutee_id = t.id) < 2
              OR (SELECT count(*) FROM group_members gm WHERE gm.tutee_id = t.id AND gm.left_at IS NULL
                  AND gm.round_id = (SELECT id FROM rounds WHERE version_id = $1 ORDER BY starts_on DESC LIMIT 1)) < 2 AS "needsSetup"
     FROM enrollments e JOIN tutees t ON t.id = e.tutee_id
     WHERE e.version_id = $1 AND e.left_at IS NULL AND ($2::uuid[] IS NULL OR t.id = ANY ($2::uuid[]))
     ORDER BY e.grade, t.last_name, t.first_name`,
    [access.versionId, visible === 'all' ? null : [...visible.keys()]],
  );
  return {
    session: current?.number ?? null,
    tutees: tutees.map(({ needsSetup, ...t }) => ({
      ...t,
      ...(can(access.actor, 'recordTiersAndGroups') && { needsSetup }),
      subjects: visible === 'all' ? BOTH : visible.get(t.id)!,
    })),
  };
}

/** Null when the tutee isn't in this version or this person can't see them. The two must look the same. */
export async function getTutee(db: Database, access: Access, tuteeId: string): Promise<TuteeProfile | null> {
  const { current } = await listSessions(db, access.versionId, new Date());
  const allowed = await visibleSubjects(db, access, current, tuteeId);
  if (!allowed) return null;

  const [found] = await select<Omit<TuteeProfile, 'subjects' | 'attendance' | 'reports' | 'groupSizes'> & { presence: Presence | null }>(
    db,
    `SELECT t.id, t.first_name AS "firstName", t.last_name AS "lastName", e.grade,
            extract(year FROM age((now() AT TIME ZONE 'Asia/Manila')::date, t.birth_date))::int AS age, t.birth_date::text AS "birthDate",
            t.photo_key IS NOT NULL AS "hasPhoto", t.health_note AS "healthNote",
            t.assignments_allowed AS "assignmentsAllowed", a.status AS presence
     FROM enrollments e JOIN tutees t ON t.id = e.tutee_id
     LEFT JOIN tutee_attendance a ON a.tutee_id = t.id AND a.session_id = $3
     WHERE e.version_id = $1 AND e.tutee_id = $2 AND e.left_at IS NULL`,
    [access.versionId, tuteeId, current?.id ?? null],
  );
  if (!found) return null;
  const { presence, birthDate, ...tutee } = found;

  const reports = await listTuteeReports(db, access, tuteeId, allowed);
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
  const editable = can(access.actor, 'managePeople') && { birthDate: birthDate ?? null };
  return { ...tutee, ...editable, attendance: current && { session: current.number, status: presence }, subjects, reports, groupSizes: await groupSizes(db, access, tutee.grade, current) };
}

async function groupSizes(db: Database, access: Access, grade: number, current: Session | null): Promise<TuteeProfile['groupSizes']> {
  if (!can(access.actor, 'recordTiersAndGroups')) return undefined;
  const rows = await select<{ subject: Subject; number: number; size: number }>(
    db,
    `SELECT g.subject, g.number, count(e.tutee_id)::int AS size
     FROM groups g LEFT JOIN group_members gm ON gm.group_id = g.id AND gm.left_at IS NULL
     LEFT JOIN enrollments e ON e.version_id = $1 AND e.tutee_id = gm.tutee_id AND e.left_at IS NULL
     WHERE g.round_id = $2 AND g.grade = $3 GROUP BY g.id`,
    [access.versionId, await findRound(db, access.versionId, current), grade],
  );
  const sizes = { math: [0, 0, 0, 0, 0, 0], english: [0, 0, 0, 0, 0, 0] };
  for (const { subject, number, size } of rows) sizes[subject][number - 1] = size;
  return sizes;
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
