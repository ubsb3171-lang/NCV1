/**
 * callMetrics.ts — latency measurement for the phone call. DEV BUILDS ONLY: in production every call
 * is a no-op, nothing is stored and nothing is logged.
 *
 * One "turn" = the user finished speaking → Nova's first sound is heard. Stages (ms):
 *   endpoint       quiet time Silero waited before deciding the user was done (silenceMs)
 *   live_connect   Live WebSocket setup time (including a connection prepared at call start)
 *   live_interim   audio sent → first interim transcript (when provided by the service)
 *   live_final     audio sent → final transcript
 *   stt            utterance sent → transcript ready
 *   llm_ttft       transcript ready → first answer chunk from Gemini
 *   sentence_wait  first chunk → first sentence complete and handed to TTS
 *   tts_synth      first sentence synthesized (Rust VITS)
 *   play_start     synthesized → audio scheduled to play
 *   total          endpoint + everything above = what the user perceives
 *
 * Direct audio (one request: transcript + answer): the transcript only appears together with the first
 * answer text, so `stt` covers request → first token and `llm_ttft` is close to 0.
 * Live timings overlap: setup is prepared at call start; interim/final are contained in `stt`.
 *
 * In the DevTools console:  __novaMetrics.report()   |   copy(__novaMetrics.report())   |   __novaMetrics.reset()
 */
const enabled = import.meta.env.DEV;
const marks = new Map<string, number>();
const counters = new Map<string, number>();

/**
 * Counters that are also kept per day (localStorage, dev only) so the free-tier request budget can be
 * read off report(). Google's RPD resets at midnight Pacific time, so the day key uses that zone.
 */
const DAILY_COUNTERS = new Set(['live_turn', 'chat_request', 'direct_gemini_request']);
const DAILY_STORAGE_KEY = 'nova.callMetrics.daily.v1';

export interface DailyUsage {
  date: string;
  counts: Record<string, number>;
}

