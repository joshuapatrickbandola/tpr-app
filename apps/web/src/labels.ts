import type { ReportStatus } from '@tpr/shared';

export const SUBJECTS = { math: 'Math', english: 'English' };
export const TIERS = { foundational: 'Foundational', basic: 'Basic', intermediate: 'Intermediate', advanced: 'Advanced' };

/** Labels for reports that were sent. The others have none. */
export const SENT: Partial<Record<ReportStatus, { label: string; tone: string }>> = {
  on_time: { label: 'On time', tone: 'ok' },
  extended: { label: 'Extended', tone: 'warn' },
  late: { label: 'Late', tone: 'bad' },
};

/** "M1" or "E4" */
export function groupCode(subject: 'math' | 'english', group: number): string {
  return `${subject === 'math' ? 'M' : 'E'}${group}`;
}

/** "January 16, 2027" from "2027-01-16", whatever the phone's time zone is. */
export function longDate(day: string, year = true): string {
  const options: Intl.DateTimeFormatOptions = { month: 'long', day: 'numeric', timeZone: 'UTC' };
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', year ? { ...options, year: 'numeric' } : options);
}

export function lessonName({ moduleTitle, continued }: { moduleTitle: string; continued: boolean }): string {
  return continued ? `${moduleTitle}, continued` : moduleTitle;
}
