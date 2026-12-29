import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import pg from 'pg';
import { getPlatformProxy } from 'wrangler';
import type { Bucket } from '../backup/files.ts';
import { missingMigrations, whyNotReal } from './check.ts';

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** Makes sure .live.vars points at the real copy, and with "all", that it is ready to put online. It only looks. */
async function check(all: boolean): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Set DATABASE_URL in apps/api/.live.vars first.');
  const testVars = at('../../apps/api/.dev.vars');
  const testUrl = existsSync(testVars) ? parseEnv(readFileSync(testVars, 'utf8')).DATABASE_URL : undefined;

  const db = new pg.Client({ connectionString: url });
  try {
    await db.connect();
    const problem = await whyNotReal(db, url, testUrl);
    if (problem) throw new Error(problem);
    console.log('This is not the test database.');
    if (!all) return;
    const missing = await missingMigrations(db, readdirSync(at('../migrations/')));
    if (missing.length > 0) throw new Error(`Run npm run live:migrate first. It still needs: ${missing.join(', ')}`);
    console.log('Its tables are up to date.');
  } finally {
    await db.end().catch(() => {});
  }

  const { env, dispose } = await getPlatformProxy<{ FILES: Bucket }>({ configPath: at('../../apps/api/wrangler.jsonc'), environment: 'live', envFiles: [], persist: false });
  try {
    await env.FILES.head('check').catch(() => {
      throw new Error("Couldn't open the tpr-live-files bucket. Create it in Cloudflare, or run npx wrangler login.");
    });
    console.log('Its file storage works.');
  } finally {
    await dispose();
  }
}

try {
  await check(process.argv[2] === 'all');
} catch (error) {
  // The message only, because connection errors can carry the database password.
  console.error(error instanceof Error ? error.message : 'Something went wrong.');
  process.exitCode = 1;
}
