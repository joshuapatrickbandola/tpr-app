import { z } from 'zod';
import type { MarkTutee, MarkTutor } from './attendance.ts';
import type { SendComment } from './comments.ts';
import type { SaveFeedback } from './modules.ts';
import type { SaveReport } from './reportForm.ts';

/** Each entry takes a few database requests, and the free Workers plan limits those per call. */
export const SYNC_BATCH = 10;

/** Work waiting on a device. The mutation ID lets the server recognize a retry. */
export type SyncEntry = { mutationId: string } & (
  | { kind: 'report'; report: SaveReport }
  | { kind: 'attendance'; mark: MarkTutee }
  | { kind: 'tutorAttendance'; mark: MarkTutor }
  | { kind: 'moduleFeedback'; feedback: SaveFeedback }
  | { kind: 'comment'; comment: SendComment }
);

/** Entries are checked one by one, so a bad one can't block the rest. */
export const syncRequestSchema = z.object({
  /** Whose work this is. On a shared device, someone else may have signed in since. */
  account: z.string(),
  /** By the device's own clock. */
  sentAt: z.iso.datetime(),
  entries: z.array(z.looseObject({ mutationId: z.uuid() })).min(1).max(SYNC_BATCH),
});
export type SyncRequest = { account: string; sentAt: string; entries: SyncEntry[] };

export const syncOutcomeSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('saved'), version: z.number() }),
  /** The tutee was given to someone else first. ERDA decides what happens to it. */
  z.object({ status: z.literal('held') }),
  /** Someone saved a newer version. */
  z.object({ status: z.literal('conflict'), error: z.string() }),
  /** Sending it again won't help until something changes. */
  z.object({ status: z.literal('refused'), error: z.string() }),
  /** Something went wrong on the server. Send it again later. */
  z.object({ status: z.literal('failed'), error: z.string() }),
]);
export type SyncOutcome = z.infer<typeof syncOutcomeSchema>;

export const syncResponseSchema = z.object({
  results: z.array(z.object({ mutationId: z.string(), outcome: syncOutcomeSchema })),
});
export type SyncResponse = z.infer<typeof syncResponseSchema>;
