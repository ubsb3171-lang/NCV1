import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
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
    const textarea = chatWindow.locator('textarea:not(.compact-mirror)');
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

  test('focuses Chat input when opened and keeps focus there after a reply', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Chat' }).click();

    const chatWindow = page.locator('.chat-window-wrapper');
    const textarea = chatWindow.locator('.composer-controls > textarea:not(.compact-mirror)');
    await expect(textarea).toBeFocused();
    await expect(textarea).toHaveAttribute('placeholder', 'Write a message...');
    await expect(chatWindow.locator('.char-count')).toHaveCount(0);
    await textarea.fill('Focus after reply');
    await textarea.press('Enter');

    await expect(chatWindow.locator('.response-notice')).toBeVisible();
    await expect(textarea).toBeFocused();
  });

  test('disabled attach and mic placeholders do not highlight on hover', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Chat' }).click();

    const chatWindow = page.locator('.chat-window-wrapper');
    const attach = chatWindow.getByRole('button', { name: 'Attach file' });
    const mic = chatWindow.getByRole('button', { name: 'Voice input (coming soon)' });

    for (const button of [attach, mic]) {
      await expect(button).toBeDisabled();
      const base = await button.evaluate((element) => ({
        color: getComputedStyle(element).color,
        background: getComputedStyle(element).backgroundColor,
      }));
      await button.hover();
      await expect
        .poll(() =>
          button.evaluate((element) => ({
            color: getComputedStyle(element).color,
            background: getComputedStyle(element).backgroundColor,
          })),
        )
        .toEqual(base);
    }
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

  test('chat back face shows Memory and the visible flip button returns to the front', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Chat' }).click();
    const chatWindow = page.locator('.chat-window-wrapper');
    const front = chatWindow.locator('.front-face');
    const back = chatWindow.locator('.back-face');

    await front.getByRole('button', { name: 'Toggle view' }).click();
    await expect(front).toHaveAttribute('inert', '');
    await expect(back).not.toHaveAttribute('inert', '');
    await expect(back.getByRole('button', { name: 'Memory' })).toBeVisible();
    await expect(back.locator('.back-face-content svg')).toHaveCount(0);
    await back.getByRole('button', { name: 'Toggle view' }).click();
    await expect(front).not.toHaveAttribute('inert', '');
    await expect(back).toHaveAttribute('inert', '');
    await expect(front.getByRole('button', { name: 'Toggle view' })).toBeVisible();
  });

  test('long pasted text can be edited or removed from the composer', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Chat' }).click();

    const chatWindow = page.locator('.chat-window-wrapper');
    const textarea = chatWindow.locator('textarea:not(.compact-mirror)').first();
    const pastedText = Array.from({ length: 8 }, (_, index) => `Line ${index + 1}`).join('\n');
    await textarea.fill('Existing draft');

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
    expect(shortPasteWasPrevented).toBe(true);
    await expect(chatWindow.getByText(/^Pasted ·/)).toHaveCount(0);
    await expect(textarea).toHaveValue('Existing draftShort paste');
    await textarea.fill('Existing draft');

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
    await expect(textarea).toHaveValue('Existing draft');

    await chatWindow.locator('.pasted-attachment').hover();
    await chatWindow.getByRole('button', { name: 'Remove pasted text' }).click();
    await expect(chatWindow.getByText('Pasted · 8 lines')).toHaveCount(0);

    await pasteLongText();
    await chatWindow.locator('.pasted-attachment').hover();
    await chatWindow.getByRole('button', { name: 'Edit pasted text' }).click();
    await expect(chatWindow.getByText('Pasted · 8 lines')).toHaveCount(0);
    await expect(textarea).toHaveValue(pastedText);

    await textarea.press('Control+z');
    await expect(chatWindow.getByText('Pasted · 8 lines')).toBeVisible();
    await expect(textarea).toHaveValue('Existing draft');

    await chatWindow.locator('.pasted-attachment').hover();
    await chatWindow.getByRole('button', { name: 'Edit pasted text' }).click();
    await textarea.fill('Updated pasted content');
    await expect(textarea).toHaveValue('Updated pasted content');

    await chatWindow.getByRole('button', { name: 'Send message' }).click();
    const sentMessage = chatWindow.locator('.user-msg').last();
    await expect(sentMessage).toContainText('Updated pasted content');
  });

  test('paste cards stay compact and scroll horizontally with wheel input', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Chat' }).click();

    const chatWindow = page.locator('.chat-window-wrapper');
    const textarea = chatWindow.locator('textarea:not(.compact-mirror)').first();
    const pastedText = Array.from({ length: 40 }, (_, index) => `Line ${index + 1}`).join('\n');

    for (let index = 0; index < 3; index += 1) {
      await textarea.evaluate((element, text) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData('text/plain', text);
        element.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
        );
      }, pastedText);
    }

    const attachments = chatWindow.locator('.pasted-attachment');
    await expect(attachments).toHaveCount(3);
    await expect(chatWindow.getByText('Pasted · 40 lines')).toHaveCount(3);

    const metrics = await chatWindow.locator('.pasted-attachments').evaluate((element) => {
      const cards = Array.from(element.querySelectorAll<HTMLElement>('.pasted-attachment'));
      return {
        clientWidth: element.clientWidth,
        scrollWidth: element.scrollWidth,
        cardWidths: cards.map((card) => card.getBoundingClientRect().width),
        cardPositions: cards.map((card) => card.getBoundingClientRect().left),
      };
    });

    expect(metrics.scrollWidth).toBeGreaterThan(metrics.clientWidth);
    expect(metrics.cardWidths.every((width) => Math.abs(width - 150) < 1)).toBe(true);
    expect(metrics.cardPositions[1]).toBeGreaterThan(metrics.cardPositions[0]);
    expect(metrics.cardPositions[2]).toBeGreaterThan(metrics.cardPositions[1]);

    await expect(chatWindow.getByRole('button', { name: 'Edit pasted text' }).first()).toBeHidden();
    await attachments.nth(1).hover();
    await expect(
      chatWindow.getByRole('button', { name: 'Edit pasted text' }).first(),
    ).toBeVisible();
    await attachments.nth(0).evaluate((element) => {
      element.dispatchEvent(
        new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true }),
      );
    });
    await expect
      .poll(() =>
        chatWindow.locator('.pasted-attachments').evaluate((element) => element.scrollLeft),
      )
      .toBeGreaterThan(0);

    await page.evaluate(() => {
      document.documentElement.dataset.pointerSource = 'gesture';
    });
    await expect(
      chatWindow.getByRole('button', { name: 'Remove pasted text' }).first(),
    ).toBeVisible();
  });

  test('pasted content opens in a contained read-only preview and Esc closes it', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Chat' }).click();

    const chatWindow = page.locator('.chat-window-wrapper');
    const textarea = chatWindow.locator('.composer-controls > textarea:not(.compact-mirror)');
    const pastedText = Array.from({ length: 1000 }, (_, index) => `Line ${index + 1}`).join('\n');
    await textarea.evaluate((element, text) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', text);
      element.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
      );
    }, pastedText);

    await chatWindow.getByRole('button', { name: 'View pasted content' }).click();
    const dialog = chatWindow.getByRole('dialog', { name: 'Pasted content' });
    await expect(dialog).toBeVisible();
    const metaText = await dialog
      .locator('.pasted-content-header p')
      .evaluate((element) => element.textContent?.replace(/\s+/g, ' ').trim());
    expect(metaText).toMatch(
      /^\d+\.\d kB • 1,000 lines • Formatting may be inconsistent from source$/,
    );
    await expect(dialog.locator('pre')).toHaveText(pastedText);
    await expect(dialog.locator('textarea')).toHaveCount(0);
    await expect(dialog.locator('pre')).toHaveCSS('overflow-y', 'auto');
    await expect(dialog).toHaveAttribute('tabindex', '-1');
    await expect(dialog.locator('pre')).toHaveAttribute('tabindex', '0');
    await expect(dialog.locator('[contenteditable]')).toHaveCount(0);

    const feed = chatWindow.locator('.terminal-feed');
    const pre = dialog.locator('pre');
    const beforeWheel = await feed.evaluate((element) => element.scrollTop);
    const preBox = await pre.boundingBox();
    expect(preBox).not.toBeNull();
    await page.mouse.move(preBox!.x + preBox!.width / 2, preBox!.y + preBox!.height / 2);
    await page.mouse.wheel(0, 300);
    await expect.poll(() => pre.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    expect(await feed.evaluate((element) => element.scrollTop)).toBe(beforeWheel);
    await pre.click();
    await expect(pre).toBeFocused();

    const windowBox = await chatWindow.boundingBox();
    const dialogBox = await dialog.boundingBox();
    expect(windowBox).not.toBeNull();
    expect(dialogBox).not.toBeNull();
    expect(dialogBox!.x).toBeGreaterThanOrEqual(windowBox!.x);
    expect(dialogBox!.y).toBeGreaterThanOrEqual(windowBox!.y);
    expect(dialogBox!.x + dialogBox!.width).toBeLessThanOrEqual(windowBox!.x + windowBox!.width);
    expect(dialogBox!.y + dialogBox!.height).toBeLessThanOrEqual(windowBox!.y + windowBox!.height);

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(chatWindow).toBeVisible();

    await chatWindow.getByRole('button', { name: 'View pasted content' }).click();
    await chatWindow.getByRole('button', { name: 'Close pasted content' }).last().click();
    await expect(dialog).toHaveCount(0);
  });

  test('sent pastes render as scrollable chips above a typed message bubble', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Chat' }).click();

    const chatWindow = page.locator('.chat-window-wrapper');
    const textarea = chatWindow.locator('.composer-controls > textarea:not(.compact-mirror)');
    const pastedText = Array.from({ length: 5 }, (_, index) => `Source line ${index + 1}`).join(
      '\n',
    );
    await textarea.fill('Question');

    for (let index = 0; index < 5; index += 1) {
      await textarea.evaluate((element, text) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData('text/plain', text);
        element.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
        );
      }, pastedText);
    }

    await chatWindow.getByRole('button', { name: 'Send message' }).click();
    const userBlock = chatWindow.locator('.user-block').last();
    const chips = userBlock.locator('.sent-paste-chip');
    await expect(chips).toHaveCount(5);
    await expect(userBlock.locator('.user-text')).toHaveText('Question');

    const layout = await userBlock.evaluate((block) => {
      const chipList = block.querySelector('.sent-paste-list');
      const bubble = block.querySelector('.user-msg');
      return {
        chipsBeforeBubble: Boolean(
          chipList &&
          bubble &&
          chipList.compareDocumentPosition(bubble) & Node.DOCUMENT_POSITION_FOLLOWING,
        ),
        overflowsHorizontally: Boolean(chipList && chipList.scrollWidth > chipList.clientWidth),
        bubbleTextAlign: bubble ? getComputedStyle(bubble).textAlign : '',
        bubbleMaxWidth: bubble ? getComputedStyle(bubble).maxWidth : '',
      };
    });
    expect(layout.chipsBeforeBubble).toBe(true);
    expect(layout.overflowsHorizontally).toBe(true);
    expect(layout.bubbleTextAlign).toBe('left');
    expect(layout.bubbleMaxWidth).toBe('85%');

    await chips.first().click();
    await expect(chatWindow.getByRole('dialog')).toContainText(pastedText);
  });

  test('sent paste preview copies and downloads a text file', async ({ page }) => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/');
    await page.getByRole('button', { name: 'Chat' }).click();

    const chatWindow = page.locator('.chat-window-wrapper');
    const textarea = chatWindow.locator('.composer-controls > textarea:not(.compact-mirror)');
    const pastedText = Array.from({ length: 5 }, (_, index) => `source line ${index + 1}`).join(
      '\n',
    );
    await textarea.evaluate((element, text) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', text);
      element.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
      );
    }, pastedText);
    await chatWindow.getByRole('button', { name: 'Send message' }).click();
    await chatWindow.getByRole('button', { name: 'Open pasted text 1' }).click();

    const dialog = chatWindow.getByRole('dialog', { name: 'Pasted content' });
    await expect(dialog).toContainText(pastedText);
    await dialog.getByRole('button', { name: 'Copy' }).click();
    await expect
      .poll(() =>
        page.evaluate(() =>
          navigator.clipboard.readText().then((text) => text.replace(/\r\n/g, '\n')),
        ),
      )
      .toBe(pastedText);

    const downloadPromise = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Download' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('Pasted text.txt');
    const filePath = await download.path();
    expect(filePath).not.toBeNull();
    await expect(readFile(filePath!, 'utf8')).resolves.toBe(pastedText);
  });

  test('converts only confident pasted Myanmar lines and lets the user restore Zawgyi', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Chat' }).click();

    const chatWindow = page.locator('.chat-window-wrapper');
    const textarea = chatWindow.locator('.composer-controls > textarea:not(.compact-mirror)');
    const original = 'prefix မဂၤလာပါ suffix\nမင်္ဂလာပါ\nၵႃႈ\nမန်ဘာသာ';
    const converted = 'prefix မင်္ဂလာပါ suffix\nမင်္ဂလာပါ\nၵႃႈ\nမန်ဘာသာ';
    const pasteWasPrevented = await textarea.evaluate((element, text) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', text);
      const event = new ClipboardEvent('paste', {
        clipboardData,
        bubbles: true,
        cancelable: true,
      });
      element.dispatchEvent(event);
      return event.defaultPrevented;
    }, original);

    expect(pasteWasPrevented).toBe(true);
    await expect(textarea).toHaveValue(converted);
    await expect(chatWindow.getByText('Zawgyi စာကို Unicode ပြောင်းထားပါတယ် ·')).toBeVisible();
    await chatWindow.getByRole('button', { name: 'မူရင်းပြန်ထား' }).click();
    await expect(textarea).toHaveValue(original);

    await textarea.fill('မဂၤလာပါ');
    const convertButton = chatWindow.getByRole('button', { name: 'Unicode ပြောင်းမည်' });
    await expect(convertButton).toBeVisible();
    await expect(textarea).toHaveValue('မဂၤလာပါ');
    await convertButton.click();
    await expect(textarea).toHaveValue('မင်္ဂလာပါ');
    await expect(chatWindow.getByRole('button', { name: 'မူရင်းပြန်ထား' })).toBeVisible();
    await chatWindow.getByRole('button', { name: 'မူရင်းပြန်ထား' }).click();
    await expect(textarea).toHaveValue('မဂၤလာပါ');

    await textarea.fill('က');
    await expect(chatWindow.getByRole('button', { name: 'Unicode ပြောင်းမည်' })).toHaveCount(0);
  });

  test('converts long pasted Zawgyi before making a card and can restore the original', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Chat' }).click();

    const chatWindow = page.locator('.chat-window-wrapper');
    const textarea = chatWindow.locator('.composer-controls > textarea:not(.compact-mirror)');
    const original = Array.from({ length: 5 }, () => 'မဂၤလာပါ').join('\n');
    const converted = Array.from({ length: 5 }, () => 'မင်္ဂလာပါ').join('\n');
    await textarea.evaluate((element, text) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', text);
      element.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
      );
    }, original);

    await expect(chatWindow.getByText('Pasted · 5 lines')).toBeVisible();
    await expect(chatWindow.getByRole('button', { name: 'မူရင်းပြန်ထား' })).toBeVisible();
    await chatWindow.getByRole('button', { name: 'View pasted content' }).click();
    await expect(chatWindow.getByRole('dialog')).toContainText(converted);
    await page.keyboard.press('Escape');

    await chatWindow.getByRole('button', { name: 'မူရင်းပြန်ထား' }).click();
    await chatWindow.getByRole('button', { name: 'View pasted content' }).click();
    await expect(chatWindow.getByRole('dialog')).toContainText(original);
  });

  test('plain Enter sends and Shift+Enter expands the composer', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Chat' }).click();

    const chatWindow = page.locator('.chat-window-wrapper');
    const composer = chatWindow.locator('.composer');
    const textarea = chatWindow.locator('.composer-controls > textarea:not(.compact-mirror)');
    const mic = chatWindow.getByRole('button', { name: 'Voice input (coming soon)' });

    expect((await composer.boundingBox())?.height).toBe(62);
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

    const messageCountBeforeEmptyEnter = await chatWindow.locator('.user-msg').count();
    await textarea.press('Enter');
    await expect(textarea).toHaveValue('');
    await expect(chatWindow.locator('.user-msg')).toHaveCount(messageCountBeforeEmptyEnter);

    await textarea.fill('First line');
    const sendButton = chatWindow.getByRole('button', { name: 'Send message' });
    await expect(sendButton).toBeVisible();
    expect((await mic.boundingBox())!.x).toBeLessThan(micXWhenEmpty);

    await textarea.press('Enter');
    await expect(textarea).toHaveValue('');
    await expect(chatWindow.locator('.user-msg').last()).toContainText('First line');
    await expect.poll(async () => (await composer.boundingBox())?.height).toBe(62);

    await textarea.fill('Second line');
    await textarea.press('Shift+Enter');
    await expect(textarea).toHaveValue('Second line\n');
    await expect.poll(async () => (await composer.boundingBox())?.height).toBeGreaterThan(62);
    await expect.poll(async () => (await composer.boundingBox())?.height).toBeLessThan(150);

    await textarea.press('Backspace');
    await expect(textarea).toHaveValue('Second line');
    await expect.poll(async () => (await composer.boundingBox())?.height).toBe(62);
  });

  test('composer expands once and never collapses while typing past both edges', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Chat' }).click();

    const chatWindow = page.locator('.chat-window-wrapper');
    const composer = chatWindow.locator('.composer');
    const textarea = chatWindow.locator('.composer-controls > textarea:not(.compact-mirror)');

    await textarea.fill('');
    const compactWidth = (await textarea.boundingBox())!.width;
    let expanded = false;
    let expandCount = 0;
    let previousHeight = (await composer.boundingBox())!.height;
    let expandedWidth = 0;

    for (let i = 0; i < 80; i += 1) {
      await textarea.pressSequentially('W');
      const observation = await composer.evaluate((element) => {
        const input = element.querySelector<HTMLTextAreaElement>(
          '.composer-controls > textarea:not(.compact-mirror)',
        );
        return {
          expanded: element.classList.contains('multiline'),
          height: element.getBoundingClientRect().height,
          inputWidth: input?.getBoundingClientRect().width ?? 0,
        };
      });

      if (observation.expanded && !expanded) {
        expandCount += 1;
        expandedWidth = observation.inputWidth;
      }
      expanded = observation.expanded;
      expect(observation.height).toBeGreaterThanOrEqual(previousHeight);
      previousHeight = observation.height;
    }

    expect(expandCount).toBe(1);
    expect(expanded).toBe(true);
    expect(expandedWidth).toBeGreaterThan(compactWidth);

    await textarea.fill('s');
    await expect.poll(async () => (await composer.boundingBox())?.height).toBe(62);
    await expect(composer).not.toHaveClass(/multiline/);
  });

  test('Shift+Enter grows to five lines then scrolls', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Chat' }).click();

    const chatWindow = page.locator('.chat-window-wrapper');
    const composer = chatWindow.locator('.composer');
    const textarea = chatWindow.locator('.composer-controls > textarea:not(.compact-mirror)');

    await textarea.fill('Line 1');
    let previousHeight = (await textarea.boundingBox())!.height;
    for (let index = 0; index < 4; index += 1) {
      await textarea.press('Shift+Enter');
      await textarea.pressSequentially(`Line ${index + 2}`);
      const nextHeight = (await textarea.boundingBox())!.height;
      expect(nextHeight).toBeGreaterThanOrEqual(previousHeight);
      previousHeight = nextHeight;
    }

    await expect(textarea).toHaveValue('Line 1\nLine 2\nLine 3\nLine 4\nLine 5');
    const fiveLineMetrics = await textarea.evaluate((element) => ({
      clientHeight: element.clientHeight,
      scrollHeight: element.scrollHeight,
      inputHeight: element.getBoundingClientRect().height,
      overflowY: getComputedStyle(element).overflowY,
    }));
    expect(fiveLineMetrics.inputHeight).toBeLessThanOrEqual(138);
    expect(fiveLineMetrics.scrollHeight).toBeLessThanOrEqual(fiveLineMetrics.clientHeight + 1);
    expect(fiveLineMetrics.overflowY).toBe('auto');

    await textarea.press('Shift+Enter');
    await textarea.pressSequentially('Line 6');
    await expect(textarea).toHaveValue('Line 1\nLine 2\nLine 3\nLine 4\nLine 5\nLine 6');
    await expect.poll(async () => (await composer.boundingBox())?.height).toBeGreaterThan(150);
    const sixLineMetrics = await textarea.evaluate((element) => ({
      clientHeight: element.clientHeight,
      scrollHeight: element.scrollHeight,
      inputHeight: element.getBoundingClientRect().height,
    }));
    expect(sixLineMetrics.inputHeight).toBeLessThanOrEqual(138);
    expect(sixLineMetrics.scrollHeight).toBeGreaterThan(sixLineMetrics.clientHeight);
  });

  test('Burmese combining marks fit in single-line and multiline composer text', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Chat' }).click();

    const textarea = page
      .locator('.chat-window-wrapper')
      .locator('.composer-controls > textarea:not(.compact-mirror)');
    const phrase = 'ဟုတ်လား အဲ့လိုလား ကြိုး ဩ';

    await textarea.fill(phrase);
    const singleLine = await textarea.evaluate((element) => ({
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
      height: element.getBoundingClientRect().height,
      lineHeightRatio:
        parseFloat(getComputedStyle(element).lineHeight) /
        parseFloat(getComputedStyle(element).fontSize),
    }));
    expect(singleLine.height).toBe(34);
    expect(singleLine.lineHeightRatio).toBeCloseTo(1.8, 1);
    expect(singleLine.scrollHeight).toBeLessThanOrEqual(singleLine.clientHeight);

    await textarea.fill(`${phrase}\n${phrase}`);
    const multiline = await textarea.evaluate((element) => ({
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
      lineHeightRatio:
        parseFloat(getComputedStyle(element).lineHeight) /
        parseFloat(getComputedStyle(element).fontSize),
    }));
    expect(multiline.lineHeightRatio).toBeCloseTo(1.8, 1);
    expect(multiline.scrollHeight).toBeLessThanOrEqual(multiline.clientHeight);
  });

  test('long unbroken text stays inside the composer and scrolls vertically', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Chat' }).click();

    const chatWindow = page.locator('.chat-window-wrapper');
    const composer = chatWindow.locator('.composer');
    const textarea = chatWindow.locator('.composer-controls > textarea:not(.compact-mirror)');
    const longText = 'r'.repeat(1200);

    await textarea.fill(longText);
    await expect(textarea).toHaveValue(longText);

    const widths = await composer.evaluate((element) => {
      const input = element.querySelector<HTMLTextAreaElement>(
        '.composer-controls > textarea:not(.compact-mirror)',
      );
      const windowElement = element.closest<HTMLElement>('.chat-window-wrapper');
      return {
        composer: element.getBoundingClientRect().width,
        input: input?.getBoundingClientRect().width ?? 0,
        window: windowElement?.getBoundingClientRect().width ?? 0,
        scrollHeight: input?.scrollHeight ?? 0,
        clientHeight: input?.clientHeight ?? 0,
        inputHeight: input?.getBoundingClientRect().height ?? 0,
        overflowY: input ? getComputedStyle(input).overflowY : '',
      };
    });

    expect(widths.composer).toBeLessThanOrEqual(widths.window);
    expect(widths.input).toBeLessThan(widths.composer);
    expect(widths.scrollHeight).toBeGreaterThan(widths.clientHeight);
    expect(widths.overflowY).toBe('auto');
    expect(widths.inputHeight).toBeLessThanOrEqual(138);
  });
});
