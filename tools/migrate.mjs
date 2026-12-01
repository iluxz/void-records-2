#!/usr/bin/env node
// void records 2 :: migration
// reads the v1 shelf (tracks.js + updates.js) and emits clean json for v2.
// run: node tools/migrate.mjs [--src D:\Cube\void-records]

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';

const args = process.argv.slice(2);
const srcArg = args.indexOf('--src');
const SRC = srcArg >= 0 ? args[srcArg + 1] : 'D:/Cube/void-records';
const OUT = path.resolve(import.meta.dirname, '..', 'data');

function sliceArray(text, decl) {
  const at = text.indexOf(decl);
  if (at < 0) throw new Error('declaration not found: ' + decl);
  const start = text.indexOf('[', at);
  let depth = 0, inStr = null, esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === inStr) inStr = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { inStr = c; continue; }
    if (c === '[') depth++;
    else if (c === ']') { depth--; if (depth === 0) return text.slice(start + 1, i); }
  }
  throw new Error('unbalanced array');
}

const slug = (s) =>
  s.toLowerCase().replace(/\.[a-z0-9]+$/, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'track';

function packOf(aliases) {
  for (const a of aliases) {
    let m = /^m(\d+(?:\.\d+)?)$/.exec(a) || /^(?:music )?pack (\d+(?:\.\d+)?)$/.exec(a);
    if (m) return 'pack ' + m[1];
  }
  return null;
}

// ---------------------------------------------------------------- tracks
const tracksSrc = fs.readFileSync(path.join(SRC, 'tracks.js'), 'utf8');
const trackList = vm.runInNewContext('[' + sliceArray(tracksSrc, 'TRACKS') + ']');

const seen = new Set();
const tracks = trackList.map((t, i) => {
  const f = String(t.f || '');
  const ext = (f.match(/\.([a-z0-9]+)$/i) || [])[1] || 'bin';
  let id = slug(f);
  while (seen.has(id)) id = id + '-' + (i + 1);
  seen.add(id);
  const aliases = (t.a || []).filter((x) => typeof x === 'string');
  return {
    id,
    f,
    n: String(t.n || f),
    a: aliases,
    k: ext.toLowerCase(),
    p: packOf(aliases),
    vid: ext === 'webm' || ext === 'mp4' ? 1 : 0,
  };
});

// ---------------------------------------------------------------- patch log
const updSrc = fs.readFileSync(path.join(SRC, 'updates.js'), 'utf8');
const patchLog = vm.runInNewContext('[' + sliceArray(updSrc, 'PATCH_LOG') + ']');

// ---------------------------------------------------------------- write
fs.mkdirSync(OUT, { recursive: true });

const seeded = 0;
const manifest = {
  version: 2,
  source: 'void-records v1',
  generated: new Date().toISOString(),
  count: tracks.length,
  tracks,
};
fs.writeFileSync(path.join(OUT, 'tracks.json'), JSON.stringify(manifest));

fs.writeFileSync(
  path.join(OUT, 'updates.json'),
  JSON.stringify({ version: 2, entries: patchLog.map((e) => ({ date: e.date, type: e.type, title: e.title, notes: e.notes || [] })) }, null, 1)
);

const packs = {};
for (const t of tracks) if (t.p) packs[t.p] = (packs[t.p] || 0) + 1;

const hash = crypto.createHash('sha256').update(JSON.stringify(tracks)).digest('hex').slice(0, 12);

console.log('tracks      :', tracks.length);
console.log('packs       :', Object.keys(packs).length, JSON.stringify(packs));
console.log('video-ish   :', tracks.filter((t) => t.vid).length);
console.log('log entries :', patchLog.length);
console.log('shelf hash  :', hash);
console.log('wrote       :', path.join(OUT, 'tracks.json'), '(' + (fs.statSync(path.join(OUT, 'tracks.json')).size / 1024).toFixed(1) + ' KB)');
