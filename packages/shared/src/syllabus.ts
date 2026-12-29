import { z } from 'zod';
import { moduleFilesSchema } from './files.ts';

const subject = z.enum(['math', 'english']);
const tier = z.enum(['foundational', 'basic', 'intermediate', 'advanced']);

/** Results from fewer reports than this stay hidden, because a very small group could identify a child. */
export const FEWEST_REPORTS = 3;

/** Every module in a version, for DLR and ERDA. It never names a tutee. */
export const syllabusSchema = z.object({
  /** The session to print for. Null when the next one isn't made yet. */
  next: z.object({ number: z.number(), heldOn: z.string() }).nullable(),
  /** The session the results are from. Null before the first one. */
  resultsFrom: z.number().nullable(),
  modules: z.array(
    z.object({
      id: z.number(),
      subject,
      number: z.number(),
      title: z.string(),
      objectives: z.array(z.string()),
      files: moduleFilesSchema,
      /** Tutees whose next lesson uses this module, and how many tutors teach them. */
      tutees: z.number(),
      tutors: z.number(),
      feedback: z.array(z.object({ tutorName: z.string(), unclear: z.string(), improve: z.string(), worked: z.string() })),
      /** "few" means there are results, but too few to show. */
      results: z.union([
        z.enum(['none', 'few']),
        z.object({
          reports: z.number(),
          finished: z.number(),
          /** Alone or with some help. */
          canDo: z.number(),
          /** What tutees found difficult most often. */
          difficult: z.array(z.object({ label: z.string(), reports: z.number() })),
        }),
      ]),
    }),
  ),
  /** Each tier's six lessons in order. */
  lessons: z.array(
    z.object({ subject, tier, grade: z.number(), lesson: z.number(), moduleId: z.number(), continued: z.boolean(), tutees: z.number() }),
  ),
});
export type Syllabus = z.infer<typeof syllabusSchema>;
export type SyllabusModule = Syllabus['modules'][number];
export type SyllabusLesson = Syllabus['lessons'][number];

/** Whether a subject's paths depend on the grade. In the 2627 syllabus only English does. */
export function dependsOnGrade(lessons: SyllabusLesson[]): boolean {
  const pathOf = (grade: number) =>
    lessons
      .filter((l) => l.grade === grade)
      .map((l) => `${l.tier} ${l.lesson} ${l.moduleId}`)
      .sort()
      .join();
  return pathOf(5) !== pathOf(6);
}

/** One tier's lessons. Without a grade, tutees from both grades count together. */
export function pathOf(lessons: SyllabusLesson[], tier: string, grade: number | null): SyllabusLesson[] {
  const inTier = lessons.filter((l) => l.tier === tier);
  return inTier
    .filter((l) => l.grade === (grade ?? 5))
    .map((l) => (grade ? l : { ...l, tutees: inTier.filter((o) => o.lesson === l.lesson).reduce((n, o) => n + o.tutees, 0) }))
    .sort((a, b) => a.lesson - b.lesson);
}

export const saveObjectivesSchema = z.object({
  /** In order. Blank and repeated ones are dropped. */
  objectives: z
    .array(z.string().trim())
    .transform((list) => [...new Set(list.filter(Boolean))])
    .pipe(z.array(z.string().max(200, 'Keep each objective under 200 letters.')).max(12, 'Write 12 objectives or fewer.')),
  /** What the person saw before editing, so two people can't undo each other's work without knowing. */
  was: z.array(z.string()).max(100),
});
