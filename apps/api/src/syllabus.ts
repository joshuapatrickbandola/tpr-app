import { FEWEST_REPORTS, hasStarted, manilaDay, type Syllabus, type SyllabusLesson, type SyllabusModule } from '@tpr/shared';
import { select, type Database } from './database';
import { NEWEST_FILES } from './files';
import { listSessions } from './sessions';

/** Where each enrolled tutee is now, leaving out those waiting for an assessment. $1 is the version. */
const HERE = `here AS (
  SELECT newest.tutee_id, newest.subject, newest.tier, newest.grade, newest.lesson FROM (
    SELECT DISTINCT ON (p.tutee_id, p.subject) p.*, e.grade FROM placements p
    JOIN enrollments e ON e.version_id = p.version_id AND e.tutee_id = p.tutee_id AND e.left_at IS NULL
    WHERE p.version_id = $1 ORDER BY p.tutee_id, p.subject, p.id DESC
  ) newest WHERE NOT newest.awaiting_assessment
)`;

interface Result {
  moduleId: number;
  reports: number;
  finished: number;
  canDo: number;
  difficult: { label: string; reports: number }[];
}

export async function getSyllabus(db: Database, versionId: number): Promise<Syllabus> {
  const now = new Date();
  const { sessions } = await listSessions(db, versionId, now); // newest first
  const next = sessions.filter((s) => s.heldOn > manilaDay(now)).at(-1) ?? null;
  const past = sessions.find((s) => hasStarted(s, now)) ?? null;

  const [modules, lessons, results] = await Promise.all([
    select<Omit<SyllabusModule, 'results'>>(
      db,
      // Before the next session is made, the newest one shows who teaches whom.
      `WITH ${HERE}, on_it AS (
         SELECT here.tutee_id, here.subject, l.module_id FROM here
         JOIN path_lessons l ON (l.version_id, l.subject, l.tier, l.grade, l.lesson) = ($1, here.subject, here.tier, here.grade, here.lesson)
       )
       SELECT m.id, m.subject, m.number, m.title, m.objectives, ${NEWEST_FILES} AS files,
              (SELECT count(*)::int FROM on_it o WHERE o.module_id = m.id) AS tutees,
              (SELECT count(DISTINCT a.tutor_id)::int FROM on_it o
               JOIN assignments a ON (a.session_id, a.tutee_id, a.subject) = ($2::int, o.tutee_id, o.subject)
               WHERE o.module_id = m.id) AS tutors,
              (SELECT coalesce(json_agg(json_build_object('tutorName', u.full_name, 'unclear', f.unclear, 'improve', f.improve, 'worked', f.worked)
                                        ORDER BY r.starts_on DESC, u.full_name), '[]')
               FROM module_feedback f JOIN users u ON u.id = f.tutor_id JOIN rounds r ON r.id = f.round_id WHERE f.module_id = m.id) AS feedback
       FROM modules m WHERE m.version_id = $1 ORDER BY m.subject, m.number`,
      [versionId, (next ?? sessions[0])?.id ?? null],
    ),
    select<SyllabusLesson>(
      db,
      `WITH ${HERE}
       SELECT l.subject, l.tier, l.grade, l.lesson, l.module_id AS "moduleId", l.continued,
              (SELECT count(*)::int FROM here WHERE (here.subject, here.tier, here.grade, here.lesson) = (l.subject, l.tier, l.grade, l.lesson)) AS tutees
       FROM path_lessons l WHERE l.version_id = $1 ORDER BY l.subject, l.tier, l.grade, l.lesson`,
      [versionId],
    ),
    select<Result>(
      db,
      `SELECT r.module_id AS "moduleId", count(*)::int AS reports,
              (count(*) FILTER (WHERE r.finished = 0))::int AS finished,
              (count(*) FILTER (WHERE r.understanding < 2))::int AS "canDo",
              (SELECT coalesce(json_agg(json_build_object('label', d.label, 'reports', d.n) ORDER BY d.n DESC, d.label), '[]') FROM (
                 SELECT o.label, count(*)::int AS n
                 FROM reports dr JOIN report_options ro ON ro.report_id = dr.id JOIN form_options o ON o.id = ro.option_id
                 WHERE dr.session_id = $1 AND dr.module_id = r.module_id AND o.question = 'difficulty' AND NOT o.exclusive
                 GROUP BY o.label ORDER BY n DESC, o.label LIMIT 3) d) AS difficult
       FROM reports r WHERE r.session_id = $1 GROUP BY r.module_id`,
      [past?.id ?? null],
    ),
  ]);

  return {
    next: next && { number: next.number, heldOn: next.heldOn },
    resultsFrom: past?.number ?? null,
    modules: modules.map((module) => {
      const result = results.find((r) => r.moduleId === module.id);
      if (!result) return { ...module, results: 'none' };
      if (result.reports < FEWEST_REPORTS) return { ...module, results: 'few' };
      const { moduleId: _, ...shown } = result;
      return { ...module, results: shown };
    }),
    lessons,
  };
}

/** Only this version's module changes. Copies in other versions keep theirs. */
export async function saveObjectives(
  db: Database,
  { versionId, userId }: { versionId: number; userId: string },
  moduleId: number,
  { objectives, was }: { objectives: string[]; was: string[] },
): Promise<'saved' | 'no_module' | 'changed'> {
  const [module] = await select(db, 'SELECT id FROM modules WHERE id = $1 AND version_id = $2', [moduleId, versionId]);
  if (!module) return 'no_module';
  const saved = await select(
    db,
    `WITH saved AS (
       UPDATE modules SET objectives = $3::text[] WHERE id = $1 AND version_id = $2 AND objectives = $4::text[] RETURNING id
     ), logged AS (
       INSERT INTO audit_log (version_id, user_id, action, entity, entity_id, happened_at)
       SELECT $2, $5::uuid, 'save_objectives', 'module', id::text, now() FROM saved
     )
     SELECT id FROM saved`,
    [moduleId, versionId, objectives, was, userId],
  );
  return saved.length > 0 ? 'saved' : 'changed';
}
