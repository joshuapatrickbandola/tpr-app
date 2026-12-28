import { z } from 'zod';
import { hasStarted, reportStatusSchema, type SessionTimes } from './reports.ts';

// Answers are stored as their position in these lists, so never reorder them.
export const FINISHED = ['All of it', 'Most of it', 'About half', 'Only started'] as const;
export const WORKSHEET = ['Mostly correct', 'About half correct', 'Mostly incorrect', 'Not done'] as const;
export const UNDERSTANDING = ['Can do it alone', 'Can do it with some help', 'Needs a lot of help', 'Not yet'] as const;
export const PARTICIPATION = [
  'Consistently participates',
  'Participates with some encouragement',
  'Limited participation',
] as const;
export const PLAN_HELPED = ['Yes', 'A little', 'No'] as const;

export const readinessSchema = z.enum(['yes', 'review', 'no']);
export type Readiness = z.infer<typeof readinessSchema>;

const position = (list: readonly string[]) => z.number().int().min(0).max(list.length - 1);

const answers = {
  finished: position(FINISHED),
  worksheet: position(WORKSHEET).nullable(),
  understanding: position(UNDERSTANDING),
  participation: position(PARTICIPATION),
  lastPlanHelped: position(PLAN_HELPED).nullable(),
  ready: readinessSchema,
  notes: z.string().max(4000),
  /** Every "pick any" choice, from all questions. */
  optionIds: z.array(z.number().int().positive()).max(100),
};
export const reportAnswersSchema = z.object(answers);
export type ReportAnswers = z.infer<typeof reportAnswersSchema>;

/** Answers while the tutor is still filling them in. */
export type ReportDraft = {
  [K in keyof ReportAnswers]: K extends 'notes' | 'optionIds' ? ReportAnswers[K] : ReportAnswers[K] | null;
};

export const emptyDraft: ReportDraft = {
  finished: null,
  worksheet: null,
  understanding: null,
  participation: null,
  lastPlanHelped: null,
  ready: null,
  notes: '',
  optionIds: [],
};

/** What the browser sends to save a report. */
export const saveReportSchema = reportAnswersSchema.extend({
  id: z.uuid(),
  sessionId: z.number().int().positive(),
  tuteeId: z.uuid(),
  subject: z.enum(['math', 'english']),
  /** The version these changes started from. 0 for a new report. */
  baseVersion: z.number().int().min(0),
  /** Both by the device's own clock. */
  openedAt: z.iso.datetime().nullable(),
  submittedAt: z.iso.datetime(),
});
export type SaveReport = z.infer<typeof saveReportSchema>;

export const formOptionSchema = z.object({
  id: z.number(),
  question: z.enum(['activity', 'difficulty', 'helped', 'mood', 'intervention', 'follow_up']),
  label: z.string(),
  exclusive: z.boolean(),
  needsAssignments: z.boolean(),
  /** False for a retired choice, which only shows on reports that already have it. */
  active: z.boolean(),
});
export type FormOption = z.infer<typeof formOptionSchema>;
export type Question = FormOption['question'];

/** Everything the form shows. */
export const reportFormSchema = z.object({
  session: z.object({ id: z.number(), number: z.number(), heldOn: z.string(), dueAt: z.string(), extendedUntil: z.string() }),
  tutee: z.object({
    id: z.string(),
    firstName: z.string(),
    lastName: z.string(),
    grade: z.number(),
    healthNote: z.string().nullable(),
    assignmentsAllowed: z.boolean(),
  }),
  subject: z.enum(['math', 'english']),
  group: z.number(),
  slot: z.number(),
  /** Null until ERDA sets a tier. */
  lesson: z
    .object({
      tier: z.enum(['foundational', 'basic', 'intermediate', 'advanced']),
      number: z.number(),
      moduleTitle: z.string(),
      continued: z.boolean(),
      /** The module the last session's tutor asked to review first. Forms saved on phones before this existed have none. */
      refresher: z.object({ moduleTitle: z.string(), beforeAssessment: z.boolean() }).nullable().default(null),
      /** Null on the last lesson of a tier. */
      next: z.object({ moduleTitle: z.string(), continued: z.boolean() }).nullable(),
    })
    .nullable(),
  options: z.array(formOptionSchema),
  /** Interventions suggested in the report before this one. */
  lastPlan: z.array(z.string()),
  /** The tutor's other tutees this session, for copying activities. */
  others: z.array(
    z.object({
      tuteeId: z.string(),
      firstName: z.string(),
      subject: z.enum(['math', 'english']),
      activityIds: z.array(z.number()),
    }),
  ),
  editing: z.enum(['not_yet', 'open', 'closed']),
  report: reportAnswersSchema
    .extend({ id: z.string(), version: z.number(), submittedAt: z.string(), status: reportStatusSchema })
    .nullable(),
});
export type ReportForm = z.infer<typeof reportFormSchema>;

