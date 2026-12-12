import { afterEach, describe, expect, it, vi } from 'vitest';
import { mark, since } from '../callMetrics';

describe('callMetrics', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reports P50 and P95 latency for a stage', () => {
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
});
