import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  // Components render with React's automatic JSX runtime, as in Next.js (tests/unit/page-layout.test.ts renders some).
  esbuild: { jsx: 'automatic' },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
    setupFiles: ['tests/helpers/isolate-data.ts'],
    // One temporary folder per run, removed at the end (tests/helpers/run-tmp.ts).
    globalSetup: ['tests/helpers/run-tmp.ts'],
    testTimeout: 20000,
    pool: 'forks',
  },
});
