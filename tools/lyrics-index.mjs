// void records 2 :: build data/lyrics-index.json
//
//   node tools/lyrics-index.mjs            # fill in whatever is missing
//   node tools/lyrics-index.mjs --limit 20 # taste test
//   node tools/lyrics-index.mjs --rebuild  # ignore the cache
//
// the shelf needs to know which records have words without asking lrclib 503
// times on every page load. so this walks the shelf once, writes a small map of
// { file: { p, s, w } } and the app reads that. the panel still does a live
// lookup, this is only for the filters and the badge.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const args = process.argv.slice(2);
const flag = (n) => args.includes('--' + n);
const value = (n, d) => {
  const i = args.indexOf('--' + n);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};

const CACHE = join(here, '.lyrics-cache.json');
const OUT = join(root, 'data', 'lyrics-index.json');
const CONC = Math.max(1, Number(value('jobs', 3)));
const LIMIT = Number(value('limit', 0)) || Infinity;

const shelf = JSON.parse(readFileSync(join(root, 'data', 'tracks.json'), 'utf8')).tracks || [];
const cache = !flag('rebuild') && existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, 'utf8')) : {};

const tidy = (s) => String(s || '').replace(/\s*[([][^)\]]*[)\]]\s*/g, ' ').replace(/\s+/g, ' ').trim();
const splitName = (name) => {
  const clean = tidy(name);
  const at = clean.indexOf(' - ');
  return at > 0 ? { artist: clean.slice(0, at).trim(), title: clean.slice(at + 3).trim() } : { artist: '', title: clean };
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function search(url, tries = 3) {
  for (let attempt = 0; attempt < tries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    try {
      const res = await fetch(url, { signal: ctrl.signal, headers: { accept: 'application/json' } });
      if (res.status === 429) { clearTimeout(timer); await sleep(1500 * (attempt + 1)); continue; }
      if (!res.ok) { clearTimeout(timer); return []; }
      const json = await res.json();
      clearTimeout(timer);
      return Array.isArray(json) ? json : [];
    } catch {
      clearTimeout(timer);
      await sleep(600 * (attempt + 1));
    }
  }
  return [];
}

const score = (h) => (h.hasWordSync && h.lyricsfile ? 8 : 0) + (h.syncedLyrics ? 4 : 0) + (h.plainLyrics ? 2 : 0) + (h.instrumental ? 0 : 1);

async function flagsFor(track) {
  const { artist, title } = splitName(track.n);
  const urls = [];
  if (artist && title) urls.push(`https://lrclib.net/api/search?track_name=${encodeURIComponent(title)}&artist_name=${encodeURIComponent(artist)}`);
  urls.push(`https://lrclib.net/api/search?q=${encodeURIComponent(tidy(track.n))}`);
  if (title && title !== tidy(track.n)) urls.push(`https://lrclib.net/api/search?q=${encodeURIComponent(title)}`);

  for (const url of urls) {
    const list = await search(url);
    if (!list.length) continue;
    const best = list.slice().sort((a, b) => score(b) - score(a))[0];
    const words = !!(best.hasWordSync && best.lyricsfile);
    const synced = !!best.syncedLyrics;
    const plain = !!best.plainLyrics;
    if (words || synced || plain) return { p: plain || synced || words, s: synced || words, w: words };
  }
  return null;
}

const todo = shelf.filter((t) => !(t.f in cache)).slice(0, LIMIT === Infinity ? undefined : LIMIT);
console.log(`${shelf.length} records · ${shelf.length - Object.keys(cache).length} unasked · ${todo.length} in this run · ${CONC} at a time`);

let done = 0;
let hits = 0;
const started = Date.now();

async function worker(queue) {
  while (queue.length) {
    const track = queue.shift();
    const flags = await flagsFor(track);
    cache[track.f] = flags;
    done++;
    if (flags) hits++;
    if (done % 10 === 0) {
      const per = (Date.now() - started) / done;
      const left = queue.length;
      console.log(`  ${done}/${todo.length} · ${hits} with words · ~${Math.round((per * left) / 1000)}s left`);
      writeFileSync(CACHE, JSON.stringify(cache, null, 0));
    }
    await sleep(120);
  }
}

await Promise.all(Array.from({ length: CONC }, () => worker(todo)));
writeFileSync(CACHE, JSON.stringify(cache, null, 0));

const index = {};
for (const [file, flags] of Object.entries(cache)) if (flags) index[file] = flags;
writeFileSync(OUT, JSON.stringify(index, null, 0));

const total = Object.keys(index).length;
const w = Object.values(index).filter((f) => f.w).length;
const s = Object.values(index).filter((f) => f.s && !f.w).length;
const p = Object.values(index).filter((f) => f.p && !f.s).length;
console.log(`wrote data/lyrics-index.json · ${total} with words (${w} word-synced, ${s} synced, ${p} plain only)`);
