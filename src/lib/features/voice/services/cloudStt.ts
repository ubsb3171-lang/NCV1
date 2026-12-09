import { classifyGeminiError, type ClassifiedError } from './geminiError';

const RATE = 16000;
const PROMPT = 'Generate a transcript of the speech. Keep the original language; write Burmese in Burmese script. Return only the transcript.';

export function pcmToWavBase64(pcm: Float32Array, rate = RATE): string {
  const view = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  const tag = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  tag(0, 'RIFF'); view.setUint32(4, 36 + pcm.length * 2, true); tag(8, 'WAVE');
  tag(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  tag(36, 'data'); view.setUint32(40, pcm.length * 2, true);
  pcm.forEach((v, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 0x7fff, true));
  let bin = '';
  new Uint8Array(view.buffer).forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin);
}

// ai.models.generateContent ကို ထည့်ပေးရန် (desktop နဲ့ web အတူတူ)
export type Generate = (req: {
  model: string;
  contents: unknown[];
  config: { abortSignal: AbortSignal };
}) => Promise<{ text?: string }>;

export interface SttResult { text: string; source: 'cloud' | 'local' | 'skipped'; error?: ClassifiedError }

export function createCloudStt(deps: {
  generate: Generate;
  models: string[];
  local: (pcm: Float32Array, rate: number) => Promise<string>;
  timeoutMs?: number;
}) {
  let blocked: ClassifiedError | undefined;

  async function transcribe(pcm: Float32Array, rate = RATE): Promise<SttResult> {
    const seconds = pcm.length / rate;
    if (seconds < 0.24 || !pcm.some((v) => Math.abs(v) > 0.01)) return { text: '', source: 'skipped' };
    const useLocal = async (error?: ClassifiedError): Promise<SttResult> => {
      try {
        return { text: await deps.local(pcm, rate), source: 'local', error };
      } catch (localError) {
        // web မှာ Local မရှိ: Cloud ရဲ့ မူရင်း error ကို မဖျောက်ပါ
        throw error ? new Error(`Cloud STT (${error.kind}): ${error.raw}`) : localError;
      }
    };
    if (blocked || seconds > 18) return useLocal(blocked);

    const contents = [{ text: PROMPT }, { inlineData: { mimeType: 'audio/wav', data: pcmToWavBase64(pcm, rate) } }];
    const signal = AbortSignal.timeout(deps.timeoutMs ?? 8000); // chain တစ်ခုလုံးအတွက်
    let last: ClassifiedError | undefined;
    for (const model of deps.models) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const text = (await deps.generate({ model, contents, config: { abortSignal: signal } })).text?.trim();
          return { text: text ?? '', source: 'cloud' };
        } catch (e) {
          last = classifyGeminiError(e);
          if (last.disableForSession) blocked = last;
          if (!last.tryNextModel) return useLocal(last);
          if (last.kind !== 'server') break; // server error ပဲ တစ်ခါ ထပ်စမ်း
        }
      }
    }
    return useLocal(last);
  }

  return { transcribe, reset: () => { blocked = undefined; } };
}
