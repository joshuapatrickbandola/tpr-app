import { describe, expect, it } from 'vitest';
import { firstGroup, searchNames } from '../src/index.ts';

it.each([
  [{ math: 1, english: 3 }, { subject: 'math', group: 1 }],
  [{ math: 5, english: 4 }, { subject: 'english', group: 4 }],
  [{ math: null, english: 6 }, { subject: 'english', group: 6 }],
  [{ math: 4, english: null }, null], // their Slot 1 group isn't set
  [{ math: null, english: null }, null],
])('finds where %j sits in Slot 1', (groups, expected) => {
  expect(firstGroup(groups)).toEqual(expected);
});

describe('searchNames', () => {
  const people = ['Marian Cruz', 'Ana Marquez', 'Omar Dizon', 'Iñigo Reyes'].map((name) => ({ name }));
  const search = (text: string) => searchNames(people, text).map((p) => p.name);

  it('puts names that start with the text first, then surnames, then the rest', () => {
    expect(search('MAR ')).toEqual(['Marian Cruz', 'Ana Marquez', 'Omar Dizon']);
  });
  it('ignores accents, and finds nobody for an empty search', () => {
    expect(search('inigo')).toEqual(['Iñigo Reyes']);
    expect(search('Iñi')).toEqual(['Iñigo Reyes']);
    expect(search('  ')).toEqual([]);
  });
});
