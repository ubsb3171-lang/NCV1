# Testing Guide

This project uses **Vitest** for unit/component tests and **Playwright** for end-to-end (E2E) tests.

## Quick Reference

```bash
# Run all unit tests (single run)
pnpm test

# Run unit tests in watch mode (re-runs on file changes)
pnpm test:watch

# Run unit tests with coverage report
pnpm test:coverage

# Run E2E tests (requires Playwright browsers installed)
pnpm test:e2e
```

## Unit Tests (Vitest)

### Setup

Unit tests use [Vitest](https://vitest.dev/) with:

- **jsdom** as the test environment (provides DOM APIs)
- **@testing-library/svelte** for Svelte component testing
- **@testing-library/jest-dom** for extended DOM matchers (`toBeInTheDocument`, `toHaveTextContent`, etc.)

Configuration: [`vitest.config.ts`](vitest.config.ts)

### Running Tests

```bash
# Run all tests once
pnpm test

# Watch mode — re-runs tests as you edit files
pnpm test:watch

# Run a specific test file
pnpm vitest run src/lib/utils/__tests__/logger.test.ts

# Run tests matching a pattern
pnpm vitest run --reporter=verbose -t "sendMessage"

# Generate coverage report (HTML output in ./coverage/)
pnpm test:coverage
```

### Writing New Tests

#### Conventions

- **Location**: Place test files in `__tests__/` directories adjacent to the source file:
  ```
  src/lib/features/chat/stores/
  ├── chatStore.svelte.ts
  └── __tests__/
      └── chatStore.test.ts
  ```
- **Naming**: Use `*.test.ts` for test files.
- **Imports**: Vitest globals (`describe`, `it`, `expect`, `vi`) are available without imports (configured in `vitest.config.ts`).

#### Mocking

Mock modules using `vi.mock()`:

```typescript
// Mock a module before importing the code under test
vi.mock('$lib/utils/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

// Import AFTER setting up mocks
import { myFunction } from '$lib/myModule';
```

#### Testing Svelte 5 Rune Stores

The stores in this project use Svelte 5 `$state` runes (class-based stores). Test them by importing the singleton and calling methods:

```typescript
import { chatState } from '$lib/features/chat/stores/chatStore.svelte';

it('should add a message', () => {
  chatState.addSystemMessage('Hello');
  expect(chatState.messages).toHaveLength(1);
});
```

## E2E Tests (Playwright)

### Setup

E2E tests use [Playwright](https://playwright.dev/) and run against the Vite dev server.

Configuration: [`playwright.config.ts`](playwright.config.ts)

**First-time setup** — install Playwright browsers:

```bash
npx playwright install --with-deps chromium
```

### Running Tests

```bash
# Run all E2E tests (headless)
pnpm test:e2e

# Run with UI (headed browser)
npx playwright test --headed

# Run a specific test file
npx playwright test e2e/tests/smoke.spec.ts

# Open interactive Playwright UI
npx playwright test --ui

# View the HTML report after a test run
npx playwright show-report
```

### Writing New E2E Tests

#### Conventions

- **Location**: All E2E tests live in `e2e/tests/`
- **Naming**: Use `*.spec.ts`
- **Selectors**: Prefer role-based selectors (`getByRole`, `getByLabel`) over CSS selectors

#### Example

```typescript
import { test, expect } from '@playwright/test';

test('user can open settings', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');

  // Click the settings button
  const settingsButton = page.getByRole('button', { name: 'Settings' });
  await settingsButton.click();

  // Verify settings panel is visible
  const settingsPanel = page.locator('.settings-panel');
  await expect(settingsPanel).toBeVisible();
});
```

### Tauri Binary Testing

The current E2E setup tests against the Vite dev server (SPA mode), which covers all frontend logic. To test the actual Tauri binary with native features (system tray, native menus, keychain access), you would need:

1. **tauri-driver** (WebDriver-based approach)
2. Build the Tauri app first: `pnpm tauri build`
3. Use `tauri-driver` to connect Playwright to the running app

This is not included in the current setup due to complexity. The dev server approach effectively tests all web-layer functionality.

## Troubleshooting

### Common Issues

#### `Cannot find module '$lib/...'` in tests

Ensure `vitest.config.ts` has the correct alias configuration. The `$lib` alias should resolve to `src/lib`.

#### Tests hang or time out

- Check if a mock is missing and the test is making real API calls
- For async tests, ensure `await` is used correctly
- Svelte 5 rune stores with `$state` may need special handling in test environments

#### Playwright tests fail with "page not found"

- Ensure the dev server is running on port 1420
- Check `playwright.config.ts` `webServer` configuration
- If using `pnpm test:e2e`, the dev server starts automatically

#### Coverage report is empty

Run `pnpm test:coverage` and check that source files match the `include` patterns in `vitest.config.ts`.

## CI Integration

Tests run automatically in the CI pipeline (`.github/workflows/ci.yml`):

1. **`lint-and-check` job**: Runs `pnpm test` (Vitest) after type checking
2. **`playwright-e2e` job**: Installs Chromium, runs `pnpm test:e2e`, uploads HTML report as an artifact
3. **`tauri-build` job** (main branch only): Builds the full Tauri application
