import 'fake-indexeddb/auto';
import type { SaveReport, SyncOutcome, SyncResponse } from '@tpr/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '../src/api';
import { entryKey, isComment, isFeedback, isMark, newDraft, readFeedback, readLocal, Store, submitComment, submitFeedback, submitMarks, readCommentDraft, writeCommentDraft, writeFeedbackDraft, submitReport, writeDraft, type OutboxEntry, type Place, type ReportEntry } from '../src/store';
import { createSync, newestOwn } from '../src/sync';

const ME = 'sample.tutor@student.ateneo.edu';
const place = (n: number, changes: Partial<Place> = {}): Place => ({
  account: ME, versionId: 1, sessionId: 7, tuteeId: `tutee-${n}`, subject: 'math', ...changes,
});
const report = (n: number, changes: Partial<SaveReport> = {}): SaveReport => ({
  id: `report-${n}`, sessionId: 7, tuteeId: `tutee-${n}`, subject: 'math', baseVersion: 0, finished: 0, worksheet: null,
  understanding: 0, participation: 0, lastPlanHelped: null, ready: 'yes', notes: '', optionIds: [1],
  openedAt: null, submittedAt: '2027-01-16T10:00:00.000Z', ...changes,
});

/** Behaves like the real one: retries get the first answer, and an old version is a conflict. */
class Server {
  online = true;
  loseReply = false;
  batches: OutboxEntry[][] = [];
  versions = new Map<string, number>();
  done = new Map<string, SyncOutcome>();
  answer: (entry: ReportEntry) => SyncOutcome | undefined = () => undefined;

  send = async (_versionId: number, entries: OutboxEntry[]): Promise<SyncResponse> => {
    if (!this.online) throw new ApiError('offline');
    this.batches.push(entries);
    const results = entries.map((entry) => {
      const outcome = (isMark(entry) || isFeedback(entry) || isComment(entry) ? undefined : this.answer(entry)) ?? this.done.get(entry.mutationId) ?? this.save(entry);
      if (outcome.status === 'saved') this.done.set(entry.mutationId, outcome);
      return { mutationId: entry.mutationId, outcome };
    });
    if (this.loseReply) throw new ApiError('connection lost');
    return { results };
  };
  private save(entry: OutboxEntry): SyncOutcome {
    if (isMark(entry)) return { status: 'saved', version: entry.mark.baseVersion + 1 };
    if (isComment(entry)) return { status: 'saved', version: 1 };
    if (isFeedback(entry)) {
      const saved = this.versions.get('feedback') ?? 0;
      if (saved !== entry.feedback.baseVersion) return { status: 'conflict', error: 'changed' };
      this.versions.set('feedback', saved + 1);
      return { status: 'saved', version: saved + 1 };
    }
    const r = entry.report;
    const version = this.versions.get(r.tuteeId) ?? 0;
    if (version !== r.baseVersion) return { status: 'conflict', error: 'changed' };
    this.versions.set(r.tuteeId, version + 1);
    return { status: 'saved', version: version + 1 };
  }
}

let name = 0;
let db: Store;
let server: Server;
let sync: ReturnType<typeof createSync>;
const submit = (n: number, changes: Partial<SaveReport> = {}, at: Partial<Place> = {}) =>
  submitReport(place(n, at), `Tutee ${n}`, report(n, changes), db);
const waiting = () => db.outbox.orderBy('seq').toArray() as unknown as Promise<ReportEntry[]>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  db = new Store(`test-${name++}`);
  server = new Server();
  sync = createSync(db, server.send);
});
afterEach(() => {
  vi.useRealTimers();
  db.close();
});

it('keeps a report submitted offline after the app closes, then saves it once', async () => {
  server.online = false;
  await writeDraft(place(1), newDraft(), db);
  await submit(1);
  await sync.syncNow(ME);
  expect(sync.getState().stuck).toBe(true);
  expect(await readLocal(place(1), db)).toMatchObject({ entry: { status: 'waiting' } });
  expect((await readLocal(place(1), db)).draft).toBeUndefined();

  const { name: file } = db;
  db.close();
  db = new Store(file);
  server.online = true;
  sync = createSync(db, server.send);
  await sync.syncNow(ME);
  expect(await waiting()).toEqual([]);
  expect(server.versions).toEqual(new Map([['tutee-1', 1]]));
  expect(sync.getState()).toMatchObject({ stuck: false, saves: 1 });
});

