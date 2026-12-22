export interface HardStopMatch {
  matched: boolean;
  /** What the user said after the command, e.g. "I want another one" in "stop, I want another one". */
  remainder: string;
}

const NAME = String.raw`(?:nova|နိုဗာ|နိုဝါ|နိုးဗာ)`;
const VOCATIVE = String.raw`(?:${NAME}(?:\s*[,.:၊။-]\s*|\s+))?`;
const EN_COMMAND = String.raw`(?:stop(?:\s+(?:talking|speaking|it|that|now))?|wait(?:\s+a\s+(?:second|moment|minute|sec))?|hold\s+on|one\s+(?:second|moment)|pause|be\s+quiet|enough)(?:\s+please)?`;
const MY_COMMAND = String.raw`(?:ရပ်(?:လိုက်)?(?:ပါ)?(?:ဦး)?|ခဏ(?:စောင့်)?(?:နေ)?(?:ပါ)?(?:ဦး)?|တိတ်(?:ပါ)?(?:ဦး)?)`;
/** English commands end the utterance or a clause; Burmese has no spaces, so a space also ends one. */
const EN = new RegExp(String.raw`^(?:please\s+)?${VOCATIVE}${EN_COMMAND}(?=$|[.!?,:;၊။-])`, 'iu');
const MY = new RegExp(String.raw`^${VOCATIVE}${MY_COMMAND}(?=$|\s|[.!?,:;၊။-])`, 'iu');

/**
 * A direct command to Nova to stop talking. Only commands at the start of the utterance count,
 * so "I can't wait" or "I told Nova" do not stop her. A command alone is a pure stop; anything
 * after it is returned as the remainder.
 */
export function parseHardStop(text: string): HardStopMatch {
  const trimmed = text.trim();
  const match = EN.exec(trimmed) ?? MY.exec(trimmed);
  if (!match) return { matched: false, remainder: '' };
  const remainder = trimmed.slice(match[0].length).replace(/^[\s.!?,:;၊။-]+/u, '');
  return { matched: true, remainder };
}

export function matchesHardStop(text: string): boolean {
  return parseHardStop(text).matched;
}
