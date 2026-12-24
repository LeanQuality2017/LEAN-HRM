import { defineConfig } from 'vitest/config'
import path from 'path'

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    globalSetup: ['./tests/vitest.global-setup.ts'],
    setupFiles: ['./tests/vitest.setup.ts'],
    testTimeout: 15000,
    maxWorkers: 2,
    include: ['tests/**/*.{test,spec}.ts'],
  },
  resolve: {
    alias: {
      '@': path.resolve(process.cwd(), './src'),
    },
  },
})

