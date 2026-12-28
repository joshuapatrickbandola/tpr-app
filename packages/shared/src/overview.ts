import { z } from 'zod';

/** ERDA's summary of one session. */
export const overviewSchema = z.object({
  /** Every session that has started, newest first. The first one when none has. */
  sessions: z.array(z.object({ id: z.number(), number: z.number(), heldOn: z.string() })),
  /** Null before the first session is made. */
  sessionId: z.number().nullable(),
  /** Reports can no longer come in on time or extended, so the rest are missing. */
  isOver: z.boolean(),
  /** Every report that is due or in. */
  reports: z.array(
    z.object({
      tuteeId: z.string(),
      firstName: z.string(),
      lastName: z.string(),
      grade: z.number(),
      subject: z.enum(['math', 'english']),
      tutorId: z.string(),
      tutorName: z.string(),
      isIn: z.boolean(),
      /** The module to review, if the tutor asked for a refresher. */
      review: z.string().nullable(),
      followUps: z.array(z.string()),
    }),
  ),
  /** Only while the session is the current one, because these can't be fixed afterward. */
  needTutor: z.number(),
  /** Tutees two people marked differently. */
  conflicts: z.array(z.string()),
  /** Tutees waiting for a tier assessment, from any session. */
  assessments: z.number(),
  /** Reports for reassigned tutees that ERDA hasn't decided on, from any session. */
  held: z.number(),
  /** People waiting for ERDA to let them in. */
  requests: z.number(),
  /** Comments from tutors that aren't resolved. */
  comments: z.number(),
});
export type Overview = z.infer<typeof overviewSchema>;
export type OverviewReport = Overview['reports'][number];

/** Tutors whose reports aren't in, with the most first. */
export function stillToCome(reports: OverviewReport[]): { tutorId: string; tutorName: string; reports: OverviewReport[] }[] {
  const byTutor = new Map<string, OverviewReport[]>();
  for (const report of reports.filter((r) => !r.isIn)) byTutor.set(report.tutorId, [...(byTutor.get(report.tutorId) ?? []), report]);
  return [...byTutor.entries()]
    .map(([tutorId, rows]) => ({ tutorId, tutorName: rows[0]!.tutorName, reports: rows }))
    .sort((a, b) => b.reports.length - a.reports.length || a.tutorName.localeCompare(b.tutorName));
}
