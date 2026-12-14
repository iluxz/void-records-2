// void records 2 :: 01 / deck
import { $, $$, clamp, fmtTime } from '../core/util.js';
import { DB, isFav, save, toggleFav } from '../core/state.js';
import { engine } from '../audio/engine.js';
import {
  load, next, nowPlaying, pause, player, prev, seek, seekRatio,
  setLoop, setPitch, setShuffle, setSpeed, setVolume, toggle,
} from '../audio/player.js';
import { emit } from '../core/bus.js';
import { toast } from './fx.js';
import { songWorld } from '../game/songworld.js';

const dom = {};
const state = { scrub: false, sleepUntil: 0, sleepTick: 0, sleepFallback: 0 };

function fill(input) {
  if (!input) return;
  const min = Number(input.min || 0);
  const max = Number(input.max || 100);
  const v = Number(input.value || 0);
  input.style.setProperty('--fill', `${((v - min) / Math.max(1, max - min)) * 100}%`);
}

export function initDeck() {
  dom.video = $('#stageVideo');
  dom.videoWrap = $('#videoWrap');
  dom.bgVideo = $('#bgVideo');
  dom.tonearm = $('#tonearm');

  // ------------------------------------------------------------- transport
  $('#btnPlay')?.addEventListener('click', () => {
    if (!player.audio?.src) {
      const first = player.tracks[player.order[0]];
      if (first) { load(first.id, { play: true }); return; }
    }
    toggle();
  });
  $('#btnNext')?.addEventListener('click', () => next());
  $('#btnPrev')?.addEventListener('click', () => prev());

  $('#btnShuffle')?.addEventListener('click', () => {
    setShuffle(!player.shuffle);
    emit('shuffle', player.shuffle);
  });
  $('#btnLoop')?.addEventListener('click', () => {
    setLoop(!player.loop);
    emit('loopOn', player.loop);
  });
  $('#btnFav')?.addEventListener('click', () => {
    const t = nowPlaying();
    if (!t) return;
    toggleFav(t.id);
    emit('fav', t.id);
    emit('favoritesChanged');
    renderTrack(t);
  });

  // ------------------------------------------------------- song world (game)
  $('#btnSongWorld')?.addEventListener('click', () => {
    const t = nowPlaying();
    if (!t) { toast({ title: 'no record', body: 'drop a needle first, then run through it.', label: 'song world' }); return; }
    songWorld.open(t);
  });

  // ------------------------------------------------------------------ seek
  const seekEl = $('#seek');
  if (seekEl) {
    seekEl.addEventListener('pointerdown', () => { state.scrub = true; });
    seekEl.addEventListener('input', () => {
      fill(seekEl);
      state.scrub = true;
      seekRatio(Number(seekEl.value) / 1000);
    });
    const end = () => {
      if (!state.scrub) return;
      state.scrub = false;
      seekRatio(Number(seekEl.value) / 1000);
    };
    seekEl.addEventListener('pointerup', end);
    seekEl.addEventListener('change', end);
    seekEl.addEventListener('pointercancel', end);
  }

  // ---------------------------------------------------------------- volume
  const vol = $('#vol');
  if (vol) {
    vol.value = String(Math.round((DB.settings.vol ?? 0.8) * 100));
    fill(vol);
    vol.addEventListener('input', () => {
      setVolume(Number(vol.value) / 100);
      fill(vol);
      if (Number(vol.value) >= 100) emit('redline');
    });
  }

  // ----------------------------------------------------------------- speed
  for (const tick of $$('.tick[data-speed]')) {
    tick.addEventListener('click', () => {
      const s = Number(tick.dataset.speed);
      setSpeed(s);
      emit('speed', s);
      if (s >= 2) emit('overdrive');
      paintSpeed();
    });
  }
  paintSpeed();

  // ----------------------------------------------------------------- knobs
  bindKnob('kTonearmBass', 'vBass', (v) => {
    engine.setBass(v);
    DB.settings.bass = v;
    return v === 0 ? 'flat' : `${v > 0 ? '+' : ''}${v} db`;
  });
  bindKnob('kTreble', 'vTreble', (v) => {
    engine.setTreble(v);
    DB.settings.treble = v;
    return v === 0 ? 'flat' : `${v > 0 ? '+' : ''}${v} db`;
  });
  bindKnob('kTone', 'vTone', (v) => {
    const hz = Math.round(300 * Math.pow(66.67, v / 100));
    engine.setTone(hz);
    DB.settings.tone = v;
    if (hz < 1000) emit('toneDark');
    return v >= 100 ? 'open' : `${hz} hz`;
  });
  bindKnob('kVerb', 'vVerb', (v) => {
    engine.setVerb(v / 100, 0.8 + (v / 100) * 3);
    DB.settings.verb = v;
    return String(v);
  });
  bindKnob('kFry', 'vFry', (v) => {
    engine.setFry(v / 100);
    DB.settings.fry = v;
    return v === 0 ? 'clean' : `${v}%`;
  });
  bindKnob('kPitch', 'vPitch', (v) => {
    setPitch(v);
    if (Math.abs(v) >= 12) emit('pitchExtreme');
    return `${v > 0 ? '+' : ''}${v} st`;
  });

  // --------------------------------------------------------------- toggles
  const crackle = $('#togCrackle');
  if (crackle) {
    crackle.classList.toggle('isOn', !!DB.settings.crackle);
    crackle.addEventListener('click', () => {
      DB.settings.crackle = !DB.settings.crackle;
      crackle.classList.toggle('isOn', DB.settings.crackle);
      engine.setCrackle(DB.settings.crackle);
      save();
      if (DB.settings.crackle && !player.audio?.paused) emit('crackleOn');
    });
  }

  const video = $('#togVideo');
  if (video) {
    video.classList.toggle('isOn', !!DB.settings.video);
    video.addEventListener('click', () => {
      DB.settings.video = !DB.settings.video;
      video.classList.toggle('isOn', DB.settings.video);
      save();
      applyVideo();
    });
  }
  $('#btnVideoHide')?.addEventListener('click', () => {
    DB.settings.video = false;
    video?.classList.remove('isOn');
    save();
    applyVideo();
  });

  const videoBg = $('#togVideoBg');
  if (videoBg) {
    videoBg.classList.toggle('isOn', !!DB.settings.videoBg);
    videoBg.addEventListener('click', () => {
      DB.settings.videoBg = !DB.settings.videoBg;
      videoBg.classList.toggle('isOn', DB.settings.videoBg);
      save();
      applyVideoBg();
    });
  }

  const sleep = $('#togSleep');
  sleep?.addEventListener('click', () => {
    if (state.sleepUntil) { disarmSleep(); return; }
    armSleep(30);
    emit('sleepArmed');
  });

  // --------------------------------------------------------------- restore
  applySettings();
  player._on = onPlayerEvent;
  renderTrack(nowPlaying());
  renderState(false);
  addEventListener('resize', () => { /* keeps range fills honest after zoom */ fill(seekEl); });
}

