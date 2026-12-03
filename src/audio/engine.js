// void records 2 :: audio graph
// source -> bass -> treble -> tone -> fry -> [dry + reverb] -> master -> analyser -> out
// one context, created lazily on the first gesture.

let ctx = null;
let source = null;
let bass, treble, tone, fry, dry, wet, convolver, master, analyser, crackleGain, crackleSrc;
let freq = null;
let time = null;
let impulseBytes = null;
let fryCurve = null;
let fryCache = -1;
let attached = null;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function makeCurve(amount) {
  // 4096 is plenty: v1 built a 65536-point curve on every slider move.
  const n = 4096;
  const curve = new Float32Array(n);
  const k = amount * 90;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    curve[i] = k <= 0 ? x : ((1 + k) * x) / (1 + k * Math.abs(x));
  }
  return curve;
}

function makeImpulse(seconds = 2.2, decay = 2.6) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
  }
  return buf;
}

function makeCrackle() {
  // vr1's recipe, verbatim: quiet needle hiss + scattered sharp pops that fade
  // out. the pops are additive bursts with decay tails, not noise swells.
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * 3);
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * 0.045;
  let t = 0;
  while (t < len) {
    t += Math.floor(Math.random() * sr * 0.3) + 300;
    if (t >= len) break;
    const amp = 0.12 + Math.random() * 0.32;
    const dur = Math.floor(Math.random() * 350) + 180;
    for (let j = 0; j < dur && t + j < len; j++) d[t + j] += (Math.random() * 2 - 1) * amp * (1 - j / dur);
  }
  return buf;
}

export const engine = {
  get context() { return ctx; },
  get analyser() { return analyser; },

  attach(audioEl) {
    if (attached === audioEl) return ctx;
    attached = audioEl;
    if (!ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      ctx = new Ctx({ latencyHint: 'playback' });

      source = ctx.createMediaElementSource(audioEl);

      bass = ctx.createBiquadFilter();
      bass.type = 'lowshelf';
      bass.frequency.value = 200;

      treble = ctx.createBiquadFilter();
      treble.type = 'highshelf';
      treble.frequency.value = 3200;

      tone = ctx.createBiquadFilter();
      tone.type = 'lowpass';
      tone.frequency.value = 20000;
      tone.Q.value = 0.4;

      fry = ctx.createWaveShaper();
      fry.oversample = '2x';       // 4x is 2x the CPU for no audible gain here
      fry.curve = makeCurve(0);

      dry = ctx.createGain();
      dry.gain.value = 0.92;

      convolver = ctx.createConvolver();
      convolver.buffer = makeImpulse();

      wet = ctx.createGain();
      wet.gain.value = 0;

      master = ctx.createGain();
      master.gain.value = 0.8;

      analyser = ctx.createAnalyser();
      analyser.fftSize = 512;      // v1 territory was much bigger for no reason
      analyser.smoothingTimeConstant = 0.78;
      freq = new Uint8Array(analyser.frequencyBinCount);
      time = new Uint8Array(analyser.fftSize);

      crackleSrc = ctx.createBufferSource();
      crackleSrc.buffer = makeCrackle();
      crackleSrc.loop = true;
      // band it like vr1: 180hz highpass + 6800hz lowpass keeps it needle-like
      const crHp = ctx.createBiquadFilter();
      crHp.type = 'highpass';
      crHp.frequency.value = 180;
      const crLp = ctx.createBiquadFilter();
      crLp.type = 'lowpass';
      crLp.frequency.value = 6800;
      crackleGain = ctx.createGain();
      crackleGain.gain.value = 0;
      crackleSrc.connect(crHp);
      crHp.connect(crLp);
      crLp.connect(crackleGain);
      crackleGain.connect(master);
      crackleSrc.start();

      source.connect(bass);
      bass.connect(treble);
      treble.connect(tone);
      tone.connect(fry);
      fry.connect(dry);
      dry.connect(master);
      fry.connect(convolver);
      convolver.connect(wet);
      wet.connect(master);
      master.connect(analyser);
      analyser.connect(ctx.destination);
    }
    return ctx;
  },

  resume() {
    if (!ctx) return Promise.resolve();
    return ctx.state === 'suspended' ? ctx.resume().catch(() => {}) : Promise.resolve();
  },

  suspend() { if (ctx && ctx.state === 'running') ctx.suspend().catch(() => {}); },

  setVolume(v, ramp = 0.02) {
    if (!master) return;
    const target = clamp(v, 0, 1.4);
    const t = ctx.currentTime;
    master.gain.cancelScheduledValues(t);
    master.gain.setTargetAtTime(target, t, Math.max(0.005, ramp));
  },

  fadeTo(v, seconds, done) {
    if (!master) { if (done) done(); return; }
    const t = ctx.currentTime;
    master.gain.cancelScheduledValues(t);
    master.gain.setValueAtTime(master.gain.value, t);
    master.gain.linearRampToValueAtTime(clamp(v, 0, 1.4), t + Math.max(0.02, seconds));
    if (done) setTimeout(done, Math.max(20, seconds * 1000) + 10);
  },

  setBass(db) { if (bass) bass.gain.value = clamp(db, -18, 32); },
  setTreble(db) { if (treble) treble.gain.value = clamp(db, -18, 24); },
  setTone(hz) {
    if (tone) tone.frequency.value = clamp(hz, 180, 20000);
  },
  setVerb(amount, seconds) {
    if (!wet || !ctx) return;
    wet.gain.setTargetAtTime(clamp(amount, 0, 1), ctx.currentTime, 0.05);
    if (seconds && convolver) {
      const key = Math.round(seconds * 10);
      if (key !== impulseBytes) {
        impulseBytes = key;
        convolver.buffer = makeImpulse(clamp(seconds, 0.4, 5));
      }
    }
  },
  setFry(amount) {
    if (!fry) return;
    const a = clamp(amount, 0, 1);
    const key = Math.round(a * 100);
    if (key === fryCache) return;
    fryCache = key;
    if (key === 0) { if (fryCurve) { fry.curve = null; fryCurve = null; } return; }
    if (!fryCurve) fryCurve = new Float32Array(4096);
    fryCurve.set(makeCurve(a));
    fry.curve = fryCurve;
  },
  setCrackle(on) {
    if (!crackleGain || !ctx) return;
    crackleGain.gain.setTargetAtTime(on ? 1 : 0, ctx.currentTime, 0.08);
  },

  /** one pass over the analyser, shared by every visual */
  levels() {
    if (!analyser) return { bass: 0, mid: 0, high: 0, level: 0, freq, time };
    analyser.getByteFrequencyData(freq);
    analyser.getByteTimeDomainData(time);
    const n = freq.length;
    const third = Math.floor(n / 3);
    let b = 0, m = 0, h = 0;
    for (let i = 0; i < third; i++) b += freq[i];
    for (let i = third; i < third * 2; i++) m += freq[i];
    for (let i = third * 2; i < n; i++) h += freq[i];
    return {
      bass: b / (third * 255),
      mid: m / (third * 255),
      high: h / ((n - third * 2) * 255),
      level: (b + m + h) / (n * 255),
      freq,
      time,
    };
  },
};
