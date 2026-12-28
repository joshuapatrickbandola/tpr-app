import { bootstrapSchema, reportStatus, type Board, type Bootstrap, type MyModules, type ReportForm, type SessionTimes } from '@tpr/shared';
import type { ZodType } from 'zod';
import { ApiError, get } from './api';
import { formPath, store, type CachedAnswer, type FeedbackEntry, type MarkEntry, type ReportEntry, type Store } from './store';

const KEEP = 30 * 24 * 60 * 60 * 1000; // as long as a sign-in lasts
const PATIENCE = 3000; // on a weak signal, show the saved copy after this

/** Where a server answer is kept. The account and version keep people and terms apart. */
export type CacheKey = Pick<CachedAnswer, 'account' | 'versionId' | 'path'>;

/** Who is signed in. The app needs it before it knows the account. */
export const ME: CacheKey = { account: '', versionId: 0, path: '/me' };

const keyOf = (k: CacheKey): [string, number, string] => [k.account, k.versionId, k.path];

// Storage can be blocked or full. The app still works online then, so these never throw.
const quietly = (work: Promise<unknown>): Promise<void> => work.then(() => undefined, () => undefined);

export function remember(key: CacheKey, data: unknown, db = store): Promise<void> {
  return quietly(db.cache.put({ ...key, data, savedAt: Date.now() }));
}

export async function recall<T>(key: CacheKey, schema: ZodType<T>, db = store): Promise<T | undefined> {
  const row = await db.cache.get(keyOf(key)).catch(() => undefined);
  if (!row || row.savedAt < Date.now() - KEEP) return undefined;
  const parsed = schema.safeParse(row.data); // an update may have changed what the app expects
  return parsed.success ? parsed.data : undefined;
}

export type Answer<T> = { data: T; saved: boolean } | { error: unknown };

/**
 * Asks the server, and falls back to the saved copy when it can't be reached or takes too long.
 * After a slow start, `show` can be called twice: with the saved copy, then the new one.
 */
export async function load<T>(
  key: CacheKey,
  schema: ZodType<T>,
  tutorView: boolean,
  show: (answer: Answer<T>) => void,
  db = store,
): Promise<void> {
  let finished = false;
  let shown = false;
  const showSaved = async () => {
    const data = await recall(key, schema, db);
    if (data === undefined || finished) return;
    shown = true;
    show({ data, saved: true });
  };
  const timer = setTimeout(() => void showSaved(), PATIENCE);
  try {
    const data = await get(key.path, schema, tutorView);
    finished = true;
    await remember(key, data, db);
    show({ data, saved: false });
  } catch (error) {
    const status = error instanceof ApiError ? error.status : undefined;
    const refused = status !== undefined && status < 500;
    if (!refused && !shown) await showSaved();
    finished = true;
    // They may have lost access, so the copy has to go too.
    if (refused) await quietly(db.cache.delete(keyOf(key)));
    if (refused || !shown) show({ error });
  } finally {
    clearTimeout(timer);
  }
}

/** Deletes copies this person shouldn't have any more. Unsent reports and drafts stay. */
export function keepOnly(account: string, versionIds: number[], db = store): Promise<void> {
  const isOld = (row: { account: string; versionId: number; savedAt: number }) =>
    row.account !== account || !versionIds.includes(row.versionId) || row.savedAt < Date.now() - KEEP;
  return quietly(Promise.all([db.cache.filter((row) => row.path !== ME.path && isOld(row)).delete(), db.pdfs.filter(isOld).delete()]));
}

/** For signing out. Unsent reports and drafts stay for that account. */
export function clearCopies(db = store): Promise<void> {
  return quietly(Promise.all([db.cache.clear(), db.pdfs.clear()]));
}

export function sessionPath(versionId: number, sessionId?: string | number): string {
  return `/v/${versionId}/bootstrap${sessionId === undefined ? '' : `?session=${encodeURIComponent(sessionId)}`}`;
}

