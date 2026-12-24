// void records 2 :: boot + wiring
import { loadAll, mediaUrl, isRemoteMedia } from './core/config.js';
import { DB, addSeconds, allTracks, initState, save, toggleFav } from './core/state.js';
import { loop } from './core/loop.js';
import { emit, on } from './core/bus.js';
import { initPlayer, load, next, nowPlaying, player, prev, seek, setShuffle, toggle } from './audio/player.js';
import { voidEngine } from './audio/void-engine.js';
import { unlock, scan, gotCount, TOTAL_AWARDS } from './core/achievements.js';
import { initDeck, renderTrack } from './ui/deck.js';
import { initShelf, refreshFavorites, renderShelf, markRowCurrent } from './ui/shelf.js';
import { initPanels, isPanelOpen, openPanel, closePanel, panelTab, setPanelTab } from './ui/panels.js';
import { initVisuals, bindPausedProbe, setVisualsLite } from './ui/visuals.js';
import { initFx, burstConfetti, initFortune, isCursed, maybeSkeleton, popGta, popHavexy, setCursed, setFxLite, toast } from './ui/fx.js';
import { initTour, start as startTour, tourActive } from './ui/tour.js';
import { initBatch1 } from './features/batch1.js';
import { initBatch2 } from './features/batch2.js';
import { initBatch3 } from './features/batch3.js';
import { initLyrics, renderLyrics, updateLyrics } from './core/lyrics.js';
import { songWorld } from './game/songworld.js';
import { voidView } from './ui/voidview.js';
import { $, $$ } from './core/util.js';

let config = null;
let tracks = [];
let liteActive = false;
let probed = false;

boot().catch((err) => {
  console.error(err);
  const status = $('#statusLine');
  if (status) status.textContent = 'boot failed — ' + (err?.message || err);
  toast({ title: 'the shelf did not load', body: 'data/tracks.json is missing or the page is not being served over http.', kind: 'err', label: 'boot' });
});

async function boot() {
  const data = await loadAll();
  config = data.config;
  tracks = data.tracks;

  initState(tracks);
  initPlayer({ config, tracks, onEvent: () => {} });

  initFx();
  // the void engine reads the shared analyser and ticks on the shared loop.
  // it goes in before the visuals so they can reuse its pass instead of
  // sampling the analyser a second time.
  voidEngine.init();
  initVisuals();
  bindPausedProbe(() => !player.audio || player.audio.paused);

  initDeck();
  initShelf({ tracks, folders: data.folders });
  initPanels({ config, updates: data.updates });
  initLyrics();
  initTour({ done: () => {} });

  // feature batches
  initBatch1();
  initBatch2();
  initBatch3();
  initFortune($('#footFortune'));
  songWorld.init();
  voidView.init();

  applyLite(decideLite(), { quiet: true });
  setCursed(isCursed(), { announce: false });
  wire();
  wireBus();
  deepLink();
  bootChrome();

  if (!DB.tourDone) setTimeout(() => startTour(false), 1100);
  else unlock('tutorial_done');

  setTimeout(scan, 900);
  setInterval(scan, 8000);
  loop.start();
  registerSw();

  const status = $('#statusLine');
  if (status) status.textContent = `${tracks.length} records · ready · ${loop.fps() || 60} fps`;
}

/* ------------------------------------------------------------------ chrome */
function bootChrome() {
  const chip = $('#chipMedia');
  if (chip) {
    chip.textContent = isRemoteMedia(config) ? 'audio: bucket' : 'audio: local';
    chip.title = config.mediaBase || './tracks';
    chip.classList.toggle('dim', isRemoteMedia(config));
  }
  $('#navShelfCount') && ($('#navShelfCount').textContent = String(tracks.length));
  const logHint = $('#logHint');
  if (logHint) logHint.textContent = String(document.querySelectorAll('#logBody .logEntry').length || 16);
  updateAwardHint();
  window.__vrFps = () => loop.fps();
}

function updateAwardHint() {
  const hint = $('#achHint');
  if (hint) hint.textContent = `${gotCount()}/${TOTAL_AWARDS}`;
}

/* -------------------------------------------------------------------- wiring */
function togglePanic() {
  const on = document.body.classList.toggle('stealth');
  const pp = $('#panicPlayer');
  if (pp) pp.hidden = !on;
  if (on) {
    if (isPanelOpen()) closePanel();
    syncPanicName();
    $('#panicPlay')?.focus();
  }
}
function syncPanicName() {
  const t = nowPlaying();
  const el = $('#panicName');
  if (el) el.textContent = t ? t.n : 'nothing playing';
}

