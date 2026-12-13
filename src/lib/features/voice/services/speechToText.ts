import { GoogleGenAI } from '@google/genai';
import { STT_MODELS } from '$lib/features/chat/services/geminiModels';
import { getApiKey } from '$lib/features/chat/services/geminiService';
import { voiceSettings } from '$lib/features/settings/stores/voiceSettingsStore.svelte';
import { createCloudStt } from './cloudStt';
import { transcribePcm } from './sttService';

const cloud = createCloudStt({
  models: STT_MODELS,
  timeoutMs: 15000,
  local: transcribePcm,
  generate: async (request) => {
    const apiKey = await getApiKey();
    if (!apiKey) throw Object.assign(new Error('API Key is missing'), { status: 401 });
    const ai = new GoogleGenAI({ apiKey });
    return ai.models.generateContent(request as Parameters<typeof ai.models.generateContent>[0]);
  },
});

export const resetCloudStt = () => cloud.reset();

export async function speechToText(pcm: Float32Array, rate: number, signal?: AbortSignal) {
  if (voiceSettings.sttMode === 'local') {
    if (!('__TAURI_INTERNALS__' in window)) {
      throw new Error('Web မှာ အသံသုံးရန် Settings → Phone → STT မှာ Cloud ကို ရွေးပါ');
    }
    return { text: await transcribePcm(pcm, rate), note: '' };
  }
  const result = await cloud.transcribe(pcm, rate, signal);
  const note = result.error
    ? `Cloud STT မရလို့ Local သုံးထားပါသည် (${result.error.kind}): ${result.error.raw}`
    : '';
  return { text: result.text, note };
}

/**
 * Fallback after a direct-audio failure: Local STT on desktop (fast, no network), Cloud STT on web.
 * Cloud STT is not retried on desktop here: it just failed or timed out through the same network.
 */
export async function speechToTextFallback(pcm: Float32Array, rate: number, signal?: AbortSignal) {
  if ('__TAURI_INTERNALS__' in window) {
    return { text: await transcribePcm(pcm, rate), note: '' };
  }
  const result = await cloud.transcribe(pcm, rate, signal);
  return { text: result.text, note: '' };
}
