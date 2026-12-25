import { defineConfig } from '@playwright/test'

// Set PORT to run several shards side by side.
const PORT = process.env.PORT ?? '4179'
const url = `http://localhost:${PORT}/disc-putt-score/`

export default defineConfig({
  testDir: 'e2e',
  testIgnore: 'cloud/**',
  fullyParallel: true,
  timeout: 40_000,
  expect: { timeout: 5_000 },
  reporter: 'list',
  use: { baseURL: url, viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true, colorScheme: 'dark' },
  // Run `npm run build` first: these tests exercise the real production files.
  webServer: { command: 'node e2e/serve.mjs', url, env: { PORT }, reuseExistingServer: false },
})
