// Nova: static/worklets/playback.js
// AudioWorklet ring-buffer playback: pre-allocated audio-thread queue for zero-GC streaming TTS.
class NovaPlayback extends AudioWorkletProcessor {
  constructor() {
    super();
    this.capacity = 22050 * 45;
    this.ring = new Float32Array(this.capacity);
    this.readPos = 0;
    this.writePos = 0;
    this.count = 0;
    this.segments = [];

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.type === 'clear') {
        this.readPos = 0;
        this.writePos = 0;
        this.count = 0;
        this.segments.length = 0;
        return;
      }
      if (msg.type === 'enqueue' && msg.buffer) {
        const samples = new Float32Array(msg.buffer);
        if (!samples.length) return;
        this.ensureCapacity(samples.length);
        const firstPart = Math.min(samples.length, this.capacity - this.writePos);
        this.ring.set(samples.subarray(0, firstPart), this.writePos);
        if (firstPart < samples.length) {
          this.ring.set(samples.subarray(firstPart), 0);
        }
        this.writePos = (this.writePos + samples.length) % this.capacity;
        this.count += samples.length;
        this.segments.push({ id: msg.id, remaining: samples.length, started: false });
      }
    };
  }

  ensureCapacity(extra) {
    if (this.count + extra <= this.capacity) return;
    let nextCap = this.capacity;
    while (nextCap < this.count + extra) nextCap *= 2;
    const nextRing = new Float32Array(nextCap);
    if (this.count > 0) {
      const firstPart = Math.min(this.count, this.capacity - this.readPos);
      nextRing.set(this.ring.subarray(this.readPos, this.readPos + firstPart), 0);
      if (firstPart < this.count) {
        nextRing.set(this.ring.subarray(0, this.count - firstPart), firstPart);
      }
    }
    this.ring = nextRing;
    this.capacity = nextCap;
    this.readPos = 0;
    this.writePos = this.count;
  }

  process(_inputs, outputs) {
    const out = outputs[0] && outputs[0][0];
    if (!out) return true;
    const toRead = Math.min(out.length, this.count);
    if (toRead > 0) {
      const firstPart = Math.min(toRead, this.capacity - this.readPos);
      out.set(this.ring.subarray(this.readPos, this.readPos + firstPart), 0);
      if (firstPart < toRead) {
        out.set(this.ring.subarray(0, toRead - firstPart), firstPart);
      }
      this.readPos = (this.readPos + toRead) % this.capacity;
      this.count -= toRead;
    }
    if (toRead < out.length) {
      out.fill(0, toRead);
    }

    let consumed = toRead;
    while (consumed > 0 && this.segments.length > 0) {
      const seg = this.segments[0];
      if (!seg.started) {
        seg.started = true;
        this.port.postMessage({ type: 'start', id: seg.id });
      }
      const take = Math.min(consumed, seg.remaining);
      seg.remaining -= take;
      consumed -= take;
      if (seg.remaining === 0) {
        this.segments.shift();
        this.port.postMessage({ type: 'end', id: seg.id });
      }
    }
    return true;
  }
}

registerProcessor('nova-playback', NovaPlayback);
