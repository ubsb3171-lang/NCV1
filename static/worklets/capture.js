// Nova: static/worklets/capture.js
// AudioWorklet: mic samples ကို 512-sample (32 ms @ 16 kHz) အပိုင်းလိုက် main thread ဆီ ပို့။
// CSP `script-src 'self'` ကြောင့် blob မသုံးဘဲ static ဖိုင်အဖြစ် ထား။
class NovaCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = 512;
    this.buf = new Float32Array(this.size);
    this.fill = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true;
    let offset = 0;
    while (offset < channel.length) {
      const take = Math.min(this.size - this.fill, channel.length - offset);
      this.buf.set(channel.subarray(offset, offset + take), this.fill);
      this.fill += take;
      offset += take;
      if (this.fill === this.size) {
        const out = this.buf;
        this.port.postMessage(out, [out.buffer]);
        this.buf = new Float32Array(this.size);
        this.fill = 0;
      }
    }
    return true;
  }
}

registerProcessor('nova-capture', NovaCapture);
