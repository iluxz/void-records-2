// void records 2 :: the void engine — audio-reactive analysis for the visuals.
//
// v1 grew a second audio element + context that silently played the track all
// over again just so it had something to analyse. it drifted, it double-played
// on some browsers, and it burned a whole context for nothing. v2 reads the one
// analyser in audio/engine.js and ticks on the one loop in core/loop.js.
//
// one pass over the analyser's bins per frame gives the raw material:
//   bass / mid / high / energy · spectral flux · spectral centroid
// two detectors sit on top of it:
//   beat  — flux vs an adaptive threshold with tempo-aware spacing, feeding a
//           bpm estimate (weighted interval histogram + confidence score)
//   pulse — the marquee. dramatic drum ACCENTS only: a hit that stands far above
//           the recent groove baseline gets ONE quick full-screen punch
//           (--ve-pulse snaps to 1, dies over ~200ms). the steady groove sits on
//           the baseline and never fires. "bang… bang… bang… bang" = 4 punches.
//
// the result goes out two ways:
//   1. css custom properties on :root — the same --ve-* names v1 used, so any
//      old binding keeps working, plus --ve-pulse for the accent punch
//   2. a live state object that ui/visuals.js reads, so the waves breathe with
//      the music instead of guessing
//
// api: voidEngine.init(engine, opts) · on / off · toggle · togglePulse ·
//      destroy · state (live getter) · spectrum (this frame's analyser pass)

import { engine } from './engine.js';
import { player } from './player.js';
import { loop } from '../core/loop.js';
import { clamp, $ } from '../core/util.js';

const VERSION = '2.0.0';

/* ------------------------------------------------------------------ tuning */
// smoothing time constants (ms)
const TAU_BASS = 35;
const TAU_MID = 70;
const TAU_HIGH = 50;
const TAU_FLUX = 50;
const TAU_CENTROID = 200;
const BEAT_DECAY = 0.0042;   // per ms — the beat flash dies in ~240ms
const PULSE_DECAY = 0.005;   // per ms — the accent punch dies in ~200ms
const HUD_MS = 400;

// onset detection: positive spectral flux over an adaptive threshold
const FLUX_WIN = 48;         // rolling window, ~0.8s of frames
const ONSET_FLOOR = 0.012;   // nothing below this flux is ever a hit
const ONSET_SD = 1.5;        // threshold = mean + sd * this

// tempo: onset intervals vote into a 20ms-binned histogram.
// 300..1000ms folded period = 60..200 bpm. no invented double-time.
const IV_MAX = 24;
const HIST_N = 35;
const BPM_CONF = 0.5;

// accents — the punch. tuned to fire a little too rarely, never too often.
const PULSE_RATIO = 1.8;     // hit strength must clear the groove baseline by...
const PULSE_MARGIN = 0.03;   // ...this much absolutely (quiet songs stay safe)...
const PULSE_FLOOR = 0.045;   // ...and be at least this strong in the first place
const PULSE_GAP = 130;       // ms between punches — one physical hit, one punch
const PULSE_BURST = 4;       // "bang bang bang bang" = 4 punches, not a strobe
const PULSE_WARMUP = 6;      // onsets seen before the baseline can be trusted
const PULSE_BASE_TAU = 2500; // the baseline follows the groove over ~2.5s

/* ------------------------------------------------------------------- state */
const state = {
  playing: false,
  dead: false,               // set when the engine throws - the void view watches this
  rate: 1,
  // core readings
  bass: 0, mid: 0, high: 0,
  energy: 0, level: 0, flux: 0,
  beat: 0,                     // 1 on a detected beat, decays fast
  bpm: 0, bpmConf: 0,
  centroid: 0,
  // the accent punch (marquee)
  pulse: 0,                    // 1 on a dramatic drum accent, decays in ~200ms
  pulseMode: true,             // toggleable, like the rainbow flavour below
  // v1 flavour kept alive for old css bindings
  overdrive: 0,
  rainbow: false, rainbowLevel: 0, rainbowHue: 0,
  loudFor: 0,
};

/* --------------------------------------------------------- module scratch */
let enabled = true;
let inited = false;
let eng = engine;
let unsub = null;
let hud = null;
let spectrum = null;
let reduced = false;
let mediaQuery = null;
let motionHandler = null;

