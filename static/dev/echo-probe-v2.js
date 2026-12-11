'use strict';
// ---- settings (same constraints Nova uses in VoiceCall.svelte) -------------
const AEC_ON_CONSTRAINTS = { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, sampleRate: 16000 } };
const AEC_OFF_CONSTRAINTS = { audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true, sampleRate: 16000 } };
const SILENCE_MS = 2000;
const PLAY_MS = 6000;
const TAIL_MS = 2000;
const GAP_MS = 3000;
const WARMUP_MS = 1000;
const SAMPLE_EVERY_MS = 100;
const REPEATS = 3;
const TRIAL_ORDER = [
  '1 Web Audio direct (AEC on)',
  '2 Web Audio direct (AEC off control)',
  '3 Ducked (gain 0.25, AEC on)',
];

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (msg) => { $('log').textContent += msg + '\n'; };
const db = (x) => 20 * Math.log10(Math.max(x, 1e-9));
function setStatus(text, silent) {
  const s = $('status');
  s.textContent = text;
  s.className = silent ? 'silent' : '';
}

function makeTestSound(ctx) {
  const rate = ctx.sampleRate, n = Math.round(rate * PLAY_MS / 1000);
  const buf = ctx.createBuffer(1, n, rate), d = buf.getChannelData(0);
  const aHp = Math.exp(-2 * Math.PI * 300 / rate), aLp = Math.exp(-2 * Math.PI * 3400 / rate);
  let hpPrevIn = 0, hpPrevOut = 0, lp = 0, seed = 12345;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296 * 2 - 1;
  };
  for (let i = 0; i < n; i++) {
    const x = rnd();
    const hp = aHp * (hpPrevOut + x - hpPrevIn);
    hpPrevIn = x;
    hpPrevOut = hp;
    lp = (1 - aLp) * hp + aLp * lp;
    const t = i / rate;
    d[i] = lp * (0.5 + 0.5 * Math.sin(2 * Math.PI * 4 * t));
  }
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(d[i]));
  const scale = 0.8 / (peak || 1);
  for (let i = 0; i < n; i++) d[i] *= scale;
  const burst = Math.round(rate * 0.2);
  for (let i = 0; i < burst; i++) d[i] = 0.5 * Math.sin(2 * Math.PI * 1000 * i / rate);
  let e = 0;
  for (let i = 0; i < n; i++) e += d[i] * d[i];
  return { buf, rmsDb: db(Math.sqrt(e / n)) };
}

function makeMeter(micCtx, stream) {
  const src = micCtx.createMediaStreamSource(stream);
  const an = micCtx.createAnalyser();
  an.fftSize = 2048;
  src.connect(an);
  const data = new Float32Array(an.fftSize);
  return () => {
    an.getFloatTimeDomainData(data);
    let e = 0, pk = 0;
    for (let i = 0; i < data.length; i++) {
      e += data[i] * data[i];
      pk = Math.max(pk, Math.abs(data[i]));
    }
    return { rms: Math.sqrt(e / data.length), peak: pk };
  };
}

async function record(read, ms) {
  const out = [], end = performance.now() + ms;
  while (performance.now() < end) {
    out.push(read());
    await sleep(SAMPLE_EVERY_MS);
  }
  return out;
}

const powerMeanDb = (xs) =>
  db(Math.sqrt(xs.reduce((a, r) => a + r.rms * r.rms, 0) / Math.max(xs.length, 1)));
const peakDb = (xs) => db(Math.max(0, ...xs.map((r) => r.peak)));
const percentile = (xs, p) => {
  const sorted = [...xs].sort((a, b) => a - b);
  if (!sorted.length) return NaN;
  const rank = (sorted.length - 1) * p;
  const low = Math.floor(rank), high = Math.ceil(rank);
  return sorted[low] + (sorted[high] - sorted[low]) * (rank - low);
};

async function runTrial(name, mode, repeat, ctx, test, read) {
  setStatus(`${name} repeat ${repeat}/${REPEATS}: warming up`, false);
  await record(read, WARMUP_MS);
  setStatus(`${name}: STAY SILENT (measuring noise floor)`, true);
  const floor = await record(read, SILENCE_MS);
  setStatus(`${name}: STAY SILENT (playing test sound)`, true);
  const src = ctx.createBufferSource();
  src.buffer = test.buf;
  const g = ctx.createGain();
  g.gain.value = mode === 'ducked' ? 0.25 : 1;
  src.connect(g);
  g.connect(ctx.destination);
  src.start();
  const play = await record(read, PLAY_MS);
  setStatus(`${name}: STAY SILENT (tail)`, true);
  const tail = await record(read, TAIL_MS);
  const f = powerMeanDb(floor), p = powerMeanDb(play);
  return { name, repeat, floor: f, echo: p, peak: peakDb(play), above: p - f, tail: powerMeanDb(tail) };
}

