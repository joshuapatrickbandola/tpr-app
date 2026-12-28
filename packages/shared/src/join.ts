import { z } from 'zod';

/** What codes are made of. No 0, O, 1, I or L, because they look alike. */
export const JOIN_LETTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

/** "7K4M-92QX" */
export function formatJoinCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

/** Turns a typed code into its stored form, or null if it can't be a code. Ignores case, spaces and dashes. */
export function normalizeJoinCode(typed: string): string | null {
  const code = typed.toUpperCase().replace(/[\s-]/g, '');
  return /^[2-9A-HJKMNP-Z]{8}$/.test(code) ? code : null;
}

export const ASKED_ROLES = ['tutor', 'pool', 'deputy'] as const;
export type AskedRole = (typeof ASKED_ROLES)[number];

export const joinSchema = z.object({ code: z.string().max(40) });
export const joinRequestSchema = joinSchema.extend({ role: z.enum(ASKED_ROLES) });

/** All that a code reveals on its own. */
export const invitationSchema = z.object({ versionName: z.string() });

export const joinResultSchema = z.object({
  /** "in": they entered. "not_listed": they can ask ERDA for access. */
  result: z.enum(['in', 'not_listed']),
  versionName: z.string(),
});
export type JoinResult = z.infer<typeof joinResultSchema>;
