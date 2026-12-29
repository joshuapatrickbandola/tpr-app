import { defineConfig } from 'vitest/config';

// Not part of "npm test". It fills one big temporary database, so it runs alone.
export default defineConfig({ test: { include: ['speed/*.speed.ts'], maxWorkers: 1, globalSetup: '../../db/test/globalSetup.ts', testTimeout: 180_000, hookTimeout: 180_000 } });
