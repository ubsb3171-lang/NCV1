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

test('hidden hub can reach the top and the submenu opens below with upright labels', async ({
  page,
}) => {
  await mockTauriBridge(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');

  const dockBand = page.locator('.dock-band');
  const bandBox = await dockBand.boundingBox();
  expect(bandBox).not.toBeNull();
  const startX = bandBox!.x + 100;
  const startY = bandBox!.y + bandBox!.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX, 0, { steps: 12 });
  await page.mouse.up();

  const hub = page.locator('.outer-ring');
  await expect
    .poll(async () => (await hub.boundingBox())?.y ?? Number.POSITIVE_INFINITY)
    .toBeLessThanOrEqual(1);

  const hubBox = await hub.boundingBox();
  expect(hubBox).not.toBeNull();
  await page.mouse.move(hubBox!.x + hubBox!.width / 2, hubBox!.y + hubBox!.height / 2);

  const submenu = page.locator('.sub-menu');
  await expect(submenu).toHaveClass(/visible/);
  await expect(submenu).toHaveAttribute('data-opens-below', 'true');
  await expect(submenu).toHaveAttribute('data-placement', 'top');
  await page.waitForTimeout(550);

  const hubCenterY = hubBox!.y + hubBox!.height / 2;
  const itemMetrics = await page.locator('.circle-btn').evaluateAll((buttons) =>
    buttons.map((button) => {
      const rect = button.getBoundingClientRect();
      const transform = new DOMMatrixReadOnly(getComputedStyle(button).transform);
      return {
        centerX: rect.left + rect.width / 2,
        centerY: rect.top + rect.height / 2,
        upright: Math.abs(transform.b) < 0.001 && Math.abs(transform.c) < 0.001,
      };
    }),
  );
  expect(itemMetrics).toHaveLength(4);
  expect(itemMetrics.every((item) => item.centerY > hubCenterY)).toBe(true);
  expect(itemMetrics.every((item) => item.upright)).toBe(true);
  const topEdgeCentersX = itemMetrics.map((item) => item.centerX).sort((a, b) => a - b);
  expect(topEdgeCentersX[3] - topEdgeCentersX[0]).toBeGreaterThanOrEqual(125);
  expect(topEdgeCentersX[3] - topEdgeCentersX[0]).toBeLessThan(140);

  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  const bandBoxAtTop = await dockBand.boundingBox();
  expect(bandBoxAtTop).not.toBeNull();
  const dragStartX = bandBoxAtTop!.x + 100;
  const dragStartY = bandBoxAtTop!.y + bandBoxAtTop!.height / 2;
  await page.mouse.move(dragStartX, dragStartY);
  await page.mouse.down();
  await page.mouse.move(dragStartX, viewport!.height - 1, { steps: 12 });
  await page.mouse.up();

  await expect(submenu).toHaveAttribute('data-placement', 'bottom');
  const bottomHubBox = await hub.boundingBox();
  expect(bottomHubBox).not.toBeNull();
  await page.mouse.move(
    bottomHubBox!.x + bottomHubBox!.width / 2,
    bottomHubBox!.y + bottomHubBox!.height / 2,
  );
  await expect(submenu).toHaveClass(/visible/);
  await page.waitForTimeout(550);
  const bottomHubCenterY = bottomHubBox!.y + bottomHubBox!.height / 2;
  const bottomActions = await page.locator('.circle-btn').evaluateAll((buttons) =>
    buttons.map((button) => {
      const rect = button.getBoundingClientRect();
      const transform = new DOMMatrixReadOnly(getComputedStyle(button).transform);
      return {
        centerX: rect.left + rect.width / 2,
        centerY: rect.top + rect.height / 2,
        upright: Math.abs(transform.b) < 0.001 && Math.abs(transform.c) < 0.001,
      };
    }),
  );
  expect(bottomActions).toHaveLength(4);
  expect(bottomActions.every((item) => item.centerY < bottomHubCenterY)).toBe(true);
  expect(bottomActions.every((item) => item.upright)).toBe(true);
  const bottomEdgeCentersX = bottomActions.map((item) => item.centerX).sort((a, b) => a - b);
  expect(bottomEdgeCentersX[3] - bottomEdgeCentersX[0]).toBeGreaterThanOrEqual(125);
  expect(bottomEdgeCentersX[3] - bottomEdgeCentersX[0]).toBeLessThan(140);
});

