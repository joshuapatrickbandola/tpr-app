import { seed, setDay, STAFF, TUTEES, TUTORS } from '@tpr/db/testing';
import { reportFormSchema, syncResponseSchema } from '@tpr/shared';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createTestApi } from '../test/helpers';
import { addOldTerms, fillOpenTerm } from './history';

const OLD_TERMS = 20;
/** More than twice the slowest screen, so a busy laptop doesn't fail it. Without the main indexes, some screens took 180 to 270. */
const LIMIT_MS = 150;
const RUNS = 5;
const TUTOR = TUTORS[1]!;

let api: Awaited<ReturnType<typeof createTestApi>>;
let open: number;
let session: number;
let tutee: string;
let screens: { name: string; path: string; cookie: string }[];
let tutor: string;

/** Counts trips to the database. Queries sent together are one trip. */
let trips = 0;
let waiting = 0;

const one = async <Row>(sql: string) => (await api.db.query<Row>(sql)).rows[0]!;

beforeAll(async () => {
  api = await createTestApi();
  await seed(api.db);
  open = (await one<{ id: number }>(`SELECT id FROM versions WHERE status = 'open'`)).id;
  await fillOpenTerm(api.db, open);
  await setDay(api.db, 'saturday');
  session = (await one<{ id: number }>(`SELECT s.id FROM sessions s JOIN rounds r ON r.id = s.round_id WHERE r.version_id = ${open} AND s.number = 7`)).id;
  tutee = (await one<{ id: string }>(`SELECT tutee_id AS id FROM assignments WHERE session_id = ${session} AND subject = 'math' AND tutor_id = '${TUTOR.id}'`)).id;
  const erda = await api.signInAs(STAFF[0]!.email);
  const dee = await api.signInAs(STAFF.find((s) => s.division === 'DEE')!.email);
  const dlr = await api.signInAs(STAFF.find((s) => s.division === 'DLR')!.email);
  tutor = await api.signInAs(TUTOR.email);
  const v = `/v/${open}`;
  screens = [
    { name: 'Tutor: opening the app', path: '/me', cookie: tutor },
    { name: 'Tutor: home', path: `${v}/bootstrap`, cookie: tutor },
    { name: 'Tutor: report form', path: `${v}/reports/${session}/${tutee}/math`, cookie: tutor },
    { name: 'Tutor: modules', path: `${v}/my-modules`, cookie: tutor },
    { name: 'Tutor: comments', path: `${v}/my-comments`, cookie: tutor },
    { name: 'DEE: attendance', path: `${v}/board`, cookie: dee },
    { name: 'DLR: modules', path: `${v}/modules`, cookie: dlr },
    { name: 'ERDA: opening the app', path: '/me', cookie: erda },
    { name: 'ERDA: today', path: `${v}/overview`, cookie: erda },
    { name: 'ERDA: assigning', path: `${v}/board`, cookie: erda },
    { name: 'ERDA: tutees', path: `${v}/tutees`, cookie: erda },
    { name: 'ERDA: one tutee', path: `${v}/tutees/${TUTEES[0]!.id}`, cookie: erda },
    { name: 'ERDA: sessions', path: `${v}/sessions`, cookie: erda },
    { name: 'ERDA: assessments', path: `${v}/assessments`, cookie: erda },
    { name: 'ERDA: held reports', path: `${v}/held-reports`, cookie: erda },
    { name: 'ERDA: people', path: `${v}/members`, cookie: erda },
    { name: 'ERDA: one person', path: `${v}/members/${TUTOR.id}`, cookie: erda },
    { name: 'ERDA: comments', path: `${v}/comments`, cookie: erda },
    { name: 'ERDA: versions', path: '/versions', cookie: erda },
    { name: 'ERDA: version', path: `${v}/version`, cookie: erda },
    { name: 'ERDA: new version', path: `${v}/copy-preview`, cookie: erda },
    { name: 'ERDA: closing', path: `${v}/closing`, cookie: erda },
  ];
  const query = api.db.query.bind(api.db);
  api.db.query = (async (...args: Parameters<typeof query>) => {
    if (waiting++ === 0) trips++;
    try {
      return await query(...args);
    } finally {
      waiting--;
    }
  }) as typeof api.db.query;
});
afterAll(() => api.db.close());