function bindKnob(id, outId, apply) {
  const input = document.getElementById(id);
  const out = document.getElementById(outId);
  if (!input) return;
  const key = input.dataset.knob;
  const stored = key && DB.settings[key] !== undefined ? DB.settings[key] : Number(input.value);
  input.value = String(stored);
  fill(input);
  const run = () => {
    const v = Number(input.value);
    const label = apply(v);
    if (out) out.textContent = label;
    fill(input);
    save();
  };
  input.addEventListener('input', run);
  // apply stored values without needing a gesture
  const label = apply(Number(input.value));
  if (out) out.textContent = label;
}

function applySettings() {
  const s = DB.settings;
  engine.setBass(Number(s.bass) || 0);
  engine.setTreble(Number(s.treble) || 0);
  engine.setTone(Math.round(300 * Math.pow(66.67, (Number(s.tone) ?? 100) / 100)));
  engine.setVerb((Number(s.verb) || 0) / 100, 0.8 + ((Number(s.verb) || 0) / 100) * 3);
  engine.setFry((Number(s.fry) || 0) / 100);
  engine.setCrackle(!!s.crackle);
  engine.setVolume(Number(s.vol) ?? 0.8, 0.01);
  setSpeed(Number(s.speed) || 1);
  if (s.shuffle !== player.shuffle) setShuffle(!!s.shuffle);
  if (s.loop !== player.loop) setLoop(!!s.loop);
  paintSpeed();
}

