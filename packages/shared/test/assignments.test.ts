import { expect, it } from 'vitest';
import { freeTutors, groupAt, needsTutor, type Board, type BoardTutee } from '../src/index.ts';

const tutor = (id: string, grades: number[] = [5]) => ({
  id, name: id, assigned: [], marks: grades.map((grade) => ({ grade, status: 'present' as const, version: 1 })),
});
const assigned = (tutorId: string, subject: 'math' | 'english', group: number, grade = 5) => ({
  tuteeId: `${tutorId}${subject}${group}`, subject, group, grade, tutorId, tutorName: tutorId, hasReport: false,
});
const free = (assignments: Board['assignments'], subject: 'math' | 'english', group: number) =>
  freeTutors({ tutors: [tutor('a'), tutor('b'), tutor('afternoon', [6])], assignments }, { grade: 5, subject, group }).map((t) => t.id);

it('finds the group at each table and slot', () => {
  expect([groupAt('math', 1, 1), groupAt('math', 1, 2), groupAt('english', 1, 1), groupAt('english', 3, 2)]).toEqual([1, 4, 4, 3]);
});

it('offers only present tutors who are not at another table in that slot', () => {
  expect(free([], 'math', 1)).toEqual(['a', 'b']);
  expect(free([assigned('a', 'math', 1)], 'math', 1)).toEqual(['a', 'b']); // the same group
  expect(free([assigned('a', 'math', 2)], 'math', 1)).toEqual(['b']);
  expect(free([assigned('a', 'english', 4)], 'math', 1)).toEqual(['b']); // English in the same slot
  expect(free([assigned('a', 'math', 4)], 'math', 1)).toEqual(['a', 'b']); // the other slot
  expect(free([assigned('a', 'math', 2, 6)], 'math', 1)).toEqual(['a', 'b']); // the other half
});

it('counts who still needs a tutor', () => {
  const tutee = { id: 't', grade: 5, status: null } as BoardTutee;
  const board = { tutors: [tutor('a'), tutor('afternoon', [6])] };
  expect(needsTutor(board, tutee, undefined)).toBe(true);
  expect(needsTutor(board, tutee, assigned('a', 'math', 1))).toBe(false);
  expect(needsTutor(board, tutee, assigned('afternoon', 'math', 1))).toBe(true);
  expect(needsTutor(board, tutee, { ...assigned('afternoon', 'math', 1), hasReport: true })).toBe(false);
  expect(needsTutor(board, { ...tutee, status: 'absent' }, undefined)).toBe(false);
});
