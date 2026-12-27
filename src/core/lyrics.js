// void records 2 :: lyrics
//
// lrclib is free and has no key. three shapes come back, best first:
//   word-synced  per-word timings (a small yaml-ish "lyricsfile")
//   synced       lrc, one timestamp per line
//   plain        a wall of text, nothing to sync
//
// everything is cached locally, misses included, so a track is looked up once.
// clicking a line seeks to it. clicking a word seeks to that word.
import { $, el, safeParse } from '../core/util.js';
import { emit } from '../core/bus.js';
import { nowPlaying, seek, player } from '../audio/player.js';
import { DB, save } from '../core/state.js';
import { lyricsFlags, lyricId } from '../core/config.js';

const CACHE_KEY = 'vr2.lyr';
const MAX_CACHE = 60;

const PRESETS = {
  'friday.mp3': {
    head: 'Windows96 — Landscaping',
    plain: '[instrumental]\n\nfrom the album "Reflections" (2017), track 12.\npure vaporwave — no vocals, nothing to sing along to.\n\n(lrclib thinks you meant "Landscaping" by Shordie.\nlrclib is wrong.)',
  },
  'the_furnace.mp3': {
    head: 'the furnace',
    plain: '[instrumental]\n\nno vocals on this one — just fire and metal.\npure instrumental, nothing to sing along to.\n\n(lrclib thinks you meant "FURNACE" by Delaire the Liar.\nlrclib is wrong.)',
  },
  'm13-kPd7TagSE8o.webm': {
    head: 'minecraft vs. roblox — cam steady',
    plain: '[no lyrics shown]\n\nthe rap battle has words. plenty of them.\nlrclib has words too — just not these ones.\n\n(lrclib matched it to some other battle entirely.\nlrclib is wrong.)',
  },
  'm14-Q1RzfXrLTE0.webm': {
    head: 'bootloader — minekart',
    plain: '[no lyrics shown]\n\na payphone parody about linux. it does have lyrics.\nlrclib has lyrics too — for a completely different song.\n\n(lrclib thinks a bootloader is apparently a love story.\nlrclib is wrong.)',
  },
  'vestige.mp3': {
    head: 'vestige',
    plain: '[no lyrics shown]\n\nthis one has no lyrics.\nlrclib delivered a whole word-synced set anyway,\ncomplete with a confident little artist credit.\n\n(lrclib matched it to "VESTIGE" by Alexander Vox.\nlrclib is wrong. this is not that vestige.)',
  },
  'lord-x-what-could-it-be.webm': {
    head: 'Lord X - What Could It Be (Churgney Gurgney)',
    synced: "[00:33.38] Tectonic tribulations\n[00:35.62] Sickness that sweeps the nations\n[00:37.79] Beyond these tiny things just\n[00:39.63] Somethin' tells me this is deeper\n[00:41.82] Our minds are special forces\n[00:43.78] Body bags that cover corpses\n[00:46.29] Let it make some sense to me that\n[00:47.80] There's a reason I couldn't keep her\n[00:50.01] I couldn't see, I couldn't've seen it!\n[00:54.22] There's nothin' left, but I can't just leave her be, no!\n[00:58.42] You cast your sight on dreams to ferry 'fore you count all your coins\n[01:02.61] Others will comfort saying they've seen hell and back\u2014 Oh really?\n[01:06.89] Well in this game of glee, turns out the losers made their own ways\n[01:11.37] I should've stopped before I started, and thought\u2014 \"How silly!\"\n[01:16.47] What could it be?\n[01:18.44] What could it be?\n[01:20.42] I just can't take it anymore! (I couldn't see)\n[01:23.87] Played off the fundamentals\n[01:25.72] For in the moment we must\n[01:27.82] But it's inconsequential\n[01:29.94] The norm is not for both of us\n[01:31.94] She thinks it's for the better\n[01:34.12] But I still know how she lies\n[01:36.15] When past apocalypse she'd\n[01:37.99] Spread her falsehood from the other side\n[01:40.33] And since our part\n[01:42.16] It's eaten my heart, girl\n[01:44.56] Where's all the fun, when I\n[01:46.30] Tear their bods apart, now!\n[01:48.83] You throw discretion out the window when you try to be kind\n[01:53.06] But once they leave your zone you're sittin' in the cold \u2014\n[01:56.07] It's chilling!\n[01:57.06] You ponder, pining what may happen, or who could be the next\n[02:01.16] I should've stopped before I started, and thought\u2014 \"How silly!\"\n[02:06.40] What could it be?\n[02:08.47] What could it be?\n[02:10.24] I just can't take it anymore!\n[02:14.30] But I gotta\n[02:16.17] But I gotta\n[02:30.25] You cast your sight on dreams to ferry 'fore you count all your coins\n[02:34.62] Others will comfort saying they've seen hell and back\u2014 Oh really?\n[02:38.51] Well in this game of glee, turns out the losers still made the choice\n[02:42.45] I should've stopped before I started, and thought\u2014 \"How silly!\"\n[02:46.71] I knew myself well 'fore this flower took to me for tending\n[02:50.77] So what's the point with just the blood for watering \u2014 So teary!\n[02:54.92] But still it wilts away, and of the two, it's wiltin' slowly\n[02:59.56] I stand here dead and done, and I have to ask: What's killin' me?\n[03:04.59] What could it be?\n[03:06.59] What could it be?\n[03:09.07] I couldn't see\n[03:11.40] Or was it me\n[03:13.63] Who cut us free?\n[03:15.61] What could it be?\n[03:18.32] I just can't take it anymore\n[03:25.59]",
  },
};

