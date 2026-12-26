// Nova: src/lib/features/voice/services/ttsService.ts
// စာကြောင်းလိုက် synthesize လုပ်ပြီး အစဉ်လိုက် ဖွင့်တယ်။ LLM streaming အတွက် push() / flush()
import { markOnce } from './callMetrics';

const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** ။ ! ? newline သို့ "." + space မှာ စာကြောင်းဆုံး ("2.5" ကို မဖြတ်) */
const SENTENCE = /^[\s\S]*?(?:[။!?\n]|\.(?=\s))/;
/** ပထမဆုံး chunk အတွက် clause ခွဲဖတ်ရန် (စကားသံ စထွက်ချိန် မြန်စေရန်) */
const FIRST_CLAUSE_MIN = 24;
const FIRST_CLAUSE_MAX = 96;
const CLAUSE_BREAK = /[၊,;:\u2014]/;
/** အဆုံးသတ် မပါဘဲ ဒီထက်ရှည်ရင် ၊ space သို့ syllable အစမှာ ဖြတ် (Rust limit 2000) */
const LONG = 600;
export const TTS_BASE_GAIN = 1.15;
export const TTS_BOOST_GAIN = 1.3;
export const TTS_SYNTHESIS_TIMEOUT_MS = 20_000;
/** မြန်မာ syllable အစ။ syllable အလယ်မှာ ဖြတ်မိရင် အဲ့အပိုင်း အသံမထွက်ပါ */
const SYLLABLE = /(?<!\u1039)[\u1000-\u102a\u103f](?![\u1037]?[\u103a\u1039])/g;

/** Burmese model input မှာ အရံ spacing/combining mark များ ကွာနေလျှင် skipped ဖြစ်တတ်သဖြင့် normalize ပြင်တယ်။ */
export function normalizeTtsText(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[ \t]+(?=[\u102B-\u103F])/gu, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
}

function cutPoint(text: string, limit = LONG): number {
  const head = text.slice(0, limit);
  const soft = Math.max(head.lastIndexOf('၊'), head.lastIndexOf(' ')) + 1;
  if (soft > 0) return soft;
  const starts = [...text.slice(0, limit + 3).matchAll(SYLLABLE)]
    .map((match) => match.index)
    .filter((index) => index > 0 && index <= limit);
  return starts.at(-1) ?? limit;
}

function firstClauseCutPoint(text: string): number {
  if (text.length < FIRST_CLAUSE_MIN) return 0;
  for (let i = FIRST_CLAUSE_MIN; i < Math.min(text.length, FIRST_CLAUSE_MAX); i++) {
    if (CLAUSE_BREAK.test(text[i]) && /[\p{L}\p{N}]/u.test(text.slice(0, i + 1))) {
      return i + 1;
    }
  }
  if (text.length >= FIRST_CLAUSE_MAX) {
    return cutPoint(text, FIRST_CLAUSE_MAX);
  }
  return 0;
}

export interface TtsSentenceEvent {
  type: 'start' | 'end';
  /** ဒီ စကားပြောအတွင်း ဝါကျ အစဉ်နံပါတ် (0 ကစ) */
  index: number;
  text: string;
}

export interface TtsLifecycleEvent {
  type:
    | 'synth_start'
    | 'synth_done'
    | 'synth_error'
    | 'synth_timeout'
    | 'flush_start'
    | 'flush_end'
    | 'flush_timeout';
  index?: number;
  chars?: number;
  durationMs?: number;
}

