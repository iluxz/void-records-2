// void records 2 :: batch 2 features
// crossfade, speed ramp, tonearm physics, grid view, tag cloud, EQ presets, sleep timer, auto-queue, stats, mood radio
import { $, $$, el, debounce, fmtTime } from '../core/util.js';
import { DB, save, isFav, allTracks } from '../core/state.js';
import { emit, on } from '../core/bus.js';
import { load, toggle, next, prev, nowPlaying, seek, durationOf } from '../audio/player.js';
import { wordsKind, hasWords } from '../core/lyrics.js';

function playRandom() {
  const list = allTracks();
  if (!list.length) return;
  const t = list[(Math.random() * list.length) | 0];
  load(t.id, { play: true });
}
// ─────────────────────────────────────────
// 6. CROSSFADE BETWEEN TRACKS
// ─────────────────────────────────────────
let crossfadeEnabled = false;
let crossfadeDuration = 3; // seconds

export function initCrossfade() {
  // add UI toggle in texture row
  const textureRow = document.querySelector('.togRow');
  if (textureRow) {
    const btn = el('button', { class: 'tog', id: 'togCrossfade', text: 'crossfade' });
    btn.addEventListener('click', () => {
      crossfadeEnabled = !crossfadeEnabled;
      btn.classList.toggle('isOn', crossfadeEnabled);
      DB.settings.crossfade = crossfadeEnabled;
      save();
      emit('toast', { title: `crossfade: ${crossfadeEnabled ? 'on' : 'off'}`, label: 'audio', ms: 1500 });
    });
    if (DB.settings.crossfade) { crossfadeEnabled = true; btn.classList.add('isOn'); }
    textureRow.appendChild(btn);
  }

  // hook into track change for crossfade
  on('trackChanging', () => {
    if (!crossfadeEnabled) return;
    const a = document.querySelector('audio');
    if (a && !a.paused) {
      // fade out current
      const startVol = a.volume;
      const fadeOut = setInterval(() => {
        a.volume = Math.max(0, a.volume - 0.05);
        if (a.volume <= 0) clearInterval(fadeOut);
      }, (crossfadeDuration * 1000) / 20);
    }
  });

  on('trackChanged', () => {
    if (!crossfadeEnabled) return;
    const a = document.querySelector('audio');
    if (a) {
      a.volume = 0;
      const target = Number($('#vol')?.value || 80) / 100;
      const fadeIn = setInterval(() => {
        a.volume = Math.min(target, a.volume + 0.05);
        if (a.volume >= target) clearInterval(fadeIn);
      }, (crossfadeDuration * 1000) / 20);
    }
  });
}

// ─────────────────────────────────────────
// 7. SPEED RAMP (turntable startup)
// ─────────────────────────────────────────
export function initSpeedRamp() {
  on('trackChanged', () => {
    const a = document.querySelector('audio');
    if (!a) return;
    // ramp from 0.5x to 1x over 0.8 seconds
    a.playbackRate = 0.5;
    const ramp = setInterval(() => {
      if (a.playbackRate < 1) {
        a.playbackRate = Math.min(1, a.playbackRate + 0.0625);
      } else {
        clearInterval(ramp);
      }
    }, 50);
  });
}

// ─────────────────────────────────────────
// 8. TONEARM PHYSICS (wobble on skip)
// ─────────────────────────────────────────
export function initTonearmPhysics() {
  const arm = document.getElementById('tonearm');
  if (!arm) return;

  const wobble = (intensity = 1) => {
    arm.style.transition = 'transform 0.1s';
    arm.style.transform = `rotate(${2 * intensity}deg)`;
    setTimeout(() => {
      arm.style.transform = `rotate(${-1.5 * intensity}deg)`;
      setTimeout(() => {
        arm.style.transform = `rotate(${0.8 * intensity}deg)`;
        setTimeout(() => {
          arm.style.transform = 'rotate(0deg)';
          arm.style.transition = 'transform 0.5s ease-out';
        }, 100);
      }, 100);
    }, 100);
  };

  on('trackChanged', () => wobble(1));
  on('next', () => wobble(1.5));
  on('prev', () => wobble(1.5));
}

