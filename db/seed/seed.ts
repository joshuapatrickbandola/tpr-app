import { cohortOf, sessionDeadlines, standardPath, tableOf, tiersFor, type Grade, type Subject } from '@tpr/shared';
import { EXCLUSIVE, FORM_OPTIONS, NEEDS_ASSIGNMENTS } from './formOptions.ts';
import { MODULES } from './modules.ts';
import { STAFF, TUTEES, TUTORS, type SampleTutee } from './people.ts';

/** Works with both the real database client and the in-memory one used in tests. */
export interface Database {
  query(sql: string, params?: unknown[]): Promise<{ rows: unknown[] }>;
}

export const OPEN_VERSION = '2627 First Term';
export const CLOSED_VERSION = '2526 Second Term';

const SUBJECTS: Subject[] = ['math', 'english'];
const GRADES: Grade[] = [5, 6];
const GROUPS = [1, 2, 3, 4, 5, 6];

export async function select<Row>(db: Database, sql: string, params: unknown[] = []): Promise<Row[]> {
  return (await db.query(sql, params)).rows as Row[];
}

/** Adds many rows in one request. Table and column names come from this file, never from input. */
export async function insert(db: Database, table: string, rows: Record<string, unknown>[]): Promise<void> {
  const columns = Object.keys(rows[0]!);
  const params: unknown[] = [];
  const values = rows.map((row) => `(${columns.map((column) => `$${params.push(row[column])}`).join(', ')})`);
  await db.query(`INSERT INTO ${table} (${columns.join(', ')}) VALUES ${values.join(', ')}`, params);
}

export interface Member {
  user_id: string;
  division: string | null;
  staff_kind: string | null;
}

/** The 2627 modules, every tier's lesson path, and the report form's choices. */
export async function addSyllabus(db: Database, version_id: number): Promise<void> {
  await insert(
    db,
    'modules',
    SUBJECTS.flatMap((subject) => MODULES[subject].map((m, i) => ({ version_id, subject, number: i + 1, ...m }))),
  );
  const modules = await select<{ id: number; subject: Subject; number: number }>(
    db,
    'SELECT id, subject, number FROM modules WHERE version_id = $1',
    [version_id],
  );
  const moduleIds = new Map(modules.map((m) => [`${m.subject}${m.number}`, m.id]));
  await insert(
    db,
    'path_lessons',
    SUBJECTS.flatMap((subject) =>
      tiersFor(subject).flatMap((tier) =>
        GRADES.flatMap((grade) =>
          standardPath(subject, tier, grade).map((number, i, path) => ({
            version_id,
            subject,
            tier,
            grade,
            lesson: i + 1,
            module_id: moduleIds.get(`${subject}${number}`),
            continued: path[i - 1] === number,
          })),
        ),
      ),
    ),
  );
  await insert(
    db,
    'form_options',
    FORM_OPTIONS.flatMap(({ question, subject, labels }) =>
      labels.map((label, sort) => ({
        version_id,
        question,
        subject: subject ?? null,
        label,
        sort,
        exclusive: EXCLUSIVE.includes(label),
        needs_assignments: label === NEEDS_ASSIGNMENTS,
      })),
    ),
  );
}

interface VersionPlan {
  name: string;
  startsOn: string;
  endsOn: string;
  closedAt: string | null;
  joinCode: string | null;
  createdBy: string;
  members: Member[];
  tutees: { tutee: SampleTutee; grade: Grade }[];
  tutorIds: string[];
  /** Saturdays */
  sessions: string[];
}

