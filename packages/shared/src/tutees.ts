import { z } from 'zod';

export const tuteeSummarySchema = z.object({
  id: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  grade: z.number(),
});
export type TuteeSummary = z.infer<typeof tuteeSummarySchema>;

export const tuteeProfileSchema = tuteeSummarySchema.extend({
  age: z.number().nullable(),
  hasPhoto: z.boolean(),
  healthNote: z.string().nullable(),
  assignmentsAllowed: z.boolean(),
  /** Only the subjects this person may see. */
  subjects: z.array(
    z.object({
      subject: z.enum(['math', 'english']),
      group: z.number().nullable(),
      tier: z.enum(['foundational', 'basic', 'intermediate', 'advanced']).nullable(),
      lesson: z.number().nullable(),
      moduleTitle: z.string().nullable(),
      continued: z.boolean(),
      awaitingAssessment: z.boolean(),
    }),
  ),
});
export type TuteeProfile = z.infer<typeof tuteeProfileSchema>;

export const tuteePrivateSchema = z.object({
  parentName: z.string().nullable(),
  parentContact: z.string().nullable(),
  preferredHospital: z.string().nullable(),
  /** Left out completely for DEE. */
  address: z.string().nullable().optional(),
});
export type TuteePrivate = z.infer<typeof tuteePrivateSchema>;