function summarize(rows) {
  const names = TRIAL_ORDER.filter((name) => rows.some((r) => r.name === name));
  return names.map((name) => {
    const group = rows.filter((r) => r.name === name);
    const above = group.map((r) => r.above);
    const echo = group.map((r) => r.echo);
    const peak = group.map((r) => r.peak);
    const tail = group.map((r) => r.tail);
    return {
      name,
      medianAbove: percentile(above, 0.5),
      p90Above: percentile(above, 0.9),
      medianEcho: percentile(echo, 0.5),
      p90Echo: percentile(echo, 0.9),
      medianPeak: percentile(peak, 0.5),
      p90Peak: percentile(peak, 0.9),
      medianTail: percentile(tail, 0.5),
      p90Tail: percentile(tail, 0.9),
    };
  });
}

async function runMode(constraints, trials, playCtx, test) {
  let stream = null, micCtx = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia(constraints);
    const track = stream.getAudioTracks()[0];
    micCtx = new AudioContext({ sampleRate: 16000 });
    await micCtx.resume();
    const read = makeMeter(micCtx, stream);
    await sleep(500);
    const rows = [];
    for (const [name, mode] of trials) {
      for (let repeat = 1; repeat <= REPEATS; repeat++) {
        try {
          rows.push(await runTrial(name, mode, repeat, playCtx, test, read));
        } catch (e) {
          rows.push({ name, repeat, error: String(e && e.message || e) });
          log('Trial failed: ' + name + ' repeat ' + repeat + ': ' + e);
        }
        if (repeat < REPEATS) {
          setStatus('Pause between repetitions…', false);
          await sleep(GAP_MS);
        }
      }
      setStatus('Pause between trials…', false);
      await sleep(GAP_MS);
    }
    return {
      rows,
      trackLabel: track.label,
      trackSettings: track.getSettings(),
      trackConstraints: track.getConstraints(),
    };
  } finally {
    stream?.getTracks().forEach((t) => t.stop());
    if (micCtx && micCtx.state !== 'closed') await micCtx.close();
  }
}

const fmt = (x) => (Number.isFinite(x) ? x.toFixed(1) : 'n/a');
let tableText = '';