let lastSrc = '';
let beatPulse = 0;
let pendingDt = 0;
let liteSkip = 0;
let hudAcc = 0;
let lastHudText = '';

// one-pass analysis scratch
let prevFreq = null;
let bassLo = 1, bassHi = 3, midHi = 23, highHi = 93;
let bassNorm = 1, midNorm = 1, highNorm = 1, fluxNorm = 1, centroidNorm = 1;
let edgeKey = 0;

// onsets + tempo
const fluxHist = new Float32Array(FLUX_WIN);
let fluxHead = 0, fluxCount = 0;
let lastOnset = 0, onsetDt = 0;
const ivRing = new Float32Array(IV_MAX);
let ivHead = 0, ivCount = 0;
const hist = new Float32Array(HIST_N);
let bpmRaw = 0;
let beatCount = 0;

// accents
let accentBase = 0;
let accentOnsets = 0;
let lastPulse = 0;
let burstPulses = 0;

// loud / quiet
let loudMean = 0, loudHold = 0, quietHold = 0, loudSince = 0, wasLoud = false;

/* ----------------------------------------------------------------- events */
const handlers = new Map();

/** the engine blew up - flip state.dead and tell whoever is watching (the void view). */
function engineFail(err) {
  if (state.dead) return;
  state.dead = true;
  console.warn('[void-engine] engine failed:', err);
  emitEvent('error', { message: String((err && err.message) || err) });
}

function emitEvent(ev, data) {
  const set = handlers.get(ev);
  if (!set) return;
  for (const fn of set) {
    try { fn(data); } catch (err) {
      console.warn('[void-engine]', ev, err);
      if (ev !== 'error') engineFail(err);
    }
  }
}

/* ---------------------------------------------------------------- analyse */
// band edges by frequency, not by "thirds" — the analyser's bin count and the
// context sample rate decide them once, then the maths stays integer-cheap.
function ensureEdges(n, sampleRate) {
  const key = n * 100000 + Math.round(sampleRate / 100);
  if (key === edgeKey) return;
  edgeKey = key;
  const binHz = sampleRate / (2 * n);
  bassLo = Math.max(1, Math.round(25 / binHz));
  bassHi = Math.max(bassLo + 1, Math.round(250 / binHz));
  midHi = Math.max(bassHi + 1, Math.round(2000 / binHz));
  highHi = Math.min(n, Math.max(midHi + 1, Math.round(14000 / binHz)));
  bassNorm = 1 / ((bassHi - bassLo) * 255);
  midNorm = 1 / ((midHi - bassHi) * 255);
  highNorm = 1 / ((highHi - midHi) * 255);
  fluxNorm = 1 / ((highHi - 1) * 255);
  centroidNorm = 1 / highHi;
  if (!prevFreq || prevFreq.length !== n) prevFreq = new Uint8Array(n);
}

const smooth = (cur, target, dt, tau) => cur + (target - cur) * (1 - Math.exp(-dt / tau));

/* ------------------------------------------------------- beat + tempo ---- */
function detectOnset(flux, ts) {
  fluxHist[fluxHead] = flux;
  fluxHead = (fluxHead + 1) % FLUX_WIN;
  if (fluxCount < FLUX_WIN) fluxCount++;
  if (fluxCount < 20) return false;

  let mean = 0;
  for (let i = 0; i < fluxCount; i++) mean += fluxHist[i];
  mean /= fluxCount;
  let variance = 0;
  for (let i = 0; i < fluxCount; i++) {
    const d = fluxHist[i] - mean;
    variance += d * d;
  }
  const sd = Math.sqrt(variance / fluxCount);
  if (flux <= mean + sd * ONSET_SD || flux < ONSET_FLOOR) return false;

  // tempo-aware spacing: the groove keeps its own hits apart, and once the
  // tempo is locked that gap tightens so 8th-note ghosts cannot double-fire.
  const period = state.bpm ? 60000 / state.bpm : 0;
  const gap = period ? clamp(period * 0.45, 140, 420) : 200;
  if (lastOnset && ts - lastOnset < gap) return false;
  onsetDt = lastOnset ? ts - lastOnset : 0;
  lastOnset = ts;
  return true;
}

function pushInterval(iv) {
  ivRing[ivHead] = iv;
  ivHead = (ivHead + 1) % IV_MAX;
  if (ivCount < IV_MAX) ivCount++;
}

