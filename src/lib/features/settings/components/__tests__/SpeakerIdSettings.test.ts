import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';

const mocks = vi.hoisted(() => ({ status: vi.fn() }));

vi.mock('$lib/features/voice/services/speakerIdService', () => ({
  speakerIdService: { status: mocks.status },
  computeVadVoicedMs: vi.fn(),
  isEnrollmentVoicedTimeEnough: vi.fn(),
  trimSilence: vi.fn(),
}));
vi.mock('$lib/features/voice/services/vadService', () => ({
  vadAvailable: vi.fn(),
  vadProcess: vi.fn(),
  vadReset: vi.fn(),
}));

import SpeakerIdSettings from '../SpeakerIdSettings.svelte';

describe('SpeakerIdSettings', () => {
  beforeEach(() => {
    mocks.status.mockResolvedValue({
      modelInstalled: true,
      modelSha256: 'safe-test-hash',
      ownerEnrolled: false,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('keeps the model hash inside a collapsed Advanced section', async () => {
    render(SpeakerIdSettings);
    const hash = await screen.findByText('SHA-256: safe-test-hash');
    const advanced = hash.closest('details');

    expect(advanced).not.toBeNull();
    expect(advanced?.open).toBe(false);
  });
});
