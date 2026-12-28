import { z } from 'zod';

export const reportStatusSchema = z.enum(['on_time', 'extended', 'late', 'due', 'missing', 'upcoming', 'not_due']);
export type ReportStatus = z.infer<typeof reportStatusSchema>;

export type Presence = 'present' | 'absent';

/** An assigned report is due unless someone is marked absent. Unmarked still counts, so slow syncing blocks nobody. */
export function isReportDue(tutee: Presence | null, tutor: Presence | null): boolean {
  return tutee !== 'absent' && tutor !== 'absent';
}

export interface SessionTimes {
  /** The Saturday, as YYYY-MM-DD in Manila. */
  heldOn: string;
  dueAt: Date;
  extendedUntil: Date;
}

export function hasStarted({ heldOn }: SessionTimes, now: Date): boolean {
  return now >= new Date(`${heldOn}T00:00:00+08:00`);
}

/** `submittedAt` is when the tutor tapped Submit, not when it synced. */
export function reportStatus(
  session: SessionTimes,
  report: { isDue: boolean; submittedAt: Date | null },
  now: Date,
): ReportStatus {
  const { submittedAt } = report;
  if (submittedAt) {
    if (submittedAt <= session.dueAt) return 'on_time';
    return submittedAt <= session.extendedUntil ? 'extended' : 'late';
  }
  if (!report.isDue) return 'not_due';
  if (!hasStarted(session, now)) return 'upcoming';
  return now <= session.extendedUntil ? 'due' : 'missing';
}

/** What a tutor's screens need for one session. It grows with each screen. */
export const bootstrapSchema = z.object({
  /** Up to the current session, newest first. */
  sessions: z.array(
    z.object({ id: z.number(), number: z.number(), heldOn: z.string(), dueAt: z.string(), extendedUntil: z.string() }),
  ),
  /** The session the rest is about. Null before the first session is made. */
  sessionId: z.number().nullable(),
  reports: z.array(
    z.object({
      tuteeId: z.string(),
      firstName: z.string(),
      lastName: z.string(),
      subject: z.enum(['math', 'english']),
      group: z.number(),
      tier: z.enum(['foundational', 'basic', 'intermediate', 'advanced']).nullable(),
      status: reportStatusSchema,
    }),
  ),
  /** Modules taught this session that still need this tutor's feedback. */
  modulesDue: z.array(z.number()).default([]), // copies saved on phones before this existed don't have it
});
export type Bootstrap = z.infer<typeof bootstrapSchema>;