function paintSpeed() {
  const speed = Number(DB.settings.speed) || 1;
  document.body.classList.toggle('speed-half', speed === 0.5);
  document.body.classList.toggle('speed-15', speed === 1.5);
  document.body.classList.toggle('speed-2', speed === 2);
  for (const t of $$('.tick[data-speed]')) {
    t.classList.toggle('isOn', Number(t.dataset.speed) === speed);
  }
}

/* ------------------------------------------------------------------ render */
function hueFor(pack) {
  let h = 0;
  for (const ch of String(pack || 'shelf')) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return 245 + (h % 80);
}

export function renderTrack(track) {
  const labelTitle = $('#labelTitle');
  const labelSub = $('#labelSub');
  const npTitle = $('#npTitle');
  const npAlias = $('#npAlias');
  const npPack = $('#npPack');
  const miniNow = $('#miniNow');
  const miniSub = $('#miniSub');

  if (!track) {
    if (labelTitle) labelTitle.textContent = 'no record';
    if (labelSub) labelSub.textContent = '02 / shelf';
    if (npTitle) npTitle.textContent = 'nothing loaded';
    if (npAlias) npAlias.textContent = 'pick a record from the shelf';
    if (npPack) npPack.textContent = 'shelf';
    if (miniNow) miniNow.textContent = 'nothing yet';
    if (miniSub) miniSub.textContent = 'drop a needle';
    document.title = 'void records 2';
    return;
  }

  const pack = track.p || 'shelf';
  const hue = hueFor(pack);
  document.documentElement.style.setProperty('--labelHue', String(hue));

  if (labelTitle) labelTitle.textContent = track.n;
  if (labelSub) labelSub.textContent = pack + (track.vid ? ' · video' : '');
  if (npTitle) npTitle.textContent = track.n;
  if (npAlias) npAlias.textContent = (track.a || []).slice(0, 4).join(' · ') || track.f;
  if (npPack) { npPack.textContent = pack; npPack.title = track.f; }
  if (miniNow) miniNow.textContent = track.n;
  if (miniSub) miniSub.textContent = pack + (track.vid ? ' · has video' : ' · audio only');

  const fav = $('#btnFav');
  if (fav) {
    const on = isFav(track.id);
    fav.classList.toggle('isOn', on);
    fav.textContent = on ? '★' : '☆';
  }
  document.title = `${track.n} · void records 2`;
  applyVideo();
}

export function renderState(playing) {
  document.body.classList.toggle('isPlaying', !!playing);
  const plinth = $('#plinthState');
  if (plinth) {
    plinth.textContent = playing ? 'playing' : (player.audio?.src ? 'paused' : 'standby');
    plinth.parentElement?.classList.remove('isErr');
  }
  dom.tonearm?.classList.toggle('isDown', !!playing || !!player.audio?.src);
  const btn = $('#btnPlay');
  if (btn) btn.textContent = playing ? '❚❚' : '▶';
  const barsMode = $('#barsMode');
  if (barsMode) barsMode.textContent = 'spectrum / ' + (document.body.classList.contains('lite') ? 'lite' : 'live');
  if (playing && player.audio) engine.setVolume(Number(DB.settings.vol) || 0.8, 0.2);
}

