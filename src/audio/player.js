// void records 2 :: playback
import { engine } from './engine.js';
import { mediaUrl } from '../core/config.js';
import { DB, bumpPlay, markClean, save } from '../core/state.js';
import { clamp, safeParse } from '../core/util.js';
import { emit as busEmit } from '../core/bus.js';

const DUR_KEY = 'vr2.dur';

export const player = {
  audio: null,
  config: null,
  tracks: [],
  order: [],
  pos: -1,
  playing: false,
  ready: false,
  shuffle: false,
  loop: false,
  _dur: safeParse(localStorage.getItem(DUR_KEY), {}),
  _clean: true,
  _pendingSecs: 0,
  _lastTick: 0,
  _on: () => {},
  _fadeTimer: 0,
  videoSrc: null,
};

const emit = (type, data) => {
  player._on(type, data);
  busEmit('player:' + type, data);
};
const current = () => (player.pos >= 0 ? player.tracks[player.order[player.pos]] : null);

export function initPlayer({ config, tracks, onEvent }) {
  player.config = config;
  player.tracks = tracks;
  player._on = onEvent || (() => {});
  player.shuffle = !!DB.settings.shuffle;
  player.loop = !!DB.settings.loop;

  const audio = new Audio();
  audio.preload = 'none';
  audio.crossOrigin = 'anonymous'; // required or the analyser reads silence from a cdn
  audio.volume = 1;                // loudness lives on the gain node
  player.audio = audio;

  audio.addEventListener('play', () => { player.playing = true; emit('state', true); });
  audio.addEventListener('pause', () => { player.playing = false; emit('state', false); });
  audio.addEventListener('loadedmetadata', () => {
    if (Number.isFinite(audio.duration) && audio.duration > 0 && current()) {
      player._dur[current().id] = audio.duration;
      saveDurations();
    }
    emit('duration', audio.duration);
  });
  audio.addEventListener('timeupdate', onTime);
  audio.addEventListener('ended', onEnded);
  audio.addEventListener('error', () => {
    emit('error', audio.error ? audio.error.code : 'unknown');
  });
  audio.addEventListener('waiting', () => emit('buffering', true));
  audio.addEventListener('playing', () => { emit('buffering', false); engine.resume(); });

  rebuildOrder();
  player.ready = true;

  if (DB.last && player.tracks.some((t) => t.id === DB.last)) {
    const idx = player.order.indexOf(player.tracks.findIndex((t) => t.id === DB.last));
    player.pos = idx >= 0 ? idx : 0;
    emit('track', current());
    emit('state', false);
  }
}

function saveDurations() {
  try { localStorage.setItem(DUR_KEY, JSON.stringify(player._dur)); } catch { /* ignore */ }
}

export function durationOf(track) {
  const d = player._dur[track.id];
  return Number.isFinite(d) ? d : null;
}

export function rebuildOrder(keepId) {
  const n = player.tracks.length;
  const ids = player.tracks.map((_, i) => i);
  if (player.shuffle) {
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    const keep = keepId || current()?.id;
    if (keep) {
      const k = player.tracks.findIndex((t) => t.id === keep);
      const at = ids.indexOf(k);
      if (at > 0) { ids.splice(at, 1); ids.unshift(k); }
    }
  }
  player.order = ids;
  const cur = keepId || current()?.id;
  if (cur) {
    const k = player.tracks.findIndex((t) => t.id === cur);
    const at = ids.indexOf(k);
    if (at >= 0) player.pos = at;
  }
  if (n === 0) player.pos = -1;
}

export function setShuffle(on) {
  player.shuffle = !!on;
  DB.settings.shuffle = player.shuffle;
  save();
  rebuildOrder();
  emit('order', null);
}

export function setLoop(on) {
  player.loop = !!on;
  DB.settings.loop = player.loop;
  save();
  emit('loop', player.loop);
}

export function load(id, { play = true, fade = true } = {}) {
  const idx = player.tracks.findIndex((t) => t.id === id);
  if (idx < 0) return;
  const orderAt = player.order.indexOf(idx);
  player.pos = orderAt >= 0 ? orderAt : 0;
  player._clean = true;

  const track = player.tracks[idx];
  const url = track.url || mediaUrl(player.config, track);

  const start = () => {
    player.audio.src = url;
    try { player.audio.load(); } catch { /* noop */ }
    if (play) {
      bumpPlay(track.id);
      player._lastTick = 0;
      playNow();
    }
    emit('track', track);
    setMediaSession(track);
    markVideo(track, url);
  };

  if (fade && player.playing) {
    engine.fadeTo(0, 0.12, () => {
      start();
      setTimeout(() => engine.fadeTo(DB.settings.vol, 0.2), 30);
    });
  } else {
    start();
  }
}

