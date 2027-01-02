import { GoogleGenAI } from '@google/genai';
import { STT_MODELS } from '$lib/features/chat/services/geminiModels';
import { getApiKey } from '$lib/features/chat/services/geminiService';
import { voiceSettings } from '$lib/features/settings/stores/voiceSettingsStore.svelte';
import { count } from './callMetrics';
import { createCloudStt } from './cloudStt';
import { transcribePcm } from './sttService';
import { sharedModelCooldown } from '$lib/features/chat/services/modelCooldown';

const cloud = createCloudStt({
  models: STT_MODELS,
  timeoutMs: 15000,
  local: transcribePcm,
  generate: async (request) => {
    count('stt_gemini_request'); // every Gemini call: retries and model rotation included
    const apiKey = await getApiKey();
    if (!apiKey) throw Object.assign(new Error('API Key is missing'), { status: 401 });
    sharedModelCooldown.activateApiKey(apiKey);
    const ai = new GoogleGenAI({ apiKey });
    return ai.models.generateContent(request as Parameters<typeof ai.models.generateContent>[0]);
  },
});

const cloudOnly = createCloudStt({
  models: STT_MODELS,
  timeoutMs: 8000,
  local: async () => {
    throw new Error('Local fallback is handled by the STT router.');
  },
  generate: async (request) => {
    count('stt_gemini_request');
    const apiKey = await getApiKey();
    if (!apiKey) throw Object.assign(new Error('API Key is missing'), { status: 401 });
    sharedModelCooldown.activateApiKey(apiKey);
    const ai = new GoogleGenAI({ apiKey });
    return ai.models.generateContent(request as Parameters<typeof ai.models.generateContent>[0]);
  },
});

export async function transcribeCloudOnly(
  pcm: Float32Array,
  rate: number,
  signal?: AbortSignal,
): Promise<{ text: string }> {
  return cloudOnly.transcribe(pcm, rate, signal);
}

export const resetCloudStt = () => {
  cloud.reset();
  cloudOnly.reset();
};

export async function speechToText(pcm: Float32Array, rate: number, signal?: AbortSignal) {
  if (voiceSettings.sttMode === 'local') {
    if (!('__TAURI_INTERNALS__' in window)) {
      throw new Error('Web မှာ အသံသုံးရန် Settings → Phone → STT မှာ Cloud ကို ရွေးပါ');
    }
    return { text: await transcribePcm(pcm, rate), note: '' };
  }
  // Live STT is routed by VoiceCall; callers of this helper use the cloud fallback path.
  const result = await cloud.transcribe(pcm, rate, signal);
  if (result.source === 'local') count('stt_local_fallback');
  const note = result.error
    ? `Cloud STT မရလို့ Local သုံးထားပါသည် (${result.error.kind}): ${result.error.raw}`
    : '';
  return { text: result.text, note };
}
