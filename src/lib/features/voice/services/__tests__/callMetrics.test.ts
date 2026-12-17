import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  beginTurn,
  completeTurn,
  count,
  formatReport,
  mark,
  pacificDate,
  readDailyUsage,
  recordLiveTurn,
  markOnce,
  percentile,
  resetMetrics,
  setStageTiming,
  setTurnAudio,
  since,
  summarize,
  type TurnTiming,
} from '../callMetrics';

describe('callMetrics', () => {
  beforeEach(() => {
    resetMetrics();
    vi.restoreAllMocks();
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
  });

  it('percentile uses nearest-rank', () => {
    const values = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    expect(percentile(values, 50)).toBe(50);
    expect(percentile(values, 95)).toBe(100);
    expect(percentile([7], 95)).toBe(7);
    expect(percentile([], 50)).toBeNaN();
  });

  it('summarize ignores missing stages', () => {
    const list: TurnTiming[] = [
      { n: 1, stages: { stt: 100, total: 1000 } },
      { n: 2, stages: { stt: 300 } },
    ];
    const s = summarize(list);
    expect(s.stt).toMatchObject({ n: 2, p50: 100, p95: 300, max: 300 });
    expect(s.total?.n).toBe(1);
    expect(s.endpoint).toBeUndefined();
  });

  it('records a finished turn with every stage and the endpoint wait', () => {
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    beginTurn({ endpointMs: 800 });
    setTurnAudio(2500);
    setStageTiming('live_connect', 45);
    setStageTiming('live_interim', 160);
    setStageTiming('live_final', 275);
    now += 500;
    mark('stt_done');
    now += 600;
    mark('first_chunk');
    now += 100;
    markOnce('tts_synth_start');
    now += 250;
    markOnce('tts_synth_done');
    now += 20;
    markOnce('first_audio');
    completeTurn();
    completeTurn(); // second call must not add another turn

    const w = window as unknown as {
      __novaMetrics: { turns: () => TurnTiming[]; report: () => string };
    };
    const turns = w.__novaMetrics.turns();
    expect(turns).toHaveLength(1);
    expect(turns[0].audioMs).toBe(2500);
    expect(turns[0].stages).toEqual({
      endpoint: 800,
      live_connect: 45,
      live_interim: 160,
      live_final: 275,
      stt: 500,
      llm_ttft: 600,
      sentence_wait: 100,
      tts_synth: 250,
      play_start: 20,
      total: 1470 + 800,
    });
    expect(w.__novaMetrics.report()).toContain('turns: 1');
    expect(w.__novaMetrics.report()).toContain('live_connect | 1 | 45');
  });

  it('markOnce keeps the first value and beginTurn starts clean', () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    beginTurn();
    markOnce('first_audio');
    now = 500;
    markOnce('first_audio');
    completeTurn();
    const w = window as unknown as { __novaMetrics: { turns: () => TurnTiming[] } };
    expect(w.__novaMetrics.turns()[0].stages.total).toBe(0);
    beginTurn(); // marks cleared: first_audio is gone, so this turn cannot complete
    completeTurn();
    expect(w.__novaMetrics.turns()).toHaveLength(1);
  });

  it('since logs the running P50/P95 of a stage', () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const now = vi.spyOn(performance, 'now');
    for (const duration of [10, 20, 30, 40, 50]) {
      now.mockReturnValueOnce(0).mockReturnValueOnce(duration);
      mark('percentile_from');
      mark('percentile_to');
      since('percentile_from', 'percentile_to');
    }

    expect(debug).toHaveBeenCalledWith(
      '[call-metrics] percentile_from → percentile_to P50/P95: 30/50 ms (n=5)',
    );
  });

  it('report warns about small samples and lists counters', () => {
    const text = formatReport([{ n: 1, stages: { total: 1200 } }], new Map([['stt_call', 3]]));
    expect(text).toContain('fewer than 20 turns');
    expect(text).toContain('stt_call=3');
    count('x');
  });

  it('uses the Pacific calendar day, which is when Google resets daily quotas', () => {
    expect(pacificDate(Date.UTC(2026, 11, 17, 6, 59))).toBe('2026-12-16');
    expect(pacificDate(Date.UTC(2026, 11, 17, 8, 1))).toBe('2026-12-17');
  });

  it('keeps per-day request counts only for the quota-relevant counters', () => {
    localStorage.clear();
    count('live_turn');
    count('live_turn');
    count('chat_request');
    count('turn_interrupted');

    const usage = readDailyUsage();
    expect(usage.counts).toEqual({ live_turn: 2, chat_request: 1 });
    expect(usage.date).toBe(pacificDate());
  });

  it('starts a new day from zero and survives unreadable storage', () => {
    localStorage.setItem(
      'nova.callMetrics.daily.v1',
      JSON.stringify({ date: '2020-01-01', counts: { live_turn: 99 } }),
    );
    expect(readDailyUsage().counts).toEqual({});

    localStorage.setItem('nova.callMetrics.daily.v1', '{not json');
    expect(readDailyUsage().counts).toEqual({});
    expect(() => count('live_turn')).not.toThrow();
  });

  it('reports Live STT turns and the daily usage', () => {
    recordLiveTurn({ model: 'model-x', connectMs: 0, firstInterimMs: 120, finalMs: 340 });
    const text = formatReport([], new Map(), {
      live: [{ model: 'model-x', connectMs: 0, firstInterimMs: 120, finalMs: 340 }],
      daily: { date: '2026-12-17', counts: { live_turn: 4, chat_request: 3 } },
    });

    expect(text).toContain('live STT: # | model | connect | first_interim | final');
    expect(text).toContain('1 | model-x | 0 | 120 | 340');
    expect(text).toContain('today (Pacific 2026-12-17): live_turn=4 | chat_request=3');
  });
});
