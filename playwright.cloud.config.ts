import { defineConfig } from '@playwright/test'
import base from './playwright.config'

// The Cloudflare version. Run `npm run build:cloud` first.
const PORT = process.env.PORT ?? '4180'
const url = `http://localhost:${PORT}/`
export default defineConfig({
  ...base, testDir: 'e2e/cloud', testIgnore: [],
  use: { ...base.use, baseURL: url },
  webServer: { command: 'node e2e/cloud.mjs', url, env: { PORT }, reuseExistingServer: false },
})