// ─────────────────────────────────────────
// 9. GRID VIEW TOGGLE FOR SHELF
// ─────────────────────────────────────────
export function initGridView() {
  const shelfTools = document.querySelector('.shelfTools');
  if (!shelfTools) return;

  const btn = el('button', { class: 'chipBtn', id: 'btnGrid', text: 'grid' });
  btn.addEventListener('click', () => {
    const rows = $('#rows');
    if (!rows) return;
    const isGrid = rows.classList.toggle('gridView');
    btn.classList.toggle('isOn', isGrid);
    DB.settings.gridView = isGrid;
    save();
    emit('shelfRerender');
    emit('toast', { title: `view: ${isGrid ? 'grid' : 'list'}`, label: 'shelf', ms: 1200 });
  });
  if (DB.settings.gridView) {
    document.getElementById('rows')?.classList.add('gridView');
    btn.classList.add('isOn');
  }
  shelfTools.appendChild(btn);
}

// ─────────────────────────────────────────
// 10. TAG CLOUD
// ─────────────────────────────────────────
export function initTagCloud() {
  const shelfBar = document.querySelector('.shelfBar');
  if (!shelfBar) return;

  const cloud = el('div', { class: 'tagCloud', id: 'tagCloud' });
  shelfBar.after(cloud);

  const buildCloud = () => {
    const tracks = allTracks();
    const tags = {};
    tracks.forEach(t => {
      (t.a || []).forEach(a => {
        tags[a] = (tags[a] || 0) + 1;
      });
    });

    cloud.textContent = '';
    const sorted = Object.entries(tags).sort((a, b) => b[1] - a[1]).slice(0, 40);
    sorted.forEach(([tag, count]) => {
      const size = 10 + Math.min(20, count * 2);
      const b = el('button', {
        class: 'tagChip',
        text: tag,
        style: `font-size:${size}px;opacity:${0.4 + Math.min(0.6, count * 0.05)}`,
        title: `${count} tracks`,
      });
      b.addEventListener('click', () => {
        const search = $('#search') || $('#shelfSearch');
        if (search) {
          search.value = tag;
          search.dispatchEvent(new Event('input'));
        }
      });
      cloud.appendChild(b);
    });
  };

  buildCloud();
  on('tracksLoaded', buildCloud);
}

// ─────────────────────────────────────────
// 11. EQUALIZER PRESETS QUICK BUTTONS
// ─────────────────────────────────────────
export function initEQPresets() {
  const knobs = document.querySelector('.knobs');
  if (!knobs) return;

  const presets = {
    'flat':     { bass: 0, treble: 0, tone: 100, verb: 18, fry: 0, pitch: 0 },
    'bass':     { bass: 12, treble: -3, tone: 80, verb: 10, fry: 0, pitch: 0 },
    'night':    { bass: 6, treble: -6, tone: 50, verb: 30, fry: 0, pitch: 0 },
    'nightcore':{ bass: -3, treble: 9, tone: 120, verb: 10, fry: 0, pitch: 4 },
    'slowed':   { bass: 6, treble: -6, tone: 60, verb: 40, fry: 0, pitch: -4 },
    'void':     { bass: 8, treble: -4, tone: 40, verb: 60, fry: 20, pitch: -2 },
    'warped':   { bass: 4, treble: 4, tone: 90, verb: 25, fry: 40, pitch: -6 },
  };

  const presetRow = el('div', { class: 'eqPresets' });
  presetRow.appendChild(el('span', { class: 'eqLabel', text: 'presets:' }));

  Object.keys(presets).forEach(name => {
    const b = el('button', { class: 'chipBtn', text: name });
    b.addEventListener('click', () => {
      const p = presets[name];
      setKnob('bass', p.bass);
      setKnob('treble', p.treble);
      setKnob('tone', p.tone);
      setKnob('verb', p.verb);
      setKnob('fry', p.fry);
      setKnob('pitch', p.pitch);
      emit('toast', { title: `EQ: ${name}`, label: 'audio', ms: 1500 });
    });
    presetRow.appendChild(b);
  });

  knobs.appendChild(presetRow);
}