it('sends the same mutation again when the reply is lost', async () => {
  server.loseReply = true;
  await submit(1);
  await sync.syncNow(ME);
  expect(await waiting()).toHaveLength(1);
  server.loseReply = false;
  await sync.syncNow(ME);
  expect(await waiting()).toEqual([]);
  expect(server.batches[1]![0]!.mutationId).toBe(server.batches[0]![0]!.mutationId);
  expect(server.versions.get('tutee-1')).toBe(1);
});

it('tries again by itself after a failure', async () => {
  server.online = false;
  await submit(1);
  await sync.syncNow(ME);
  server.online = true;
  await vi.advanceTimersByTimeAsync(5000);
  vi.useRealTimers();
  await vi.waitFor(async () => expect(await waiting()).toEqual([]));
});

it('replaces a waiting report that was never sent, and keeps its first submit time', async () => {
  await submit(1);
  const [first] = await waiting();
  await submit(1, { ready: 'no', submittedAt: '2027-01-17T10:00:00.000Z' });
  const entries = await waiting();
  expect(entries).toHaveLength(1);
  expect(entries[0]!.mutationId).not.toBe(first!.mutationId);
  expect(entries[0]!.report).toMatchObject({ ready: 'no', submittedAt: '2027-01-16T10:00:00.000Z' });
});

it('saves a change made after a lost reply without a conflict', async () => {
  server.loseReply = true;
  await submit(1);
  await sync.syncNow(ME);
  await submit(1, { ready: 'no' });
  await submit(1, { ready: 'review' }); // replaces the change before it, not the sent one
  expect(await waiting()).toHaveLength(2);
  server.loseReply = false;
  await sync.syncNow(ME);
  expect(await waiting()).toEqual([]);
  expect(server.versions.get('tutee-1')).toBe(2);
  expect((server.batches.at(-1)![0] as ReportEntry).report).toMatchObject({ ready: 'review', baseVersion: 1 });
});

it('lets a tutor keep editing while the report before it sends', async () => {
  await submit(1);
  const draft = { ...newDraft(), baseVersion: 0 };
  await writeDraft(place(1), draft, db);
  await sync.syncNow(ME);
  expect((await readLocal(place(1), db)).draft?.baseVersion).toBe(1); // for a form opened later
  const baseVersion = newestOwn(sync.getState(), '7 tutee-1 math', 0); // for the one still open
  await submit(1, { baseVersion, ready: 'no' });
  await sync.syncNow(ME);
  expect(await waiting()).toEqual([]);
  expect(newestOwn(sync.getState(), '7 tutee-1 math', 0)).toBe(2);
});

it("doesn't let one failing report hold up the others", async () => {
  server.answer = (e) => (e.tuteeId === 'tutee-1' ? { status: 'failed', error: '' } : undefined);
  for (const n of [1, 2, 3]) await submit(n);
  await sync.syncNow(ME);
  expect((await waiting()).map((e) => e.tuteeId)).toEqual(['tutee-1']);
  expect(server.batches).toHaveLength(1);
});

it('keeps reports that were refused, held or in conflict, and stops sending them', async () => {
  const answers: Record<string, SyncOutcome> = {
    'tutee-1': { status: 'refused', error: 'why' },
    'tutee-2': { status: 'held' },
    'tutee-3': { status: 'conflict', error: 'changed' },
  };
  server.answer = (e) => answers[e.tuteeId];
  for (const n of [1, 2, 3]) await submit(n);
  await sync.syncNow(ME);
  await sync.syncNow(ME);
  expect((await waiting()).map((e) => [e.status, e.error])).toEqual([['refused', 'why'], ['held', ''], ['conflict', 'changed']]);
  expect(server.batches).toHaveLength(1);
  server.answer = () => undefined;
  await submit(1, { submittedAt: '2027-01-17T10:00:00.000Z' }); // fixed by the tutor
  await sync.syncNow(ME);
  expect(await waiting()).toHaveLength(2);
  expect((server.batches[1]![0] as ReportEntry).report.submittedAt).toBe('2027-01-16T10:00:00.000Z');
});

it('sends more than one batch, one version at a time, and only for the signed-in account', async () => {
  for (let n = 1; n <= 12; n++) await submit(n);
  await submit(20, {}, { versionId: 2 });
  await submit(30, {}, { account: 'sample.other@student.ateneo.edu' });
  await sync.syncNow(ME);
  expect(server.batches.map((b) => b.length)).toEqual([10, 2, 1]);
  expect((await waiting()).map((e) => e.tuteeId)).toEqual(['tutee-30']);
});

