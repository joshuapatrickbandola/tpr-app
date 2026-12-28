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

/** When reports for a Saturday session stop being on time, and stop being extended (Asia/Manila). */
export function sessionDeadlines(heldOn: string): { dueAt: Date; extendedUntil: Date } {
  const dueAt = new Date(`${heldOn}T23:59:59.999+08:00`);
  const extendedUntil = new Date(dueAt.getTime() + 2 * 24 * 60 * 60 * 1000);
  return { dueAt, extendedUntil };
}