// intervals vote for a tempo. recent intervals weigh more, votes cluster around
// the peak bin, and the confidence is simply how much of the room voted there.
// below BPM_CONF the histogram's answer is noise and state.bpm stays 0.
function updateTempo() {
  if (ivCount < 6) return;
  hist.fill(0);
  let total = 0;
  for (let k = 0; k < ivCount; k++) {
    const idx = (ivHead - 1 - k + IV_MAX) % IV_MAX;
    let iv = ivRing[idx];
    while (iv > 1000) iv /= 2;
    while (iv < 300) iv *= 2;
    const w = 0.5 + (0.5 * (ivCount - k)) / ivCount;
    hist[clamp(Math.floor((iv - 300) / 20), 0, HIST_N - 1)] += w;
    total += w;
  }
  let best = 0;
  for (let i = 1; i < HIST_N; i++) if (hist[i] > hist[best]) best = i;
  let votes = hist[best];
  if (best > 0) votes += hist[best - 1];
  if (best < HIST_N - 1) votes += hist[best + 1];
  const conf = total ? votes / total : 0;
  state.bpmConf = conf;
  if (conf < BPM_CONF) { state.bpm = 0; bpmRaw = 0; return; }

  // refine the period from the intervals that voted for the peak
  const lo = 300 + (best - 1) * 20;
  const hi = 300 + (best + 2) * 20;
  let sum = 0, weight = 0;
  for (let k = 0; k < ivCount; k++) {
    const idx = (ivHead - 1 - k + IV_MAX) % IV_MAX;
    let iv = ivRing[idx];
    while (iv > 1000) iv /= 2;
    while (iv < 300) iv *= 2;
    if (iv < lo || iv >= hi) continue;
    const w = 0.5 + (0.5 * (ivCount - k)) / ivCount;
    sum += iv * w;
    weight += w;
  }
  const period = weight ? sum / weight : 60000 / 120;
  const target = clamp(60000 / period, 60, 200);
  bpmRaw = bpmRaw ? bpmRaw + (target - bpmRaw) * 0.22 : target;
  const rounded = Math.round(bpmRaw);
  if (rounded !== state.bpm) {
    state.bpm = rounded;
    emitEvent('bpm', { bpm: rounded, confidence: conf });
  }
}

/* ------------------------------------------------------------- accents --- */
// the accent detector. every onset reports its strength and the baseline
// follows the groove ASYMMETRICALLY: big hits move it only a little, so a
// "bang… bang… bang… bang" run stays dramatic all four times instead of
// raising the bar out of its own reach. a hit only punches when it stands
// clearly above what the groove has been doing for the last couple of seconds.
function noteAccent(strength, ts) {
  accentOnsets++;
  const armed = accentOnsets > PULSE_WARMUP;
  const candidate = armed
    && strength >= accentBase * PULSE_RATIO
    && strength - accentBase >= PULSE_MARGIN
    && strength >= PULSE_FLOOR;
  // "bang… bang… bang… bang" is 2-4 punches, not a strobe light: cap the run,
  // and the cap resets the moment regular groove hits come back (or the room
  // goes quiet long enough for the next drama to be its own moment).
  if (!candidate || ts - lastPulse > 2500) burstPulses = 0;
  const isAccent = candidate && burstPulses < PULSE_BURST && ts - lastPulse >= PULSE_GAP;
  if (isAccent) {
    burstPulses++;
    lastPulse = ts;
  }
  // while the baseline is still learning the groove it takes full samples at
  // full speed and nothing fires — otherwise the first beats of a track look
  // dramatic just because the bar started at zero. once armed, big hits only
  // nudge it (clipped): that is what keeps "bang… bang… bang… bang" dramatic
  // all four times instead of raising the bar out of its own reach.
  const sample = armed ? Math.min(strength, accentBase * 1.6 + 0.01) : strength;
  accentBase += (sample - accentBase) * (1 - Math.exp(-Math.max(50, onsetDt) / PULSE_BASE_TAU));
  if (accentBase < 0.004) accentBase = 0.004;
  return isAccent;
}

function firePulse(strength, ts) {
  // reduced motion gets the event but no strobe — the punch is visual only
  if (!reduced) state.pulse = 1;
  emitEvent('pulse', {
    strength,
    bass: state.bass,
    energy: state.energy,
    bpm: state.bpm,
    time: ts,
  });
}