/** After a session's list loads: saves the list and every form in it, so the tutor can file with no internet. */
export async function prepareSession(
  place: { account: string; versionId: number },
  list: Bootstrap,
  fetchForm: (path: string) => Promise<unknown>,
  db = store,
): Promise<void> {
  const { sessionId } = list;
  if (sessionId === null) return;
  const { account, versionId } = place;
  // The same list has two addresses when it is the current session.
  await remember({ ...place, path: sessionPath(versionId, sessionId) }, list, db);
  const current = await recall({ ...place, path: sessionPath(versionId) }, bootstrapSchema, db);
  if (current?.sessionId === sessionId) await remember({ ...place, path: sessionPath(versionId) }, list, db);

  const paths = list.reports.map((r) => formPath({ ...r, versionId, sessionId }));
  await quietly(
    db.cache
      .where('[account+versionId+path]')
      .between([account, versionId, `/v/${versionId}/reports/${sessionId}/`], [account, versionId, `/v/${versionId}/reports/${sessionId}/\uffff`])
      .filter((row) => !paths.includes(row.path)) // tutees given to someone else
      .delete(),
  );
  for (const path of paths) {
    try {
      await remember({ ...place, path }, await fetchForm(path), db);
    } catch {
      return; // the next load tries again
    }
  }
}

/** Puts a report that was just saved into its saved form, so opening it offline shows the right answers. */
export async function updateSavedForm(entry: ReportEntry, version: number, db: Store): Promise<void> {
  const key: CacheKey = { account: entry.account, versionId: entry.versionId, path: formPath(entry) };
  const row = await db.cache.get(keyOf(key));
  if (!row) return;
  const form = row.data as ReportForm;
  const { id, finished, worksheet, understanding, participation, lastPlanHelped, ready, notes, optionIds } = entry.report;
  const submittedAt = form.report?.submittedAt ?? entry.report.submittedAt;
  const status = reportStatus(timesOf(form.session), { isDue: true, submittedAt: new Date(submittedAt) }, new Date());
  const answers = { finished, worksheet, understanding, participation, lastPlanHelped, ready, notes, optionIds };
  await db.cache.put({ ...row, data: { ...form, report: { ...answers, id, version, submittedAt, status } } });
}

export function boardPath(versionId: number): string {
  return `/v/${versionId}/board`;
}

/** Puts a mark that was just saved into the saved attendance list. */
export async function updateSavedBoard(entry: MarkEntry, version: number, db: Store): Promise<void> {
  const { account, versionId } = entry;
  const row = await db.cache.get(keyOf({ account, versionId, path: boardPath(versionId) }));
  const board = row?.data as Board | undefined;
  if (!row || board?.session?.id !== entry.mark.sessionId) return;
  if (entry.kind === 'tutorAttendance') {
    const { tutorId, grade, status } = entry.mark;
    const tutors = (board.tutors ?? []).map((t) => {
      const isNewer = t.id === tutorId && version > (t.marks.find((m) => m.grade === grade)?.version ?? 0);
      return isNewer ? { ...t, marks: [...t.marks.filter((m) => m.grade !== grade), { grade, status, version }] } : t;
    });
    return void (await db.cache.put({ ...row, data: { ...board, tutors } }));
  }
  const { mark } = entry;
  const tutees = board.tutees.map((t) =>
    t.id === mark.tuteeId && version > t.version ? { ...t, status: mark.status, version, conflict: null } : t,
  );
  await db.cache.put({ ...row, data: { ...board, tutees } });
}

export function modulesPath(versionId: number): string {
  return `/v/${versionId}/my-modules`;
}

export function commentsPath(versionId: number): string {
  return `/v/${versionId}/my-comments`;
}

/** Puts feedback that was just saved into the saved module list. */
export async function updateSavedModules({ account, versionId, feedback }: FeedbackEntry, version: number, db: Store): Promise<void> {
  const row = await db.cache.get(keyOf({ account, versionId, path: modulesPath(versionId) }));
  const list = row?.data as MyModules | undefined;
  if (!row || list?.roundId !== feedback.roundId) return;
  const { unclear, improve, worked } = feedback;
  const modules = list.modules.map((m) => (m.id === feedback.moduleId ? { ...m, feedback: { unclear, improve, worked, version } } : m));
  await db.cache.put({ ...row, data: { ...list, modules } });
}

export function timesOf(session: { heldOn: string; dueAt: string; extendedUntil: string }): SessionTimes {
  return { heldOn: session.heldOn, dueAt: new Date(session.dueAt), extendedUntil: new Date(session.extendedUntil) };
}