function markVideo(track, url) {
  player.videoSrc = track.vid ? url : null;
  emit('video', track.vid ? url : null);
}

function setMediaSession(track) {
  if (!('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.n,
      artist: 'void records',
      album: track.p || 'the shelf',
    });
    navigator.mediaSession.setActionHandler('nexttrack', () => next());
    navigator.mediaSession.setActionHandler('previoustrack', () => prev());
  } catch { /* unsupported browser */ }
}

export function playNow() {
  const audio = player.audio;
  engine.attach(audio);
  engine.resume();
  engine.setVolume(0, 0.01);
  const p = audio.play();
  if (p && p.catch) {
    p.catch((err) => {
      emit('error', 'play: ' + (err && err.name ? err.name : 'blocked'));
    });
  }
  engine.fadeTo(DB.settings.vol, 0.2);
}

export function toggle() {
  if (!player.audio) return;
  if (player.audio.paused) {
    if (!player.audio.src) { if (player.order.length) load(player.tracks[player.order[0]].id); return; }
    playNow();
  } else {
    engine.fadeTo(0, 0.1, () => {
      player.audio.pause();
      engine.setVolume(0, 0.01);
    });
  }
}

export function pause() {
  if (!player.audio || player.audio.paused) return;
  engine.fadeTo(0, 0.1, () => player.audio.pause());
}

export function next(auto = false) {
  if (!player.order.length) return;
  player.pos = (player.pos + 1) % player.order.length;
  load(player.tracks[player.order[player.pos]].id);
  if (!auto) emit('skip', null);
}

export function prev() {
  if (!player.order.length) return;
  if (player.audio && player.audio.currentTime > 4) {
    player.audio.currentTime = 0;
    return;
  }
  player.pos = (player.pos - 1 + player.order.length) % player.order.length;
  load(player.tracks[player.order[player.pos]].id);
}

export function seek(seconds) {
  if (!player.audio || !Number.isFinite(player.audio.duration)) return;
  player._clean = false;
  player.audio.currentTime = clamp(seconds, 0, player.audio.duration - 0.15);
}

export function seekRatio(r) {
  if (!player.audio || !Number.isFinite(player.audio.duration)) return;
  seek(player.audio.duration * clamp(r, 0, 1));
}

export function setVolume(v) {
  DB.settings.vol = clamp(v, 0, 1);
  save();
  engine.setVolume(DB.settings.vol, 0.02);
}

export function setSpeed(s) {
  DB.settings.speed = clamp(s, 0.5, 2);
  applyRate();
  save();
}

export function setPitch(semis) {
  DB.settings.pitch = clamp(semis, -12, 12);
  applyRate();
  save();
}

function applyRate() {
  if (!player.audio) return;
  const pitch = Number(DB.settings.pitch) || 0;
  const speed = Number(DB.settings.speed) || 1;
  const rate = clamp(speed * Math.pow(2, pitch / 12), 0.25, 4);
  player.audio.playbackRate = rate;
  // real turntables speed up when you pitch up. so do we.
  player.audio.preservesPitch = pitch === 0 && Math.abs(speed - 1) < 0.001;
  player._clean = false;
}

function onTime() {
  const a = player.audio;
  if (!a || a.paused) { player._lastTick = a ? a.currentTime : 0; return; }
  const delta = a.currentTime - player._lastTick;
  player._lastTick = a.currentTime;
  if (delta > 0 && delta < 3) {
    player._pendingSecs += delta;
    if (player._pendingSecs >= 8) {
      emit('listened', player._pendingSecs);
      player._pendingSecs = 0;
    }
  }
  emit('time', a.currentTime);
}

function onEnded() {
  const track = current();
  if (track && player._clean && player.audio && player.audio.currentTime >= (player.audio.duration || 0) - 1.2) {
    if (markClean(track.id)) emit('clean', track);
  }
  if (player._pendingSecs > 0) { emit('listened', player._pendingSecs); player._pendingSecs = 0; }
  if (player.loop) {
    player.audio.currentTime = 0;
    playNow();
  } else {
    next(true);
  }
}

export const nowPlaying = current;
export const orderList = () => player.order.map((i) => player.tracks[i]);
