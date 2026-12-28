import { z } from 'zod';
import { tuteeReportSchema } from './reportForm.ts';

/** Reports that arrived after their tutee went to another tutor, waiting for ERDA. */
export const heldReportsSchema = z.array(
  tuteeReportSchema.extend({
    id: z.string(),
    /** Null when the tutee has no assignment or tier for that session any more. */
    lesson: tuteeReportSchema.shape.lesson.nullable(),
    /** Who has the tutee for that session now. */
    assignedTo: z.string().nullable(),
    /** Why it can't be accepted, or null when it can. */
    blocked: z.string().nullable(),
  }),
);
export type HeldReports = z.infer<typeof heldReportsSchema>;

export const decideHeldSchema = z.object({ accept: z.boolean() });
