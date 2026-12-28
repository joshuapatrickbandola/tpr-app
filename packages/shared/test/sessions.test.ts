import { expect, it } from 'vitest';
import { dateProblem, isSaturday, manilaDay, suggestDate } from '../src/index.ts';

it('suggests a week later, or the coming Saturday for the first session', () => {
  expect(suggestDate('2027-01-30', '2027-01-31')).toBe('2027-02-06');
  expect(suggestDate(null, '2027-01-13')).toBe('2027-01-16'); // a Wednesday
  expect(suggestDate(null, '2027-01-16')).toBe('2027-01-16');
  expect(suggestDate(null, '2027-01-17')).toBe('2027-01-23');
  expect(isSaturday('2027-01-16')).toBe(true);
  expect(isSaturday('2027-01-17')).toBe(false);
});

it('uses the day in Manila', () => {
  expect(manilaDay(new Date('2027-01-15T15:59:00Z'))).toBe('2027-01-15');
  expect(manilaDay(new Date('2027-01-15T16:00:00Z'))).toBe('2027-01-16');
});

it('catches days before the last session and mistyped years', () => {
  expect(dateProblem('2027-01-23', '2027-01-16', '2027-01-17')).toBeNull();
  expect(dateProblem('2027-01-16', '2027-01-16', '2027-01-17')).not.toBeNull();
  expect(dateProblem('2028-01-23', '2027-01-16', '2027-01-17')).not.toBeNull();
  expect(dateProblem('2026-01-17', null, '2027-01-17')).not.toBeNull();
});
