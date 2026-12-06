// Nova: src/lib/features/voice/services/sttService.ts
const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** mono PCM (-1..1) ကို Rust STT ဆီ raw bytes နဲ့ ပို့တယ်။ အများဆုံး 20 စက္ကန့်။ */
export async function transcribePcm(samples: Float32Array, sampleRate: number): Promise<string> {
  if (!isTauri) throw new Error('Voice က desktop app မှာသာ ရပါသည်');
  const { invoke } = await import('@tauri-apps/api/core');
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  return invoke<string>('stt_transcribe', bytes, {
    headers: { 'x-sample-rate': String(Math.round(sampleRate)) },
  });
}
