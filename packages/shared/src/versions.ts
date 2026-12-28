import { z } from 'zod';

export const divisionSchema = z.enum(['ERDA', 'DEE', 'DLR']);
export type Division = z.infer<typeof divisionSchema>;
export const staffKindSchema = z.enum(['deputy', 'pool']);
export type StaffKind = z.infer<typeof staffKindSchema>;
export const versionStatusSchema = z.enum(['draft', 'open', 'closed']);
export type VersionStatus = z.infer<typeof versionStatusSchema>;

/** A person's place on one version's list. Division and staff kind are null for a tutor. */
export interface Membership {
  division: Division | null;
  staffKind: StaffKind | null;
  /** They have entered with the code at least once. */
  joined: boolean;
}

/** The role a person acts with in one version. */
export interface VersionRole {
  division: Division | null;
  staffKind: StaffKind | null;
  readOnly: boolean;
}

export function isOpenErdaDeputy(status: VersionStatus, member: Membership | null): boolean {
  return status === 'open' && !!member?.joined && member.division === 'ERDA' && member.staffKind === 'deputy';
}

/**
 * Decides whether a person can enter a version, and as what. Null means no access.
 * - Open: people on the list who have joined.
 * - Draft: ERDA on its list, and the ERDA deputy who is setting it up.
 * - Closed: read-only, for the ERDA deputy of any open version. Its own past ERDA loses access.
 */
export function versionRole(
  status: VersionStatus,
  member: Membership | null,
  erdaDeputyOfAnOpenVersion: boolean,
  createdIt = false,
): VersionRole | null {
  const role = member && { division: member.division, staffKind: member.staffKind };
  if (status === 'open') return role && member.joined ? { ...role, readOnly: false } : null;
  if (status === 'draft') {
    if (createdIt && erdaDeputyOfAnOpenVersion) return { division: 'ERDA', staffKind: 'deputy', readOnly: false };
    return role?.division === 'ERDA' ? { ...role, readOnly: false } : null;
  }
  return erdaDeputyOfAnOpenVersion ? { division: 'ERDA', staffKind: 'deputy', readOnly: true } : null;
}

export const versionListSchema = z.array(
  z.object({ id: z.number(), name: z.string(), status: versionStatusSchema, startsOn: z.string(), endsOn: z.string() }),
);
export type VersionList = z.infer<typeof versionListSchema>;

export const versionPageSchema = z.object({
  name: z.string(),
  status: versionStatusSchema,
  startsOn: z.string(),
  endsOn: z.string(),
  /** Null when it is off. Only for people who manage it. */
  code: z.string().nullable().optional(),
  /** People waiting for approval. */
  requests: z.number(),
  modules: z.number(),
  /** How many of the 3 divisions have a deputy. */
  deputies: z.number(),
  /** Tutors and pools */
  people: z.number(),
  tutees: z.number(),
  /** Tutees without a tier in both subjects, and without a group in both. */
  needTiers: z.number(),
  needGroups: z.number(),
});
export type VersionPage = z.infer<typeof versionPageSchema>;

export const copyPreviewSchema = z.object({
  name: z.string(),
  modules: z.number(),
  tutors: z.number(),
  grade5: z.number(),
  grade6: z.number(),
});
export type CopyPreview = z.infer<typeof copyPreviewSchema>;

const emailSchema = z.string().trim().toLowerCase().max(200);
const optionalEmail = emailSchema.transform((email) => email || null).nullable();

export const createVersionSchema = z
  .object({
    /** The version it copies. */
    copyFrom: z.number().int().positive(),
    name: z.string().trim().min(1, 'Give the version a name.').max(60),
    startsOn: z.iso.date('Pick a start date.'),
    endsOn: z.iso.date('Pick an end date.'),
    deputies: z
      .object({ ERDA: emailSchema.min(1, 'Add the ERDA email, so someone can run this version.'), DEE: optionalEmail, DLR: optionalEmail })
      .superRefine((deputies, ctx) => {
        const emails = Object.values(deputies).filter((email) => email !== null);
        const wrong = emails.find((email) => !/^[^\s@]+@[^\s@]+$/.test(email));
        if (wrong) ctx.addIssue({ code: 'custom', message: `Check this email: ${wrong}` });
        if (new Set(emails).size < emails.length) ctx.addIssue({ code: 'custom', message: 'Each deputy needs a different email.' });
      }),
    /** Grade 5 becomes Grade 6, and Grade 6 leaves. */
    newSchoolYear: z.boolean('Choose whether this is a new school year.'),
    /** Everyone starts at lesson 1 of the tier they had. Otherwise ERDA sets tiers later. */
    keepTiers: z.boolean('Choose what happens to the tiers.'),
  })
  .refine((v) => v.endsOn > v.startsOn, { path: ['endsOn'], message: 'The end date must be after the start date.', when: ({ issues }) => !issues.some((i) => ['startsOn', 'endsOn'].includes(String(i.path?.[0]))) });
export type CreateVersion = z.infer<typeof createVersionSchema>;

export const createdVersionSchema = z.object({ id: z.number() });
