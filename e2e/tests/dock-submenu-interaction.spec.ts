import { expect, test, type Page } from '@playwright/test';
import { mockTauriBridge } from './helpers/mockTauri';

const viewports = [
  { width: 1536, height: 816 },
  { width: 1280, height: 720 },
];

async function settleSubmenu(page: Page): Promise<void> {
  await page.waitForTimeout(550);
  await expect(page.locator('.sub-menu')).toHaveClass(/visible/);
}

async function openSubmenu(page: Page): Promise<void> {
  const hub = page.getByRole('button', { name: 'AETHER Control Hub' });
  const box = await hub.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await expect(page.locator('.sub-menu')).toHaveClass(/visible/);
  await settleSubmenu(page);
}

test('submenu opens only over the inner hub; the outer-ring gap stays inert', async ({ page }) => {
  await mockTauriBridge(page);
  await page.goto('/');

  const hub = page.getByRole('button', { name: 'AETHER Control Hub' });
  const box = await hub.boundingBox();
  expect(box).not.toBeNull();
  const outerRing = page.locator('.outer-ring');
  await expect(outerRing).toHaveCSS('width', '80px');
  await expect(outerRing).toHaveClass(/gesture-hoverable/);
  await expect(outerRing).toHaveAttribute('data-magnet-off', '');
  await expect(hub).toHaveCSS('width', '44px');
  const chatButton = page.getByRole('button', { name: 'Chat' });
  await expect(chatButton).toHaveClass(/gesture-hoverable/);
  await expect(chatButton).not.toHaveAttribute('data-magnet-off');
  const centerY = box!.y + box!.height / 2;

  await page.mouse.move(box!.x + box!.width / 2 + 31, centerY);
  await expect(page.locator('.sub-menu')).not.toHaveClass(/visible/);

  await page.mouse.move(box!.x + box!.width / 2, centerY);
  await expect(page.locator('.sub-menu')).toHaveClass(/visible/);

  await hub.click();
  await expect(page.locator('.dock-band')).toHaveClass(/bar-hidden/);
  const ring = page.locator('.outer-ring');
  const ringBox = await ring.boundingBox();
  expect(ringBox).not.toBeNull();
  const before = { x: ringBox!.x, y: ringBox!.y };
  await page.mouse.move(ringBox!.x + ringBox!.width / 2 + 32, ringBox!.y + ringBox!.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    ringBox!.x + ringBox!.width / 2 + 72,
    ringBox!.y + ringBox!.height / 2 + 24,
  );
  await page.mouse.up();
  await expect.poll(async () => (await ring.boundingBox())?.x ?? before.x).not.toBe(before.x);
});

test('gesture hover on the outer ring stays closed and can drag the hidden dock', async ({
  page,
}) => {
  await mockTauriBridge(page);
  await page.goto('/');

  const hub = page.getByRole('button', { name: 'AETHER Control Hub' });
  await hub.click();
  await expect(page.locator('.dock-band')).toHaveClass(/bar-hidden/);

  const ring = page.locator('.outer-ring');
  const before = await ring.boundingBox();
  if (!before) throw new Error('missing hub bounding box');
  const gestureStart = { x: before.x + 8, y: before.y + before.height / 2 };
  await page.mouse.move(gestureStart.x, gestureStart.y);
  await page.waitForTimeout(2500);
  await expect(page.locator('.sub-menu')).not.toHaveClass(/visible/);

  const hoveredOuterRing = await page.evaluate(({ x, y }) => {
    document.documentElement.dataset.pointerSource = 'gesture';
    const target = document.elementFromPoint(x, y);
    target?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: x, clientY: y }));
    const hoverable = target?.closest<HTMLElement>('.gesture-hoverable');
    if (hoverable) hoverable.dataset.gestureHover = 'true';
    return (
      target instanceof Element &&
      target.closest('.outer-ring') !== null &&
      !target.closest('.inner-star')
    );
  }, gestureStart);
  expect(hoveredOuterRing).toBe(true);
  await expect(page.locator('.sub-menu')).not.toHaveClass(/visible/);

  await page.evaluate(({ x, y }) => {
    const target = document.elementFromPoint(x, y);
    if (!target) throw new Error('missing gesture drag target');
    const dispatch = (
      type: 'pointerdown' | 'pointermove' | 'pointerup',
      clientX: number,
      clientY: number,
    ) => {
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          clientX,
          clientY,
          pointerId: 1,
          pointerType: 'mouse',
          isPrimary: true,
          button: 0,
          buttons: type === 'pointerup' ? 0 : 1,
        }),
      );
    };
    dispatch('pointerdown', x, y);
    dispatch('pointermove', x + 40, y + 20);
    dispatch('pointerup', x + 40, y + 20);
  }, gestureStart);
  await expect
    .poll(async () => (await ring.boundingBox())?.x ?? before.x)
    .toBeGreaterThan(before.x);
});

