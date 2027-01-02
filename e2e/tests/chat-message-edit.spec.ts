import { expect, test } from '@playwright/test';
import { mockTauriBridge } from './helpers/mockTauri';

test.beforeEach(async ({ page }) => {
  await mockTauriBridge(page);
});

test('all user messages are editable and composer drafts are preserved', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Chat' }).click();

  const chatWindow = page.locator('.chat-window-wrapper');
  const composer = chatWindow.locator('.composer-controls > textarea:not(.compact-mirror)');
  const savedPaste = Array.from({ length: 5 }, (_, index) => `saved source ${index + 1}`).join(
    '\n',
  );

  async function pasteIntoComposer(text: string) {
    await composer.evaluate((element, value) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', value);
      element.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
      );
    }, text);
  }

  async function sendUserMessage(text: string) {
    await composer.fill(text);
    await chatWindow.getByRole('button', { name: 'Send message' }).click();
    await expect(chatWindow.locator('.response-notice').last()).toBeVisible();
  }

  await sendUserMessage('First turn');
  await composer.fill('Original latest turn');
  await pasteIntoComposer(savedPaste);
  await chatWindow.getByRole('button', { name: 'Send message' }).click();
  await expect(chatWindow.locator('.response-notice').last()).toBeVisible();

  const userBlocks = chatWindow.locator('.user-block');
  await expect(userBlocks).toHaveCount(2);
  await userBlocks.first().hover();
  await expect(userBlocks.first().getByRole('button', { name: 'Edit' })).toHaveCount(1);
  await userBlocks.last().hover();
  await expect(userBlocks.last().getByRole('button', { name: 'Edit' })).toHaveCount(1);

  await composer.fill('Draft to preserve');
  const draftPaste = Array.from({ length: 5 }, (_, index) => `draft source ${index + 1}`).join(
    '\n',
  );
  await pasteIntoComposer(draftPaste);
  await expect(chatWindow.locator('.pasted-preview')).not.toHaveAttribute('title', /.+/);

  const latestUser = userBlocks.last();
  await latestUser.hover();
  await latestUser.getByRole('button', { name: 'Edit' }).click();

  const editor = latestUser.getByRole('textbox', { name: 'Edit message' });
  const saveButton = latestUser.getByRole('button', { name: 'Save' });
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue('Original latest turn');
  await expect(saveButton).toBeDisabled();
  await expect(latestUser.locator('.sent-paste-chip')).toHaveCount(1);
  await expect(latestUser.locator('.msg-actions')).toHaveCount(0);
  await expect(composer).toHaveValue('Draft to preserve');
  await expect(chatWindow.getByText('Pasted · 5 lines').last()).toBeVisible();

  const infoButton = latestUser.getByRole('button', {
    name: 'Later messages will be removed.',
  });
  await infoButton.focus();
  const tooltip = latestUser.getByRole('tooltip');
  await expect(tooltip).toHaveText('Later messages will be removed.');
  const tooltipBounds = await tooltip.boundingBox();
  const feedBounds = await chatWindow.locator('.terminal-feed').boundingBox();
  expect(tooltipBounds).not.toBeNull();
  expect(feedBounds).not.toBeNull();
  expect(tooltipBounds!.x).toBeGreaterThanOrEqual(feedBounds!.x);
  expect(tooltipBounds!.y).toBeGreaterThanOrEqual(feedBounds!.y);
  expect(tooltipBounds!.x + tooltipBounds!.width).toBeLessThanOrEqual(
    feedBounds!.x + feedBounds!.width,
  );
  expect(tooltipBounds!.y + tooltipBounds!.height).toBeLessThanOrEqual(
    feedBounds!.y + feedBounds!.height,
  );

  await editor.fill('Revised latest turn');
  await expect(saveButton).toBeEnabled();
  await saveButton.click();
  await expect(userBlocks).toHaveCount(2);
  await expect(userBlocks.last().locator('.user-text')).toHaveText('Revised latest turn');
  await expect(userBlocks.last().locator('.sent-paste-chip')).toHaveCount(1);
  await expect(chatWindow.locator('.response-notice').last()).toBeVisible();
  await expect(composer).toHaveValue('Draft to preserve');
  await expect(chatWindow.getByText('Pasted · 5 lines').last()).toBeVisible();

  await userBlocks.last().hover();
  await userBlocks.last().getByRole('button', { name: 'Edit' }).click();
  await userBlocks.last().getByRole('textbox', { name: 'Edit message' }).press('Escape');
  await expect(userBlocks.last().locator('.inline-edit-container')).toHaveCount(0);
  await expect(userBlocks.last().locator('.user-text')).toHaveText('Revised latest turn');
  await expect(composer).toHaveValue('Draft to preserve');

  await composer.fill('A new normal message');
  await userBlocks.last().hover();
  await userBlocks.last().getByRole('button', { name: 'Edit' }).click();
  await chatWindow.getByRole('button', { name: 'Send message' }).click();
  await expect(userBlocks).toHaveCount(3);
  await expect(userBlocks.last().locator('.user-text')).toHaveText('A new normal message');
  await expect(userBlocks.nth(1).locator('.user-text')).toHaveText('Revised latest turn');
});