/* ------------------------------------------------------ loud / quiet ----- */
function trackLoudness(dtMs, ts) {
  const s = state;
  loudMean += (s.energy - loudMean) * (1 - Math.exp(-dtMs / 2000));
  const loudEdge = Math.max(0.5, loudMean * 1.3);

  if (s.energy >= loudEdge) {
    quietHold = 0;
    loudHold += dtMs;
    if (!wasLoud && loudHold >= 220) {
      wasLoud = true;
      loudSince = ts;
      emitEvent('loud', { energy: s.energy });
    }
  } else {
    loudHold = 0;
    quietHold += dtMs;
    if (wasLoud && quietHold >= 900) {
      wasLoud = false;
      loudSince = 0;
      emitEvent('quiet', { energy: s.energy });
    }
  }
  s.loudFor = wasLoud ? (ts - loudSince) / 1000 : 0;

  // rainbow flavour (v1 compat): rides genuinely loud sections only
  if (s.rainbow !== wasLoud && (wasLoud || quietHold >= 700)) {
    s.rainbow = wasLoud;
    document.body.classList.toggle('ve-rainbow', s.rainbow);
  }
  const intensity = clamp((s.energy - 0.55) / 0.35, 0, 1);
  s.overdrive = smooth(s.overdrive, wasLoud ? intensity : 0, dtMs, wasLoud ? 350 : 550);
  const rainbowTarget = s.rainbow ? Math.max(0.45, intensity) : 0;
  s.rainbowLevel = smooth(s.rainbowLevel, rainbowTarget, dtMs, s.rainbow ? 140 : 550);
  if (s.rainbowLevel < 0.005) { s.rainbowLevel = 0; s.rainbowHue = 0; }
  else s.rainbowHue = (s.rainbowHue + (dtMs / 1000) * (90 + s.energy * 300)) % 360;
}

/* --------------------------------------------------------------- css ----- */
const cssPrev = Object.create(null);
const root = document.documentElement;

function setVar(name, value) {
  if (cssPrev[name] === value) return;
  cssPrev[name] = value;
  root.style.setProperty(name, value);
}

function writeCss() {
  const s = state;
  const live = enabled && s.playing;
  const pulse = reduced ? 0 : s.pulse;

  // accent colour: purple -> cyan by mid, -> amber by high (the v1 palette)
  const t1 = Math.min(1, s.mid * 2.4);
  const t2 = Math.min(1, s.high * 3.2) * 0.7;
  let r = 139 + (94 - 139) * t1;
  let g = 92 + (230 - 92) * t1;
  let b = 246 + (255 - 246) * t1;
  r += (255 - r) * t2;
  g += (180 - g) * t2;
  b += (58 - b) * t2;

  const hue = (s.centroid - 0.18) * 160 + Math.log2(s.rate || 1) * 22 + s.rainbowHue * s.rainbowLevel;

  setVar('--ve-rgb', (r | 0) + ',' + (g | 0) + ',' + (b | 0));
  setVar('--ve-bass', s.bass.toFixed(3));
  setVar('--ve-mid', s.mid.toFixed(3));
  setVar('--ve-high', s.high.toFixed(3));
  setVar('--ve-energy', s.energy.toFixed(3));
  setVar('--ve-flux', s.flux.toFixed(3));
  setVar('--ve-beat', s.beat.toFixed(3));
  setVar('--ve-pulse', pulse.toFixed(3));
  setVar('--ve-hue', String(Math.round(hue)));
  setVar('--ve-aura', live ? (0.05 + s.energy * 0.38 + s.beat * 0.12 + pulse * 0.35 + s.rainbowLevel * 0.25).toFixed(3) : '0');
  setVar('--ve-scan', live ? (s.high * 0.28 + s.beat * 0.1 + pulse * 0.2 + s.rainbowLevel * 0.12).toFixed(3) : '0');
  setVar('--ve-spin', live ? (s.rate * 8 + s.centroid * 14 + s.rainbowLevel * 30).toFixed(2) : '0');
  setVar('--ve-over', live ? s.overdrive.toFixed(3) : '0');
  setVar('--ve-rainbow', live ? Math.min(0.88, s.rainbowLevel * (0.35 + s.energy * 0.55)).toFixed(3) : '0');
  setVar('--ve-rainbow-hue', Math.round(s.rainbowHue) + 'deg');
}

