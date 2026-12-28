export type Subject = 'math' | 'english';
export type Grade = 5 | 6;
export type Cohort = 'A' | 'B';

/** Groups 1 to 3 are cohort A, and 4 to 6 are cohort B. */
export function cohortOf(group: number): Cohort {
  return group <= 3 ? 'A' : 'B';
}

/** Cohort A takes Math first. Cohort B takes English first. */
export function slotOf(subject: Subject, group: number): 1 | 2 {
  return (subject === 'math') === (cohortOf(group) === 'A') ? 1 : 2;
}

/** A table teaches one subject to a pair of groups, one in each slot. */
export function tableOf(group: number): number {
  return ((group - 1) % 3) + 1;
}

/**
 * The session that "assigned this session" refers to: the earliest one still taking reports on time or
 * extended. So Saturday's session stays current through Monday, and the next one takes over on Tuesday.
 * When none is left, it is the latest session.
 */
export function currentSession<S extends { extendedUntil: Date }>(sessions: S[], now: Date): S | null {
  const inOrder = [...sessions].sort((a, b) => a.extendedUntil.getTime() - b.extendedUntil.getTime());
  return inOrder.find((session) => session.extendedUntil >= now) ?? inOrder.at(-1) ?? null;
}

/** When reports for a Saturday session stop being on time, and stop being extended (Asia/Manila). */
export function sessionDeadlines(heldOn: string): { dueAt: Date; extendedUntil: Date } {
  const dueAt = new Date(`${heldOn}T23:59:59.999+08:00`);
  const extendedUntil = new Date(dueAt.getTime() + 2 * 24 * 60 * 60 * 1000);
  return { dueAt, extendedUntil };
}
