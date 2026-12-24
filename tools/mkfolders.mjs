// mkfolders.mjs — regenerate data/folders.json from curation rules.
// tracks.json stays a flat list (migrate.mjs keeps working); folders group
// it at render time. run: node tools/mkfolders.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const shelf = JSON.parse(readFileSync(new URL('../data/tracks.json', import.meta.url), 'utf8'));
const ids = new Set(shelf.tracks.map((t) => t.id));

// explicit duplicate/remix groups (from tools/scan_clusters.mjs output)
const explicit = [
  { id: 'remix-little-cat-feet', name: 'remix of on little cat feet',
    tracks: ['little-cat-feet', 'oneshot-trap'] },
  { id: 'remix-deep-blue', name: 'deep blue (2 versions)',
    tracks: ['deepblue', 'm4-zigtew8jot4'] },
  { id: 'remix-ubuntu', name: 'if you see me use ubuntu (2 versions)',
    tracks: ['m3-if-you-see-me-use-ubuntu', 'm4-5vsyzvvbxlq'] },
  { id: 'remix-split-emote', name: 'split emote - forsaken (2 versions)',
    tracks: ['m7-u2dcczdopfq', 'm7-j1zw9jxxkgi'] },
  { id: 'remix-men-depression', name: 'men - depression (2 versions)',
    tracks: ['m11-cnydpmpwmhu', 'm11-jv19xcgolxw'] },
  { id: 'remix-come-home', name: 'you can always come home (2 versions)',
    tracks: ['m14-nthqoph7cau', 'm14-xn8zyrvjxne'] },
  { id: 'remix-before-story', name: 'before the story (2 versions)',
    tracks: ['m14-_0pfokry5tu', 'm14-ymd1bzw0cds'] },
  { id: 'remix-berdly', name: 'berdly (2 versions)',
    tracks: ['m14-2s8i1h-wnzc', 'm14-lvqi13hwb00'] },
  { id: 'remix-whole-server', name: 'whole server against you (4 versions)',
    tracks: ['m3-whole-server-against-you', 'm35-whole-server-against-you-unalt',
             'm35-whole-server-against-you-old', 'm10-9-7wsxycjc0'] },
  { id: 'remix-bang-bang', name: 'bang bang bang (4 versions)',
    tracks: ['m3-bang-bang-bang-memes', 'bang-bang-bang-silly-funk',
             'bang-bang-bang-chainsaw-man', 'bang-bang-bang-lilyappa-remix'] },
  { id: 'series-tally', name: 'tally hall / miracle musical',
    tracks: ['tally-rulerofeverything', 'tally-zirconium', 'tally-bananaman',
             'tally-ampersand', 'mind-electric', 'murders-miracle', 'the-bidding'] },
  { id: 'series-hskunx', name: 'horror skunx',
    tracks: ['hskunx-heyitsme', 'hskunx-lordverity'] },
];

// id-prefix families (long series that never got a pack)
const prefixRules = [
  { id: 'series-badthings', name: 'bad things (ost)', prefix: 'badthings-' },
  { id: 'series-sinister', name: 'sinister minds', prefix: 'sinister-' },
  { id: 'series-gf', name: 'grim fandango (ost)', prefix: 'gf-' },
  { id: 'series-gd', name: 'geometry dash (ost)', prefix: 'gd-' },
];

// alias/title clusters — these games' tracks rarely name the game in the
// title (ultrakill!), so match on the alias list too. substring, case-insensitive.
// memes runs LAST so every remix/series folder claims its tracks first.
const aliasRules = [
  { id: 'series-ultrakill', name: 'ultrakill (ost)', needle: 'ultrakill' },
  { id: 'series-wapp', name: 'work at a pizza place (ost)', needle: 'wapp' },
  { id: 'series-cory', name: 'cory in the house (ost)', needle: 'cory' },
  // toby fox is the union signal: undertale tracks are tagged 'undertale',
  // deltarune ones 'deltarune', and plenty carry only 'toby fox'
  { id: 'series-utdr', name: 'undertale / deltarune (ost)', needles: ['undertale', 'deltarune', 'toby fox'] },
  { id: 'series-memes', name: 'memes', needles: ['meme', 'mashup', 'parody', 'remix'] },
];

const folders = [];
const claimed = new Set();
let problems = 0;

for (const f of explicit) {
  const bad = f.tracks.filter((t) => !ids.has(t));
  if (bad.length) { console.error(`FAIL ${f.id}: unknown track(s) ${bad.join(', ')}`); problems++; continue; }
  const clash = f.tracks.filter((t) => claimed.has(t));
  if (clash.length) { console.error(`FAIL ${f.id}: already claimed ${clash.join(', ')}`); problems++; continue; }
  f.tracks.forEach((t) => claimed.add(t));
  folders.push({ id: f.id, name: f.name, tracks: f.tracks });
}

for (const r of prefixRules) {
  const members = shelf.tracks.filter((t) => t.id.startsWith(r.prefix)).map((t) => t.id);
  const clash = members.filter((t) => claimed.has(t));
  if (clash.length) { console.error(`FAIL ${r.id}: already claimed ${clash.join(', ')}`); problems++; continue; }
  if (members.length < 2) { console.error(`FAIL ${r.id}: only ${members.length} member(s)`); problems++; continue; }
  members.forEach((t) => claimed.add(t));
  folders.push({ id: r.id, name: r.name, tracks: members });
}

for (const r of aliasRules) {
  const needles = (r.needles || [r.needle]).map((n) => n.toLowerCase());
  const hits = shelf.tracks.filter((t) => {
    const hay = (t.n + ' ' + (t.a || []).join(' ')).toLowerCase();
    return needles.some((n) => hay.includes(n));
  });
  // skip anything an earlier rule already claimed (e.g. the ubuntu parody
  // sitting in pack 4) — alias clusters are big, overlap is expected
  const members = hits.filter((t) => !claimed.has(t.id)).map((t) => t.id);
  if (members.length < 2) { console.error(`FAIL ${r.id}: only ${members.length} new member(s)`); problems++; continue; }
  members.forEach((t) => claimed.add(t));
  folders.push({ id: r.id, name: r.name, tracks: members });
}

if (problems) { console.error(`${problems} problem(s), not writing`); process.exit(1); }

const out = { version: 1, folders };
writeFileSync(new URL('../data/folders.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');
console.log(`folders.json written: ${folders.length} folders, ${claimed.size} tracks grouped`);
for (const f of folders) console.log(`  ${f.id.padEnd(22)} ${f.tracks.length.toString().padStart(3)}  ${f.name}`);