test('hidden hub can reach both side edges and recenters when the dock is shown', async ({
  page,
}) => {
  await mockTauriBridge(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');

  const hubButton = page.getByRole('button', { name: 'AETHER Control Hub' });
  const dockBand = page.locator('.dock-band');
  const submenu = page.locator('.sub-menu');
  await hubButton.click();
  await expect(dockBand).toHaveClass(/bar-hidden/);

  const hub = page.locator('.outer-ring');
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  const moveToHubCenter = async () => {
    const box = await hub.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  };
  const actionCentersX = async () => {
    const buttons = await page.locator('.circle-btn').evaluateAll((items) =>
      items.map((item) => {
        const rect = item.getBoundingClientRect();
        return rect.left + rect.width / 2;
      }),
    );
    const box = await hub.boundingBox();
    expect(box).not.toBeNull();
    return { buttons, hubCenterX: box!.x + box!.width / 2 };
  };

  const dragHubToX = async (targetX: number) => {
    const box = await hub.boundingBox();
    expect(box).not.toBeNull();
    const startX = box!.x + box!.width / 2;
    const startY = box!.y + box!.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(targetX, viewport!.height / 2, { steps: 12 });
    await page.mouse.up();
  };

  await moveToHubCenter();
  await expect(submenu).toHaveClass(/visible/);

  await dragHubToX(viewport!.width - 1);
  await expect
    .poll(async () => {
      const box = await hub.boundingBox();
      return box ? box.x + box.width : 0;
    })
    .toBeGreaterThanOrEqual(viewport!.width - 1);
  await moveToHubCenter();
  await expect(submenu).toHaveAttribute('data-placement', 'left');
  await page.waitForTimeout(550);
  const rightEdgeActions = await actionCentersX();
  expect(rightEdgeActions.buttons).toHaveLength(4);
  expect(
    rightEdgeActions.buttons.every((x) => x < rightEdgeActions.hubCenterX),
    JSON.stringify(rightEdgeActions),
  ).toBe(true);
  expect(
    Math.max(...rightEdgeActions.buttons) - Math.min(...rightEdgeActions.buttons),
  ).toBeGreaterThan(35);

  await dragHubToX(0);
  await expect.poll(async () => (await hub.boundingBox())?.x ?? 1).toBeLessThanOrEqual(1);
  await moveToHubCenter();
  await expect(submenu).toHaveAttribute('data-placement', 'right');
  await page.waitForTimeout(550);
  const leftEdgeActions = await actionCentersX();
  expect(leftEdgeActions.buttons).toHaveLength(4);
  expect(leftEdgeActions.buttons.every((x) => x > leftEdgeActions.hubCenterX)).toBe(true);
  expect(
    Math.max(...leftEdgeActions.buttons) - Math.min(...leftEdgeActions.buttons),
  ).toBeGreaterThan(35);

  await hubButton.click();
  await expect(dockBand).not.toHaveClass(/bar-hidden/);
  await page.waitForTimeout(650);
  const centeredHub = await hub.boundingBox();
  expect(centeredHub).not.toBeNull();
  expect(
    Math.abs(centeredHub!.x + centeredHub!.width / 2 - viewport!.width / 2),
  ).toBeLessThanOrEqual(1);
});

test('hub return to home forces visible items above the hub from every edge and corner', async ({
  page,
}) => {
  await mockTauriBridge(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');

  const hubButton = page.getByRole('button', { name: 'AETHER Control Hub' });
  const hub = page.locator('.outer-ring');
  const dockBand = page.locator('.dock-band');
  const submenu = page.locator('.sub-menu');
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  const inset = 45;
  const positions = [
    { name: 'top edge', x: viewport!.width / 2, y: inset },
    { name: 'right edge', x: viewport!.width - inset, y: viewport!.height / 2 },
    { name: 'bottom edge', x: viewport!.width / 2, y: viewport!.height - inset },
    { name: 'left edge', x: inset, y: viewport!.height / 2 },
    { name: 'top-left corner', x: inset, y: inset },
    { name: 'top-right corner', x: viewport!.width - inset, y: inset },
    {
      name: 'bottom-right corner',
      x: viewport!.width - inset,
      y: viewport!.height - inset,
    },
    { name: 'bottom-left corner', x: inset, y: viewport!.height - inset },
  ];

  await hubButton.click();
  await expect(dockBand).toHaveClass(/bar-hidden/);

  for (const position of positions) {
    const box = await hub.boundingBox();
    expect(box, position.name).not.toBeNull();
    const startX = box!.x + box!.width / 2;
    const startY = box!.y + box!.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(position.x, position.y, { steps: 16 });
    await page.mouse.up();

    const movedBox = await hub.boundingBox();
    expect(movedBox, position.name).not.toBeNull();
    await page.mouse.move(movedBox!.x + movedBox!.width / 2, movedBox!.y + movedBox!.height / 2);
    await expect(submenu).toHaveClass(/visible/);
    await expect(page.locator('.circle-btn')).toHaveCount(4);

    await hubButton.click();
    await expect(dockBand).not.toHaveClass(/bar-hidden/);
    await page.waitForTimeout(700);
    await expect(submenu).toHaveAttribute('data-placement', 'bottom');

    const homeBox = await hub.boundingBox();
    expect(homeBox, position.name).not.toBeNull();
    const hubCenterY = homeBox!.y + homeBox!.height / 2;
    const itemCenters = await page.locator('.circle-btn').evaluateAll((buttons) =>
      buttons.map((button) => {
        const rect = button.getBoundingClientRect();
        return rect.top + rect.height / 2;
      }),
    );
    expect(itemCenters, position.name).toHaveLength(4);
    expect(
      itemCenters.every((centerY) => centerY < hubCenterY),
      position.name,
    ).toBe(true);

    await hubButton.click();
    await expect(dockBand).toHaveClass(/bar-hidden/);
  }
});

test('submenu opens into the viewport in all four corners', async ({ page }) => {
  await mockTauriBridge(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');

  const hubButton = page.getByRole('button', { name: 'AETHER Control Hub' });
  const hub = page.locator('.outer-ring');
  const submenu = page.locator('.sub-menu');
  await hubButton.click();
  await expect(page.locator('.dock-band')).toHaveClass(/bar-hidden/);

  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  const initialHub = await hub.boundingBox();
  expect(initialHub).not.toBeNull();
  const insetX = initialHub!.width / 2;
  const insetY = initialHub!.height / 2;
  const corners = [
    { placement: 'top-left', x: insetX, y: insetY, xSign: 1, ySign: 1 },
    {
      placement: 'top-right',
      x: viewport!.width - insetX,
      y: insetY,
      xSign: -1,
      ySign: 1,
    },
    {
      placement: 'bottom-right',
      x: viewport!.width - insetX,
      y: viewport!.height - insetY,
      xSign: -1,
      ySign: -1,
    },
    {
      placement: 'bottom-left',
      x: insetX,
      y: viewport!.height - insetY,
      xSign: 1,
      ySign: -1,
    },
  ] as const;

  for (const corner of corners) {
    const box = await hub.boundingBox();
    expect(box).not.toBeNull();
    const startX = box!.x + box!.width / 2;
    const startY = box!.y + box!.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(corner.x, corner.y, { steps: 16 });
    await page.mouse.up();

    await expect(submenu).toHaveAttribute('data-placement', corner.placement);
    const hubBox = await hub.boundingBox();
    expect(hubBox).not.toBeNull();
    const hubCenterX = hubBox!.x + hubBox!.width / 2;
    const hubCenterY = hubBox!.y + hubBox!.height / 2;
    await page.mouse.move(hubCenterX, hubCenterY);
    await expect(submenu).toHaveClass(/visible/);
    await page.waitForTimeout(550);

    const items = await page.locator('.circle-btn').evaluateAll((buttons) =>
      buttons.map((button) => {
        const rect = button.getBoundingClientRect();
        const transform = new DOMMatrixReadOnly(getComputedStyle(button).transform);
        return {
          centerX: rect.left + rect.width / 2,
          centerY: rect.top + rect.height / 2,
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
          upright: Math.abs(transform.b) < 0.001 && Math.abs(transform.c) < 0.001,
        };
      }),
    );
    expect(items).toHaveLength(4);
    expect(
      items.every(
        (item) =>
          item.left >= 0 &&
          item.right <= viewport!.width &&
          item.top >= 0 &&
          item.bottom <= viewport!.height &&
          Math.hypot(item.centerX - hubCenterX, item.centerY - hubCenterY) > 85 &&
          (item.centerX - hubCenterX) * corner.xSign >= -5 &&
          (item.centerY - hubCenterY) * corner.ySign >= -5 &&
          item.upright,
      ),
    ).toBe(true);
  }
});
