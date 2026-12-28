import { STAFF } from './people.ts';
import { OPEN_VERSION, type Database } from './seed.ts';

/** How many days ago Session 7 was, for each pretend day. */
const DAYS_AGO: Record<string, number> = { friday: -1, saturday: 0, monday: 2, tuesday: 3 };
export const DAY_NAMES = Object.keys(DAYS_AGO);

/**
 * For testing with sample data only: moves the sample sessions so today counts as this day of Session 7.
 * Sessions stay a week apart. On "tuesday", Session 8 becomes the current one.
 */
export async function setDay(db: Database, name: string): Promise<void> {
  const daysAgo = DAYS_AGO[name];
  if (daysAgo === undefined) throw new Error(`Choose one of: ${DAY_NAMES.join(', ')}`);
  const { rows } = await db.query(
    `SELECT r.id FROM rounds r JOIN versions v ON v.id = r.version_id
     WHERE v.name = $1 AND EXISTS (SELECT FROM users WHERE id = $2 AND email = $3)`,
    [OPEN_VERSION, STAFF[0]!.id, STAFF[0]!.email],
  );
  const round = rows[0] as { id: number } | undefined;
  if (!round) throw new Error('This only works on the sample data. Run npm run db:seed first.');

  // Two steps, because two sessions can't share a date even for a moment. The far date is never kept.
  await db.query('BEGIN');
  try {
    await db.query(`UPDATE sessions SET held_on = held_on + 100000 WHERE round_id = $1`, [round.id]);
    await db.query(
      `UPDATE sessions s SET held_on = d.day,
              due_at = ((d.day + 1)::timestamp AT TIME ZONE 'Asia/Manila') - interval '1 millisecond',
              extended_until = ((d.day + 3)::timestamp AT TIME ZONE 'Asia/Manila') - interval '1 millisecond'
       FROM (SELECT id, (now() AT TIME ZONE 'Asia/Manila')::date - $2::int + (number - 7) * 7 AS day
             FROM sessions WHERE round_id = $1) d
       WHERE d.id = s.id`,
      [round.id, daysAgo],
    );
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}
