import type { PGlite } from '@electric-sql/pglite';
import { assessmentListSchema, reportFormSchema, syncResponseSchema, type FormOption, type Subject } from '@tpr/shared';
import { buildTestDatabase } from '../../../db/test/database.ts';
import { readBackup } from '../../../db/backup/records.ts';
import { STAFF, TUTORS } from '../../../db/seed/people.ts';
import { OPEN_VERSION, seed } from '../../../db/seed/seed.ts';
import { createApp } from '../../api/src/app';
import { signInAs } from '../src/login';
import { shiftDays } from '../src/shiftDays';

const PAST_SESSIONS = 6;
const NOTES: Record<'yes' | 'review' | 'no', string[]> = {
  yes: [
    'Finished early and helped a groupmate with the last two items.',
    'Much more confident than last week. Explained each step out loud.',
    'Answered the worksheet with almost no help.',
    'Liked the game at the end and asked to play it again.',
    'Remembered most of last week without a reminder.',
  ],
  review: [
    'Gets it with an example beside them, but not yet alone. A quick review first would help.',
    'Mixed up two of the steps. Better after we used counters.',
    'Rushed the last part. Worth checking again next week.',
  ],
  no: ['We only got through the first half. Needs the same lesson again.', 'Was tired today and had a hard time starting. Try shorter tasks.'],
};
const COMMENTS = [
  'The Slot 2 room had no whiteboard marker. Can we bring extras next week?',
  'Some worksheets were printed too light to read.',
  'Thank you for the new play-based activities. The group loved them.',
  'Can we have a few more chairs for the Grade 6 tables?',
];
const FEEDBACK = [
  { unclear: 'Item 4 can be read in two ways.', improve: 'Add one worked example before the word problems.', worked: '' },
  { unclear: '', improve: 'The last activity needs more time than the plan says.', worked: 'The pictures helped a lot.' },
  { unclear: '', improve: '', worked: 'Short tasks kept everyone focused.' },
];

/** The same numbers every time, so every build has the same sample. */
function numbers(seedNumber: number): () => number {
  let state = seedNumber;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}

/**
 * The seed plus six past sessions. Reports, tier moves and assessments go through the real API, so they follow its rules.
 * Everyone in it is made up.
 */
