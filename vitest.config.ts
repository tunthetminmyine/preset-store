import { defineConfig } from 'vitest/config';

// Tests run in Node. Worker tests get a real local D1 database from Wrangler (see tests/helpers/env.ts).
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