function reset() {
  const s = state;
  s.bass = s.mid = s.high = 0;
  s.energy = s.level = s.flux = 0;
  s.beat = s.bpm = s.bpmConf = s.centroid = 0;
  s.pulse = s.overdrive = 0;
  s.rainbow = false;
  s.rainbowLevel = 0;
  s.rainbowHue = 0;
  s.loudFor = 0;
  beatPulse = 0;
  lastOnset = 0;
  onsetDt = 0;
  beatCount = 0;
  bpmRaw = 0;
  accentBase = 0;
  accentOnsets = 0;
  lastPulse = 0;
  burstPulses = 0;
  loudMean = 0;
  loudHold = 0;
  quietHold = 0;
  loudSince = 0;
  wasLoud = false;
  fluxHead = 0;
  fluxCount = 0;
  ivHead = 0;
  ivCount = 0;
  fluxHist.fill(0);
  ivRing.fill(0);
  hist.fill(0);
  if (prevFreq) prevFreq.fill(0);
  spectrum = null;
  document.body.classList.remove('ve-rainbow');
  writeCss();
}

/* ------------------------------------------------------------------ hud --- */
function writeHud() {
  const node = hud || (hud = $('#chipVoid'));
  if (!node) return;
  const s = state;
  const text = !enabled ? 'void engine · off'
    : !s.playing ? 'void engine · idle'
      : 'void engine · ' + (s.bpm ? s.bpm + ' bpm · ' : 'listening · ') + Math.round(s.energy * 100) + '%';
  if (text === lastHudText) return;
  lastHudText = text;
  node.textContent = text;
}

/* ------------------------------------------------------------------ tick -- */
function tick(dtMs, ts) {
  const a = player.audio;
  const src = a ? (a.currentSrc || a.src || '') : '';
  if (src !== lastSrc) {
    lastSrc = src;
    reset();
  }
  const playing = !!(a && src && !a.paused && !a.ended);
  if (playing !== state.playing) {
    state.playing = playing;
    if (!playing) reset();
  }

  if (!enabled || !playing) {
    // idle: keep the hud honest, let the cached css writer coast on its zeros
    hudAcc += dtMs;
    if (hudAcc >= HUD_MS) { hudAcc = 0; writeHud(); }
    return;
  }

  // lite mode analyses every other tick and carries the skipped dt forward
  if (document.body.classList.contains('lite')) {
    if (++liteSkip % 2) {
      pendingDt += dtMs;
      return;
    }
    dtMs += pendingDt;
    pendingDt = 0;
  }

  state.rate = a.playbackRate || 1;

  const sample = eng.levels();
  if (!sample.freq) return;
  const freq = sample.freq;
  ensureEdges(freq.length, eng.context ? eng.context.sampleRate : 44100);

  // ---- one pass over the bins: bands, centroid, flux -----------------------
  let bassSum = 0, midSum = 0, highSum = 0, sum = 0, weighted = 0, flux = 0;
  for (let i = 1; i < highHi; i++) {
    const v = freq[i];
    if (i < bassHi) bassSum += v;
    else if (i < midHi) midSum += v;
    else highSum += v;
    sum += v;
    weighted += i * v;
    const d = v - prevFreq[i];
    if (d > 0) flux += d;
  }
  prevFreq.set(freq);

  const rawFlux = flux * fluxNorm;
  const s = state;
  s.bass = smooth(s.bass, bassSum * bassNorm, dtMs, TAU_BASS);
  s.mid = smooth(s.mid, midSum * midNorm, dtMs, TAU_MID);
  s.high = smooth(s.high, highSum * highNorm, dtMs, TAU_HIGH);
  s.flux = smooth(s.flux, rawFlux, dtMs, TAU_FLUX);
  s.centroid = smooth(s.centroid, sum ? (weighted * centroidNorm) / sum : 0, dtMs, TAU_CENTROID);
  s.energy = Math.min(1, (s.bass * 1.25 + s.mid + s.high * 0.85) / 3.1);
  s.level = sample.level;

  beatPulse = Math.max(0, beatPulse - dtMs * BEAT_DECAY);
  s.beat = beatPulse;
  s.pulse = Math.max(0, s.pulse - dtMs * PULSE_DECAY);

  // ---- beat / tempo / accents ---------------------------------------------
  if (detectOnset(rawFlux, ts)) {
    beatPulse = 1;
    s.beat = 1;
    if (onsetDt > 100 && onsetDt < 2000) pushInterval(onsetDt);
    updateTempo();
    beatCount++;
    if (s.bpm && s.bpmConf >= BPM_CONF && beatCount % 4 === 0) {
      emitEvent('bar', { bpm: s.bpm, beat: 4 });
    }
    emitEvent('beat', { bass: s.bass, energy: s.energy, flux: rawFlux, bpm: s.bpm, time: ts });
    const strength = rawFlux * (1 + 0.6 * s.bass);
    const isAccent = noteAccent(strength, ts);
    if (isAccent && s.pulseMode) firePulse(strength, ts);
  }

  // ---- loud / quiet + v1 flavour ------------------------------------------
  trackLoudness(dtMs, ts);

  spectrum = sample;
  hudAcc += dtMs;
  if (hudAcc >= HUD_MS) { hudAcc = 0; writeHud(); }
  writeCss();
}

