// void records 2 :: persistence
import { debounce, safeParse } from './util.js';

const KEY = 'vr2.db';
const V1_KEYS = { plays: 'vr_plays', favs: 'vr_favs', clean: 'vr_clean', ach: 'vr_ach', settings: 'vr_settings', last: 'vr_last' };

export const DEFAULT_SETTINGS = {
  vol: 0.8,
  shuffle: false,
  loop: false,
  speed: 1,
  pitch: 0,
  bass: 0,
  treble: 0,
  tone: 0,
  verb: 18,
  fry: 0,
  crackle: false,
  video: false,
  videoBg: false,
  lite: 'auto',      // auto | on | off
  cursed: false,
  sfx: true,
};

export const DB = {
  v: 2,
  plays: {},
  favs: [],
  clean: {},
  ach: [],
  hist: [],
  secs: 0,
  last: null,
  tourDone: false,
  cursedSeen: false,
  foldersOpen: {}, // folder id -> true (song folders, persisted open state)
  settings: { ...DEFAULT_SETTINGS },
};

let tracks = [];
const index = () => tracks;
const byId = (id) => tracks.find((t) => t.id === id) || null;

export function initState(shelf) {
  tracks = shelf;
  const raw = safeParse(localStorage.getItem(KEY), null);
  if (raw && typeof raw === 'object') {
    Object.assign(DB, raw);
    DB.settings = { ...DEFAULT_SETTINGS, ...(raw.settings || {}) };
    DB.favs = Array.isArray(DB.favs) ? DB.favs.filter((id) => byId(id)) : [];
    DB.ach = Array.isArray(DB.ach) ? DB.ach : [];
    DB.foldersOpen = raw.foldersOpen && typeof raw.foldersOpen === 'object' && !Array.isArray(raw.foldersOpen) ? raw.foldersOpen : {};
    DB.hist = Array.isArray(DB.hist) ? DB.hist.slice(0, 120) : [];
  } else {
    importV1();
  }
  flush.attach();
  return DB;
}

// carry a v1 listener's history over instead of making them start at zero
function importV1() {
  try {
    if (localStorage.getItem('vr2.imported') === '1') return;
    const findId = (file) => (tracks.find((t) => t.f === file) || {}).id || null;

    const plays = safeParse(localStorage.getItem(V1_KEYS.plays), {});
    if (plays && typeof plays === 'object') {
      for (const [file, count] of Object.entries(plays)) {
        const id = findId(file);
        if (id && Number(count) > 0) DB.plays[id] = Number(count);
      }
    }
    const favs = safeParse(localStorage.getItem(V1_KEYS.favs), []);
    if (Array.isArray(favs)) DB.favs = [...new Set(favs.map(findId).filter(Boolean))];

    const clean = safeParse(localStorage.getItem(V1_KEYS.clean), {});
    if (clean && typeof clean === 'object') {
      for (const file of Object.keys(clean)) {
        const id = findId(file);
        if (id) DB.clean[id] = 1;
      }
    }
    const ach = safeParse(localStorage.getItem(V1_KEYS.ach), []);
    if (Array.isArray(ach)) DB.ach = [...new Set(ach.filter((x) => typeof x === 'string'))];

    const s = safeParse(localStorage.getItem(V1_KEYS.settings), null);
    if (s && typeof s === 'object') {
      if (Number.isFinite(s.volume)) DB.settings.vol = Math.min(1, Math.max(0, s.volume / 100));
      if (typeof s.shuffle === 'boolean') DB.settings.shuffle = s.shuffle;
      if (typeof s.loopOne === 'boolean') DB.settings.loop = s.loopOne;
      if (Number.isFinite(s.bass)) DB.settings.bass = s.bass;
      if (Number.isFinite(s.treble)) DB.settings.treble = s.treble;
      if (Number.isFinite(s.verb)) DB.settings.verb = s.verb;
    }
    const last = localStorage.getItem(V1_KEYS.last);
    if (last) DB.last = findId(last);

    if (DB.favs.length || Object.keys(DB.plays).length) localStorage.setItem('vr2.imported', '1');
  } catch { /* a locked-down browser is not a reason to crash the deck */ }
}

const flush = (() => {
  const write = () => {
    try {
      if (DB.hist.length > 120) DB.hist.length = 120;
      localStorage.setItem(KEY, JSON.stringify(DB));
    } catch { /* quota / private mode */ }
  };
  const lazy = debounce(write, 260);
  return {
    save: lazy,
    now: write,
    attach() {
      addEventListener('pagehide', write);
      addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') write(); });
    },
  };
})();

export const save = () => flush.save();
export const saveNow = () => flush.now();

export const totalPlays = () => Object.values(DB.plays).reduce((a, b) => a + (b || 0), 0);
export const touchedCount = () => Object.keys(DB.plays).filter((id) => DB.plays[id] > 0).length;
export const cleanCount = () => Object.keys(DB.clean).length;
export const isFav = (id) => DB.favs.includes(id);
export const spins = (id) => DB.plays[id] || 0;

export function bumpPlay(id) {
  DB.plays[id] = (DB.plays[id] || 0) + 1;
  DB.last = id;
  DB.hist.unshift({ id, at: Date.now() });
  save();
}

export function toggleFav(id) {
  const at = DB.favs.indexOf(id);
  if (at >= 0) DB.favs.splice(at, 1);
  else DB.favs.unshift(id);
  save();
  return at < 0;
}

export function markClean(id) {
  if (DB.clean[id]) return false;
  DB.clean[id] = 1;
  save();
  return true;
}

export function addSeconds(s) {
  if (!Number.isFinite(s) || s <= 0) return;
  DB.secs += s;
  save();
}

export const getTrack = (id) => byId(id);
export const allTracks = () => index();