$('start').onclick = async () => {
  $('start').disabled = true;
  $('log').textContent = '';
  try {
    const playCtx = new AudioContext();
    await playCtx.resume();
    const devices = await navigator.mediaDevices.enumerateDevices();
    const test = makeTestSound(playCtx);
    const offMode = await runMode(AEC_OFF_CONSTRAINTS, [
      ['2 Web Audio direct (AEC off control)', 'direct'],
    ], playCtx, test);
    const onMode = await runMode(AEC_ON_CONSTRAINTS, [
      ['1 Web Audio direct (AEC on)', 'direct'],
      ['3 Ducked (gain 0.25, AEC on)', 'ducked'],
    ], playCtx, test);
    const runtime = typeof window.__TAURI_INTERNALS__ !== 'undefined' ? 'Tauri WebView2' : 'browser';
    const env = {
      runtime,
      userAgent: navigator.userAgent,
      aecOnTrackLabel: onMode.trackLabel,
      aecOnTrackSettings: onMode.trackSettings,
      aecOnTrackConstraints: onMode.trackConstraints,
      aecOffTrackLabel: offMode.trackLabel,
      aecOffTrackSettings: offMode.trackSettings,
      aecOffTrackConstraints: offMode.trackConstraints,
      playContext: {
        sampleRate: playCtx.sampleRate,
        baseLatency: playCtx.baseLatency,
        outputLatency: playCtx.outputLatency,
      },
      audioOutputs: devices.filter((d) => d.kind === 'audiooutput').map((d) => d.label || '(label hidden)'),
      audioInputs: devices.filter((d) => d.kind === 'audioinput').map((d) => d.label || '(label hidden)'),
    };
    $('env').textContent = JSON.stringify(env, null, 2);
    const rows = [...onMode.rows, ...offMode.rows];
    const summary = summarize(rows.filter((r) => !r.error));
    const lines = [];
    lines.push('Nova echo probe v2 | ' + new Date().toISOString());
    lines.push('runtime: ' + runtime + ' | userAgent: ' + navigator.userAgent);
    lines.push('output: ' + (env.audioOutputs.join(' ; ') || 'n/a') + ' | AEC on mic: ' + onMode.trackLabel + ' | AEC off mic: ' + offMode.trackLabel);
    lines.push('AEC on settings: echoCancellation=' + env.aecOnTrackSettings.echoCancellation + ' noiseSuppression=' + env.aecOnTrackSettings.noiseSuppression + ' autoGainControl=' + env.aecOnTrackSettings.autoGainControl);
    lines.push('AEC off settings: echoCancellation=' + env.aecOffTrackSettings.echoCancellation + ' noiseSuppression=' + env.aecOffTrackSettings.noiseSuppression + ' autoGainControl=' + env.aecOffTrackSettings.autoGainControl);
    lines.push('test sound level: ' + fmt(test.rmsDb) + ' dBFS (RMS)');
    lines.push('repetitions: ' + REPEATS + ' | warm-up: ' + WARMUP_MS + ' ms');
    lines.push('');
    lines.push('summary (percentiles across repetitions)');
    lines.push('trial | median echo above noise | p90 echo above noise | median mean echo | p90 mean echo | median peak | p90 peak | median tail | p90 tail');
    for (const r of summary) {
      lines.push(`${r.name} | ${fmt(r.medianAbove)} | ${fmt(r.p90Above)} | ${fmt(r.medianEcho)} | ${fmt(r.p90Echo)} | ${fmt(r.medianPeak)} | ${fmt(r.p90Peak)} | ${fmt(r.medianTail)} | ${fmt(r.p90Tail)}`);
    }
    lines.push('');
    lines.push('raw repetitions');
    lines.push('trial | repeat | noise floor dBFS | mean echo dBFS | peak dBFS | echo above noise (dB) | tail dBFS');
    for (const r of rows) {
      lines.push(r.error
        ? `${r.name} | ${r.repeat} | ERROR: ${r.error}`
        : `${r.name} | ${r.repeat} | ${fmt(r.floor)} | ${fmt(r.echo)} | ${fmt(r.peak)} | ${fmt(r.above)} | ${fmt(r.tail)}`);
    }
    tableText = lines.join('\n');
    let html = '<h3>Summary (percentiles across repetitions)</h3><table><tr><th>Trial</th><th>Median echo above noise</th><th>P90 echo above noise</th><th>Median mean echo</th><th>P90 mean echo</th><th>Median peak</th><th>P90 peak</th><th>Median tail</th><th>P90 tail</th></tr>';
    for (const r of summary) {
      html += `<tr><td>${r.name}</td><td>${fmt(r.medianAbove)}</td><td>${fmt(r.p90Above)}</td><td>${fmt(r.medianEcho)}</td><td>${fmt(r.p90Echo)}</td><td>${fmt(r.medianPeak)}</td><td>${fmt(r.p90Peak)}</td><td>${fmt(r.medianTail)}</td><td>${fmt(r.p90Tail)}</td></tr>`;
    }
    html += '</table><h3>Raw repetitions</h3><table><tr><th>Trial</th><th>Repeat</th><th>Noise floor dBFS</th><th>Mean echo dBFS</th><th>Peak dBFS</th><th>Echo above noise (dB)</th><th>Tail dBFS</th></tr>';
    for (const r of rows) {
      html += r.error
        ? `<tr><td>${r.name}</td><td>${r.repeat}</td><td colspan="5">ERROR: ${r.error}</td></tr>`
        : `<tr><td>${r.name}</td><td>${r.repeat}</td><td>${fmt(r.floor)}</td><td>${fmt(r.echo)}</td><td>${fmt(r.peak)}</td><td>${fmt(r.above)}</td><td>${fmt(r.tail)}</td></tr>`;
    }
    $('results').innerHTML = html + '</table><pre>' + tableText.replace(/</g, '&lt;') + '</pre>';
    $('copy').disabled = false;
    setStatus('Done. You can speak again. Click "Copy table" and paste it back.', false);
    playCtx.close();
  } catch (e) {
    setStatus('Failed: ' + (e && e.message || e), false);
    log(String(e && e.stack || e));
    $('start').disabled = false;
  }
};

$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(tableText);
    setStatus('Copied.', false);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = tableText;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    setStatus('Copied (fallback).', false);
  }
};
