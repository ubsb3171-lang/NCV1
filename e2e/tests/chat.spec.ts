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

    // Click the SEND button
    const sendButton = chatWindow.getByRole('button', { name: 'SEND' });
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
});
