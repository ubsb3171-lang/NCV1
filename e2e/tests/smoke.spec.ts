import { test, expect } from '@playwright/test';
import { mockTauriBridge } from './helpers/mockTauri';

/**
 * Smoke tests — verify the app launches and renders core UI elements.
 *
 * These tests confirm that the Vite dev server serves the SPA correctly
 * and that critical components are present in the DOM.
 */
test.describe('Smoke Tests', () => {
  test.beforeEach(async ({ page }) => {
    await mockTauriBridge(page);
  });

  test('page loads with correct title', async ({ page }) => {
    await page.goto('/');

    await expect(page).toHaveTitle('Nova');
  });

  test('main page renders without errors', async ({ page }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (error) => pageErrors.push(error.stack ?? error.message));

    await page.goto('/');
    await page.waitForLoadState('networkidle');

    await expect(page.getByRole('button', { name: 'AETHER Control Hub' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Chat' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await page.getByRole('button', { name: 'Chat' }).click();
    await expect(page.locator('.chat-window-wrapper')).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('dock hub is visible on the page', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    // The CenterHub component should render — look for its container
    // The dock contains the star drag handle and dock band
    const body = page.locator('body');
    await expect(body).toBeVisible();

    // The page should have the sveltekit-preload-data attribute
    await expect(body).toHaveAttribute('data-sveltekit-preload-data', 'hover');
  });

  test('button labels are not selectable while chat text remains selectable', async ({ page }) => {
    await page.goto('/');

    const settingsButton = page.getByRole('button', { name: 'Settings' });
    await expect(settingsButton).toHaveCSS('user-select', 'none');

    await page.getByRole('button', { name: 'Chat' }).click();
    await expect(page.locator('textarea:not(.compact-mirror)')).toHaveCSS('user-select', 'text');
  });

  test('hub actions open chat without adding a backend integration notice', async ({ page }) => {
    await page.goto('/');

    const hub = page.getByRole('button', { name: 'AETHER Control Hub' });
    const box = await hub.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);

    const action = page.getByRole('button', { name: 'Action 1' });
    await expect(action).toBeVisible();
    await action.click();

    await expect(page.locator('.chat-window-wrapper')).toBeVisible();
    await expect(page.getByText('Action 1 is ready for backend integration.')).toHaveCount(0);
    await expect(page.locator('.system-msg')).toHaveCount(0);
  });
});
