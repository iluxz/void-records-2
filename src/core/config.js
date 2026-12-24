// void records 2 :: config + data loading
const DEFAULT_CONFIG = {
  mediaBase: '',          // '' = serve audio from ./tracks/ next to the app
  title: 'void records',
  version: 2,
};

let cache = null;

async function json(url, fallback) {
  try {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error(res.status + ' ' + url);
    return await res.json();
  } catch (err) {
    if (fallback !== undefined) return fallback;
    throw err;
  }
}

export async function loadAll() {
  if (cache) return cache;
  const [config, shelf, updates, lyricIndex, lyricIds, folderData] = await Promise.all([
    json('data/config.json', DEFAULT_CONFIG),
    json('data/tracks.json'),
    json('data/updates.json', { entries: [] }),
    // optional. without it the lyrics filters stay empty and lookups still work.
    json('data/lyrics-index.json', {}),
    // curated exact lrclib ids from vr1 — fetch the right lyrics instead of guessing.
    json('data/lyric-ids.json', {}),
    // optional folder groupings — absent file = flat shelf, no error.
    json('data/folders.json', { folders: [] }),
  ]);
  const merged = { ...DEFAULT_CONFIG, ...config };
  merged.mediaBase = String(merged.mediaBase || '').replace(/\/+$/, '');
  // local dev: on localhost the records live next to the app, so stream them from
  // disk instead of round-tripping through githack (unpushed packs work offline).
  if (/^(localhost|127\.0\.0\.1|\[::1\])$/i.test(location.hostname)) merged.mediaBase = '';
  cache = {
    config: merged,
    tracks: shelf.tracks || [],
    generated: shelf.generated,
    updates: updates.entries || [],
    lyricIndex: lyricIndex && typeof lyricIndex === 'object' ? lyricIndex : {},
    lyricIds: lyricIds && typeof lyricIds === 'object' ? lyricIds : {},
    folders: folderData && Array.isArray(folderData.folders) ? folderData.folders : [],
  };
  return cache;
}

// which lrclib shapes exist for a file: { p: plain, s: synced, w: word synced }
export function lyricsFlags(file) {
  return cache?.lyricIndex?.[file] || null;
}

// the exact lrclib id for a file (from vr1's curated list), or null
export function lyricId(file) {
  const v = cache?.lyricIds?.[file];
  return typeof v === 'number' ? v : null;
}

export function mediaUrl(config, track) {
  const file = encodeURIComponent(track.f).replace(/%2F/gi, '/');
  return `${config.mediaBase}/tracks/${file}`.replace(/^\/tracks/, 'tracks');
}

export const isRemoteMedia = (config) => /^https?:/i.test(config.mediaBase);
