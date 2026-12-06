import { expect, test } from '@playwright/test';
import { mockTauriBridge } from './helpers/mockTauri';

test('phone button opens the voice call and hangup closes it', async ({ page }) => {
  await mockTauriBridge(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: async () => {
          throw new Error('Microphone access denied in test');
        },
      },
    });
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Phone' }).click();

  const callDialog = page.getByRole('region', { name: 'အသံဖြင့် စကားပြောမည်' });
  await expect(callDialog).toBeVisible();
  await expect(page.getByRole('status')).toContainText('မိုက်ခရိုဖုန်း ချိတ်ဆက်မရပါ');
  await expect(page.getByRole('alert')).toContainText('Microphone access denied in test');

  await page.getByRole('button', { name: 'ခေါ်ဆိုမှု ရပ်မည်' }).click();
  await expect(callDialog).toHaveCount(0);
});

test('phone call is a draggable card the same size as the chat card, not a full-window overlay', async ({
  page,
}) => {
  await mockTauriBridge(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: async () => {
          throw new Error('Microphone access denied in test');
        },
      },
    });
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Phone' }).click();
  await page.getByRole('button', { name: 'Chat' }).click();

  const phoneCard = page.locator('.chat-window-wrapper', { hasText: 'PHONE' });
  const chatCard = page.locator('.chat-window-wrapper', { hasText: 'CHAT' });
  await expect(phoneCard).toBeVisible();
  await expect(chatCard).toBeVisible();

  // No modal dialog or backdrop covering the app
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.call-backdrop')).toHaveCount(0);

  // Same size as the other cards
  const phoneBox = await phoneCard.boundingBox();
  const chatBox = await chatCard.boundingBox();
  expect(phoneBox?.width).toBe(chatBox?.width);
  expect(phoneBox?.height).toBe(chatBox?.height);

  // Dragging the header moves the phone card but not the chat card
  const header = phoneCard.locator('.front-face .window-header');
  const headerBox = await header.boundingBox();
  if (!headerBox || !phoneBox || !chatBox) throw new Error('missing bounding box');
  await page.mouse.move(headerBox.x + 60, headerBox.y + 15);
  await page.mouse.down();
  await page.mouse.move(headerBox.x + 200, headerBox.y + 80, { steps: 8 });
  await page.mouse.up();

  await expect.poll(async () => (await phoneCard.boundingBox())?.x ?? 0).not.toBe(phoneBox.x);
  expect((await chatCard.boundingBox())?.x).toBe(chatBox.x);

  // The rest of the app stays usable while the call card is open
  await expect(page.getByRole('button', { name: 'Settings' })).toBeEnabled();
});
