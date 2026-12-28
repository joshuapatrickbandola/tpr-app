import pg from 'pg';
import { setRole } from './role.ts';
import { seed } from './seed.ts';

const [command, role = ''] = process.argv.slice(2);
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });

try {
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL in apps/api/.dev.vars first.');
  await client.connect();
  if (command === 'seed') {
    await seed(client);
    console.log('Sample data added.');
  } else if (command === 'role') {
    await setRole(client, process.env.MY_EMAIL ?? '', role);
    console.log(`Your test role is now: ${role}`);
  } else {
    throw new Error('Use "seed" or "role".');
  }
} catch (error) {
  // The message only, because connection errors can carry the database password.
  console.error(error instanceof Error ? error.message : 'Something went wrong.');
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
