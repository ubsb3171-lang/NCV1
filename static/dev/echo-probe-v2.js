'use strict';
// Self-contained: no network, no storage, no Nova code. Dev-only measurement page.
// "?fast" shortens every window (used only for automated smoke tests; the numbers are not meaningful then).
const FAST = /[?&]fast\b/.test(location.search);
const T = FAST ? { warm: 800, floor: 500, play: 1500, tail: 400, gap: 300 }
               : { warm: 4000, floor: 2000, play: 5000, tail: 1500, gap: 1000 };
const SAMPLE_EVERY_MS = 100;

// Mic processing profiles. "nova" is what Nova uses today. "aec" isolates the echo canceller (no AGC/NS drift).
// "raw" has everything off and is the reference for how loud the echo really is at the microphone.
const PROFILES = [
  { id: 'nova', label: 'Nova settings (AEC+NS+AGC)', c: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } },
  { id: 'aec',  label: 'AEC only',                   c: { echoCancellation: true, noiseSuppression: false, autoGainControl: false } },
  { id: 'raw',  label: 'All processing OFF',         c: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } },
];
const PATHS = ['direct', 'loopback'];

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (m) => { $('log').textContent += m + '\n'; };
const db = (x) => 10 * Math.log10(Math.max(x, 1e-12));          // x is a power
const dbAmp = (x) => 20 * Math.log10(Math.max(x, 1e-9));       // x is an amplitude
const fmt = (x, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : 'n/a');
function setStatus(t, silent) { const s = $('status'); s.textContent = t; s.className = silent ? 'silent' : ''; }
function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const median = (xs) => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); if (!s.length) return NaN; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// ---- test sound: speech-like band-limited noise (300-3400 Hz) with 4 Hz amplitude modulation + 200 ms 1 kHz burst ----
function makeTestSound(ctx) {
  const rate = ctx.sampleRate, n = Math.round(rate * T.play / 1000);
  const buf = ctx.createBuffer(1, n, rate), d = buf.getChannelData(0);
  const aHp = Math.exp(-2 * Math.PI * 300 / rate), aLp = Math.exp(-2 * Math.PI * 3400 / rate);
  let hpPrevIn = 0, hpPrevOut = 0, lp = 0, seed = 12345;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 * 2 - 1; };
  for (let i = 0; i < n; i++) {
    const x = rnd();
    const hp = aHp * (hpPrevOut + x - hpPrevIn); hpPrevIn = x; hpPrevOut = hp;
    lp = (1 - aLp) * hp + aLp * lp;
    d[i] = lp * (0.5 + 0.5 * Math.sin(2 * Math.PI * 4 * (i / rate)));
  }
  let peak = 0; for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(d[i]));
  const scale = 0.8 / (peak || 1);
  for (let i = 0; i < n; i++) d[i] *= scale;
  const burst = Math.round(rate * 0.2);
  for (let i = 0; i < burst; i++) d[i] = 0.5 * Math.sin(2 * Math.PI * 1000 * i / rate);
  let e = 0; for (let i = 0; i < n; i++) e += d[i] * d[i];
  return { buf, rmsDb: db(e / n) };
}

// ---- mic level meter (power per ~100 ms window) ------------------------------------------------
function makeMeter(micCtx, stream) {
  const src = micCtx.createMediaStreamSource(stream);
  const an = micCtx.createAnalyser(); an.fftSize = 2048;
  src.connect(an);
  const data = new Float32Array(an.fftSize);
  return {
    read() { an.getFloatTimeDomainData(data); let e = 0; for (let i = 0; i < data.length; i++) e += data[i] * data[i]; return e / data.length; },
    close() { try { src.disconnect(); an.disconnect(); } catch { /* ignore */ } },
  };
}
async function record(meter, ms) {   // array of {t (ms since start), p (power)}
  const out = [], t0 = performance.now();
  while (performance.now() - t0 < ms) { out.push({ t: performance.now() - t0, p: meter.read() }); await sleep(SAMPLE_EVERY_MS); }
  return out;
}
const meanPower = (xs) => xs.reduce((a, r) => a + r.p, 0) / Math.max(xs.length, 1);

