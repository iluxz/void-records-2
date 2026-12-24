// scan tracks.json for clusters that belong in a folder:
//   1. normalized-name dupes (parentheticals/remix words stripped)
//   2. id-prefix families (sinister-01..17, badthings-*, gf-*)
// prints candidates for curation into data/folders.json
import { readFileSync } from 'node:fs';

const shelf = JSON.parse(readFileSync(new URL('../data/tracks.json', import.meta.url), 'utf8'));
const tracks = shelf.tracks;

const norm = (n) => n
  .toLowerCase()
  .replace(/\([^)]*\)/g, ' ')
  .replace(/\[[^\]]*\]/g, ' ')
  .replace(/\b(remix|rmx|flip|bootleg|rework|re-work|edit|slowed|reverb|extended|full version|original|free|lyrics|1 hour|theme|ost)\b/g, ' ')
  .replace(/[^a-z0-9]+/g, ' ')
  .trim();

// 1. same normalized name -> true duplicate/remix groups
const byName = new Map();
for (const t of tracks) {
  const k = norm(t.n);
  if (!k) continue;
  if (!byName.has(k)) byName.set(k, []);
  byName.get(k).push(t);
}
console.log('=== normalized-name clusters (>1) ===');
let dupCount = 0;
for (const [k, v] of [...byName].sort((a, b) => b[1].length - a[1].length)) {
  if (v.length < 2) continue;
  dupCount++;
  console.log(`  "${k}" (${v.length})`);
  for (const t of v) console.log(`     ${t.id.padEnd(34)} | ${t.n}`);
}
if (!dupCount) console.log('  (none)');

// 2. id-prefix families (>=3 members)
const byStem = new Map();
for (const t of tracks) {
  const m = t.id.match(/^(.+?)-\d+$/);
  if (!m) continue;
  if (!byStem.has(m[1])) byStem.set(m[1], []);
  byStem.get(m[1]).push(t);
}
console.log('\n=== id-prefix families (>=3) ===');
for (const [k, v] of [...byStem].sort((a, b) => b[1].length - a[1].length)) {
  if (v.length < 3) continue;
  console.log(`  ${k}-* (${v.length})`);
}

// 3. shared distinctive alias (>=3 share an alias that is not a tag word)
const TAGS = new Set(['ost', 'synced', 'pack 12', 'music pack 12', 'pack 14', 'music pack 14',
  'pack 15', 'music pack 15', 'm12', 'm14', 'm15', 'bonus track']);
const byAlias = new Map();
for (const t of tracks) {
  for (const a of t.a || []) {
    const k = a.toLowerCase();
    if (TAGS.has(k) || k.length < 4) continue;
    if (!byAlias.has(k)) byAlias.set(k, []);
    byAlias.get(k).push(t);
  }
}
console.log('\n=== shared-alias clusters (>=4, alias not a tag) ===');
for (const [k, v] of [...byAlias].sort((a, b) => b[1].length - a[1].length)) {
  if (v.length < 4) continue;
  console.log(`  "${k}" (${v.length}): ${v.slice(0, 6).map((t) => t.id).join(', ')}${v.length > 6 ? ', ...' : ''}`);
}
