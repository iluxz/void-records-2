// void records 2 :: batch 3 features
// share clip, drag reorder, skeleton chase, judge taste, battle royale, void takeover
import { $, $$, el, fmtTime } from '../core/util.js';
import { DB, save, isFav, toggleFav, allTracks } from '../core/state.js';
import { emit, on } from '../core/bus.js';
import { load, toggle, next, prev, nowPlaying, seek, durationOf } from '../audio/player.js';

// ─────────────────────────────────────────
// 16. SHARE A CLIP (30-second snippet)
// ─────────────────────────────────────────
export function initShareClip() {
  const transport = document.querySelector('.transport');
  if (!transport) return;

  const btn = el('button', { class: 'tBtn sm', id: 'btnShare', title: 'share a 30s clip', text: '↗' });
  btn.addEventListener('click', () => {
    const t = nowPlaying();
    if (!t) {
      emit('toast', { title: 'nothing playing', label: 'share', ms: 1500 });
      return;
    }
    const a = document.querySelector('audio');
    const start = a ? Math.floor(a.currentTime) : 0;
    const url = `${location.origin}${location.pathname}?track=${t.id}&t=${start}`;
    navigator.clipboard?.writeText(url).then(() => {
      emit('toast', { title: 'clip link copied', body: `starts at ${fmtTime(start)} · 30 second preview`, label: 'share', ms: 2500 });
    }).catch(() => {
      emit('toast', { title: 'clipboard blocked', body: url, label: 'share', ms: 4000 });
    });
  });
  transport.appendChild(btn);
}

// ─────────────────────────────────────────
// 17. DRAG TO REORDER SHELF
// ─────────────────────────────────────────
export function initDragReorder() {
  const rows = $('#rows');
  if (!rows) return;

  let dragId = null;
  let dragEl = null;

  rows.addEventListener('dragstart', (ev) => {
    const row = ev.target.closest('.row');
    if (!row) return;
    dragId = row.dataset.id;
    dragEl = row;
    row.classList.add('dragging');
    ev.dataTransfer.effectAllowed = 'move';
  });

  rows.addEventListener('dragend', () => {
    if (dragEl) dragEl.classList.remove('dragging');
    dragEl = null;
    dragId = null;
  });

  rows.addEventListener('dragover', (ev) => {
    ev.preventDefault();
    const row = ev.target.closest('.row');
    if (!row || row.dataset.id === dragId) return;
    row.classList.add('dragOver');
  });

  rows.addEventListener('dragleave', (ev) => {
    const row = ev.target.closest('.row');
    if (row) row.classList.remove('dragOver');
  });

  rows.addEventListener('drop', (ev) => {
    ev.preventDefault();
    const row = ev.target.closest('.row');
    if (!row || !dragId || row.dataset.id === dragId) return;
    row.classList.remove('dragOver');

    // swap in track order
    const tracks = DB.trackOrder || allTracks().map(t => t.id);
    const fromIdx = tracks.indexOf(dragId);
    const toIdx = tracks.indexOf(row.dataset.id);
    if (fromIdx >= 0 && toIdx >= 0) {
      tracks.splice(toIdx, 0, tracks.splice(fromIdx, 1)[0]);
      DB.trackOrder = tracks;
      save();
      emit('shelfRerender');
      emit('toast', { title: 'reordered', label: 'shelf', ms: 1000 });
    }
  });

  // make rows draggable
  rows.addEventListener('mousedown', (ev) => {
    if (ev.button !== 0) return;
    const row = ev.target.closest('.row');
    if (row) row.draggable = true;
  });
}

// ─────────────────────────────────────────
// 18. SKELETON CHASE — removed (gif background issues)
// ─────────────────────────────────────────

// ─────────────────────────────────────────
// 19. RECORD PLAYER JUDGES YOUR TASTE
// ─────────────────────────────────────────
export function initJudgeTaste() {
  let listenCount = 0;
  const judgments = [];

  on('trackChanged', () => {
    listenCount++;
    const t = nowPlaying();
    if (!t) return;

    // judge every 5 listens
    if (listenCount % 5 !== 0) return;

    const plays = DB.plays || {};
    const totalPlays = Object.values(plays).reduce((a, b) => a + b, 0);
    const uniquePlayed = Object.keys(plays).filter(k => plays[k] > 0).length;
    const tracks = allTracks();

    let judgment = '';
    if (uniquePlayed <= 5) {
      judgment = 'you only listen to 5 songs? the void is concerned.';
    } else if (totalPlays > 100 && uniquePlayed < 20) {
      judgment = 'you replay the same songs 100+ times. bold strategy.';
    } else if (uniquePlayed > tracks.length * 0.8) {
      judgment = 'you listened to 80% of the shelf? respect. the void approves.';
    } else if (t.a && t.a.includes('sad')) {
      judgment = 'another sad song? the void suggests a walk outside.';
    } else if (t.a && t.a.includes('hype')) {
      judgment = 'hype energy. the void is vibing.';
    } else {
      const comments = [
        'the void has opinions about this one.',
        'interesting choice. the void says nothing more.',
        'the record player raises an eyebrow.',
        'the void notes this in your permanent record.',
        'the tonearm judges silently.',
      ];
      judgment = comments[Math.floor(Math.random() * comments.length)];
    }

    judgments.push(judgment);
    emit('toast', { title: 'the void judges', body: judgment, label: 'judgment', ms: 4000 });
  });
}

