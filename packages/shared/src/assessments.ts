import { z } from 'zod';

const tier = z.enum(['foundational', 'basic', 'intermediate', 'advanced']);
const subject = z.enum(['math', 'english']);

export const assessmentListSchema = z.array(
  z.object({
    /** The placement that waits. Sent back, so one tutee can't be assessed twice. */
    placementId: z.number(),
    tuteeId: z.string(),
    firstName: z.string(),
    lastName: z.string(),
    grade: z.number(),
    subject,
    /** The tier they finished. */
    tier,
    /** The module their tutor asked to review first. */
    review: z.string().nullable(),
    options: z.array(
      z.object({
        tier,
        /** Null when ERDA has to pick it. */
        start: z.number().nullable(),
        lessons: z.array(z.object({ moduleTitle: z.string(), continued: z.boolean() })),
      }),
    ),
  }),
);
export type AssessmentList = z.infer<typeof assessmentListSchema>;

export const recordAssessmentSchema = z.object({
  placementId: z.number().int().positive(),
  tier,
  /** Only used when the app can't work it out. */
  lesson: z.number().int().min(1).max(6).nullable(),
});
export type RecordAssessment = z.infer<typeof recordAssessmentSchema>;

/**
 * The lesson to start at in a new tier: the first whose module wasn't in the old tier's path.
 * Repeating a tier starts over. Null means every module was in the old path, so ERDA picks.
 */
export function startingLesson(old: { tier: string; path: number[] }, next: { tier: string; path: number[] }): number | null {
  if (old.tier === next.tier) return 1;
  const index = next.path.findIndex((module) => !old.path.includes(module));
  return index === -1 ? null : index + 1;
}
