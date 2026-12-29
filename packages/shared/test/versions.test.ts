import { describe, expect, it } from 'vitest';
import { createVersionSchema, isOpenErdaDeputy, normalizeJoinCode, versionRole, type Membership } from '../src/index.ts';

const person = (division: Membership['division'], staffKind: Membership['staffKind'], joined = true): Membership => ({
  division,
  staffKind,
  joined,
});
const tutor = person(null, null);
const erda = person('ERDA', 'deputy');
const erdaPool = person('ERDA', 'pool');
const dee = person('DEE', 'deputy');

describe('versionRole', () => {
  it('lets people on the list into an open version once they join', () => {
    expect(versionRole('open', tutor, false)).toEqual({ division: null, staffKind: null, readOnly: false });
    expect(versionRole('open', dee, false)).toEqual({ division: 'DEE', staffKind: 'deputy', readOnly: false });
    expect(versionRole('open', person(null, null, false), false)).toBeNull();
    expect(versionRole('open', null, true)).toBeNull();
  });

  it('lets only its ERDA into a draft', () => {
    expect(versionRole('draft', person('ERDA', 'deputy', false), false)).toMatchObject({ division: 'ERDA', readOnly: false });
    for (const member of [tutor, dee, null]) expect(versionRole('draft', member, false)).toBeNull();
  });

  it('also lets in the ERDA deputy who made the draft, but only while they are one', () => {
    expect(versionRole('draft', null, true, true)).toEqual({ division: 'ERDA', staffKind: 'deputy', readOnly: false });
    expect(versionRole('draft', tutor, true, true)).toMatchObject({ division: 'ERDA' });
    expect(versionRole('draft', null, false, true)).toBeNull();
    expect(versionRole('draft', null, true, false)).toBeNull();
    expect(versionRole('open', null, true, true)).toBeNull(); // once it opens, only people on its list
  });

  it('makes a closed version read-only, and only for the ERDA deputy of an open version', () => {
    for (const member of [tutor, dee, erda, erdaPool, null]) {
      expect(versionRole('closed', member, false)).toBeNull();
      expect(versionRole('closed', member, true)).toEqual({ division: 'ERDA', staffKind: 'deputy', readOnly: true });
    }
  });

  it('counts only a joined deputy of an open version as the current ERDA deputy', () => {
    expect(isOpenErdaDeputy('open', erda)).toBe(true);
    expect(isOpenErdaDeputy('open', person('ERDA', 'deputy', false))).toBe(false);
    expect(isOpenErdaDeputy('open', erdaPool)).toBe(false);
    expect(isOpenErdaDeputy('open', dee)).toBe(false);
    expect(isOpenErdaDeputy('closed', erda)).toBe(false);
    expect(isOpenErdaDeputy('open', null)).toBe(false);
  });
});

describe('normalizeJoinCode', () => {
  it.each(['7K4M-92QX', '7k4m92qx', ' 7k4m 92qx '])('accepts "%s"', (typed) => {
    expect(normalizeJoinCode(typed)).toBe('7K4M92QX');
  });
  it.each(['', '7K4M-92Q', '7K4M-92QX2', '7K4M-92Q0', '7K4M-92QI', '7K4M_92QX'])('refuses "%s"', (typed) => {
    expect(normalizeJoinCode(typed)).toBeNull();
  });
});

describe('createVersionSchema', () => {
  const GOOD = {
    copyFrom: 1, empty: false, name: ' 2627 Second Term ', startsOn: '2027-02-06', endsOn: '2027-05-29',
    deputies: { ERDA: ' Sample.One@student.ateneo.edu', DEE: '', DLR: null }, newSchoolYear: false, keepTiers: true,
    replaceModules: [], people: [], leaveOutTutors: [], tutees: [], leaveOutTutees: [],
  };
  const problem = (changes: object) => {
    const { error } = createVersionSchema.safeParse({ ...GOOD, ...changes });
    return error?.issues.map((i) => `${String(i.path[0])}: ${i.message}`);
  };

  it('tidies the name and emails', () => {
    expect(createVersionSchema.parse(GOOD)).toMatchObject({
      name: '2627 Second Term',
      deputies: { ERDA: 'sample.one@student.ateneo.edu', DEE: null, DLR: null },
    });
  });

  it('says what to fix, even while other answers are empty', () => {
    expect(problem({ name: ' ' })).toEqual(['name: Give the version a name.']);
    expect(problem({ startsOn: '' })).toEqual(['startsOn: Pick a start date.']);
    expect(problem({ endsOn: '2027-02-06' })).toEqual(['endsOn: The end date must be after the start date.']);
    expect(problem({ endsOn: '2027-02-06', keepTiers: null })).toContain('endsOn: The end date must be after the start date.');
    expect(problem({ deputies: { ...GOOD.deputies, ERDA: '' } })?.[0]).toBe('deputies: Add the ERDA email, so someone can run this version.');
    expect(problem({ deputies: { ...GOOD.deputies, DEE: 'someone' } })).toEqual(['deputies: Check this email: someone']);
    expect(problem({ deputies: { ...GOOD.deputies, DEE: 'sample.one@student.ateneo.edu' } })).toEqual(['deputies: Each deputy needs a different email.']);
    expect(problem({ newSchoolYear: null })).toEqual(['newSchoolYear: Choose whether this is a new school year.']);
  });

  it('needs one title for each replaced module', () => {
    expect(problem({ replaceModules: [{ id: 3, title: ' ' }] })).toEqual(['replaceModules: Type a title for each new module, or keep the old one.']);
    expect(problem({ replaceModules: [{ id: 3, title: 'A' }, { id: 3, title: 'B' }] })).toEqual(['replaceModules: A module can only be replaced once.']);
  });

  it('refuses people and tutees listed twice', () => {
    const person = { name: 'Sample Two', email: 'sample.two@student.ateneo.edu', role: 'tutor' };
    const tutee = { lastName: 'Sample', firstName: 'Ana', grade: 5 };
    expect(problem({ people: [person, { ...person, name: 'Other' }] })).toEqual(['people: This email is in the list twice: sample.two@student.ateneo.edu']);
    expect(problem({ people: [{ ...person, email: 'sample.one@student.ateneo.edu' }] })?.[0]).toMatch(/^people: Sample Two is already a deputy/);
    expect(problem({ tutees: [tutee, { ...tutee, firstName: 'ana' }] })).toEqual(['tutees: Ana Sample is in the list twice.']);
  });
});
