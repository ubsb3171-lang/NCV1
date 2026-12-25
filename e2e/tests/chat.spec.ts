import { test, expect } from '@playwright/test';
import { mockTauriBridge } from './helpers/mockTauri';

/**
 * Chat feature E2E tests.
 *
 * Tests the user flow of opening the chat panel, typing a message,
 * and verifying it appears in the message list.
 *
 * Note: These tests run against the Vite dev server, not the Tauri binary.
 * The Gemini API is not mocked — the test verifies the user message appears
 * in the UI but does not wait for an AI response (which requires a valid API key).
 */
test.describe('Chat Feature', () => {
  test.beforeEach(async ({ page }) => {
    await mockTauriBridge(page);
  });

  test('user can open chat, type a message, and see it in the feed', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    // The chat window should NOT be visible initially
    const chatWindow = page.locator('.chat-window-wrapper');
    await expect(chatWindow).not.toBeVisible();

    // Click the Chat button in the dock (has aria-label="Chat")
    const chatButton = page.getByRole('button', { name: 'Chat' });
    await chatButton.click();

    // The chat window should now be visible
    await expect(chatWindow).toBeVisible();

    // Type a message into the chat textarea
    const textarea = chatWindow.locator('textarea');
    await expect(textarea).toBeVisible();
    await textarea.fill('Hello Nova');

    // Verify the textarea has the message
    await expect(textarea).toHaveValue('Hello Nova');

    // Click the send arrow
    const sendButton = chatWindow.getByRole('button', { name: 'Send message' });
    const attachButton = chatWindow.getByRole('button', { name: 'Attach file' });
    await expect(sendButton).toHaveText('');
    await expect(sendButton).toHaveCSS('width', '32px');
    await expect(attachButton).toHaveCSS('border-top-width', '0px');
    await expect(attachButton).toHaveCSS('width', '30px');
    const attachIconSize = await attachButton.locator('svg').evaluate((icon) => ({
      width: getComputedStyle(icon).width,
      height: getComputedStyle(icon).height,
    }));
    await expect(sendButton.locator('svg')).toHaveCSS('width', attachIconSize.width);
    await expect(sendButton.locator('svg')).toHaveCSS('height', attachIconSize.height);
    await expect(sendButton).toHaveCSS(
      'color',
      await attachButton.evaluate((button) => getComputedStyle(button).color),
    );
    await expect(sendButton).toHaveCSS('border-top-color', 'rgb(0, 243, 255)');
    await sendButton.click();

    // The user message should appear in the chat feed
    // Chat messages are rendered inside the chat-feed area
    const userMessage = chatWindow.locator('.user-msg');
    await expect(userMessage.first()).toBeVisible({ timeout: 5000 });
    await expect(userMessage.first()).toContainText('Hello Nova');

    // The textarea should be cleared after sending
    await expect(textarea).toHaveValue('');
  });

  test('chat window can be closed', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    // Open chat
    const chatButton = page.getByRole('button', { name: 'Chat' });
    await chatButton.click();

    const chatWindow = page.locator('.chat-window-wrapper');
    await expect(chatWindow).toBeVisible();

    // The dock Chat toggle closes the panel.
    await page.getByRole('button', { name: 'Chat' }).click();

    // Chat window should no longer be visible
    await expect(chatWindow).not.toBeVisible();
  });

  test('long pasted text can be edited or removed from the composer', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Chat' }).click();

    const chatWindow = page.locator('.chat-window-wrapper');
    const textarea = chatWindow.locator('textarea').first();
    const pastedText = Array.from({ length: 8 }, (_, index) => `Line ${index + 1}`).join('\n');

    const shortPasteWasPrevented = await textarea.evaluate((element) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', 'Short paste');
      const event = new ClipboardEvent('paste', {
        clipboardData,
        bubbles: true,
        cancelable: true,
      });
      element.dispatchEvent(event);
      return event.defaultPrevented;
    });
    expect(shortPasteWasPrevented).toBe(false);
    await expect(chatWindow.getByText(/^Pasted ·/)).toHaveCount(0);

    async function pasteLongText() {
      await textarea.evaluate((element, text) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData('text/plain', text);
        element.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
        );
      }, pastedText);
    }

    await pasteLongText();

    await expect(chatWindow.getByText('Pasted · 8 lines')).toBeVisible();
    await expect(textarea).toHaveValue('');

    await chatWindow.getByRole('button', { name: 'Remove pasted text' }).click();
    await expect(chatWindow.getByText('Pasted · 8 lines')).toHaveCount(0);

    await pasteLongText();
    await chatWindow.getByRole('button', { name: 'Edit pasted text' }).click();
    const pasteEditor = chatWindow.getByRole('textbox', { name: 'Edit pasted text' });
    await expect(pasteEditor).toHaveValue(pastedText);
    await pasteEditor.fill('Updated pasted content');
    await chatWindow.getByRole('button', { name: 'Done editing pasted text' }).click();
    await expect(chatWindow.getByText('Updated pasted content')).toBeVisible();

    await chatWindow.getByRole('button', { name: 'Send message' }).click();
    const sentMessage = chatWindow.locator('.user-msg').last();
    await expect(sentMessage).toContainText('Updated pasted content');
  });

  test('composer expands after Enter and reveals send beside the microphone', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Chat' }).click();

    const chatWindow = page.locator('.chat-window-wrapper');
    const composer = chatWindow.locator('.composer');
    const textarea = chatWindow.locator('.composer-controls > textarea');
    const mic = chatWindow.getByRole('button', { name: 'Voice input (coming soon)' });

    expect((await composer.boundingBox())?.height).toBe(54);
    await expect(mic).toBeVisible();
    await expect(mic).toBeDisabled();
    await expect(chatWindow.getByRole('button', { name: 'Send message' })).toHaveCount(0);
    await expect(textarea).toHaveCSS(
      'font-family',
      await chatWindow
        .locator('.chat-window-inner')
        .evaluate((element) => getComputedStyle(element).fontFamily),
    );
    const micXWhenEmpty = (await mic.boundingBox())!.x;

    await textarea.fill('First line');
    const sendButton = chatWindow.getByRole('button', { name: 'Send message' });
    await expect(sendButton).toBeVisible();
    expect((await mic.boundingBox())!.x).toBeLessThan(micXWhenEmpty);

    await textarea.press('Enter');
    await expect(textarea).toHaveValue('First line\n');
    await expect.poll(async () => (await composer.boundingBox())?.height).toBe(126);
  });
});
