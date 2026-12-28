import { expect, it } from 'vitest';
import { canSetRole, contactSchema, memberRoleSchema, type Actor, type MemberRole } from '../src/index.ts';

const erda = (staffKind: 'deputy' | 'pool'): Actor => ({ as: 'ERDA', staffKind, readOnly: false });
const TUTOR: MemberRole = { division: null, staffKind: null };
const POOL: MemberRole = { division: 'ERDA', staffKind: 'pool' };
const DEPUTY: MemberRole = { division: 'ERDA', staffKind: 'deputy' };
const DEE: MemberRole = { division: 'DEE', staffKind: 'deputy' };

it('lets every ERDA member set roles, but only a deputy make, change or remove an ERDA deputy', () => {
  for (const [from, to] of [[null, TUTOR], [TUTOR, POOL], [POOL, DEE], [DEE, null]] as const) {
    expect(canSetRole(erda('pool'), from, to)).toBe(true);
    expect(canSetRole(erda('deputy'), from, to)).toBe(true);
  }
  for (const [from, to] of [[null, DEPUTY], [POOL, DEPUTY], [DEPUTY, POOL], [DEPUTY, null]] as const) {
    expect(canSetRole(erda('pool'), from, to)).toBe(false);
    expect(canSetRole(erda('deputy'), from, to)).toBe(true);
  }
});

it('gives no one else this, or anyone in a closed version', () => {
  for (const as of ['tutor', 'DEE', 'DLR'] as const) expect(canSetRole({ as, staffKind: as === 'tutor' ? null : 'deputy', readOnly: false }, null, TUTOR)).toBe(false);
  expect(canSetRole({ ...erda('deputy'), readOnly: true }, null, TUTOR)).toBe(false);
});

it('refuses half a role', () => {
  expect(memberRoleSchema.safeParse({ division: 'DEE', staffKind: null }).success).toBe(false);
  expect(memberRoleSchema.safeParse({ division: null, staffKind: 'pool' }).success).toBe(false);
  expect(memberRoleSchema.safeParse(TUTOR).success).toBe(true);
});

const contact = (changes: object) => contactSchema.safeParse({ contactNumber: '', facebookUrl: '', emergencyName: '', emergencyContact: '', ...changes });

it('saves empty contact details as nothing, and tidies the rest', () => {
  expect(contact({}).data).toEqual({ contactNumber: null, facebookUrl: null, emergencyName: null, emergencyContact: null });
  expect(contact({ contactNumber: ' 0900 555 0100 ', facebookUrl: 'facebook.com/sample.person' }).data).toMatchObject({
    contactNumber: '0900 555 0100',
    facebookUrl: 'https://facebook.com/sample.person',
  });
  expect(contact({ facebookUrl: 'https://www.facebook.com/profile.php?id=100' }).data?.facebookUrl).toBe('https://www.facebook.com/profile.php?id=100');
});

it('refuses links that only look like Facebook, and phone numbers with words', () => {
  for (const facebookUrl of ['javascript:alert(1)', 'https://facebook.com.example.com/a', 'https://facebook.com@example.com/a', 'https://example.com/facebook.com', 'Sample Person', 'facebook.com']) {
    expect(contact({ facebookUrl }).success).toBe(false);
  }
  for (const contactNumber of ['call me', '123']) expect(contact({ contactNumber }).success).toBe(false);
});