type Timing = { ms: number; trips: number; kb: number };

/** The middle of a few runs, after one to warm up. */
async function time(run: () => Response | Promise<Response>): Promise<Timing> {
  const times: number[] = [];
  let kb = 0;
  for (let i = 0; i <= RUNS; i++) {
    trips = 0;
    const start = performance.now();
    const res = await run();
    const body = await res.text();
    if (i > 0) times.push(performance.now() - start);
    expect(res.status, body.slice(0, 200)).toBe(200);
    kb = Buffer.byteLength(body) / 1024;
  }
  return { ms: times.sort((a, b) => a - b)[Math.floor(RUNS / 2)]!, trips, kb };
}

/** Sends the report, then changes it, as a tutor's phone does. */
async function timeSending(): Promise<Timing> {
  const options = await one<{ id: number }>(`SELECT id FROM form_options WHERE version_id = ${open} AND question = 'activity' ORDER BY id LIMIT 1`);
  return time(async () => {
    const form = reportFormSchema.parse(await (await api.get(`/v/${open}/reports/${session}/${tutee}/math`, tutor)).json());
    const now = new Date().toISOString();
    const report = {
      id: form.report?.id ?? crypto.randomUUID(),
      sessionId: session,
      tuteeId: tutee,
      subject: 'math',
      baseVersion: form.report?.version ?? 0,
      finished: 1,
      worksheet: null,
      understanding: 1,
      participation: 1,
      lastPlanHelped: null,
      ready: 'yes',
      notes: 'Sample note.',
      optionIds: [options.id],
      openedAt: null,
      submittedAt: now,
    };
    trips = 0;
    const entries = [{ mutationId: crypto.randomUUID(), kind: 'report', report }];
    const res = await api.post(`/v/${open}/sync`, { account: TUTOR.email, sentAt: now, entries }, tutor);
    const { results } = syncResponseSchema.parse(await res.clone().json());
    expect(results[0]!.outcome.status).toBe('saved');
    return res;
  });
}

async function timeAll(): Promise<Map<string, Timing>> {
  const all = new Map<string, Timing>();
  for (const { name, path, cookie } of screens) all.set(name, await time(() => api.get(path, cookie)));
  all.set('Tutor: loading and sending a report', await timeSending());
  return all;
}

it(`keeps every screen fast after ${OLD_TERMS} more terms`, async () => {
  const before = await timeAll();
  await addOldTerms(api.db, open, OLD_TERMS);
  const after = await timeAll();
  const erda = screens.find((s) => s.name === 'ERDA: today')!.cookie;
  const old = (await one<{ id: number }>(`SELECT max(id) AS id FROM versions`)).id;
  for (const page of ['overview', 'tutees', 'modules', 'comments']) {
    after.set(`Closed term: ${page}`, await time(() => api.get(`/v/${old}/${page}`, erda)));
  }

  const { reports, users } = await one<{ reports: number; users: number }>('SELECT (SELECT count(*)::int FROM reports) AS reports, (SELECT count(*)::int FROM users) AS users');
  const rows = [...after].map(([name, t]) =>
    [name.padEnd(36), before.has(name) ? before.get(name)!.ms.toFixed(0).padStart(6) : '     -', t.ms.toFixed(0).padStart(6), String(t.trips).padStart(6), t.kb.toFixed(0).padStart(6)].join(' '),
  );
  console.log(
    [
      `${OLD_TERMS} old terms: ${reports} reports, ${users} people. Times are in milliseconds, on this computer.`,
      `${'Screen'.padEnd(36)} before  after  trips     KB`,
      ...rows,
    ].join('\n'),
  );

  expect(reports).toBeGreaterThan(OLD_TERMS * 1900);
  expect([...after].filter(([, t]) => t.ms > LIMIT_MS).map(([name]) => name)).toEqual([]);
});
