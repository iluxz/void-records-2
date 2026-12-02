// void records 2 :: pull curated lyrics data from vr1 (void records) into vr2.
//   node tools/import-vr1-lyrics.mjs
// vr1 hand-picked exact lrclib IDs (LYR_IDS) + have-lyrics flags (LYR_META).
// using the exact ID means vr2 fetches the RIGHT lyrics instead of fuzzy-searching
// lrclib and grabbing a wrong song (the "fake furnace" bug).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const VR1 = 'D:/Cube/void-records/player.js';

const src = readFileSync(VR1, 'utf8');

// grab `var NAME={...}` with balanced braces and eval the object literal
function grab(name) {
  const re = new RegExp('var\\s+' + name + '\\s*=\\s*', 'm');
  const m = re.exec(src);
  if (!m) return null;
  let i = m.index + m[0].length;
  const start = i;
  let depth = 0;
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) { i++; break; } }
  }
  const lit = src.slice(start, i);
  return eval('(' + lit + ')');
}

const META = grab('LYR_META') || {};
const IDS = grab('LYR_IDS') || {};

console.log('vr1 LYR_META entries:', Object.keys(META).length);
console.log('vr1 LYR_IDS  entries:', Object.keys(IDS).length);

// 1. lyric-ids.json = exact lrclib id per track file
const idsPath = join(root, 'data', 'lyric-ids.json');
writeFileSync(idsPath, JSON.stringify(IDS, null, 0));
console.log('wrote data/lyric-ids.json', Object.keys(IDS).length);

// 2. merge LYR_META flags into lyrics-index.json (don't clobber existing)
const idxPath = join(root, 'data', 'lyrics-index.json');
let idx = {};
try { idx = JSON.parse(readFileSync(idxPath, 'utf8')); } catch { /* fresh */ }
let added = 0;
for (const [f, flags] of Object.entries(META)) {
  if (!idx[f]) added++;
  idx[f] = { p: !!(flags && flags.p), s: !!(flags && flags.s), w: !!(flags && flags.w) };
}
writeFileSync(idxPath, JSON.stringify(idx, null, 0));
console.log('merged LYR_META into lyrics-index.json ->', Object.keys(idx).length, `(+${added} new)`);

// sanity: how many tracks.json files match a known id/meta key
const shelf = JSON.parse(readFileSync(join(root, 'data', 'tracks.json'), 'utf8')).tracks || [];
const files = new Set(shelf.map((t) => t.f));
const idHits = Object.keys(IDS).filter((f) => files.has(f)).length;
const metaHits = Object.keys(META).filter((f) => files.has(f)).length;
console.log(`shelf matches: ${idHits}/${Object.keys(IDS).length} ids, ${metaHits}/${Object.keys(META).length} meta`);
