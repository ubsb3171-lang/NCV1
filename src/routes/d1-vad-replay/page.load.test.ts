import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ devToolsAvailable: vi.fn() }));

vi.mock('$lib/features/voice/services/devRecorder', () => ({
  devToolsAvailable: mocks.devToolsAvailable,
}));

import { load } from './+page';

describe('/d1-vad-replay route guard', () => {
  beforeEach(() => {
    mocks.devToolsAvailable.mockReset();
  });

  it('redirects to the app when developer tools are unavailable (release build)', () => {
    mocks.devToolsAvailable.mockReturnValue(false);
    let thrown: unknown;
    try {
      load();
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toMatchObject({ status: 307, location: '/' });
  });

  it('loads normally in dev or with VITE_NOVA_DEV_TOOLS=1', () => {
    mocks.devToolsAvailable.mockReturnValue(true);
    expect(() => load()).not.toThrow();
  });
});
