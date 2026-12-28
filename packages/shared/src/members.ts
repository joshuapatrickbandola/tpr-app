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

export const memberProfileSchema = memberSchema.extend({
  /** The number of the current session, which `tutees` is for. */
  session: z.number().nullable(),
  tutees: z.array(
    z.object({ id: z.string(), firstName: z.string(), lastName: z.string(), subject: z.enum(['math', 'english']), hasReport: z.boolean() }),
  ),
});
export type MemberProfile = z.infer<typeof memberProfileSchema>;
