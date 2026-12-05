import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright configuration for Nova E2E tests.
 *
 * Tests run against the Vite dev server (SPA mode).
 * For full Tauri binary testing, tauri-driver would be needed
 * (not included in this config — see TESTING.md for details).
 */
export default defineConfig({
  testDir: './e2e/tests',

  // Maximum time a single test can run
  timeout: 30_000,

  // Assertion timeout
  expect: {
    timeout: 5_000,
  },

  // Run tests sequentially in CI for stability
  fullyParallel: !process.env.CI,

  // Fail the build on CI if test.only is left in source
  forbidOnly: !!process.env.CI,

  // Retry once on CI for flake tolerance
  retries: process.env.CI ? 1 : 0,

  // Reporter configuration
  reporter: process.env.CI ? 'github' : 'html',

  use: {
    // Base URL for page.goto('/')
    baseURL: 'http://localhost:1420',

    // Capture screenshot on failure
    screenshot: 'only-on-failure',

    // Record video on first retry only (saves disk in local dev)
    video: 'on-first-retry',

    // Collect trace on failure for debugging
    trace: 'on-first-retry',
  },

  // Single Chromium project (Tauri WebView is Chromium-based)
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],

  // Start the Vite dev server before running tests
  webServer: {
    command: 'pnpm dev',
    url: 'http://localhost:1420',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
