import { neon } from '@neondatabase/serverless';

/** Both the real database and the in-memory one used in tests fit this. */
export interface Database {
  query(sql: string, params?: unknown[]): Promise<{ rows: unknown[] }>;
}

/** Each query is its own HTTP request, so a change that must be all-or-nothing has to be one statement. */
export function connectToNeon(url: string): Database {
  const sql = neon(url, { fullResults: true });
  return { query: (text, params) => sql.query(text, params) };
}

export async function select<Row>(db: Database, sql: string, params: unknown[] = []): Promise<Row[]> {
  return (await db.query(sql, params)).rows as Row[];
}
