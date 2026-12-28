import { expect, it } from 'vitest';
import { firstGroup } from '../src/index.ts';

it.each([
  [{ math: 1, english: 3 }, { subject: 'math', group: 1 }],
  [{ math: 5, english: 4 }, { subject: 'english', group: 4 }],
  [{ math: null, english: 6 }, { subject: 'english', group: 6 }],
  [{ math: 4, english: null }, null], // their Slot 1 group isn't set
  [{ math: null, english: null }, null],
])('finds where %j sits in Slot 1', (groups, expected) => {
  expect(firstGroup(groups)).toEqual(expected);
});
