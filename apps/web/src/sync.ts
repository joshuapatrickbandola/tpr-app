import { SYNC_BATCH, syncResponseSchema, type Presence, type SyncOutcome, type SyncRequest, type SyncResponse } from '@tpr/shared';
import { useSyncExternalStore } from 'react';
import { ApiError, post } from './api';
import { updateSavedBoard, updateSavedForm, updateSavedModules } from './cache';
import { baseOf, entryKey, isComment, isFeedback, isMark, isReport, moveDraft, moveFeedbackDraft, store, type MarkEntry, type OutboxEntry, type Store } from './store';

const WAITS = [5, 15, 60, 300]; // seconds before trying again

export interface SyncState {
  /** The last try didn't get through. */
  stuck: boolean;
  /** Goes up when something is saved or turns out to be old, so lists know to load again. */
  saves: number;
  /** What was saved since the app opened. */
  saved: ReadonlySet<string>;
  /** What each saved change turned its starting version into. */
  versions: ReadonlyMap<string, number>;
  /** Attendance saved since the app opened. */
  marks: ReadonlyMap<string, { status: Presence; version: number }>;
}

const stepKey = (key: string, version: number) => `${key} ${version}`;

/** The version to build on now, if this device's own change was saved after the screen loaded. */
export function newestOwn({ versions }: Pick<SyncState, 'versions'>, key: string, version: number): number {
  let newest = version;
  for (let next = versions.get(stepKey(key, newest)); next !== undefined; next = versions.get(stepKey(key, newest))) newest = next;
  return newest;
}

type Send = (versionId: number, entries: OutboxEntry[]) => Promise<SyncResponse>;

const sendToServer: Send = (versionId, entries) => {
  const body: SyncRequest = {
    account: entries[0]!.account,
    sentAt: new Date().toISOString(),
    entries: entries.map((e) =>
      isComment(e)
        ? { mutationId: e.mutationId, kind: e.kind, comment: e.comment }
        : isFeedback(e)
        ? { mutationId: e.mutationId, kind: e.kind, feedback: e.feedback }
        : isMark(e)
        ? e.kind === 'attendance'
          ? { mutationId: e.mutationId, kind: e.kind, mark: e.mark }
          : { mutationId: e.mutationId, kind: e.kind, mark: e.mark }
        : { mutationId: e.mutationId, kind: 'report', report: e.report },
    ),
  };
  return post(`/v/${versionId}/sync`, body, syncResponseSchema);
};

