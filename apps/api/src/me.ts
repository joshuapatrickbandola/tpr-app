import { isOpenErdaDeputy, versionRole, type Division, type Me, type StaffKind, type VersionStatus } from '@tpr/shared';
import { select, type Database } from './database';
import type { User } from './logins';

interface Row {
  id: number;
  name: string;
  status: VersionStatus;
  created: boolean;
  listed: boolean;
  joined: boolean;
  division: Division | null;
  staff_kind: StaffKind | null;
}

/** The versions a person can enter now, with their role in each. Looked up again on every request. */
export async function listVersions(db: Database, userId: string): Promise<Me['versions']> {
  const rows = await select<Row>(
    db,
    `SELECT v.id, v.name, v.status, v.created_by = $1 AS created, m.user_id IS NOT NULL AS listed, m.joined_at IS NOT NULL AS joined,
            m.division, m.staff_kind
     FROM versions v
     LEFT JOIN version_members m ON m.version_id = v.id AND m.user_id = $1 AND m.removed_at IS NULL
     -- The first one is where the app starts, so a term that opened early waits for its first day.
     ORDER BY v.status = 'open' DESC, v.status = 'open' AND v.starts_on <= (now() AT TIME ZONE 'Asia/Manila')::date DESC, v.starts_on DESC`,
    [userId],
  );
  const versions = rows.map((row) => ({
    row,
    member: row.listed ? { division: row.division, staffKind: row.staff_kind, joined: row.joined } : null,
  }));
  const currentErdaDeputy = versions.some(({ row, member }) => isOpenErdaDeputy(row.status, member));
  return versions.flatMap(({ row, member }) => {
    const role = versionRole(row.status, member, currentErdaDeputy, row.created);
    return role ? [{ id: row.id, name: row.name, status: row.status, ...role }] : [];
  });
}

export async function describeMe(db: Database, user: User): Promise<Me> {
  const [versions, waiting] = await Promise.all([
    listVersions(db, user.id),
    select<{ name: string }>(
      db,
      `SELECT v.name FROM join_requests r JOIN versions v ON v.id = r.version_id
       WHERE r.user_id = $1 AND r.status = 'waiting' AND v.status = 'open' ORDER BY r.created_at`,
      [user.id],
    ),
  ]);
  return { email: user.email, name: user.name, versions, waiting: waiting.map((w) => w.name) };
}