class TtsService {
  /** error ကို UI မှာ ပြချင်ရင် အစားထိုးပါ */
  onError: (error: unknown) => void = (error) => console.error('TTS:', error);
  /** ဝါကျတစ်ခု စဖတ်/ဖတ်ပြီး event (barge-in မှာ "ကြားလိုက်ရတဲ့ အပိုင်း" သိရန်) */
  onSentence: ((event: TtsSentenceEvent) => void) | null = null;
  onLifecycle: ((event: TtsLifecycleEvent) => void) | null = null;

  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private limiterConnected = false;
  private workletNode: AudioWorkletNode | null = null;
  private workletSetup: Promise<AudioWorkletNode | null> | null = null;
  private workletSegments = new Map<
    number,
    { turn: number; index: number; text: string; durationMs: number }
  >();
  private nextSegmentId = 1;
  private tauriInvoke: (<T>(cmd: string, args?: Record<string, unknown>) => Promise<T>) | null =
    null;
  private sources = new Set<AudioBufferSourceNode>();
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private idleWaiters: Array<() => void> = [];
  private synthesisByTurn = new Map<number, number>();
  private queuedSynthesisByTurn = new Map<number, number>();
  private queue: Promise<void> = Promise.resolve();
  private readonly sessionPrefix = Math.random().toString(36).slice(2, 8);
  private turn = 0;
  private nextStart = 0;
  private pending = '';
  private sentenceIndex = 0;
  private firstClausePending = true;
  private volume = 1;
  private lastChunkRms = 0;

  get isSpeaking(): boolean {
    return this.sources.size > 0 || this.workletSegments.size > 0;
  }

  get isSynthesizing(): boolean {
    return (this.synthesisByTurn.get(this.turn) ?? 0) > 0;
  }

  get isQueueIdle(): boolean {
    return (
      (this.queuedSynthesisByTurn.get(this.turn) ?? 0) === 0 &&
      !this.isSynthesizing &&
      !this.pending.trim() &&
      !this.isSpeaking
    );
  }

  get currentGain(): number {
    return this.volume;
  }

  get sessionId(): number {
    return this.turn;
  }

  /** Estimated current TTS output level in dBFS for playback-aware echo suppression. */
  get currentOutputDb(): number {
    if (!this.isSpeaking || this.lastChunkRms <= 0 || this.volume <= 0) return -120;
    return 20 * Math.log10(Math.min(1, this.lastChunkRms * this.volume));
  }

  /** barge-in မှာ အသံကို ခဏ ချ (0..1)။ stop() ဒါမှမဟုတ် စကားပြောအသစ် စရင် 1 ပြန်ဖြစ် */
  setVolume(value: number, rampMs = 60): void {
    this.setGain(Math.min(1, Math.max(0, value)), rampMs);
  }

  /** Smart barge-in gain. Values above 1 are limited before the destination. */
  setGain(value: number, rampMs = 60): void {
    this.volume = Math.min(1.3, Math.max(0, value));
    const context = this.context;
    const master = this.master;
    if (!context || !master) return;
    if (context.state === 'suspended') {
      void context.resume().catch(() => undefined);
    }
    if (this.volume > 1) this.ensureLimiter(context);
    else this.bypassLimiter(context);
    const now = context.currentTime;
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(master.gain.value, now);
    master.gain.linearRampToValueAtTime(this.volume, now + rampMs / 1000);
  }

  /** ရှိသမျှ ရပ်ပြီး စာအသစ် ဖတ် */
  speak(text: string): void {
    this.stop();
    this.push(normalizeTtsText(text));
    this.flush();
  }

  /** streaming စာ အပိုင်းအစ ထည့်။ စာကြောင်း ပြည့်တာနဲ့ ဖတ်တယ်။ */
  push(delta: string): void {
    this.pending += normalizeTtsText(delta);
    for (;;) {
      const match = SENTENCE.exec(this.pending);
      let end = match?.[0].length ?? 0;
      if (!end && this.firstClausePending) {
        end = firstClauseCutPoint(this.pending);
      }
      if (!end || end > LONG) {
        if (this.pending.length <= LONG) break;
        end = cutPoint(this.pending);
      }
      this.enqueue(this.pending.slice(0, end));
      this.pending = this.pending.slice(end);
    }
  }

