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
  const [config, shelf, updates, lyricIndex] = await Promise.all([
    json('data/config.json', DEFAULT_CONFIG),
    json('data/tracks.json'),
    json('data/updates.json', { entries: [] }),
    // optional. without it the lyrics filters stay empty and lookups still work.
    json('data/lyrics-index.json', {}),
  ]);
  const merged = { ...DEFAULT_CONFIG, ...config };
  merged.mediaBase = String(merged.mediaBase || '').replace(/\/+$/, '');
  cache = {
    config: merged,
    tracks: shelf.tracks || [],
    generated: shelf.generated,
    updates: updates.entries || [],
    lyricIndex: lyricIndex && typeof lyricIndex === 'object' ? lyricIndex : {},
  };
  return cache;
}

// which lrclib shapes exist for a file: { p: plain, s: synced, w: word synced }
export function lyricsFlags(file) {
  return cache?.lyricIndex?.[file] || null;
}

export function mediaUrl(config, track) {
  const file = encodeURIComponent(track.f).replace(/%2F/gi, '/');
  return `${config.mediaBase}/tracks/${file}`.replace(/^\/tracks/, 'tracks');
}

export const isRemoteMedia = (config) => /^https?:/i.test(config.mediaBase);
