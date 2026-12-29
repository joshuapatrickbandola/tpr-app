import { defineConfig } from 'vitest/config';

// Making the sample sends about 650 reports through the API.
export default defineConfig({ test: { hookTimeout: 90_000, testTimeout: 20_000 } });