let cache = safeParse(localStorage.getItem(CACHE_KEY), {});
const inflight = new Map();

let lines = [];        // [{ t, e, text, words }]
let lineEls = [];
let wordEls = [];      // per line: array of spans, or null
let currentIdx = -1;
let currentWord = -1;
let lastT = -1;
let body = null;
let stateNode = null;
let offsetLabel = null;
let kind = 'none';     // word | synced | plain | none

function saveCache() {
  const keys = Object.keys(cache);
  if (keys.length > MAX_CACHE) {
    for (const k of keys.slice(0, keys.length - MAX_CACHE)) delete cache[k];
  }
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch { /* full */ }
}

function tidy(name) {
  return String(name || '')
    .replace(/\s*[([][^)\]]*[)\]]\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitName(name) {
  const clean = tidy(name);
  const at = clean.indexOf(' - ');
  if (at > 0) return { artist: clean.slice(0, at).trim(), title: clean.slice(at + 3).trim() };
  return { artist: '', title: clean };
}

/* ------------------------------------------------------------------ parsers */
function parseLrc(text) {
  const out = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const stamps = raw.match(/\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/g);
    if (!stamps) continue;
    const line = raw.replace(/\[[^\]]*\]/g, '').trim();
    if (!line) continue;
    for (const s of stamps) {
      const m = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/.exec(s);
      if (!m) continue;
      const ms = m[3] ? Number(m[3].padEnd(3, '0')) : 0;
      out.push({ t: Number(m[1]) * 60 + Number(m[2]) + ms / 1000, e: 0, text: line, words: null });
    }
  }
  out.sort((a, b) => a.t - b.t);
  for (let i = 0; i < out.length; i++) out[i].e = i + 1 < out.length ? out[i + 1].t : out[i].t + 6;
  return out;
}

