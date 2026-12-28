import { describe, expect, it } from 'vitest';
import { isOpenErdaDeputy, normalizeJoinCode, versionRole, type Membership } from '../src/index.ts';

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

  it('makes a closed version read-only, for its ERDA and the ERDA deputy of an open version', () => {
    expect(versionRole('closed', erdaPool, false)).toEqual({ division: 'ERDA', staffKind: 'pool', readOnly: true });
    for (const member of [tutor, dee, null]) {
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
