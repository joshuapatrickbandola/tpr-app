import { emptyDraft, type ReportDraft } from '@tpr/shared';
import { z } from 'zod';

// Drafts stay on this device, apart for each account and version. Phase 3 moves them to the offline store.

const draftSchema = z.object({
  /** The report's ID, made here so sending twice can't make two reports. */
  id: z.uuid(),
  openedAt: z.string(),
  /** The saved version the draft started from. 0 for a new report. */
  baseVersion: z.number(),
  answers: z.object({
    finished: z.number().nullable(),
    worksheet: z.number().nullable(),
    understanding: z.number().nullable(),
    participation: z.number().nullable(),
    lastPlanHelped: z.number().nullable(),
    ready: z.enum(['yes', 'review', 'no']).nullable(),
    notes: z.string(),
    optionIds: z.array(z.number()),
  }),
});
export interface StoredDraft {
  id: string;
  openedAt: string;
  baseVersion: number;
  answers: ReportDraft;
}

export interface DraftPlace {
  account: string;
  versionId: number;
  sessionId: number;
  tuteeId: string;
  subject: string;
}

const keyOf = (p: DraftPlace) => ['tpr.draft', p.account, p.versionId, p.sessionId, p.tuteeId, p.subject].join('|');

export function readDraft(place: DraftPlace): StoredDraft | null {
  try {
    const parsed = draftSchema.safeParse(JSON.parse(localStorage.getItem(keyOf(place)) ?? 'null'));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** False if the device refused, such as when its storage is full. */
export function writeDraft(place: DraftPlace, draft: StoredDraft): boolean {
  try {
    localStorage.setItem(keyOf(place), JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function removeDraft(place: DraftPlace): void {
  try {
    localStorage.removeItem(keyOf(place));
  } catch {
    // Storage is blocked, so there was no draft to remove.
  }
}

export function newDraft(): StoredDraft {
  return { id: crypto.randomUUID(), openedAt: new Date().toISOString(), baseVersion: 0, answers: emptyDraft };
}