it('picks up a report submitted while another is being sent', async () => {
  await submit(1);
  const run = sync.syncNow(ME);
  await submit(2);
  await Promise.all([run, sync.syncNow(ME)]);
  expect(await waiting()).toEqual([]);
  expect(server.versions.size).toBe(2);
});

it('replaces a waiting mark, and builds a later one on what was saved', async () => {
  const mark = (status: 'present' | 'absent') =>
    submitMarks(
      { account: ME, versionId: 1 },
      [{ name: 'Tutee 1', kind: 'attendance', mark: { sessionId: 7, tuteeId: 'tutee-1', status, baseVersion: 0, markedAt: '2027-01-16T01:00:00.000Z' } }],
      db,
    );
  await mark('present');
  await mark('absent');
  expect(await waiting()).toHaveLength(1);

  server.loseReply = true;
  await sync.syncNow(ME);
  await mark('present'); // the server may have the first one, so this goes behind it
  await submit(1); // the same tutee's report is a separate thing
  expect(await waiting()).toHaveLength(3);
  server.loseReply = false;
  await sync.syncNow(ME);
  expect(await waiting()).toEqual([]);
  const last = server.batches.at(-1)![0]!;
  expect(isMark(last) && last.mark).toMatchObject({ status: 'present', baseVersion: 1 });
  expect(sync.getState().marks.get(entryKey(last))).toEqual({ status: 'present', version: 2 });
});

it("keeps a tutor's two halves apart", async () => {
  const mark = (grade: 5 | 6, status: 'present' | 'absent') =>
    submitMarks(
      { account: ME, versionId: 1 },
      [{ name: 'Tutor 1', kind: 'tutorAttendance', mark: { sessionId: 7, tutorId: 'tutor-1', grade, status, baseVersion: 0, markedAt: '2027-01-16T01:00:00.000Z' } }],
      db,
    );
  await mark(5, 'present');
  await mark(6, 'present');
  await mark(6, 'absent');
  expect(await waiting()).toHaveLength(2);
  await sync.syncNow(ME);
  expect(await waiting()).toEqual([]);
  const { marks } = sync.getState();
  expect(marks.get('7 tutor-1 attendance 5')?.status).toBe('present');
  expect(marks.get('7 tutor-1 attendance 6')?.status).toBe('absent');
});

it('sends module feedback, and an edit made while offline builds on the saved one', async () => {
  const at = { account: ME, versionId: 1, roundId: 2, moduleId: 3 };
  const give = (worked: string, baseVersion = 0) =>
    submitFeedback(at, 'Division', { moduleId: 3, roundId: 2, unclear: '', improve: '', worked, baseVersion, submittedAt: '2027-01-16T10:00:00.000Z' }, db);
  await writeFeedbackDraft(at, { unclear: '', improve: '', worked: 'Draft', baseVersion: 0 }, db);
  server.online = false;
  await give('First');
  expect((await readFeedback(at, db)).draft).toBeUndefined();
  await give('Second'); // the first never left, so it is replaced
  expect(await db.outbox.count()).toBe(1);

  // The server saves it, but the reply is lost. Then they edit it again and start another draft.
  server.online = true;
  server.loseReply = true;
  await sync.syncNow(ME);
  await give('Third');
  await writeFeedbackDraft(at, { unclear: '', improve: '', worked: 'Fourth', baseVersion: 0 }, db);
  expect(await db.outbox.count()).toBe(2);
  server.loseReply = false;
  await sync.syncNow(ME);
  expect(await db.outbox.count()).toBe(0);
  expect(server.versions.get('feedback')).toBe(2);
  expect((await readFeedback(at, db)).draft).toMatchObject({ worked: 'Fourth', baseVersion: 2 });

  await give('Old', 1);
  await sync.syncNow(ME);
  expect((await readFeedback(at, db)).entry).toMatchObject({ status: 'conflict', feedback: { worked: 'Old' } });
});

it('sends each comment once, even when the reply is lost', async () => {
  const at = { account: ME, versionId: 1 };
  const write = (body: string) => submitComment(at, 'This app', { about: 'app', targetId: null, body, submittedAt: '2027-01-16T10:00:00.000Z' }, db);
  await writeCommentDraft(at, { about: 'app', targetId: '', body: 'One' }, db);
  await write('One');
  await write('Two');
  expect(await readCommentDraft(at, db)).toBeUndefined();
  server.loseReply = true;
  await sync.syncNow(ME);
  expect(await db.outbox.count()).toBe(2);
  server.loseReply = false;
  await sync.syncNow(ME);
  expect(await db.outbox.count()).toBe(0);
  expect(server.done.size).toBe(2);
});
