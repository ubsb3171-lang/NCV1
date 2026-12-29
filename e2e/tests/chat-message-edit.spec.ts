import { expect, test } from '@playwright/test';
import { mockTauriBridge } from './helpers/mockTauri';

test.beforeEach(async ({ page }) => {
  await mockTauriBridge(page);
});

test('only the last user turn is editable and editing can be sent or cancelled', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Chat' }).click();

  const chatWindow = page.locator('.chat-window-wrapper');
  const textarea = chatWindow.locator('.composer-controls > textarea:not(.compact-mirror)');
  const savedPaste = Array.from({ length: 5 }, (_, index) => `saved source ${index + 1}`).join(
    '\n',
  );

  async function pasteIntoComposer(text: string) {
    await textarea.evaluate((element, value) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', value);
      element.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
      );
    }, text);
  }

  await textarea.fill('First turn');
  await pasteIntoComposer(savedPaste);
  await chatWindow.getByRole('button', { name: 'Send message' }).click();
  await expect(chatWindow.locator('.response-notice').last()).toBeVisible();

  await textarea.fill('Original latest turn');
  await pasteIntoComposer(savedPaste);
  await chatWindow.getByRole('button', { name: 'Send message' }).click();
  await expect(chatWindow.locator('.response-notice').last()).toBeVisible();

  const userBlocks = chatWindow.locator('.user-block');
  await expect(userBlocks).toHaveCount(2);
  await expect(userBlocks.first().getByRole('button', { name: 'Edit' })).toHaveCount(0);
  await expect(userBlocks.last().getByRole('button', { name: 'Edit' })).toHaveCount(1);

  await textarea.fill('Draft to preserve');
  const draftPaste = Array.from({ length: 5 }, (_, index) => `draft source ${index + 1}`).join(
    '\n',
  );
  await pasteIntoComposer(draftPaste);

  const latestUser = userBlocks.last();
  await latestUser.hover();
  await latestUser.getByRole('button', { name: 'Edit' }).click();
  await expect(chatWindow.getByText('Editing message')).toBeVisible();
  await expect(textarea).toHaveValue('Original latest turn');
  await expect(chatWindow.getByText('Pasted · 5 lines')).toBeVisible();

  await textarea.fill('Revised latest turn');
  await chatWindow.getByRole('button', { name: 'Update message' }).click();
  await expect(userBlocks).toHaveCount(2);
  await expect(userBlocks.last().locator('.user-text')).toHaveText('Revised latest turn');
  await expect(userBlocks.last().locator('.sent-paste-chip')).toHaveCount(1);
  await expect(chatWindow.locator('.response-notice').last()).toBeVisible();

  await textarea.fill('Draft to keep on cancel');
  await pasteIntoComposer(draftPaste);
  await userBlocks.last().hover();
  await userBlocks.last().getByRole('button', { name: 'Edit' }).click();
  await chatWindow.getByRole('button', { name: 'Cancel edit' }).click();

  await expect(textarea).toHaveValue('Draft to keep on cancel');
  await expect(chatWindow.getByText('Pasted · 5 lines')).toBeVisible();
  await expect(userBlocks).toHaveCount(2);
  await expect(userBlocks.last().locator('.user-text')).toHaveText('Revised latest turn');
});
