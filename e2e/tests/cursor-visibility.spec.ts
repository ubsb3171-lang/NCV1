import { expect, test } from '@playwright/test';
import { mockTauriBridge } from './helpers/mockTauri';

declare global {
  interface Window {
    __sendGestureResults?: (landmarks: Array<Array<{ x: number; y: number; z: number }>>) => void;
  }
}

// The mouse dot is the single cursor over buttons, links and other non-text elements;
// text-entry elements keep the native I-beam.
const MOUSE_DOT = 'data:image/svg+xml';

function createHandLandmarks() {
  const landmarks = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  landmarks[0] = { x: 0.6, y: 0.5, z: 0 };
  landmarks[4] = { x: 0.6, y: 0.25, z: 0 };
  landmarks[8] = { x: 0.8, y: 0.25, z: 0 };
  landmarks[9] = { x: 0.6, y: 0.4, z: 0 };
  landmarks[12] = { x: 0.8, y: 0.4, z: 0 };
  return landmarks;
}

test('unifies the OS and gesture cursor and keeps the I-beam on text entry', async ({ page }) => {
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
  expect((await readCursorAt(dockPoint.x, dockPoint.y)).element).toContain(MOUSE_DOT);

  const hub = page.getByRole('button', { name: 'AETHER Control Hub' });
  const hubBox = await hub.boundingBox();
  expect(hubBox).not.toBeNull();
  expect(
    (await readCursorAt(hubBox!.x + hubBox!.width / 2, hubBox!.y + hubBox!.height / 2)).element,
  ).toContain(MOUSE_DOT);

  await dockButton.click();
  const chatInput = page.getByPlaceholder('Write a message...');
  await expect(chatInput).toBeVisible();
  const chatBox = await chatInput.boundingBox();
  expect(chatBox).not.toBeNull();
  const chatPoint = {
    x: chatBox!.x + chatBox!.width / 2,
    y: chatBox!.y + chatBox!.height / 2,
  };
  expect((await readCursorAt(chatPoint.x, chatPoint.y)).element).toBe('text');

  // Cursor per element type under the mouse pointer source (cascade check on injected elements).
  const cursors = await page.evaluate(() => {
    const host = document.createElement('div');
    host.innerHTML = `
      <button id="c-button">b</button>
      <a id="c-link" href="#x">l</a>
      <div id="c-role" role="button" tabindex="0">r</div>
      <label id="c-label">label</label>
      <select id="c-select"><option>a</option></select>
      <input id="c-text" type="text" />
      <input id="c-search" type="search" />
      <textarea id="c-textarea"></textarea>
      <div id="c-editable" contenteditable="true">e</div>
      <div id="c-not-editable" contenteditable="false">n</div>
      <input id="c-checkbox" type="checkbox" />
      <input id="c-submit" type="submit" value="s" />
      <div id="c-plain">p</div>`;
    document.body.appendChild(host);
    const result: Record<string, string> = {};
    for (const el of Array.from(host.querySelectorAll('[id^="c-"]'))) {
      result[el.id] = getComputedStyle(el).cursor;
    }
    host.remove();
    return result;
  });
  for (const id of [
    'c-button',
    'c-link',
    'c-role',
    'c-label',
    'c-select',
    'c-checkbox',
    'c-submit',
    'c-plain',
    'c-not-editable',
  ]) {
    expect(cursors[id], id).toContain(MOUSE_DOT);
  }
  for (const id of ['c-text', 'c-search', 'c-textarea', 'c-editable']) {
    expect(cursors[id], id).toBe('text');
  }

  await page.mouse.move(dockPoint.x, dockPoint.y);
  expect((await readCursorAt(dockPoint.x, dockPoint.y)).element).toContain(MOUSE_DOT);

  const handButton = page.getByRole('button', { name: 'Hand' });
  const handBox = await handButton.boundingBox();
  expect(handBox).not.toBeNull();
  await handButton.click();
  await expect(handButton).toHaveClass(/active/);
  await page.evaluate(
    (landmarks) => window.__sendGestureResults?.([landmarks]),
    createHandLandmarks(),
  );
  await expect(page.locator('html')).toHaveAttribute('data-pointer-source', 'gesture');
  await expect(page.locator('.virtual-cursor .cursor-dot')).toBeVisible();
  expect((await readCursorAt(10, 100)).element).toBe('none');
  expect((await readCursorAt(dockPoint.x, dockPoint.y)).element).toBe('none');
  expect((await readCursorAt(chatPoint.x, chatPoint.y)).element).toBe('none');

  // Small 2px mouse jitter from the current mouse position stays below the 6px takeover threshold.
  await page.mouse.move(handBox!.x + handBox!.width / 2 + 2, handBox!.y + handBox!.height / 2);
  await expect(page.locator('html')).toHaveAttribute('data-pointer-source', 'gesture');
  await expect(page.locator('.virtual-cursor .cursor-dot')).toBeVisible();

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
  await expect(page.locator('.virtual-cursor')).toHaveCount(0);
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
  await expect(page.locator('.virtual-cursor')).toHaveCount(0);
  expect((await readCursorAt(10, 100)).element).toContain('url(');

  await handButton.evaluate((button: HTMLButtonElement) => button.click());
  await expect(handButton).not.toHaveClass(/active/);
  await expect(page.locator('html')).toHaveAttribute('data-pointer-source', 'mouse');
  expect((await readCursorAt(10, 100)).element).toContain('url(');
});
