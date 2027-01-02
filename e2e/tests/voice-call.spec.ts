import { expect, test } from '@playwright/test';
import { mockTauriBridge } from './helpers/mockTauri';

test('phone call can be retried after a microphone error and closed separately', async ({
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

  const callDialog = page.getByRole('region', { name: 'အသံဖြင့် စကားပြောမည်' });
  await expect(callDialog).toBeVisible();
  await expect(page.getByRole('status')).toContainText('ခေါ်ဆိုမှုတွင် ပြဿနာဖြစ်နေသည်');
  await expect(page.getByRole('alert')).toContainText(
    'မိုက်ခရိုဖုန်း အသုံးပြုခွင့် မရပါ။ စစ်ဆေးပြီး ထပ်ကြိုးစားပါ။',
  );
  await expect(page.getByRole('alert')).not.toContainText('Microphone access denied in test');

  const retryButton = page.getByRole('button', { name: 'ပြန်လည်ခေါ်ဆိုမည်' });
  await expect(retryButton).toBeVisible();
  await retryButton.click();
  await expect(callDialog).toBeVisible();
  await expect(retryButton).toBeVisible();

  await page.getByRole('button', { name: 'ပိတ်မည်' }).click();
  await expect(callDialog).toHaveCount(0);
});

test('phone back face shows Memory and flipping does not end the call', async ({ page }) => {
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
  const phoneWindow = page.locator('.chat-window-wrapper');
  const callDialog = page.getByRole('region', { name: 'အသံဖြင့် စကားပြောမည်' });
  await expect(callDialog).toBeVisible();
  const front = phoneWindow.locator('.front-face');
  const back = phoneWindow.locator('.back-face');

  await front.getByRole('button', { name: 'Toggle view' }).click();
  await expect(front).toHaveAttribute('inert', '');
  await expect(back).not.toHaveAttribute('inert', '');
  await expect(back.getByRole('button', { name: 'Memory' })).toBeVisible();
  await expect(back.locator('.back-face-content svg')).toHaveCount(0);
  await back.getByRole('button', { name: 'Toggle view' }).click();
  await expect(front).not.toHaveAttribute('inert', '');
  await expect(phoneWindow).toBeVisible();
  await expect(callDialog).toBeVisible();
});

test('CC opens the current exchange and full transcript view keeps the call running', async ({
  page,
}) => {
  await mockTauriBridge(page);
  await page.addInitScript(() => {
    class TestAudioContext {
      sampleRate = 16_000;
      state = 'running';
      destination = {};
      async resume() {}
      async close() {
        this.state = 'closed';
      }
      createMediaStreamSource() {
        return { connect() {}, disconnect() {} };
      }
      createScriptProcessor() {
        return { onaudioprocess: null, connect() {}, disconnect() {} };
      }
      createGain() {
        return { gain: { value: 1 }, connect() {}, disconnect() {} };
      }
    }
    Object.defineProperty(window, 'AudioContext', {
      configurable: true,
      value: TestAudioContext,
    });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }),
      },
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Phone' }).click();
  await expect(page.getByRole('status')).toContainText('နားထောင်နေသည်');

  const ccButton = page.getByRole('button', { name: 'စာတန်း' });
  await ccButton.click();
  await expect(ccButton).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.caption-exchange')).toBeVisible();
  await expect(page.locator('.call-visualizer.compact')).toBeVisible();
  await page.getByRole('button', { name: 'မှတ်တမ်းအပြည့်' }).click();
  await expect(page.locator('.conversation')).toBeVisible();
  await page.getByRole('button', { name: 'call သို့ ပြန်' }).click();
  await expect(page.locator('.call-visualizer')).toBeVisible();
  await expect(page.getByRole('status')).toContainText('နားထောင်နေသည်');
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

  // Edge resizing changes one dimension; corner resizing changes both.
  const phoneRight = phoneCard.getByRole('button', { name: 'Resize right edge' });
  const rightBox = await phoneRight.boundingBox();
  const beforeRightResize = await phoneCard.boundingBox();
  if (!rightBox || !beforeRightResize) throw new Error('missing resize handle');
  await page.mouse.move(rightBox.x + rightBox.width / 2, rightBox.y + rightBox.height / 2);
  await expect(phoneRight).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await page.mouse.down();
  await page.mouse.move(rightBox.x + rightBox.width / 2 + 48, rightBox.y + rightBox.height / 2);
  await page.mouse.up();
  await expect
    .poll(async () => (await phoneCard.boundingBox())?.width ?? 0)
    .toBeGreaterThan(beforeRightResize.width);
  expect((await phoneCard.boundingBox())?.height).toBe(beforeRightResize.height);

  const topRight = phoneCard.getByRole('button', { name: 'Resize top-right corner' });
  const cornerBox = await topRight.boundingBox();
  const beforeCornerResize = await phoneCard.boundingBox();
  if (!cornerBox || !beforeCornerResize) throw new Error('missing corner handle');
  await page.mouse.move(cornerBox.x + cornerBox.width / 2, cornerBox.y + cornerBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    cornerBox.x + cornerBox.width / 2 + 32,
    cornerBox.y + cornerBox.height / 2 - 32,
  );
  await page.mouse.up();
  await expect
    .poll(async () => (await phoneCard.boundingBox())?.width ?? 0)
    .toBeGreaterThan(beforeCornerResize.width);
  await expect
    .poll(async () => (await phoneCard.boundingBox())?.height ?? 0)
    .toBeGreaterThan(beforeCornerResize.height);

  const maxWidth = 800;
  const maxWidthHandle = await phoneCard
    .getByRole('button', { name: 'Resize right edge' })
    .boundingBox();
  if (!maxWidthHandle) throw new Error('missing right resize handle');
  await page.mouse.move(
    maxWidthHandle.x + maxWidthHandle.width / 2,
    maxWidthHandle.y + maxWidthHandle.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    maxWidthHandle.x + maxWidthHandle.width / 2 + 500,
    maxWidthHandle.y + maxWidthHandle.height / 2,
  );
  await page.mouse.up();
  await expect.poll(async () => (await phoneCard.boundingBox())?.width ?? 0).toBe(maxWidth);

  const minWidthHandle = await phoneCard
    .getByRole('button', { name: 'Resize left edge' })
    .boundingBox();
  if (!minWidthHandle) throw new Error('missing left resize handle');
  await page.mouse.move(
    minWidthHandle.x + minWidthHandle.width / 2,
    minWidthHandle.y + minWidthHandle.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    minWidthHandle.x + minWidthHandle.width / 2 + 500,
    minWidthHandle.y + minWidthHandle.height / 2,
  );
  await page.mouse.up();
  await expect.poll(async () => (await phoneCard.boundingBox())?.width ?? 0).toBe(380);
});

