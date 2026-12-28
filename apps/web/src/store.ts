import { emptyDraft, type CommentAbout, type FeedbackAnswers, type MarkTutee, type MarkTutor, type ReportDraft, type SaveFeedback, type SaveReport, type SendComment, type Subject } from '@tpr/shared';
import { Dexie, type Table } from 'dexie';

/** One report on this device. The account and version keep people and terms apart. */
export interface Place {
  account: string;
  versionId: number;
  sessionId: number;
  tuteeId: string;
  subject: Subject;
}

export interface StoredDraft {
  /** The report's ID, made here so sending twice can't make two reports. */
  id: string;
  openedAt: string;
  /** The saved version the draft started from. 0 for a new report. */
  baseVersion: number;
  answers: ReportDraft;
}

/** Work the server hasn't confirmed. */
interface Unsent {
  seq: number;
  mutationId: string;
  /** Who the work is about. For tutor attendance, the tutor. For feedback, the module. For comments, what it is about. */
  tuteeName: string;
  /** Only "waiting" entries get sent. The others need the person to look at them. */
  status: 'waiting' | 'held' | 'conflict' | 'refused';
  error: string;
  /** Set before the first try. From then on the server may have it, even if no reply came. */
  sent: boolean;
}

export type ReportEntry = Unsent & Place & { kind?: 'report'; report: SaveReport }; // the first ones had no kind
type Marked = { kind: 'attendance'; mark: MarkTutee } | { kind: 'tutorAttendance'; mark: MarkTutor };
export type MarkEntry = Unsent & Pick<Place, 'account' | 'versionId'> & Marked;
export type FeedbackEntry = Unsent & Pick<Place, 'account' | 'versionId'> & { kind: 'moduleFeedback'; feedback: SaveFeedback };
export type CommentEntry = Unsent & Pick<Place, 'account' | 'versionId'> & { kind: 'comment'; comment: SendComment };
export type OutboxEntry = ReportEntry | MarkEntry | FeedbackEntry | CommentEntry;

export const isMark = (entry: OutboxEntry): entry is MarkEntry => 'mark' in entry;
export const isReport = (entry: OutboxEntry): entry is ReportEntry => 'report' in entry;
export const isFeedback = (entry: OutboxEntry): entry is FeedbackEntry => 'feedback' in entry;
export const isComment = (entry: OutboxEntry): entry is CommentEntry => 'comment' in entry;

/** One tutor's feedback on one module. */
export interface FeedbackPlace {
  account: string;
  versionId: number;
  roundId: number;
  moduleId: number;
}
type FeedbackDraft = FeedbackAnswers & { baseVersion: number };

/** The comment being written. One per account and version. */
export interface CommentDraft {
  about: CommentAbout;
  targetId: string;
  body: string;
}

/** What the server last answered, for opening the app with no internet. */
export interface CachedAnswer {
  account: string;
  versionId: number;
  path: string;
  data: unknown;
  savedAt: number;
}

/** A module PDF kept for opening with no internet. */
export interface SavedPdf {
  account: string;
  versionId: number;
  fileId: number;
  data: ArrayBuffer;
  savedAt: number;
}

const PLACE = '[account+versionId+sessionId+tuteeId+subject]';

export class Store extends Dexie {
  declare drafts: Table<Place & StoredDraft>;
  declare outbox: Table<OutboxEntry, number, Omit<ReportEntry, 'seq'> | Omit<MarkEntry, 'seq'> | Omit<FeedbackEntry, 'seq'> | Omit<CommentEntry, 'seq'>>;
  declare feedbackDrafts: Table<FeedbackPlace & FeedbackDraft>;
  declare commentDrafts: Table<Pick<Place, 'account' | 'versionId'> & CommentDraft>;
  declare pdfs: Table<SavedPdf, [string, number, number]>;
  declare cache: Table<CachedAnswer>;

  constructor(name = 'tpr') {
    super(name);
    this.version(1).stores({ drafts: PLACE, outbox: `++seq, account, ${PLACE}` });
    this.version(2).stores({ cache: '[account+versionId+path]' });
    this.version(3).stores({ feedbackDrafts: '[account+versionId+roundId+moduleId]' });
    this.version(4).stores({ commentDrafts: '[account+versionId]' });
    this.version(5).stores({ pdfs: '[account+versionId+fileId]' });
  }
}
export const store = new Store();

