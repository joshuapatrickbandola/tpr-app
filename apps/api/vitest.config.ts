import { defineConfig } from 'vitest/config';

// Every test file starts its own database. More than 4 at once can fill a laptop's memory.
// The first test in a file starts slowly on a busy computer.
export default defineConfig({ test: { maxWorkers: 4, globalSetup: '../../db/test/globalSetup.ts', hookTimeout: 30_000, testTimeout: 20_000 } });
