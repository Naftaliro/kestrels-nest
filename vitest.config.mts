import { defineConfig } from 'vitest/config'

// Separate from vite.config.mts, whose electron plugin would build and start the app
// every time the tests run
export default defineConfig({
  test: {
    include: ['shared/**/*.test.ts', 'core/**/*.test.ts', 'games/**/*.test.ts'],
    environment: 'node',
  },
})