/* ------------------------------------------------------------- keyboard --- */
function onKey(ev) {
  const tag = (ev.target && ev.target.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (ev.key === 'v' || ev.key === 'V') voidEngine.toggle();
}

function onChipClick() {
  voidEngine.toggle();
}

/* ------------------------------------------------------------------ api --- */
export const voidEngine = {
  version: VERSION,

  /**
   * wire into vr2's shared audio graph + shared loop. pass nothing and it uses
   * the real engine; opts = { hud: false, keys: false } to skip the chrome.
   */
  init(audioEngine = engine, opts = {}) {
    if (audioEngine && typeof audioEngine.levels !== 'function') {
      opts = audioEngine;
      audioEngine = engine;
    }
    if (inited) return voidEngine;
    inited = true;
    eng = audioEngine || engine;

    mediaQuery = matchMedia('(prefers-reduced-motion: reduce)');
    reduced = mediaQuery.matches;
    motionHandler = (ev) => {
      reduced = ev.matches;
      if (reduced) { state.pulse = 0; writeCss(); }
    };
    mediaQuery.addEventListener('change', motionHandler);

    hud = $('#chipVoid');
    if (hud) {
      hud.classList.toggle('isOn', enabled);
      if (opts.hud !== false) hud.addEventListener('click', onChipClick);
    }
    if (opts.keys !== false) document.addEventListener('keydown', onKey);

    unsub = loop.add((dt) => {
      // a throw in here takes the engine down loudly instead of killing the shared loop
      try { tick(dt); } catch (err) { engineFail(err); }
    });
    reset();
    writeHud();
    return voidEngine;
  },

  /** subscribe to beat / bpm / bar / loud / quiet / pulse / toggle. returns an unsubscriber. */
  on(ev, fn) {
    if (!handlers.has(ev)) handlers.set(ev, new Set());
    handlers.get(ev).add(fn);
    return () => handlers.get(ev)?.delete(fn);
  },

  off(ev, fn) {
    handlers.get(ev)?.delete(fn);
  },

  /** the whole engine on/off (v1's 'v' key). */
  toggle() {
    enabled = !enabled;
    if (!enabled) reset();
    if (hud) hud.classList.toggle('isOn', enabled);
    writeHud();
    emitEvent('toggle', { enabled, feature: 'engine' });
    return enabled;
  },

  /** the accent punch on/off — beats keep ticking either way. */
  togglePulse() {
    state.pulseMode = !state.pulseMode;
    if (!state.pulseMode) state.pulse = 0;
    writeCss();
    emitEvent('toggle', { enabled: state.pulseMode, feature: 'pulse' });
    return state.pulseMode;
  },

  destroy() {
    if (unsub) { unsub(); unsub = null; }
    document.removeEventListener('keydown', onKey);
    if (hud) hud.removeEventListener('click', onChipClick);
    if (mediaQuery && motionHandler) mediaQuery.removeEventListener('change', motionHandler);
    mediaQuery = null;
    motionHandler = null;
    reset();
    handlers.clear();
    hud = null;
    inited = false;
  },

  /** bring the engine back after a failure - the void view's rebuild button. */
  revive() {
    state.dead = false;
  },

  get enabled() { return enabled; },

  /** live analysis state — read-only please. */
  get state() { return state; },

  /** this frame's shared analyser pass ({ bass, mid, high, level, freq, time }). */
  get spectrum() { return spectrum; },
};

export default voidEngine;
