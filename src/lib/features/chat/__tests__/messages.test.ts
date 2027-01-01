import { describe, expect, it } from 'vitest';
import { getChatErrorMessage, getPhoneErrorMessage } from '../messages';

describe('getChatErrorMessage', () => {
  it.each([
    [
      'missing key',
      new Error('API Key is missing. Please set it in Settings.'),
      'Gemini API key မထည့်ရသေးပါ\u104B',
      true,
    ],
    [
      'auth',
      { status: 401, message: 'Unauthorized' },
      'API key မမှန်ပါ။ Settings မှာ ပြန်စစ်ပေးပါ။',
      true,
    ],
    ['network', new Error('Failed to fetch'), 'အင်တာနက် ချိတ်မရပါ။ စစ်ပြီး ထပ်ကြိုးစားပါ။', false],
    [
      'quota',
      { status: 429, message: 'Quota exceeded' },
      'အသုံးပြုမှု ကန့်သတ်ချက် ပြည့်နေပါတယ်။ ခဏနေမှ စမ်းပါ။',
      false,
    ],
    ['server', { status: 503, message: 'Unavailable' }, 'ဝန်ဆောင်မှု ခဏ အလုပ်များနေပါတယ်။', false],
    [
      'cooldown',
      new Error(
        'All configured Gemini models are temporarily unavailable. Please try again later.',
      ),
      'ဝန်ဆောင်မှု ခဏ အလုပ်များနေပါတယ်။',
      false,
    ],
    [
      'model missing',
      new Error('This AI model is no longer available. Please update the application.'),
      'ဒီ AI model ကို သုံးလို့မရတော့ပါ။ App ကို update လုပ်ပါ။',
      false,
    ],
    [
      'unsupported location',
      new Error('User location is not supported for the API use.'),
      'သင့်တည်နေရာမှာ Gemini သုံးလို့မရပါ။',
      false,
    ],
    ['unknown', new Error('Unexpected failure'), 'အဖြေ မရနိုင်ပါ။ ထပ်ကြိုးစားကြည့်ပါ။', false],
  ])('maps %s errors', (_name, error, expected, requiresSettings) => {
    expect(getChatErrorMessage(error)).toMatchObject({
      message: expected,
      requiresSettings,
    });
  });

  it('redacts API keys from the collapsed error details', () => {
    const apiKey = `AIzaSyA${'2'.repeat(30)}`;
    const result = getChatErrorMessage(new Error(`HTTP 403: Invalid API key key=${apiKey}`));

    expect(result.details).toContain('[REDACTED]');
    expect(result.details).not.toContain(apiKey);
  });

  it.each([
    [
      'Rust STT engine error',
      'STT engine ပျက်နေပါတယ်',
      'စကားသံကို စာသားပြောင်းမရပါ။ ထပ်ကြိုးစားကြည့်ပါ။',
    ],
    ['Rust TTS engine error', 'TTS engine ပျက်နေပါတယ်', 'အသံပြန်ဖတ်မရပါ။ ထပ်ကြိုးစားကြည့်ပါ။'],
    [
      'microphone permission error',
      Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }),
      'မိုက်ခရိုဖုန်း အသုံးပြုခွင့် မရပါ။ စစ်ဆေးပြီး ထပ်ကြိုးစားပါ။',
    ],
  ])('maps %s to Burmese without exposing developer detail', (_name, error, expected) => {
    expect(getPhoneErrorMessage(error)).toBe(expected);
  });
});
