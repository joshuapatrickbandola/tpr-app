import { expect, it } from 'vitest';
import { dependsOnGrade, pathOf, type SyllabusLesson } from '../src/index.ts';

const lesson = (grade: number, number: number, moduleId: number, tutees: number): SyllabusLesson => ({
  subject: 'math', tier: 'basic', grade, lesson: number, moduleId, continued: false, tutees,
});

it('joins the grades only when their paths are the same', () => {
  const same = [lesson(5, 2, 6, 1), lesson(5, 1, 5, 2), lesson(6, 1, 5, 3), lesson(6, 2, 6, 0)];
  expect(dependsOnGrade(same)).toBe(false);
  expect(dependsOnGrade([...same.slice(0, 3), lesson(6, 2, 7, 0)])).toBe(true);
  expect(pathOf(same, 'basic', null).map((l) => [l.lesson, l.tutees])).toEqual([[1, 5], [2, 1]]);
  expect(pathOf(same, 'basic', 6).map((l) => [l.lesson, l.tutees])).toEqual([[1, 3], [2, 0]]);
});