// lrclib's word-synced file is yaml-ish: lines with text/start_ms/end_ms, then a
// words: list of text + start_ms. no yaml parser needed, just indentation.
const unquote = (v) => String(v).trim().replace(/^(['"])([\s\S]*)\1$/, '$2');

function parseWordLines(txt) {
  if (!txt) return [];
  const out = [];
  let cur = null;
  let inWords = false;
  for (const raw of String(txt).split(/\r?\n/)) {
    const line = raw.replace(/\t/g, '  ');
    if (/^\s*lines:/.test(line) || /^\s*metadata:/.test(line)) continue;

    // a line entry is "- text:" with the dash flush left. it always starts a
    // fresh line and closes any words block we were in.
    const lt = /^-\s+text:\s*(.+)$/.exec(line);
    if (lt) {
      cur = { t: 0, e: 0, text: unquote(lt[1]), words: [] };
      out.push(cur);
      inWords = false;
      continue;
    }
    if (!cur) continue;

    if (/^\s*words:\s*$/.test(line)) { inWords = true; continue; }

    const sm = /^\s+start_ms:\s*(\d+)/.exec(line);
    const em = /^\s+end_ms:\s*(\d+)/.exec(line);

    if (!inWords) {
      if (sm) cur.t = Number(sm[1]) / 1000;
      else if (em) cur.e = Number(em[1]) / 1000;
      continue;
    }

    // inside a words block, a word is "- text:" with an indented dash
    const wt = /^\s+-\s+text:\s*(.+)$/.exec(line);
    if (wt) { cur.words.push({ t: 0, e: 0, text: unquote(wt[1]) }); continue; }
    if (sm && cur.words.length) cur.words[cur.words.length - 1].t = Number(sm[1]) / 1000;
    else if (em && cur.words.length) cur.words[cur.words.length - 1].e = Number(em[1]) / 1000;
  }
  for (const line of out) {
    for (let i = 0; i < line.words.length; i++) {
      line.words[i].e = i + 1 < line.words.length ? line.words[i + 1].t : (line.e || line.t + 4);
    }
    if (!line.e) line.e = line.t + 4;
  }
  return out.filter((l) => l.words.length && isFinite(l.t));
}

/* ------------------------------------------------------------------- lookup */
function score(hit) {
  let s = 0;
  if (hit.hasWordSync && hit.lyricsfile) s += 8;
  if (hit.syncedLyrics) s += 4;
  if (hit.plainLyrics) s += 2;
  if (!hit.instrumental) s += 1;
  return s;
}

// turn one lrclib hit into our lyric result (word > synced > plain)
function fromHit(best, fallbackArtist, fallbackTitle) {
  if (!best) return null;
  const head = `${best.artistName || fallbackArtist || 'unknown'} — ${best.trackName || fallbackTitle || ''}`;
  const wordLines = parseWordLines(best.lyricsfile);
  if (wordLines.length) return { kind: 'word', lines: wordLines, plain: '', note: `word-synced via lrclib · ${head}` };
  const synced = parseLrc(best.syncedLyrics || '');
  if (synced.length) return { kind: 'synced', lines: synced, plain: '', note: `synced via lrclib · ${head}` };
  if (best.plainLyrics) return { kind: 'plain', lines: [], plain: best.plainLyrics, note: `words via lrclib · ${head}` };
  return null;
}

async function fetchById(id) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  try {
    const res = await fetch(`https://lrclib.net/api/get/${id}`, { signal: ctrl.signal, headers: { accept: 'application/json' } });
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; } finally { clearTimeout(timer); }
}

async function lookup(track) {
  const { artist, title } = splitName(track.n);

  // 1. the exact curated id from vr1 — the right lyrics, zero guessing.
  const id = lyricId(track.f);
  if (id) {
    const got = fromHit(await fetchById(id), artist, title);
    if (got) return got;
  }

  // 2. no id (or it failed) — fall back to fuzzy search.
  const tries = [];
  if (artist && title) tries.push(`https://lrclib.net/api/search?track_name=${encodeURIComponent(title)}&artist_name=${encodeURIComponent(artist)}`);
  tries.push(`https://lrclib.net/api/search?q=${encodeURIComponent(tidy(track.n))}`);
  if (title && title !== tidy(track.n)) tries.push(`https://lrclib.net/api/search?q=${encodeURIComponent(title)}`);

  for (const url of tries) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    try {
      const res = await fetch(url, { signal: ctrl.signal, headers: { accept: 'application/json' } });
      if (!res.ok) continue;
      const list = await res.json();
      if (!Array.isArray(list) || !list.length) continue;

      const ranked = list.slice().sort((a, b) => score(b) - score(a));
      for (const best of ranked) {
        const got = fromHit(best, artist, title);
        if (got) return got;
      }
    } catch { /* next candidate */ } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

// older builds cached lines under `synced` / `word` instead of `lines`, so a
// persisted entry can arrive in the old shape. fold both into the current one.
function normalize(res) {
  if (!res || typeof res !== 'object') return res;
  if (Array.isArray(res.lines)) return res;
  const lines = res.word || res.synced || res.words;
  if (Array.isArray(lines)) {
    return { kind: res.word ? 'word' : 'synced', lines, plain: res.plain || '', note: res.note || '' };
  }
  return res;
}

export async function getLyrics(track) {
  if (!track) return null;
  const preset = PRESETS[track.f];
  if (preset) {
    if (preset.synced) {
      const lines = parseLrc(preset.synced);
      if (lines.length) return { kind: 'synced', lines, plain: preset.plain || '', note: preset.head, preset: true };
    }
    return { kind: 'plain', lines: [], plain: preset.plain || '', note: preset.head, preset: true };
  }

  const cached = cache[track.f];
  if (cached) return cached.none ? null : normalize(cached);

  if (inflight.has(track.f)) return inflight.get(track.f);
  const job = lookup(track).then((res) => {
    cache[track.f] = res || { none: true };
    saveCache();
    inflight.delete(track.f);
    return res;
  }).catch(() => {
    inflight.delete(track.f);
    return null;
  });
  inflight.set(track.f, job);
  return job;
}

/* ------------------------------------------------------------------- render */
export function initLyrics() {
  body = $('#lyricsBody');
  stateNode = $('#lyrState');
}

export function showLyricsState(text) {
  // the panel markup is rebuilt on open, so never trust a cached node
  if (!stateNode || !stateNode.isConnected) stateNode = document.getElementById('lyrState');
  if (stateNode) stateNode.textContent = text;
  const hint = document.getElementById('lyrHint');
  if (hint) {
    hint.textContent = text === 'word synced' ? 'word synced'
      : text === 'synced' ? 'synced'
      : text === 'plain' ? 'words'
      : text === 'instrumental' ? 'inst'
      : '–';
  }
}

export function clearLyrics(note) {
  lines = [];
  lineEls = [];
  wordEls = [];
  currentIdx = -1;
  currentWord = -1;
  kind = 'none';
  if (!body) return;
  body.textContent = '';
  body.appendChild(el('p', { class: 'empty', text: note || 'no words on the shelf for this one.' }));
}

const offset = () => {
  const global = Number(DB.settings.lyOffset) || 0;
  if (global !== 0) return global;
  const t = nowPlaying();
  const o = t && Number.isFinite(Number(t.o)) ? Number(t.o) : 0;
  return o;
};

function jump(seconds) {
  const a = player.audio;
  if (!a || !Number.isFinite(a.duration) || !Number.isFinite(seconds)) return;
  seek(Math.max(0, seconds - offset() + 0.04));
}

function toolButton(label, title, on) {
  const b = el('button', { class: 'lyTool' + (on ? ' isOn' : ''), type: 'button', text: label, title: title || '' });
  return b;
}

function renderTools() {
  const bar = el('div', { class: 'lyTools' });

  const follow = toolButton(DB.settings.lyFollow === false ? 'free scroll' : 'follow', 'keep the current line centred', DB.settings.lyFollow !== false);
  follow.addEventListener('click', () => {
    DB.settings.lyFollow = DB.settings.lyFollow === false;
    save();
    follow.textContent = DB.settings.lyFollow === false ? 'free scroll' : 'follow';
    follow.classList.toggle('isOn', DB.settings.lyFollow !== false);
    currentIdx = -1;
  });

  const linger = toolButton(DB.settings.lyLinger === false ? 'no linger' : 'linger', 'keep the last sung word lit after its line', DB.settings.lyLinger !== false);
  linger.addEventListener('click', () => {
    DB.settings.lyLinger = DB.settings.lyLinger === false;
    save();
    linger.textContent = DB.settings.lyLinger === false ? 'no linger' : 'linger';
    linger.classList.toggle('isOn', DB.settings.lyLinger !== false);
    if (DB.settings.lyLinger === false) {
      for (const span of body.querySelectorAll('.lyWord.linger')) span.classList.remove('linger');
    }
  });

  const copy = toolButton('copy', 'copy the words to the clipboard');
  copy.addEventListener('click', () => {
    const text = lines.length ? lines.map((l) => l.text).join('\n') : (body.querySelector('.lyPlain')?.textContent || '');
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).catch(() => {});
  });

  bar.append(follow, linger, copy);

  // offset only makes sense when there is something to line up
  if (lines.length) {
    const wrap = el('label', { class: 'lyOffset' });
    wrap.appendChild(el('span', { text: 'offset' }));
    const range = el('input', { class: 'range', type: 'range', min: '-5000', max: '5000', step: '100', value: String(Math.round(offset() * 1000)), 'aria-label': 'lyric offset' });
    offsetLabel = el('span', { class: 'lyOffsetVal', text: (offset() >= 0 ? '+' : '') + offset().toFixed(1) + 's' });
    range.addEventListener('input', () => {
      DB.settings.lyOffset = Number(range.value) / 1000;
      save();
      offsetLabel.textContent = (offset() >= 0 ? '+' : '') + offset().toFixed(1) + 's';
      currentIdx = -1;
      currentWord = -1;
    });
    wrap.append(range, offsetLabel);
    bar.appendChild(wrap);
  }

  return bar;
}

export async function renderLyrics(track, { keepPosition = false } = {}) {
  body = $('#lyricsBody');
  if (!body) return;
  if (!track) { clearLyrics('put a record on and the words show up here if the shelf has them.'); showLyricsState('no words'); return; }

  const head = $('#lyrTrack');
  if (head) head.textContent = track.n;

  if (!keepPosition) clearLyrics('looking for words…');
  showLyricsState('searching');

  const data = await getLyrics(track);
  // the track may have changed while the lookup was in flight
  const now = nowPlaying();
  if (now && now.id !== track.id) return;

  clearLyrics('');
  body.textContent = '';

  if (!data) {
    clearLyrics('lrclib has nothing for this one. instrumental, unreleased, or just too weird for the database.');
    showLyricsState('no words');
    return;
  }

  // settle the shape before drawing the toolbar, so it knows whether to show
  // the offset slider (only useful when there are timed lines to line up).
  lines = data.lines || [];
  kind = lines.length ? (data.kind || 'synced') : 'plain';
  lineEls = [];
  wordEls = [];
  currentIdx = -1;
  currentWord = -1;

  body.appendChild(renderTools());

  if (!lines.length) {
    // no timed lines (plain text, or a sync that parsed to nothing)
    if (data.plain) {
      body.appendChild(el('div', { class: 'lyPlain', text: data.plain }));
      if (data.note) body.appendChild(el('div', { class: 'lyNote', text: data.note }));
      showLyricsState(/instrumental/i.test(data.plain) ? 'instrumental' : 'plain');
    } else {
      clearLyrics('the words are all out of time on this one.');
      showLyricsState('no words');
    }
    return;
  }

  const frag = document.createDocumentFragment();
  lines.forEach((line, i) => {
    const row = el('div', { class: 'lyLine', dataset: { i: String(i) }, role: 'button', tabindex: '0' });
    row.addEventListener('click', (ev) => {
      if (ev.target?.classList?.contains('lyWord')) return; // the word handles its own jump
      jump(line.t);
    });
    row.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); jump(line.t); } });

    if (line.words?.length) {
      const spans = [];
      for (const w of line.words) {
        const span = el('span', { class: 'lyWord', text: w.text || '\u00a0' });
        span.addEventListener('click', (ev) => {
          ev.stopPropagation();
          jump(w.t);
        });
        row.appendChild(span);
        spans.push(span);
      }
      wordEls.push(spans);
    } else {
      row.textContent = line.text || '\u00a0';
      wordEls.push(null);
    }
    lineEls.push(row);
    frag.appendChild(row);
  });
  body.appendChild(frag);
  if (data.note) body.appendChild(el('div', { class: 'lyNote', text: data.note }));

  showLyricsState(kind === 'word' ? 'word synced' : 'synced');
  paint(player.audio?.currentTime || 0, true);
}

