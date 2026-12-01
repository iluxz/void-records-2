// void records 2 :: one animation loop for the entire site.
// v1 ran three independent rAF loops (visualizer, engine, confetti) which is
// exactly why it died on school laptops. everything now subscribes to this.
//
// there is no timestamp-based frame cap on purpose. comparing timestamps to a
// 60hz budget halves the framerate on every screen that is not exactly 60hz
// (70hz, 75hz, 90hz panels all land on every-other-frame). the target is a
// coarse tier instead: full = draw every frame the screen gives us, lite =
// draw every other one. both are impossible to get subtly wrong.
const subs = new Set();
let raf = 0;
let last = 0;
let frames = 0;
let windowStart = 0;
let measuredFps = 60;
let running = false;
let frameDiv = 1;
let divCounter = 0;

function tick(ts) {
  if (!running) return;
  raf = requestAnimationFrame(tick);
  if (frameDiv > 1) {
    divCounter = (divCounter + 1) % frameDiv;
    if (divCounter) return;
  }
  const dt = last ? Math.min(120, ts - last) : 16;
  last = ts;
  frames++;
  if (!windowStart) windowStart = ts;
  if (ts - windowStart >= 1000) {
    measuredFps = Math.round((frames * 1000) / (ts - windowStart));
    frames = 0;
    windowStart = ts;
  }
  for (const fn of subs) {
    try { fn(dt, ts); } catch (err) { console.warn('[loop]', err); }
  }
}

export const loop = {
  add(fn) { subs.add(fn); return () => subs.delete(fn); },
  /** a coarse tier, not a real clock cap: >=45 draws every frame, below draws every other. */
  setFps(fps) { frameDiv = fps >= 45 ? 1 : 2; divCounter = 0; },
  fps() { return measuredFps; },
  start() {
    if (running) return;
    running = true;
    last = 0;
    windowStart = 0;
    frames = 0;
    divCounter = 0;
    raf = requestAnimationFrame(tick);
  },
  stop() {
    running = false;
    cancelAnimationFrame(raf);
  },
};

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') loop.stop();
  else if (subs.size) loop.start();
});
