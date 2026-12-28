import { expect, it } from 'vitest';
import { stillToCome, type OverviewReport } from '../src/index.ts';

const report = (tutorName: string, firstName: string, isIn = false): OverviewReport => ({
  tuteeId: firstName, firstName, lastName: 'Sample', grade: 5, subject: 'math', tutorId: tutorName, tutorName, isIn, review: null, followUps: [],
});

it('groups missing reports by tutor, most first, then by name', () => {
  const rows = stillToCome([report('Cy', 'A'), report('Bea', 'B'), report('Dan', 'C'), report('Dan', 'D'), report('Ana', 'E', true)]);
  expect(rows.map((r) => [r.tutorName, r.reports.map((x) => x.firstName).join()])).toEqual([['Dan', 'C,D'], ['Bea', 'B'], ['Cy', 'A']]);
});
