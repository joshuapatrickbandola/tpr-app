import { JOIN_LETTERS, type Me, type VersionList, type VersionPage } from '@tpr/shared';
import { select, type Database } from './database';

/** Adds the dates to the versions someone can enter, newest first. */
export async function listVersionDates(db: Database, versions: Me['versions']): Promise<VersionList> {
  const rows = await select<Omit<VersionList[number], 'status' | 'name'>>(
    db,
    `SELECT id, starts_on::text AS "startsOn", ends_on::text AS "endsOn" FROM versions WHERE id = ANY ($1::int[]) ORDER BY starts_on DESC`,
    [versions.map((v) => v.id)],
  );
  return rows.map((row) => {
    const { name, status } = versions.find((v) => v.id === row.id)!;
    return { ...row, name, status };
  });
}

/** `withCode` is for people who manage it. */
export async function getVersionPage(db: Database, { versionId, userId }: { versionId: number; userId: string }, withCode: boolean): Promise<VersionPage> {
  const [row] = await select<VersionPage & { code: string | null }>(
    db,
    `WITH here AS (SELECT tutee_id FROM enrollments WHERE version_id = $1 AND left_at IS NULL),
          members AS (SELECT division, staff_kind FROM version_members WHERE version_id = $1 AND removed_at IS NULL),
          round AS (SELECT id FROM rounds WHERE version_id = $1 ORDER BY starts_on DESC LIMIT 1)
     SELECT v.name, v.status, v.starts_on::text AS "startsOn", v.ends_on::text AS "endsOn",
            CASE WHEN v.code_active THEN v.join_code END AS code,
            (SELECT count(*)::int FROM join_requests WHERE version_id = $1 AND status = 'waiting') AS requests,
            (SELECT count(*)::int FROM modules WHERE version_id = $1) AS modules,
            (SELECT count(DISTINCT division)::int FROM members WHERE staff_kind = 'deputy') AS deputies,
            (SELECT count(*)::int FROM members WHERE staff_kind IS DISTINCT FROM 'deputy') AS people,
            (SELECT count(*)::int FROM here) AS tutees,
            (SELECT count(*)::int FROM here WHERE
               (SELECT count(DISTINCT subject) FROM placements p WHERE p.version_id = $1 AND p.tutee_id = here.tutee_id) < 2) AS "needTiers",
            (SELECT count(*)::int FROM here WHERE
               (SELECT count(*) FROM group_members gm WHERE gm.tutee_id = here.tutee_id AND gm.round_id = (SELECT id FROM round) AND gm.left_at IS NULL) < 2) AS "needGroups",
            EXISTS (SELECT FROM version_members WHERE version_id = $1 AND user_id = $2 AND division = 'ERDA' AND removed_at IS NULL) AS "onList"
     FROM versions v WHERE v.id = $1`,
    [versionId, userId],
  );
  const { code, ...page } = row!;
  return withCode ? { ...page, code } : page;
}

export function newCode(): string {
  let code = '';
  while (code.length < 8) {
    const [byte] = crypto.getRandomValues(new Uint8Array(1));
    // Numbers past the last full round would make some letters more likely.
    if (byte! < 256 - (256 % JOIN_LETTERS.length)) code += JOIN_LETTERS[byte! % JOIN_LETTERS.length];
  }
  return code;
}

/** Makes a new code and turns it on. The old one stops working. False when the version isn't open. */
export async function replaceCode(db: Database, { versionId, userId }: { versionId: number; userId: string }): Promise<boolean> {
  return setCode(db, versionId, userId, newCode());
}

/** People who already joined keep their access. */
export async function turnCodeOff(db: Database, { versionId, userId }: { versionId: number; userId: string }): Promise<boolean> {
  return setCode(db, versionId, userId, null);
}

async function setCode(db: Database, versionId: number, userId: string, code: string | null): Promise<boolean> {
  const changed = await select(
    db,
    `WITH changed AS (
       UPDATE versions SET join_code = $3, code_active = $3::text IS NOT NULL WHERE id = $1 AND status = 'open' RETURNING id
     ), logged AS (
       INSERT INTO audit_log (version_id, user_id, action, entity, entity_id, happened_at)
       SELECT $1, $2::uuid, CASE WHEN $3::text IS NULL THEN 'turn_code_off' ELSE 'new_code' END, 'version', id::text, now() FROM changed
     )
     SELECT id FROM changed`,
    [versionId, userId, code],
  );
  return changed.length > 0;
}
