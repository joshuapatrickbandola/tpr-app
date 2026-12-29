import type { Division, StaffKind, VersionRole } from './versions.ts';

/** Who someone is acting as in one version. "tutor" covers tutors and staff in tutor view. */
export interface Actor {
  as: 'tutor' | Division;
  staffKind: StaffKind | null;
  readOnly: boolean;
}

/** Tutor view takes staff down to tutor access. Closed versions have no tutor access, so it gives none there. */
export function actorFor(role: VersionRole, tutorView: boolean): Actor | null {
  if (role.division && !tutorView) return { as: role.division, staffKind: role.staffKind, readOnly: role.readOnly };
  return role.readOnly ? null : { as: 'tutor', staffKind: null, readOnly: false };
}

interface Rule {
  who: readonly Actor['as'][];
  /** Pools have their deputy's access, except where this is set. */
  deputyOnly?: true;
  /** Only looks at records, so it still works in a closed version. */
  viewOnly?: true;
}

/** The access tables in handoff section 3, one entry per row or part of a row. */
const RULES = {
  fileAsTutor: { who: ['tutor'] },
  takeAttendance: { who: ['DEE', 'ERDA'] },
  assignTutors: { who: ['DEE', 'ERDA'] },
  seeVersionPage: { who: ['ERDA'], viewOnly: true },
  manageVersions: { who: ['ERDA'], deputyOnly: true },
  approvePeople: { who: ['ERDA'] },
  chooseErdaDeputy: { who: ['ERDA'], deputyOnly: true },
  editContacts: { who: ['ERDA'], deputyOnly: true },
  createSessions: { who: ['ERDA'] },
  seeAllReports: { who: ['ERDA'], viewOnly: true },
  decideHeldReports: { who: ['ERDA'] },
  seeModuleResults: { who: ['DLR', 'ERDA'], viewOnly: true },
  seeModuleFeedback: { who: ['DLR', 'ERDA'], viewOnly: true },
  uploadModuleFiles: { who: ['DLR', 'ERDA'] },
  writeObjectives: { who: ['DLR'] },
  readComments: { who: ['ERDA'], viewOnly: true },
  resolveComments: { who: ['ERDA'] },
  recordTiersAndGroups: { who: ['ERDA'] },
  managePeople: { who: ['ERDA'] },
  // Without this, a tutor sees only tutees assigned to them, and only in the assigned subject.
  seeAllTutees: { who: ['DEE', 'ERDA'], viewOnly: true },
  seePrivateDetails: { who: ['DEE', 'ERDA'], viewOnly: true },
  seeAddress: { who: ['ERDA'], viewOnly: true },
} satisfies Record<string, Rule>;

export type Permission = keyof typeof RULES;
export const PERMISSIONS = Object.keys(RULES) as Permission[];

export function can(actor: Actor, permission: Permission): boolean {
  const rule: Rule = RULES[permission];
  if (!rule.who.includes(actor.as)) return false;
  if (rule.deputyOnly && actor.staffKind !== 'deputy') return false;
  return !actor.readOnly || rule.viewOnly === true;
}
