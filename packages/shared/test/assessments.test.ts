import { expect, it } from 'vitest';
import { standardPath, startingLesson, type Grade, type Subject, type Tier } from '../src/index.ts';

const start = (subject: Subject, grade: Grade, from: Tier, to: Tier) =>
  startingLesson({ tier: from, path: standardPath(subject, from, grade) }, { tier: to, path: standardPath(subject, to, grade) });

it.each([
  ['math', 5, 'foundational', 'basic', 3], // module 7
  ['math', 6, 'basic', 'intermediate', 5], // module 11
  ['math', 5, 'foundational', 'intermediate', 1],
  ['math', 5, 'intermediate', 'basic', 1], // moving down
  ['math', 5, 'basic', 'basic', 1], // repeating
  ['english', 5, 'basic', 'intermediate', 6],
  ['english', 6, 'foundational', 'basic', 6],
  // ERDA picks: the same six lessons
  ['english', 5, 'foundational', 'basic', null],
  ['english', 5, 'intermediate', 'advanced', null],
  ['english', 6, 'basic', 'intermediate', null],
  ['english', 6, 'advanced', 'basic', null],
  // ERDA picks: moving down to modules they already had
  ['english', 5, 'intermediate', 'basic', null],
  ['english', 6, 'basic', 'foundational', null],
] as const)('%s grade %i, %s to %s', (subject, grade, from, to, expected) => {
  expect(start(subject, grade, from, to)).toBe(expected);
});
