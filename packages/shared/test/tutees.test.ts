import { expect, it } from 'vitest';
import { privateDetailsSchema, startingTierSchema, tuteeDetailsSchema } from '../src/index.ts';

const details = (changes: object = {}) =>
  tuteeDetailsSchema.safeParse({ firstName: ' Sample ', lastName: 'Child', grade: 5, birthDate: null, assignmentsAllowed: true, healthNote: ' ', ...changes });

it('tidies names and saves empty answers as nothing', () => {
  expect(details().data).toMatchObject({ firstName: 'Sample', birthDate: null, healthNote: null });
  expect(privateDetailsSchema.parse({ parentName: '', parentContact: ' 0900 ', address: null, preferredHospital: '' })).toEqual({
    parentName: null,
    parentContact: '0900',
    address: null,
    preferredHospital: null,
  });
});

it('refuses empty names, other grades and impossible birthdays', () => {
  for (const wrong of [{ firstName: ' ' }, { lastName: '' }, { grade: 4 }, { grade: null }, { birthDate: '2015-02-30' }, { birthDate: '2999-01-01' }, { birthDate: '1900-01-01' }, { birthDate: '' }]) {
    expect(details(wrong).success).toBe(false);
  }
  expect(details({ birthDate: '2016-05-04' }).success).toBe(true);
});

it('has no Advanced tier in Math', () => {
  expect(startingTierSchema.safeParse({ subject: 'math', tier: 'advanced', lesson: 1 }).success).toBe(false);
  expect(startingTierSchema.safeParse({ subject: 'english', tier: 'advanced', lesson: 1 }).success).toBe(true);
  expect(startingTierSchema.safeParse({ subject: 'english', tier: 'advanced', lesson: 7 }).success).toBe(false);
});