export async function fillSample(): Promise<PGlite> {
  const db = await buildTestDatabase();
  await seed(db);
  await shiftDays(db);
  const app = createApp(() => Promise.reject(new Error('no Google')), () => db);
  const env = { GOOGLE_CLIENT_ID: 'demo', DATABASE_URL: 'demo', ALLOWED_EMAIL_DOMAIN: 'student.ateneo.edu' };
  const random = numbers(7);
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
  const rows = async <Row,>(sql: string, params: unknown[] = []) => (await db.query<Row>(sql, params)).rows;

  const cookies = new Map<string, string>();
  async function call(email: string, path: string, body?: unknown): Promise<Response> {
    const cookie = cookies.get(email) ?? (await signInAs(db, email));
    cookies.set(email, cookie);
    const init = body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) };
    const res = await app.request(`/api${path}`, { ...init, headers: { cookie, 'Content-Type': 'application/json' } }, env);
    if (!res.ok) throw new Error(`${path} answered ${res.status}`);
    return res;
  }
  const versionId = (await rows<{ id: number }>('SELECT id FROM versions WHERE name = $1', [OPEN_VERSION]))[0]!.id;
  const base = `/v/${versionId}`;
  async function send(email: string, entry: object) {
    const res = await call(email, `${base}/sync`, { account: email, sentAt: new Date().toISOString(), entries: [{ mutationId: crypto.randomUUID(), ...entry }] });
    const { status } = syncResponseSchema.parse(await res.json()).results[0]!.outcome;
    if (status !== 'saved') throw new Error(`An entry was ${status}`);
  }
  const erda = STAFF.find((s) => s.division === 'ERDA' && s.staff_kind === 'deputy')!;
  const dee = STAFF.find((s) => s.division === 'DEE' && s.staff_kind === 'deputy')!;

  const sessions = await rows<{ id: number; number: number }>(
    'SELECT s.id, s.number FROM sessions s JOIN rounds r ON r.id = s.round_id WHERE r.version_id = $1 AND s.number <= $2 ORDER BY s.number',
    [versionId, PAST_SESSIONS],
  );
  for (const session of sessions) {
    // Attendance: about 1 in 15 tutees is absent. Every tutor came.
    const tutees = await rows<{ id: string }>('SELECT DISTINCT tutee_id AS id FROM assignments WHERE session_id = $1 ORDER BY 1', [session.id]);
    const absent = new Set(tutees.filter(() => random() < 0.07).map((t) => t.id));
    for (const { id } of tutees) {
      await db.query('INSERT INTO tutee_attendance (session_id, tutee_id, status, marked_by) VALUES ($1, $2, $3, $4)', [session.id, id, absent.has(id) ? 'absent' : 'present', dee.id]);
    }
    await db.query(
      `INSERT INTO tutor_attendance (session_id, tutor_id, grade, status, marked_by)
       SELECT DISTINCT a.session_id, a.tutor_id, g.grade, 'present'::presence, $2::uuid FROM assignments a JOIN groups g ON g.id = a.group_id WHERE a.session_id = $1`,
      [session.id, dee.id],
    );

    const due = await rows<{ tuteeId: string; subject: Subject; email: string }>(
      `SELECT a.tutee_id AS "tuteeId", a.subject, u.email FROM assignments a JOIN users u ON u.id = a.tutor_id WHERE a.session_id = $1 ORDER BY a.subject, a.tutee_id`,
      [session.id],
    );
    for (const { tuteeId, subject, email } of due) {
      if (absent.has(tuteeId)) continue;
      if (session.number === PAST_SESSIONS && random() < 0.05) continue; // a few are still missing
      const form = reportFormSchema.parse(await (await call(email, `${base}/reports/${session.id}/${tuteeId}/${subject}`)).json());
      if (!form.lesson) continue;
      await send(email, { kind: 'report', report: makeReport(form.options, form.tutee.assignmentsAllowed, form.lastPlan.length > 0, { sessionId: session.id, tuteeId, subject }) });
    }

    // ERDA records most assessments before the next session. The last few still wait.
    const waiting = assessmentListSchema.parse(await (await call(erda.email, `${base}/assessments`)).json());
    for (const { placementId, tier, options } of session.number === PAST_SESSIONS ? waiting.slice(3) : waiting) {
      const next = options[options.findIndex((o) => o.tier === tier) + 1];
      const choice = next && random() < 0.8 ? next : options.find((o) => o.tier === tier)!;
      await call(erda.email, `${base}/assessments`, { placementId, tier: choice.tier, lesson: choice.start ?? 1 });
    }
  }

  function makeReport(options: FormOption[], assignmentsAllowed: boolean, hadPlan: boolean, place: { sessionId: number; tuteeId: string; subject: Subject }) {
    const luck = random();
    const ready = luck < 0.72 ? 'yes' : luck < 0.9 ? 'review' : 'no';
    const from = (question: FormOption['question'], count: number) => {
      const usable = options.filter((o) => o.question === question && o.active && !o.exclusive && (assignmentsAllowed || !o.needsAssignments));
      return [...new Set(Array.from({ length: count }, () => pick(usable).id))];
    };
    const good = ready === 'yes';
    return {
      id: crypto.randomUUID(),
      ...place,
      baseVersion: 0,
      finished: good ? Math.floor(random() * 2) : 1 + Math.floor(random() * 3),
      worksheet: random() < 0.8 ? (good ? 0 : 1 + Math.floor(random() * 2)) : null,
      understanding: good ? Math.floor(random() * 2) : 1 + Math.floor(random() * 3),
      participation: Math.floor(random() * 3),
      lastPlanHelped: hadPlan ? Math.floor(random() * 3) : null,
      ready,
      notes: random() < 0.7 ? pick(NOTES[ready]) : '',
      optionIds: [
        ...options.filter((o) => o.question === 'activity' && ['Rapport-building', 'Lesson proper', 'Worksheet'].includes(o.label)).map((o) => o.id),
        ...(good ? [] : from('difficulty', 2)),
        ...from('helped', 1),
        ...from('mood', 1),
        ...(good ? [] : from('intervention', 2)),
        ...(random() < 0.04 ? from('follow_up', 1) : []),
      ],
      openedAt: null,
      submittedAt: new Date().toISOString(),
    };
  }

  const now = () => new Date().toISOString();
  for (const [i, body] of COMMENTS.entries()) await send(TUTORS[3 + i * 9]!.email, { kind: 'comment', comment: { about: 'app', targetId: null, body, submittedAt: now() } });
  const taught = await rows<{ email: string; moduleId: number; roundId: number }>(
    `SELECT u.email, min(p.module_id) AS "moduleId", s.round_id AS "roundId" FROM reports p JOIN users u ON u.id = p.tutor_id JOIN sessions s ON s.id = p.session_id
     WHERE s.id = ANY ($1::int[]) GROUP BY 1, 3 ORDER BY 1 LIMIT 24`,
    [sessions.map((s) => s.id)],
  );
  for (const { email, moduleId, roundId } of taught) await send(email, { kind: 'moduleFeedback', feedback: { ...pick(FEEDBACK), moduleId, roundId, baseVersion: 0, submittedAt: now() } });
  await db.exec(`INSERT INTO users (email, full_name) VALUES ('sample.waiting@student.ateneo.edu', 'Sample Applicant');
    INSERT INTO join_requests (version_id, user_id, asked_role) SELECT ${versionId}, id, 'tutor' FROM users WHERE email = 'sample.waiting@student.ateneo.edu'`);

  // Everything above was written just now. This puts it on its own Saturday: most in the afternoon, some on Sunday, a few late.
  const written = await rows<{ id: string }>('SELECT id FROM reports ORDER BY submitted_at, id');
  for (const { id } of written) {
    const chance = random();
    const hours = chance < 0.88 ? 13 + random() * 9 : chance < 0.97 ? 28 + random() * 16 : 74 + random() * 20;
    await db.query(
      `WITH t AS (SELECT p.id, (s.held_on::timestamp AT TIME ZONE 'Asia/Manila') + make_interval(secs => $2::float8 * 3600) AS at FROM reports p JOIN sessions s ON s.id = p.session_id WHERE p.id = $1),
            moved AS (UPDATE placements SET created_at = t.at FROM t WHERE report_id = t.id)
       UPDATE reports p SET submitted_at = t.at, received_at = t.at, opened_at = t.at - interval '6 minutes', time_flagged = false, clock_offset_ms = 0 FROM t WHERE p.id = t.id`,
      [id, hours],
    );
  }
  await db.exec(`UPDATE comments SET created_at = now() - interval '7 days'; DELETE FROM mutations; DELETE FROM audit_log; DELETE FROM logins;`);
  return db;
}

/** The sample as a backup, which the browser restores. */
export async function makeSample(): Promise<string> {
  const db = await fillSample();
  const sample = await readBackup(db, []);
  await db.close();
  return JSON.stringify(sample);
}
