import { expect, test } from '@playwright/test';
import { mockTauriBridge } from './helpers/mockTauri';

test('settings opens to Keys / Phone and navigates with a back arrow', async ({ page }) => {
  await mockTauriBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings' }).click();

  const card = page.locator('.chat-window-wrapper', { hasText: 'SETTINGS' });

  // Root menu: only Keys and Phone, no back arrow
  await expect(card.getByRole('button', { name: 'Keys' })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Phone' })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Back' })).toHaveCount(0);

  // Keys -> API key form, back arrow returns to the menu
  await card.getByRole('button', { name: 'Keys' }).click();
  await expect(card.getByLabel('Gemini API Key')).toBeVisible();
  await card.getByRole('button', { name: 'Back' }).click();
  await expect(card.getByRole('button', { name: 'Phone' })).toBeVisible();
  await expect(card.getByLabel('Gemini API Key')).toHaveCount(0);

  // Phone -> STT / TTS / Model
  await card.getByRole('button', { name: 'Phone' }).click();
  await expect(card.getByRole('button', { name: /^STT/ })).toBeVisible();
  await expect(card.getByRole('button', { name: /^TTS/ })).toBeVisible();
  await expect(card.getByRole('button', { name: /^Model/ })).toBeVisible();

  // STT -> Live / Cloud / Local, Live is the default and the choice sticks
  await card.getByRole('button', { name: /^STT/ }).click();
  const live = card.getByRole('button', { name: 'Live', exact: true });
  const local = card.getByRole('button', { name: 'Local', exact: true });
  const cloud = card.getByRole('button', { name: 'Cloud', exact: true });
  await expect(live).toHaveAttribute('aria-pressed', 'true');
  await expect(cloud).toHaveAttribute('aria-pressed', 'false');
  await expect(local).toHaveAttribute('aria-pressed', 'false');
  await cloud.click();
  await expect(cloud).toHaveAttribute('aria-pressed', 'true');
  await expect(card.getByText(/Cloud ကို ဦးစားပေးစမ်းပြီး/)).toBeVisible();
  await expect(card.getByText('Cloud STT အသုံးပြုခွင့်')).toBeVisible();

  // Back goes up one level at a time: STT -> Phone -> root
  await card.getByRole('button', { name: 'Back' }).click();
  await expect(card.getByRole('button', { name: /^TTS/ })).toBeVisible();
  await card.getByRole('button', { name: 'Back' }).click();
  await expect(card.getByRole('button', { name: 'Keys' })).toBeVisible();
});

test('settings back face shows the placeholder and flip returns to the front', async ({ page }) => {
  await mockTauriBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings' }).click();
  const settingsWindow = page.locator('.chat-window-wrapper');
  const front = settingsWindow.locator('.front-face');
  const back = settingsWindow.locator('.back-face');

  await front.getByRole('button', { name: 'Toggle view' }).click();
  await expect(front).toHaveAttribute('inert', '');
  await expect(back).not.toHaveAttribute('inert', '');
  await expect(
    back.getByText(/Nova သည် စာနဲ့ အသံနဲ့ ပြောဆိုနိုင်သော desktop assistant/),
  ).toBeVisible();
  await back.getByRole('button', { name: 'Toggle view' }).click();
  await expect(front).not.toHaveAttribute('inert', '');
  await expect(back).toHaveAttribute('inert', '');
  await expect(front.getByRole('button', { name: 'Toggle view' })).toBeVisible();
});
