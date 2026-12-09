import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const resolve = (path: string) => fileURLToPath(new URL(path, import.meta.url))
const nodeTests = [
  'src/worker/lib/request.test.ts',
  'src/client/demo/backend.test.ts',
  'src/worker/lib/obsidian-import.test.ts',
  'tests/attachment-references.test.ts',
  'tests/auth-password.test.ts',
  'tests/backup-retention.test.ts',
  'tests/export-lease.test.ts',
  'tests/note-content-limit.test.ts',
  'tests/oauth-request.test.ts',
]

export default defineConfig({
  resolve: {
    alias: {
      '@': resolve('./src/client'),
      '@shared': resolve('./src/shared'),
    },
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'jsdom',
          environment: 'jsdom',
          include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
          exclude: nodeTests,
        },
      },
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          include: nodeTests,
        },
      },
    ],
  },
})
