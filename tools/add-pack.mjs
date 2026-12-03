// add-pack — register a downloaded music pack into data/tracks.json + updates.json
// usage: node tools/add-pack.mjs <meta.txt> <packNumber> [groups.json]
// meta.txt lines: videoId|title|channel|ext   (from yt-dlp --print-to-file)
// groups.json: { "tag name": ["VIDEOID", ...] } — extra tags for matching videos
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const metaPath = process.argv[2];
const pack = process.argv[3];
if (!metaPath || !pack) {
  console.error('usage: node tools/add-pack.mjs <meta.txt> <packNumber>');
  process.exit(1);
}

// sub-tag sets: video ids that belong to a named sub-group inside the pack
const SINISTER_MIND = new Set([
  'JGPACQ_WJtA', 'koqEUOha4S0', 'j4aUG5jR65o', 'rJIimrOX2jM', 'BzGYITSbVCo',
  'i-nNbhhd0DA', 'bouOA-WjS7o', 'TlKCz7UPsyc', 'z19-3BcFlZg', '7wqFtDgQ52o'
]);

// titles we choose ourselves (nameless videos etc)
const TITLES = {
  Bbndg5jgeCI: 'pizza'
};

const tracksPath = path.join(root, 'data', 'tracks.json');
const updatesPath = path.join(root, 'data', 'updates.json');
const data = JSON.parse(fs.readFileSync(tracksPath, 'utf8'));
const have = new Set(data.tracks.map((t) => t.f));

// optional groups: { "tag": [videoIds] } -> matching videos get those tags too
const groups = {};
if (process.argv[4]) {
  const raw = JSON.parse(fs.readFileSync(process.argv[4], 'utf8'));
  for (const [tag, ids] of Object.entries(raw)) {
    for (const id of ids) {
      (groups[id.toUpperCase()] ||= []).push(tag);
    }
  }
}

const lines = fs.readFileSync(metaPath, 'utf8').split(/\r?\n/).filter(Boolean);
let added = 0;
for (const line of lines) {
  // id|_title|title...|channel|ext — title and channel can contain | so parse from both ends
  const parts = line.split('|');
  if (parts.length < 4) continue;
  const vid = parts[0];
  const ext = parts[parts.length - 1].trim();
  const channel = parts[parts.length - 2].trim();
  const title = parts.slice(2, parts.length - 2).join('|').trim();
  if (!vid || !ext) continue;
  const f = `m${pack}-${vid}.${ext}`;
  if (have.has(f)) { console.log('skip (exists):', f); continue; }

  const clean = (v) => (v && v !== 'NA' ? v.trim() : '');
  const name = (TITLES[vid] || clean(title) || clean(channel) || vid).toLowerCase().trim();
  const tags = [];
  if (SINISTER_MIND.has(vid)) tags.push('sinister mind', 'sinistermind');
  if (groups[vid.toUpperCase()]) tags.push(...groups[vid.toUpperCase()]);
  if (clean(channel)) tags.push(channel.toLowerCase().trim());
  tags.push(`m${pack}`, `pack ${pack}`, `music pack ${pack}`);

  data.tracks.push({
    id: `m${pack}-${vid}`.toLowerCase(),
    f,
    n: name,
    a: [...new Set(tags)],
    k: ext,
    p: `pack ${pack}`,
    vid: 1
  });
  added++;
  console.log('added:', f, '—', name);
}

data.count = data.tracks.length;
data.generated = new Date().toISOString();
fs.writeFileSync(tracksPath, JSON.stringify(data));

// updates.json entry
const updates = JSON.parse(fs.readFileSync(updatesPath, 'utf8'));
updates.entries.push({
  date: new Date().toISOString().slice(0, 10),
  type: 'tracks',
  title: `music pack ${pack} lands`,
  notes: [
    `${added} new video records on the shelf — the whole ${pack === '13' ? 'pack 13 drop' : 'pack ' + pack}, the Sinister Mind parody set and the loose ones.`,
    'tagged and searchable in the shelf like everything else.'
  ]
});
fs.writeFileSync(updatesPath, JSON.stringify(updates, null, 1));

console.log(`\n${added} tracks registered (manifest now ${data.count})`);
