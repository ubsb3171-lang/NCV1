/**
 * Chat and voice share one model order. gemini-3.5-flash-lite is first: it is Google's fastest 3.5
 * model and its default thinking level is "minimal", which keeps time-to-first-token low. The slower
 * gemini-3.8-flash (default thinking "medium", cannot go lower) is last-resort only.
 */
export const GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.8-flash',
] as const;

/** Models used for audio input (cloud STT and direct-audio calls). Same order as chat. */
export const STT_MODELS = GEMINI_MODELS;
