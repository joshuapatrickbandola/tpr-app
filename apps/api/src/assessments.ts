import { startingLesson, tiersFor, type AssessmentList, type RecordAssessment, type Subject, type Tier } from '@tpr/shared';
import { select, type Database } from './database';

const CHANGED = 'This tutee is no longer waiting for an assessment. Go back to see the list.';

type Waiting = Omit<AssessmentList[number], 'options'>;
interface Lesson {
  subject: Subject;
  tier: Tier;
  grade: number;
  moduleId: number;
  moduleTitle: string;
  continued: boolean;
}

/** Everyone who finished a tier, with what each choice would mean for them. */
export async function listAssessments(db: Database, versionId: number): Promise<AssessmentList> {
  const [waiting, lessons] = await Promise.all([
    select<Waiting>(
      db,
      `SELECT p.id::int AS "placementId", t.id AS "tuteeId", t.first_name AS "firstName", t.last_name AS "lastName", e.grade,
              p.subject, p.tier, m.title AS review
       FROM enrollments e JOIN tutees t ON t.id = e.tutee_id
       CROSS JOIN unnest(enum_range(NULL::subject)) AS s (subject)
       JOIN LATERAL (
         SELECT * FROM placements WHERE version_id = $1 AND tutee_id = e.tutee_id AND subject = s.subject ORDER BY id DESC LIMIT 1
       ) p ON p.awaiting_assessment
       LEFT JOIN modules m ON m.id = p.refresher_module_id
       WHERE e.version_id = $1 AND e.left_at IS NULL
       ORDER BY t.last_name, t.first_name, p.subject`,
      [versionId],
    ),
    select<Lesson>(
      db,
      `SELECT l.subject, l.tier, l.grade, l.module_id AS "moduleId", m.title AS "moduleTitle", l.continued
       FROM path_lessons l JOIN modules m ON m.id = l.module_id WHERE l.version_id = $1 ORDER BY l.lesson`,
      [versionId],
    ),
  ]);
  return waiting.map((w) => {
    const pathOf = (tier: Tier) => lessons.filter((l) => l.subject === w.subject && l.grade === w.grade && l.tier === tier);
    const plan = (tier: Tier) => ({ tier, path: pathOf(tier).map((l) => l.moduleId) });
    return {
      ...w,
      options: tiersFor(w.subject).map((tier) => ({
        tier,
        start: startingLesson(plan(w.tier), plan(tier)),
        lessons: pathOf(tier).map(({ moduleTitle, continued }) => ({ moduleTitle, continued })),
      })),
    };
  });
}

/** Puts the tutee in the tier the assessment showed, or returns why it couldn't. */
export async function recordAssessment(
  db: Database,
  { versionId, userId }: { versionId: number; userId: string },
  input: RecordAssessment,
): Promise<string | null> {
  const waiting = (await listAssessments(db, versionId)).find((w) => w.placementId === input.placementId);
  if (!waiting) return CHANGED;
  const option = waiting.options.find((o) => o.tier === input.tier);
  if (!option) return 'Math has no Advanced tier.';
  const lesson = option.start ?? input.lesson;
  if (lesson === null) return 'Choose the starting lesson.';

  const rows = await select(
    db,
    // The ID comes from the placement, so a second assessment of the same one can't be saved.
    `WITH waiting AS (
       SELECT id, version_id, tutee_id, subject, tier FROM placements
       WHERE id = $1 AND version_id = $2 AND awaiting_assessment FOR UPDATE
     ), assessed AS (
       INSERT INTO assessments (id, version_id, tutee_id, subject, from_tier, to_tier, recorded_by)
       SELECT md5('assessment of placement ' || id)::uuid, version_id, tutee_id, subject, tier, $3::tier, $4::uuid FROM waiting
       RETURNING id, version_id, tutee_id, subject, to_tier
     )
     INSERT INTO placements (version_id, tutee_id, subject, tier, lesson, assessment_id)
     SELECT version_id, tutee_id, subject, to_tier, $5::smallint, id FROM assessed RETURNING id`,
    [input.placementId, versionId, input.tier, userId, lesson],
  ).catch((error: { code?: string }) => {
    if (error.code === '23505') return []; // someone else recorded it at the same moment
    throw error;
  });
  return rows.length > 0 ? null : CHANGED;
}