export function renderTime(t, dur) {
  const cur = $('#tCur');
  const total = $('#tDur');
  const seekEl = $('#seek');
  if (cur) cur.textContent = fmtTime(t);
  if (total) total.textContent = fmtTime(dur);
  if (seekEl && !state.scrub && Number.isFinite(dur) && dur > 0) {
    seekEl.value = String(Math.round((t / dur) * 1000));
    fill(seekEl);
  }
}

export function renderFlags() {
  $('#btnShuffle')?.classList.toggle('isOn', !!player.shuffle);
  $('#btnLoop')?.classList.toggle('isOn', !!player.loop);
}

/* ------------------------------------------------------------------- video */
export function applyVideo() {
  const track = nowPlaying();
  const want = !!DB.settings.video && !!track?.vid && !document.body.classList.contains('lite');
  const wrap = dom.videoWrap;
  const vid = dom.video;
  if (!wrap || !vid) return;

  if (!want) {
    wrap.hidden = true;
    if (!vid.paused) vid.pause();
    // release the decoder entirely, that is the whole point of audio-only default
    if (vid.hasAttribute('src')) { vid.removeAttribute('src'); vid.load(); }
    const line = $('#srcLine');
    if (line) line.textContent = track?.vid ? 'video disabled — audio only, no decode' : 'audio only — no video decode unless you ask';
    return;
  }

  const url = player.videoSrc;
  if (!url) return;
  wrap.hidden = false;
  if (vid.src !== url) {
    vid.src = url;
    vid.load();
  }
  vid.playbackRate = Number(DB.settings.speed) || 1;
  const p = vid.play();
  if (p && p.catch) p.catch(() => {});
  const line = $('#srcLine');
  if (line) line.textContent = 'video enabled — decoding this one on purpose';
}

export function videoTick() {
  const vid = dom.video;
  const wrap = dom.videoWrap;
  if (!vid || !wrap || wrap.hidden || !player.audio) return;
  const a = player.audio;
  if (!Number.isFinite(a.currentTime)) return;
  const target = Math.min(a.currentTime, Math.max(0, (vid.duration || a.currentTime) - 0.05));
  if (Math.abs(vid.currentTime - target) > 0.4) {
    try { vid.currentTime = target; } catch { /* not seekable yet */ }
  }
  vid.playbackRate = clamp(a.playbackRate || 1, 0.25, 4);
  if (a.paused && !vid.paused) vid.pause();
  else if (!a.paused && vid.paused) { const p = vid.play(); if (p?.catch) p.catch(() => {}); }
}

/* ------------------------------------------------------- background video */
// the record's own picture behind the desk. separate from the deck's stage
// video — this one is ambient, fixed, and just follows the audio clock.
export function applyVideoBg() {
  const vid = dom.bgVideo;
  const track = nowPlaying();
  if (!vid) return;
  const on = !!DB.settings.videoBg && /\.(webm|mp4)$/i.test(track?.f || '') && !document.body.classList.contains('lite');
  if (!on) {
    try { vid.pause(); } catch { /* already stopped */ }
    vid.classList.remove('on');
    vid.hidden = true;
    return;
  }
  const next = player.videoSrc;
  if (!next) return;
  if (vid.getAttribute('src') !== next) {
    vid.src = next;
    try { vid.load(); } catch { /* not ready */ }
  }
  vid.hidden = false;
  vid.classList.add('on');
  videoBgSync(true);
}

