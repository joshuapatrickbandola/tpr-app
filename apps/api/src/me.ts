import { isOpenErdaDeputy, versionRole, type Division, type Me, type StaffKind, type VersionStatus } from '@tpr/shared';
import { select, type Database } from './database';
import type { User } from './logins';

interface Row {
  id: number;
  name: string;
  status: VersionStatus;
  listed: boolean;
  joined: boolean;
  division: Division | null;
  staff_kind: StaffKind | null;
}

/** Who this is, and only the versions they can enter now. */
export async function describeMe(db: Database, user: User): Promise<Me> {
  const [rows, waiting] = await Promise.all([
    select<Row>(
      db,
      `SELECT v.id, v.name, v.status, m.user_id IS NOT NULL AS listed, m.joined_at IS NOT NULL AS joined,
              m.division, m.staff_kind
       FROM versions v
       LEFT JOIN version_members m ON m.version_id = v.id AND m.user_id = $1 AND m.removed_at IS NULL
       ORDER BY v.status = 'open' DESC, v.starts_on DESC`,
      [user.id],
    ),
    select<{ name: string }>(
      db,
      `SELECT v.name FROM join_requests r JOIN versions v ON v.id = r.version_id
       WHERE r.user_id = $1 AND r.status = 'waiting' AND v.status = 'open' ORDER BY r.created_at`,
      [user.id],
    ),
  ]);
  const versions = rows.map((row) => ({
    row,
    member: row.listed ? { division: row.division, staffKind: row.staff_kind, joined: row.joined } : null,
  }));
  const currentErdaDeputy = versions.some(({ row, member }) => isOpenErdaDeputy(row.status, member));
  return {
    email: user.email,
    name: user.name,
    versions: versions.flatMap(({ row, member }) => {
      const role = versionRole(row.status, member, currentErdaDeputy);
      return role ? [{ id: row.id, name: row.name, status: row.status, ...role }] : [];
    }),
    waiting: waiting.map((w) => w.name),
  };
}
