// void records 2 :: batch 1 features
// keyboard shortcuts, easter eggs, recently added sort, right-click rapid fire
import { $, $$, el, debounce, fmtTime } from '../core/util.js';
import { DB, save, allTracks } from '../core/state.js';
import { emit, on } from '../core/bus.js';
import { load, toggle, next, prev, nowPlaying, seek } from '../audio/player.js';

function playRandom() {
  const list = allTracks();
  if (!list.length) return;
  const t = list[(Math.random() * list.length) | 0];
  load(t.id, { play: true });
}
// ─────────────────────────────────────────
// 1. KEYBOARD SHORTCUTS (M=mute, ↑↓=volume, ,=. seek)
// ─────────────────────────────────────────
export function initShortcuts() {
  const volSlider = $('#vol');
  addEventListener('keydown', (ev) => {
    if (songWorldOpen() || voidViewOpen()) return;
    const tag = (ev.target?.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select';
    if (typing) return;

    // M = mute toggle
    if (ev.key.toLowerCase() === 'm' && !ev.ctrlKey && !ev.metaKey) {
      ev.preventDefault();
      if (volSlider) {
        const prev = volSlider.dataset.prevVol || '80';
        if (volSlider.value === '0') {
          volSlider.value = prev;
        } else {
          volSlider.dataset.prevVol = volSlider.value;
          volSlider.value = '0';
        }
        volSlider.dispatchEvent(new Event('input'));
      }
      return;
    }

    // Arrow Up/Down = volume
    if (ev.key === 'ArrowUp' && !ev.ctrlKey) {
      ev.preventDefault();
      if (volSlider) {
        volSlider.value = Math.min(100, Number(volSlider.value) + 5);
        volSlider.dispatchEvent(new Event('input'));
      }
      return;
    }
    if (ev.key === 'ArrowDown' && !ev.ctrlKey) {
      ev.preventDefault();
      if (volSlider) {
        volSlider.value = Math.max(0, Number(volSlider.value) - 5);
        volSlider.dispatchEvent(new Event('input'));
      }
      return;
    }

    // , and . = seek back/forward 5s
    if (ev.key === ',') {
      ev.preventDefault();
      const a = document.querySelector('audio');
      if (a) seek(Math.max(0, a.currentTime - 5));
      return;
    }
    if (ev.key === '.') {
      ev.preventDefault();
      const a = document.querySelector('audio');
      if (a) seek(Math.min(a.duration || 0, a.currentTime + 5));
      return;
    }
  });
}

function songWorldOpen() {
  const w = document.getElementById('viewWorld');
  return w && !w.hidden;
}
function voidViewOpen() {
  const v = document.getElementById('viewVoid');
  return v && !v.hidden;
}

// ─────────────────────────────────────────
// 2. KONAMI CODE EASTER EGG
// ─────────────────────────────────────────
export function initKonami() {
  const code = ['ArrowUp','ArrowUp','ArrowDown','ArrowDown','ArrowLeft','ArrowRight','ArrowLeft','ArrowRight','b','a'];
  let pos = 0;
  addEventListener('keydown', (ev) => {
    if (ev.key === code[pos]) {
      pos++;
      if (pos === code.length) {
        pos = 0;
        triggerKonami();
      }
    } else {
      pos = ev.key === code[0] ? 1 : 0;
    }
  });
}

function triggerKonami() {
  // rainbow mode + chaos
  document.body.classList.add('konami');
  emit('toast', { title: 'KONAMI CODE', body: 'the void approves. rainbow mode for 30 seconds.', label: 'easter egg', ms: 3000 });

  // rainbow the whole page
  let hue = 0;
  const interval = setInterval(() => {
    hue = (hue + 5) % 360;
    document.documentElement.style.setProperty('--acc', `hsl(${hue}, 80%, 65%)`);
    document.documentElement.style.setProperty('--acc2', `hsl(${hue}, 70%, 50%)`);
  }, 50);

  // confetti burst
  import('../ui/fx.js').then(m => m.burstConfetti?.(300)).catch(() => {});

  setTimeout(() => {
    clearInterval(interval);
    document.documentElement.style.removeProperty('--acc');
    document.documentElement.style.removeProperty('--acc2');
    document.body.classList.remove('konami');
    emit('toast', { title: 'rainbow over', body: 'the void returns to its usual purple.', label: 'easter egg', ms: 2000 });
  }, 30000);
}

// ─────────────────────────────────────────
// 3. TYPE "VINYL" — record starts burning
// ─────────────────────────────────────────
export function initVinylBurn() {
  let buffer = '';
  addEventListener('keydown', (ev) => {
    if (ev.target?.tagName?.toLowerCase() === 'input' || ev.target?.tagName?.toLowerCase() === 'textarea') return;
    if (ev.key.length !== 1) return;
    buffer = (buffer + ev.key.toLowerCase()).slice(-5);
    if (buffer === 'vinyl') {
      buffer = '';
      triggerVinylBurn();
    }
  });
}

function triggerVinylBurn() {
  const vinyl = document.getElementById('vinyl');
  if (!vinyl) return;
  vinyl.classList.add('burning');
  emit('toast', { title: 'THE RECORD IS BURNING', body: 'you asked for this.', label: 'easter egg', ms: 3000 });

  // particles flying off the record
  const rect = vinyl.getBoundingClientRect();
  for (let i = 0; i < 30; i++) {
    const spark = el('div', {
      style: `
        position:fixed;left:${rect.left + rect.width/2}px;top:${rect.top + rect.height/2}px;
        width:4px;height:4px;border-radius:50%;background:hsl(${20 + Math.random()*40},100%,50%);
        pointer-events:none;z-index:9999;
        transition:all ${0.5 + Math.random()}s ease-out;
      `,
    });
    document.body.appendChild(spark);
    requestAnimationFrame(() => {
      spark.style.transform = `translate(${(Math.random()-0.5)*200}px, ${(Math.random()-0.5)*200}px)`;
      spark.style.opacity = '0';
    });
    setTimeout(() => spark.remove(), 1500);
  }

  setTimeout(() => vinyl.classList.remove('burning'), 5000);
}

// ─────────────────────────────────────────
// 4. RECENTLY ADDED SORT
// ─────────────────────────────────────────
export function initRecentSort() {
  const sortSel = $('#sort');
  if (!sortSel) return;
  // add the option if not present
  if (!sortSel.querySelector('[value="added"]')) {
    const opt = el('option', { value: 'added', text: 'recently added' });
    sortSel.appendChild(opt);
  }
}

// ─────────────────────────────────────────
// 5. HOLD RIGHT-CLICK ON SHELF — rapid fire random
// ─────────────────────────────────────────
export function initRapidFire() {
  const rows = $('#rows');
  if (!rows) return;
  let interval = null;

  rows.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    if (interval) {
      clearInterval(interval);
      interval = null;
      emit('toast', { title: 'rapid fire stopped', label: 'chaos', ms: 1500 });
      return;
    }
    emit('toast', { title: 'RAPID FIRE', body: 'right-click again to stop. good luck.', label: 'chaos', ms: 2000 });
    interval = setInterval(() => {
      const list = allTracks();
      if (!list.length) return;
      const t = list[(Math.random() * list.length) | 0];
      load(t.id, { play: true });
    }, 800);
  });

  // stop when leaving shelf
  document.addEventListener('click', (ev) => {
    if (interval && !ev.target.closest('#rows')) {
      clearInterval(interval);
      interval = null;
    }
  });
}

// ─────────────────────────────────────────
// INIT ALL BATCH 1
// ─────────────────────────────────────────
export function initBatch1() {
  initShortcuts();
  initKonami();
  initVinylBurn();
  initRecentSort();
  initRapidFire();
}
