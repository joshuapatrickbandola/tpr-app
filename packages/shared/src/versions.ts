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
 * - Draft: ERDA on its list only.
 * - Closed: read-only, for its own ERDA and for the ERDA deputy of any open version.
 */
export function versionRole(
  status: VersionStatus,
  member: Membership | null,
  erdaDeputyOfAnOpenVersion: boolean,
): VersionRole | null {
  const role = member && { division: member.division, staffKind: member.staffKind };
  if (status === 'open') return role && member.joined ? { ...role, readOnly: false } : null;
  if (status === 'draft') return role?.division === 'ERDA' ? { ...role, readOnly: false } : null;
  if (role?.division === 'ERDA' && member?.joined) return { ...role, readOnly: true };
  return erdaDeputyOfAnOpenVersion ? { division: 'ERDA', staffKind: 'deputy', readOnly: true } : null;
}
