// void records 2 :: static sanity check
// node tools/check.mjs
// parses every module, checks that every export something imports actually
// exists, and that every id app.js reaches for is in vr2.html.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { dirname, join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
let fails = 0;
const fail = (msg) => { fails++; console.log('✗ ' + msg); };
const pass = (msg) => console.log('✓ ' + msg);

const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const p = join(dir, name);
  return statSync(p).isDirectory() ? walk(p) : [p];
});

const jsFiles = [
  ...walk(join(root, 'src')),
  ...walk(join(root, 'tools')).filter((f) => f.endsWith('.mjs')),
  join(root, 'sw.js'),
  join(root, 'worker', 'media-worker.js'),
].filter((f) => f.endsWith('.js') || f.endsWith('.mjs'));

// 1. syntax
for (const file of jsFiles) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (err) {
    fail(`${relative(root, file)} — ${String(err.stderr || err.message).split('\n')[0]}`);
  }
}
if (!fails) pass(`${jsFiles.length} files parse`);

// 1b. a collapsed file still parses - everything after the first // becomes a
// comment and the checker stays green. that happened once during a bulk sed.
for (const file of jsFiles) {
  const txt = readFileSync(file, 'utf8');
  if (txt.length > 400 && !txt.includes('\n')) fail(`${relative(root, file)} has no line breaks — file got collapsed`);
}


// 2. imports resolve + named exports exist
const exportCache = new Map();
function exportsOf(file) {
  if (exportCache.has(file)) return exportCache.get(file);
  let txt = '';
  try { txt = readFileSync(file, 'utf8'); } catch { return null; }
  const names = new Set();
  for (const m of txt.matchAll(/export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z0-9_$]+)/g)) names.add(m[1]);
  for (const m of txt.matchAll(/export\s*\{([^}]+)\}/g)) {
    for (const part of m[1].split(',')) {
      const bits = part.trim().split(/\s+as\s+/);
      const name = (bits[1] || bits[0] || '').trim();
      if (name) names.add(name);
    }
  }
  if (/export\s+default/.test(txt)) names.add('default');
  exportCache.set(file, names);
  return names;
}

let importFails = 0;
for (const file of jsFiles) {
  const txt = readFileSync(file, 'utf8');
  for (const m of txt.matchAll(/import\s+(?:([\w$]+)\s*,\s*)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)) {
    const spec = m[3];
    if (!spec.startsWith('.')) continue;
    const target = resolve(dirname(file), spec);
    if (!existsSync(target)) { fail(`${relative(root, file)} imports missing ${spec}`); importFails++; continue; }
    const have = exportsOf(target);
    for (const part of m[2].split(',')) {
      const name = part.trim().split(/\s+as\s+/)[0].trim();
      if (!name) continue;
      if (have && !have.has(name)) { fail(`${relative(root, file)} imports {${name}} from ${spec} — not exported`); importFails++; }
    }
  }
  for (const m of txt.matchAll(/import\s+([\w$]+)\s+from\s*['"](\.[^'"]+)['"]/g)) {
    const target = resolve(dirname(file), m[2]);
    if (!existsSync(target)) { fail(`${relative(root, file)} imports missing ${m[2]}`); importFails++; }
  }
}
if (!importFails) pass('every import resolves to a real export');

