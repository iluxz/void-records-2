// void records 2 :: 02 / shelf
import { $, $$, debounce, el, fmtTime } from '../core/util.js';
import { DB, isFav, save, toggleFav } from '../core/state.js';
import { load, durationOf, nowPlaying } from '../audio/player.js';
import { emit } from '../core/bus.js';
import { wordsKind, hasWords } from '../core/lyrics.js';

const FILTERS = [
  ['all', 'all'],
  ['starred', 'starred'],
  ['played', 'played'],
  ['unplayed', 'unplayed'],
  ['videos', 'video'],
  ['audio', 'audio'],
  ['lyrics', 'lyrics'],
  ['synced', 'synced'],
  ['wordSync', 'word synced'],
];

const state = {
  filter: 'all',
  sort: 'shelf',
  q: '',
  tracks: [],
  folders: [],
  folderOf: new Map(), // track id -> folder def
  rows: null,
  empty: null,
  count: null,
};

export function initShelf({ tracks, folders }) {
  state.tracks = tracks;
  state.folders = folders || [];
  state.folderOf = new Map();
  for (const f of state.folders) {
    for (const id of f.tracks) state.folderOf.set(id, f);
  }
  state.rows = $('#rows');
  state.empty = $('#shelfEmpty');
  state.count = $('#shelfCount');
  renderFilters();
  renderShelf();

  // both the top search and the shelf search drive the same query
  const runSearch = (val) => {
    state.q = val.trim().toLowerCase();
    renderShelf();
    // keep the two boxes in sync
    const a = $('#search'), b = $('#shelfSearch');
    if (a && a.value !== val) a.value = val;
    if (b && b.value !== val) b.value = val;
  };
  const wire = (sel) => {
    const el = $(sel);
    if (!el) return;
    const run = debounce(() => runSearch(el.value), 300);
    el.addEventListener('input', run);
  };
  wire('#search');
  wire('#shelfSearch');

  const sort = $('#sort');
  if (sort) {
    sort.value = state.sort;
    sort.addEventListener('change', () => {
      state.sort = sort.value;
      renderShelf();
      if (state.sort === 'recent') emit('sortRecent');
    });
  }

  state.rows?.addEventListener('click', onRowClick);

  const nav = document.querySelector('.navItem[data-view="shelf"] .navCount');
  if (nav) nav.textContent = String(tracks.length);
}

function renderFilters() {
  const host = $('#filters');
  if (!host) return;
  host.textContent = '';
  for (const [id, label] of FILTERS) {
    const b = el('button', { class: 'chipBtn' + (state.filter === id ? ' isOn' : ''), type: 'button', text: label });
    b.addEventListener('click', () => {
      state.filter = id;
      renderFilters();
      renderShelf();
    });
    host.appendChild(b);
  }
}

function passes(t) {
  if (state.q) {
    const hay = (t.n + ' ' + t.f + ' ' + (t.a || []).join(' ')).toLowerCase();
    if (!hay.includes(state.q)) return false;
  }
  switch (state.filter) {
    case 'starred': return isFav(t.id);
    case 'played': return (DB.plays[t.id] || 0) > 0;
    case 'unplayed': return !(DB.plays[t.id] || 0);
    case 'videos': return !!t.vid;
    case 'audio': return !t.vid;
    case 'lyrics': return hasWords(t.f);
    case 'synced': {
      const k = wordsKind(t.f);
      return k === 'synced' || k === 'word';
    }
    case 'wordSync': return wordsKind(t.f) === 'word';
    default: return true;
  }
}

function sortList(list) {
  const out = list.map((t, i) => ({ t, i }));
  switch (state.sort) {
    case 'az': out.sort((a, b) => a.t.n.localeCompare(b.t.n)); break;
    case 'za': out.sort((a, b) => b.t.n.localeCompare(a.t.n)); break;
    case 'spins': out.sort((a, b) => (DB.plays[b.t.id] || 0) - (DB.plays[a.t.id] || 0) || a.t.n.localeCompare(b.t.n)); break;
    case 'recent': {
      const rank = new Map();
      DB.hist.forEach((h, i) => { if (!rank.has(h.id)) rank.set(h.id, i); });
      out.sort((a, b) => (rank.get(a.t.id) ?? 1e9) - (rank.get(b.t.id) ?? 1e9));
      break;
    }
    case 'pack': out.sort((a, b) => (a.t.p || 'zzz').localeCompare(b.t.p || 'zzz') || a.t.n.localeCompare(b.t.n)); break;
    default: break;
  }
  return out.map((x) => x.t);
}