// ---- local WebRTC loopback (Chromium applies its echo canceller to audio that is played from a WebRTC track) ----
async function startLoopback(stream, audioEl) {
  const pc1 = new RTCPeerConnection(), pc2 = new RTCPeerConnection();
  pc1.onicecandidate = (e) => { if (e.candidate) pc2.addIceCandidate(e.candidate).catch(() => {}); };
  pc2.onicecandidate = (e) => { if (e.candidate) pc1.addIceCandidate(e.candidate).catch(() => {}); };
  const remote = new Promise((resolve) => { pc2.ontrack = (e) => resolve(e.streams[0] || new MediaStream([e.track])); });
  stream.getAudioTracks().forEach((t) => pc1.addTrack(t, stream));
  const offer = await pc1.createOffer(); await pc1.setLocalDescription(offer); await pc2.setRemoteDescription(offer);
  const answer = await pc2.createAnswer(); await pc2.setLocalDescription(answer); await pc1.setRemoteDescription(answer);
  audioEl.srcObject = await Promise.race([remote, sleep(5000).then(() => { throw new Error('WebRTC loopback: no remote track after 5 s'); })]);
  await audioEl.play();
  return () => { audioEl.pause(); audioEl.srcObject = null; pc1.close(); pc2.close(); };
}

// ---- one trial ---------------------------------------------------------------------------------
async function runTrial(path, ctx, test, meter, audioEl) {
  const floorS = await record(meter, T.floor);
  const src = ctx.createBufferSource(); src.buffer = test.buf;
  let cleanup = () => {};
  if (path === 'loopback') {
    const dest = ctx.createMediaStreamDestination();
    src.connect(dest);
    cleanup = await startLoopback(dest.stream, audioEl);
  } else {
    src.connect(ctx.destination);
  }
  src.start();
  const playS = await record(meter, T.play);
  cleanup();
  const tailS = await record(meter, T.tail);
  await sleep(T.gap);
  const onsetEnd = T.play * 0.12, steadyFrom = T.play * 0.3;
  const floorP = meanPower(floorS);
  const steadyP = meanPower(playS.filter((r) => r.t >= steadyFrom));
  const onset = Math.max(...playS.filter((r) => r.t < onsetEnd).map((r) => r.p), 1e-12);
  const echoOnlyP = steadyP - floorP;                 // power of the echo itself (noise floor removed)
  return {
    floor: db(floorP), steady: db(steadyP), onset: db(onset), tail: db(meanPower(tailS)),
    above: db(steadyP) - db(floorP),
    echoOnly: echoOnlyP > floorP * 0.26 ? db(echoOnlyP) : NaN,   // NaN = echo not detectable (< ~1 dB above the floor)
  };
}

