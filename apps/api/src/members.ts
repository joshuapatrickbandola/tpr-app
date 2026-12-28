import { canSetRole, isErdaDeputy, manilaDay, type AskedRole, type Contact, type Member, type MemberList, type MemberProfile, type MemberRole } from '@tpr/shared';
import { select, type Database } from './database';
import { listSessions } from './sessions';
import type { Access } from './tutees';

/** Why a change wasn't made. */
export type MemberProblem = 'missing' | 'deputy_only' | 'last_deputy' | 'listed';

const MEMBER = `u.id, u.full_name AS name, u.email, m.division, m.staff_kind AS "staffKind", m.joined_at IS NOT NULL AS joined
  FROM version_members m JOIN users u ON u.id = m.user_id WHERE m.version_id = $1 AND m.removed_at IS NULL`;

export async function listMembers(db: Database, versionId: number): Promise<MemberList> {
  const [requests, members] = await Promise.all([
    select<MemberList['requests'][number] & { askedRole: AskedRole }>(
      db,
      `SELECT r.id, u.full_name AS name, u.email, r.asked_role AS "askedRole" FROM join_requests r JOIN users u ON u.id = r.user_id
       WHERE r.version_id = $1 AND r.status = 'waiting' ORDER BY r.created_at`,
      [versionId],
    ),
    select<Member>(db, `SELECT ${MEMBER} ORDER BY u.full_name, u.email`, [versionId]),
  ]);
  return { requests, members };
}

async function findMember(db: Database, versionId: number, userId: string): Promise<Member | undefined> {
  return (await select<Member>(db, `SELECT ${MEMBER} AND m.user_id = $2`, [versionId, userId]))[0];
}

export async function getMember(db: Database, versionId: number, userId: string): Promise<MemberProfile | null> {
  const [member, { current }] = await Promise.all([findMember(db, versionId, userId), listSessions(db, versionId, new Date())]);
  if (!member) return null;
  const contacts = select<Contact>(
    db,
    `SELECT contact_number AS "contactNumber", facebook_url AS "facebookUrl", emergency_name AS "emergencyName",
            emergency_contact AS "emergencyContact" FROM users WHERE id = $1`,
    [userId],
  );
  const assigned = select<MemberProfile['tutees'][number]>(
    db,
    `SELECT t.id, t.first_name AS "firstName", t.last_name AS "lastName", a.subject,
            EXISTS (SELECT FROM reports r WHERE (r.session_id, r.tutee_id, r.subject) = (a.session_id, a.tutee_id, a.subject)) AS "hasReport"
     FROM assignments a JOIN tutees t ON t.id = a.tutee_id
     WHERE a.session_id = $1 AND a.tutor_id = $2 ORDER BY t.last_name, t.first_name, a.subject`,
    [current?.id ?? null, userId],
  );
  const [[contact], tutees] = await Promise.all([contacts, assigned]);
  return { ...member, contact: contact!, session: current?.number ?? null, tutees };
}

/** Contact details belong to the person, so every version they are in shows the same ones. False when they aren't in this one. */
export async function saveContact(db: Database, { versionId, userId }: Access, memberId: string, contact: Contact): Promise<boolean> {
  const saved = await select(
    db,
    `WITH saved AS (
       UPDATE users u SET contact_number = $4, facebook_url = $5, emergency_name = $6, emergency_contact = $7
       FROM version_members m WHERE m.version_id = $1 AND m.user_id = $2::uuid AND m.removed_at IS NULL AND u.id = m.user_id
       RETURNING u.id
     ), logged AS (
       INSERT INTO audit_log (version_id, user_id, action, entity, entity_id, happened_at)
       SELECT $1, $3::uuid, 'edit_contact', 'user', id::text, now() FROM saved
     )
     SELECT id FROM saved`,
    [versionId, memberId, userId, contact.contactNumber, contact.facebookUrl, contact.emergencyName, contact.emergencyContact],
  );
  return saved.length > 0;
}

/** Approves a request with the role ERDA chose, or declines it. Someone approved is in at once, because they already used the code. */
export async function decideRequest(
  db: Database,
  { versionId, userId, actor }: Access,
  requestId: string,
  role: MemberRole | null,
): Promise<MemberProblem | null> {
  if (!canSetRole(actor, null, role)) return 'deputy_only';
  // Someone who is on the list already keeps the role they have.
  const decided = await select(
    db,
    `WITH request AS (
       UPDATE join_requests SET status = CASE WHEN $4::boolean THEN 'approved' ELSE 'declined' END, decided_by = $3::uuid
       WHERE id = $2::uuid AND version_id = $1 AND status = 'waiting' RETURNING user_id
     ), member AS (
       INSERT INTO version_members AS m (version_id, user_id, division, staff_kind, joined_at)
       SELECT $1, user_id, $5::division, $6::staff_kind, now() FROM request WHERE $4::boolean
       ON CONFLICT (version_id, user_id) DO UPDATE SET
         division = CASE WHEN m.removed_at IS NULL THEN m.division ELSE excluded.division END,
         staff_kind = CASE WHEN m.removed_at IS NULL THEN m.staff_kind ELSE excluded.staff_kind END,
         joined_at = coalesce(m.joined_at, now()), removed_at = NULL
     ), logged AS (
       INSERT INTO audit_log (version_id, user_id, action, entity, entity_id, happened_at)
       SELECT $1, $3::uuid, CASE WHEN $4::boolean THEN 'approve_request' ELSE 'decline_request' END, 'user', user_id::text, now() FROM request
     )
     SELECT user_id FROM request`,
    [versionId, requestId, userId, role !== null, role?.division ?? null, role?.staffKind ?? null],
  );
  return decided.length > 0 ? null : 'missing';
}

