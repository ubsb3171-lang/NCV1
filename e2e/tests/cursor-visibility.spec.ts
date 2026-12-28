import { expect, test } from '@playwright/test';
import { mockTauriBridge } from './helpers/mockTauri';

declare global {
  interface Window {
    __sendGestureResults?: (landmarks: Array<Array<{ x: number; y: number; z: number }>>) => void;
  }
}

function createHandLandmarks() {
  const landmarks = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  landmarks[0] = { x: 0.6, y: 0.5, z: 0 };
  landmarks[4] = { x: 0.6, y: 0.25, z: 0 };
  landmarks[8] = { x: 0.8, y: 0.25, z: 0 };
  landmarks[9] = { x: 0.6, y: 0.4, z: 0 };
  landmarks[12] = { x: 0.8, y: 0.4, z: 0 };
  return landmarks;
}

test('unifies the OS and gesture cursor without overriding native UI cursor types', async ({
  page,
}) => {
  await mockTauriBridge(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: async () => new MediaStream(),
      },
    });
    HTMLMediaElement.prototype.play = () => Promise.resolve();

    class MockWorker {
      static instance: MockWorker | null = null;
      onmessage: ((event: MessageEvent) => void) | null = null;
      constructor() {
        MockWorker.instance = this;
      }
      postMessage(message: { type: string }) {
        if (message.type === 'init') {
          queueMicrotask(() =>
            this.onmessage?.({ data: { type: 'init-completed' } } as MessageEvent),
          );
        }
      }
      terminate() {}
    }

    Object.defineProperty(window, '__sendGestureResults', {
      configurable: true,
      value: (landmarks: Array<Array<{ x: number; y: number; z: number }>>) =>
        MockWorker.instance?.onmessage?.({
          data: { type: 'results', results: { landmarks } },
        } as MessageEvent),
    });
    Object.defineProperty(window, 'Worker', { configurable: true, value: MockWorker });
  });
  await page.goto('/');
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).cursor))
    .toContain('url(');

  const readCursorAt = async (x: number, y: number) =>
    page.evaluate(
      ({ x, y }) => {
        const element = document.elementFromPoint(x, y);
        return {
          body: getComputedStyle(document.body).cursor,
          root: getComputedStyle(document.documentElement).cursor,
          element: element ? getComputedStyle(element).cursor : 'no element',
        };
      },
      { x, y },
    );

  const initial = await page.evaluate(() => ({
    pointerSource: document.documentElement.dataset.pointerSource,
    body: getComputedStyle(document.body).cursor,
    root: getComputedStyle(document.documentElement).cursor,
  }));
  expect(initial.pointerSource).toBe('mouse');
  expect(initial.body).toContain('url(');
  expect(initial.root).toContain('url(');
  expect(initial.root).toContain('data:image/svg+xml');
  expect(initial.body).not.toBe('none');
  expect(initial.root).not.toBe('none');

  const background = await readCursorAt(10, 100);
  expect(background.element).toContain('url(');
  expect(background.element).not.toBe('none');

  const dockButton = page.getByRole('button', { name: 'Chat' });
  const dockBox = await dockButton.boundingBox();
  expect(dockBox).not.toBeNull();
  const dockPoint = {
    x: dockBox!.x + dockBox!.width / 2,
    y: dockBox!.y + dockBox!.height / 2,
  };
  expect((await readCursorAt(dockPoint.x, dockPoint.y)).element).toContain('url(');

  const hub = page.getByRole('button', { name: 'AETHER Control Hub' });
  const hubBox = await hub.boundingBox();
  expect(hubBox).not.toBeNull();
  expect(
    (await readCursorAt(hubBox!.x + hubBox!.width / 2, hubBox!.y + hubBox!.height / 2)).element,
  ).toContain('url(');

  await dockButton.click();
  const chatInput = page.locator('.chat-window-wrapper textarea:not(.compact-mirror)');
  await expect(chatInput).toBeVisible();
  const chatBox = await chatInput.boundingBox();
  expect(chatBox).not.toBeNull();
  const chatPoint = {
    x: chatBox!.x + chatBox!.width / 2,
    y: chatBox!.y + chatBox!.height / 2,
  };
  expect((await readCursorAt(chatPoint.x, chatPoint.y)).element).toBe('text');

  // Verify cursor policy across representative elements under mouse vs gesture.
  await page.evaluate(() => {
    const probe = document.createElement('div');
    probe.id = 'cursor-policy-probe';
    probe.style.cssText = 'position:fixed;top:16px;left:16px;z-index:99999;display:flex;gap:4px;';
    probe.innerHTML = `
      <button type="button" data-probe="button">Btn</button>
      <a href="#probe" data-probe="link">Link</a>
      <select data-probe="select"><option>A</option></select>
      <input type="text" value="abc" data-probe="text-input" />
      <textarea data-probe="textarea">abc</textarea>
      <div contenteditable="true" data-probe="contenteditable">abc</div>
      <input type="checkbox" data-probe="checkbox" />
      <div data-probe="plain">Plain</div>
    `;
    document.body.appendChild(probe);
  });

  const readProbeCursors = async () =>
    page.evaluate(() => {
      const read = (sel: string) => {
        const el = document.querySelector(`[data-probe="${sel}"]`);
        return el ? getComputedStyle(el).cursor : 'missing';
      };
      return {
        button: read('button'),
        link: read('link'),
        select: read('select'),
        textInput: read('text-input'),
        textarea: read('textarea'),
        contenteditable: read('contenteditable'),
        checkbox: read('checkbox'),
        plain: read('plain'),
      };
    });

  const mouseProbe = await readProbeCursors();
  expect(mouseProbe.button).toContain('url(');
  expect(mouseProbe.link).toContain('url(');
  expect(mouseProbe.select).toContain('url(');
  expect(mouseProbe.textInput).toBe('text');
  expect(mouseProbe.textarea).toBe('text');
  expect(mouseProbe.contenteditable).toBe('text');
  expect(mouseProbe.checkbox).toContain('url(');
  expect(mouseProbe.plain).toContain('url(');

  await page.mouse.move(dockPoint.x, dockPoint.y);
  expect((await readCursorAt(dockPoint.x, dockPoint.y)).element).toContain('url(');

  const handButton = page.getByRole('button', { name: 'Hand' });
  await handButton.click();
  await expect(handButton).toHaveClass(/active/);
  await page.evaluate(
    (landmarks) => window.__sendGestureResults?.([landmarks]),
    createHandLandmarks(),
  );
  await expect(page.locator('html')).toHaveAttribute('data-pointer-source', 'gesture');
  await expect(page.locator('.cursor-arrow')).toBeVisible();
  expect((await readCursorAt(10, 100)).element).toBe('none');
  expect((await readCursorAt(dockPoint.x, dockPoint.y)).element).toBe('none');
  expect((await readCursorAt(chatPoint.x, chatPoint.y)).element).toBe('none');

  const gestureProbe = await readProbeCursors();
  expect(gestureProbe).toEqual({
    button: 'none',
    link: 'none',
    select: 'none',
    textInput: 'none',
    textarea: 'none',
    contenteditable: 'none',
    checkbox: 'none',
    plain: 'none',
  });
  await page.evaluate(() => document.getElementById('cursor-policy-probe')?.remove());

  const gesturePosition = await page.locator('.cursor-arrow').evaluate((arrow) => ({
    x: Number.parseFloat((arrow as HTMLElement).style.getPropertyValue('--x')),
    y: Number.parseFloat((arrow as HTMLElement).style.getPropertyValue('--y')),
  }));
  await page.mouse.move(gesturePosition.x + 9, gesturePosition.y);
  await expect(page.locator('html')).toHaveAttribute('data-pointer-source', 'gesture');
  await expect(page.locator('.cursor-arrow')).toBeVisible();

  await page.evaluate(() => {
    window.dispatchEvent(
      new PointerEvent('pointermove', {
        bubbles: true,
        pointerType: 'mouse',
        clientX: 100,
        clientY: 100,
      }),
    );
  });
  await expect(page.locator('html')).toHaveAttribute('data-pointer-source', 'gesture');

  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(page.locator('html')).toHaveAttribute('data-pointer-source', 'mouse');
  await expect(page.locator('.cursor-arrow')).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('html')).toHaveAttribute('data-pointer-source', 'gesture');

  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.locator('html')).toHaveAttribute('data-pointer-source', 'mouse');
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.locator('html')).toHaveAttribute('data-pointer-source', 'gesture');

  await page.mouse.move(10, 100);
  await expect(page.locator('html')).toHaveAttribute('data-pointer-source', 'mouse');
  await expect(page.locator('.cursor-arrow')).toHaveCount(0);
  expect((await readCursorAt(10, 100)).element).toContain('url(');

  await handButton.evaluate((button: HTMLButtonElement) => button.click());
  await expect(handButton).not.toHaveClass(/active/);
  await expect(page.locator('html')).toHaveAttribute('data-pointer-source', 'mouse');
  expect((await readCursorAt(10, 100)).element).toContain('url(');
});