function setKnob(id, value) {
  const input = document.getElementById(`k${id.charAt(0).toUpperCase()}${id.slice(1)}`) ||
                document.querySelector(`[data-knob="${id}"]`);
  if (input) {
    input.value = value;
    input.dispatchEvent(new Event('input'));
  }
}

// ─────────────────────────────────────────
// 12. SLEEP TIMER WITH FADE-OUT
// ─────────────────────────────────────────
let sleepTimer = null;
let sleepFade = null;

export function initSleepTimer() {
  const sleepBtn = document.getElementById('togSleep');
  if (!sleepBtn) return;

  const durations = [0, 15, 30, 60]; // minutes
  let currentIdx = 0;

  sleepBtn.addEventListener('click', () => {
    currentIdx = (currentIdx + 1) % durations.length;
    const mins = durations[currentIdx];
    const label = $('#vSleep');
    if (label) label.textContent = mins === 0 ? 'off' : `${mins}m`;

    if (sleepTimer) { clearTimeout(sleepTimer); sleepTimer = null; }
    if (sleepFade) { clearInterval(sleepFade); sleepFade = null; }

    if (mins > 0) {
      emit('toast', { title: `sleep timer: ${mins} minutes`, body: 'fade-out in the last 10 seconds.', label: 'sleep', ms: 2000 });
      sleepTimer = setTimeout(() => {
        // fade out over 10 seconds
        const a = document.querySelector('audio');
        if (!a) return;
        const startVol = a.volume;
        let step = 0;
        sleepFade = setInterval(() => {
          step++;
          a.volume = Math.max(0, startVol * (1 - step / 20));
          if (step >= 20) {
            clearInterval(sleepFade);
            toggle(); // pause
            emit('toast', { title: 'sleep timer done', body: 'goodnight.', label: 'sleep', ms: 3000 });
          }
        }, 500);
      }, mins * 60 * 1000 - 10000);
    } else {
      emit('toast', { title: 'sleep timer: off', label: 'sleep', ms: 1500 });
    }
  });
}

// ─────────────────────────────────────────
// 13. AUTO-QUEUE NEXT BASED ON MOOD
// ─────────────────────────────────────────
let autoQueue = false;

export function initAutoQueue() {
  const textureRow = document.querySelector('.togRow');
  if (!textureRow) return;

  const btn = el('button', { class: 'tog', id: 'togAutoQueue', text: 'auto-q' });
  btn.addEventListener('click', () => {
    autoQueue = !autoQueue;
    btn.classList.toggle('isOn', autoQueue);
    DB.settings.autoQueue = autoQueue;
    save();
    emit('toast', { title: `auto-queue: ${autoQueue ? 'on' : 'off'}`, body: autoQueue ? 'next track matches the vibe.' : 'manual queueing.', label: 'queue', ms: 1500 });
  });
  if (DB.settings.autoQueue) { autoQueue = true; btn.classList.add('isOn'); }
  textureRow.appendChild(btn);

  // when track ends, pick next based on mood matching
  on('trackEnded', () => {
    if (!autoQueue) return;
    const current = nowPlaying();
    if (!current) return;

    // find tracks with overlapping artists/tags
    const tracks = allTracks();
    const currentTags = new Set((current.a || []).map(t => t.toLowerCase()));
    const currentArtist = (current.f || '').toLowerCase();

    const scored = tracks
      .filter(t => t.id !== current.id)
      .map(t => {
        let score = 0;
        const tags = (t.a || []).map(x => x.toLowerCase());
        tags.forEach(tag => { if (currentTags.has(tag)) score += 2; });
        if ((t.f || '').toLowerCase() === currentArtist) score += 3;
        if (t.p === current.p) score += 1;
        return { t, score };
      })
      .filter(x => x.score > 0)
      .sort((a, b) => b.score - a.score);

    if (scored.length > 0) {
      const pick = scored[Math.floor(Math.random() * Math.min(5, scored.length))].t;
      load(pick.id, { play: true });
      emit('toast', { title: `auto-queued: ${pick.n}`, body: 'mood match.', label: 'queue', ms: 1500 });
    } else {
      next();
    }
  });
}

