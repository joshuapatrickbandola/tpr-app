import { z } from 'zod';
import type { Board, BoardAssignment, BoardTutee, BoardTutor } from './attendance.ts';
import { slotOf, type Subject } from './schedule.ts';

/** Gives one or more tutees to a tutor, or to nobody. All of them change, or none do. */
export const assignSchema = z.object({
  sessionId: z.number().int().positive(),
  tutorId: z.uuid().nullable(),
  items: z
    .array(
      z.object({
        tuteeId: z.uuid(),
        subject: z.enum(['math', 'english']),
        /** Who was on screen. If that changed meanwhile, nothing is saved. */
        was: z.uuid().nullable(),
      }),
    )
    .min(1)
    .max(60)
    .refine((items) => new Set(items.map((i) => `${i.tuteeId} ${i.subject}`)).size === items.length),
});
export type Assign = z.infer<typeof assignSchema>;

export interface Seat {
  grade: number;
  subject: Subject;
  group: number;
}

/** One group in one slot: a table teaches a cohort A group and a cohort B group. */
export function groupAt(subject: Subject, table: number, slot: 1 | 2): number {
  return slotOf(subject, table) === slot ? table : table + 3;
}

export function groupOf(tutee: BoardTutee, subject: Subject): number | null {
  return subject === 'math' ? tutee.math : tutee.english;
}

export function tutorStatus(tutors: BoardTutor[], tutorId: string, grade: number) {
  return tutors.find((t) => t.id === tutorId)?.marks.find((m) => m.grade === grade)?.status ?? null;
}

/** Tutors marked present for that half who aren't with another group in the same slot. */
export function freeTutors({ tutors, assignments }: Pick<Board, 'tutors' | 'assignments'>, seat: Seat): BoardTutor[] {
  const slot = slotOf(seat.subject, seat.group);
  const elsewhere = new Set(
    assignments
      .filter((a) => a.grade === seat.grade && slotOf(a.subject, a.group) === slot && !(a.subject === seat.subject && a.group === seat.group))
      .map((a) => a.tutorId),
  );
  return tutors.filter((t) => !elsewhere.has(t.id) && t.marks.some((m) => m.grade === seat.grade && m.status === 'present'));
}

/** Whether a tutee who is here, or may be, still needs a tutor who is here. */
export function needsTutor(board: Pick<Board, 'tutors'>, tutee: BoardTutee, assignment: BoardAssignment | undefined): boolean {
  if (tutee.status === 'absent' || assignment?.hasReport) return false;
  return !assignment || tutorStatus(board.tutors, assignment.tutorId, tutee.grade) !== 'present';
}
