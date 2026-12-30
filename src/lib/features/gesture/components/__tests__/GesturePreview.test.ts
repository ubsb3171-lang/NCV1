import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';

const gesture = vi.hoisted(() => ({
  isCameraActive: true,
  mediaStream: null,
  isHandDetected: false,
  interactionState: 'DRAGGING',
  isDragging: false,
  firstBlockingGuard: 'MOUSE',
  minEdgeInfo: { landmarkIdx: 0, edge: 'right', dist: 0.1 },
  edgeGuardActive: true,
  edgeGuardHintActive: false,
  debugHudEnabled: false,
  debugMetrics: {
    detectionFps: 0,
    captureToCursorMs: 0,
    handLostRate: 0,
    dragLagPx: 0,
  },
  stopGesture: vi.fn(),
}));

vi.mock('$lib/features/gesture/stores/gestureStore.svelte', () => ({
  gestureStore: gesture,
}));

import GesturePreview from '../GesturePreview.svelte';

describe('GesturePreview HUD labels', () => {
  beforeEach(() => {
    gesture.debugHudEnabled = false;
  });

  afterEach(() => cleanup());

  it('hides debug labels and the unverified model status in the normal HUD', () => {
    render(GesturePreview);

    expect(screen.getByText('GESTURE HUD')).toBeTruthy();
    expect(screen.queryByText('HAND DETECTOR v1.0')).toBeNull();
    expect(screen.queryByText('GUARD:')).toBeNull();
    expect(screen.queryByText('EDGE:')).toBeNull();
    expect(screen.queryByText('MODEL:')).toBeNull();
  });

  it('shows guard and edge details only when debug HUD is enabled', () => {
    gesture.debugHudEnabled = true;
    render(GesturePreview);

    expect(screen.getByText('GUARD:')).toBeTruthy();
    expect(screen.getByText('EDGE:')).toBeTruthy();
  });
});
