import { z } from 'zod';
import { can, type Actor } from './access.ts';
import { ASKED_ROLES } from './join.ts';
import { divisionSchema, staffKindSchema } from './versions.ts';

/** Both parts are null for a tutor. */
export const memberRoleSchema = z
  .object({ division: divisionSchema.nullable(), staffKind: staffKindSchema.nullable() })
  .refine((role) => (role.division === null) === (role.staffKind === null));
export type MemberRole = z.infer<typeof memberRoleSchema>;

export function isErdaDeputy(role: MemberRole): boolean {
  return role.division === 'ERDA' && role.staffKind === 'deputy';
}

/**
 * Whether someone can take a person from one role to another. Null means not on the list.
 * Only an ERDA deputy can make an ERDA deputy, change their role or remove them.
 */
export function canSetRole(actor: Actor, from: MemberRole | null, to: MemberRole | null): boolean {
  const aboutDeputy = [from, to].some((role) => role !== null && isErdaDeputy(role));
  return can(actor, aboutDeputy ? 'chooseErdaDeputy' : 'approvePeople');
}

export const addMemberSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().toLowerCase().max(200),
  role: memberRoleSchema,
});

export const decideRequestSchema = z.object({
  /** The role ERDA gives them. Null declines the request. */
  role: memberRoleSchema.nullable(),
});

const personSchema = z.object({ id: z.string(), name: z.string(), email: z.string() });

export const memberSchema = personSchema.extend({
  division: divisionSchema.nullable(),
  staffKind: staffKindSchema.nullable(),
  /** They have entered at least once. */
  joined: z.boolean(),
});
export type Member = z.infer<typeof memberSchema>;

export const memberListSchema = z.object({
  /** Oldest first. `id` is the request's. */
  requests: z.array(personSchema.extend({ askedRole: z.enum(ASKED_ROLES) })),
  members: z.array(memberSchema),
});
export type MemberList = z.infer<typeof memberListSchema>;

const orNull = (text: string) => text || null;
const phoneSchema = z.string().trim().regex(/^([0-9+() -]{7,30})?$/, 'Check the phone numbers. Use only digits, spaces, dashes, brackets and +.').transform(orNull);

/** Only a real Facebook address gets through, because the app shows it as a link. */
function facebookLink(typed: string): string | null {
  const address = /^(?:https?:\/\/)?((?:(?:www|m|web)\.)?(?:facebook|fb)\.com\/[^\s"'<>\\]+)$/i.exec(typed.trim())?.[1];
  return address ? `https://${address}` : null;
}

/** What an ERDA deputy fills in for a volunteer. Empty answers are saved as null. */
export const contactSchema = z.object({
  contactNumber: phoneSchema,
  facebookUrl: z
    .string()
    .max(300)
    .refine((text) => text.trim() === '' || facebookLink(text) !== null, 'Use a Facebook profile link, such as facebook.com/name.')
    .transform(facebookLink),
  emergencyName: z.string().trim().max(100).transform(orNull),
  emergencyContact: phoneSchema,
});
export type Contact = z.infer<typeof contactSchema>;

export const memberProfileSchema = memberSchema.extend({
  contact: z.object({
    contactNumber: z.string().nullable(),
    facebookUrl: z.string().nullable(),
    emergencyName: z.string().nullable(),
    emergencyContact: z.string().nullable(),
  }),
  /** The number of the current session, which `tutees` is for. */
  session: z.number().nullable(),
  tutees: z.array(
    z.object({ id: z.string(), firstName: z.string(), lastName: z.string(), subject: z.enum(['math', 'english']), hasReport: z.boolean() }),
  ),
});
export type MemberProfile = z.infer<typeof memberProfileSchema>;
