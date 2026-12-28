import { STAFF, TUTORS } from './people.ts';
import { OPEN_VERSION, type Database } from './seed.ts';

const ROLES: Record<string, { division: string | null; kind: string | null }> = {
  tutor: { division: null, kind: null },
  'erda-deputy': { division: 'ERDA', kind: 'deputy' },
  'erda-pool': { division: 'ERDA', kind: 'pool' },
  'dee-deputy': { division: 'DEE', kind: 'deputy' },
  'dee-pool': { division: 'DEE', kind: 'pool' },
  'dlr-deputy': { division: 'DLR', kind: 'deputy' },
  'dlr-pool': { division: 'DLR', kind: 'pool' },
};
export const ROLE_NAMES = [...Object.keys(ROLES), 'none'];

/**
 * For testing with sample data only: gives one account a role in the sample version.
 * It also takes over Sample Tutor 1's tutees, so there is something to see as a tutor.
 * "none" gives them back and takes it off the list, to see what an unlisted person sees.
 */
export async function setRole(db: Database, rawEmail: string, name: string): Promise<void> {
  if (!ROLE_NAMES.includes(name)) throw new Error(`Choose one of: ${ROLE_NAMES.join(', ')}`);
  const email = rawEmail.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw new Error('Set MY_EMAIL in apps/api/.dev.vars to your student email.');

  const { rows } = await db.query(
    `SELECT id FROM versions WHERE name = $1 AND EXISTS (SELECT FROM users WHERE id = $2 AND email = $3)`,
    [OPEN_VERSION, STAFF[0]!.id, STAFF[0]!.email],
  );
  const version = rows[0] as { id: number } | undefined;
  if (!version) throw new Error('This only works on the sample data. Run npm run db:seed first.');

  const role = ROLES[name];
  if (!role) {
    await moveTutees(db, version.id, email, TUTORS[0]!.email);
    await db.query(
      'DELETE FROM version_members WHERE version_id = $1 AND user_id = (SELECT id FROM users WHERE email = $2)',
      [version.id, email],
    );
    return;
  }
  await db.query(
    `WITH person AS (
       INSERT INTO users (email, full_name) VALUES ($2, 'Test Account')
       ON CONFLICT (email) DO UPDATE SET email = excluded.email RETURNING id
     )
     INSERT INTO version_members (version_id, user_id, division, staff_kind)
     SELECT $1, id, $3::division, $4::staff_kind FROM person
     ON CONFLICT (version_id, user_id)
     DO UPDATE SET division = excluded.division, staff_kind = excluded.staff_kind, removed_at = NULL`,
    [version.id, email, role.division, role.kind],
  );
  await moveTutees(db, version.id, TUTORS[0]!.email, email);
}

/** Assignments with a report are locked, so they stay. So do ones that would put someone at two tables at once. */
async function moveTutees(db: Database, versionId: number, from: string, to: string): Promise<void> {
  await db.query(
    `UPDATE assignments a SET tutor_id = new_tutor.id
     FROM users old_tutor, users new_tutor, sessions s JOIN rounds r ON r.id = s.round_id
     WHERE old_tutor.email = $2 AND new_tutor.email = $3 AND a.tutor_id = old_tutor.id
       AND s.id = a.session_id AND r.version_id = $1
       AND NOT EXISTS (SELECT FROM reports p WHERE (p.session_id, p.tutee_id, p.subject) = (a.session_id, a.tutee_id, a.subject))
       AND NOT EXISTS (SELECT FROM assignments b JOIN groups bg ON bg.id = b.group_id JOIN groups ag ON ag.id = a.group_id
                       WHERE b.session_id = a.session_id AND b.tutor_id = new_tutor.id
                         AND bg.id <> ag.id AND (bg.grade, bg.slot) = (ag.grade, ag.slot))`,
    [versionId, from, to],
  );
}