test('submenu stays interactive above the dock buttons at common viewport sizes', async ({
  page,
}) => {
  await mockTauriBridge(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: async () => new MediaStream() },
    });
    HTMLMediaElement.prototype.play = () => Promise.resolve();
  });

  for (let index = 0; index < viewports.length; index += 1) {
    const viewport = viewports[index]!;
    await page.setViewportSize(viewport);
    if (index === 0) {
      await page.goto('/');
    }
    await page.waitForLoadState('networkidle');
    await openSubmenu(page);

    const targets = await page.evaluate(() => {
      const describe = (element: Element | null, selector: string) => {
        const owner = element?.closest(selector);
        return owner?.getAttribute('aria-label') ?? null;
      };
      const centerOf = (element: Element) => {
        const rect = element.getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      };
      const buttons = [...document.querySelectorAll<HTMLButtonElement>('.dock-section .node-btn')];
      const items = [...document.querySelectorAll<HTMLButtonElement>('.sub-menu .circle-btn')];
      const icons = buttons.map((button) => {
        const point = centerOf(button);
        const hit = document.elementFromPoint(point.x, point.y);
        const gestureHit = document.elementFromPoint(point.x, point.y);
        gestureHit?.addEventListener('click', (event) => event.stopImmediatePropagation(), {
          capture: true,
          once: true,
        });
        gestureHit?.dispatchEvent(
          new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            clientX: point.x,
            clientY: point.y,
          }),
        );
        return {
          label: button.getAttribute('aria-label'),
          hitButton: describe(hit, '.node-btn'),
          gestureDispatchButton: describe(gestureHit, '.node-btn'),
        };
      });
      const submenuItems = items.map((item) => {
        const point = centerOf(item);
        return {
          label: item.getAttribute('aria-label'),
          hitItem: describe(document.elementFromPoint(point.x, point.y), '.circle-btn'),
        };
      });
      const hub = document.querySelector('.outer-ring');
      const hubButton = hub?.querySelector<HTMLButtonElement>('.inner-star') ?? null;
      const hubPoint = hub ? centerOf(hub) : { x: 0, y: 0 };
      return {
        icons,
        submenuItems,
        hubHit: describe(document.elementFromPoint(hubPoint.x, hubPoint.y), '.inner-star'),
        hubLabel: hubButton?.getAttribute('aria-label') ?? null,
      };
    });

    expect(targets.icons).toEqual([
      { label: 'Chat', hitButton: 'Chat', gestureDispatchButton: 'Chat' },
      { label: 'Phone', hitButton: 'Phone', gestureDispatchButton: 'Phone' },
      { label: 'Hand', hitButton: 'Hand', gestureDispatchButton: 'Hand' },
      { label: 'Settings', hitButton: 'Settings', gestureDispatchButton: 'Settings' },
    ]);
    expect(targets.submenuItems).toEqual([
      { label: 'Action 1', hitItem: 'Action 1' },
      { label: 'Action 2', hitItem: 'Action 2' },
      { label: 'Action 3', hitItem: 'Action 3' },
      { label: 'Action 4', hitItem: 'Action 4' },
    ]);
    expect(targets.hubHit).toBe(targets.hubLabel);

    if (index === 0) {
      const firstItem = page.getByRole('button', { name: 'Action 1' });
      const firstItemBox = await firstItem.boundingBox();
      expect(firstItemBox).not.toBeNull();
      await page.mouse.move(
        firstItemBox!.x + firstItemBox!.width / 2,
        firstItemBox!.y + firstItemBox!.height / 2,
      );
      await page.waitForTimeout(2100);
      await expect(page.locator('.sub-menu')).toHaveClass(/visible/);

      const handBox = await page.getByRole('button', { name: 'Hand' }).boundingBox();
      expect(handBox).not.toBeNull();
      const regionLeave = page.evaluate(
        () =>
          new Promise<void>((resolve) => {
            document
              .querySelector('.submenu-hover-region')!
              .addEventListener('mouseleave', () => resolve(), { once: true });
          }),
      );
      await page.mouse.move(handBox!.x + handBox!.width / 2, handBox!.y + handBox!.height / 2);
      await regionLeave;
      await page.waitForTimeout(1500);
      await expect(page.locator('.sub-menu')).toHaveClass(/visible/);
      await page.waitForTimeout(1000);
      await expect(page.locator('.sub-menu')).not.toHaveClass(/visible/);
    }

    await openSubmenu(page);
    const handButton = page.getByRole('button', { name: 'Hand' });
    const handBox = await handButton.boundingBox();
    expect(handBox).not.toBeNull();
    await page.mouse.click(handBox!.x + handBox!.width / 2, handBox!.y + handBox!.height / 2);
    await expect(handButton).toHaveClass(/active/);
    await page.mouse.click(handBox!.x + handBox!.width / 2, handBox!.y + handBox!.height / 2);
    await expect(handButton).not.toHaveClass(/active/);

    await openSubmenu(page);
    const settingsButton = page.getByRole('button', { name: 'Settings', exact: true });
    const settingsBox = await settingsButton.boundingBox();
    expect(settingsBox).not.toBeNull();
    await page.mouse.click(
      settingsBox!.x + settingsBox!.width / 2,
      settingsBox!.y + settingsBox!.height / 2,
    );
    await expect(page.locator('.window-title', { hasText: 'SETTINGS' })).toBeVisible();
    const settingsCard = page.locator('.chat-window-wrapper', { hasText: 'SETTINGS' });

    await expect(settingsCard.getByRole('button', { name: 'Keys' })).toBeVisible();
    await expect(settingsCard.getByRole('button', { name: 'Phone' })).toBeVisible();
    await settingsCard.getByRole('button', { name: 'Keys' }).click();
    await expect(settingsCard.getByLabel('Gemini API Key')).toBeVisible();
    await settingsCard.getByRole('button', { name: 'Back to settings' }).click();

    await settingsCard.getByRole('button', { name: 'Phone' }).click();
    const sttButton = settingsCard.getByRole('button', { name: 'STT' });
    await expect(sttButton).toBeVisible();
    await expect(settingsCard.getByRole('button', { name: 'TTS' })).toBeDisabled();
    await expect(settingsCard.getByRole('button', { name: 'Model' })).toBeDisabled();
    await sttButton.click();
    const cloudButton = settingsCard.getByRole('button', { name: 'Cloud' });
    const localButton = settingsCard.getByRole('button', { name: 'Local' });
    await expect(cloudButton).toBeVisible();
    await expect(localButton).toBeVisible();
    await cloudButton.click();
    await expect(cloudButton).toHaveAttribute('aria-pressed', 'true');
    await localButton.click();
    await expect(localButton).toHaveAttribute('aria-pressed', 'true');
    await expect(cloudButton).toHaveAttribute('aria-pressed', 'false');
    await settingsCard.getByRole('button', { name: 'Back to Phone settings' }).click();
    await expect(sttButton).toBeVisible();

    await openSubmenu(page);
    await settingsButton.click();
    await expect(page.locator('.window-title', { hasText: 'SETTINGS' })).toHaveCount(0);
  }
});
