const SAMPLE_RATE = 16_000;

export function resamplePcm(
  samples: Float32Array,
  inputRate: number,
  outputRate = SAMPLE_RATE,
): Float32Array {
  if (
    !Number.isFinite(inputRate) ||
    inputRate <= 0 ||
    !Number.isFinite(outputRate) ||
    outputRate <= 0
  ) {
    throw new Error('Audio sample rate must be a positive number.');
  }
  if (inputRate === outputRate) return samples;

  const outputLength = Math.floor((samples.length * outputRate) / inputRate);
  const output = new Float32Array(outputLength);
  if (inputRate < outputRate) {
    for (let i = 0; i < outputLength; i++) {
      const position = (i * inputRate) / outputRate;
      const left = Math.floor(position);
      const fraction = position - left;
      const right = Math.min(left + 1, samples.length - 1);
      output[i] = samples[left] * (1 - fraction) + samples[right] * fraction;
    }
    return output;
  }

  const ratio = inputRate / outputRate;
  for (let i = 0; i < outputLength; i++) {
    const start = i * ratio;
    const end = Math.min((i + 1) * ratio, samples.length);
    let weighted = 0;
    let weight = 0;
    for (let source = Math.floor(start); source < end; source++) {
      const overlap = Math.min(source + 1, end) - Math.max(source, start);
      weighted += samples[source] * overlap;
      weight += overlap;
    }
    output[i] = weight ? weighted / weight : 0;
  }
  return output;
}
