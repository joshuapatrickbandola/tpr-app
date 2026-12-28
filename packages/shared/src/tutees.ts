import { z } from 'zod';

export const tuteeSummarySchema = z.object({
  id: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  grade: z.number(),
});
export type TuteeSummary = z.infer<typeof tuteeSummarySchema>;

export const tuteeListSchema = z.object({
  /** The number of the current session, which decides whose tutees are whose. Null before the first one. */
  session: z.number().nullable(),
  /** `subjects` holds only the ones this person may see. */
  tutees: z.array(tuteeSummarySchema.extend({ hasPhoto: z.boolean(), subjects: z.array(z.enum(['math', 'english'])) })),
});
export type TuteeList = z.infer<typeof tuteeListSchema>;

export const tuteeProfileSchema = tuteeSummarySchema.extend({
  age: z.number().nullable(),
  hasPhoto: z.boolean(),
  healthNote: z.string().nullable(),
  assignmentsAllowed: z.boolean(),
  /** For the current session. A null status means nobody has marked it yet. */
  attendance: z.object({ session: z.number(), status: z.enum(['present', 'absent']).nullable() }).nullable(),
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
  /** How many tutees each group in their grade has, M1 to M6 and E1 to E6. Only for people who can move them. */
  groupSizes: z.object({ math: z.array(z.number()), english: z.array(z.number()) }).optional(),
  /** Newest first. Left out completely for DEE. */
  reports: z
    .array(z.object({ sessionId: z.number(), session: z.number(), subject: z.enum(['math', 'english']), tutorName: z.string() }))
    .optional(),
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
