// void records 2 :: the tour
import { $, clamp } from '../core/util.js';
import { DB, save } from '../core/state.js';
import { unlock } from '../core/achievements.js';
import { toast } from './fx.js';

const STEPS = [
  {
    sel: '#viewDeck .plinth',
    kicker: '01 / deck',
    text: 'this is the deck. drop a record on it and the platter spins. the tonearm only lowers while something is playing, because that is how record players work and i will not be taking questions.',
  },
  {
    sel: '.transport',
    kicker: 'transport',
    text: 'play, previous, next. shuffle and loop sit next to them. the star keeps a record on your shelf forever. spacebar toggles playback, arrows skip, and "/" jumps to search.',
  },
  {
    sel: '.knobs',
    kicker: 'the knobs',
    text: 'bass, treble, tone, reverb, fry, pitch. fry is the distortion - it makes the record sound like it was recorded inside a microwave. the video toggle stays off unless you ask for it, because video decode is what turned v1 into a slideshow.',
  },
  {
    sel: '#bars',
    kicker: 'one loop',
    text: 'the bars and the background waves come from one shared analyser and one animation loop. if your machine is weak, lite mode caps it at 30 and drops the waves entirely. it should not stutter even on a school laptop.',
  },
  {
    sel: '.navItem[data-view="shelf"]',
    kicker: '02 / shelf',
    text: '503 records, all of them pageable and searchable. filter by starred or unplayed, sort by spins or recency, or just scroll until you find something you forgot about.',
    before: () => document.querySelector('.navItem[data-view="shelf"]')?.click(),
  },
  {
    sel: '#btnCursed',
    kicker: 'and this',
    text: 'cursed mode. it is exactly what it sounds like. lux called it "obviously the best part of the whole site" and i am not going to argue with that.',
    before: () => document.querySelector('.navItem[data-view="deck"]')?.click(),
  },
];

let idx = 0;
let active = false;
let onDone = () => {};

export function initTour({ done } = {}) {
  onDone = done || (() => {});
  $('#tourNext')?.addEventListener('click', next);
  $('#tourSkip')?.addEventListener('click', () => finish(true));
  $('#btnTour')?.addEventListener('click', () => start(true));
  addEventListener('resize', () => { if (active) place(); }, { passive: true });
}

export function start(force = false) {
  if (active) return;
  if (!force && DB.tourDone) return;
  active = true;
  idx = 0;
  $('#tour').hidden = false;
  show();
}

function show() {
  const step = STEPS[idx];
  step.before?.();
  const spot = $('#tourSpot');
  const card = $('#tourCard');
  const text = $('#tourText');
  const kicker = $('#tourKicker');
  const count = $('#tourCount');
  if (text) text.textContent = step.text;
  if (kicker) kicker.textContent = step.kicker;
  if (count) count.textContent = `${idx + 1} / ${STEPS.length}`;
  const target = document.querySelector(step.sel);
  if (!target) { place(null, card, spot); return; }
  place(target, card, spot);
  // wait a frame for the view switch + layout
  requestAnimationFrame(() => { if (active) place(document.querySelector(step.sel), card, spot); });
}

function place(target, card, spot) {
  card = card || $('#tourCard');
  spot = spot || $('#tourSpot');
  if (!card || !spot) return;
  const vw = innerWidth;
  const vh = innerHeight;
  const pad = 8;

  if (!target || !target.getBoundingClientRect().width) {
    spot.style.opacity = '0';
    card.style.left = `${Math.max(12, (vw - 340) / 2)}px`;
    card.style.top = `${Math.max(12, (vh - 180) / 2)}px`;
    return;
  }
  spot.style.opacity = '1';
  const r = target.getBoundingClientRect();
  spot.style.left = `${r.left - pad}px`;
  spot.style.top = `${r.top - pad}px`;
  spot.style.width = `${r.width + pad * 2}px`;
  spot.style.height = `${r.height + pad * 2}px`;
  spot.style.borderRadius = getComputedStyle(target).borderRadius || '10px';

  const cw = Math.min(340, vw - 24);
  const ch = card.offsetHeight || 170;
  let left = r.right + 18;
  if (left + cw > vw - 12) left = r.left - cw - 18;
  if (left < 12) left = clamp(r.left + r.width / 2 - cw / 2, 12, vw - cw - 12);
  let top = clamp(r.top + r.height / 2 - ch / 2, 12, vh - ch - 12);
  if (r.bottom + ch + 16 < vh) top = clamp(r.bottom + 14, 12, vh - ch - 12);
  card.style.left = `${left}px`;
  card.style.top = `${top}px`;
}

function next() {
  idx++;
  if (idx >= STEPS.length) { finish(false); return; }
  show();
}

function finish(skipped) {
  active = false;
  $('#tour').hidden = true;
  DB.tourDone = true;
  save();
  if (!skipped) {
    unlock('tutorial_done');
    toast({ title: 'tour done', body: 'that is the whole site. the rest is records.', label: 'done' });
  }
  onDone();
}

export const tourActive = () => active;
