import { z } from 'zod';
import { TIERS } from './lessons.ts';
import { manilaDay } from './sessions.ts';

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
  tutees: z.array(tuteeSummarySchema.extend({
    hasPhoto: z.boolean(),
    subjects: z.array(z.enum(['math', 'english'])),
    /** A tier or group is missing, so no session can be added yet. Only for people who can set them. */
    needsSetup: z.boolean().optional(),
  })),
});
export type TuteeList = z.infer<typeof tuteeListSchema>;

export const tuteeProfileSchema = tuteeSummarySchema.extend({
  age: z.number().nullable(),
  /** Only for people who can edit it. Everyone else gets the age. */
  birthDate: z.string().nullable().optional(),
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

const optional = (max: number) => z.string().trim().max(max).nullable().transform((text) => text || null);
const name = (which: string) => z.string().trim().min(1, `Type their ${which} name.`).max(60);

export const tuteeDetailsSchema = z.object({
  firstName: name('first'),
  lastName: name('last'),
  grade: z.union([z.literal(5), z.literal(6)]),
  birthDate: z.iso
    .date('Check their birthday.')
    .refine((day) => day >= '1995-01-01' && day <= manilaDay(new Date()), 'Check their birthday.')
    .nullable(),
  assignmentsAllowed: z.boolean(),
  healthNote: optional(1000),
});
export type TuteeDetails = z.infer<typeof tuteeDetailsSchema>;

export const privateDetailsSchema = z.object({
  parentName: optional(100),
  parentContact: optional(100),
  address: optional(300),
  preferredHospital: optional(200),
});
export type PrivateDetails = z.infer<typeof privateDetailsSchema>;

export const addTuteeSchema = tuteeDetailsSchema.extend({ private: privateDetailsSchema });
export type AddTutee = z.infer<typeof addTuteeSchema>;

export const addedTuteeSchema = z.object({
  id: z.string(),
  /** Their earlier profile was used. */
  returning: z.boolean(),
});
export type AddedTutee = z.infer<typeof addedTuteeSchema>;

export const startingTierSchema = z
  .object({ subject: z.enum(['math', 'english']), tier: z.enum(TIERS), lesson: z.number().int().min(1).max(6) })
  .refine(({ subject, tier }) => !(subject === 'math' && tier === 'advanced'), 'Math has no Advanced tier.');
export type StartingTier = z.infer<typeof startingTierSchema>;
