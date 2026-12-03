// void records 2 :: song world — a 2d platformer generated from the song itself.
//
// not a rhythm game. there are no notes to hit on the beat. instead we read the
// whole track once (fetch + decodeAudioData), run an fft over the timeline and
// turn the spectrogram into a landscape you run through: low band + energy make
// the hills, the mid band floats platforms, transient/flux spikes become pillars
// to jump, and the high band paints the parallax sky + drifting motes. every
// song gets its own world. a chill track is rolling valleys, a heavy one is
// jagged mountains. the map runs left to right along the song's length, so the
// playhead sweeps across it as the record spins and you can run ahead or behind.
//
// it all ticks on the one shared loop (core/loop.js) and reads the live void
// engine for a little beat reactivity. no second audio element, no second
// context for playback — the decode happens offline and is thrown away.
//
// api: songWorld.init() · open(track) · close() · isOpen()

import { loop } from '../core/loop.js';
import { voidEngine } from '../audio/void-engine.js';
import { player, playNow } from '../audio/player.js';
import { mediaUrl } from '../core/config.js';
import { clamp, $, fmtTime } from '../core/util.js';

/* ------------------------------------------------------------------ tuning */
// the map's x axis is the song timeline: PPS world pixels per second of audio.
const PPS = 130;
const COL_W = 14;            // world pixels per terrain column
const FFT_N = 2048;          // analysis window (full)
const FFT_LITE = 1024;       // analysis window (lite)
const GROUND_BASE = 470;     // world y of the valley floor (y grows downward)
const H_RANGE = 240;         // hard cap on how tall the hills get
const H_BASE = 155;          // rolling height scale from the smoothed envelope
const ROUGH_K = 155;         // jaggedness scale from local energy deviation
const DETAIL = 26;           // high-band bumpiness injected into the ground
const ZOOM = 1.25;           // world -> css scale

// player physics
const GRAV = 2200;
const RUN_ACCEL = 2600;
const RUN_MAX = 172;
const FRICTION = 2100;
const JUMP_V = 770;
const DASH_V = 540;
const DASH_TIME = 0.16;
const MAX_FALL = 1500;

/* ------------------------------------------------------------------ state */
let active = false;
let inited = false;
let lite = false;
let ctx = null;
let cssW = 0, cssH = 0, dprUsed = 1;
let camX = 0, camY = 0;
let world = null;
let hudAcc = 0;

const keys = new Set();
const cache = new Map();
const playerState = {
  px: 40, py: 200, vx: 0, vy: 0,
  hw: 12, hh: 16,
  facing: 1, grounded: false, jumps: 0,
  dashT: 0, dashDir: 1,
};

/* ------------------------------------------------------------- math bits */
function approach(v, target, amt) {
  if (v < target) return Math.min(v + amt, target);
  return Math.max(v - amt, target);
}

function lerp(a, b, t) { return a + (b - a) * t; }

function hann(n) {
  const w = new Float32Array(n);
  for (let k = 0; k < n; k++) w[k] = 0.5 - 0.5 * Math.cos((2 * Math.PI * k) / (n - 1));
  return w;
}

// in-place iterative radix-2 fft. re/im length must be a power of two.
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wRe = Math.cos(ang), wIm = Math.sin(ang);
    const halfLen = len >> 1;
    for (let i = 0; i < n; i += len) {
      let curRe = 1, curIm = 0;
      for (let k = 0; k < halfLen; k++) {
        const uRe = re[i + k], uIm = im[i + k];
        const xRe = re[i + k + halfLen], xIm = im[i + k + halfLen];
        const vRe = xRe * curRe - xIm * curIm;
        const vIm = xRe * curIm + xIm * curRe;
        re[i + k] = uRe + vRe; im[i + k] = uIm + vIm;
        re[i + k + halfLen] = uRe - vRe; im[i + k + halfLen] = uIm - vIm;
        const nRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe; curRe = nRe;
      }
    }
  }
}

function boxSmooth(arr, radius) {
  const n = arr.length;
  const out = new Float32Array(n);
  let sum = 0, count = 0;
  for (let i = 0; i < n; i++) {
    sum += arr[i]; count++;
    const drop = i - radius * 2 - 1;
    if (drop >= 0) { sum -= arr[drop]; count--; }
    out[i] = sum / Math.max(1, count);
  }
  // second pass centered so slopes stay symmetric
  const out2 = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - radius), hi = Math.min(n - 1, i + radius);
    let s = 0;
    for (let k = lo; k <= hi; k++) s += out[k];
    out2[i] = s / (hi - lo + 1);
  }
  return out2;
}

