import type { Page } from '@playwright/test';

export async function mockTauriBridge(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.assign(window, {
      __TAURI_INTERNALS__: {
        metadata: {
          currentWindow: { label: 'main' },
          currentWebview: { windowLabel: 'main', label: 'main' },
        },
        invoke: async (command: string) => (command === 'plugin:window|is_maximized' ? true : 1),
        transformCallback: () => 1,
        unregisterCallback: () => {},
      },
    });
  });
}
