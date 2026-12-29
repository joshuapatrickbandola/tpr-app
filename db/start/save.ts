import { randomInt, randomUUID } from 'node:crypto';
import { contactSchema, JOIN_LETTERS, privateDetailsSchema, sessionDeadlines, standardPath, type Grade, type Subject } from '@tpr/shared';
import { addSyllabus, insert, select, type Database } from '../seed/seed.ts';
import type { FinalPlan } from './corrections.ts';
import { volunteerKey, type Row, type Tabs } from './progress.ts';

export interface Term {
  name: string;
  startsOn: string;
  endsOn: string;
  /** The Saturdays that already happened. */
  saturdays: string[];
}

const SUBJECTS: Subject[] = ['math', 'english'];
const text = (value: Row[string] | undefined) => (value == null ? '' : String(value).replace(/\s+/g, ' ').trim());
/** Empty cells are often written as "None" or "N/A" in the file. */
const detail = (value: Row[string] | undefined) => (/^(none|n\/?a|-)$/i.test(text(value)) ? '' : text(value));

/** "Last, First" to "First Last", which is how the app shows volunteers. */
function fullName(name: string): string {
  const [last, first] = name.split(/,\s*(.*)/);
  return first ? `${first} ${last}` : name;
}

/** Keeps the answers the app would accept. The rest are left out and noted by row, without what they say. */
function keepValid<T extends Record<string, string>>(
  values: T,
  accepts: (one: T) => boolean,
  leftOut: (field: keyof T) => void,
): T {
  const kept = Object.fromEntries(Object.keys(values).map((key) => [key, ''])) as T;
  for (const field of Object.keys(values) as (keyof T)[]) {
    if (accepts({ ...kept, [field]: values[field] })) kept[field] = values[field]!;
    else leftOut(field);
  }
  return kept;
}

/**
 * Fills an empty database with the term: people, modules, groups, past attendance and where every tutee starts.
 * It saves everything or nothing. Past Saturdays get no assignments, so nobody can send a report that moves a tutee twice.
 */