function yieldToUi() { return new Promise((res) => setTimeout(res, 0)); }

/* --------------------------------------------------------------- analysis */
function colCount(duration) {
  const target = Math.round((duration * PPS) / COL_W);
  return clamp(target, 120, lite ? 1400 : 3200);
}

function mixToMono(buffer) {
  const n = buffer.length;
  const out = new Float32Array(n);
  const ch = buffer.numberOfChannels;
  for (let c = 0; c < ch; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < n; i++) out[i] += d[i];
  }
  if (ch > 1) for (let i = 0; i < n; i++) out[i] /= ch;
  return out;
}

function normalizeFeats(feats, cols) {
  const keysArr = ['lo', 'mi', 'hi', 'en', 'fl'];
  for (const key of keysArr) {
    const arr = feats[key];
    let max = 1e-6;
    for (let i = 0; i < cols; i++) if (arr[i] > max) max = arr[i];
    const inv = 1 / max;
    for (let i = 0; i < cols; i++) arr[i] = clamp(arr[i] * inv, 0, 1);
  }
}

async function analyzeBuffer(buffer, onProg) {
  const sr = buffer.sampleRate;
  const mono = mixToMono(buffer);
  const n = mono.length;
  const cols = colCount(buffer.duration);
  const N = lite ? FFT_LITE : FFT_N;
  const re = new Float32Array(N);
  const im = new Float32Array(N);
  const win = hann(N);
  const half = N >> 1;
  const binHz = sr / N;

  const lo0 = Math.max(1, Math.round(20 / binHz));
  const lo1 = Math.max(lo0 + 1, Math.round(250 / binHz));
  const mi1 = Math.max(lo1 + 1, Math.round(2000 / binHz));
  const hi1 = Math.min(half, Math.max(mi1 + 1, Math.round(16000 / binHz)));

  const feats = {
    lo: new Float32Array(cols), mi: new Float32Array(cols),
    hi: new Float32Array(cols), en: new Float32Array(cols),
    fl: new Float32Array(cols),
  };
  const mag = new Float32Array(half);
  const prev = new Float32Array(half);

  for (let c = 0; c < cols; c++) {
    const center = ((c + 0.5) / cols) * n;
    const start = Math.floor(center - N / 2);
    for (let k = 0; k < N; k++) {
      const idx = start + k;
      re[k] = idx >= 0 && idx < n ? mono[idx] * win[k] : 0;
      im[k] = 0;
    }
    fft(re, im);

    let lo = 0, mi = 0, hi = 0, en = 0, fl = 0;
    for (let i = 1; i < half; i++) {
      const m = Math.sqrt(re[i] * re[i] + im[i] * im[i]);
      mag[i] = m;
      en += m;
      if (i >= lo0 && i < lo1) lo += m;
      else if (i >= lo1 && i < mi1) mi += m;
      else if (i >= mi1 && i < hi1) hi += m;
      const d = m - prev[i];
      if (d > 0) fl += d;
    }
    prev.set(mag);

    feats.lo[c] = lo / (lo1 - lo0);
    feats.mi[c] = mi / (mi1 - lo1);
    feats.hi[c] = hi / (hi1 - mi1);
    feats.en[c] = en / half;
    feats.fl[c] = fl / half;

    if (c % 160 === 159) {
      onProg(0.25 + 0.7 * (c / cols));
      await yieldToUi();
    }
  }
  // cross-song character, from scale-invariant measures computed BEFORE the
  // per-song normalise below (so they do not depend on how loud the file was
  // mastered). brightness = high band share of energy. transientRate counts only
  // flux spikes that clear the track's own mean + a chunk of its spread, so a
  // slow swell is not mistaken for a drum hit. a calm ambient track scores low,
  // a busy rock track high.
  let sumEn = 0, sumHi = 0, sumFl = 0;
  for (let i = 0; i < cols; i++) { sumEn += feats.en[i]; sumHi += feats.hi[i]; sumFl += feats.fl[i]; }
  const meanEn = sumEn / cols;
  const meanHi = sumHi / cols;
  const meanFl = sumFl / cols;
  const brightness = meanEn > 1e-9 ? clamp(meanHi / meanEn, 0, 1) : 0.3;
  let flVar = 0;
  for (let i = 0; i < cols; i++) { const d = feats.fl[i] - meanFl; flVar += d * d; }
  const flSd = Math.sqrt(flVar / cols);
  const flThresh = meanFl + 0.6 * flSd;
  let peaks = 0;
  for (let i = 2; i < cols - 2; i++) {
    const f = feats.fl[i];
    if (f > flThresh && f > feats.fl[i - 1] && f > feats.fl[i + 1] && f > feats.fl[i - 2] && f > feats.fl[i + 2]) peaks++;
  }
  const transientRate = clamp((peaks / Math.max(1, cols)) * 4, 0, 1);

  normalizeFeats(feats, cols);

  return {
    feats, cols, duration: buffer.duration,
    metrics: { brightness, transientRate },
  };
}

