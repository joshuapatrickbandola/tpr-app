import { setDay } from '../../../db/seed/day.ts';
import { OPEN_VERSION, type Database } from '../../../db/seed/seed.ts';

const session7 = async (db: Database) =>
  (
    (await db.query(
      `SELECT s.held_on::text AS day FROM sessions s JOIN rounds r ON r.id = s.round_id JOIN versions v ON v.id = r.version_id WHERE v.name = $1 AND s.number = 7`,
      [OPEN_VERSION],
    )).rows[0] as { day: string }
  ).day;

/** Moves the whole sample so that today is Session 7, and everything written before keeps its distance from it. */
export async function shiftDays(db: Database): Promise<void> {
  const before = await session7(db);
  await setDay(db, 'saturday');
  const days = Math.round((Date.parse(await session7(db)) - Date.parse(before)) / 86_400_000);
  const move = (table: string, columns: string[], type = '') =>
    db.query(`UPDATE ${table} SET ${columns.map((c) => `${c} = (${c} + make_interval(days => $1::int))${type}`).join(', ')}`, [days]);
  await move('versions', ['starts_on', 'ends_on'], '::date');
  await move('versions', ['closed_at']);
  await move('reports', ['opened_at', 'submitted_at', 'received_at']);
  await move('placements', ['created_at']);
  await move('assessments', ['recorded_at']);
  await move('comments', ['created_at', 'resolved_at']);
  await move('join_requests', ['created_at']);
}
