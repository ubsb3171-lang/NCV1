import { expect, test } from '@playwright/test';
import { mockTauriBridge } from './helpers/mockTauri';

test.beforeEach(async ({ page }) => {
  await mockTauriBridge(page);
});

test('Windows native wheel is swallowed and ChatFeed fallback scrolls once, not twice', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Chat' }).click();

  const feed = page.locator('.terminal-feed');
  await feed.evaluate((element) => {
    const rows = Array.from({ length: 60 }, (_, index) => {
      const row = document.createElement('p');
      row.textContent = `Wheel test row ${index}`;
      row.style.height = '40px';
      row.style.flex = '0 0 40px';
      row.style.margin = '0';
      return row;
    });
    element.replaceChildren(...rows);
    element.scrollTop = 200;
  });

  const before = await feed.evaluate((element) => element.scrollTop);
  const bounds = await feed.boundingBox();
  expect(bounds).not.toBeNull();
  await page.mouse.move(bounds!.x + bounds!.width / 2, bounds!.y + bounds!.height / 2);
  await page.mouse.wheel(0, 100);
  await expect.poll(() => feed.evaluate((element) => element.scrollTop)).not.toBe(before);
  const after = await feed.evaluate((element) => element.scrollTop);
  console.log(`ChatFeed native+manual wheel delta: ${after - before}px for a 100px wheel event`);
  expect(after - before).toBe(100);

  await feed.evaluate((element) => {
    element.scrollTop = 200;
    element.addEventListener('wheel', (event) => event.stopImmediatePropagation(), {
      capture: true,
    });
  });
  const nativeBefore = await feed.evaluate((element) => element.scrollTop);
  await page.mouse.wheel(0, 100);
  const nativeAfter = await feed.evaluate((element) => element.scrollTop);
  console.log(`ChatFeed native-only wheel delta: ${nativeAfter - nativeBefore}px`);
  expect(nativeAfter).toBe(nativeBefore);
});

test('shows a round scroll button when scrolled up and sending returns to the bottom', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Chat' }).click();

  const chatWindow = page.locator('.chat-window-wrapper');
  const textarea = chatWindow.locator('.composer-controls > textarea:not(.compact-mirror)');
  const feed = chatWindow.locator('.terminal-feed');
  await textarea.fill(Array.from({ length: 70 }, (_, index) => `Line ${index + 1}`).join('\n'));
  await textarea.press('Enter');
  await expect(chatWindow.locator('.response-notice').last()).toBeVisible();

  const feedBounds = await feed.boundingBox();
  expect(feedBounds).not.toBeNull();
  await page.mouse.move(
    feedBounds!.x + feedBounds!.width / 2,
    feedBounds!.y + feedBounds!.height / 2,
  );
  await page.mouse.wheel(0, -1000);
  const scrollButton = chatWindow.getByRole('button', { name: 'Scroll to bottom' });
  await expect(scrollButton).toBeVisible();
  await expect(scrollButton).toHaveCSS('border-radius', '50%');

  await textarea.fill('Return to the latest message');
  await textarea.press('Enter');
  await expect(chatWindow.locator('.user-block')).toHaveCount(2);
  await expect(chatWindow.locator('.response-notice').last()).toBeVisible();
  await expect
    .poll(() =>
      feed.evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight),
    )
    .toBeLessThan(40);
  await expect(scrollButton).toBeHidden();
});
