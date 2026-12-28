import { hasStarted, type CommentList, type MyComments, type SendComment, type SyncOutcome } from '@tpr/shared';
import { select, type Database } from './database';
import { listSessions } from './sessions';

type Place = { versionId: number; userId: string };

const TARGET = `CASE c.about
  WHEN 'tutee' THEN t.last_name || ', ' || t.first_name
  WHEN 'tutor' THEN about.full_name
  WHEN 'module' THEN initcap(m.subject::text) || ': ' || m.title
  WHEN 'session' THEN 'Session ' || s.number
  ELSE 'This app' END`;
const FROM = `FROM comments c
  LEFT JOIN tutees t ON t.id = c.tutee_id
  LEFT JOIN users about ON about.id = c.tutor_id
  LEFT JOIN modules m ON m.id = c.module_id
  LEFT JOIN sessions s ON s.id = c.session_id`;

function withTime<T extends { sentAt: string | Date }>(rows: T[]) {
  return rows.map((row) => ({ ...row, sentAt: new Date(row.sentAt).toISOString() }));
}

export async function listMyComments(db: Database, { versionId, userId }: Place): Promise<MyComments> {
  const now = new Date();
  const { sessions, current } = await listSessions(db, versionId, now);
  const [comments, [lists]] = await Promise.all([
    select<MyComments['comments'][number]>(
      db,
      // Only names a tutee this tutor has taught, so sending an ID can't be used to look someone up.
      `SELECT c.id, c.about, c.body, c.created_at AS "sentAt", c.resolved_at IS NOT NULL AS resolved,
              CASE WHEN c.about <> 'tutee' OR EXISTS (
                SELECT FROM assignments a JOIN sessions an ON an.id = a.session_id JOIN rounds ar ON ar.id = an.round_id
                WHERE ar.version_id = $1 AND a.tutor_id = $2 AND a.tutee_id = c.tutee_id
              ) THEN ${TARGET} END AS target
       ${FROM} WHERE c.version_id = $1 AND c.author_id = $2 ORDER BY c.created_at DESC, c.id`,
      [versionId, userId],
    ),
    select<Pick<MyComments['choices'], 'tutee' | 'tutor' | 'module'>>(
      db,
      `SELECT
         (SELECT coalesce(json_agg(json_build_object('id', x.id, 'name', x.last_name || ', ' || x.first_name) ORDER BY x.last_name, x.first_name), '[]')
          FROM (SELECT DISTINCT t.id, t.last_name, t.first_name FROM assignments a JOIN tutees t ON t.id = a.tutee_id
                WHERE a.session_id = $3 AND a.tutor_id = $2) x) AS tutee,
         (SELECT coalesce(json_agg(json_build_object('id', u.id, 'name', u.full_name) ORDER BY u.full_name), '[]')
          FROM version_members v JOIN users u ON u.id = v.user_id
          WHERE v.version_id = $1 AND v.removed_at IS NULL AND u.id <> $2) AS tutor,
         (SELECT coalesce(json_agg(json_build_object('id', m.id, 'name', initcap(m.subject::text) || ': ' || m.title) ORDER BY m.subject, m.number), '[]')
          FROM modules m WHERE m.version_id = $1) AS module`,
      [versionId, userId, current?.id ?? null],
    ),
  ]);
  return {
    comments: withTime(comments),
    choices: { ...lists!, session: sessions.filter((s) => hasStarted(s, now)).map((s) => ({ id: s.id, name: `Session ${s.number}` })) },
  };
}

/**
 * Saves a comment. The tutee doesn't have to be this tutor's any more, so a comment that waited offline isn't lost.
 * `mutationId` is its ID, so a retry can't add it twice.
 */
export async function saveComment(
  db: Database,
  { versionId, userId, mutationId }: Place & { mutationId: string },
  input: SendComment,
  sentAt: Date,
): Promise<SyncOutcome> {
  const target = (about: SendComment['about']) => (input.about === about ? input.targetId : null);
  const rows = await select(
    db,
    `WITH saved AS (
       INSERT INTO comments (id, version_id, author_id, about, tutee_id, tutor_id, module_id, session_id, body, created_at)
       SELECT $1::uuid, $2::int, $3::uuid, $4, $5::uuid, $6::uuid, $7::int, $8::int, $9, $10::timestamptz
       WHERE ($5::uuid IS NULL OR EXISTS (SELECT FROM enrollments WHERE version_id = $2 AND tutee_id = $5::uuid))
         AND ($6::uuid IS NULL OR EXISTS (SELECT FROM version_members WHERE version_id = $2 AND user_id = $6::uuid))
         AND ($7::int IS NULL OR EXISTS (SELECT FROM modules WHERE version_id = $2 AND id = $7::int))
         AND ($8::int IS NULL OR EXISTS (SELECT FROM sessions s JOIN rounds r ON r.id = s.round_id WHERE r.version_id = $2 AND s.id = $8::int))
       RETURNING id
     )
     INSERT INTO mutations (id, user_id, kind, result) SELECT id, $3::uuid, 'comment', '{"status":"saved","version":1}' FROM saved RETURNING id`,
    [mutationId, versionId, userId, input.about, target('tutee'), target('tutor'), target('module'), target('session'), input.body, sentAt.toISOString()],
  );
  return rows.length > 0 ? { status: 'saved', version: 1 } : { status: 'refused', error: 'What this comment is about is not in your version.' };
}

export async function listComments(db: Database, versionId: number): Promise<CommentList> {
  return withTime(
    await select<CommentList[number]>(
      db,
      `SELECT c.id, c.about, c.body, c.created_at AS "sentAt", c.resolved_at IS NOT NULL AS resolved, ${TARGET} AS target,
              author.full_name AS "authorName"
       ${FROM} JOIN users author ON author.id = c.author_id WHERE c.version_id = $1 ORDER BY c.created_at DESC, c.id`,
      [versionId],
    ),
  );
}

/** False when the comment isn't in this version. Doing the same thing twice is fine. */
export async function resolveComment(db: Database, { versionId, userId }: Place, id: string, resolved: boolean): Promise<boolean> {
  const rows = await select(
    db,
    `UPDATE comments SET resolved_at = CASE WHEN $4::boolean THEN coalesce(resolved_at, now()) END,
                         resolved_by = CASE WHEN $4::boolean THEN coalesce(resolved_by, $3::uuid) END
     WHERE id = $1::uuid AND version_id = $2 RETURNING id`,
    [id, versionId, userId, resolved],
  );
  return rows.length > 0;
}
