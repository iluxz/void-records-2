// void records 2 :: effects. all of it rides the single loop.
import { loop } from '../core/loop.js';
import { DB, save } from '../core/state.js';
import { emit } from '../core/bus.js';
import { $, el } from '../core/util.js';

let host = null;
let lite = false;

export function initFx() {
  host = $('#toasts');
}

export function setFxLite(on) { lite = !!on; }

/* --------------------------------------------------------------------- toast */
export function toast({ title = '', body = '', kind = '', label = 'void', ms = 4200 } = {}) {
  if (!host) host = $('#toasts');
  if (!host) return;
  const node = el('div', { class: 'toast ' + kind }, [
    el('div', { class: 'toastBar' }, [el('i'), el('span', { class: 'toastLbl', text: label })]),
    title ? el('div', { class: 'toastTitle', text: title }) : null,
    body ? el('div', { class: 'toastBody', text: body }) : null,
  ]);
  host.appendChild(node);
  setTimeout(() => {
    node.classList.add('out');
    setTimeout(() => node.remove(), 260);
  }, ms);
  return node;
}

/* ------------------------------------------------------------------ confetti */
const confetti = {
  canvas: null,
  ctx: null,
  bits: [],
  until: 0,
  colors: ['#a78bfa', '#ff6ec7', '#4fe3c1', '#ffd166', '#ffffff'],
};

function confettiResize() {
  const c = confetti.canvas;
  if (!c || c.hidden) return;
  c.width = Math.floor(c.clientWidth * Math.min(1, devicePixelRatio || 1));
  c.height = Math.floor(c.clientHeight * Math.min(1, devicePixelRatio || 1));
}

export function burstConfetti(count = 130) {
  const canvas = $('#confetti');
  if (!canvas) return;
  confetti.canvas = canvas;
  canvas.hidden = false;
  const holder = canvas.parentElement;
  if (holder) holder.hidden = false;
  confetti.ctx = canvas.getContext('2d', { alpha: true });
  confettiResize();
  const n = lite ? Math.min(count, 55) : count;
  const w = canvas.width;
  const h = canvas.height;
  confetti.bits = Array.from({ length: n }, () => ({
    x: Math.random() * w,
    y: -20 - Math.random() * h * 0.25,
    vx: (Math.random() - 0.5) * 3.2,
    vy: 2.4 + Math.random() * 4.2,
    w: 5 + Math.random() * 7,
    h: 3 + Math.random() * 5,
    rot: Math.random() * Math.PI,
    vr: (Math.random() - 0.5) * 0.28,
    color: confetti.colors[(Math.random() * confetti.colors.length) | 0],
  }));
  confetti.until = performance.now() + 4200;
  if (holder) setTimeout(() => { if (performance.now() > confetti.until) holder.hidden = true; }, 4400);
}

function drawConfetti(dt) {
  const c = confetti.ctx;
  if (!c || !confetti.bits.length) return;
  const canvas = confetti.canvas;
  c.clearRect(0, 0, canvas.width, canvas.height);
  const step = Math.min(3, dt / 16);
  let alive = 0;
  for (const b of confetti.bits) {
    b.x += b.vx * step;
    b.y += b.vy * step;
    b.rot += b.vr * step;
    if (b.y < canvas.height + 30) alive++;
    c.save();
    c.translate(b.x, b.y);
    c.rotate(b.rot);
    c.fillStyle = b.color;
    c.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
    c.restore();
  }
  if (performance.now() > confetti.until) {
    confetti.bits = [];
    c.clearRect(0, 0, canvas.width, canvas.height);
    const holder = canvas.parentElement;
    if (holder) holder.hidden = true;
  }
}

/* -------------------------------------------------------------------- cursed */
export function isCursed() { return !!DB.settings.cursed; }

export function setCursed(on, { announce = true } = {}) {
  DB.settings.cursed = !!on;
  document.body.classList.toggle('cursed', DB.settings.cursed);
  save();
  if (DB.settings.cursed && !DB.cursedSeen) {
    DB.cursedSeen = true;
    save();
    if (announce) toast({ title: 'cursed mode armed', body: 'this is the part of the site lux calls "obviously the best part". reduced effects in lite mode.', kind: 'warn', label: 'warning' });
  }
  emit('cursed', DB.settings.cursed);
  return DB.settings.cursed;
}

/* ------------------------------------------------------------------- skeleton */
export function runSkeleton() {
  const wrap = $('#skeletonRun');
  if (!wrap) return false;
  wrap.hidden = false;
  wrap.classList.remove('go');
  void wrap.offsetWidth;
  wrap.classList.add('go');
  const done = () => {
    wrap.hidden = true;
    wrap.classList.remove('go');
    wrap.removeEventListener('animationend', done);
    emit('skeleton');
  };
  wrap.addEventListener('animationend', done);
  return true;
}

export function maybeSkeleton(chance = 0.02) {
  if (Math.random() < chance) runSkeleton();
}

/* --------------------------------------------------------------------- havexy */
let havexyTimer = 0;
export function popHavexy(ms = 3400) {
  const pop = $('#havexyPop');
  if (!pop) return;
  pop.hidden = false;
  clearTimeout(havexyTimer);
  havexyTimer = setTimeout(() => { pop.hidden = true; }, ms);
  emit('havexy');
}

/* ------------------------------------------------------------------------ gta */
let gtaTimer = 0;
export function popGta(ms = 3400) {
  const pop = $('#gtaPop');
  if (!pop) return;
  pop.hidden = false;
  clearTimeout(gtaTimer);
  gtaTimer = setTimeout(() => { pop.hidden = true; }, ms);
}

/* ------------------------------------------------------------------- fortunes */
const FORTUNES = [
  'void records 2 — powered by the void engine',
  'the shelf remembers every needle you dropped.',
  'somewhere, a record is still spinning.',
  'you will find one track you forgot you loved.',
  'the void accepts requests, not refunds.',
  'do not read the filename out loud.',
  'track 400 was always going to happen.',
  'the tonearm is not touching the record. it is touching you.',
  'if it lags, it is your school laptop. not the deck.',
  'there is no shuffle. there is only the void deciding.',
  'you have listened to this before. you just do not remember.',
  'the crackle is on purpose. the pop is not.',
  'the void has no favorite genre.',
  'a very small skeleton is running across a very large screen.',
];

let fortuneAt = 0;

export function initFortune(button) {
  if (!button) return;
  let idx = Math.floor(Math.random() * FORTUNES.length);
  button.textContent = FORTUNES[idx];
  button.addEventListener('click', () => {
    idx = (idx + 1 + Math.floor(Math.random() * 3)) % FORTUNES.length;
    button.textContent = FORTUNES[idx];
    fortuneAt++;
    if (fortuneAt === 6) toast({ title: 'the void has run out of advice', body: 'this is the last one for a while. keep spinning.', label: 'fortune' });
  });
}

/* ------------------------------------------------------------------- the loop */
loop.add((dt) => { if (confetti.bits.length) drawConfetti(dt); });
addEventListener('resize', () => { if (confetti.canvas && !confetti.canvas.parentElement.hidden) confettiResize(); });

/* ---------------------------------------------------------------------- misc */
export function flashTitle(text, ms = 900) {
  const old = document.title;
  document.title = text;
  setTimeout(() => { document.title = old; }, ms);
}
