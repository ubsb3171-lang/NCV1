import type { NormalizedLandmark } from '@mediapipe/tasks-vision';

export type HandSide = 'left' | 'right';

export function physicalHandSide(
  handedness: string | undefined,
  inputMirrored: boolean,
): HandSide | null {
  if (handedness !== 'Left' && handedness !== 'Right') return null;
  if (inputMirrored) return handedness === 'Left' ? 'left' : 'right';
  return handedness === 'Left' ? 'right' : 'left';
}

export function identifyHands(
  landmarks: NormalizedLandmark[][],
  handedness: Array<Array<{ categoryName?: string }>> = [],
  inputMirrored = false,
): Partial<Record<HandSide, NormalizedLandmark[]>> {
  const hands: Partial<Record<HandSide, NormalizedLandmark[]>> = {};
  const unassigned: NormalizedLandmark[][] = [];

  landmarks.forEach((handLandmarks, index) => {
    const side = physicalHandSide(handedness[index]?.[0]?.categoryName, inputMirrored);
    if (side && !hands[side]) {
      hands[side] = handLandmarks;
    } else {
      unassigned.push(handLandmarks);
    }
  });

  for (const handLandmarks of unassigned) {
    if (!hands.right) hands.right = handLandmarks;
    else if (!hands.left) hands.left = handLandmarks;
  }

  return hands;
}
