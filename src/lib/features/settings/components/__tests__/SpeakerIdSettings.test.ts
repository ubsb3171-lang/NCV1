import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import SpeakerIdSettings from '../SpeakerIdSettings.svelte';
import { voiceSettings } from '../../stores/voiceSettingsStore.svelte';
import { speakerIdService } from '$lib/features/voice/services/speakerIdService';

describe('SpeakerIdSettings', () => {
  beforeEach(() => {
    localStorage.clear();
    voiceSettings.setAutoGainControl(true);
    voiceSettings.setSpeakerIdEnabled(true);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('refreshes status once on mount and again when AGC changes without looping', async () => {
    const statusSpy = vi
      .spyOn(speakerIdService, 'status')
      .mockImplementation(async (agc?: boolean) => ({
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

    expect(statusSpy).toHaveBeenCalledTimes(1);
    expect(statusSpy).toHaveBeenCalledWith(true);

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

    expect(statusSpy).toHaveBeenCalledTimes(2);
    expect(statusSpy).toHaveBeenLastCalledWith(false);
  });
});