test('ending an active call keeps the card open and allows calling again', async ({ page }) => {
  await mockTauriBridge(page);
  await page.addInitScript(() => {
    class TestAudioContext {
      sampleRate = 16_000;
      state = 'running';
      destination = {};
      async resume() {}
      async close() {
        this.state = 'closed';
      }
      createMediaStreamSource() {
        return { connect() {}, disconnect() {} };
      }
      createScriptProcessor() {
        return { onaudioprocess: null, connect() {}, disconnect() {} };
      }
      createGain() {
        return { gain: { value: 1 }, connect() {}, disconnect() {} };
      }
    }

    Object.defineProperty(window, 'AudioContext', {
      configurable: true,
      value: TestAudioContext,
    });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }),
      },
    });
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Phone' }).click();
  const callDialog = page.getByRole('region', { name: 'အသံဖြင့် စကားပြောမည်' });
  await expect(page.getByRole('status')).toContainText('နားထောင်နေသည်');

  await page.getByRole('button', { name: 'ခေါ်ဆိုမှု ရပ်မည်' }).click();
  await expect(callDialog).toBeVisible();
  await expect(page.getByRole('button', { name: 'ပြန်လည်ခေါ်ဆိုမည်' })).toBeVisible();

  await page.getByRole('button', { name: 'ပြန်လည်ခေါ်ဆိုမည်' }).click();
  await expect(page.getByRole('status')).toContainText('နားထောင်နေသည်');
  await expect(callDialog).toBeVisible();
  await expect(page.locator('.call-duration')).toHaveText('00:00');
  await page.waitForTimeout(1100);
  await expect(page.locator('.call-duration')).not.toHaveText('00:00');
  await page.getByRole('button', { name: 'ခေါ်ဆိုမှု ရပ်မည်' }).click();
  await page.getByRole('button', { name: 'ပြန်လည်ခေါ်ဆိုမည်' }).click();
  await expect(page.locator('.call-duration')).toHaveText('00:00');
  await page.getByRole('button', { name: 'ခေါ်ဆိုမှု ရပ်မည်' }).click();
  await page.getByRole('button', { name: 'ပိတ်မည်' }).click();
});

test('phone conversation scrolls with the mouse wheel', async ({ page }) => {
  await mockTauriBridge(page);
  await page.addInitScript(() => {
    class TestAudioContext {
      sampleRate = 16_000;
      state = 'running';
      destination = {};
      async resume() {}
      async close() {
        this.state = 'closed';
      }
      createMediaStreamSource() {
        return { connect() {}, disconnect() {} };
      }
      createScriptProcessor() {
        return { onaudioprocess: null, connect() {}, disconnect() {} };
      }
      createGain() {
        return { gain: { value: 1 }, connect() {}, disconnect() {} };
      }
    }
    Object.defineProperty(window, 'AudioContext', {
      configurable: true,
      value: TestAudioContext,
    });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }),
      },
    });
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Phone' }).click();
  await page.getByRole('button', { name: 'စာတန်း' }).click();
  await page.getByRole('button', { name: 'မှတ်တမ်းအပြည့်' }).click();
  const conversation = page.locator('.conversation');
  await expect(conversation).toBeVisible();
  await conversation.evaluate((element) => {
    for (let index = 0; index < 30; index += 1) {
      const message = document.createElement('article');
      message.className = 'message';
      message.textContent = `Conversation line ${index}`;
      element.append(message);
    }
  });

  const box = await conversation.boundingBox();
  if (!box) throw new Error('missing conversation box');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 220);
  await expect.poll(() => conversation.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
});
