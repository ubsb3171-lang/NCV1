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

  const callDialog = page.getByRole('dialog');
  await expect(callDialog).toBeVisible();
  await expect(page.getByRole('status')).toContainText('မိုက်ခရိုဖုန်း ချိတ်ဆက်မရပါ');
  await expect(page.getByRole('alert')).toContainText('Microphone access denied in test');

  await page.getByRole('button', { name: 'ခေါ်ဆိုမှု ရပ်မည်' }).click();
  await expect(callDialog).toHaveCount(0);
});