async function addVersion(db: Database, plan: VersionPlan): Promise<void> {
  const [version] = await select<{ id: number }>(
    db,
    `INSERT INTO versions (name, starts_on, ends_on, status, join_code, code_active, created_by, closed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [
      plan.name,
      plan.startsOn,
      plan.endsOn,
      plan.closedAt ? 'closed' : 'open',
      plan.joinCode,
      plan.joinCode !== null,
      plan.createdBy,
      plan.closedAt,
    ],
  );
  const version_id = version!.id;
  await insert(db, 'version_members', plan.members.map((m) => ({ version_id, ...m, joined_at: plan.startsOn })));
  await insert(db, 'enrollments', plan.tutees.map((t) => ({ version_id, tutee_id: t.tutee.id, grade: t.grade })));

  await addSyllabus(db, version_id);

  // Round, sessions and groups
  const [round] = await select<{ id: number }>(
    db,
    `INSERT INTO rounds (version_id, name, starts_on, ends_on) VALUES ($1, 'Round 1', $2, $3) RETURNING id`,
    [version_id, plan.startsOn, plan.endsOn],
  );
  const round_id = round!.id;
  await insert(
    db,
    'sessions',
    plan.sessions.map((held_on, i) => {
      const { dueAt, extendedUntil } = sessionDeadlines(held_on);
      return {
        round_id,
        number: i + 1,
        held_on,
        due_at: dueAt.toISOString(),
        extended_until: extendedUntil.toISOString(),
        created_by: plan.createdBy,
      };
    }),
  );
  const grades = GRADES.filter((grade) => plan.tutees.some((t) => t.grade === grade));
  await insert(
    db,
    'groups',
    grades.flatMap((grade) =>
      SUBJECTS.flatMap((subject) => GROUPS.map((number) => ({ round_id, grade, subject, number }))),
    ),
  );
  const groups = await select<{ id: number; grade: Grade; subject: Subject; number: number }>(
    db,
    'SELECT id, grade, subject, number FROM groups WHERE round_id = $1',
    [round_id],
  );
  const groupIds = new Map(groups.map((g) => [`${g.grade}${g.subject}${g.number}`, g.id]));

  // Each cohort of 15 is split into fives, differently for Math and English.
  const places = grades.flatMap((grade) =>
    plan.tutees
      .filter((t) => t.grade === grade)
      .flatMap(({ tutee }, i) => {
        const cohortStart = i < 15 ? 0 : 3;
        const place = i % 15;
        const math = { subject: 'math' as Subject, number: cohortStart + Math.floor(place / 5) + 1, seat: place % 5 };
        const english = { subject: 'english' as Subject, number: cohortStart + (place % 3) + 1, seat: Math.floor(place / 3) };
        if (cohortOf(math.number) !== cohortOf(english.number)) throw new Error('Math and English cohorts differ');
        return [math, english].map((p) => ({ ...p, grade, tutee_id: tutee.id, n: i }));
      }),
  );
  await insert(
    db,
    'group_members',
    places.map((p) => ({
      tutee_id: p.tutee_id,
      group_id: groupIds.get(`${p.grade}${p.subject}${p.number}`),
      subject: p.subject,
      round_id,
    })),
  );
  await insert(
    db,
    'placements',
    places.map((p) => {
      const tiers = tiersFor(p.subject);
      return { version_id, tutee_id: p.tutee_id, subject: p.subject, tier: tiers[p.n % tiers.length], lesson: (p.n % 6) + 1 };
    }),
  );

  // Five tutors per table. Each teaches one tutee in Slot 1 and one in Slot 2, at the same table.
  const sessions = await select<{ id: number }>(db, 'SELECT id FROM sessions WHERE round_id = $1', [round_id]);
  const tutorFor = (p: (typeof places)[number]) => {
    const table = grades.indexOf(p.grade) * 6 + SUBJECTS.indexOf(p.subject) * 3 + tableOf(p.number) - 1;
    return plan.tutorIds[table * 5 + p.seat];
  };
  await insert(
    db,
    'assignments',
    sessions.flatMap((session) =>
      places.map((p) => ({
        session_id: session.id,
        tutee_id: p.tutee_id,
        subject: p.subject,
        group_id: groupIds.get(`${p.grade}${p.subject}${p.number}`),
        tutor_id: tutorFor(p),
        assigned_by: plan.createdBy,
      })),
    ),
  );
}

/** Fills an empty database with made-up people. Changes nothing if any records exist. */
export async function seed(db: Database): Promise<void> {
  await db.query('BEGIN');
  try {
    const [found] = await select<{ used: boolean }>(
      db,
      'SELECT EXISTS (SELECT FROM users) OR EXISTS (SELECT FROM versions) OR EXISTS (SELECT FROM tutees) AS used',
    );
    if (found!.used) throw new Error('The database already has records, so nothing was added.');

    await insert(
      db,
      'users',
      [...TUTORS, ...STAFF].map(({ id, email, full_name }) => ({ id, email, full_name, contact_number: '0900 555 0100' })),
    );
    await insert(db, 'tutees', TUTEES.map(({ grade: _grade, ...tutee }) => tutee));
    await insert(
      db,
      'tutee_private',
      TUTEES.map((t, i) => ({
        tutee_id: t.id,
        parent_name: `Sample ${t.last_name}`,
        parent_contact: `0900 555 01${String(i).padStart(2, '0')}`,
        address: `${i + 1} Sample Street, Sample City`,
        preferred_hospital: 'Sample General Hospital',
      })),
    );

    const tutorIds = TUTORS.map((t) => t.id);
    const asTutor = (user_id: string): Member => ({ user_id, division: null, staff_kind: null });

    // Last term: this year's Grade 6 was in Grade 5, and three of this term's tutors were the deputies.
    await addVersion(db, {
      name: CLOSED_VERSION,
      startsOn: '2026-02-07',
      endsOn: '2026-05-30',
      closedAt: '2026-06-05T12:00:00+08:00',
      joinCode: null,
      createdBy: tutorIds[0]!,
      members: [
        { user_id: tutorIds[0]!, division: 'ERDA', staff_kind: 'deputy' },
        { user_id: tutorIds[1]!, division: 'DEE', staff_kind: 'deputy' },
        { user_id: tutorIds[2]!, division: 'DLR', staff_kind: 'deputy' },
        ...tutorIds.slice(3, 60).map(asTutor),
      ],
      tutees: TUTEES.filter((t) => t.grade === 6).map((tutee) => ({ tutee, grade: 5 })),
      tutorIds: tutorIds.slice(3, 60),
      sessions: ['2026-02-14', '2026-02-21'],
    });
    await addVersion(db, {
      name: OPEN_VERSION,
      startsOn: '2026-10-03',
      endsOn: '2027-01-30',
      closedAt: null,
      joinCode: '7K4M92QX',
      createdBy: STAFF[0]!.id,
      members: [
        ...STAFF.map((s) => ({ user_id: s.id, division: s.division, staff_kind: s.staff_kind })),
        ...tutorIds.map(asTutor),
      ],
      tutees: TUTEES.map((tutee) => ({ tutee, grade: tutee.grade })),
      tutorIds,
      sessions: [
        '2026-11-14',
        '2026-11-21',
        '2026-11-28',
        '2026-12-05',
        '2026-12-12',
        '2026-12-19',
        '2027-01-09',
        '2027-01-16',
      ],
    });
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}