/** Puts someone on the list before they join. If they are waiting for approval, this approves them too. */
export async function addMember(
  db: Database,
  { versionId, userId, actor }: Access,
  { name, email, role }: { name: string; email: string; role: MemberRole },
): Promise<MemberProblem | null> {
  if (!canSetRole(actor, null, role)) return 'deputy_only';
  const added = await select(
    db,
    `WITH person AS (
       INSERT INTO users (email, full_name) VALUES ($3, $4) ON CONFLICT (email) DO UPDATE SET email = excluded.email RETURNING id
     ), request AS (
       UPDATE join_requests r SET status = 'approved', decided_by = $2::uuid FROM person
       WHERE r.version_id = $1 AND r.user_id = person.id AND r.status = 'waiting' RETURNING r.user_id
     ), member AS (
       INSERT INTO version_members AS m (version_id, user_id, division, staff_kind, joined_at)
       SELECT $1, id, $5::division, $6::staff_kind, CASE WHEN EXISTS (SELECT FROM request) THEN now() END FROM person
       ON CONFLICT (version_id, user_id) DO UPDATE SET division = excluded.division, staff_kind = excluded.staff_kind,
         joined_at = coalesce(m.joined_at, excluded.joined_at), removed_at = NULL
       WHERE m.removed_at IS NOT NULL
       RETURNING m.user_id
     ), logged AS (
       INSERT INTO audit_log (version_id, user_id, action, entity, entity_id, happened_at)
       SELECT $1, $2::uuid, 'add_member', 'user', user_id::text, now() FROM member
     )
     SELECT user_id FROM member`,
    [versionId, userId, email, name, role.division, role.staffKind],
  );
  return added.length > 0 ? null : 'listed';
}

/**
 * Changes someone's role, or takes them off the list when `role` is null.
 * An open version always keeps an ERDA deputy who has joined. Locking the deputies stops two of them from removing each other.
 * Someone removed also loses their tutees from today on, except where a report is in.
 */
export async function setRole(db: Database, { versionId, userId, actor }: Access, memberId: string, role: MemberRole | null): Promise<MemberProblem | null> {
  const member = await findMember(db, versionId, memberId);
  if (!member) return 'missing';
  if (!canSetRole(actor, member, role)) return 'deputy_only';
  const staysDeputy = role !== null && isErdaDeputy(role);
  const changed = await select(
    db,
    `WITH deputies AS (
       SELECT user_id, joined_at FROM version_members
       WHERE version_id = $1 AND division = 'ERDA' AND staff_kind = 'deputy' AND removed_at IS NULL ORDER BY user_id FOR UPDATE
     ), changed AS (
       UPDATE version_members SET
         division = CASE WHEN $4::boolean THEN division ELSE $5::division END,
         staff_kind = CASE WHEN $4::boolean THEN staff_kind ELSE $6::staff_kind END,
         removed_at = CASE WHEN $4::boolean THEN now() END
       WHERE version_id = $1 AND user_id = $2::uuid AND removed_at IS NULL
         AND ($7::boolean
              OR NOT EXISTS (SELECT FROM deputies WHERE user_id = $2::uuid)
              OR EXISTS (SELECT FROM deputies WHERE user_id <> $2::uuid AND joined_at IS NOT NULL)
              OR (SELECT status FROM versions WHERE id = $1) <> 'open')
       RETURNING user_id
     ), cleared AS (
       DELETE FROM assignments a USING changed, sessions s JOIN rounds r ON r.id = s.round_id
       WHERE $4::boolean AND s.id = a.session_id AND r.version_id = $1 AND s.held_on >= $8::date AND a.tutor_id = changed.user_id
         AND NOT EXISTS (SELECT FROM reports p WHERE (p.session_id, p.tutee_id, p.subject) = (a.session_id, a.tutee_id, a.subject))
     ), logged AS (
       INSERT INTO audit_log (version_id, user_id, action, entity, entity_id, happened_at)
       SELECT $1, $3::uuid, CASE WHEN $4::boolean THEN 'remove_member' ELSE 'change_role' END, 'user', user_id::text, now() FROM changed
     )
     SELECT user_id FROM changed`,
    [versionId, memberId, userId, role === null, role?.division ?? null, role?.staffKind ?? null, staysDeputy, manilaDay(new Date())],
  );
  if (changed.length > 0) return null;
  return isErdaDeputy(member) ? 'last_deputy' : 'missing';
}
