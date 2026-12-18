export class DecisionDeadline {
  private timer: ReturnType<typeof setTimeout>;

  constructor(ms: number, onTimeout: () => void) {
    this.timer = setTimeout(onTimeout, ms);
  }

  resolve(): void {
    clearTimeout(this.timer);
  }

  cancel(): void {
    clearTimeout(this.timer);
  }
}
