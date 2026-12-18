const HARD_STOP = /(?:^|\s)(?:stop|wait|nova|နိုဗာ|နိုဝါ|နိုးဗာ|ရပ်(?:လိုက်)?|ခဏ)(?:[.!?၊။]|$)/iu;

export function matchesHardStop(text: string): boolean {
  return HARD_STOP.test(text.trim());
}
