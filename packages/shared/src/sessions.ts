import { z } from 'zod';

export const SESSION_STATES = ['closed', 'current', 'upcoming'] as const;

export const sessionListSchema = z.object({
  /** Newest first. */
  sessions: z.array(z.object({ id: z.number(), number: z.number(), heldOn: z.string(), state: z.enum(SESSION_STATES) })),
  /** What the next one would be. The date is only a suggestion. */
  next: z.object({ number: z.number(), heldOn: z.string() }),
  /** Tutees who don't have both tiers and both groups yet. No session can be made until this is 0. */
  notReady: z.number(),
  tutees: z.number(),
});
export type SessionList = z.infer<typeof sessionListSchema>;

export const createSessionSchema = z.object({ heldOn: z.iso.date() });

export const moveGroupSchema = z.object({
  subject: z.enum(['math', 'english']),
  group: z.number().int().min(1).max(6),
  /** The group on screen, or null if they had none. If that changed meanwhile, nothing is saved. */
  was: z.number().int().min(1).max(6).nullable(),
});
export type MoveGroup = z.infer<typeof moveGroupSchema>;

const LONGEST_BREAK = 56;

/** "2027-01-23" from "2027-01-16" and 7 */
export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export function isSaturday(day: string): boolean {
  return new Date(`${day}T00:00:00Z`).getUTCDay() === 6;
}

/** Today's date in Manila. */
export function manilaDay(now: Date): string {
  return new Date(now.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
}

/** A week after the last session, or the coming Saturday for the first one. */
export function suggestDate(last: string | null, today: string): string {
  if (last) return addDays(last, 7);
  return addDays(today, 6 - new Date(`${today}T00:00:00Z`).getUTCDay());
}

/** Why a session can't be on this day, or null. Sessions can't be deleted, so this also catches a mistyped year. */
export function dateProblem(day: string, last: string | null, today: string): string | null {
  if (last && day <= last) return 'Choose a day after the last session.';
  const from = last && last > today ? last : today;
  if (day > addDays(from, LONGEST_BREAK)) return 'That is more than 8 weeks away. Check the date.';
  if (day < addDays(today, -LONGEST_BREAK)) return 'That is more than 8 weeks ago. Check the date.';
  return null;
}