/** One sent report, to read only. */
export const tuteeReportSchema = z.object({
  session: z.number(),
  subject: z.enum(['math', 'english']),
  tutee: z.object({ firstName: z.string(), lastName: z.string() }),
  tutorName: z.string(),
  /** As it was that day. */
  lesson: z.object({
    tier: z.enum(['foundational', 'basic', 'intermediate', 'advanced']),
    number: z.number(),
    moduleTitle: z.string(),
    continued: z.boolean(),
  }),
  picked: z.array(formOptionSchema.pick({ question: true, label: true })),
  report: reportAnswersSchema.omit({ optionIds: true }).extend({ submittedAt: z.string(), status: reportStatusSchema }),
});
export type TuteeReport = z.infer<typeof tuteeReportSchema>;

/** Nothing before the session day. After Monday a missing report can be sent, but a sent one can't be edited. */
export function reportEditing(session: SessionTimes, isSubmitted: boolean, now: Date): ReportForm['editing'] {
  if (!hasStarted(session, now)) return 'not_yet';
  return isSubmitted && now > session.extendedUntil ? 'closed' : 'open';
}

/** Picks or unpicks a choice. "None needed" and the like clear the rest of their question, and the other way round. */
export function toggleOption(picked: number[], id: number, options: FormOption[]): number[] {
  if (picked.includes(id)) return picked.filter((other) => other !== id);
  const option = options.find((o) => o.id === id);
  if (!option) return picked;
  const cleared = options.filter((o) => o.question === option.question && (option.exclusive || o.exclusive)).map((o) => o.id);
  return [...picked.filter((other) => !cleared.includes(other)), id];
}

/** The required answers still missing, in the form's words. */
export function missingAnswers(draft: ReportDraft, options: FormOption[]): string[] {
  const hasActivity = options.some((o) => o.question === 'activity' && draft.optionIds.includes(o.id));
  return [
    !hasActivity && 'what you did',
    draft.finished === null && 'how much you finished',
    draft.understanding === null && 'how well they can do it',
    draft.participation === null && 'participation',
    draft.ready === null && "if they're ready to move",
  ].filter((missing) => missing !== false);
}

/** The server's check of the "pick any" choices. Returns null when they are fine. */
export function optionProblem(
  picked: number[],
  options: FormOption[],
  { assignmentsAllowed, alreadyPicked }: { assignmentsAllowed: boolean; alreadyPicked: number[] },
): string | null {
  const chosen = options.filter((o) => picked.includes(o.id));
  if (chosen.length !== picked.length) return 'A choice on this form is out of date. Reload and try again.';
  if (chosen.some((o) => !o.active && !alreadyPicked.includes(o.id))) return 'A choice on this form was retired. Reload and try again.';
  if (!chosen.some((o) => o.question === 'activity')) return 'Still needed: what you did.';
  if (!assignmentsAllowed && chosen.some((o) => o.needsAssignments)) return 'This family asked for no assignments.';
  const clash = chosen.some((o) => o.exclusive && chosen.some((p) => p !== o && p.question === o.question));
  return clash ? 'One choice says there was nothing to pick, but others are picked too.' : null;
}

const MAX_INT = 2 ** 31 - 1;

/**
 * Corrects the device's times by how far its clock was off when it sent the report.
 * Impossible times are flagged for ERDA, never refused.
 */
export function correctSubmitTime(
  device: { openedAt: Date | null; submittedAt: Date; sentAt: Date },
  receivedAt: Date,
  session: SessionTimes,
): { openedAt: Date | null; submittedAt: Date; clockOffsetMs: number; flagged: boolean } {
  const offset = receivedAt.getTime() - device.sentAt.getTime();
  const corrected = new Date(device.submittedAt.getTime() + offset);
  const inFuture = corrected > receivedAt;
  const submittedAt = inFuture ? receivedAt : corrected;
  const openedAt = device.openedAt && new Date(device.openedAt.getTime() + offset);
  return {
    openedAt: openedAt && openedAt <= submittedAt ? openedAt : null,
    submittedAt,
    clockOffsetMs: Math.max(-MAX_INT, Math.min(MAX_INT, offset)),
    flagged: inFuture || !hasStarted(session, submittedAt),
  };
}
