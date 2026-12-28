import {
  can,
  markTuteeSchema,
  markTutorSchema,
  saveFeedbackSchema,
  saveReportSchema,
  sendCommentSchema,
  syncOutcomeSchema,
  type Division,
  type FormOption,
  type Subject,
  type SyncOutcome,
  type SyncResponse,
  type VersionStatus,
} from '@tpr/shared';
import { markTutee, markTutor } from './attendance';
import { saveComment } from './comments';
import { select, type Database } from './database';
import { saveFeedback } from './modules';
import { listOptions, saveReport } from './reports';
import { listSessions } from './sessions';

const NOT_VALID: SyncOutcome = { status: 'refused', error: 'Some answers are missing or not valid.' };
const NO_ATTENDANCE: SyncOutcome = { status: 'refused', error: "You can't take attendance in this version." };
const NO_ACCESS: SyncOutcome = { status: 'refused', error: 'You no longer have access to this version.' };
const TRY_LATER: SyncOutcome = { status: 'failed', error: 'Something went wrong. Please try again.' };

/**
 * This person's division, and when their access to the version ended, or null if it hasn't.
 * Null if they never entered it.
 * Work submitted before a version closed, or before they were removed, is still accepted.
 */
async function findMember(
  db: Database,
  versionId: number,
  userId: string,
): Promise<{ division: Division | null; accessEndedAt: Date | null } | null> {
  const [row] = await select<{
    status: VersionStatus;
    division: Division | null;
    closedAt: string | Date | null;
    removedAt: string | Date | null;
  }>(
    db,
    `SELECT v.status, m.division, v.closed_at AS "closedAt", m.removed_at AS "removedAt"
     FROM versions v JOIN version_members m ON m.version_id = v.id
     WHERE v.id = $1 AND m.user_id = $2 AND m.joined_at IS NOT NULL AND v.status <> 'draft'`,
    [versionId, userId],
  );
  if (!row || (row.status === 'closed' && !row.closedAt)) return null;
  const ends = [row.status === 'closed' ? row.closedAt : null, row.removedAt].flatMap((end) => (end ? [new Date(end).getTime()] : []));
  return { division: row.division, accessEndedAt: ends.length > 0 ? new Date(Math.min(...ends)) : null };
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
  const [member, past, { sessions, current }] = await Promise.all([
    findMember(db, versionId, userId),
    pastOutcomes(db, userId, entries.map((e) => e.mutationId.toLowerCase())),
    listSessions(db, versionId, receivedAt),
  ]);
  if (!member) return null;
  const { division, accessEndedAt } = member;

  const loaded = new Map<Subject, Promise<FormOption[]>>();
  const optionsFor = (subject: Subject) => {
    const options = loaded.get(subject) ?? listOptions(db, versionId, subject);
    loaded.set(subject, options);
    return options;
  };

  // What the device's clock said, corrected by how far off it is now.
  const correct = (time: string) => new Date(time).getTime() + receivedAt.getTime() - sentAt.getTime();
  const shared = { ...place, sentAt, receivedAt, accessEndedAt, sessions, current, optionsFor };
  async function apply(mutationId: string, entry: Record<string, unknown>): Promise<SyncOutcome> {
    if (entry.kind === 'attendance' || entry.kind === 'tutorAttendance') {
      const tutee = entry.kind === 'attendance' ? markTuteeSchema.safeParse(entry.mark).data : undefined;
      const tutor = entry.kind === 'tutorAttendance' ? markTutorSchema.safeParse(entry.mark).data : undefined;
      const mark = tutee ?? tutor;
      if (!mark) return NOT_VALID;
      const markedAt = correct(mark.markedAt);
      // Whether they may was true or false when they tapped, so a version closing later doesn't matter.
      const allowed = division !== null && can({ as: division, staffKind: null, readOnly: false }, 'takeAttendance');
      if (!allowed || (accessEndedAt && markedAt > accessEndedAt.getTime())) return NO_ATTENDANCE;
      const context = { ...shared, mutationId };
      return tutor ? markTutor(db, context, tutor) : markTutee(db, context, tutee!);
    }
    if (entry.kind === 'moduleFeedback') {
      const feedback = saveFeedbackSchema.safeParse(entry.feedback);
      if (!feedback.success) return NOT_VALID;
      if (accessEndedAt && correct(feedback.data.submittedAt) > accessEndedAt.getTime()) return NO_ACCESS;
      return saveFeedback(db, { ...place, mutationId }, feedback.data);
    }
    if (entry.kind === 'comment') {
      const comment = sendCommentSchema.safeParse(entry.comment);
      if (!comment.success) return NOT_VALID;
      const sent = correct(comment.data.submittedAt);
      if (accessEndedAt && sent > accessEndedAt.getTime()) return NO_ACCESS;
      return saveComment(db, { ...place, mutationId }, comment.data, new Date(Math.min(sent, receivedAt.getTime())));
    }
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
