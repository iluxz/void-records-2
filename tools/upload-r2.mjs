// void records 2 :: upload the shelf to r2
//
//   node tools/upload-r2.mjs --dry
//   node tools/upload-r2.mjs
//   node tools/upload-r2.mjs --only-missing
//   node tools/upload-r2.mjs --verify
//
// every file in data/tracks.json is pushed to the bucket with the right
// content type. progress is kept in tools/.uploaded.json so a crashed run can
// resume instead of re-sending 4.6 gb.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes('--' + name);
const value = (name, fallback) => {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const BUCKET = value('bucket', 'void-records-media');
const SOURCE = resolve(value('source', 'D:\\Cube\\void-records\\tracks'));
const WORKER = value('worker', '');
const CONCURRENCY = Number(value('jobs', Math.max(2, Math.min(6, availableParallelism() - 2))));
const PROGRESS = join(here, '.uploaded.json');

const MIME = {
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg',
  flac: 'audio/flac', m4a: 'audio/mp4', mp4: 'video/mp4', webm: 'video/webm',
  mov: 'video/quicktime',
};

const shelf = JSON.parse(readFileSync(join(root, 'data', 'tracks.json'), 'utf8'));
const tracks = shelf.tracks || [];
const done = existsSync(PROGRESS) ? new Set(JSON.parse(readFileSync(PROGRESS, 'utf8'))) : new Set();

const queue = tracks.filter((t) => {
  if (flag('only-missing') && done.has(t.f)) return false;
  if (flag('only-missing') && existsSync(join(PROGRESS.replace('.uploaded.json', '.verified.json')))) {
    const verified = new Set(JSON.parse(readFileSync(PROGRESS.replace('.uploaded.json', '.verified.json'), 'utf8')));
    if (verified.has(t.f)) return false;
  }
  return true;
});

if (!queue.length) {
  console.log('nothing to do - the shelf is already up there.');
  process.exit(0);
}

if (flag('dry')) {
  let bytes = 0;
  let missing = 0;
  for (const t of queue) {
    const p = join(SOURCE, t.f);
    if (!existsSync(p)) { console.log('missing on disk:', t.f); missing++; continue; }
    bytes += statSync(p).size;
  }
  console.log(`${queue.length} files · ${(bytes / 1073741824).toFixed(2)} GB · ${missing} missing locally`);
  console.log(`source ${SOURCE}`);
  console.log(`target ${BUCKET}/tracks/<file>`);
  process.exit(0);
}

if (flag('verify')) {
  if (!WORKER) { console.error('--verify needs --worker https://...workers.dev'); process.exit(1); }
  const verifiedPath = join(here, '.verified.json');
  const verified = existsSync(verifiedPath) ? new Set(JSON.parse(readFileSync(verifiedPath, 'utf8'))) : new Set();
  let bad = 0;
  for (const t of tracks) {
    const res = await fetch(`${WORKER.replace(/\/+$/, '')}/tracks/${encodeURIComponent(t.f)}`, { method: 'HEAD' });
    const size = Number(res.headers.get('content-length') || 0);
    const local = existsSync(join(SOURCE, t.f)) ? statSync(join(SOURCE, t.f)).size : -1;
    if (!res.ok || (local >= 0 && size !== local)) {
      bad++;
      console.log('bad:', t.f, res.status, size, 'vs', local);
    } else {
      verified.add(t.f);
    }
  }
  writeFileSync(verifiedPath, JSON.stringify([...verified], null, 0));
  console.log(`verified ${verified.size}/${tracks.length} · ${bad} mismatched`);
  process.exit(bad ? 1 : 0);
}

const run = (t) => new Promise((res) => {
  const local = join(SOURCE, t.f);
  if (!existsSync(local)) { res({ ok: false, reason: 'missing locally', file: t.f }); return; }
  const type = MIME[(t.k || '').toLowerCase()] || 'application/octet-stream';
  const key = `${BUCKET}/tracks/${t.f}`;
  const child = spawn('wrangler', ['r2', 'object', 'put', key, '--file', local, '--content-type', type, '--remote'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: true,
  });
  let err = '';
  child.stdout.on('data', () => {});
  child.stderr.on('data', (b) => { err += b.toString(); });
  child.on('close', (code) => {
    if (code === 0) {
      done.add(t.f);
      writeFileSync(PROGRESS, JSON.stringify([...done], null, 0));
      res({ ok: true, file: t.f });
    } else {
      res({ ok: false, reason: err.trim().split('\n').slice(-2).join(' ') || 'exit ' + code, file: t.f });
    }
  });
});

let index = 0;
let ok = 0;
const failures = [];
const started = Date.now();

async function worker(id) {
  while (index < queue.length) {
    const t = queue[index++];
    const r = await run(t);
    if (r.ok) {
      ok++;
      if (ok % 10 === 0 || ok === queue.length) {
        const pct = Math.round(((ok + failures.length) / queue.length) * 100);
        const mins = ((Date.now() - started) / 60000).toFixed(1);
        console.log(`${pct}% · ${ok + failures.length}/${queue.length} · ${mins}m · ${r.file}`);
      }
    } else {
      failures.push(r);
      console.log('fail:', r.file, '—', r.reason);
    }
  }
}

console.log(`uploading ${queue.length} files with ${CONCURRENCY} jobs`);
await Promise.all(Array.from({ length: CONCURRENCY }, (_, i) => worker(i)));
console.log(`done · ${ok} uploaded · ${failures.length} failed`);
if (failures.length) {
  console.log('\nrerun with --only-missing to retry just those.');
  process.exit(1);
}
