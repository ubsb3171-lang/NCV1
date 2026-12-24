export const captureFloorLive = $state({
  effectiveDb: -50,
  noiseDb: -50,
  updatedAt: 0,
  inCall: false,
});

let lastUpdateAt = 0;

export function updateCaptureFloorLive(effectiveDb: number, noiseDb: number, now = performance.now()) {
  if (now - lastUpdateAt < 500) return;
  captureFloorLive.effectiveDb = effectiveDb;
  captureFloorLive.noiseDb = noiseDb;
  captureFloorLive.updatedAt = now;
  lastUpdateAt = now;
}
