// void records 2 :: awards
// same ids as v1 so an imported save keeps its trophies.
import { DB, allTracks, cleanCount, save, touchedCount, totalPlays } from './state.js';
import { emit } from './bus.js';

export const AWARDS = [
  { sec: 'THE DECK' },
  { id: 'first_spin', n: 'first spin', d: 'load a track onto the deck. the record is live.', check: () => totalPlays() >= 1 },
  { id: 'spins_10', n: 'needle in a groove', d: '10 spins across the whole shelf.', check: () => totalPlays() >= 10 },
  { id: 'spins_100', n: 'hundred club', d: '100 spins. the shelf knows your name.', check: () => totalPlays() >= 100 },
  { id: 'shelf_all', n: 'the whole shelf', d: 'play every track in the collection at least once.', check: () => allTracks().length > 0 && touchedCount() >= allTracks().length },
  { id: 'clean_shelf', n: 'the right way', d: 'hear every record start to finish - no skipping, no seeking, normal speed, and stay on the tab the whole time. lux demanded this one.', check: () => allTracks().length > 0 && cleanCount() >= allTracks().length },
  { id: 'deep_link', n: 'link in bio', d: 'arrive through a ?track= deep link.' },

  { sec: 'THE KNOBS' },
  { id: 'shuffle_on', n: 'shuffle soul', d: 'turn shuffle on and let the deck pick for you.' },
  { id: 'loop_on', n: 'groundhog day', d: 'turn loop-one on. this track, forever-ish.' },
  { id: 'pitch_extreme', n: 'out of tune', d: 'push the pitch to +12 or -12 semitones.' },
  { id: 'redline', n: 'redline', d: 'volume at 100. neighbors notified.' },
  { id: 'overdrive', n: 'overdrive', d: 'playback speed at 2x. it is not the same song anymore.' },
  { id: 'tone_dark', n: 'late night radio', d: 'tone under 1 kHz - muffled on purpose.' },
  { id: 'crackle_on', n: 'crackle and pop', d: 'vinyl crackle on while a track is playing.' },
  { id: 'sleep_armed', n: 'lights out', d: 'arm the sleep timer - it fades the music out when time is up.' },

  { sec: 'THE WINDOW' },
  { id: 'window_open', n: 'window shopper', d: 'open the record window (lyrics, info, stats...).' },
  { id: 'tab_stats', n: 'on the meter', d: 'open the stats tab.' },
  { id: 'tab_credits', n: 'credits where due', d: 'open the credits tab.' },
  { id: 'karaoke_watch', n: 'karaoke bar', d: 'watch a synced lyric line light up while the music plays.' },
  { id: 'log_end', n: 'read to the end', d: 'flip through the update log all the way to the last entry.' },
  { id: 'tutorial_done', n: 'class dismissed', d: 'finish the tour.' },
  { id: 'install_app', n: 'there is an app for that', d: 'install void records as a desktop app.' },

  { sec: 'THE SHELF' },
  { id: 'fav_first', n: 'star gazer', d: 'favorite your first track.', check: () => DB.favs.length >= 1 },
  { id: 'fav_10', n: 'star material', d: '10 favorites on your shelf.', check: () => DB.favs.length >= 10 },
  { id: 'filter_recent', n: 'time traveler', d: 'sort the shelf by what you played last.' },
  { id: 'local_file', n: 'outsider media', d: 'drag a local audio file onto the deck.' },
  { id: 'havexy_egg', n: 'havexy sighting', d: 'play any havexy track and see who shows up.' },
  { id: 'skeleton_run', n: 'he ran across', d: 'witness the skeleton sprint across the entire screen and vanish. rare. extremely rare.' },
];

export const AWARD_MAP = new Map(AWARDS.filter((a) => a.id).map((a) => [a.id, a]));
export const TOTAL_AWARDS = AWARD_MAP.size;

export const hasAward = (id) => DB.ach.includes(id);

let hook = () => {};
export function onUnlock(fn) { hook = fn; }

export function unlock(id, { quiet = false } = {}) {
  if (!id || !AWARD_MAP.has(id) || hasAward(id)) return false;
  DB.ach.push(id);
  save();
  if (!quiet) {
    hook(AWARD_MAP.get(id));
    emit('award', AWARD_MAP.get(id));
  }
  return true;
}

export function scan() {
  for (const def of AWARDS) {
    if (!def.id || !def.check) continue;
    if (hasAward(def.id)) continue;
    try { if (def.check()) unlock(def.id); } catch { /* keep scanning the rest */ }
  }
}

/** sections with live counts, for the awards pane */
export function sections() {
  const out = [];
  let cur = null;
  for (const def of AWARDS) {
    if (def.sec) { cur = { name: def.sec, items: [] }; out.push(cur); continue; }
    if (!def.id) continue;
    if (!cur) { cur = { name: 'MISC', items: [] }; out.push(cur); }
    cur.items.push(def);
  }
  for (const sec of out) {
    sec.total = sec.items.length;
    sec.got = sec.items.filter((d) => hasAward(d.id)).length;
  }
  return out;
}

export const gotCount = () => DB.ach.filter((id) => AWARD_MAP.has(id)).length;
export const pct = () => Math.round((gotCount() / Math.max(1, TOTAL_AWARDS)) * 100);