/* ------------------------------------------------------------- generation */
function generate(res) {
  const feats = res.feats;
  const cols = res.cols;
  const width = res.duration * PPS;
  // world pixels per terrain column. for short tracks this is ~COL_W; for very
  // long ones the column count is capped for speed so the step just gets wider
  // and the map still spans the whole song.
  const step = width / cols;

  // ground height from low band + energy. the smoothed envelope makes rolling
  // hills; the local deviation (raw - smooth) adds jaggedness where the track
  // is punchy. a steady chill track stays smooth, a percussive one gets teeth.
  // the envelope is divided by its own mean so a spiky track is not smoothed
  // into a lower average than a smooth one — cross-song height then comes from
  // the busyness below, not from crest factor.
  const raw = new Float32Array(cols);
  for (let i = 0; i < cols; i++) raw[i] = 0.62 * feats.lo[i] + 0.38 * feats.en[i];
  const soft = boxSmooth(raw, 4);
  let rawMean = 0;
  for (let i = 0; i < cols; i++) rawMean += raw[i];
  rawMean = rawMean / cols;
  const inv = 1 / (rawMean + 1e-6);
  const rough = new Float32Array(cols);
  for (let i = 0; i < cols; i++) rough[i] = (raw[i] - soft[i]) * inv;

  // cross-song character: busy tracks rise and get jagged, calm ones stay low
  // and smooth. res.metrics are scale-invariant so this is not about loudness.
  const m = res.metrics || { brightness: 0.4, transientRate: 0.3 };
  const busy = clamp(0.5 * m.brightness + 0.5 * m.transientRate, 0, 1);
  const heightMul = 0.45 + 1.2 * busy;
  const roughMul = 0.4 + 1.7 * busy;

  const hh = new Float32Array(cols);
  for (let i = 0; i < cols; i++) {
    const base = soft[i] * inv * H_BASE;
    const jag = clamp(rough[i] * ROUGH_K * roughMul, -60, 90);
    const bump = (feats.hi[i] - 0.5) * feats.en[i] * DETAIL * roughMul;
    hh[i] = clamp((base + jag + bump) * heightMul, 8, H_RANGE);
  }
  const h = boxSmooth(hh, 1);

  // floating platforms from strict local peaks of the mid band
  const platforms = [];
  let lastPlat = -99;
  for (let i = 2; i < cols - 2; i++) {
    const mv = feats.mi[i];
    if (mv > 0.35 && mv > feats.mi[i - 1] && mv > feats.mi[i + 1] && i - lastPlat > 7) {
      const lift = 70 + mv * 120;
      const w = step * (2 + Math.floor(mv * 3));
      const top = (GROUND_BASE - h[i]) - lift;
      platforms.push({ x: i * step - w / 2, y: top, w, h: 12 });
      lastPlat = i;
    }
  }

  // pillars / walls from strict transient spikes (the beat drops)
  const pillars = [];
  let lastPil = -99;
  for (let i = 2; i < cols - 2; i++) {
    const f = feats.fl[i];
    if (f > 0.32 && f > feats.fl[i - 1] && f > feats.fl[i + 1] && i - lastPil > 6) {
      const ph = 46 + f * 170;
      const w = step * 1.3;
      pillars.push({ x: i * step - w / 2, y: (GROUND_BASE - h[i]) - ph, w, h: ph });
      lastPil = i;
    }
  }

  // parallax background silhouettes from high band + energy
  const bgFar = boxSmooth(feats.en, 9);
  const bgNear = boxSmooth(feats.hi, 7);

  // drifting motes for the high band
  const particles = [];
  const count = lite ? 60 : 170;
  for (let k = 0; k < count; k++) {
    particles.push({
      x: Math.random() * width,
      y: Math.random() * GROUND_BASE,
      s: 1 + Math.random() * 2.2,
      ph: Math.random() * Math.PI * 2,
      col: Math.floor(Math.random() * cols),
    });
  }

  return { cols, step, width, duration: res.duration, h, hi: feats.hi, platforms, pillars, bgFar, bgNear, particles };
}