/* ---------------------------------------------------------------- karaoke */
function paint(time, force = false) {
  if (!lines.length || !body) return;
  const t = time + offset();
  // seeks and stalls move time by more than a frame ever would
  const jumped = lastT >= 0 && Math.abs(t - lastT) > 0.6;
  lastT = t;

  let idx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].t <= t + 0.12) idx = i; else break;
  }

  if (force || jumped || idx !== currentIdx) {
    // the line we just left: every word that started gets to linger, no skips
    if (currentIdx >= 0 && currentIdx !== idx) {
      const prevRow = lineEls[currentIdx];
      const prevWords = wordEls[currentIdx];
      const keep = DB.settings.lyLinger !== false;
      if (prevWords) {
        const ws = lines[currentIdx].words || [];
        for (let i = 0; i < prevWords.length; i++) {
          prevWords[i].classList.remove('now');
          prevWords[i].classList.toggle('linger', !!(keep && ws[i] && ws[i].t <= t));
        }
      }
      if (prevRow) prevRow.classList.remove('now');
    }

    // jumping backwards: wipe stale linger marks ahead of the playhead
    if (idx < currentIdx) {
      for (let li = Math.max(0, idx); li < lineEls.length; li++) {
        const arr = wordEls[li];
        if (arr) for (const span of arr) span.classList.remove('linger', 'now');
      }
    }

    currentIdx = idx;
    currentWord = -1;

    const row = lineEls[idx];
    if (row) {
      row.classList.add('now');
      if (DB.settings.lyFollow !== false) {
        const top = row.offsetTop - body.clientHeight / 2 + row.offsetHeight / 2;
        body.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
      }
      emit('karaoke');
    }
  }

  if (idx < 0) return;
  const words = lines[idx].words;
  if (!words?.length) return;

  let wi = -1;
  for (let i = 0; i < words.length; i++) {
    if (words[i].t <= t + 0.06) wi = i; else break;
  }
  if (wi === currentWord && !force && !jumped) return;

  const arr = wordEls[idx];
  if (!arr) return;
  // paint the whole line from time: skipped words still linger, seeks repaint clean
  const keep = DB.settings.lyLinger !== false;
  for (let i = 0; i < arr.length; i++) {
    arr[i].classList.toggle('now', i === wi);
    arr[i].classList.toggle('linger', keep && i < wi);
  }
  currentWord = wi;
}

export function updateLyrics(time, playing) {
  if (!lines.length) return;
  paint(Number(time) || 0);
}

export const hasSynced = () => lines.length > 0;
export const lyricsKind = () => kind;

/* --------------------------------------------------------------- shelf hook */
// true when the shelf index says lrclib has something for this file
export function hasWords(file) {
  const flags = lyricsFlags(file);
  return !!(PRESETS[file] || (flags && (flags.p || flags.s || flags.w)));
}

export function wordsKind(file) {
  const preset = PRESETS[file];
  if (preset) return preset.synced ? 'synced' : 'plain';
  const flags = lyricsFlags(file);
  if (!flags) return 'none';
  if (flags.w) return 'word';
  if (flags.s) return 'synced';
  if (flags.p) return 'plain';
  return 'none';
}
