import { z } from 'zod';
import { NEW_ROLES } from './paste.ts';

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
  /** Whether the person looking is on its list as ERDA, so they can still enter once a draft opens. */
  onList: z.boolean(),
});
export type VersionPage = z.infer<typeof versionPageSchema>;

export const copyPreviewSchema = z.object({
  name: z.string(),
  modules: z.array(z.object({ id: z.number(), subject: z.enum(['math', 'english']), number: z.number(), title: z.string(), hasPdfs: z.boolean() })),
  tutors: z.array(z.object({ id: z.string(), name: z.string(), email: z.string() })),
  tutees: z.array(z.object({ id: z.string(), firstName: z.string(), lastName: z.string(), grade: z.number() })),
});
export type CopyPreview = z.infer<typeof copyPreviewSchema>;

const emailSchema = z.string().trim().toLowerCase().max(200);
const looksLikeEmail = (email: string) => /^[^\s@]+@[^\s@]+$/.test(email);
const idsSchema = z.array(z.guid()).max(1000);
/** The first one that comes up twice. */
const repeated = (list: string[]) => list.find((item, i) => list.indexOf(item) !== i);
const optionalEmail = emailSchema.transform((email) => email || null).nullable();

export const createVersionSchema = z
  .object({
    /** The version it copies. */
    copyFrom: z.number().int().positive(),
    /** Takes only the form choices and the tiers' module numbers. Every module then needs a new title in `replaceModules`. */
    empty: z.boolean(),
    name: z.string().trim().min(1, 'Give the version a name.').max(60),
    startsOn: z.iso.date('Pick a start date.'),
    endsOn: z.iso.date('Pick an end date.'),
    deputies: z
      .object({ ERDA: emailSchema.min(1, 'Add the ERDA email, so someone can run this version.'), DEE: optionalEmail, DLR: optionalEmail })
      .superRefine((deputies, ctx) => {
        const emails = Object.values(deputies).filter((email) => email !== null);
        const wrong = emails.find((email) => !looksLikeEmail(email));
        if (wrong) ctx.addIssue({ code: 'custom', message: `Check this email: ${wrong}` });
        if (new Set(emails).size < emails.length) ctx.addIssue({ code: 'custom', message: 'Each deputy needs a different email.' });
      }),
    /** Old modules that a new one takes the place of, in every tier. It starts without PDFs or objectives. */
    replaceModules: z
      .array(z.object({ id: z.number().int().positive(), title: z.string().trim().min(1, 'Type a title for each new module, or keep the old one.').max(120, 'Keep each title under 120 letters.') }))
      .max(100)
      .refine((list) => new Set(list.map((m) => m.id)).size === list.length, 'A module can only be replaced once.'),
    /** Added to the returning tutors. Someone who is both takes the role given here. */
    people: z
      .array(z.object({ name: z.string().trim().min(1).max(100), email: emailSchema, role: z.enum(NEW_ROLES) }))
      .max(500)
      .superRefine((people, ctx) => {
        const emails = people.map((p) => p.email);
        const wrong = emails.find((email) => !looksLikeEmail(email));
        if (wrong !== undefined) ctx.addIssue({ code: 'custom', message: `Check this email: ${wrong}` });
        const twice = repeated(emails);
        if (twice) ctx.addIssue({ code: 'custom', message: `This email is in the list twice: ${twice}` });
      }),
    /** Returning tutors who don't come along. */
    leaveOutTutors: idsSchema,
    tutees: z
      .array(z.object({ lastName: z.string().trim().min(1).max(60), firstName: z.string().trim().min(1).max(60), grade: z.union([z.literal(5), z.literal(6)]) }))
      .max(500)
      .superRefine((tutees, ctx) => {
        const twice = repeated(tutees.map((t) => `${t.firstName} ${t.lastName}`.toLowerCase()));
        const who = tutees.find((t) => `${t.firstName} ${t.lastName}`.toLowerCase() === twice);
        if (who) ctx.addIssue({ code: 'custom', message: `${who.firstName} ${who.lastName} is in the list twice.` });
      }),
    /** Returning tutees who don't come along. */
    leaveOutTutees: idsSchema,
    /** Grade 5 becomes Grade 6, and Grade 6 leaves. */
    newSchoolYear: z.boolean('Choose whether this is a new school year.'),
    /** Everyone starts at lesson 1 of the tier they had. Otherwise ERDA sets tiers later. */
    keepTiers: z.boolean('Choose what happens to the tiers.'),
  })
  .superRefine((v, ctx) => {
    const both = v.people.find((p) => Object.values(v.deputies).includes(p.email));
    if (both) ctx.addIssue({ code: 'custom', path: ['people'], message: `${both.name} is already a deputy above. Take them off the list of new people.` });
  })
  .refine((v) => v.endsOn > v.startsOn, { path: ['endsOn'], message: 'The end date must be after the start date.', when: ({ issues }) => !issues.some((i) => ['startsOn', 'endsOn'].includes(String(i.path?.[0]))) });
export type CreateVersion = z.infer<typeof createVersionSchema>;

export const createdVersionSchema = z.object({ id: z.number() });

/** What to look at before closing a version. */
export const closingSchema = z.object({
  /** Reports that are due and not in, newest session first. */
  missing: z.array(
    z.object({ session: z.number(), tutorName: z.string(), firstName: z.string(), lastName: z.string(), subject: z.enum(['math', 'english']) }),
  ),
  /** Reports for reassigned tutees that ERDA hasn't decided on. */
  held: z.number(),
  /** Sessions still to come. */
  upcoming: z.number(),
  /** Another open version has an ERDA deputy who has joined. Without one, this can't close. */
  hasOther: z.boolean(),
  /** The person looking can still read this version once it closes. */
  canRead: z.boolean(),
});
export type Closing = z.infer<typeof closingSchema>;

/** What goes when a closed version is deleted. */
export const deletingSchema = z.object({
  closedOn: z.string().nullable(),
  /** Includes held reports that ERDA never accepted. */
  reports: z.number(),
  /** Comments and module feedback */
  comments: z.number(),
  /** Tutees in no other version, whose profile goes too. */
  tuteesGone: z.number(),
  tuteesStay: z.number(),
});
export type Deleting = z.infer<typeof deletingSchema>;

/** Stored files that couldn't be deleted. */
export const deletedSchema = z.object({ filesLeft: z.number() });
