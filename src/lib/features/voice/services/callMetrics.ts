/**
 * callMetrics.ts — Phase 0 measurement helpers. DEV BUILDS ONLY: in production every call is a no-op,
 * nothing is stored and nothing is logged.
 */
const enabled = import.meta.env.DEV;
const marks = new Map<string, number>();
const counters = new Map<string, number>();
const latencySamples = new Map<string, number[]>();

export function mark(name: string): void {
  if (!enabled) return;
  marks.set(name, performance.now());
}

/** Log elapsed ms between two marks, e.g. since('utterance_end', 'first_chunk'). */
export function since(from: string, to: string): number | undefined {
  if (!enabled) return undefined;
  const a = marks.get(from);
  const b = marks.get(to);
  if (a === undefined || b === undefined) return undefined;
  const ms = Math.round(b - a);
  const stage = `${from} → ${to}`;
  console.debug(`[call-metrics] ${stage}: ${ms} ms`);
  const samples = latencySamples.get(stage) ?? [];
  samples.push(ms);
  latencySamples.set(stage, samples);
  const sorted = [...samples].sort((a, b) => a - b);
  const p50 = percentile(sorted, 0.5);
  const p95 = percentile(sorted, 0.95);
  console.debug(
    `[call-metrics] ${stage} P50/P95: ${p50}/${p95} ms (n=${samples.length})`,
  );
  return ms;
}

function percentile(sorted: readonly number[], p: number): number {
  const index = Math.max(0, Math.ceil(sorted.length * p) - 1);
  return sorted[index] ?? 0;
}

export function count(name: string): void {
  if (!enabled) return;
  const total = (counters.get(name) ?? 0) + 1;
  counters.set(name, total);
  console.debug(`[call-metrics] ${name} = ${total}`);
}
