export interface OverheardItem {
  time: number;
  turnId?: number | string;
  text: string;
  decision: 'store';
  confidence?: number;
  reason?: string;
}

export interface OverheardMetadata {
  turnId?: number | string;
  confidence?: number;
  reason?: string;
}

export class OverheardBuffer {
  private items: OverheardItem[] = [];

  constructor(
    private readonly cap = 20,
    private readonly ttlMs = 10 * 60_000,
  ) {}

  add(
    text: string,
    decision: OverheardItem['decision'],
    now = Date.now(),
    metadata: OverheardMetadata = {},
  ): boolean {
    const clean = text.trim();
    if (!clean) return false;
    this.prune(now);
    if (
      metadata.turnId !== undefined &&
      this.items.some((item) => item.turnId === metadata.turnId)
    ) {
      return false;
    }
    const normalised = clean.normalize('NFKC').toLowerCase();
    if (this.items.some((item) => item.text.normalize('NFKC').toLowerCase() === normalised)) {
      return false;
    }
    this.items.push({
      time: now,
      text: clean,
      decision,
      turnId: metadata.turnId,
      confidence: metadata.confidence,
      reason: metadata.reason,
    });
    this.items.sort((a, b) => a.time - b.time);
    while (this.items.length > this.cap) this.items.shift();
    return true;
  }

  entries(now = Date.now()): OverheardItem[] {
    this.prune(now);
    return this.items.map((item) => ({ ...item }));
  }

  lines(now = Date.now()): string[] {
    this.prune(now);
    return this.items.map((item) => `[overheard, not addressed to you] ${item.text}`);
  }

  /**
   * Memory for the answering model. Deliberately NOT in the bracketed `lines()` format: the
   * model tends to read a bracketed tag back aloud when the user repeats a stored sentence.
   */
  promptBlock(now = Date.now()): string {
    this.prune(now);
    if (!this.items.length) return '';
    return (
      'Background notes (things people said nearby that were not addressed to you). ' +
      'Never read them aloud, quote them, or answer them; use them only if the user asks what was said:\n' +
      this.items.map((item) => `- ${item.text}`).join('\n')
    );
  }

  clear(): void {
    this.items = [];
  }

  preview(text: string, turnId: number): string {
    const clean = text.trim();
    return clean ? `[dry-run memory preview, turn ${turnId}] ${clean}` : '';
  }

  private prune(now: number): void {
    this.items = this.items.filter((item) => now - item.time <= this.ttlMs);
  }
}
