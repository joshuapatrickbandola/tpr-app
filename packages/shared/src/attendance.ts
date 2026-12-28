import { z } from 'zod';
import { cohortOf, type Subject } from './schedule.ts';

const presence = z.enum(['present', 'absent']);

/** One tap on Present or Absent. */
export const markTuteeSchema = z.object({
  sessionId: z.number().int().positive(),
  tuteeId: z.uuid(),
  status: presence,
  /** The version on screen when they tapped. 0 when nobody had marked the tutee. */
  baseVersion: z.number().int().min(0),
  /** By the device's own clock. */
  markedAt: z.iso.datetime(),
});
export type MarkTutee = z.infer<typeof markTuteeSchema>;

/** What DEE and ERDA need to run the current session. */
export const boardSchema = z.object({
  /** Null before the first session is made. */
  session: z.object({ id: z.number(), number: z.number(), heldOn: z.string() }).nullable(),
  tutees: z.array(
    z.object({
      id: z.string(),
      firstName: z.string(),
      lastName: z.string(),
      grade: z.number(),
      math: z.number().nullable(),
      english: z.number().nullable(),
      /** The first answer, even while two people disagree. Null when not marked. */
      status: presence.nullable(),
      version: z.number(),
      /** Set while two people's answers differ. */
      conflict: z.object({ firstBy: z.string(), secondBy: z.string() }).nullable(),
    }),
  ),
});
export type Board = z.infer<typeof boardSchema>;
export type BoardTutee = Board['tutees'][number];

/** Where a tutee sits in Slot 1: cohort A starts with Math and cohort B with English. */
export function firstGroup({ math, english }: Pick<BoardTutee, 'math' | 'english'>): { subject: Subject; group: number } | null {
  const any = math ?? english;
  if (any === null) return null;
  const subject = cohortOf(any) === 'A' ? 'math' : 'english';
  const group = subject === 'math' ? math : english;
  return group === null ? null : { subject, group };
}