const keyOf = (p: Place) => [p.account, p.versionId, p.sessionId, p.tuteeId, p.subject];

export function placeKey(p: Omit<Place, 'account' | 'versionId'>): string {
  return `${p.sessionId} ${p.tuteeId} ${p.subject}`;
}

/** `grade` is for tutors, who are marked once per half. */
export function markKey(sessionId: number, personId: string, grade?: number): string {
  return `${sessionId} ${personId} attendance${grade ? ` ${grade}` : ''}`;
}

const keyOfMark = (m: Marked) =>
  m.kind === 'attendance' ? markKey(m.mark.sessionId, m.mark.tuteeId) : markKey(m.mark.sessionId, m.mark.tutorId, m.mark.grade);

export const feedbackKey = (p: Pick<FeedbackPlace, 'roundId' | 'moduleId'>) => `${p.roundId} ${p.moduleId} feedback`;

/** Names what an entry changes. Two entries with the same key change the same thing. */
export function entryKey(entry: OutboxEntry): string {
  if (isComment(entry)) return entry.mutationId; // each one is new
  if (isFeedback(entry)) return feedbackKey(entry.feedback);
  return isMark(entry) ? keyOfMark(entry) : placeKey(entry);
}

export function baseOf(entry: OutboxEntry): number {
  if (isComment(entry)) return 0;
  return isMark(entry) ? entry.mark.baseVersion : isFeedback(entry) ? entry.feedback.baseVersion : entry.report.baseVersion;
}

/** The address of a report's form, in the app and on the server. */
export function formPath(p: Omit<Place, 'account'>): string {
  return `/v/${p.versionId}/reports/${p.sessionId}/${p.tuteeId}/${p.subject}`;
}

export function newDraft(): StoredDraft {
  return { id: crypto.randomUUID(), openedAt: new Date().toISOString(), baseVersion: 0, answers: emptyDraft };
}

export async function writeDraft(place: Place, draft: StoredDraft, db = store): Promise<void> {
  await db.drafts.put({ ...place, ...draft });
}

/** A draft that builds on a change that was just saved now builds on the saved version. */
export async function moveDraft(entry: ReportEntry, version: number, db: Store): Promise<void> {
  const draft = await db.drafts.get(keyOf(entry));
  if (draft?.baseVersion === entry.report.baseVersion) await db.drafts.update(keyOf(entry), { baseVersion: version });
}

/** What this device has for a report: answers not submitted yet, and the last submitted ones still in the outbox. */
export async function readLocal(place: Place, db = store): Promise<{ draft?: StoredDraft; entry?: ReportEntry }> {
  const [draft, entries] = await Promise.all([db.drafts.get(keyOf(place)), entriesFor(place, db)]);
  const entry = entries.at(-1);
  return { ...(draft && { draft }), ...(entry && { entry }) };
}

async function entriesFor(place: Place, db: Store): Promise<ReportEntry[]> {
  return (await db.outbox.where(PLACE).equals(keyOf(place)).sortBy('seq')).filter(isReport);
}

/** Forgets the draft and any submitted answers for this report that haven't been saved. */
export async function forget(place: Place, db = store): Promise<void> {
  await db.transaction('rw', db.drafts, db.outbox, async () => {
    await db.drafts.delete(keyOf(place));
    await db.outbox.where(PLACE).equals(keyOf(place)).delete();
  });
}

/**
 * Puts a submitted report in the outbox and removes its draft, both or neither.
 * It replaces an earlier entry, unless the server may already have that one. Then it goes behind it.
 */
export async function submitReport(place: Place, tuteeName: string, report: SaveReport, db = store): Promise<void> {
  await db.transaction('rw', db.drafts, db.outbox, async () => {
    const earlier = await entriesFor(place, db);
    const maybeSaved = earlier.some((e) => e.status === 'waiting' && e.sent);
    const first = earlier[0]?.report;
    // Changing a report that never arrived keeps the time Submit was first tapped.
    const keepsTime = !maybeSaved && first && first.baseVersion === 0 && report.baseVersion === 0;
    await db.outbox.bulkDelete(earlier.filter((e) => !(e.status === 'waiting' && e.sent)).map((e) => e.seq));
    await db.outbox.add({
      ...place,
      kind: 'report',
      mutationId: crypto.randomUUID(),
      tuteeName,
      report: keepsTime ? { ...report, submittedAt: first.submittedAt } : report,
      status: 'waiting',
      error: '',
      sent: false,
    });
    await db.drafts.delete(keyOf(place));
  });
}