export function renderShelf() {
  if (!state.rows) return;
  const list = sortList(state.tracks.filter(passes));
  const frag = document.createDocumentFragment();
  const current = nowPlaying();
  let num = 0;

  const makeRow = (t, inFolder) => {
    const plays = DB.plays[t.id] || 0;
    const dur = durationOf(t);
    num++;
    return el('div', {
      class: 'row' + (inFolder ? ' inFolder' : '') + (current && current.id === t.id ? ' isOn' : ''),
      dataset: { id: t.id },
      role: 'button',
      tabindex: '0',
      title: t.f,
    }, [
      el('span', { class: 'rowNum', text: String(num).padStart(3, '0') }),
      el('span', { class: 'rowName' }, [document.createTextNode(t.n), t.vid ? el('span', { class: 'rowVid', text: 'VID' }) : null]),
      el('span', { class: 'rowPack' + (t.p ? ' has' : ''), text: t.p || '—' }),
      el('span', { class: 'rowWords', text: (t.a || []).slice(0, 3).join(' · ') || '—' }),
      el('span', { class: 'rowSpins' + (plays ? ' has' : ''), text: plays ? String(plays) : '·' }),
      el('span', { class: 'rowLen', text: dur ? fmtTime(dur) : '—' }),
      el('button', {
        class: 'rowStar' + (isFav(t.id) ? ' isOn' : ''),
        type: 'button',
        'aria-label': isFav(t.id) ? 'unstar' : 'star',
        dataset: { star: t.id },
        text: isFav(t.id) ? '★' : '☆',
      }),
    ]);
  };

  // render rows — browser handles virtualization via content-visibility.
  // folder blocks land where their first member sorts; members follow in
  // sort order; later members don't re-emit.
  const emitted = new Set();
  for (const t of list) {
    const f = state.folderOf.get(t.id);
    if (!f) { frag.appendChild(makeRow(t)); continue; }
    if (emitted.has(f.id)) continue;
    emitted.add(f.id);

    const members = list.filter((x) => state.folderOf.get(x.id) === f);
    let spins = 0;
    let dur = 0;
    for (const m of members) { spins += DB.plays[m.id] || 0; dur += durationOf(m) || 0; }

    // open = persisted, OR searching (matches must be visible),
    // OR holds the record that's playing (current is never hidden)
    const open = !!DB.foldersOpen[f.id] || !!state.q ||
      !!(current && members.some((m) => m.id === current.id));

    const head = el('div', {
      class: 'row folderHead',
      dataset: { folder: f.id },
      role: 'button',
      tabindex: '0',
      title: f.name,
    }, [
      el('span', { class: 'rowNum foldChev' }, [
        el('span', { class: 'chevClosed', text: '📁' }),
        el('span', { class: 'chevOpen', text: '📂' }),
      ]),
      el('span', { class: 'rowName' }, [
        document.createTextNode(f.name),
        el('span', { class: 'rowVid', text: 'FOLDER' }),
      ]),
      el('span', { class: 'rowPack has', text: members.length + (members.length === 1 ? ' record' : ' records') }),
      el('span', { class: 'rowWords', text: '—' }),
      el('span', { class: 'rowSpins' + (spins ? ' has' : ''), text: spins ? String(spins) : '·' }),
      el('span', { class: 'rowLen', text: dur ? fmtTime(dur) : '—' }),
      el('span', {}),
    ]);

    const body = el('div', { class: 'folderBody' }, members.map((m) => makeRow(m, true)));
    if (open) body.style.maxHeight = 'none';

    frag.appendChild(el('div', {
      class: 'folder' + (open ? ' open' : ''),
      dataset: { fid: f.id },
    }, [head, body]));
  }

  state.rows.textContent = '';
  state.rows.appendChild(frag);
  if (state.empty) state.empty.hidden = list.length > 0;
  if (state.count) state.count.textContent = `${list.length} / ${state.tracks.length}`;
  state._renderedList = list;
}

// open/close with animation: measure scrollHeight, transition max-height,
// persist to DB.foldersOpen. no re-render — the rows are already in the DOM.
function toggleFolder(wrap) {
  if (!wrap) return;
  const body = wrap.querySelector('.folderBody');
  if (!body) return;
  const fid = wrap.dataset.fid;
  const opening = !wrap.classList.contains('open');
  if (opening) {
    wrap.classList.add('open');
    body.style.maxHeight = body.scrollHeight + 'px';
    DB.foldersOpen[fid] = true;
  } else {
    body.style.maxHeight = body.scrollHeight + 'px'; // commit current height
    void body.offsetHeight;                          // so the 0 transition runs
    wrap.classList.remove('open');
    body.style.maxHeight = '0px';
    delete DB.foldersOpen[fid];
  }
  save();
}

function onRowClick(ev) {
  const head = ev.target.closest('.folderHead');
  if (head) {
    ev.stopPropagation();
    toggleFolder(head.closest('.folder'));
    return;
  }
  const star = ev.target.closest('[data-star]');
  if (star) {
    ev.stopPropagation();
    const id = star.dataset.star;
    const on = toggleFav(id);
    star.textContent = on ? '★' : '☆';
    star.classList.toggle('isOn', on);
    star.setAttribute('aria-label', on ? 'unstar' : 'star');
    emit('fav', id);
    emit('favoritesChanged');
    return;
  }
  const row = ev.target.closest('.row');
  if (!row) return;
  const id = row.dataset.id;
  const track = state.tracks.find((t) => t.id === id);
  if (!track) return;
  load(id, { play: true });
}

export function markRowCurrent() {
  const current = nowPlaying();
  if (!state.rows) return;
  for (const row of $$('#rows .row.isOn')) row.classList.remove('isOn');
  if (!current) return;
  const row = state.rows.querySelector(`.row[data-id="${current.id}"]`);
  if (row) {
    // current record sitting in a closed folder → re-render: the render
    // pass opens any folder holding the playing record
    const wrap = row.closest('.folder');
    if (wrap && !wrap.classList.contains('open')) { renderShelf(); return; }
    row.classList.add('isOn');
    const plays = DB.plays[current.id] || 0;
    const cell = row.querySelector('.rowSpins');
    if (cell) { cell.textContent = plays ? String(plays) : '·'; cell.classList.toggle('has', plays > 0); }
  }
}

export function refreshFavorites() {
  if (!state.rows) return;
  for (const star of $$('#rows [data-star]')) {
    const on = isFav(star.dataset.star);
    star.textContent = on ? '★' : '☆';
    star.classList.toggle('isOn', on);
    star.setAttribute('aria-label', on ? 'unstar' : 'star');
  }
  if (state.filter === 'starred') renderShelf();
}

export function refreshLetters() {
  // shelf labels depend on play counts + durations, cheap enough to redo
  renderShelf();
  save();
}
