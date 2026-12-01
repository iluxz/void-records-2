// void records 2 :: the record window (lyrics / info / stats / awards / log / credits)
import { $, $$, el, fmtTime } from '../core/util.js';
import { DB, allTracks, cleanCount, totalPlays, touchedCount } from '../core/state.js';
import { mediaUrl } from '../core/config.js';
import { durationOf, nowPlaying, player } from '../audio/player.js';
import { TOTAL_AWARDS, gotCount, hasAward, pct, sections, unlock } from '../core/achievements.js';
import { renderLyrics } from '../core/lyrics.js';
import { emit } from '../core/bus.js';
import { loop } from '../core/loop.js';

let ctx = { config: null, updates: [] };
let open = false;
let tab = 'lyrics';
let awardFilter = 'ALL';

export function initPanels(context) {
  ctx = { ...ctx, ...context };

  $('#panelClose')?.addEventListener('click', closePanel);
  $('#overlay')?.addEventListener('click', (ev) => {
    if (ev.target.id === 'overlay') closePanel();
  });

  for (const t of $$('.tab')) {
    t.addEventListener('click', () => setPanelTab(t.dataset.tab));
  }

  $('#achFilters')?.addEventListener('click', (ev) => {
    const chip = ev.target.closest('[data-af]');
    if (!chip) return;
    awardFilter = chip.dataset.af;
    for (const c of $$('#achFilters .chip')) c.classList.toggle('isOn', c.dataset.af === awardFilter);
    renderAwards();
  });

  // reading to the end of the log is an award. it should require actual scrolling.
  $('.panelBody')?.addEventListener('scroll', (ev) => {
    if (tab !== 'log') return;
    const box = ev.currentTarget;
    if (box.scrollTop + box.clientHeight >= box.scrollHeight - 40) unlock('log_end');
  }, { passive: true });
}

export const isPanelOpen = () => open;
export const panelTab = () => tab;

export function openPanel(which) {
  const overlay = $('#overlay');
  if (!overlay) return;
  overlay.hidden = false;
  open = true;
  unlock('window_open');
  setPanelTab(which || tab);
  emit('panelOpen', tab);
}

export function closePanel() {
  const overlay = $('#overlay');
  if (!overlay) return;
  overlay.hidden = true;
  open = false;
  emit('panelClose', tab);
}

export function setPanelTab(which) {
  if (!which) return;
  tab = which;
  for (const t of $$('.tab')) t.classList.toggle('isOn', t.dataset.tab === tab);
  for (const pane of $$('.pane')) pane.classList.toggle('isOn', pane.dataset.pane === tab);
  $('#panel')?.setAttribute('aria-label', tab + ' panel');

  if (tab === 'lyrics') {
    renderLyrics(nowPlaying());
  } else if (tab === 'info') {
    renderInfo();
  } else if (tab === 'stats') {
    renderStats();
    unlock('tab_stats');
  } else if (tab === 'awards') {
    renderAwards();
  } else if (tab === 'log') {
    renderLog();
  } else if (tab === 'credits') {
    renderCredits();
    unlock('tab_credits');
  }
  emit('panelTab', tab);
}

/* --------------------------------------------------------------------- info */
function renderInfo() {
  const body = $('#infoBody');
  if (!body) return;
  const track = nowPlaying();
  body.textContent = '';
  if (!track) {
    body.appendChild(el('p', { class: 'empty', text: 'nothing on the deck yet.' }));
    return;
  }
  const dur = durationOf(track) || (Number.isFinite(player.audio?.duration) ? player.audio.duration : null);
  const rows = [
    ['record', track.n],
    ['pack', track.p || 'shelf'],
    ['file', track.f],
    ['format', (track.k || '').toUpperCase() + (track.vid ? ' (has video)' : ' (audio only)')],
    ['aliases', (track.a || []).join(', ') || '—'],
    ['length', dur ? fmtTime(dur) : 'unknown until it loads'],
    ['spins', String(DB.plays[track.id] || 0)],
    ['starred', DB.favs.includes(track.id) ? 'yes' : 'no'],
  ];
  for (const [k, v] of rows) {
    body.appendChild(el('dl', { class: 'infoRow' }, [el('dt', { text: k }), el('dd', { text: v })]));
  }

  const url = mediaUrl(ctx.config, track);
  body.appendChild(el('dl', { class: 'infoRow' }, [
    el('dt', { text: 'source' }),
    el('dd', {}, [
      el('a', { href: url, target: '_blank', rel: 'noopener', text: 'open the file' }),
      document.createTextNode('  ·  '),
      el('button', {
        class: 'chipBtn', type: 'button', text: 'copy link',
        onclick: () => {
          navigator.clipboard?.writeText(new URL(url, location.href).href).then(
            () => { const b = body.querySelector('button.chipBtn'); if (b) { b.textContent = 'copied'; setTimeout(() => { b.textContent = 'copy link'; }, 1400); } },
            () => {},
          );
        },
      }),
    ]),
  ]));
  if (track.vid) {
    body.appendChild(el('p', { class: 'lyNote', text: 'video tracks play as audio by default. flip the video toggle on the deck if you want the picture - that is the one thing that costs frames.' }));
  }
}

