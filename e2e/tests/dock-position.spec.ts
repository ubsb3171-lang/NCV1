import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { mockTauriBridge } from './helpers/mockTauri';

async function waitForDockLayout(page: import('@playwright/test').Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
  await page.waitForTimeout(650);
}

test('dock uses the maximized startup layout and hub hide/show preserves its position', async ({
  page,
}) => {
  const tauriConfig = JSON.parse(
    readFileSync(resolve(process.cwd(), 'src-tauri', 'tauri.conf.json'), 'utf8'),
  ) as { app: { windows: { maximized?: boolean; decorations?: boolean }[] } };
  expect(tauriConfig.app.windows[0]?.maximized).toBe(true);
  expect(tauriConfig.app.windows[0]?.decorations).toBe(true);

  await mockTauriBridge(page);

  const hub = page.locator('.outer-ring');
  const hubButton = page.getByRole('button', { name: 'AETHER Control Hub' });
  const viewports = [
    { width: 800, height: 600 },
    { width: 1280, height: 720 },
    { width: 1536, height: 816 },
    { width: 1920, height: 1080 },
  ];
  for (let index = 0; index < viewports.length; index += 1) {
    const viewport = viewports[index]!;
    await page.setViewportSize(viewport);
    if (index === 0) {
      await page.goto('/');
    } else {
      await page.reload();
    }
    await expect(hub).toBeVisible();
    await page.waitForLoadState('networkidle');
    await waitForDockLayout(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    await waitForDockLayout(page);

    const beforeToggle = await hub.boundingBox();
    expect(beforeToggle).not.toBeNull();

    await hubButton.click();
    await hubButton.click();
    // Keep browser page scrolling separate from the dock translation under test.
    await page.evaluate(() => window.scrollTo(0, 0));
    await waitForDockLayout(page);

    const afterToggle = await hub.boundingBox();
    expect(afterToggle).not.toBeNull();
    expect(Math.abs(afterToggle!.x - beforeToggle!.x)).toBeLessThanOrEqual(
      1,
      `${viewport.width}x${viewport.height}: ${JSON.stringify({ beforeToggle, afterToggle })}`,
    );
    expect(Math.abs(afterToggle!.y - beforeToggle!.y)).toBeLessThanOrEqual(
      1,
      `${viewport.width}x${viewport.height}: ${JSON.stringify({ beforeToggle, afterToggle })}`,
    );
  }
});