function groundYAt(x) {
  const t = x / world.step;
  let i = Math.floor(t);
  if (i < 0) i = 0;
  if (i > world.cols - 1) i = world.cols - 1;
  const j = Math.min(i + 1, world.cols - 1);
  const frac = clamp(t - i, 0, 1);
  const a = GROUND_BASE - world.h[i];
  const b = GROUND_BASE - world.h[j];
  return lerp(a, b, frac);
}

/* ---------------------------------------------------------------- physics */
function overlap(pl, r) {
  return pl.px - pl.hw < r.x + r.w && pl.px + pl.hw > r.x
    && pl.py - pl.hh < r.y + r.h && pl.py + pl.hh > r.y;
}

function resolveSolidX() {
  const pl = playerState;
  for (const p of world.pillars) {
    if (!overlap(pl, p)) continue;
    if (pl.vx > 0) pl.px = p.x - pl.hw;
    else if (pl.vx < 0) pl.px = p.x + p.w + pl.hw;
    pl.vx = 0;
  }
}

function resolveSolidY() {
  const pl = playerState;
  for (const p of world.pillars) {
    if (!overlap(pl, p)) continue;
    if (pl.vy > 0) { pl.py = p.y - pl.hh; pl.vy = 0; pl.grounded = true; }
    else if (pl.vy < 0) { pl.py = p.y + p.h + pl.hh; pl.vy = 0; }
  }
}

function resolvePlatforms(prevFeet) {
  const pl = playerState;
  if (pl.vy < 0) return;
  for (const p of world.platforms) {
    if (pl.px + pl.hw < p.x || pl.px - pl.hw > p.x + p.w) continue;
    const feet = pl.py + pl.hh;
    if (prevFeet <= p.y + 1 && feet >= p.y) {
      pl.py = p.y - pl.hh;
      pl.vy = 0;
      pl.grounded = true;
    }
  }
}

function resolveGround() {
  const pl = playerState;
  const gy = groundYAt(pl.px);
  const feet = pl.py + pl.hh;
  if (feet > gy) {
    pl.py = gy - pl.hh;
    if (pl.vy > 0) pl.vy = 0;
    pl.grounded = true;
  }
}

function doJump() {
  const pl = playerState;
  if (pl.grounded) { pl.vy = -JUMP_V; pl.jumps = 1; pl.grounded = false; }
  else if (pl.jumps < 2) { pl.vy = -JUMP_V * 0.92; pl.jumps++; }
}

function doDash() {
  const pl = playerState;
  if (pl.dashT > 0) return;
  pl.dashT = DASH_TIME;
  pl.dashDir = pl.facing || 1;
  pl.vx = pl.dashDir * DASH_V;
}

function stepPlayer(dt) {
  const pl = playerState;
  let ax = 0;
  if (keys.has('left')) ax -= 1;
  if (keys.has('right')) ax += 1;
  if (ax !== 0) pl.facing = ax;

  if (pl.dashT > 0) {
    pl.vx = pl.dashDir * DASH_V;
    pl.dashT -= dt;
  } else {
    pl.vx += ax * RUN_ACCEL * dt;
    if (ax === 0) pl.vx = approach(pl.vx, 0, FRICTION * dt);
    pl.vx = clamp(pl.vx, -RUN_MAX, RUN_MAX);
  }

  pl.vy += GRAV * dt;
  if (pl.vy > MAX_FALL) pl.vy = MAX_FALL;

  pl.px += pl.vx * dt;
  resolveSolidX();

  const prevFeet = pl.py + pl.hh;
  pl.py += pl.vy * dt;
  pl.grounded = false;
  resolvePlatforms(prevFeet);
  resolveGround();
  resolveSolidY();

  pl.px = clamp(pl.px, pl.hw, world.width - pl.hw);
  if (pl.grounded) pl.jumps = 0;
}