/* -------------------------------------------------------------------- stats */
function renderStats() {
  const body = $('#statsBody');
  if (!body) return;
  body.textContent = '';
  const minutes = Math.floor(DB.secs / 60);
  const listen = minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m ${Math.floor(DB.secs % 60)}s`;
  const cells = [
    ['records played', String(totalPlays())],
    ['of the shelf', `${touchedCount()} / ${allTracks().length}`],
    ['start to finish', `${cleanCount()} / ${allTracks().length}`],
    ['favorites', String(DB.favs.length)],
    ['time listened', listen],
    ['awards', `${gotCount()} / ${TOTAL_AWARDS}`],
    ['the void fps', String(loop.fps() || 60)],
  ];
  const grid = el('div', { class: 'statGrid' }, cells.map(([label, value]) => el('div', { class: 'statCell' }, [el('b', { text: value }), el('span', { text: label })])));
  body.appendChild(grid);
  const hint = $('#statsHint');
  if (hint) hint.textContent = String(totalPlays());

  const spins = Object.entries(DB.plays).sort((a, b) => b[1] - a[1]).slice(0, 10);
  if (spins.length) {
    body.appendChild(el('div', { class: 'statTitle', text: 'most spun' }));
    const list = el('div', { class: 'topList' });
    spins.forEach(([id, n], i) => {
      const t = allTracks().find((x) => x.id === id);
      if (!t) return;
      list.appendChild(el('div', { class: 'topRow' }, [
        el('i', { text: String(i + 1).padStart(2, '0') }),
        el('b', { text: t.n }),
        el('span', { text: String(n) }),
      ]));
    });
    body.appendChild(list);
  }

  if (DB.hist.length) {
    body.appendChild(el('div', { class: 'statTitle', text: 'last on the platter' }));
    const list = el('div', { class: 'topList' });
    for (const h of DB.hist.slice(0, 6)) {
      const t = allTracks().find((x) => x.id === h.id);
      if (!t) continue;
      list.appendChild(el('div', { class: 'topRow' }, [
        el('i', { text: new Date(h.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }),
        el('b', { text: t.n }),
        el('span', { text: (DB.plays[h.id] || 0) + '×' }),
      ]));
    }
    body.appendChild(list);
  }
}

/* ------------------------------------------------------------------- awards */
function renderAwards() {
  const body = $('#awardsBody');
  if (!body) return;
  body.textContent = '';
  const secs = sections();
  const got = gotCount();
  const percent = pct();
  const head = $('#achProgress');
  if (head) head.textContent = `${got} / ${TOTAL_AWARDS} · ${percent}%`;
  const navHint = $('#achHint');
  if (navHint) navHint.textContent = `${got}/${TOTAL_AWARDS}`;

  body.appendChild(el('div', { class: 'awBar' }, [el('div', { class: 'awFill', style: { width: percent + '%' } })]));

  for (const sec of secs) {
    if (awardFilter !== 'ALL' && awardFilter !== sec.name) continue;
    body.appendChild(el('div', { class: 'awSecRow' }, [
      el('span', { text: sec.name }),
      el('span', { text: `${sec.got}/${sec.total}` }),
    ]));
    for (const def of sec.items) {
      const has = hasAward(def.id);
      body.appendChild(el('div', { class: 'awRow' + (has ? ' got' : '') }, [
        el('div', { class: 'awName', text: (has ? '✓ ' : '○ ') + def.n }),
        el('div', { class: 'awDesc', text: def.d }),
      ]));
    }
  }
  body.appendChild(el('div', { class: 'lyNote', text: 'earned in this browser. the shelf is local - no account, no sync, nothing leaves the machine except lyric lookups.' }));
}

/* ---------------------------------------------------------------------- log */
function renderLog() {
  const body = $('#logBody');
  if (!body) return;
  body.textContent = '';
  const entries = [...(ctx.updates || [])].reverse();
  for (const e of entries) {
    body.appendChild(el('div', { class: 'logEntry' }, [
      el('div', { class: 'logDate', text: e.date }),
      el('div', {}, [
        el('div', { class: 'logTitle' }, [el('span', { text: e.title }), el('span', { class: 'logType', text: e.type })]),
        el('ul', { class: 'logNotes' }, (e.notes || []).map((n) => el('li', { text: n }))),
      ]),
    ]));
  }
  body.appendChild(el('div', { class: 'logDone', text: 'that is every entry the void kept.' }));
  const hint = $('#logHint');
  if (hint) hint.textContent = String(entries.length);
}

/* ------------------------------------------------------------------ credits */
function renderCredits() {
  const body = $('#creditsBody');
  if (!body) return;
  body.textContent = '';
  const add = (h, p, small) => body.appendChild(el('div', {}, [
    h ? el('h3', { text: h }) : null,
    el('p', { class: small ? 'small' : '', text: p }),
  ]));
  add('the deck', 'void records started as one html file with a gray cube behind it and turned into a shelf with 503 records on it. version 2 rebuilds the thing so it runs on a laptop that is currently thermal throttling in a classroom.');
  add('records', 'every track belongs to whoever made it. this is a personal listening shelf, not a store. if a file here is yours and you want it gone, say so and it disappears.');
  add('the engine', 'no framework, no bundler. plain ES modules, one animation loop, one audio context, one analyser shared by every visual. the video track of a webm is never decoded unless you ask for it.');
  add('words', 'lyrics come from lrclib.net, cached in your browser. misses are cached too so it stops asking.');
  add('the void', 'obj is still in the cube. he does not know about the shelf. he would probably have opinions.');
  add('lux', 'designed the whole aesthetic, named the sections 01/deck and 02/shelf, and insists cursed mode is the best part. it is.');
  add('files', '503 records · 349 with video · served from a bucket, not from git. the repo is a few megabytes now.', true);
}
