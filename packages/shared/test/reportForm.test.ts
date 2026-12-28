import { describe, expect, it } from 'vitest';
import {
  correctSubmitTime,
  emptyDraft,
  missingAnswers,
  optionProblem,
  reportEditing,
  sessionDeadlines,
  toggleOption,
  type FormOption,
} from '../src/index.ts';

const option = (id: number, question: FormOption['question'], extra: Partial<FormOption> = {}): FormOption => ({
  id,
  question,
  label: `Option ${id}`,
  exclusive: false,
  needsAssignments: false,
  active: true,
  ...extra,
});
const options = [
  option(1, 'activity'),
  option(2, 'activity'),
  option(3, 'intervention'),
  option(4, 'intervention', { needsAssignments: true }),
  option(5, 'intervention', { exclusive: true }),
  option(6, 'mood', { active: false }),
];
const session = { heldOn: '2027-01-16', ...sessionDeadlines('2027-01-16') };
const manila = (time: string) => new Date(`${time}+08:00`);

describe('reportEditing', () => {
  it.each([
    ['2027-01-15T23:59:59', false, 'not_yet'],
    ['2027-01-16T00:00:00', false, 'open'],
    ['2027-01-18T23:59:59', true, 'open'],
    ['2027-01-19T00:00:00', true, 'closed'],
    ['2027-01-19T00:00:00', false, 'open'], // a missing report can still be sent
  ])('at %s, submitted %s, is %s', (time, submitted, expected) => {
    expect(reportEditing(session, submitted, manila(time))).toBe(expected);
  });
});

describe('toggleOption', () => {
  it('picks and unpicks', () => {
    expect(toggleOption([1], 2, options)).toEqual([1, 2]);
    expect(toggleOption([1, 2], 1, options)).toEqual([2]);
  });
  it('clears the rest of the question for "None needed", and only that question', () => {
    expect(toggleOption([1, 3, 4], 5, options)).toEqual([1, 5]);
    expect(toggleOption([1, 5], 3, options)).toEqual([1, 3]);
  });
});

describe('missingAnswers', () => {
  it('lists every required answer, and nothing once they are given', () => {
    expect(missingAnswers(emptyDraft, options)).toHaveLength(5);
    const done = { ...emptyDraft, finished: 0, understanding: 0, participation: 0, ready: 'no' as const, optionIds: [1] };
    expect(missingAnswers(done, options)).toEqual([]);
    expect(missingAnswers({ ...done, optionIds: [3] }, options)).toEqual(['what you did']);
  });
});

describe('optionProblem', () => {
  const check = (picked: number[], assignmentsAllowed = true, alreadyPicked: number[] = []) =>
    optionProblem(picked, options, { assignmentsAllowed, alreadyPicked });

  it('accepts good choices, and a retired one the report already had', () => {
    expect(check([1, 3, 4])).toBeNull();
    expect(check([1, 6], true, [6])).toBeNull();
  });
  it.each<[string, number[], boolean]>([
    ['unknown', [1, 99], true],
    ['repeated', [1, 1], true],
    ['retired', [1, 6], true],
    ['no activity', [3], true],
    ['take-home practice when not allowed', [1, 4], false],
    ['"None needed" with another', [1, 3, 5], true],
  ])('refuses %s', (_name, picked, allowed) => {
    expect(check(picked, allowed)).toEqual(expect.any(String));
  });
});

describe('correctSubmitTime', () => {
  const at = (openedAt: string | null, submittedAt: string, sentAt: string, receivedAt: string) =>
    correctSubmitTime(
      { openedAt: openedAt ? manila(openedAt) : null, submittedAt: manila(submittedAt), sentAt: manila(sentAt) },
      manila(receivedAt),
      session,
    );

  it('keeps the time Submit was tapped, not the time it synced', () => {
    const result = at('2027-01-16T17:50:00', '2027-01-16T18:00:00', '2027-01-19T09:00:00', '2027-01-19T09:00:00');
    expect(result).toEqual({
      openedAt: manila('2027-01-16T17:50:00'),
      submittedAt: manila('2027-01-16T18:00:00'),
      clockOffsetMs: 0,
      flagged: false,
    });
  });
  it('corrects a clock that is 2 hours slow', () => {
    const result = at(null, '2027-01-16T22:30:00', '2027-01-16T22:31:00', '2027-01-17T00:31:00');
    expect(result.submittedAt).toEqual(manila('2027-01-17T00:30:00'));
    expect(result.flagged).toBe(false);
  });
  it('flags times before the session or after it was sent', () => {
    expect(at(null, '2027-01-15T18:00:00', '2027-01-16T18:00:00', '2027-01-16T18:00:00').flagged).toBe(true);
    const future = at(null, '2027-01-17T18:00:00', '2027-01-16T18:00:00', '2027-01-16T18:00:00');
    expect(future).toMatchObject({ flagged: true, submittedAt: manila('2027-01-16T18:00:00') });
  });
  it('fits a clock that is years off into the database', () => {
    const result = at(null, '2000-01-01T00:00:00', '2000-01-01T00:01:00', '2027-01-16T18:01:00');
    expect(result.submittedAt).toEqual(manila('2027-01-16T18:00:00'));
    expect(result.clockOffsetMs).toBe(2 ** 31 - 1);
  });
});