// ---- main --------------------------------------------------------------------------------------
let outText = '';
$('start').onclick = async () => {
  $('start').disabled = true; $('copy').disabled = true; $('log').textContent = ''; $('results').textContent = '(running)';
  const reps = parseInt($('reps').value, 10) || 3;
  const scenario = $('scenario').value;
  const rows = [];                                  // {profile, path, rep, ...metrics}
  const settingsSeen = {};
  const warmFloors = {};
  let micCtx, playCtx;
  try {
    // permission + device probe with default constraints first, so labels are available
    const probe = await navigator.mediaDevices.getUserMedia({ audio: true }); probe.getTracks().forEach((t) => t.stop());
    micCtx = new AudioContext({ sampleRate: 16000 });   // like Nova's capture context
    playCtx = new AudioContext();                       // like Nova's TTS context (device default rate)
    await micCtx.resume(); await playCtx.resume();
    const devices = await navigator.mediaDevices.enumerateDevices();
    const env = {
      runtime: typeof window.__TAURI_INTERNALS__ !== 'undefined' ? 'Tauri WebView2' : 'browser',
      userAgent: navigator.userAgent,
      scenario,
      micContext: { sampleRate: micCtx.sampleRate }, playContext: { sampleRate: playCtx.sampleRate, outputLatency: playCtx.outputLatency },
      audioOutputs: devices.filter((d) => d.kind === 'audiooutput').map((d) => d.label || '(label hidden)'),
      audioInputs: devices.filter((d) => d.kind === 'audioinput').map((d) => d.label || '(label hidden)'),
    };
    const test = makeTestSound(playCtx);
    const audioEl = new Audio(); audioEl.autoplay = true; document.body.appendChild(audioEl);
    const order = shuffle(PROFILES);
    const total = order.length * reps * PATHS.length;
    let done = 0;
    for (const prof of order) {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { ...prof.c, sampleRate: 16000 } });
      const track = stream.getAudioTracks()[0];
      settingsSeen[prof.id] = track.getSettings();
      env.micTrackLabel = track.label;
      const meter = makeMeter(micCtx, stream);
      setStatus(`${prof.label}: STAY SILENT (warm-up, ${done}/${total} trials done)`, true);
      const warm = await record(meter, T.warm);
      warmFloors[prof.id] = db(meanPower(warm));
      for (let rep = 1; rep <= reps; rep++) {
        for (const path of shuffle(PATHS)) {
          setStatus(`${prof.label} · ${path} · repeat ${rep}/${reps}: STAY SILENT (${done}/${total} trials done)`, true);
          try { rows.push({ profile: prof.id, path, rep, ...(await runTrial(path, playCtx, test, meter, audioEl)) }); }
          catch (e) { log(`Trial failed: ${prof.id}/${path}/${rep}: ${e}`); rows.push({ profile: prof.id, path, rep, error: String(e && e.message || e) }); }
          done++;
        }
      }
      meter.close(); stream.getTracks().forEach((t) => t.stop());
    }
    $('env').textContent = JSON.stringify({ ...env, profileOrder: order.map((p) => p.id), micSettingsPerProfile: settingsSeen }, null, 2);

    // ---- summary ----
    const L = [];
    L.push('Nova echo probe v2 | ' + new Date().toISOString() + (FAST ? ' | FAST (numbers not meaningful)' : ''));
    L.push('runtime: ' + env.runtime + ' | device: ' + scenario + ' | outputs: ' + (env.audioOutputs.join(' ; ') || 'n/a') + ' | mic: ' + (env.micTrackLabel || 'n/a'));
    L.push('profile order: ' + order.map((p) => p.id).join(' > ') + ' | repeats: ' + reps + ' | path order shuffled per repeat');
    L.push('mic settings reported: ' + order.map((p) => p.id + ':ec=' + settingsSeen[p.id].echoCancellation + ',ns=' + settingsSeen[p.id].noiseSuppression + ',agc=' + settingsSeen[p.id].autoGainControl).join('  '));
    L.push('test sound level: ' + fmt(test.rmsDb) + ' dBFS (RMS)');
    L.push('');
    L.push('SUMMARY (median of repeats, dBFS; "echo-only" = echo power with the noise floor removed, ND = not detectable above the floor)');
    L.push('profile | path | floor | onset peak | steady echo | echo-only | above floor (dB) | tail | steady min..max');
    const get = (p, path) => rows.filter((r) => r.profile === p && r.path === path && !r.error);
    const med = (p, path, k) => median(get(p, path).map((r) => r[k]));
    const ndCount = (p, path) => get(p, path).filter((r) => !Number.isFinite(r.echoOnly)).length;
    for (const prof of PROFILES) for (const path of PATHS) {
      const g = get(prof.id, path);
      if (!g.length) { L.push(`${prof.id} | ${path} | no data`); continue; }
      const eo = med(prof.id, path, 'echoOnly'), nd = ndCount(prof.id, path);
      const eoText = nd * 2 > g.length ? 'ND' : fmt(eo);
      const st = g.map((r) => r.steady);
      L.push(`${prof.id} | ${path} | ${fmt(med(prof.id, path, 'floor'))} | ${fmt(med(prof.id, path, 'onset'))} | ${fmt(med(prof.id, path, 'steady'))} | ${eoText} | ${fmt(med(prof.id, path, 'above'))} | ${fmt(med(prof.id, path, 'tail'))} | ${fmt(Math.min(...st))}..${fmt(Math.max(...st))}`);
    }
    L.push('');
    L.push('DERIVED (positive = echo reduced)');
    const echoOf = (p, path) => { const g = get(p, path); return g.length && ndCount(p, path) * 2 <= g.length ? med(p, path, 'echoOnly') : NaN; };
    for (const path of PATHS) {
      const raw = echoOf('raw', path), aec = echoOf('aec', path), nova = echoOf('nova', path);
      const floorAec = med('aec', path, 'floor');
      let aecText;
      if (Number.isFinite(raw) && Number.isFinite(aec)) aecText = fmt(raw - aec) + ' dB';
      else if (Number.isFinite(raw) && !Number.isFinite(aec)) aecText = '>= ' + fmt(raw - floorAec) + ' dB (residual echo below the floor)';
      else aecText = 'n/a (raw echo not detectable)';
      const novaText = Number.isFinite(raw) && Number.isFinite(nova) ? fmt(raw - nova) + ' dB' : 'n/a';
      L.push(`AEC cancellation, ${path}: aec-only ${aecText} | with Nova settings ${novaText}`);
    }
    const rawD = echoOf('raw', 'direct'), rawL = echoOf('raw', 'loopback');
    L.push('Playback level at the mic with AEC off, loopback minus direct: ' + (Number.isFinite(rawD) && Number.isFinite(rawL) ? fmt(rawL - rawD) + ' dB' : 'n/a') + ' (about 0 means the loopback path itself did not change the volume)');
    const warn = [];
    for (const prof of PROFILES) {
      const fl = rows.filter((r) => r.profile === prof.id && !r.error).map((r) => r.floor);
      if (fl.length && Math.max(...fl) - Math.min(...fl) > 6) warn.push(`${prof.id}: noise floor moved by ${fmt(Math.max(...fl) - Math.min(...fl))} dB between trials (room noise or gain drift)`);
    }
    L.push('NOISE WARNINGS: ' + (warn.length ? warn.join(' ; ') : 'none'));
    L.push('');
    L.push('RAW TRIALS: profile path rep | floor | onset | steady | echo-only | tail');
    for (const r of rows) L.push(r.error ? `${r.profile} ${r.path} ${r.rep} | ERROR ${r.error}` : `${r.profile} ${r.path} ${r.rep} | ${fmt(r.floor)} | ${fmt(r.onset)} | ${fmt(r.steady)} | ${Number.isFinite(r.echoOnly) ? fmt(r.echoOnly) : 'ND'} | ${fmt(r.tail)}`);
    outText = L.join('\n');
    $('results').textContent = outText;
    $('copy').disabled = false;
    setStatus('Done. You can speak again. Click "Copy results" and paste it back.', false);
  } catch (e) {
    setStatus('Failed: ' + (e && e.message || e), false);
    log(String(e && e.stack || e));
    $('start').disabled = false;
  } finally {
    try { if (micCtx) micCtx.close(); if (playCtx) playCtx.close(); } catch { /* ignore */ }
  }
};
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText(outText); setStatus('Copied.', false); }
  catch { const ta = document.createElement('textarea'); ta.value = outText; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); setStatus('Copied (fallback).', false); }
};