function wire() {
  // rail
  for (const item of $$('.navItem[data-view]')) {
    item.addEventListener('click', () => switchView(item.dataset.view));
  }
  for (const item of $$('.navItem[data-panel]')) {
    item.addEventListener('click', () => openPanel(item.dataset.panel));
  }

  // lite button
  $('#btnLite')?.addEventListener('click', () => {
    const order = ['auto', 'on', 'off'];
    const nextMode = order[(order.indexOf(DB.settings.lite) + 1) % order.length];
    DB.settings.lite = nextMode;
    save();
    applyLite(nextMode === 'on' || (nextMode === 'auto' && weakDevice()), { quiet: false });
    toast({ title: `lite: ${nextMode}`, body: nextMode === 'auto' ? 'the deck watches its own frame times and decides.' : nextMode === 'on' ? '30fps, no waves, no particles.' : 'full effects. brave.', label: 'performance', ms: 2600 });
  });

  // classic mode toggle — void records 1 layout
  const classicBtn = $('#btnClassic');
  const applyClassic = (on) => {
    document.body.classList.toggle('classic', on);
    if (classicBtn) classicBtn.textContent = on ? 'classic: on' : 'classic';
    DB.settings.classic = on;
    save();
    // re-render shelf so grid layout applies correctly
    emit('shelfRerender');
  };
  // restore saved state
  if (DB.settings.classic) applyClassic(true);
  classicBtn?.addEventListener('click', () => {
    const on = !document.body.classList.contains('classic');
    applyClassic(on);
    toast({ title: `classic: ${on ? 'on' : 'off'}`, body: on ? 'back to void records 1 layout. same shelf, same songs.' : 'void records 2 layout.', label: 'ui', ms: 2600 });
  });

  // footer
  $('#btnCursed')?.addEventListener('click', () => {
    const on = setCursed(!isCursed());
    $('#btnCursed').classList.toggle('isOn', on);
  });
  $('#btnConfetti')?.addEventListener('click', () => {
    burstConfetti(160);
    emit('confetti');
  });
  $('#btnRandom')?.addEventListener('click', playRandom);
  $('#btnDl')?.addEventListener('click', downloadCurrent);

  // panic / stealth: shrink to a corner to hide from a teacher
  $('#btnPanic')?.addEventListener('click', togglePanic);
  $('#panicPlay')?.addEventListener('click', () => toggle());
  $('#panicRestore')?.addEventListener('click', togglePanic);
  $('#panicPlay')?.addEventListener('dblclick', togglePanic);
  on('trackChanged', syncPanicName);

  // space, "/" , arrows, escape
  addEventListener('keydown', (ev) => {
    // the song world owns the keyboard while it is open (its own handler runs).
    if (songWorld.isOpen()) return;
    // the void view too — escape backs out
    if (voidView.isOpen()) {
      if (ev.key === 'Escape') voidView.close();
      return;
    }
    const tag = (ev.target?.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select';
    if (ev.key === 'Escape') {
      if (tourActive()) { $('#tourSkip')?.click(); return; }
      if (isPanelOpen()) { closePanel(); return; }
      if (typing) ev.target.blur();
      return;
    }
    // panic hide works even mid-typing — teacher walks by, you mash it
    if (ev.ctrlKey && ev.shiftKey && ev.key.toLowerCase() === 'h') { ev.preventDefault(); togglePanic(); return; }
    if (typing) return;
    if (ev.key === '/') { ev.preventDefault(); $('#search')?.focus(); return; }
    if (ev.key === ' ') { ev.preventDefault(); toggle(); return; }
    if (ev.key === 'ArrowRight') { next(); return; }
    if (ev.key === 'ArrowLeft') { prev(); return; }
    if (ev.key.toLowerCase() === 'f') {
      const t = nowPlaying();
      if (t) { toggleFav(t.id); refreshFavorites(); emit('favoritesChanged'); renderTrack(t); }
      return;
    }
    if (ev.key.toLowerCase() === 'c') { $('#btnCursed')?.click(); return; }
    if (ev.key.toLowerCase() === 'r') { playRandom(); }
  });

  // video tick rides the shared loop at a low rate
  let vidAcc = 0;
  loop.add((dt) => {
    vidAcc += dt;
    if (vidAcc < 260) return;
    vidAcc = 0;
    import('./ui/deck.js').then((m) => { m.videoTick(); m.videoBgSync(); }).catch(() => {});
  });

  // local files dragged onto the deck
  const deck = $('#viewDeck');
  if (deck) {
    deck.addEventListener('dragover', (ev) => { ev.preventDefault(); deck.classList.add('drop'); });
    deck.addEventListener('dragleave', () => deck.classList.remove('drop'));
    deck.addEventListener('drop', (ev) => {
      ev.preventDefault();
      deck.classList.remove('drop');
      const file = ev.dataTransfer?.files?.[0];
      if (file) playLocalFile(file);
    });
  }

  addEventListener('appinstalled', () => unlock('install_app'));

  // deep-link seek (?track=id&t=30)
  const seekParam = new URLSearchParams(location.search).get('t');
  if (seekParam) {
    const secs = Number(seekParam);
    if (Number.isFinite(secs) && secs > 0) {
      const trySeek = () => {
        const a = player.audio;
        if (a && Number.isFinite(a.duration)) seek(secs);
        else setTimeout(trySeek, 400);
      };
      setTimeout(trySeek, 600);
    }
  }
}

function switchView(view) {
  for (const v of $$('.view')) v.classList.toggle('isOn', v.id === `view${view[0].toUpperCase()}${view.slice(1)}`);
  for (const n of $$('.navItem[data-view]')) n.classList.toggle('isOn', n.dataset.view === view);
}

function playRandom() {
  const list = allTracks();
  if (!list.length) return;
  const t = list[(Math.random() * list.length) | 0];
  load(t.id, { play: true });
  switchView('deck');
}

function downloadCurrent() {
  const t = nowPlaying();
  if (!t) return;
  const url = t.url || mediaUrl(config, t);
  const a = document.createElement('a');
  a.href = url;
  a.download = t.f;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function playLocalFile(file) {
  if (!file || !/^(audio|video)\//.test(file.type) && !/\.(mp3|wav|ogg|opus|webm|mp4|m4a|flac)$/i.test(file.name)) return;
  const url = URL.createObjectURL(file);
  const ext = (file.name.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || 'bin';
  const track = {
    id: `local-${Date.now()}`,
    f: file.name,
    n: file.name.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' '),
    a: ['local file'],
    k: ext,
    vid: ext === 'webm' || ext === 'mp4' ? 1 : 0,
    p: 'local',
    url,
    local: true,
  };
  tracks.push(track);
  markRowCurrent();
  load(track.id, { play: true });
  renderShelf();
  unlock('local_file');
  toast({ title: 'local file on the deck', body: `${file.name} · ${(file.size / 1048576).toFixed(1)} MB · not uploaded anywhere.`, label: 'local', ms: 3200 });
}

/* ------------------------------------------------------------------ bus wiring */
function wireBus() {
  on('player:clean', (track) => {
    toast({ title: 'clean spin', body: `${track.n} — start to finish, no skipping.`, label: 'award', ms: 3000 });
    scan();
  });
  on('player:listened', (secs) => { addSeconds(secs); });

  on('player:track', (track) => {
    markRowCurrent();
    updateSrcLine(track);
    if (isPanelOpen() && panelTab() === 'lyrics') renderLyrics(track);
    maybeSkeleton(0.02);
    if ((track.a || []).some((x) => x.toLowerCase().includes('havexy')) || (track.p || '') === 'havexy') {
      popHavexy();
      unlock('havexy_egg');
    }
    // los santos shows up when the gta track drops
    if (track.id === 'gta5-theme' || (track.a || []).some((x) => /gta/i.test(String(x)))) {
      popGta();
    }
    const status = $('#statusLine');
    if (status) status.textContent = `${track.p || 'shelf'} · ${track.vid ? 'video available' : 'audio'} · ${loop.fps() || 60} fps`;
  });

  on('player:time', (t) => {
    if (!isPanelOpen()) return;
    if (panelTab() === 'lyrics') updateLyrics(t, !player.audio?.paused);
  });

  on('trackChanged', () => { markRowCurrent(); });

  on('player:error', () => { /* deck already surfaces it */ });

  on('karaoke', () => unlock('karaoke_watch'));
  on('shuffle', (on) => { if (on) unlock('shuffle_on'); });
  on('loopOn', (on) => { if (on) unlock('loop_on'); });
  on('pitchExtreme', () => unlock('pitch_extreme'));
  on('redline', () => unlock('redline'));
  on('overdrive', () => unlock('overdrive'));
  on('toneDark', () => unlock('tone_dark'));
  on('crackleOn', () => unlock('crackle_on'));
  on('sleepArmed', () => unlock('sleep_armed'));
  on('sortRecent', () => unlock('filter_recent'));
  on('havexy', () => unlock('havexy_egg'));
  on('skeleton', () => unlock('skeleton_run'));

  on('favoritesChanged', () => {
    refreshFavorites();
    scan();
  });

  on('shelfRerender', () => {
    renderShelf();
  });

  on('award', (def) => {
    toast({ title: def.n, body: def.d, label: 'award', ms: 4200 });
    updateAwardHint();
    if (isPanelOpen() && panelTab() === 'awards') setPanelTab('awards');
  });

  // once per play session: if the frame probe says this machine is not happy, drop to lite.
  // two samples and a visibility gate, so a backgrounded tab never trips it by accident.
  on('player:state', (playing) => {
    if (!playing || probed) return;
    probed = true;
    let low = 0;
    setTimeout(() => {
      if (DB.settings.lite !== 'auto' || liteActive) return;
      if (document.hidden) { probed = false; return; }
      const fps = loop.fps();
      if (fps && fps < 42) low++;
      setTimeout(() => {
        if (DB.settings.lite !== 'auto' || liteActive || document.hidden) return;
        const again = loop.fps();
        if (again && again < 42) low++;
        if (low < 2) return;
        applyLite(true, { quiet: false });
        toast({ title: 'lite mode engaged', body: `the deck measured ${again} fps twice and turned the heavy things off. you can force full effects from the header.`, label: 'performance', ms: 5200 });
      }, 2200);
    }, 3000);
  });
}

function updateSrcLine(track) {
  const line = $('#srcLine');
  if (!line) return;
  if (!track) { line.textContent = 'audio only — no video decode unless you ask'; return; }
  if (track.local) { line.textContent = 'local file — streamed from your disk, never uploaded'; return; }
  line.textContent = track.vid
    ? 'video available — audio only until you flip the video toggle'
    : 'audio only — no video decode needed';
}

/* --------------------------------------------------------------------- lite */
function weakDevice() {
  const cores = navigator.hardwareConcurrency || 8;
  const mem = navigator.deviceMemory || 8;
  return cores <= 4 || mem <= 4;
}

function decideLite() {
  const mode = DB.settings.lite || 'auto';
  if (mode === 'on') return true;
  if (mode === 'off') return false;
  return weakDevice();
}

function applyLite(on, { quiet = true } = {}) {
  liteActive = !!on;
  document.body.classList.toggle('lite', liteActive);
  setVisualsLite(liteActive);
  setFxLite(liteActive);
  loop.setFps(liteActive ? 30 : 60);
  const btn = $('#btnLite');
  if (btn) {
    btn.textContent = `lite: ${DB.settings.lite || 'auto'}${DB.settings.lite === 'auto' && liteActive ? ' (on)' : ''}`;
    btn.classList.toggle('isOn', liteActive);
  }
  const bars = $('#barsMode');
  if (bars) bars.textContent = 'spectrum / ' + (liteActive ? 'lite' : 'live');
  if (!quiet) save();
}

/* ----------------------------------------------------------------- deep link */
function deepLink() {
  const q = new URLSearchParams(location.search);
  const key = q.get('track');
  if (!key) return;
  const found = tracks.find((t) => t.id === key) || tracks.find((t) => t.f === key) || tracks.find((t) => t.n.toLowerCase() === key.toLowerCase());
  if (!found) return;
  load(found.id, { play: false });
  unlock('deep_link');
  toast({ title: 'someone sent you a link', body: `${found.n} is on the platter. hit play.`, label: 'deep link', ms: 3600 });
  switchView('deck');
}

/* ------------------------------------------------------------------ service worker */
function registerSw() {
  if (!('serviceWorker' in navigator)) return;
  const local = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  if (location.protocol !== 'https:' && !local) return;
  const go = () => {
    navigator.serviceWorker.register('sw.js').catch(() => { /* offline support is optional */ });
  };
  // boot() usually finishes after the load event, so do not depend on it
  if (document.readyState === 'complete') go();
  else addEventListener('load', go, { once: true });
}
