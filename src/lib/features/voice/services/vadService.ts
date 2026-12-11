// Nova: src/lib/features/voice/services/vadService.ts
// Rust Silero VAD (`vad_process` / `vad_reset`) ကို ခေါ်တဲ့ wrapper။ desktop app မှာသာ ရ။
const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export const vadAvailable = (): boolean => isTauri;

/** 512 ရဲ့ ဆတိုး samples (16 kHz) -> frame တစ်ခုချင်းစီရဲ့ စကားသံ ဖြစ်နိုင်ခြေ */
export async function vadProcess(samples: Float32Array): Promise<number[]> {
  if (!isTauri) throw new Error('Silero VAD က desktop app မှာသာ ရပါသည်');
  const { invoke } = await import('@tauri-apps/api/core');
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  return invoke<number[]>('vad_process', bytes);
}

/** LSTM state ကို သုတ်။ model မရှိရင် error ပေး (caller က RMS ကို သုံးရန်) */
export async function vadReset(): Promise<void> {
  if (!isTauri) throw new Error('Silero VAD က desktop app မှာသာ ရပါသည်');
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('vad_reset');
}
