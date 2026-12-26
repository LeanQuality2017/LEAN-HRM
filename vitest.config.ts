import { defineConfig } from 'vitest/config'
import path from 'path'

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    globalSetup: ['./tests/vitest.global-setup.ts'],
    setupFiles: ['./tests/vitest.setup.ts'],
    testTimeout: 15000,
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['tests/**/*.{test,spec}.ts'],
          exclude: ['tests/integration/**'],
          maxWorkers: 4,
        },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          include: ['tests/integration/**/*.test.ts'],
          // Integration suites share a single PostgreSQL test DB (unihr_test) and include
          // global-invariant tests (e.g. last-active SUPER_ADMIN); serialize across files
          // while preserving intra-file Promise.all transaction concurrency tests.
          fileParallelism: false,
        },
      },
    ],
  },
  resolve: {
    alias: {
      '@': path.resolve(process.cwd(), './src'),
    },
  },
})

