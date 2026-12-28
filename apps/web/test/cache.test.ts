import 'fake-indexeddb/auto';
import type { Bootstrap, ReportForm } from '@tpr/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ApiError } from '../src/api';
import { keepOnly, load, prepareSession, recall, remember, sessionPath, updateSavedForm, type Answer, type CacheKey } from '../src/cache';
import { formPath, Store, type OutboxEntry } from '../src/store';

const ME = 'sample.tutor@student.ateneo.edu';
const place = { account: ME, versionId: 1 };
const key: CacheKey = { ...place, path: '/v/1/thing' };
const any = z.unknown();

let name = 0;
let db: Store;
let shown: Answer<unknown>[];
const answer = (status: number, body: unknown = {}) => vi.stubGlobal('fetch', async () => new Response(JSON.stringify(body), { status }));
const noInternet = () => vi.stubGlobal('fetch', async () => Promise.reject(new TypeError('Failed to fetch')));
const run = () => load(key, any, false, (a) => shown.push(a), db);

beforeEach(() => {
  db = new Store(`cache-${name++}`);
  shown = [];
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  db.close();
});

it('shows the saved copy when the server is unreachable or broken', async () => {
  answer(200, { n: 1 });
  await run();
  noInternet();
  await run();
  answer(500);
  await run();
  expect(shown).toEqual([{ data: { n: 1 }, saved: false }, { data: { n: 1 }, saved: true }, { data: { n: 1 }, saved: true }]);
});

it('shows an error when there is no copy, or only a very old one', async () => {
  noInternet();
  await run();
  await db.cache.put({ ...key, data: 1, savedAt: Date.now() - 31 * 86_400_000 });
  await run();
  expect(shown).toEqual([{ error: expect.any(ApiError) }, { error: expect.any(ApiError) }]);
});

it('deletes the copy when access is refused', async () => {
  await remember(key, 1, db);
  answer(404, { error: 'Not found.' });
  await run();
  expect(shown).toEqual([{ error: expect.objectContaining({ status: 404 }) }]);
  expect(await recall(key, any, db)).toBeUndefined();
});

it('shows the copy on a slow connection, then the new answer', async () => {
  await remember(key, 'old', db);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  let reply: (res: Response) => void = () => undefined;
  vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => (reply = resolve)));
  const loading = run();
  await vi.advanceTimersByTimeAsync(3000);
  vi.useRealTimers();
  await vi.waitFor(() => expect(shown).toEqual([{ data: 'old', saved: true }]));
  reply(new Response('"new"'));
  await loading;
  expect(shown.at(-1)).toEqual({ data: 'new', saved: false });
});

const list = (tutees: string[]): Bootstrap => ({
  sessions: [{ id: 7, number: 7, heldOn: '2027-01-16', dueAt: '2027-01-16T15:59:59.999Z', extendedUntil: '2027-01-18T15:59:59.999Z' }],
  sessionId: 7,
  reports: tutees.map((tuteeId) => ({ tuteeId, firstName: 'Sample', lastName: 'Tutee', subject: 'math', group: 1, tier: 'basic', status: 'due' })),
  moduleReportsDue: 0,
});
const paths = async () => (await db.cache.toArray()).map((row) => row.path).sort();
const form = (tuteeId: string) => formPath({ versionId: 1, sessionId: 7, tuteeId, subject: 'math' });

it('saves every form in a session, and drops the ones for tutees given to someone else', async () => {
  await remember({ ...place, path: sessionPath(1) }, list(['a', 'b']), db);
  await prepareSession(place, list(['a', 'b']), async (path) => path, db);
  expect(await paths()).toEqual([sessionPath(1), sessionPath(1, 7), form('a'), form('b')].sort());
  await prepareSession(place, list(['b']), async (path) => path, db);
  expect(await paths()).toEqual([sessionPath(1), sessionPath(1, 7), form('b')].sort());
  // Both addresses of the list are up to date.
  for (const path of [sessionPath(1), sessionPath(1, 7)]) expect(await recall({ ...place, path }, any, db)).toEqual(list(['b']));
});

it('puts a saved report into its saved form', async () => {
  const entry = {
    ...place, sessionId: 7, tuteeId: 'a', subject: 'math',
    report: { id: 'r', sessionId: 7, tuteeId: 'a', subject: 'math', notes: 'Sample.', submittedAt: '2027-01-17T02:00:00.000Z', baseVersion: 0 },
  } as OutboxEntry;
  await updateSavedForm(entry, 1, db); // nothing saved yet, so nothing happens
  expect(await paths()).toEqual([]);
  await remember({ ...place, path: form('a') }, { session: list([]).sessions[0], report: null }, db);
  await updateSavedForm(entry, 1, db);
  const saved = (await recall({ ...place, path: form('a') }, any, db)) as ReportForm;
  expect(saved.report).toMatchObject({ id: 'r', version: 1, status: 'extended', notes: 'Sample.' });
  expect(saved.report).not.toHaveProperty('tuteeId');
});

it("deletes copies from other accounts and versions, but never unsent work", async () => {
  await remember(key, 1, db);
  await remember({ ...key, versionId: 2 }, 2, db);
  await remember({ ...key, account: 'sample.other@student.ateneo.edu' }, 3, db);
  await db.outbox.add({ ...place, versionId: 2 } as OutboxEntry);
  await keepOnly(ME, [1], db);
  expect((await db.cache.toArray()).map((row) => row.data)).toEqual([1]);
  expect(await db.outbox.count()).toBe(1);
});
