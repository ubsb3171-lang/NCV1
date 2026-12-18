const HARD_STOP =
  /^(?:please\s+)?(?:nova(?:\s*[,.:၊။-]\s*|\s+))?(?:stop|wait|ရပ်(?:လိုက်|ပါ)?|ခဏ(?:စောင့်)?)(?=$|[.!?,:;၊။-])/iu;

export function matchesHardStop(text: string): boolean {
  return HARD_STOP.test(text.trim());
}