export async function saveStart(db: Database, plan: FinalPlan, tabs: Tabs, term: Term): Promise<string[]> {
  const notes: string[] = [];
  await db.query('BEGIN');
  try {
    const [found] = await select<{ used: boolean }>(
      db,
      'SELECT EXISTS (SELECT FROM users) OR EXISTS (SELECT FROM versions) OR EXISTS (SELECT FROM tutees) AS used',
    );
    if (found!.used) throw new Error('The database already has records, so nothing was saved.');

    // Volunteers
    const volunteerRows = new Map(tabs.Volunteers.map((v, i) => [volunteerKey(text(v.email), text(v.fullname)), { v, row: i + 2 }]));
    const users = plan.volunteers.map(({ name, email, role }) => {
      const { v, row } = volunteerRows.get(volunteerKey(email, name))!;
      const contact = contactSchema.parse(
        keepValid(
          {
            contactNumber: detail(v.contact),
            facebookUrl: detail(v.fb_link),
            emergencyName: detail(v.contact_person),
            emergencyContact: detail(v.contact_information),
          },
          (one) => contactSchema.safeParse(one).success,
          (field) => notes.push(`Row ${row} of Volunteers: the app can't use the ${CONTACT[field]}, so it was left out.`),
        ),
      );
      // Someone listed twice has two IDs, and attendance can use either.
      const sheetIds = tabs.Volunteers.filter((other) => text(other.email).toLowerCase() === email).map((other) => text(other.volunteer_id));
      return { id: randomUUID(), sheetIds, name: fullName(name), email, role, contact };
    });
    await insert(
      db,
      'users',
      users.map(({ id, email, name, contact }) => ({
        id,
        email,
        full_name: name,
        contact_number: contact.contactNumber,
        facebook_url: contact.facebookUrl,
        emergency_name: contact.emergencyName,
        emergency_contact: contact.emergencyContact,
      })),
    );
    const isErdaDeputy = ({ role }: (typeof users)[number]) => role.division === 'ERDA' && role.staffKind === 'deputy';
    const by = users.find(isErdaDeputy)!.id;

    // The version
    const code = Array.from({ length: 8 }, () => JOIN_LETTERS[randomInt(JOIN_LETTERS.length)]).join('');
    const [version] = await select<{ id: number }>(
      db,
      `INSERT INTO versions (name, starts_on, ends_on, status, join_code, code_active, created_by) VALUES ($1, $2, $3, 'open', $4, true, $5) RETURNING id`,
      [term.name, term.startsOn, term.endsOn, code, by],
    );
    const version_id = version!.id;
    await insert(
      db,
      'version_members',
      // ERDA deputies get in without the code, because they are the ones who can see it.
      users.map((u) => ({
        version_id,
        user_id: u.id,
        division: u.role.division,
        staff_kind: u.role.staffKind,
        joined_at: isErdaDeputy(u) ? new Date().toISOString() : null,
      })),
    );
    await addSyllabus(db, version_id);

    // Tutees
    const students = new Map(tabs.Students.map((s, i) => [text(s.student_id), { s, row: i + 2 }]));
    const tutees = plan.tutees.map((t) => {
      const { s, row } = students.get(t.id)!;
      const [last_name, first_name] = t.name.split(/,\s*(.*)/);
      if (!last_name || !first_name) throw new Error(`Row ${row} of Students needs a name written as "Last, First".`);
      const allowed = text(s.allow_assignments).toLowerCase();
      if (allowed && allowed !== 'yes' && allowed !== 'no') {
        notes.push(`Row ${row} of Students has another answer about assignments, so it was saved as allowed.`);
      }
      const details = privateDetailsSchema.parse(
        keepValid(
          {
            parentName: detail(s.parent_name),
            parentContact: detail(s.phone),
            address: detail(s.address),
            preferredHospital: detail(s.preferred_hospital),
          },
          (one) => privateDetailsSchema.safeParse(one).success,
          (field) => notes.push(`Row ${row} of Students: the ${PRIVATE[field]} is too long, so it was left out.`),
        ),
      );
      return { ...t, uuid: randomUUID(), last_name, first_name, allowed: allowed !== 'no', health: detail(s.conditions) || null, details };
    });
    await insert(
      db,
      'tutees',
      tutees.map((t) => ({ id: t.uuid, first_name: t.first_name, last_name: t.last_name, assignments_allowed: t.allowed, health_note: t.health })),
    );
    await insert(
      db,
      'tutee_private',
      tutees.map(({ uuid, details: d }) => ({
        tutee_id: uuid,
        parent_name: d.parentName,
        parent_contact: d.parentContact,
        address: d.address,
        preferred_hospital: d.preferredHospital,
      })),
    );
    await insert(db, 'enrollments', tutees.map((t) => ({ version_id, tutee_id: t.uuid, grade: t.grade })));

    // Groups
    const [round] = await select<{ id: number }>(
      db,
      `INSERT INTO rounds (version_id, name, starts_on, ends_on) VALUES ($1, 'Round 1', $2, $3) RETURNING id`,
      [version_id, term.startsOn, term.endsOn],
    );
    const round_id = round!.id;
    await insert(
      db,
      'groups',
      [5, 6].flatMap((grade) => SUBJECTS.flatMap((subject) => [1, 2, 3, 4, 5, 6].map((number) => ({ round_id, grade, subject, number })))),
    );
    const groups = await select<{ id: number; grade: Grade; subject: Subject; number: number }>(
      db,
      'SELECT id, grade, subject, number FROM groups WHERE round_id = $1',
      [round_id],
    );
    const places = tutees.flatMap((t) => SUBJECTS.map((subject) => ({ t, subject, p: t[subject] })));
    await insert(
      db,
      'group_members',
      places.map(({ t, subject, p }) => ({
        tutee_id: t.uuid,
        group_id: groups.find((g) => g.grade === t.grade && g.subject === subject && g.number === p.group)!.id,
        subject,
        round_id,
      })),
    );

    // Where everyone starts
    const modules = await select<{ id: number; subject: Subject; number: number }>(
      db,
      'SELECT id, subject, number FROM modules WHERE version_id = $1',
      [version_id],
    );
    await insert(
      db,
      'placements',
      places.map(({ t, subject, p }) => {
        const before = p.refresher ? standardPath(subject, p.tier!, t.grade)[p.lesson! - 2] : null;
        return {
          version_id,
          tutee_id: t.uuid,
          subject,
          tier: p.tier,
          lesson: p.lesson,
          refresher_module_id: modules.find((m) => m.subject === subject && m.number === before)?.id ?? null,
        };
      }),
    );

    // Past Saturdays
    await insert(
      db,
      'sessions',
      term.saturdays.map((held_on, i) => {
        const { dueAt, extendedUntil } = sessionDeadlines(held_on);
        return { round_id, number: i + 1, held_on, due_at: dueAt.toISOString(), extended_until: extendedUntil.toISOString(), created_by: by };
      }),
    );
    const sessions = await select<{ id: number; day: string }>(db, 'SELECT id, held_on::text AS day FROM sessions WHERE round_id = $1', [round_id]);
    const sessionOn = new Map(sessions.map((s) => [s.day, s.id]));
    await insert(
      db,
      'tutee_attendance',
      tutees.flatMap((t) =>
        term.saturdays.map((day, i) => ({
          session_id: sessionOn.get(day),
          tutee_id: t.uuid,
          status: t.math.saturdays[i]!.present ? 'present' : 'absent',
          marked_by: by,
        })),
      ),
    );
    // Only volunteers who came are listed, so nobody is marked absent.
    const came = new Map<string, Record<string, unknown>>();
    for (const s of tabs.Sessions) {
      const session_id = s.date instanceof Date ? sessionOn.get(s.date.toISOString().slice(0, 10)) : undefined;
      if (!session_id) continue;
      const grade = text(s.time) === 'Morning' ? 5 : 6;
      for (const sheetId of text(s.volunteers).split(/[^\w]+/)) {
        const user = users.find((u) => u.sheetIds.includes(sheetId));
        if (user) came.set(`${session_id} ${user.id} ${grade}`, { session_id, tutor_id: user.id, grade, status: 'present', marked_by: by });
      }
    }
    if (came.size > 0) await insert(db, 'tutor_attendance', [...came.values()]);
    await db.query('COMMIT');
    return notes;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

const CONTACT = {
  contactNumber: 'phone number',
  facebookUrl: 'Facebook link',
  emergencyName: "emergency contact's name",
  emergencyContact: "emergency contact's number",
};
const PRIVATE = { parentName: "parent's name", parentContact: "parent's number", address: 'address', preferredHospital: 'hospital' };
