import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import { voiceSettings } from '../../stores/voiceSettingsStore.svelte';
import { speakerIdService } from '$lib/features/voice/services/speakerIdService';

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
    localStorage.clear();
    voiceSettings.setAutoGainControl(true);
    voiceSettings.setSpeakerIdEnabled(true);
    mocks.status.mockReset();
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

  it('refreshes status once on mount and again when AGC changes without looping', async () => {
    mocks.status.mockImplementation(async (agc?: boolean) => ({
      modelInstalled: true,
      modelSha256: 'abc',
      ownerEnrolled: true,
      ownerName: 'Owner',
      needsReenroll: false,
      captureMismatch: agc === false,
    }));

    render(SpeakerIdSettings);

    await waitFor(() => {
      expect(screen.getByText('Owner voice: Owner')).toBeTruthy();
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    await tick();

    expect(speakerIdService.status).toHaveBeenCalledTimes(1);
    expect(speakerIdService.status).toHaveBeenCalledWith(true);

    voiceSettings.setAutoGainControl(false);
    await waitFor(() => {
      expect(
        screen.getByText(
          'Call AGC setting differs from enrollment; re-enroll if recognition drops.',
        ),
      ).toBeTruthy();
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    await tick();

    expect(speakerIdService.status).toHaveBeenCalledTimes(2);
    expect(speakerIdService.status).toHaveBeenLastCalledWith(false);
  });

  it('keeps the model hash inside a collapsed Advanced section', async () => {
    render(SpeakerIdSettings);
    const hash = await screen.findByText('SHA-256: safe-test-hash');
    const advanced = hash.closest('details');

    expect(advanced).not.toBeNull();
    expect(advanced?.open).toBe(false);
  });
});
