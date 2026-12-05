export const HAND_LOST_GRACE_MS = 400;

export function createHandLossGrace(onExpire: () => void, delayMs = HAND_LOST_GRACE_MS) {
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  return {
    schedule() {
      if (timeoutId !== null) return;
      timeoutId = setTimeout(() => {
        timeoutId = null;
        onExpire();
      }, delayMs);
    },
    cancel() {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
    },
  };
}
