/**
 * Aborts a streaming request that produces no token within `ms`, so a stalled Gemini call cannot
 * leave the call stuck on "thinking". Once a chunk arrives the timer is gone: slow but
 * progressing answers are never cut off.
 */
export interface FirstTokenGuard {
  signal: AbortSignal;
  /** Call for every received chunk. */
  touch(): void;
  timedOut(): boolean;
  dispose(): void;
}

export function createFirstTokenGuard(
  parent: AbortSignal | undefined,
  ms: number,
): FirstTokenGuard {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let didTimeOut = false;
  const abortFromParent = () => controller.abort();

  if (parent?.aborted) {
    controller.abort();
  } else {
    parent?.addEventListener('abort', abortFromParent, { once: true });
    timer = setTimeout(() => {
      didTimeOut = true;
      controller.abort();
    }, ms);
  }

  const clear = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };

  return {
    signal: controller.signal,
    touch: clear,
    timedOut: () => didTimeOut,
    dispose: () => {
      clear();
      parent?.removeEventListener('abort', abortFromParent);
    },
  };
}