function stepCamera(dt) {
  const visW = cssW / ZOOM;
  const look = clamp(playerState.vx, -280, 280) * 0.16;
  const tx = playerState.px + look;
  camX += (tx - camX) * (1 - Math.exp(-dt * 5.5));
  const half = visW / 2;
  if (world.width > visW) camX = clamp(camX, half, world.width - half);
  else camX = world.width / 2;
  const ty = playerState.py - 30;
  camY += (ty - camY) * (1 - Math.exp(-dt * 4));
  camY = clamp(camY, 40, GROUND_BASE - 40);
}

function resetPlayer() {
  const pl = playerState;
  pl.px = 40;
  pl.vx = 0;
  pl.vy = 0;
  pl.facing = 1;
  pl.grounded = true;
  pl.jumps = 0;
  pl.dashT = 0;
  pl.dashDir = 1;
  pl.py = groundYAt(40) - pl.hh;
  camX = pl.px;
  camY = pl.py - 30;
}

/* ------------------------------------------------------------------ paint */
function setWorldTransform(p) {
  const s = ZOOM * dprUsed;
  ctx.setTransform(s, 0, 0, s, dprUsed * (cssW / 2 - camX * ZOOM * p), dprUsed * (cssH / 2 - camY * ZOOM * p));
}

function screenReset() { ctx.setTransform(dprUsed, 0, 0, dprUsed, 0, 0); }

function roundRect(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

function drawSky(s) {
  screenReset();
  const e = s ? s.energy : 0.25;
  const g = ctx.createLinearGradient(0, 0, 0, cssH);
  g.addColorStop(0, 'rgb(' + ((18 + e * 42) | 0) + ',' + ((10 + e * 18) | 0) + ',' + ((46 + e * 62) | 0) + ')');
  g.addColorStop(0.55, 'rgb(' + ((42 + e * 62) | 0) + ',' + ((24 + e * 30) | 0) + ',' + ((88 + e * 60) | 0) + ')');
  g.addColorStop(1, 'rgb(' + ((72 + e * 72) | 0) + ',' + ((30 + e * 30) | 0) + ',' + ((112 + e * 50) | 0) + ')');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, cssW, cssH);

  const glow = s ? s.beat * 0.1 + s.pulse * 0.2 : 0;
  if (glow > 0.01) {
    ctx.globalAlpha = glow;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cssW, cssH);
    ctx.globalAlpha = 1;
  }
}

function drawHills(layer, amp, color, alpha) {
  const visW = cssW / ZOOM;
  const step = world.step;
  const i0 = Math.max(0, Math.floor((camX - visW) / step) - 2);
  const i1 = Math.min(world.cols - 1, Math.ceil((camX + visW) / step) + 2);
  const baseY = GROUND_BASE + 10;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(i0 * step, baseY + 500);
  for (let i = i0; i <= i1; i++) {
    ctx.lineTo(i * step, baseY - layer[i] * H_RANGE * amp);
  }
  ctx.lineTo(i1 * step, baseY + 500);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;
}

