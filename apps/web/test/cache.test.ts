import 'fake-indexeddb/auto';
import type { Bootstrap, ReportForm } from '@tpr/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ApiError } from '../src/api';
import { keepOnly, load, membersPath, preparePeople, prepareSession, recall, remember, sessionPath, tuteesPath, updateSavedForm, withoutHealthNote, type Answer, type CacheKey } from '../src/cache';
import { formPath, Store, type ReportEntry } from '../src/store';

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
  modulesDue: [],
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
  } as ReportEntry;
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
  await db.outbox.add({ ...place, versionId: 2 } as ReportEntry);
  await keepOnly(ME, [1], db);
  expect((await db.cache.toArray()).map((row) => row.data)).toEqual([1]);
  expect(await db.outbox.count()).toBe(1);
});

const person = (id: string) => ({ id, firstName: 'Sample', lastName: 'Tutee', grade: 5, hasPhoto: false });
const page = (id: string) => ({
  ...person(id), age: 10, birthDate: '2016-01-02', healthNote: 'Made-up note.', assignmentsAllowed: true, attendance: null, subjects: [],
});
const member = { id: 'm', name: 'Sample Tutor', email: ME, division: null, staffKind: null, joined: true };
const ERDA = { views: [{ tutorView: false, isStaff: true }, { tutorView: true, isStaff: false }], seesMembers: true };
const TUTOR = { views: [{ tutorView: false, isStaff: false }], seesMembers: false };
const go = (who = ERDA) => preparePeople(place, who, new AbortController().signal, db);

/** Staff see tutees a, b and c, and teach only a. */
function people(staff = ['a', 'b', 'c'], status = 200) {
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (address: string) => {
    asked.push(address.replace('/api', ''));
    if (status !== 200) return new Response('{"error":"Not found."}', { status });
    const url = new URL(address, 'http://x');
    if (url.pathname.endsWith('/members')) {
      return Response.json({ requests: [{ id: 'r', name: 'x', email: 'x', askedRole: 'tutor' }], members: [member] });
    }
    const id = /tutees\/(.+)$/.exec(url.pathname)?.[1];
    if (id) return Response.json(page(id));
    const ids = url.searchParams.has('view') ? ['a'] : staff;
    return Response.json({ session: 7, tutees: ids.map((i) => ({ ...person(i), subjects: ['math'] })) });
  });
  return asked;
}

it('saves the people someone can see, apart for each view, without health notes on staff copies', async () => {
  people();
  await go();
  expect(await paths()).toEqual(
    [membersPath(1), tuteesPath(1, false), tuteesPath(1, true), tuteesPath(1, true, 'a'), ...['a', 'b', 'c'].map((id) => tuteesPath(1, false, id))].sort(),
  );
  const saved = async (path: string) => (await recall({ ...place, path }, any, db)) as Record<string, unknown>;
  expect((await saved(tuteesPath(1, false, 'a'))).healthNote).toMatch(/^There is one\./);
  expect(await saved(tuteesPath(1, false, 'a'))).not.toHaveProperty('birthDate');
  expect((await saved(tuteesPath(1, true, 'a'))).healthNote).toBe('Made-up note.');
  expect(await saved(membersPath(1))).toEqual({ requests: [], members: [member] });
  expect(withoutHealthNote({ ...page('a'), healthNote: null }).healthNote).toBeNull();
});

it('skips pages it saved lately, and drops tutees who are gone', async () => {
  people();
  await go();
  const asked = people(['a', 'b', 'd']);
  await go();
  expect(asked).toEqual([membersPath(1), tuteesPath(1, false), tuteesPath(1, false, 'd'), tuteesPath(1, true)]);
  expect(await paths()).not.toContain(tuteesPath(1, false, 'c'));
  expect(await paths()).toContain(tuteesPath(1, true, 'a'));
});

it('keeps the copies without internet, and drops them when access ends', async () => {
  people();
  await go();
  const before = await paths();
  noInternet();
  await go();
  expect(await paths()).toEqual(before);
  people([], 403);
  await go(TUTOR);
  expect(await paths()).toEqual([tuteesPath(1, true), tuteesPath(1, true, 'a')].sort());
});

it('can keep less than it shows', async () => {
  answer(200, { n: 1, secret: 2 });
  await load(key, any, false, (a) => shown.push(a), db, () => ({ n: 1 }));
  expect(shown).toEqual([{ data: { n: 1, secret: 2 }, saved: false }]);
  expect(await recall(key, any, db)).toEqual({ n: 1 });
});
