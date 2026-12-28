import { defineConfig } from 'vitest/config';

// The first test in a file starts slowly on a busy computer.
export default defineConfig({ test: { globalSetup: '../../db/test/globalSetup.ts', hookTimeout: 30_000, testTimeout: 20_000 } });
