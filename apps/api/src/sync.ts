import {
  saveReportSchema,
  syncOutcomeSchema,
  type FormOption,
  type Subject,
  type SyncOutcome,
  type SyncResponse,
  type VersionStatus,
} from '@tpr/shared';
import { select, type Database } from './database';
import { listOptions, saveReport } from './reports';
import { listSessions } from './sessions';

const NOT_VALID: SyncOutcome = { status: 'refused', error: 'Some answers are missing or not valid.' };
const TRY_LATER: SyncOutcome = { status: 'failed', error: 'Something went wrong. Please try again.' };

/**
 * When this person's access to the version ended, or null if it hasn't. Undefined if they never entered it.
 * Work submitted before a version closed, or before they were removed, is still accepted.
 */
async function accessEnd(db: Database, versionId: number, userId: string): Promise<Date | null | undefined> {
  const [row] = await select<{ status: VersionStatus; closedAt: string | Date | null; removedAt: string | Date | null }>(
    db,
    `SELECT v.status, v.closed_at AS "closedAt", m.removed_at AS "removedAt"
     FROM versions v JOIN version_members m ON m.version_id = v.id
     WHERE v.id = $1 AND m.user_id = $2 AND m.joined_at IS NOT NULL AND v.status <> 'draft'`,
    [versionId, userId],
  );
  if (!row || (row.status === 'closed' && !row.closedAt)) return undefined;
  const ends = [row.status === 'closed' ? row.closedAt : null, row.removedAt].flatMap((end) => (end ? [new Date(end).getTime()] : []));
  return ends.length > 0 ? new Date(Math.min(...ends)) : null;
}

/** What earlier tries of these entries did. */
async function pastOutcomes(db: Database, userId: string, mutationIds: string[]): Promise<Map<string, SyncOutcome>> {
  const rows = await select<{ id: string; result: unknown }>(
    db,
    'SELECT id, result FROM mutations WHERE user_id = $1 AND id = ANY ($2::text[]::uuid[])',
    [userId, mutationIds],
  );
  return new Map(rows.map((row) => [row.id, syncOutcomeSchema.parse(row.result)]));
}

/** Saves waiting work in order. Null if this person never had access to the version. */
export async function sync(
  db: Database,
  place: { versionId: number; userId: string },
  sentAt: Date,
  entries: { mutationId: string; [key: string]: unknown }[],
): Promise<SyncResponse | null> {
  const receivedAt = new Date();
  const { versionId, userId } = place;
  const [accessEndedAt, past, { sessions, current }] = await Promise.all([
    accessEnd(db, versionId, userId),
    pastOutcomes(db, userId, entries.map((e) => e.mutationId.toLowerCase())),
    listSessions(db, versionId, receivedAt),
  ]);
  if (accessEndedAt === undefined) return null;

  const loaded = new Map<Subject, Promise<FormOption[]>>();
  const optionsFor = (subject: Subject) => {
    const options = loaded.get(subject) ?? listOptions(db, versionId, subject);
    loaded.set(subject, options);
    return options;
  };

  const shared = { ...place, sentAt, receivedAt, accessEndedAt, sessions, current, optionsFor };
  async function apply(mutationId: string, entry: Record<string, unknown>): Promise<SyncOutcome> {
    const report = saveReportSchema.safeParse(entry.report);
    if (entry.kind !== 'report' || !report.success) return NOT_VALID;
    return saveReport(db, { ...shared, mutationId }, report.data);
  }

  const results: SyncResponse['results'] = [];
  for (const entry of entries) {
    const mutationId = entry.mutationId.toLowerCase();
    let outcome = past.get(mutationId);
    if (!outcome) {
      outcome = await apply(mutationId, entry).catch((error: unknown) => {
        console.error('Sync entry failed:', error instanceof Error ? error.name : 'unknown'); // no details, as in app.ts
        return TRY_LATER;
      });
      // Another try of the same entry may have finished while this one ran.
      if (outcome.status === 'conflict' || outcome.status === 'failed') {
        outcome = (await pastOutcomes(db, userId, [mutationId]).catch(() => null))?.get(mutationId) ?? outcome;
      }
      if (outcome.status === 'saved' || outcome.status === 'held') past.set(mutationId, outcome);
    }
    results.push({ mutationId: entry.mutationId, outcome });
  }
  return { results };
}
