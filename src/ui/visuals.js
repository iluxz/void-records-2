// void records 2 :: one visual system, one loop, no per-frame gradients.
// the waves and bars read the void engine's live state (bass / energy / beat /
// pulse) so they breathe with the music instead of guessing from raw bins.
import { loop } from '../core/loop.js';
import { engine } from '../audio/engine.js';
import { voidEngine } from '../audio/void-engine.js';
import { $ } from '../core/util.js';

const BARS = 56;
const heights = new Float32Array(BARS);
const WAVE_POINTS = 120;
const idleLevels = { freq: new Uint8Array(256), time: new Uint8Array(512), bass: 0, mid: 0, high: 0, level: 0 };

let bars = null, bctx = null, grad = null;
let waves = null, wctx = null;
let lite = false;
let frame = 0;
let fpsTick = 0;
let idle = 0;
let bW = 0, bH = 0;

function sizeBars() {
  if (!bars) return;
  const dpr = Math.min(1.25, devicePixelRatio || 1);
  bW = Math.max(1, Math.floor(bars.clientWidth * dpr));
  bH = Math.max(1, Math.floor(bars.clientHeight * dpr));
  if (bars.width !== bW) bars.width = bW;
  if (bars.height !== bH) bars.height = bH;
  grad = bctx.createLinearGradient(0, bH, 0, 0);
  grad.addColorStop(0, '#6d4bd8');
  grad.addColorStop(0.55, '#a78bfa');
  grad.addColorStop(1, '#ff9ee0');
}

function sizeWaves() {
  if (!waves) return;
  const w = Math.floor(innerWidth * 0.75);
  const h = Math.floor(innerHeight * 0.75);
  waves.width = Math.max(1, w);
  waves.height = Math.max(1, h);
}

export function initVisuals() {
  bars = $('#bars');
  if (bars) bctx = bars.getContext('2d', { alpha: true });
  waves = $('#waves');
  if (waves) wctx = waves.getContext('2d', { alpha: true });
  sizeBars();
  sizeWaves();
  addEventListener('resize', () => { sizeBars(); sizeWaves(); }, { passive: true });
  loop.add(draw);
}

export function setVisualsLite(on) {
  lite = !!on;
  if (lite) { heights.fill(0); }
}

const fpsText = () => {
  const node = $('#fpsRead');
  if (!node) return;
  const f = loop.fps();
  const playing = engine.analyser && !playerPaused();
  node.textContent = `${lite ? 'lite' : 'full'} · ${f || 60} fps` + (playing ? '' : ' · idle');
};

let pausedProbe = () => false;
export function bindPausedProbe(fn) { pausedProbe = fn; }
const playerPaused = () => pausedProbe();

function drawBars(levels, playing, ve) {
  if (!bctx) return;
  bctx.clearRect(0, 0, bW, bH);
  const gap = Math.max(2, Math.floor(bW / BARS * 0.32));
  const w = Math.max(1, bW / BARS - gap);
  const base = bH - 1;
  // an accent punch lifts the whole rack for its ~200ms
  const punch = 1 + ve.pulse * 0.12;

  bctx.fillStyle = grad || '#a78bfa';
  for (let i = 0; i < BARS; i++) {
    // log-ish bin mapping so the low end is not a wall of identical bars
    const t = i / (BARS - 1);
    const bin = Math.floor(Math.pow(t, 1.65) * (levels.freq.length - 1) * 0.92);
    const raw = playing ? (levels.freq[bin] || 0) / 255 : 0;
    const shaped = Math.pow(raw, 1.25);
    const target = shaped * bH * 0.94 * punch;
    heights[i] += (target - heights[i]) * (target > heights[i] ? 0.55 : 0.18);
    const h = Math.max(1.5, heights[i]);
    const x = i * (w + gap);
    bctx.fillRect(x, base - h, w, h);
    if (h > 4) {
      bctx.fillStyle = '#ffffff';
      bctx.globalAlpha = 0.35 + ve.beat * 0.3 + ve.pulse * 0.45;
      bctx.fillRect(x, base - h, w, Math.min(2, h * 0.08));
      bctx.globalAlpha = 1;
      bctx.fillStyle = grad;
    }
  }
}

function drawWaves(levels, playing, ts, ve) {
  if (!wctx || lite) return;
  const w = waves.width, h = waves.height;
  wctx.clearRect(0, 0, w, h);
  const cy = h / 2;
  // bass swells the field, beats nudge it, an accent punch shoves it
  const amp = Math.min(h * 0.24, 120) * (1 + ve.bass * 0.7 + ve.beat * 0.4 + ve.pulse * 0.55);
  const wobble = 6 * (1 + ve.energy * 0.9 + ve.pulse * 1.2);

  for (let line = 0; line < 3; line++) {
    wctx.beginPath();
    for (let i = 0; i <= WAVE_POINTS; i++) {
      const p = i / WAVE_POINTS;
      let v;
      if (playing && levels.time) {
        const idx = Math.floor(p * (levels.time.length - 1));
        v = (levels.time[idx] - 128) / 128;
      } else {
        v = Math.sin(p * Math.PI * 2 + ts * 0.0004 + line) * 0.35;
      }
      const x = p * w;
      const y = cy + v * amp * (0.45 + line * 0.22) + Math.sin(p * 6 + ts * 0.0002 + line) * wobble;
      if (i === 0) wctx.moveTo(x, y);
      else wctx.lineTo(x, y);
    }
    wctx.strokeStyle = [
      'rgba(167,139,250,.30)',
      'rgba(79,227,193,.20)',
      'rgba(255,110,199,.16)',
    ][line];
    wctx.lineWidth = (line === 0 ? 1.4 : 1) + ve.beat * 0.8 + ve.pulse * 1.6;
    wctx.stroke();
  }

  // one quick wash of light across the wave field on a dramatic drum hit
  if (ve.pulse > 0.02) {
    wctx.globalAlpha = ve.pulse * 0.15;
    wctx.fillStyle = '#ffffff';
    wctx.fillRect(0, 0, w, h);
    wctx.globalAlpha = 1;
  }
}

function draw(dt, ts) {
  frame++;
  const playing = !playerPaused();
  const heavy = !lite;
  const ve = voidEngine.state;
  let levels = null;

  if (playing && (heavy || frame % 2 === 0)) {
    // the void engine already sampled the analyser this frame — reuse its pass
    levels = voidEngine.spectrum || engine.levels();
    idle = 0;
  } else {
    idle = Math.min(1, idle + dt / 1000);
    levels = idleLevels;
    if (idle < 1) {
      // fade the bars down instead of snapping
      for (let i = 0; i < BARS; i++) heights[i] *= 0.94;
    }
  }

  if (heavy || frame % 2 === 0) drawBars(levels, playing, ve);
  if (heavy) drawWaves(levels, playing, ts, ve);

  fpsTick += dt;
  if (fpsTick > 600) { fpsTick = 0; fpsText(); }
}
