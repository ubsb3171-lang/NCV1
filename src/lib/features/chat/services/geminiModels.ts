export const GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.8-flash',
] as const;

export const STT_MODELS = [
  'gemini-3.8-flash',
  ...GEMINI_MODELS.filter((model) => model !== 'gemini-3.8-flash'),
] as const;
