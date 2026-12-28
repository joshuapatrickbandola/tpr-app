import { z } from 'zod';
import { cohortOf, type Subject } from './schedule.ts';

const presence = z.enum(['present', 'absent']);
const tier = z.enum(['foundational', 'basic', 'intermediate', 'advanced']);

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

/** Tutors are marked once per half, because someone may come only in the morning. */
export const markTutorSchema = markTuteeSchema.omit({ tuteeId: true }).extend({
  tutorId: z.uuid(),
  /** 5 is the morning half and 6 the afternoon. */
  grade: z.union([z.literal(5), z.literal(6)]),
});
export type MarkTutor = z.infer<typeof markTutorSchema>;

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
      mathTier: tier.nullable(),
      englishTier: tier.nullable(),
      /** The first answer, even while two people disagree. Null when not marked. */
      status: presence.nullable(),
      version: z.number(),
      /** Set while two people's answers differ. */
      conflict: z.object({ firstBy: z.string(), secondBy: z.string() }).nullable(),
    }),
  ),
  /** Everyone in the version, because deputies and pools can tutor too. */
  tutors: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      /** The grades they have tutees in this session. */
      assigned: z.array(z.number()),
      marks: z.array(z.object({ grade: z.number(), status: presence, version: z.number() })),
    }),
  ),
  assignments: z.array(
    z.object({
      tuteeId: z.string(),
      subject: z.enum(['math', 'english']),
      grade: z.number(),
      group: z.number(),
      tutorId: z.string(),
      /** They may have left the version, so they may not be in `tutors`. */
      tutorName: z.string(),
      /** The assignment is locked then. */
      hasReport: z.boolean(),
    }),
  ),
});
export type Board = z.infer<typeof boardSchema>;
export type BoardTutee = Board['tutees'][number];
export type BoardTutor = Board['tutors'][number];
export type BoardAssignment = Board['assignments'][number];

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

/** People whose name has the text, ignoring accents. Names with a word that starts with it come first. */
export function searchNames<T extends { name: string }>(people: readonly T[], text: string): T[] {
  const wanted = plain(text);
  if (!wanted) return [];
  const rank = (name: string) => (name.startsWith(wanted) ? 0 : name.includes(` ${wanted}`) ? 1 : 2);
  return people
    .map((person) => ({ person, name: plain(person.name) }))
    .filter(({ name }) => name.includes(wanted))
    .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name))
    .map(({ person }) => person);
}

/** Where a tutee sits in Slot 1: cohort A starts with Math and cohort B with English. */
export function firstGroup({ math, english }: Pick<BoardTutee, 'math' | 'english'>): { subject: Subject; group: number } | null {
  const any = math ?? english;
  if (any === null) return null;
  const subject = cohortOf(any) === 'A' ? 'math' : 'english';
  const group = subject === 'math' ? math : english;
  return group === null ? null : { subject, group };
}
