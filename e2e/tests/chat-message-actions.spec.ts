import { expect, test } from '@playwright/test';
import { mockTauriBridge } from './helpers/mockTauri';

test.beforeEach(async ({ page }) => {
  await mockTauriBridge(page);
});

test('message actions reveal on hover and remain visible for gesture input', async ({ page }) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await page.getByRole('button', { name: 'Chat' }).click();

  const chatWindow = page.locator('.chat-window-wrapper');
  const textarea = chatWindow.locator('.composer-controls > textarea:not(.compact-mirror)');
  const firstPaste = Array.from({ length: 5 }, (_, index) => `source ${index + 1}`).join('\n');
  const secondPaste = Array.from({ length: 5 }, (_, index) => `details ${index + 1}`).join('\n');
  await textarea.fill('Summarize these sources');

  for (const paste of [firstPaste, secondPaste]) {
    await textarea.evaluate((element, text) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', text);
      element.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
      );
    }, paste);
  }

  await chatWindow.getByRole('button', { name: 'Send message' }).click();
  await expect(chatWindow.locator('.response-notice')).toBeVisible();

  const userBlock = chatWindow.locator('.user-block').last();
  const userActions = userBlock.locator('.msg-actions');
  await expect(userActions).toBeHidden();
  await userBlock.hover();
  await expect(userActions).toBeVisible();
  await expect(userActions.locator('time')).toHaveText(/\d/);
  await expect(userActions.getByRole('button', { name: 'Edit' })).toBeVisible();
  await userActions.getByRole('button', { name: 'Copy message' }).click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        navigator.clipboard.readText().then((text) => text.replace(/\r\n/g, '\n')),
      ),
    )
    .toBe(`Summarize these sources\n\n${firstPaste}\n${secondPaste}`);

  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
  });
  await page.mouse.move(0, 0);
  await expect(userActions).toBeHidden();
  await page.evaluate(() => {
    document.documentElement.dataset.pointerSource = 'gesture';
    document.querySelector('.user-actions .action-btn')?.setAttribute('data-gesture-hover', '');
  });
  await expect(userActions).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.dataset.pointerSource = 'mouse';
  });

  const assistantBlock = chatWindow.locator('.assistant-msg').last().locator('xpath=..');
  const assistantActions = assistantBlock.locator('.msg-actions');
  await expect(assistantActions).toBeVisible();
  await assistantBlock.hover();
  await expect(assistantActions).toBeVisible();
  await expect(assistantActions.locator('time')).toHaveText(/\d/);
  await expect(assistantActions.getByRole('button', { name: 'Copy response' })).toBeVisible();
  await expect(assistantActions.getByRole('button', { name: 'Retry' })).toBeVisible();
});
