export interface OverheardItem {
  time: number;
  text: string;
  decision: 'absorb' | 'ignore';
}

export class OverheardBuffer {
  private items: OverheardItem[] = [];

  constructor(
    private readonly cap = 20,
    private readonly ttlMs = 10 * 60_000,
  ) {}

  add(text: string, decision: OverheardItem['decision'], now = Date.now()): void {
    const clean = text.trim();
    if (!clean) return;
    this.prune(now);
    this.items.push({ time: now, text: clean, decision });
    if (this.items.length > this.cap) this.items.shift();
  }

  lines(now = Date.now()): string[] {
    this.prune(now);
    return this.items.map((item) => `[overheard, not addressed to you] ${item.text}`);
  }

  clear(): void {
    this.items = [];
  }

  private prune(now: number): void {
    this.items = this.items.filter((item) => now - item.time <= this.ttlMs);
  }
}