const keyOfFeedback = (p: FeedbackPlace): [string, number, number, number] => [p.account, p.versionId, p.roundId, p.moduleId];

async function feedbackFor(place: FeedbackPlace, db: Store): Promise<FeedbackEntry[]> {
  const mine = (await db.outbox.where('account').equals(place.account).sortBy('seq')).filter(isFeedback);
  return mine.filter((e) => e.versionId === place.versionId && entryKey(e) === feedbackKey(place));
}

export async function readFeedback(place: FeedbackPlace, db = store): Promise<{ draft?: FeedbackDraft; entry?: FeedbackEntry }> {
  const [draft, entries] = await Promise.all([db.feedbackDrafts.get(keyOfFeedback(place)), feedbackFor(place, db)]);
  const entry = entries.at(-1);
  return { ...(draft && { draft }), ...(entry && { entry }) };
}

/** The same as `moveDraft`, for feedback. */
export async function moveFeedbackDraft({ account, versionId, feedback }: FeedbackEntry, version: number, db: Store): Promise<void> {
  const key = keyOfFeedback({ account, versionId, roundId: feedback.roundId, moduleId: feedback.moduleId });
  const draft = await db.feedbackDrafts.get(key);
  if (draft?.baseVersion === feedback.baseVersion) await db.feedbackDrafts.update(key, { baseVersion: version });
}

export async function writeFeedbackDraft(place: FeedbackPlace, draft: FeedbackDraft, db = store): Promise<void> {
  await db.feedbackDrafts.put({ ...place, ...draft });
}

/** Puts feedback in the outbox and removes its draft. It replaces an earlier entry the server can't have yet. */
export async function submitFeedback(place: FeedbackPlace, moduleTitle: string, feedback: SaveFeedback, db = store): Promise<void> {
  await db.transaction('rw', db.feedbackDrafts, db.outbox, async () => {
    const old = (await feedbackFor(place, db)).filter((e) => !(e.status === 'waiting' && e.sent));
    await db.outbox.bulkDelete(old.map((e) => e.seq));
    await db.outbox.add({
      account: place.account,
      versionId: place.versionId,
      kind: 'moduleFeedback',
      mutationId: crypto.randomUUID(),
      tuteeName: moduleTitle,
      feedback,
      status: 'waiting',
      error: '',
      sent: false,
    });
    await db.feedbackDrafts.delete(keyOfFeedback(place));
  });
}

type InVersion = Pick<Place, 'account' | 'versionId'>;

export function readCommentDraft({ account, versionId }: InVersion, db = store): Promise<CommentDraft | undefined> {
  return db.commentDrafts.get([account, versionId]);
}

export async function writeCommentDraft(place: InVersion, draft: CommentDraft, db = store): Promise<void> {
  await db.commentDrafts.put({ ...place, ...draft });
}

/** Puts a comment in the outbox and removes its draft. */
export async function submitComment({ account, versionId }: InVersion, target: string, comment: SendComment, db = store): Promise<void> {
  await db.transaction('rw', db.commentDrafts, db.outbox, async () => {
    await db.outbox.add({
      account,
      versionId,
      kind: 'comment',
      mutationId: crypto.randomUUID(),
      tuteeName: target,
      comment,
      status: 'waiting',
      error: '',
      sent: false,
    });
    await db.commentDrafts.delete([account, versionId]);
  });
}

/** Puts marks in the outbox, all or none. A newer mark replaces an older one the server can't have yet. */
export async function submitMarks(
  place: Pick<Place, 'account' | 'versionId'>,
  marks: ({ name: string } & Marked)[],
  db = store,
): Promise<void> {
  await db.transaction('rw', db.outbox, async () => {
    const keys = new Set(marks.map(keyOfMark));
    const old = (await db.outbox.where('account').equals(place.account).toArray()).filter(
      (e) => e.versionId === place.versionId && keys.has(entryKey(e)) && !(e.status === 'waiting' && e.sent),
    );
    await db.outbox.bulkDelete(old.map((e) => e.seq));
    await db.outbox.bulkAdd(
      marks.map(({ name, ...marked }) => ({
        ...place,
        ...marked,
        mutationId: crypto.randomUUID(),
        tuteeName: name,
        status: 'waiting' as const,
        error: '',
        sent: false,
      })),
    );
  });
}
