// 隐藏窗口里的录音器:麦克风 -> 16kHz 单声道 -> 裁剪首尾静音 -> 16bit PCM wav
const TARGET_RATE = 16000;
const FRAME = 320; // 20ms @16kHz
const PAD_FRAMES = 10; // 保留语音前后各 200ms
const MIN_VOICED_MS = 300; // 有声部分少于这个时长视为"没说话"

let stream = null, ctx = null, src = null, proc = null;
let chunks = [];
let starting = null;

async function doStart() {
  stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: true },
  });
  ctx = new AudioContext({ sampleRate: TARGET_RATE });
  src = ctx.createMediaStreamSource(stream);
  proc = ctx.createScriptProcessor(4096, 1, 1);
  chunks = [];
  proc.onaudioprocess = (e) => chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
  src.connect(proc);
  proc.connect(ctx.destination); // 输出缓冲保持全零,不会外放
}

function teardown() {
  try { proc && proc.disconnect(); } catch {}
  try { src && src.disconnect(); } catch {}
  try { stream && stream.getTracks().forEach((t) => t.stop()); } catch {}
  try { ctx && ctx.close(); } catch {}
  proc = src = stream = ctx = null;
}

function resample(samples, from, to) {
  if (from === to) return samples;
  const n = Math.floor((samples.length * to) / from);
  const out = new Float32Array(n);
  const ratio = from / to;
  for (let i = 0; i < n; i++) {
    const p = i * ratio, i0 = Math.floor(p), i1 = Math.min(i0 + 1, samples.length - 1);
    out[i] = samples[i0] + (samples[i1] - samples[i0]) * (p - i0);
  }
  return out;
}

function trimSilence(samples) {
  const frames = Math.floor(samples.length / FRAME);
  if (frames === 0) return { samples, voicedMs: 0 };
  const rms = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let s = 0;
    for (let i = f * FRAME; i < (f + 1) * FRAME; i++) s += samples[i] * samples[i];
    rms[f] = Math.sqrt(s / FRAME);
  }
  const sorted = Array.from(rms).sort((a, b) => a - b);
  const noise = sorted[Math.floor(sorted.length * 0.2)];
  const thr = Math.max(0.01, noise * 3);
  let first = -1, last = -1, voiced = 0;
  for (let f = 0; f < frames; f++) {
    if (rms[f] > thr) { if (first < 0) first = f; last = f; voiced++; }
  }
  const voicedMs = voiced * 20;
  if (first < 0) return { samples: new Float32Array(0), voicedMs: 0 };
  const a = Math.max(0, first - PAD_FRAMES) * FRAME;
  const b = Math.min(frames, last + 1 + PAD_FRAMES) * FRAME;
  return { samples: samples.subarray(a, b), voicedMs };
}

function encodeWav(samples, rate) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); w(8, 'WAVE');
  w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buf);
}

async function doStop() {
  if (!ctx) return { wav: null, reason: 'not-recording' };
  const rate = ctx.sampleRate;
  const got = chunks;
  chunks = [];
  teardown();
  let total = 0;
  got.forEach((c) => (total += c.length));
  const all = new Float32Array(total);
  let o = 0;
  got.forEach((c) => { all.set(c, o); o += c.length; });
  const rec = resample(all, rate, TARGET_RATE);
  const seconds = rec.length / TARGET_RATE;
  const { samples, voicedMs } = trimSilence(rec);
  if (voicedMs < MIN_VOICED_MS) return { wav: null, reason: 'no-speech', seconds, voicedMs };
  return { wav: encodeWav(samples, TARGET_RATE), seconds, sentSeconds: samples.length / TARGET_RATE, voicedMs };
}

window.api.onCmd(async ({ id, cmd }) => {
  try {
    if (cmd === 'start') {
      starting = doStart();
      await starting;
      window.api.reply({ id, ok: true });
    } else if (cmd === 'stop') {
      try { await starting; } catch {}
      const r = await doStop();
      window.api.reply({ id, ok: true, ...r });
    }
  } catch (e) {
    teardown();
    window.api.reply({ id, ok: false, error: String((e && e.message) || e) });
  }
});