export function pacificDate(now: number = Date.now()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function readDailyUsage(now: number = Date.now()): DailyUsage {
  const date = pacificDate(now);
  try {
    const raw = localStorage.getItem(DAILY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DailyUsage>;
      if (parsed.date === date && parsed.counts && typeof parsed.counts === 'object') {
        return { date, counts: { ...parsed.counts } };
      }
    }
  } catch {
    // Storage can be unavailable or hold junk: start from zero.
  }
  return { date, counts: {} };
}

function bumpDaily(name: string): void {
  try {
    const usage = readDailyUsage();
    usage.counts[name] = (usage.counts[name] ?? 0) + 1;
    localStorage.setItem(DAILY_STORAGE_KEY, JSON.stringify(usage));
  } catch {
    // Best effort only.
  }
}

export interface LiveTurnInfo {
  model: string;
  connectMs: number;
  firstInterimMs?: number;
  finalMs: number;
}

export interface SttMetricInfo {
  provider: 'live' | 'cloud' | 'local';
  latencyMs: number;
  fallbackFrom: readonly string[];
}

const sttMetrics: SttMetricInfo[] = [];

export function recordSttMetric(info: SttMetricInfo): void {
  if (!enabled) return;
  sttMetrics.push({ ...info, fallbackFrom: [...info.fallbackFrom] });
  if (sttMetrics.length > MAX_LIVE_TURNS) sttMetrics.shift();
  console.debug(
    `[call-metrics] sttProvider=${info.provider} sttLatencyMs=${info.latencyMs} sttFallbackFrom=${info.fallbackFrom.join(',') || 'none'}`,
  );
}

const MAX_LIVE_TURNS = 200;
const liveTurns: LiveTurnInfo[] = [];

/** One finished Live STT request (which model served it and how long each part took). */
export function recordLiveTurn(info: LiveTurnInfo): void {
  if (!enabled) return;
  liveTurns.push({ ...info });
  if (liveTurns.length > MAX_LIVE_TURNS) liveTurns.shift();
}

export const STAGES = [
  'endpoint',
  'live_connect',
  'live_interim',
  'live_final',
  'stt',
  'llm_ttft',
  'sentence_wait',
  'tts_synth',
  'play_start',
  'total',
] as const;
export type Stage = (typeof STAGES)[number];

export interface TurnTiming {
  n: number;
  audioMs?: number;
  stages: Partial<Record<Stage, number>>;
}

export interface StageSummary {
  n: number;
  p50: number;
  p95: number;
  mean: number;
  max: number;
}

const MAX_TURNS = 200;
const turns: TurnTiming[] = [];
let current: {
  endpointMs?: number;
  audioMs?: number;
  stages: Partial<Record<Stage, number>>;
  done: boolean;
} | null = null;
let turnNumber = 0;

export function mark(name: string): void {
  if (!enabled) return;
  marks.set(name, performance.now());
}

/** Like mark(), but keeps the first value of the current turn. */
export function markOnce(name: string): void {
  if (!enabled || marks.has(name)) return;
  marks.set(name, performance.now());
}

const sinceSamples = new Map<string, number[]>();

/**
 * Log elapsed ms between two marks, e.g. since('utterance_end', 'first_chunk'), plus the running
 * P50/P95 of that pair over this session (nearest-rank).
 */
export function since(from: string, to: string): number | undefined {
  if (!enabled) return undefined;
  const a = marks.get(from);
  const b = marks.get(to);
  if (a === undefined || b === undefined) return undefined;
  const ms = Math.round(b - a);
  const stage = `${from} → ${to}`;
  console.debug(`[call-metrics] ${stage}: ${ms} ms`);
  const samples = sinceSamples.get(stage) ?? [];
  samples.push(ms);
  sinceSamples.set(stage, samples);
  console.debug(
    `[call-metrics] ${stage} P50/P95: ${percentile(samples, 50)}/${percentile(samples, 95)} ms (n=${samples.length})`,
  );
  return ms;
}

export function count(name: string): void {
  if (!enabled) return;
  const total = (counters.get(name) ?? 0) + 1;
  counters.set(name, total);
  console.debug(`[call-metrics] ${name} = ${total}`);
  if (DAILY_COUNTERS.has(name)) bumpDaily(name);
}

/** A new utterance starts being processed: forget the previous turn's marks. */
export function beginTurn(info: { endpointMs?: number } = {}): void {
  if (!enabled) return;
  marks.clear();
  current = { endpointMs: info.endpointMs, stages: {}, done: false };
  mark('utterance_end');
}

export function setStageTiming(stage: Stage, durationMs: number | undefined): void {
  if (!enabled || !current || durationMs === undefined || !Number.isFinite(durationMs)) return;
  current.stages[stage] = Math.max(0, Math.round(durationMs));
}

/** Length of the audio sent to speech-to-text (after merging and trimming). */
export function setTurnAudio(audioMs: number): void {
  if (!enabled || !current) return;
  current.audioMs = Math.round(audioMs);
}

/** Nearest-rank percentile (p in 0..100). NaN for an empty list. */
export function percentile(values: readonly number[], p: number): number {
  if (!values.length) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[Math.min(rank, sorted.length) - 1];
}

export function summarize(list: readonly TurnTiming[]): Partial<Record<Stage, StageSummary>> {
  const out: Partial<Record<Stage, StageSummary>> = {};
  for (const stage of STAGES) {
    const values = list.map((t) => t.stages[stage]).filter((v): v is number => v !== undefined);
    if (!values.length) continue;
    out[stage] = {
      n: values.length,
      p50: percentile(values, 50),
      p95: percentile(values, 95),
      mean: values.reduce((a, b) => a + b, 0) / values.length,
      max: Math.max(...values),
    };
  }
  return out;
}

const ms = (v: number | undefined) =>
  v === undefined || Number.isNaN(v) ? 'n/a' : String(Math.round(v));

export interface ReportExtras {
  live?: readonly LiveTurnInfo[];
  daily?: DailyUsage;
  stt?: readonly SttMetricInfo[];
}

export function formatReport(
  list: readonly TurnTiming[],
  counts: ReadonlyMap<string, number> = new Map(),
  extras: ReportExtras = {},
): string {
  const lines: string[] = [];
  lines.push(`call metrics | turns: ${list.length}`);
  if (list.length < 20) {
    lines.push('note: fewer than 20 turns, so P95 is just the slowest turn (nearest-rank).');
  }
  const summary = summarize(list);
  lines.push('stage | n | P50 | P95 | mean | max   (ms)');
  for (const stage of STAGES) {
    const s = summary[stage];
    lines.push(
      s
        ? `${stage} | ${s.n} | ${ms(s.p50)} | ${ms(s.p95)} | ${ms(s.mean)} | ${ms(s.max)}`
        : `${stage} | 0 | n/a`,
    );
  }
  lines.push('Live connect/interim/final timings overlap with the turn and are not additive.');
  const audio = list.map((t) => t.audioMs).filter((v): v is number => v !== undefined);
  if (audio.length) {
    lines.push(
      `audio sent to STT (ms): P50 ${ms(percentile(audio, 50))} | P95 ${ms(percentile(audio, 95))}`,
    );
  }
  if (counts.size) {
    lines.push('counters: ' + [...counts.entries()].map(([k, v]) => `${k}=${v}`).join(' | '));
  }
  const daily = extras.daily;
  if (daily && Object.keys(daily.counts).length) {
    lines.push(
      `today (Pacific ${daily.date}): ` +
        Object.entries(daily.counts)
          .map(([k, v]) => `${k}=${v}`)
          .join(' | '),
    );
  }
  if (extras.live?.length) {
    lines.push('live STT: # | model | connect | first_interim | final   (ms)');
    extras.live.forEach((t, index) => {
      lines.push(
        `${index + 1} | ${t.model} | ${ms(t.connectMs)} | ${ms(t.firstInterimMs)} | ${ms(t.finalMs)}`,
      );
    });
  }
  if (extras.stt?.length) {
    lines.push('STT router: provider | latency_ms | fallback_from');
    extras.stt.forEach((t) => {
      lines.push(`${t.provider} | ${ms(t.latencyMs)} | ${t.fallbackFrom.join(',') || 'none'}`);
    });
  }
  lines.push(
    'per turn: # | audio | endpoint | live_connect | live_interim | live_final | stt | llm_ttft | sentence_wait | tts_synth | play_start | total',
  );
  for (const t of list) {
    const s = t.stages;
    lines.push(
      `${t.n} | ${ms(t.audioMs)} | ${ms(s.endpoint)} | ${ms(s.live_connect)} | ${ms(s.live_interim)} | ${ms(s.live_final)} | ${ms(s.stt)} | ${ms(s.llm_ttft)} | ${ms(s.sentence_wait)} | ${ms(s.tts_synth)} | ${ms(s.play_start)} | ${ms(s.total)}`,
    );
  }
  return lines.join('\n');
}

const gap = (from: string, to: string): number | undefined => {
  const a = marks.get(from);
  const b = marks.get(to);
  return a === undefined || b === undefined ? undefined : Math.round(b - a);
};

/** The first sound of Nova's answer started: close the turn and record it (once per turn). */
export function completeTurn(): void {
  if (!enabled || !current || current.done) return;
  if (!marks.has('first_audio') || !marks.has('utterance_end')) return;
  current.done = true;
  const endpoint =
    current.endpointMs && current.endpointMs > 0 ? Math.round(current.endpointMs) : undefined;
  const stages: Partial<Record<Stage, number>> = {
    ...current.stages,
    endpoint,
    stt: gap('utterance_end', 'stt_done'),
    llm_ttft: gap('stt_done', 'first_chunk'),
    sentence_wait: gap('first_chunk', 'tts_synth_start'),
    tts_synth: gap('tts_synth_start', 'tts_synth_done'),
    play_start: gap('tts_synth_done', 'first_audio'),
  };
  const afterEndpoint = gap('utterance_end', 'first_audio');
  if (afterEndpoint !== undefined) stages.total = afterEndpoint + (endpoint ?? 0);
  for (const key of Object.keys(stages) as Stage[]) {
    if (stages[key] === undefined) delete stages[key];
  }
  const timing: TurnTiming = { n: ++turnNumber, audioMs: current.audioMs, stages };
  turns.push(timing);
  if (turns.length > MAX_TURNS) turns.shift();
  console.debug(
    `[call-metrics] turn ${timing.n}: total ${ms(stages.total)} ms = endpoint ${ms(stages.endpoint)} + stt ${ms(stages.stt)} + llm ${ms(stages.llm_ttft)} + sentence ${ms(stages.sentence_wait)} + synth ${ms(stages.tts_synth)} + play ${ms(stages.play_start)}`,
  );
}

export function resetMetrics(): void {
  marks.clear();
  counters.clear();
  sinceSamples.clear();
  turns.length = 0;
  liveTurns.length = 0;
  sttMetrics.length = 0;
  current = null;
  turnNumber = 0;
}

const api = {
  report: () =>
    formatReport(turns, counters, { live: liveTurns, stt: sttMetrics, daily: readDailyUsage() }),
  turns: () => turns.map((t) => ({ ...t, stages: { ...t.stages } })),
  reset: resetMetrics,
};

if (enabled && typeof window !== 'undefined') {
  (window as unknown as { __novaMetrics?: typeof api }).__novaMetrics = api;
}