export function videoBgSync(force) {
  const vid = dom.bgVideo;
  const a = player.audio;
  if (!vid || vid.hidden || !a || !Number.isFinite(a.currentTime) || a.currentTime < 0) return;
  let t = a.currentTime;
  if (Number.isFinite(vid.duration) && vid.duration > 0) t = Math.min(t, Math.max(0, vid.duration - 0.05));
  if (force || !Number.isFinite(vid.currentTime) || Math.abs(vid.currentTime - t) > 0.35) {
    try { vid.currentTime = t; } catch { /* not seekable yet */ }
  }
  vid.playbackRate = clamp(a.playbackRate || 1, 0.25, 4);
  if (a.paused) { if (!vid.paused) { try { vid.pause(); } catch { /* noop */ } } }
  else if (vid.paused) { const p = vid.play(); if (p?.catch) p.catch(() => {}); }
}

// ── background tab fix ──
// when the tab is hidden, browsers throttle video rendering but audio keeps
// playing. on return, video is way behind and does a jarring seek+buffer.
// fix: immediately snap video to audio position the moment the tab is visible.
let _bgSyncInterval = null;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    // tab went away — stop the background sync interval
    if (_bgSyncInterval) { clearInterval(_bgSyncInterval); _bgSyncInterval = null; }
  } else {
    // tab came back — immediately force-sync both videos, then keep syncing
    // for a short window until they're locked together
    videoTick();
    videoBgSync(true);
    let attempts = 0;
    _bgSyncInterval = setInterval(() => {
      videoTick();
      videoBgSync(true);
      attempts++;
      if (attempts >= 30) { clearInterval(_bgSyncInterval); _bgSyncInterval = null; }
    }, 200);
  }
});

/* ---------------------------------------------------------------- sleep timer */
function armSleep(minutes) {
  disarmSleep(true);
  state.sleepUntil = Date.now() + minutes * 60000;
  const tick = () => {
    const left = state.sleepUntil - Date.now();
    if (left <= 0) { expireSleep(); return; }
    const m = Math.floor(left / 60000);
    const s = Math.floor((left % 60000) / 1000);
    const out = $('#vSleep');
    if (out) out.textContent = `${m}:${String(s).padStart(2, '0')} left`;
  };
  state.sleepTick = setInterval(tick, 1000);
  state.sleepFallback = setTimeout(expireSleep, minutes * 60000);
  $('#togSleep')?.classList.add('isOn');
  const out = $('#vSleep');
  if (out) out.textContent = 'armed';
  toast({ title: 'sleep timer armed', body: `the deck fades out in ${minutes} minutes.`, label: 'timer' });
}

function expireSleep() {
  pause();
  setTimeout(() => { engine.setVolume(Number(DB.settings.vol) || 0.8, 0.01); }, 2400);
  toast({ title: 'lights out', body: 'sleep timer done. the record is still on the platter.', label: 'timer' });
  disarmSleep(true);
}

function disarmSleep(quiet) {
  clearInterval(state.sleepTick);
  clearTimeout(state.sleepFallback);
  state.sleepTick = 0;
  state.sleepFallback = 0;
  state.sleepUntil = 0;
  $('#togSleep')?.classList.remove('isOn');
  const out = $('#vSleep');
  if (out) out.textContent = 'off';
  if (!quiet) toast({ title: 'sleep timer off', label: 'timer', ms: 2200 });
}

/* ------------------------------------------------------------- player events */
function onPlayerEvent(type, data) {
  switch (type) {
    case 'track':
      renderTrack(data);
      applyVideo();
      applyVideoBg();
      emit('trackChanged', data);
      break;
    case 'state':
      renderState(data);
      renderFlags();
      break;
    case 'duration':
      renderTime(player.audio?.currentTime || 0, data);
      break;
    case 'time':
      renderTime(data, player.audio?.duration);
      break;
    case 'video':
      applyVideo();
      break;
    case 'loop':
      renderFlags();
      break;
    case 'order':
      renderFlags();
      break;
    case 'error':
      $('#plinthState')?.parentElement?.classList.add('isErr');
      toast({ title: 'that one did not load', body: 'check the audio host in data/config.json, or the file is missing from the bucket.', kind: 'err', label: 'playback' });
      break;
    default: break;
  }
}
