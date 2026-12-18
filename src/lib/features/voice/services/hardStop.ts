const HARD_STOP =
  /^(?:please\s+)?(?:nova(?:\s*[,.:၊။-]\s*|\s+))?(?:stop(?:\s+(?:talking|it))?|wait(?:\s+a\s+second)?|hold\s+on|ရပ်(?:လိုက်)?(?:ပါ)?(?:ဦး)?|ခဏ(?:စောင့်)?(?:ပါ)?(?:ဦး)?)(?=$|[.!?,:;၊။-])/iu;

export function matchesHardStop(text: string): boolean {
  return HARD_STOP.test(text.trim());
}
