// void records 2 :: media worker
// a thin proxy in front of an r2 bucket so github pages can stream the shelf.
// github pages cannot set CORS headers, the audio element needs them, and the
// bucket itself should stay private. this worker fixes all three.
//
//   GET /tracks/drone2lp.wav          -> r2 tracks/drone2lp.wav
//   GET /tracks/... with Range: ...   -> 206 partial content
//
// deploy:  wrangler deploy
// bucket:  wrangler r2 bucket create void-records-media

const MIME = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  json: 'application/json',
  svg: 'image/svg+xml',
  gif: 'image/gif',
};

const extOf = (key) => (key.match(/\.([a-z0-9]+)$/i) || [, ''])[1].toLowerCase();

// the shelf is public media and never sends credentials, so a plain wildcard is
// correct here. no origin list to keep in sync with wherever the page is hosted.
function corsHeaders(req, extra = {}) {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Range, If-Range, Content-Type',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, ETag',
    'Access-Control-Max-Age': '86400',
    ...extra,
  };
}

/** parse "bytes=0-1023" / "bytes=500-" / "bytes=-1024" into an r2 range */
function parseRange(header, size) {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null;
  const [, a, b] = m;
  if (a === '' && b === '') return null;
  if (a === '') {
    const suffix = Number(b);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    return { offset: Math.max(0, size - suffix), length: Math.min(suffix, size) };
  }
  const offset = Number(a);
  if (!Number.isFinite(offset) || offset >= size) return { invalid: true };
  const endInclusive = b === '' ? size - 1 : Math.min(Number(b), size - 1);
  if (!Number.isFinite(endInclusive) || endInclusive < offset) return { invalid: true };
  return { offset, length: endInclusive - offset + 1 };
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);

    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(req) });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return new Response('method not allowed', { status: 405, headers: corsHeaders(req) });
    }

    if (url.pathname === '/' || url.pathname === '/health') {
      const listed = await env.BUCKET.list({ limit: 1 });
      return new Response(JSON.stringify({ ok: true, bucket: 'void-records-media', objects: listed.truncated ? '1000+' : listed.objects.length }), {
        headers: corsHeaders(req, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }),
      });
    }

    // /tracks/<name>  (also tolerate /void-records-media/tracks/<name>)
    let key = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
    key = key.replace(/^void-records-media\//, '');
    if (!key.startsWith('tracks/')) key = 'tracks/' + key.replace(/^tracks\//, '');

    // no traversal, no surprises
    if (key.includes('..')) return new Response('bad key', { status: 400, headers: corsHeaders(req) });

    const head = req.method === 'HEAD';
    const rangeHeader = req.headers.get('Range');

    if (head) {
      const meta = await env.BUCKET.head(key);
      if (!meta) return new Response('not found', { status: 404, headers: corsHeaders(req) });
      return new Response(null, {
        status: 200,
        headers: corsHeaders(req, {
          'Content-Type': MIME[extOf(key)] || 'application/octet-stream',
          'Content-Length': String(meta.size),
          'Accept-Ranges': 'bytes',
          ETag: meta.httpEtag,
          'Cache-Control': 'public, max-age=31536000, immutable',
        }),
      });
    }

    if (rangeHeader) {
      const meta = await env.BUCKET.head(key);
      if (!meta) return new Response('not found', { status: 404, headers: corsHeaders(req) });
      const range = parseRange(rangeHeader, meta.size);
      if (range?.invalid) {
        return new Response('range not satisfiable', {
          status: 416,
          headers: corsHeaders(req, { 'Content-Range': `bytes */${meta.size}` }),
        });
      }
      const obj = await env.BUCKET.get(key, range ? { range } : undefined);
      if (!obj) return new Response('not found', { status: 404, headers: corsHeaders(req) });
      const start = range ? range.offset : 0;
      const len = range ? range.length : meta.size;
      return new Response(obj.body, {
        status: range ? 206 : 200,
        headers: corsHeaders(req, {
          'Content-Type': MIME[extOf(key)] || 'application/octet-stream',
          'Content-Length': String(len),
          'Content-Range': `bytes ${start}-${start + len - 1}/${meta.size}`,
          'Accept-Ranges': 'bytes',
          ETag: meta.httpEtag,
          'Cache-Control': 'public, max-age=31536000, immutable',
        }),
      });
    }

    const obj = await env.BUCKET.get(key);
    if (!obj) return new Response('not found', { status: 404, headers: corsHeaders(req) });
    return new Response(obj.body, {
      status: 200,
      headers: corsHeaders(req, {
        'Content-Type': MIME[extOf(key)] || obj.httpMetadata?.contentType || 'application/octet-stream',
        'Content-Length': String(obj.size),
        'Accept-Ranges': 'bytes',
        ETag: obj.httpEtag,
        'Cache-Control': 'public, max-age=31536000, immutable',
      }),
    });
  },
};