  /** stream ပြီးရင် ခေါ် (ကျန်စာ ဖတ်) */
  async flush(): Promise<void> {
    const turn = this.turn;
    this.onLifecycle?.({ type: 'flush_start' });
    this.enqueue(this.pending);
    this.pending = '';
    this.firstClausePending = true;
    await this.queue; // synthesize အားလုံး ပြီး (ဝါကျတိုင်းကို အစီအစဉ်ချပြီးသား)
    await this.whenIdle(turn); // ဖွင့်လက်စ အသံ ဆုံးတဲ့အထိ စောင့်
    if (turn === this.turn) this.onLifecycle?.({ type: 'flush_end' });
  }

  private turnKeyFor(turn: number): string {
    return `${this.sessionPrefix}:${turn}`;
  }

  /** Cancels playback only if `sessionId` matches the active TTS turn. */
  stopSession(sessionId: number): boolean {
    if (sessionId !== this.turn) return false;
    this.stop();
    return true;
  }

  /** barge-in / stop ခလုတ် */
  stop(): void {
    this.lastChunkRms = 0;
    const cancelledTurnKey = this.turnKeyFor(this.turn);
    this.turn += 1;
    this.pending = '';
    this.queue = Promise.resolve();
    this.timers.forEach((timer) => clearTimeout(timer));
    this.timers.clear();
    this.workletSegments.clear();
    this.synthesisByTurn.clear();
    this.workletNode?.port.postMessage({ type: 'clear' });
    if (isTauri) {
      if (this.tauriInvoke) {
        void this.tauriInvoke('tts_cancel', { turnKey: cancelledTurnKey }).catch(() => undefined);
      } else {
        void import('@tauri-apps/api/core')
          .then(({ invoke }) => {
            this.tauriInvoke = invoke;
            return invoke('tts_cancel', { turnKey: cancelledTurnKey });
          })
          .catch(() => undefined);
      }
    }
    const stopped = [...this.sources];
    this.sources.clear();
    stopped.forEach((source) => {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // မစရသေးတဲ့ source ကို stop လုပ်ရင် error ပေးနိုင်
      }
    });
    this.nextStart = 0;
    this.sentenceIndex = 0;
    this.firstClausePending = true;
    this.setVolume(1, 0);
    this.releaseIdleWaiters();
  }

  private whenIdle(turn: number): Promise<void> {
    if (turn !== this.turn || (this.sources.size === 0 && this.workletSegments.size === 0)) {
      return Promise.resolve();
    }
    const queuedWorkletMs = [...this.workletSegments.values()]
      .filter((segment) => segment.turn === turn)
      .reduce((duration, segment) => duration + segment.durationMs, 0);
    const queuedSourceMs = this.context
      ? Math.max(0, (this.nextStart - this.context.currentTime) * 1000)
      : 0;
    const timeoutMs = Math.max(1_000, queuedWorkletMs, queuedSourceMs) + 2_000;
    return new Promise<void>((resolve) => {
      let timer: ReturnType<typeof setTimeout>;
      const finish = () => {
        clearTimeout(timer);
        this.timers.delete(timer);
        this.idleWaiters = this.idleWaiters.filter((waiter) => waiter !== finish);
        resolve();
      };
      timer = setTimeout(() => {
        this.timers.delete(timer);
        this.idleWaiters = this.idleWaiters.filter((waiter) => waiter !== finish);
        if (turn === this.turn) {
          console.warn('TTS playback idle timeout; clearing queued audio state');
          this.clearTurnPlayback(turn);
          this.onLifecycle?.({ type: 'flush_timeout', durationMs: timeoutMs });
        }
        resolve();
      }, timeoutMs);
      this.timers.add(timer);
      this.idleWaiters.push(finish);
    });
  }

  private clearTurnPlayback(turn: number): void {
    if (turn !== this.turn) return;
    for (const [id, segment] of this.workletSegments) {
      if (segment.turn === turn) this.workletSegments.delete(id);
    }
    this.workletNode?.port.postMessage({ type: 'clear' });
    const stopped = [...this.sources];
    this.sources.clear();
    stopped.forEach((source) => {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // A source can finish between the timeout and stop call.
      }
    });
    this.nextStart = this.context?.currentTime ?? 0;
    this.releaseIdleWaiters();
  }

  private releaseIdleWaiters(): void {
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    waiters.forEach((resolve) => resolve());
  }

  private enqueue(sentence: string): void {
    if (!/[\p{L}\p{N}]/u.test(sentence)) return; // သင်္ကေတချည်း
    this.firstClausePending = false;
    if (!isTauri) {
      this.onError(new Error('Voice က desktop app မှာသာ ရပါသည်'));
      return;
    }
    const turn = this.turn;
    const turnKey = this.turnKeyFor(turn);
    this.queuedSynthesisByTurn.set(turn, (this.queuedSynthesisByTurn.get(turn) ?? 0) + 1);
    this.queue = this.queue.then(async () => {
      try {
        if (turn !== this.turn) return;
        const startedAt = performance.now();
        const index = this.sentenceIndex;
        this.synthesisByTurn.set(turn, (this.synthesisByTurn.get(turn) ?? 0) + 1);
        this.onLifecycle?.({ type: 'synth_start', index, chars: sentence.length });
        let timeout: ReturnType<typeof setTimeout> | undefined;
        try {
          const invoke =
            this.tauriInvoke ?? (this.tauriInvoke = (await import('@tauri-apps/api/core')).invoke);
          markOnce('tts_synth_start');
          const data = await Promise.race([
            invoke<ArrayBuffer>('tts_synthesize', { text: sentence, turnKey }),
            new Promise<never>((_, reject) => {
              timeout = setTimeout(
                () => reject(new Error('TTS synthesis timed out')),
                TTS_SYNTHESIS_TIMEOUT_MS,
              );
            }),
          ]);
          if (timeout !== undefined) clearTimeout(timeout);
          markOnce('tts_synth_done');
          this.onLifecycle?.({
            type: 'synth_done',
            index,
            chars: sentence.length,
            durationMs: Math.round(performance.now() - startedAt),
          });
          if (turn === this.turn) await this.play(data, turn, sentence);
        } catch (error) {
          if (timeout !== undefined) clearTimeout(timeout);
          if (turn === this.turn) {
            const timedOut = error instanceof Error && error.message === 'TTS synthesis timed out';
            this.onLifecycle?.({
              type: timedOut ? 'synth_timeout' : 'synth_error',
              index,
              chars: sentence.length,
              durationMs: Math.round(performance.now() - startedAt),
            });
            this.onError(error);
          }
        } finally {
          if (timeout !== undefined) clearTimeout(timeout);
          const remaining = (this.synthesisByTurn.get(turn) ?? 1) - 1;
          if (remaining > 0) this.synthesisByTurn.set(turn, remaining);
          else this.synthesisByTurn.delete(turn);
        }
      } finally {
        const remaining = (this.queuedSynthesisByTurn.get(turn) ?? 1) - 1;
        if (remaining > 0) this.queuedSynthesisByTurn.set(turn, remaining);
        else this.queuedSynthesisByTurn.delete(turn);
      }
    });
  }

  private ensureMaster(context: AudioContext): GainNode {
    if (!this.master) {
      this.master = context.createGain();
      this.master.gain.value = this.volume;
      this.master.connect(context.destination);
    }
    return this.master;
  }

  private ensureLimiter(context: AudioContext): void {
    if (!this.master || typeof context.createDynamicsCompressor !== 'function') return;
    if (!this.limiter) {
      this.limiter = context.createDynamicsCompressor();
      this.limiter.threshold.value = -6;
      this.limiter.knee.value = 6;
      this.limiter.ratio.value = 12;
      this.limiter.attack.value = 0.003;
      this.limiter.release.value = 0.1;
    }
    if (this.limiterConnected) return;
    this.master.disconnect();
    this.limiter.disconnect();
    this.master.connect(this.limiter);
    this.limiter.connect(context.destination);
    this.limiterConnected = true;
  }

  private bypassLimiter(context: AudioContext): void {
    if (!this.master || !this.limiterConnected) return;
    this.master.disconnect();
    this.limiter?.disconnect();
    this.master.connect(context.destination);
    this.limiterConnected = false;
  }

  private async ensurePlaybackWorklet(context: AudioContext): Promise<AudioWorkletNode | null> {
    if (this.workletNode) return this.workletNode;
    if (!context.audioWorklet || typeof AudioWorkletNode === 'undefined') return null;
    if (!this.workletSetup) {
      this.workletSetup = (async () => {
        try {
          await context.audioWorklet.addModule('/worklets/playback.js');
          const node = new AudioWorkletNode(context, 'nova-playback', {
            numberOfInputs: 0,
            numberOfOutputs: 1,
            outputChannelCount: [1],
          });
          node.port.onmessage = (event: MessageEvent<{ type: 'start' | 'end'; id: number }>) => {
            const msg = event.data;
            if (!msg) return;
            const seg = this.workletSegments.get(msg.id);
            if (!seg) return;
            if (msg.type === 'start') {
              if (seg.turn === this.turn) {
                this.onSentence?.({ type: 'start', index: seg.index, text: seg.text });
              }
              return;
            }
            this.workletSegments.delete(msg.id);
            if (seg.turn === this.turn) {
              this.onSentence?.({ type: 'end', index: seg.index, text: seg.text });
              if (this.workletSegments.size === 0 && this.sources.size === 0) {
                this.releaseIdleWaiters();
              }
            }
          };
          node.connect(this.ensureMaster(context));
          this.workletNode = node;
          return node;
        } catch {
          return null;
        }
      })();
    }
    return this.workletSetup;
  }

  /** buffer ကို အစီအစဉ်ချ (gapless)။ ဖွင့်ပြီးတဲ့အထိ မစောင့်တာကြောင့် နောက်ဝါကျ ကြိုပြီး synthesize လုပ်နိုင် */
  private async play(data: ArrayBuffer, turn: number, text: string): Promise<void> {
    const sampleRate = new DataView(data).getUint32(0, true);
    const samples = new Float32Array(data, 8);
    if (!samples.length) return;
    let sum = 0;
    for (let i = 0; i < samples.length; i += 4) {
      sum += samples[i] * samples[i];
    }
    const sampledCount = Math.max(1, Math.ceil(samples.length / 4));
    this.lastChunkRms = Math.sqrt(sum / sampledCount);
    const context = (this.context ??= new AudioContext({ sampleRate }));
    if (context.state === 'suspended') await context.resume();
    if (turn !== this.turn) return;
    const master = this.ensureMaster(context);
    const worklet = await this.ensurePlaybackWorklet(context);
    if (turn !== this.turn) return;
    const index = this.sentenceIndex++;
    if (worklet) {
      const id = this.nextSegmentId++;
      this.workletSegments.set(id, {
        turn,
        index,
        text,
        durationMs: (samples.length / sampleRate) * 1000,
      });
      const copy = new Float32Array(samples);
      worklet.port.postMessage({ type: 'enqueue', id, buffer: copy.buffer }, [copy.buffer]);
      return;
    }
    const buffer = context.createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(samples, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(master);
    this.sources.add(source);
    const start = Math.max(context.currentTime, this.nextStart);
    this.nextStart = start + buffer.duration;
    const emit = (type: 'start' | 'end') => this.onSentence?.({ type, index, text });
    source.onended = () => {
      if (turn !== this.turn) return;
      this.sources.delete(source);
      emit('end');
      if (this.sources.size === 0 && this.workletSegments.size === 0) this.releaseIdleWaiters();
    };
    const timer = setTimeout(
      () => {
        this.timers.delete(timer);
        if (turn === this.turn) emit('start');
      },
      Math.max(0, (start - context.currentTime) * 1000),
    );
    this.timers.add(timer);
    source.start(start);
  }
}

export const tts = new TtsService();
