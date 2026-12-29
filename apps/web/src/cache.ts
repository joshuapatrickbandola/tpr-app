import { bootstrapSchema, memberListSchema, reportStatus, tuteeListSchema, tuteeProfileSchema, type Board, type Bootstrap, type MemberList, type MyModules, type ReportForm, type SessionTimes, type TuteeProfile } from '@tpr/shared';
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
  /** What of the answer may stay on this device. */
  keep: (data: T) => T = (data) => data,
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
    await remember(key, keep(data), db);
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

/** Staff who also tutor get different tutees in each view, so each view has its own copy. */
export function tuteesPath(versionId: number, tutorView: boolean, tuteeId = ''): string {
  return `/v/${versionId}/tutees${tuteeId && `/${tuteeId}`}${tutorView ? '?view=tutor' : ''}`;
}

export function membersPath(versionId: number): string {
  return `/v/${versionId}/members`;
}

/** Staff can open every tutee, so their phones only keep that there is a health note, not what it says. */
export function withoutHealthNote({ birthDate: _birthDate, ...profile }: TuteeProfile): TuteeProfile {
  return { ...profile, healthNote: profile.healthNote && 'There is one. Connect to the internet to read it.' };
}

/** Requests to join need internet to answer. */
export function onlyMembers({ members }: MemberList): MemberList {
  return { requests: [], members };
}

const FRESH = 12 * 60 * 60 * 1000;

/**
 * Saves the people this person can see, so they open with no internet. Pages saved in the last 12 hours are skipped.
 * Contact details, parents and addresses are never saved.
 */
export async function preparePeople(
  place: { account: string; versionId: number },
  /** `views` are the tutee lists they have, by whether it is their tutor view. */
  who: { views: { tutorView: boolean; isStaff: boolean }[]; seesMembers: boolean },
  signal: AbortSignal,
  db = store,
): Promise<void> {
  const { account, versionId } = place;
  const isRefused = (error: unknown) => error instanceof ApiError && error.status !== undefined && error.status < 500;
  const drop = (test: (path: string) => boolean) =>
    quietly(db.cache.filter((row) => row.account === account && row.versionId === versionId && test(row.path)).delete());

  if (who.seesMembers) {
    const path = membersPath(versionId);
    await get(path, memberListSchema).then((list) => remember({ ...place, path }, onlyMembers(list), db), () => undefined);
  } else {
    await drop((path) => path === membersPath(versionId)); // they were ERDA before
  }

  for (const { tutorView, isStaff } of who.views) {
    if (signal.aborted) return;
    const listPath = tuteesPath(versionId, tutorView);
    let ids: string[] = [];
    try {
      const list = await get(listPath, tuteeListSchema, tutorView);
      await remember({ ...place, path: listPath }, list, db);
      ids = list.tutees.map((t) => t.id);
    } catch (error) {
      if (!isRefused(error)) return; // no internet, so the copies stay
      await drop((path) => path === listPath);
    }
    const pages = ids.map((id) => tuteesPath(versionId, tutorView, id));
    // Tutees given to someone else, or who left
    await drop((path) => path.startsWith(`/v/${versionId}/tutees/`) && path.endsWith('?view=tutor') === tutorView && !pages.includes(path));
    for (const path of pages) {
      if (signal.aborted) return;
      const row = await db.cache.get(keyOf({ ...place, path })).catch(() => undefined);
      if (row && row.savedAt > Date.now() - FRESH) continue;
      try {
        const profile = await get(path, tuteeProfileSchema, tutorView);
        await remember({ ...place, path }, isStaff ? withoutHealthNote(profile) : profile, db);
      } catch (error) {
        if (!isRefused(error)) return; // the next opening tries again
      }
    }
  }
}

export function timesOf(session: { heldOn: string; dueAt: string; extendedUntil: string }): SessionTimes {
  return { heldOn: session.heldOn, dueAt: new Date(session.dueAt), extendedUntil: new Date(session.extendedUntil) };
}