// ─────────────────────────────────────────
// 14. LISTENING STATS PAGE
// ─────────────────────────────────────────
export function initStatsPage() {
  // add stats to the existing stats panel
  on('openPanel', (name) => {
    if (name !== 'stats') return;
    setTimeout(() => renderExtraStats(), 100);
  });
}

function renderExtraStats() {
  const body = document.getElementById('statsBody');
  if (!body) return;

  const tracks = allTracks();
  const plays = DB.plays || {};
  const totalPlays = Object.values(plays).reduce((a, b) => a + b, 0);
  const uniquePlayed = Object.keys(plays).filter(k => plays[k] > 0).length;
  const totalTime = tracks.reduce((sum, t) => {
    const p = plays[t.id] || 0;
    return sum + (durationOf(t) || 0) * p;
  }, 0);

  // streak
  const hist = DB.hist || [];
  const streak = calcStreak(hist);

  // top track
  let topTrack = null, topPlays = 0;
  for (const [id, count] of Object.entries(plays)) {
    if (count > topPlays) {
      topPlays = count;
      topTrack = tracks.find(t => t.id === id);
    }
  }

  const extra = el('div', { class: 'extraStats' }, [
    el('div', { class: 'statRow' }, [
      el('span', { text: 'total listening time' }),
      el('span', { class: 'statVal', text: fmtTime(totalTime) }),
    ]),
    el('div', { class: 'statRow' }, [
      el('span', { text: 'unique tracks played' }),
      el('span', { class: 'statVal', text: `${uniquePlayed} / ${tracks.length}` }),
    ]),
    el('div', { class: 'statRow' }, [
      el('span', { text: 'play streak' }),
      el('span', { class: 'statVal', text: `${streak} days` }),
    ]),
    el('div', { class: 'statRow' }, [
      el('span', { text: 'most played' }),
      el('span', { class: 'statVal', text: topTrack ? `${topTrack.n} (${topPlays}x)` : '—' }),
    ]),
    el('div', { class: 'statRow' }, [
      el('span', { text: 'completion' }),
      el('span', { class: 'statVal', text: `${Math.round((uniquePlayed / tracks.length) * 100)}%` }),
    ]),
  ]);

  body.appendChild(extra);
}

function calcStreak(hist) {
  if (!hist.length) return 0;
  const days = new Set(hist.map(h => new Date(h.t || Date.now()).toDateString()));
  const sorted = [...days].sort((a, b) => new Date(b) - new Date(a));
  let streak = 1;
  for (let i = 1; i < sorted.length; i++) {
    const diff = (new Date(sorted[i - 1]) - new Date(sorted[i])) / 86400000;
    if (diff === 1) streak++;
    else break;
  }
  return streak;
}

// ─────────────────────────────────────────
// 15. MOOD RADIO
// ─────────────────────────────────────────
export function initMoodRadio() {
  const footer = document.querySelector('.footBtns');
  if (!footer) return;

  const btn = el('button', { class: 'footBtn', id: 'btnMoodRadio', text: 'mood radio' });
  btn.addEventListener('click', () => {
    const moods = ['chill', 'hype', 'weird', 'sleep', 'sad'];
    const pick = moods[Math.floor(Math.random() * moods.length)];

    // find tracks matching mood
    const tracks = allTracks().filter(t => (t.a || []).some(a => a.toLowerCase() === pick));
    if (tracks.length === 0) {
      emit('toast', { title: 'no tracks for that mood', body: 'the void is empty.', label: 'radio', ms: 2000 });
      return;
    }

    // pick random and play
    const track = tracks[Math.floor(Math.random() * tracks.length)];
    load(track.id, { play: true });
    emit('toast', { title: `mood radio: ${pick}`, body: `playing "${track.n}"`, label: 'radio', ms: 2500 });
  });
  footer.appendChild(btn);
}

// ─────────────────────────────────────────
// INIT ALL BATCH 2
// ─────────────────────────────────────────
export function initBatch2() {
  initCrossfade();
  initSpeedRamp();
  initTonearmPhysics();
  initGridView();
  initTagCloud();
  initEQPresets();
  initSleepTimer();
  initAutoQueue();
  initStatsPage();
  initMoodRadio();
}
