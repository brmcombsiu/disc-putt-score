import { defineConfig } from 'vitest/config'

const setupFiles = ['tests/setup.ts']
// This one measures delays, so it runs by itself after the rest: sharing the CPU makes the server look slow.
const load = 'tests/cloud/load.test.ts'
export default defineConfig({
  test: {
    projects: [
      { test: { name: 'main', include: ['tests/**/*.test.{ts,tsx}'], exclude: [load], setupFiles, sequence: { groupOrder: 0 } } },
      { test: { name: 'load', include: [load], setupFiles, sequence: { groupOrder: 1 } } },
    ],
  },
})
