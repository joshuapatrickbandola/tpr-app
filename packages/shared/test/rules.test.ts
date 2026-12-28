import { describe, expect, it } from 'vitest';
import { cohortOf, currentSession, sessionDeadlines, slotOf, standardPath, tableOf, tiersFor } from '../src/index.ts';

describe('schedule', () => {
  it('puts groups 1 to 3 in cohort A and 4 to 6 in cohort B', () => {
    expect([1, 2, 3, 4, 5, 6].map(cohortOf)).toEqual(['A', 'A', 'A', 'B', 'B', 'B']);
  });

  it('gives a cohort Math and English in different slots', () => {
    expect([1, 2, 3, 4, 5, 6].map((g) => slotOf('math', g))).toEqual([1, 1, 1, 2, 2, 2]);
    expect([1, 2, 3, 4, 5, 6].map((g) => slotOf('english', g))).toEqual([2, 2, 2, 1, 1, 1]);
  });

  it('pairs groups 1 and 4, 2 and 5, and 3 and 6 at a table', () => {
    expect([1, 2, 3, 4, 5, 6].map(tableOf)).toEqual([1, 2, 3, 1, 2, 3]);
  });

  it('keeps a session current through Monday, then moves to the next', () => {
    const sessions = ['2027-01-23', '2027-01-09', '2027-01-16'].map((heldOn) => ({ heldOn, ...sessionDeadlines(heldOn) }));
    const at = (time: string) => currentSession(sessions, new Date(`${time}+08:00`))?.heldOn;
    expect(at('2027-01-16T10:00:00')).toBe('2027-01-16');
    expect(at('2027-01-18T23:59:00')).toBe('2027-01-16');
    expect(at('2027-01-19T00:00:00')).toBe('2027-01-23');
    expect(at('2027-03-01T00:00:00')).toBe('2027-01-23');
    expect(currentSession([], new Date())).toBeNull();
  });

  it('ends Saturday and Monday at midnight in Manila', () => {
    const { dueAt, extendedUntil } = sessionDeadlines('2027-01-16');
    expect(dueAt.toISOString()).toBe('2027-01-16T15:59:59.999Z');
    expect(extendedUntil.toISOString()).toBe('2027-01-18T15:59:59.999Z');
  });
});

describe('lesson paths', () => {
  it('has no Advanced tier in Math', () => {
    expect(tiersFor('math')).toEqual(['foundational', 'basic', 'intermediate']);
    expect(tiersFor('english')).toContain('advanced');
    expect(() => standardPath('math', 'advanced', 5)).toThrow();
  });

  it('follows the Math modules for each tier', () => {
    expect(standardPath('math', 'foundational', 5)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(standardPath('math', 'basic', 6)).toEqual([5, 6, 7, 8, 9, 10]);
    expect(standardPath('math', 'intermediate', 6)).toEqual([7, 8, 9, 10, 11, 12]);
  });

  it('uses English path A only for Grade 5 Foundational and Basic, and Grade 6 Foundational', () => {
    const usesA = (['foundational', 'basic', 'intermediate', 'advanced'] as const).map((tier) =>
      ([5, 6] as const).map((grade) => standardPath('english', tier, grade).join() === '1,2,2,3,4,5'),
    );
    expect(usesA).toEqual([[true, true], [true, false], [false, false], [false, false]]);
  });
});