function drawTerrain() {
  const visW = cssW / ZOOM;
  const step = world.step;
  const i0 = Math.max(0, Math.floor((camX - visW) / step) - 1);
  const i1 = Math.min(world.cols - 1, Math.ceil((camX + visW) / step) + 1);
  const bottom = GROUND_BASE + 600;

  const g = ctx.createLinearGradient(0, GROUND_BASE - H_RANGE, 0, GROUND_BASE + 120);
  g.addColorStop(0, '#3a2b7a');
  g.addColorStop(1, '#160e30');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(i0 * step, bottom);
  for (let i = i0; i <= i1; i++) ctx.lineTo(i * step, GROUND_BASE - world.h[i]);
  ctx.lineTo(i1 * step, bottom);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  for (let i = i0; i <= i1; i++) {
    const x = i * step, y = GROUND_BASE - world.h[i];
    if (i === i0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = 'rgba(167,139,250,0.55)';
  ctx.lineWidth = 3;
  ctx.stroke();
}

function drawPlatforms() {
  ctx.fillStyle = 'rgba(110,220,225,0.82)';
  for (const p of world.platforms) {
    if (p.x + p.w < camX - cssW / ZOOM || p.x > camX + cssW / ZOOM) continue;
    roundRect(ctx, p.x, p.y, p.w, p.h, 5);
    ctx.fill();
  }
}

function drawPillars() {
  for (const p of world.pillars) {
    if (p.x + p.w < camX - cssW / ZOOM || p.x > camX + cssW / ZOOM) continue;
    const g = ctx.createLinearGradient(0, p.y, 0, p.y + p.h);
    g.addColorStop(0, '#ff6ec7');
    g.addColorStop(1, '#7c2b6b');
    ctx.fillStyle = g;
    roundRect(ctx, p.x, p.y, p.w, p.h, 4);
    ctx.fill();
  }
}

function drawParticles(ts) {
  const s = voidEngine.state;
  const energy = s ? s.energy : 0.3;
  ctx.fillStyle = '#9be7ff';
  for (const p of world.particles) {
    if (p.x < camX - cssW / ZOOM || p.x > camX + cssW / ZOOM) continue;
    const y = p.y + Math.sin(ts * 0.0007 + p.ph) * 12;
    const col = p.col < world.cols ? p.col : world.cols - 1;
    ctx.globalAlpha = clamp(0.08 + world.hi[col] * 0.55 + energy * 0.15, 0, 0.85);
    ctx.fillRect(p.x, y, p.s, p.s);
  }
  ctx.globalAlpha = 1;
}

function drawPlayhead() {
  const a = player.audio;
  if (!a || !world.duration) return;
  const top = camY - cssH / ZOOM;
  const tall = (cssH / ZOOM) * 2;
  const x = clamp(a.currentTime / world.duration, 0, 1) * world.width;
  ctx.fillStyle = 'rgba(255,110,199,0.5)';
  ctx.fillRect(x - 1, top, 2, tall);
  ctx.fillStyle = '#ff6ec7';
  ctx.beginPath();
  ctx.arc(x, top + 34, 5, 0, Math.PI * 2);
  ctx.fill();
}

function drawPlayer(ts) {
  const pl = playerState;
  const s = voidEngine.state;
  const beat = s ? s.beat : 0;
  ctx.save();
  ctx.translate(pl.px, pl.py);
  const w = pl.hw * 2, h = pl.hh * 2;

  if (pl.dashT > 0) {
    ctx.globalAlpha = 0.4;
    ctx.fillStyle = '#7ce7ff';
    for (let k = 1; k <= 3; k++) ctx.fillRect(-pl.dashDir * k * 14 - pl.hw, -pl.hh, w, h);
    ctx.globalAlpha = 1;
  }

  const g = ctx.createLinearGradient(0, -pl.hh, 0, pl.hh);
  g.addColorStop(0, '#c4b5fd');
  g.addColorStop(1, '#7c3aed');
  ctx.fillStyle = g;
  roundRect(ctx, -pl.hw, -pl.hh, w, h, 6);
  ctx.fill();

  const ex = pl.facing >= 0 ? 2 : -2;
  ctx.fillStyle = '#0b0620';
  ctx.fillRect(-pl.hw + 6 + ex, -6, 4, 7);
  ctx.fillRect(pl.hw - 10 + ex, -6, 4, 7);

  if (beat > 0.02) {
    ctx.globalAlpha = beat * 0.85;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    roundRect(ctx, -pl.hw - 1, -pl.hh - 1, w + 2, h + 2, 7);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

function drawHudBar() {
  screenReset();
  const bh = 6;
  const a = player.audio;
  const prog = a && world.duration ? clamp(a.currentTime / world.duration, 0, 1) : 0;
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.fillRect(0, cssH - bh, cssW, bh);
  ctx.fillStyle = '#a78bfa';
  ctx.fillRect(0, cssH - bh, cssW * prog, bh);
}

function drawWorld(ts) {
  if (!ctx || !world) return;
  const s = voidEngine.state;
  drawSky(s);
  setWorldTransform(0.32); drawHills(world.bgFar, 0.85, '#241a4a', 0.55);
  setWorldTransform(0.55); drawHills(world.bgNear, 0.5, '#2e2160', 0.7);
  setWorldTransform(1);
  drawTerrain();
  drawPlatforms();
  drawPillars();
  drawParticles(ts);
  drawPlayhead();
  drawPlayer(ts);
  drawHudBar();
}

/* -------------------------------------------------------------------- hud */
function setProgress(frac) {
  const fill = $('#worldLoadFill');
  if (fill && Number.isFinite(frac)) fill.style.width = Math.round(clamp(frac, 0, 1) * 100) + '%';
}

function setText(text) {
  const label = $('#worldLoadText');
  if (label && text) label.textContent = text;
}

function showLoad(on, text) {
  const l = $('#worldLoad');
  if (l) l.hidden = !on;
  if (text) setText(text);
}

function updateHud(dtMs) {
  hudAcc += dtMs;
  if (hudAcc < 250) return;
  hudAcc = 0;
  const node = $('#worldTime');
  if (!node || !world) return;
  const a = player.audio;
  const cur = a ? a.currentTime : 0;
  node.textContent = fmtTime(cur) + ' / ' + fmtTime(world.duration);
}

/* ------------------------------------------------------------------ input */
function onKeyDown(ev) {
  if (!active) return;
  const tag = (ev.target && ev.target.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  const k = ev.key;
  if (k === 'Escape') { closeWorld(); return; }
  if (k === 'a' || k === 'A' || k === 'ArrowLeft') { keys.add('left'); ev.preventDefault(); return; }
  if (k === 'd' || k === 'D' || k === 'ArrowRight') { keys.add('right'); ev.preventDefault(); return; }
  if (k === ' ' || k === 'w' || k === 'W' || k === 'ArrowUp') {
    ev.preventDefault();
    if (!ev.repeat) doJump();
    return;
  }
  if (k === 'Shift') { if (!ev.repeat) doDash(); return; }
}

function onKeyUp(ev) {
  const k = ev.key;
  if (k === 'a' || k === 'A' || k === 'ArrowLeft') keys.delete('left');
  if (k === 'd' || k === 'D' || k === 'ArrowRight') keys.delete('right');
}

/* ------------------------------------------------------------------ sizing */
function resize() {
  const cv = $('#worldCanvas');
  if (!cv) return;
  const dpr = Math.min(lite ? 1 : 1.75, devicePixelRatio || 1);
  const w = cv.clientWidth || innerWidth;
  const h = cv.clientHeight || innerHeight;
  cv.width = Math.max(1, Math.floor(w * dpr));
  cv.height = Math.max(1, Math.floor(h * dpr));
  cssW = w; cssH = h; dprUsed = dpr;
  ctx = cv.getContext('2d');
}

/* -------------------------------------------------------------------- tick */
function tick(dtMs, ts) {
  if (!active || !world) return;
  const dt = Math.min(0.05, dtMs / 1000);
  stepPlayer(dt);
  stepCamera(dt);
  drawWorld(ts);
  updateHud(dtMs);
}

/* ------------------------------------------------------------------- open */
async function decodeUrl(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('http ' + res.status);
  const bytes = await res.arrayBuffer();
  const octx = new OfflineAudioContext(1, 1, 44100);
  return await octx.decodeAudioData(bytes);
}

async function openWorld(track) {
  if (!track) { showLoad(true, 'nothing on the deck'); return; }
  lite = document.body.classList.contains('lite');
  const overlay = $('#viewWorld');
  if (overlay) overlay.hidden = false;
  const tnode = $('#worldTrack');
  if (tnode) tnode.textContent = track.n;
  showLoad(true, 'reading the song…');
  setProgress(0.05);
  resize();

  try {
    let built = cache.get(track.id);
    if (!built) {
      const url = track.url || mediaUrl(player.config, track);
      const buf = await decodeUrl(url);
      setProgress(0.22);
      setText('shaping the terrain…');
      const res = await analyzeBuffer(buf, (f) => setProgress(f));
      built = generate(res);
      cache.set(track.id, built);
    }
    world = built;
    resetPlayer();
    resize();
    active = true;
    showLoad(false);
    if (player.audio && player.audio.paused && player.audio.src) playNow();
  } catch (err) {
    console.warn('[songworld]', err);
    showLoad(true, 'could not read this one — ' + (err && err.message ? err.message : 'decode failed'));
  }
}

function closeWorld() {
  active = false;
  const overlay = $('#viewWorld');
  if (overlay) overlay.hidden = true;
  keys.clear();
}

function initWorld() {
  if (inited) return;
  inited = true;
  const back = $('#btnWorldBack');
  if (back) back.addEventListener('click', closeWorld);
  addEventListener('resize', resize, { passive: true });
  addEventListener('keydown', onKeyDown);
  addEventListener('keyup', onKeyUp);
  loop.add(tick);
  resize();
}

/* -------------------------------------------------------------------- api */
export const songWorld = {
  init: initWorld,
  open: openWorld,
  close: closeWorld,
  isOpen: () => active,
};

export default songWorld;