// ─────────────────────────────────────────
// 20. TRACKS BATTLE ROYALE
// ─────────────────────────────────────────
export function initBattleRoyale() {
  const footer = document.querySelector('.footBtns');
  if (!footer) return;

  const btn = el('button', { class: 'footBtn danger', id: 'btnBattle', text: 'battle' });
  btn.addEventListener('click', () => startBattle());
  footer.appendChild(btn);
}

function startBattle() {
  const tracks = allTracks();
  if (tracks.length < 4) {
    emit('toast', { title: 'not enough tracks', body: 'need at least 4 for a battle.', label: 'battle', ms: 2000 });
    return;
  }

  // pick 8 random combatants
  const shuffled = [...tracks].sort(() => Math.random() - 0.5).slice(0, 8);
  let round = 1;
  let fighters = [...shuffled];

  emit('toast', { title: '⚔️ BATTLE ROYALE', body: `${fighters.length} tracks enter. one survives.`, label: 'battle', ms: 3000 });

  const battleInterval = setInterval(() => {
    if (fighters.length <= 1) {
      clearInterval(battleInterval);
      const winner = fighters[0];
      emit('toast', { title: '🏆 CHAMPION', body: `"${winner.n}" wins the battle royale!`, label: 'battle', ms: 5000 });
      load(winner.id, { play: true });
      return;
    }

    // two random fighters duel
    const i1 = Math.floor(Math.random() * fighters.length);
    let i2 = Math.floor(Math.random() * fighters.length);
    while (i2 === i1) i2 = Math.floor(Math.random() * fighters.length);

    const f1 = fighters[i1];
    const f2 = fighters[i2];

    // winner based on play count (more popular = stronger)
    const p1 = (DB.plays || {})[f1.id] || 0;
    const p2 = (DB.plays || {})[f2.id] || 0;
    const winner = p1 + Math.random() * 3 > p2 + Math.random() * 3 ? f1 : f2;
    const loser = winner === f1 ? f2 : f1;

    fighters = fighters.filter(f => f.id !== loser.id);
    round++;

    emit('toast', {
      title: `Round ${round}`,
      body: `"${loser.n}" eliminated by "${winner.n}"`,
      label: 'battle',
      ms: 2500,
    });
  }, 3000);
}

// ─────────────────────────────────────────
// 21. VOID ENGINE TAKES OVER UI
// ─────────────────────────────────────────
export function initVoidTakeover() {
  let listenSeconds = 0;
  let takeoverStage = 0;

  // track listening time
  const tick = setInterval(() => {
    const a = document.querySelector('audio');
    if (a && !a.paused) {
      listenSeconds++;

      // stage 1: at 5 minutes, subtle color shift
      if (listenSeconds === 300 && takeoverStage < 1) {
        takeoverStage = 1;
        document.documentElement.style.setProperty('--acc', '#ff00ff');
        emit('toast', { title: 'the void is listening', body: '5 minutes. the colors are shifting.', label: 'void', ms: 4000 });
      }

      // stage 2: at 10 minutes, background pulses
      if (listenSeconds === 600 && takeoverStage < 2) {
        takeoverStage = 2;
        document.body.classList.add('voidTakeover1');
        emit('toast', { title: 'the void is pleased', body: '10 minutes. it wants more.', label: 'void', ms: 4000 });
      }

      // stage 3: at 20 minutes, UI starts glitching
      if (listenSeconds === 1200 && takeoverStage < 3) {
        takeoverStage = 3;
        document.body.classList.add('voidTakeover2');
        emit('toast', { title: 'THE VOID TAKES OVER', body: '20 minutes. there is no going back.', label: 'void', ms: 5000 });
      }

      // stage 4: at 30 minutes, full takeover
      if (listenSeconds === 1800 && takeoverStage < 4) {
        takeoverStage = 4;
        document.body.classList.add('voidTakeover3');
        emit('toast', { title: 'YOU ARE THE VOID NOW', body: '30 minutes. congratulations or condolences.', label: 'void', ms: 6000 });
      }
    }
  }, 1000);

  // reset on pause after long time
  on('paused', () => {
    if (listenSeconds > 0 && listenSeconds % 300 === 0) {
      // don't reset, just note
    }
  });
}

// ─────────────────────────────────────────
// INIT ALL BATCH 3
// ─────────────────────────────────────────
export function initBatch3() {
  initShareClip();
  initDragReorder();
  // initSkeletonChase(); — removed
  initJudgeTaste();
  initBattleRoyale();
  initVoidTakeover();
}
