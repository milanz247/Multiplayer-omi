import { defineConfig } from 'playwright/test'
export default defineConfig({
  testDir: './tests/browser', timeout: 180_000, workers: 1,
  use: { baseURL: process.env.OMI_E2E_URL || 'http://127.0.0.1:8080', trace: 'off' },
})
