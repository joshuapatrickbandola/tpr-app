import { STAFF } from './people.ts';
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
 * "none" takes it off the list, to see what an unlisted person sees.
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
}
