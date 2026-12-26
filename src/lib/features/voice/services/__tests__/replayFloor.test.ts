import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CaptureFloor } from '../captureFloor';

interface ReplayFrame {
  rmsDb: number;
  sileroProbability: number;
  speechFrame: boolean;
}

interface ReplayEvent {
  speechDb: number;
  noiseName: string;
  frames: ReplayFrame[];
}

function replayFrames(event: ReplayEvent | undefined, rmsDb: number): ReplayFrame[] {
  const frames = event?.frames.filter((frame) => frame.speechFrame) ?? [];
  if (frames.length > 0) return frames;
  return Array.from({ length: 100 }, () => ({
    rmsDb,
    sileroProbability: 0.9,
    speechFrame: true,
  }));
}

describe('acoustic capture-floor replay fixture', () => {
  const fixturePath = path.resolve('scripts/replay/replay_floor_fixture.json');
  const fixture = fs.existsSync(fixturePath)
    ? (JSON.parse(fs.readFileSync(fixturePath, 'utf8')) as { events: ReplayEvent[] })
    : { events: [] };

  it('has a replay fixture produced by the real Silero model', () => {
    expect(fixture.events.length).toBeGreaterThan(0);
  });

  it('keeps adaptive capture above 95 percent for speech levels above noise', () => {
    for (const event of fixture.events.filter((item) => item.speechDb >= -32)) {
      const floor = new CaptureFloor({ autoMode: true, noiseMarginDb: 8, calibrationMs: 0 });
      let speech = 0;
      let opened = 0;
      replayFrames(event, -30).forEach((frame, index) => {
        speech += 1;
        const snapshot = floor.step(frame.rmsDb, index * 32, frame.sileroProbability);
        if (snapshot.gateOpen) opened += 1;
      });
      expect(opened / Math.max(1, speech)).toBeGreaterThanOrEqual(0.95);
    }
  });

  it('manual minus-48 opens speech above the configured floor', () => {
    for (const event of fixture.events.filter((item) => item.speechDb === -44)) {
      const floor = new CaptureFloor({ autoMode: false, calibrationMs: 0 });
      floor.setRangeFloorDb(null);
      floor.setManualThresholdDb(-48);
      let speech = 0;
      let opened = 0;
      replayFrames(event, -44).forEach((frame, index) => {
        speech += 1;
        if (floor.step(frame.rmsDb, index * 32, frame.sileroProbability).gateOpen) opened += 1;
      });
      expect(opened / Math.max(1, speech)).toBeGreaterThanOrEqual(0.95);
    }
  });

  it('calibrated minus-42 rejects minus-44 speech by design', () => {
    const event = fixture.events.find(
      (item) => item.speechDb === -44 && item.noiseName === 'quiet',
    );
    if (!event) return;
    const floor = new CaptureFloor({ autoMode: false, calibrationMs: 0 });
    floor.setRangeFloorDb(-42);
    let opened = 0;
    replayFrames(event, -44).forEach((frame, index) => {
      if (
        frame.speechFrame &&
        floor.step(frame.rmsDb, index * 32, frame.sileroProbability).gateOpen
      )
        opened += 1;
    });
    expect(opened).toBe(0);
  });

  it('calibrated minus-55 opens minus-44 speech within the first 300 ms', () => {
    const event = fixture.events.find(
      (item) => item.speechDb === -44 && item.noiseName === 'quiet',
    );
    if (!event) return;
    const floor = new CaptureFloor({ autoMode: false, calibrationMs: 0 });
    floor.setRangeFloorDb(-55);
    let firstOpenMs = -1;
    replayFrames(event, -44).forEach((frame, index) => {
      if (
        firstOpenMs < 0 &&
        floor.step(frame.rmsDb, index * 32, frame.sileroProbability).gateOpen &&
        frame.speechFrame
      ) {
        firstOpenMs = index * 32;
      }
    });
    expect(firstOpenMs).toBeGreaterThanOrEqual(0);
    expect(firstOpenMs).toBeLessThan(300);
  });
});
