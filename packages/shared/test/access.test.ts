import { describe, expect, it } from 'vitest';
import { actorFor, can, PERMISSIONS, type Actor, type Permission } from '../src/index.ts';

const PEOPLE: Record<string, Actor> = {
  tutor: { as: 'tutor', staffKind: null, readOnly: false },
  'DEE deputy': { as: 'DEE', staffKind: 'deputy', readOnly: false },
  'DEE pool': { as: 'DEE', staffKind: 'pool', readOnly: false },
  'DLR deputy': { as: 'DLR', staffKind: 'deputy', readOnly: false },
  'DLR pool': { as: 'DLR', staffKind: 'pool', readOnly: false },
  'ERDA deputy': { as: 'ERDA', staffKind: 'deputy', readOnly: false },
  'ERDA pool': { as: 'ERDA', staffKind: 'pool', readOnly: false },
};
const DEE = ['DEE deputy', 'DEE pool'];
const DLR = ['DLR deputy', 'DLR pool'];
const ERDA = ['ERDA deputy', 'ERDA pool'];

// Typed out by hand from handoff section 3, so a mistake in the code can't hide here.
const TABLE: Record<Permission, string[]> = {
  fileAsTutor: ['tutor'],
  takeAttendance: [...DEE, ...ERDA],
  assignTutors: [...DEE, ...ERDA],
  seeVersionPage: ERDA,
  manageVersions: ['ERDA deputy'],
  deleteClosedVersion: ['ERDA deputy'],
  approvePeople: ERDA,
  chooseErdaDeputy: ['ERDA deputy'],
  editContacts: ['ERDA deputy'],
  createSessions: ERDA,
  seeAllReports: ERDA,
  decideHeldReports: ERDA,
  seeModuleResults: [...DLR, ...ERDA],
  seeModuleFeedback: [...DLR, ...ERDA],
  uploadModuleFiles: [...DLR, ...ERDA],
  writeObjectives: DLR,
  readComments: ERDA,
  resolveComments: ERDA,
  recordTiersAndGroups: ERDA,
  managePeople: ERDA,
  seeAllTutees: [...DEE, ...ERDA],
  seePrivateDetails: [...DEE, ...ERDA],
  seeAddress: ERDA,
};

describe('access table', () => {
  it.each(Object.entries(TABLE))('%s', (permission, allowed) => {
    const who = Object.keys(PEOPLE).filter((name) => can(PEOPLE[name]!, permission as Permission));
    expect(who).toEqual(allowed);
  });

  it('allows only looking in a closed version, and deleting it', () => {
    const reader: Actor = { as: 'ERDA', staffKind: 'deputy', readOnly: true };
    expect(PERMISSIONS.filter((permission) => can(reader, permission))).toEqual([
      'seeVersionPage',
      'deleteClosedVersion',
      'seeAllReports',
      'seeModuleResults',
      'seeModuleFeedback',
      'readComments',
      'seeAllTutees',
      'seePrivateDetails',
      'seeAddress',
    ]);
  });
});

describe('tutor view', () => {
  const erda = { division: 'ERDA', staffKind: 'deputy', readOnly: false } as const;

  it('gives staff tutor access only', () => {
    expect(actorFor(erda, false)).toEqual(PEOPLE['ERDA deputy']);
    expect(actorFor(erda, true)).toEqual(PEOPLE.tutor);
  });

  it('never raises a tutor, and gives nothing in a closed version', () => {
    expect(actorFor({ division: null, staffKind: null, readOnly: false }, false)).toEqual(PEOPLE.tutor);
    expect(actorFor({ ...erda, readOnly: true }, true)).toBeNull();
  });
});