/** Sends one account's waiting work. Only a real request decides if there is internet. */
export function createSync(db: Store, send: Send) {
  let state: SyncState = { stuck: false, saves: 0, saved: new Set(), versions: new Map(), marks: new Map() };
  let running: Promise<void> | null = null;
  let next: string | null = null; // the account to sync after this run
  let stopped = false;
  let tries = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();

  function update(changes: Partial<SyncState>) {
    state = { ...state, ...changes };
    listeners.forEach((listener) => listener());
  }

  /** Takes the oldest waiting work in one version, one change per thing, and marks it as sent. */
  function takeBatch(account: string, skip: Set<string>): Promise<OutboxEntry[]> {
    return db.transaction('rw', db.outbox, async () => {
      const waiting = (await db.outbox.where('account').equals(account).sortBy('seq')).filter((e) => e.status === 'waiting');
      const batch = new Map<string, OutboxEntry>();
      const blocked = new Set<string>();
      let versionId: number | undefined;
      for (const entry of waiting) {
        const key = `${entry.versionId} ${entryKey(entry)}`;
        // A later change must wait for the earlier one, or it would arrive as a conflict.
        if (skip.has(entry.mutationId)) blocked.add(key);
        if (blocked.has(key) || batch.has(key) || batch.size === SYNC_BATCH) continue;
        versionId ??= entry.versionId;
        if (entry.versionId === versionId) batch.set(key, entry);
      }
      const entries = [...batch.values()];
      for (const { seq } of entries) await db.outbox.update(seq, { sent: true });
      return entries;
    });
  }

  function finish(entry: OutboxEntry, outcome: SyncOutcome): Promise<void> {
    return db.transaction('rw', db.outbox, db.cache, db.drafts, db.feedbackDrafts, async () => {
      if (outcome.status === 'failed' || !(await db.outbox.get(entry.seq))) return;
      const later = (await db.outbox.where('account').equals(entry.account).toArray()).find(
        (e) => e.seq > entry.seq && e.versionId === entry.versionId && entryKey(e) === entryKey(entry),
      );
      if (outcome.status === 'saved') {
        if (isMark(entry)) await updateSavedBoard(entry, outcome.version, db);
        else if (isFeedback(entry)) {
          await updateSavedModules(entry, outcome.version, db);
          await moveFeedbackDraft(entry, outcome.version, db);
        }
        else if (isReport(entry)) {
          await updateSavedForm(entry, outcome.version, db);
          await moveDraft(entry, outcome.version, db);
        }
      }
      if (outcome.status === 'saved' || later) await db.outbox.delete(entry.seq);
      else await db.outbox.update(entry.seq, { status: outcome.status, error: 'error' in outcome ? outcome.error : '' });
      if (!later) return;
      // The change behind it now starts from what was saved, or takes its place if nothing was.
      if (isFeedback(later)) {
        if (outcome.status === 'saved') await db.outbox.put({ ...later, feedback: { ...later.feedback, baseVersion: outcome.version } });
        return;
      }
      if (!isReport(later) || !isReport(entry)) {
        if (isMark(later) && outcome.status === 'saved') await db.outbox.put({ ...later, mark: { ...later.mark, baseVersion: outcome.version } } as MarkEntry);
        return;
      }
      const report =
        outcome.status === 'saved'
          ? { ...later.report, baseVersion: outcome.version }
          : entry.report.baseVersion === 0 && later.report.baseVersion === 0
            ? { ...later.report, submittedAt: entry.report.submittedAt }
            : later.report;
      await db.outbox.put({ ...later, report });
    });
  }

  async function run(account: string): Promise<void> {
    const skip = new Set<string>(); // failed on the server this time
    for (;;) {
      const batch = await takeBatch(account, skip);
      if (batch.length === 0) break;
      let outcomes: Map<string, SyncOutcome>;
      try {
        const { results } = await send(batch[0]!.versionId, batch);
        outcomes = new Map(results.map((r) => [r.mutationId, r.outcome]));
      } catch (problem) {
        // 404 means this account was never in that version, so trying again won't help.
        if (!(problem instanceof ApiError && problem.status === 404)) throw problem;
        outcomes = new Map(batch.map((e) => [e.mutationId, { status: 'refused', error: "You don't have access to this version." }]));
      }
      const saved = new Set(state.saved);
      const versions = new Map(state.versions);
      const marks = new Map(state.marks);
      for (const entry of batch) {
        const outcome = outcomes.get(entry.mutationId) ?? { status: 'failed', error: '' };
        if (outcome.status === 'saved') {
          const key = entryKey(entry);
          saved.add(key);
          // A mark that went beside someone else's answer keeps its starting version, so nobody settles it unseen.
          if (outcome.version > baseOf(entry)) {
            versions.set(stepKey(key, baseOf(entry)), outcome.version);
            if (isMark(entry)) marks.set(key, { status: entry.mark.status, version: outcome.version });
          }
        }
        if (outcome.status === 'failed') skip.add(entry.mutationId);
      }
      const didSave = batch.some((e) => outcomes.get(e.mutationId)?.status === 'saved');
      // Before the entries go, so a list never shows a saved report as due.
      if (didSave) update({ saved, versions, marks });
      for (const entry of batch) await finish(entry, outcomes.get(entry.mutationId) ?? { status: 'failed', error: '' });
      // An attendance mark that wasn't saved means the list on screen is old.
      const isOld = batch.some((e) => isMark(e) && outcomes.get(e.mutationId)?.status === 'conflict');
      if (didSave || isOld) update({ saves: state.saves + 1 });
    }
    if (skip.size > 0) throw new Error('Some work was not accepted yet.');
  }

  /** Runs one at a time. A call during a run starts another right after it. */
  function syncNow(account: string): Promise<void> {
    next = account;
    running ??= (async () => {
      clearTimeout(timer);
      try {
        while (next !== null) {
          const current = next;
          next = null;
          await run(current);
        }
        tries = 0;
        update({ stuck: false });
      } catch {
        const wait = WAITS[Math.min(tries, WAITS.length - 1)]!;
        tries += 1;
        update({ stuck: true });
        if (!stopped) timer = setTimeout(() => void syncNow(next ?? account), wait * 1000);
      } finally {
        running = null;
      }
    })();
    return running;
  }

  /** Syncs now, when the internet returns, and when the person comes back to the app. */
  function start(account: string): () => void {
    stopped = false;
    const go = () => void syncNow(account);
    const onVisible = () => document.visibilityState === 'visible' && go();
    window.addEventListener('online', go);
    document.addEventListener('visibilitychange', onVisible);
    go();
    return () => {
      stopped = true;
      window.removeEventListener('online', go);
      document.removeEventListener('visibilitychange', onVisible);
      clearTimeout(timer);
    };
  }

  return {
    syncNow,
    start,
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export const sync = createSync(store, sendToServer);

export function useSync(): SyncState {
  return useSyncExternalStore(sync.subscribe, sync.getState);
}
