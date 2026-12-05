// Nova: src/lib/features/voice/services/ttsService.ts
// စာကြောင်းလိုက် synthesize လုပ်ပြီး အစဉ်လိုက် ဖွင့်တယ်။ LLM streaming အတွက် push() / flush()
const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** ။ ! ? newline သို့ "." + space မှာ စာကြောင်းဆုံး ("2.5" ကို မဖြတ်) */
const SENTENCE = /^[\s\S]*?(?:[။!?\n]|\.(?=\s))/;
/** အဆုံးသတ် မပါဘဲ ဒီထက်ရှည်ရင် ၊ space သို့ syllable အစမှာ ဖြတ် (Rust limit 2000) */
const LONG = 600;
/** မြန်မာ syllable အစ။ syllable အလယ်မှာ ဖြတ်မိရင် အဲ့အပိုင်း အသံမထွက်ပါ */
const SYLLABLE = /(?<!\u1039)[\u1000-\u102a\u103f](?![\u1037]?[\u103a\u1039])/g;

function cutPoint(text: string): number {
  const head = text.slice(0, LONG);
  const soft = Math.max(head.lastIndexOf('၊'), head.lastIndexOf(' ')) + 1;
  if (soft > 0) return soft;
  const starts = [...text.slice(0, LONG + 3).matchAll(SYLLABLE)]
    .map((match) => match.index)
    .filter((index) => index > 0 && index <= LONG);
  return starts.at(-1) ?? LONG;
}

class TtsService {
  /** error ကို UI မှာ ပြချင်ရင် အစားထိုးပါ */
  onError: (error: unknown) => void = (error) => console.error('TTS:', error);

  private context: AudioContext | null = null;
  private sources = new Set<AudioBufferSourceNode>();
  private queue: Promise<void> = Promise.resolve();
  private turn = 0;
  private nextStart = 0;
  private pending = '';

  /** ရှိသမျှ ရပ်ပြီး စာအသစ် ဖတ် */
  speak(text: string): void {
    this.stop();
    this.push(text);
    this.flush();
  }

  /** streaming စာ အပိုင်းအစ ထည့်။ စာကြောင်း ပြည့်တာနဲ့ ဖတ်တယ်။ */
  push(delta: string): void {
    this.pending += delta;
    for (;;) {
      const match = SENTENCE.exec(this.pending);
      let end = match?.[0].length ?? 0;
      if (!end || end > LONG) {
        if (this.pending.length <= LONG) break;
        end = cutPoint(this.pending);
      }
      this.enqueue(this.pending.slice(0, end));
      this.pending = this.pending.slice(end);
    }
  }

  /** stream ပြီးရင် ခေါ် (ကျန်စာ ဖတ်) */
  flush(): Promise<void> {
    this.enqueue(this.pending);
    this.pending = '';
    return this.queue;
  }

  /** barge-in / stop ခလုတ် */
  stop(): void {
    this.turn += 1;
    this.pending = '';
    this.queue = Promise.resolve();
    this.sources.forEach((source) => source.stop());
    this.sources.clear();
    this.nextStart = 0;
  }

  private enqueue(sentence: string): void {
    if (!/[\p{L}\p{N}]/u.test(sentence)) return; // သင်္ကေတချည်း
    if (!isTauri) {
      this.onError(new Error('Voice က desktop app မှာသာ ရပါသည်'));
      return;
    }
    const turn = this.turn;
    this.queue = this.queue.then(async () => {
      if (turn !== this.turn) return;
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const data = await invoke<ArrayBuffer>('tts_synthesize', { text: sentence });
        if (turn === this.turn) await this.play(data, turn);
      } catch (error) {
        if (turn === this.turn) this.onError(error);
      }
    });
  }

  private async play(data: ArrayBuffer, turn: number): Promise<void> {
    const sampleRate = new DataView(data).getUint32(0, true);
    const samples = new Float32Array(data, 8);
    if (!samples.length) return;
    const context = (this.context ??= new AudioContext());
    if (context.state === 'suspended') await context.resume();
    if (turn !== this.turn) return;
    const buffer = context.createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(samples, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    this.sources.add(source);
    const start = Math.max(context.currentTime, this.nextStart);
    this.nextStart = start + buffer.duration;
    await new Promise<void>((resolve) => {
      source.onended = () => {
        this.sources.delete(source);
        resolve();
      };
      source.start(start);
    });
  }
}

export const tts = new TtsService();
