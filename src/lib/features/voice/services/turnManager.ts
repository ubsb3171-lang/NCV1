/**
 * turnManager.ts
 *
 * Pure TypeScript (no Svelte, no DOM beyond AbortController). Owns "which conversational turn is
 * current" for the phone call. Starting a new turn, or cancelling, aborts the previous turn's
 * signal so STT / Gemini streaming / TTS work belonging to it can stop and its late results are ignored.
 */

export interface Turn {
  readonly id: number;
  readonly signal: AbortSignal;
  /** True while this turn has not been superseded or cancelled. */
  isCurrent(): boolean;
}

export function createTurnManager() {
  let counter = 0;
  let controller: AbortController | null = null;
  let currentId = 0;

  function cancel(): void {
    controller?.abort();
    controller = null;
    currentId = 0;
  }

  function begin(): Turn {
    cancel();
    const own = new AbortController();
    controller = own;
    const id = ++counter;
    currentId = id;
    return {
      id,
      signal: own.signal,
      isCurrent: () => currentId === id && !own.signal.aborted,
    };
  }

  return {
    begin,
    cancel,
    get currentId() {
      return currentId;
    },
  };
}

export type TurnManager = ReturnType<typeof createTurnManager>;