test('editing an earlier message removes later turns and retains its previous version', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Chat' }).click();

  const chatWindow = page.locator('.chat-window-wrapper');
  const composer = chatWindow.locator('.composer-controls > textarea:not(.compact-mirror)');
  const userBlocks = chatWindow.locator('.user-block');

  for (const prompt of ['First question', 'Second question']) {
    await composer.fill(prompt);
    await chatWindow.getByRole('button', { name: 'Send message' }).click();
    await expect(chatWindow.locator('.response-notice').last()).toBeVisible();
  }
  await expect(userBlocks).toHaveCount(2);

  const firstUser = userBlocks.first();
  await firstUser.hover();
  await firstUser.getByRole('button', { name: 'Edit' }).click();
  await firstUser.getByRole('textbox', { name: 'Edit message' }).fill('Revised first question');
  await firstUser.getByRole('button', { name: 'Save' }).click();

  await expect(userBlocks).toHaveCount(1);
  await expect(chatWindow.locator('.assistant-msg')).toHaveCount(1);
  await expect(chatWindow.locator('.response-notice').last()).toBeVisible();
  await expect(firstUser.locator('.user-text')).toHaveText('Revised first question');

  await firstUser.hover();
  await expect(firstUser.locator('.version-count')).toHaveText('2/2');
  await firstUser.getByRole('button', { name: 'Previous version' }).click();
  await expect(firstUser.locator('.user-text')).toHaveText('First question');
  await firstUser.getByRole('button', { name: 'Next version' }).click();
  await expect(firstUser.locator('.user-text')).toHaveText('Revised first question');
});

test('inline editor converts pasted Zawgyi and can restore the original', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Chat' }).click();

  const chatWindow = page.locator('.chat-window-wrapper');
  const composer = chatWindow.locator('.composer-controls > textarea:not(.compact-mirror)');
  await composer.fill('Original prompt');
  await chatWindow.getByRole('button', { name: 'Send message' }).click();
  await expect(chatWindow.locator('.response-notice').last()).toBeVisible();
  await expect(composer).toHaveValue('');

  const latestUser = chatWindow.locator('.user-block').last();
  await latestUser.hover();
  await latestUser.getByRole('button', { name: 'Edit' }).click();
  const editor = latestUser.getByRole('textbox', { name: 'Edit message' });
  await editor.fill('Revised ');
  await editor.evaluate((element) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', 'မဂၤလာပါ');
    element.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
    );
  });

  await expect(editor).toHaveValue('Revised မင်္ဂလာပါ');
  const restore = latestUser.getByRole('button', { name: 'မူရင်းပြန်ထား' });
  await expect(restore).toBeVisible();
  await restore.click();
  await expect(editor).toHaveValue('Revised မဂၤလာပါ');
  await expect(composer).toHaveValue('');
});