// 3. element ids
const html = readFileSync(join(root, 'vr2.html'), 'utf8');
const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
const selectorsFromHtml = new Set([...html.matchAll(/\bclass="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/).filter(Boolean)).map((c) => '.' + c));

let idFails = 0;
for (const file of walk(join(root, 'src'))) {
  if (!file.endsWith('.js')) continue;
  const txt = readFileSync(file, 'utf8');
  for (const m of txt.matchAll(/[#$]\('#([A-Za-z0-9_-]+)'\)/g)) {
    if (!ids.has(m[1])) { fail(`${relative(root, file)} looks for #${m[1]} — not in vr2.html`); idFails++; }
  }
  for (const m of txt.matchAll(/getElementById\('([A-Za-z0-9_-]+)'\)/g)) {
    if (!ids.has(m[1])) { fail(`${relative(root, file)} getElementById('${m[1]}') — not in vr2.html`); idFails++; }
  }
}
if (!idFails) pass('every #id reference exists in the markup');

// 4. data files
try {
  const shelf = JSON.parse(readFileSync(join(root, 'data', 'tracks.json'), 'utf8'));
  const dupes = new Set();
  const seen = new Set();
  for (const t of shelf.tracks) {
    if (seen.has(t.id)) dupes.add(t.id);
    seen.add(t.id);
  }
  if (dupes.size) fail(`${dupes.size} duplicate track ids: ${[...dupes].slice(0, 5).join(', ')}`);
  else pass(`${shelf.tracks.length} tracks · no duplicate ids`);
  const bad = shelf.tracks.filter((t) => !t.id || !t.f || !t.n);
  if (bad.length) fail(`${bad.length} tracks missing id/file/name`);
} catch (err) {
  fail('data/tracks.json — ' + err.message);
}

// 4b. folders: real ids, no track in two folders, sane shape
try {
  const fo = JSON.parse(readFileSync(join(root, 'data', 'folders.json'), 'utf8'));
  const trackIds = new Set(JSON.parse(readFileSync(join(root, 'data', 'tracks.json'), 'utf8')).tracks.map((t) => t.id));
  const seen = new Set();
  const fids = new Set();
  const errs = [];
  for (const f of fo.folders || []) {
    if (!f.id || !f.name || !Array.isArray(f.tracks) || f.tracks.length < 2) errs.push(`${f.id || '?'}: bad shape`);
    if (fids.has(f.id)) errs.push(`duplicate folder id ${f.id}`);
    fids.add(f.id);
    for (const t of f.tracks || []) {
      if (!trackIds.has(t)) errs.push(`${f.id}: unknown track ${t}`);
      if (seen.has(t)) errs.push(`track ${t} in two folders`);
      seen.add(t);
    }
  }
  if (errs.length) fail('folders: ' + errs.slice(0, 3).join('; '));
  else pass(`folders: ${fo.folders.length} folders, ${seen.size} tracks grouped`);
} catch (err) {
  fail('data/folders.json — ' + err.message);
}

// 5. assets the markup points at
for (const m of html.matchAll(/(?:src|href)="((?!https?:|#|data:)[^"]+)"/g)) {
  const ref = m[1].split('?')[0];
  if (!existsSync(join(root, ref))) fail(`vr2.html references ${ref} — not on disk`);
}

// 6. css class coverage is a warning, not a failure
const css = readFileSync(join(root, 'style.css'), 'utf8');
const missingClasses = [...selectorsFromHtml].filter((c) => !css.includes(c));
if (missingClasses.length) console.log(`! ${missingClasses.length} markup classes have no css rule: ${missingClasses.slice(0, 8).join(', ')}`);

// 7. the service worker shell must be files that exist, or offline mode 404s
try {
  const swTxt = readFileSync(join(root, 'sw.js'), 'utf8');
  const shellBlock = /const SHELL = \[([\s\S]*?)\];/.exec(swTxt);
  const shell = shellBlock ? [...shellBlock[1].matchAll(/'([^']+)'/g)].map((m) => m[1]) : [];
  const missing = shell.filter((p) => p !== './' && !existsSync(join(root, p)));
  if (missing.length) fail(`sw.js caches missing files: ${missing.join(', ')}`);
  else pass(`service worker shell · ${shell.length} entries on disk`);
} catch (err) {
  fail('sw.js — ' + err.message);
}

// 8. calling a function that was never imported. this is the bug that shipped:
//    updateLyrics() was used, never imported, and only threw when a panel opened.
const GLOBALS = new Set(`window document navigator location history screen performance console
  fetch setTimeout clearTimeout setInterval clearInterval requestAnimationFrame cancelAnimationFrame
  queueMicrotask structuredClone addEventListener removeEventListener dispatchEvent matchMedia getComputedStyle
  alert confirm prompt open close postMessage scrollTo scrollBy focus blur
  Object Array String Number Boolean Math JSON Date RegExp Error TypeError RangeError Promise Map Set WeakMap WeakSet
  Symbol Proxy Reflect BigInt Intl URL URLSearchParams URLPattern
  Float32Array Uint8Array Uint8ClampedArray Int8Array Int16Array Uint16Array Int32Array Uint32Array Float64Array
  Audio AudioContext webkitAudioContext OfflineAudioContext Image AudioBuffer
  Response Request Headers FormData Blob File FileReader AbortController AbortSignal DOMException
  Event CustomEvent KeyboardEvent MouseEvent PointerEvent WheelEvent TouchEvent DragEvent
  MutationObserver ResizeObserver IntersectionObserver Notification MediaMetadata
  localStorage sessionStorage indexedDB caches crypto isSecureContext
  parseInt parseFloat isNaN isFinite encodeURIComponent decodeURIComponent
  devicePixelRatio innerWidth innerHeight deviceMemory
  if for while switch catch return typeof new delete void await yield function class do else try throw case break continue
  super this import export const let var of in instanceof`.split(/\s+/).filter(Boolean));

let callFails = 0;
const scrub = (txt) => txt
  .replace(/\/\*[\s\S]*?\*\//g, ' ')
  .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1 ')
  .replace(/`(?:\\[\s\S]|[^`\\])*`/g, '``')
  .replace(/'(?:\\[\s\S]|[^'\\\n])*'/g, "''")
  .replace(/"(?:\\[\s\S]|[^"\\\n])*"/g, '""');

for (const file of walk(join(root, 'src'))) {
  if (!file.endsWith('.js')) continue;
  const raw = readFileSync(file, 'utf8');
  const txt = scrub(raw);
  const declared = new Set([...raw.matchAll(/(?:^|\n)\s*(?:export\s+)?(?:async\s+)?(?:function|class)\s+([A-Za-z0-9_$]+)/g)].map((m) => m[1]));
  // object-literal and class method definitions:  name(args) {
  for (const m of raw.matchAll(/(?:^|\n)\s*(?:async\s+)?(?:\*\s*)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/g)) declared.add(m[1]);
  for (const m of raw.matchAll(/(?:^|\n)\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z0-9_$]+)/g)) declared.add(m[1]);
  for (const m of raw.matchAll(/import\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop().trim();
      if (name) declared.add(name);
    }
  }
  for (const m of raw.matchAll(/import\s+([\w$]+)\s*(?:,|from)/g)) declared.add(m[1]);
  // every kind of parameter list: arrows, function declarations, methods
  const addParams = (list) => {
    for (const part of String(list).split(',')) {
      const name = part.trim().replace(/^\.\.\./, '').split(/[=:]/)[0].trim();
      if (/^[A-Za-z_$][\w$]*$/.test(name)) declared.add(name);
    }
  };
  for (const m of raw.matchAll(/(?:^|[^\w$.])([A-Za-z_$][\w$]*)\s*=>/g)) declared.add(m[1]);
  for (const m of raw.matchAll(/\(([^()]*(?:\([^()]*\)[^()]*)*)\)\s*=>/g)) addParams(m[1]);
  for (const m of raw.matchAll(/function\s*[A-Za-z0-9_$]*\s*\(([^)]*)\)/g)) addParams(m[1]);
  for (const m of raw.matchAll(/(?:^|\n)\s*(?:async\s+)?(?:\*\s*)?[A-Za-z_$][\w$]*\s*\(([^)]*)\)\s*\{/g)) addParams(m[1]);
  for (const m of raw.matchAll(/(?:^|\n)\s*(?:get|set)\s+([A-Za-z_$][\w$]*)\s*\(/g)) declared.add(m[1]);
  for (const m of raw.matchAll(/\bcatch\s*\(([^)]*)\)/g)) addParams(m[1]);
  for (const m of raw.matchAll(/\b(?:const|let|var)\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/[=:]/).pop().trim();
      if (/^[A-Za-z_$][\w$]*$/.test(name)) declared.add(name);
    }
  }
  for (const m of txt.matchAll(/(?:^|[^.\w$])([A-Za-z_$][\w$]*)\s*\(/g)) {
    const name = m[1];
    if (GLOBALS.has(name) || declared.has(name)) continue;
    fail(`${relative(root, file)} calls ${name}() — never imported or declared`);
    callFails++;
  }
}
if (!callFails) pass('no calls to undefined functions');

console.log(fails ? `\n${fails} problem${fails === 1 ? '' : 's'}` : '\nall clear');
process.exit(fails ? 1 : 0);
