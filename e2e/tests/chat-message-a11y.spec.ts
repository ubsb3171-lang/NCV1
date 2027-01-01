import { expect, test } from '@playwright/test';
import { mockTauriBridge } from './helpers/mockTauri';

test.beforeEach(async ({ page }) => {
  await mockTauriBridge(page);
});

test('message roles stay available to screen readers without visible labels', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Chat' }).click();

  const chatWindow = page.locator('.chat-window-wrapper');
  const textarea = chatWindow.locator('.composer-controls > textarea:not(.compact-mirror)');
  await textarea.fill('Readable message styles');
  await textarea.press('Enter');

  const userBlock = chatWindow.locator('.user-block').last();
  await expect(userBlock.locator('.user-text')).toHaveText('Readable message styles');
  await expect(userBlock.locator('.label')).toHaveCount(0);
  await expect(userBlock.locator('.sr-only')).toHaveText('Your message');

  await expect(chatWindow.locator('.assistant-msg').last()).toBeVisible();
  const assistant = chatWindow.locator('.assistant-msg .markdown-body').last();
  await expect(assistant).toHaveCSS('font-size', '14.4px');
  await expect(assistant).toHaveCSS('color', 'rgb(230, 244, 248)');
  await expect(chatWindow.locator('.assistant-msg')).toHaveCSS(
    'border-left-color',
    'rgba(0, 243, 255, 0.3)',
  );
  await expect(userBlock.locator('.action-btn').first()).toHaveCSS('font-size', '12px');
});
