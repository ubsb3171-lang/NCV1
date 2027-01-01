import { classifyGeminiError } from '$lib/features/voice/services/geminiError';

export interface ChatErrorMessage {
  message: string;
  details: string;
  requiresSettings: boolean;
}

const ERROR_MESSAGES = {
  missingKey: 'Gemini API key မထည့်ရသေးပါ။',
  auth: 'API key မမှန်ပါ။ Settings မှာ ပြန်စစ်ပေးပါ။',
  network: 'အင်တာနက် ချိတ်မရပါ။ စစ်ပြီး ထပ်ကြိုးစားပါ။',
  quota: 'အသုံးပြုမှု ကန့်သတ်ချက် ပြည့်နေပါတယ်။ ခဏနေမှ စမ်းပါ။',
  server: 'ဝန်ဆောင်မှု ခဏ အလုပ်များနေပါတယ်။',
  modelMissing: 'ဒီ AI model ကို သုံးလို့မရတော့ပါ။ App ကို update လုပ်ပါ။',
  unsupportedLocation: 'သင့်တည်နေရာမှာ Gemini သုံးလို့မရပါ။',
  unknown: 'အဖြေ မရနိုင်ပါ။ ထပ်ကြိုးစားကြည့်ပါ။',
} as const;

function isMissingApiKey(raw: string): boolean {
  return /(?:api(?:\s+key)?|gemini\s+api\s+key).{0,40}(?:missing|not\s+set|empty|required)|(?:missing|not\s+set|empty|required).{0,40}(?:api(?:\s+key)?|gemini\s+api\s+key)/i.test(
    raw,
  );
}

function redactApiKeys(raw: string): string {
  return raw
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED]')
    .replace(/(["']?(?:api[_-]?key|apikey|key)["']?\s*[:=]\s*["']?)[^&\s"',}]+/gi, '$1[REDACTED]');
}

export function getChatErrorMessage(error: unknown): ChatErrorMessage {
  const classified = classifyGeminiError(error);
  const raw = classified.raw;
  const missingKey = isMissingApiKey(raw);
  const allModelsCoolingDown = /all configured gemini models are temporarily unavailable/i.test(
    raw,
  );
  const modelNoLongerAvailable = /this ai model is no longer available/i.test(raw);

  let message: string;
  if (missingKey) {
    message = ERROR_MESSAGES.missingKey;
  } else if (allModelsCoolingDown || classified.kind === 'server') {
    message = ERROR_MESSAGES.server;
  } else if (modelNoLongerAvailable || classified.kind === 'model_missing') {
    message = ERROR_MESSAGES.modelMissing;
  } else {
    switch (classified.kind) {
      case 'auth':
        message = ERROR_MESSAGES.auth;
        break;
      case 'network':
        message = ERROR_MESSAGES.network;
        break;
      case 'quota':
        message = ERROR_MESSAGES.quota;
        break;
      case 'unsupported_location':
        message = ERROR_MESSAGES.unsupportedLocation;
        break;
      default:
        message = ERROR_MESSAGES.unknown;
    }
  }

  return {
    message,
    details: redactApiKeys(raw),
    requiresSettings: missingKey || classified.kind === 'auth',
  };
}

export function getPhoneErrorMessage(error: unknown): string {
  const raw = classifyGeminiError(error).raw;
  const name = error instanceof Error ? error.name : '';
  const combined = `${name} ${raw}`;
  const classified = classifyGeminiError(error);

  if (
    isMissingApiKey(raw) ||
    classified.kind !== 'unknown' ||
    /Gemini|API key|model|cooling down/i.test(raw)
  ) {
    return getChatErrorMessage(error).message;
  }
  if (/notallowederror|permission denied|microphone|audio input|device not found/i.test(combined)) {
    return 'မိုက်ခရိုဖုန်း အသုံးပြုခွင့် မရပါ။ စစ်ဆေးပြီး ထပ်ကြိုးစားပါ။';
  }
  if (/\bSTT\b|speech|transcrib|PCM|recognition/i.test(raw)) {
    return 'စကားသံကို စာသားပြောင်းမရပါ။ ထပ်ကြိုးစားကြည့်ပါ။';
  }
  if (/\bTTS\b|synth|speech audio/i.test(raw)) {
    return 'အသံပြန်ဖတ်မရပါ။ ထပ်ကြိုးစားကြည့်ပါ။';
  }
  return 'လုပ်ဆောင်မှု မအောင်မြင်ပါ။ ထပ်ကြိုးစားကြည့်ပါ။';
}
