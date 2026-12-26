# void records 2

a record player for a very deep shelf. a lot of records, one deck, no framework, no
build step. this is the clean rebuild of `void-records` — the original still
runs as the archive.

the short version of why v2 exists: v1 ran three separate animation loops and a
pile of filters, and died on a school laptop while a video was decoding. v2 is
one loop, one audio element, one analyser, and nothing expensive happens unless
you explicitly ask for it.

---

## run it

```sh
node tools/serve.mjs          # http://localhost:8080
node tools/serve.mjs 8099     # any other port
```

the server is a plain static host with `Range` support, because the deck seeks
and an `<audio>` element needs range requests to do that.

audio is not in this folder. during development `data/config.json` points
`mediaBase` at the v1 shelf next door:

```json
{ "mediaBase": "../void-records" }
```

so run the server from the folder that contains both checkouts (`D:\Cube`) or
point `mediaBase` at the bucket once it exists. `mediaBase: ""` means
`./tracks/` next to `index.html`.

---

## what is in here

```
index.html            markup only, no logic
style.css             the whole look, no preprocessor
src/app.js            boot + wiring, nothing else
src/core/             util, config, state, loop, bus, achievements, lyrics
src/audio/            engine (audio context + analyser), player (transport)
src/ui/               visuals, deck, shelf, panels, fx, tour
data/tracks.json      503 records: id, file, name, aliases, pack, format, has video
data/updates.json     the update log shown in the log panel
data/config.json      mediaBase + title
tools/migrate.mjs     rebuild data/tracks.json from the v1 shelf
tools/serve.mjs       local dev server
tools/check.mjs       parses every file, checks imports, #ids, tracks, assets
tools/upload-r2.mjs   resumable bulk upload to r2
worker/               the cloudflare worker that proxies the bucket
sw.js                 app shell cache only, network first
```

no dependencies. `npm install` is not needed anywhere in this folder.

checks:

```sh
node tools/check.mjs
```

it parses every module, verifies every `import` resolves to a real export,
every `#id` used in js exists in the markup, track ids are unique, and the
referenced assets exist. run it after touching anything.

---

## media hosting

**the shelf is served by the v1 github pages site.** that is the whole setup:

```json
// data/config.json
{ "mediaBase": "https://iluxz.github.io/void-records" }
```

why that works, checked against the live host:

| header | value | why it matters |
|---|---|---|
| `access-control-allow-origin` | `*` | without it the analyser is tainted and the bars read all silence |
| `accept-ranges` | `bytes` | seeking and `<audio>` streaming |
| `content-type` | `audio/mpeg`, `video/webm` | correct decode |

so the app folder is ~250 KB of code and the 4.5 GB of records live in the
`tracks/` folder of the v1 repo. v1 stays the archive, vr2 is the player.

caveat, stated plainly: the v1 repo is ~4.8 GB and github's soft ceiling is
5 GB. if pages ever starts complaining, split `tracks/` into its own repo and
point `mediaBase` at it — pages sends the same headers either way.

### if you ever pay for something

cloudflare r2 + the worker in `worker/` is the better long-term shape (bucket
stays private, no repo ceiling, no pages bandwidth limit). r2 activation wants
a card on file even for the free tier, so it is parked, not abandoned.

one time setup:

```sh
wrangler r2 bucket create void-records-media
cd worker
wrangler deploy
```

then push the shelf up:

```sh
node tools/upload-r2.mjs --dry            # count + total bytes, uploads nothing
node tools/upload-r2.mjs                  # concurrent wrangler puts, resumable
node tools/upload-r2.mjs --only-missing   # skip what already landed
node tools/upload-r2.mjs --verify --worker https://void-records-media.<you>.workers.dev
```

progress is written to `tools/.uploaded.json`, so a crashed run resumes instead
of re-sending gigabytes. a 4.6 GB shelf is not fun to do twice.

point the app at it:

```json
// data/config.json
{ "mediaBase": "https://void-records-media.<you>.workers.dev" }
```

the worker:

```
GET  /tracks/<file>          → r2 object, right content type, immutable cache
GET  /tracks/<file>  Range   → 206 partial content
HEAD /tracks/<file>          → size, no body
GET  /health                 → { ok: true, bucket, objects }
```

`Access-Control-Allow-Origin: *` on purpose — this is public media and nothing
here sends credentials.

---

## performance rules

these are not suggestions, they are the reason v2 exists:

- **one** `requestAnimationFrame` loop (`src/core/loop.js`). everything that
  animates subscribes to it. never start another one.
- there is **no timestamp-based frame cap**. comparing timestamps to a 16.6 ms
  budget halves the framerate on any screen that is not exactly 60 hz. the
  target is a tier: full = every frame, lite = every other frame.
- audio is an `<audio>` element. a track's video is only decoded after you flip
  the video toggle, and flipping it back off removes the `src` so the decoder is
  released.
- one `AudioContext`, one `AnalyserNode`, `fftSize` 512. the bars read it.
- canvases render at `min(1.25, devicePixelRatio)`.
- no `backdrop-filter`, no live `filter` on big elements, no per-frame
  gradients. the vinyl spin is a `transform` and nothing else.
- `body.lite` removes waves, particles, the cursed animation stack, and halves
  the loop. stickers on a school laptop.

**auto lite:** the deck samples its own frame rate twice after the first play,
and only drops to lite if both samples are under 42 fps and the tab is visible.
you can override it from the header any time.

---

## features

- **deck** — spinning record, tonearm, transport, pitch, tone, treble, reverb,
  fry, volume, seek
- **shelf** — 503 rows, search across names + aliases + packs, filters (all /
  starred / played / unplayed / video / audio), six sort orders, star anything
- **words** — lyrics from [lrclib.net](https://lrclib.net), cached locally,
  misses cached too. one instrumental preset is kept because lrclib gets it
  confidently wrong
- **awards** — 27 of them, all local, no account anywhere
- **cursed mode** — deep fried, opt in, "obviously the best part of the whole
  site". reduced under lite
- **tour** — six step spotlight on first visit

---

## credits

records belong to whoever made them. this is a personal shelf, not a store.
the engine is plain es modules. `lux` designed the whole thing, named the
sections `01 / deck` and `02 / shelf`, and insists cursed mode stays.
