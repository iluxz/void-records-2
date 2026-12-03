// voidview — the void engine drawn like objbox: a sphere inside a cube,
// floating in the void. the sphere IS the engine thinking — spin, glow and
// size come straight off voidEngine.state every frame. if the engine throws
// (or you hit sever) the sphere detaches from the cube and both fall forever
// while the camera follows. rebuild pulls them back together.
//
// raw webgl on purpose - no three.js, same as cube.html. one phong shader
// with a fresnel rim and emissive colour carries both meshes.
import { loop } from '../core/loop.js';
import { voidEngine } from '../audio/void-engine.js';

const FALL_G = 2.1;        // world units / s^2
const FALL_TERM = 9;       // terminal velocity
const CAM_DIST = 5.4;

/* ------------------------------------------------------------------- mat4 */
function m4id() { return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]); }

function m4mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return o;
}

function m4trans(x, y, z) { const m = m4id(); m[12] = x; m[13] = y; m[14] = z; return m; }

function m4rotX(t) {
  const c = Math.cos(t), s = Math.sin(t);
  const m = m4id(); m[5] = c; m[6] = s; m[9] = -s; m[10] = c; return m;
}
function m4rotY(t) {
  const c = Math.cos(t), s = Math.sin(t);
  const m = m4id(); m[0] = c; m[2] = -s; m[8] = s; m[10] = c; return m;
}
function m4rotZ(t) {
  const c = Math.cos(t), s = Math.sin(t);
  const m = m4id(); m[0] = c; m[1] = s; m[4] = -s; m[5] = c; return m;
}

function m4scale(s) { const m = m4id(); m[0] = m[5] = m[10] = s; return m; }

function m4persp(fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

function m4lookAt(eye, target, up) {
  const z = [eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]];
  const zl = Math.hypot(z[0], z[1], z[2]) || 1;
  z[0] /= zl; z[1] /= zl; z[2] /= zl;
  const x = [up[1] * z[2] - up[2] * z[1], up[2] * z[0] - up[0] * z[2], up[0] * z[1] - up[1] * z[0]];
  const xl = Math.hypot(x[0], x[1], x[2]) || 1;
  x[0] /= xl; x[1] /= xl; x[2] /= xl;
  const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  return new Float32Array([
    x[0], y[0], z[0], 0,
    x[1], y[1], z[1], 0,
    x[2], y[2], z[2], 0,
    -(x[0] * eye[0] + x[1] * eye[1] + x[2] * eye[2]),
    -(y[0] * eye[0] + y[1] * eye[1] + y[2] * eye[2]),
    -(z[0] * eye[0] + z[1] * eye[1] + z[2] * eye[2]),
    1,
  ]);
}

/* ---------------------------------------------------------------- geometry */
function cubeGeo(h) {
  const p = [], n = [], idx = [];
  const faces = [
    [[-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h], [0, 0, 1]],
    [[h, -h, -h], [-h, -h, -h], [-h, h, -h], [h, h, -h], [0, 0, -1]],
    [[h, -h, h], [h, -h, -h], [h, h, -h], [h, h, h], [1, 0, 0]],
    [[-h, -h, -h], [-h, -h, h], [-h, h, h], [-h, h, -h], [-1, 0, 0]],
    [[-h, h, h], [h, h, h], [h, h, -h], [-h, h, -h], [0, 1, 0]],
    [[-h, -h, -h], [h, -h, -h], [h, -h, h], [-h, -h, h], [0, -1, 0]],
  ];
  faces.forEach((f, fi) => {
    const base = fi * 4;
    for (let i = 0; i < 4; i++) { p.push(f[i][0], f[i][1], f[i][2]); n.push(f[4][0], f[4][1], f[4][2]); }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });
  return { pos: new Float32Array(p), norm: new Float32Array(n), idx: new Uint16Array(idx) };
}

function sphereGeo(r, seg, ring) {
  const p = [], n = [], idx = [];
  for (let y = 0; y <= ring; y++) {
    const phi = (y / ring) * Math.PI;
    for (let x = 0; x <= seg; x++) {
      const th = (x / seg) * Math.PI * 2;
      const nx = Math.sin(phi) * Math.cos(th), ny = Math.cos(phi), nz = Math.sin(phi) * Math.sin(th);
      p.push(nx * r, ny * r, nz * r); n.push(nx, ny, nz);
    }
  }
  for (let y = 0; y < ring; y++) {
    for (let x = 0; x < seg; x++) {
      const a = y * (seg + 1) + x, b = a + seg + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  return { pos: new Float32Array(p), norm: new Float32Array(n), idx: new Uint16Array(idx) };
}

/* ----------------------------------------------------------------- shader */
const VS = `
attribute vec3 aPos;
attribute vec3 aNorm;
uniform mat4 uProj, uView, uModel;
varying vec3 vN, vP;
void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vP = wp.xyz;
  vN = mat3(uModel[0].xyz, uModel[1].xyz, uModel[2].xyz) * aNorm;
  gl_Position = uProj * uView * wp;
}`;

const FS = `
precision mediump float;
varying vec3 vN, vP;
uniform vec3 uColor, uEmis, uEye;
uniform float uAlpha;
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(uEye - vP);
  vec3 L1 = normalize(vec3(0.6, 0.85, 0.55));
  vec3 L2 = normalize(vec3(-0.75, -0.25, 0.45));
  float d1 = max(dot(N, L1), 0.0);
  float d2 = max(dot(N, L2), 0.0);
  vec3 H = normalize(L1 + V);
  float spec = pow(max(dot(N, H), 0.0), 46.0);
  float fres = pow(1.0 - max(dot(N, V), 0.0), 2.4);
  vec3 col = uColor * (0.24 + d1 * 0.85 + d2 * 0.38)
           + vec3(0.78, 0.86, 1.0) * spec * 0.85
           + uEmis * (0.35 + fres * 1.3);
  gl_FragColor = vec4(col, uAlpha);
}`;

/* ------------------------------------------------------------------ state */
let open = false;
let collapsed = false;
let gl = null, prog = null, loc = {}, cube = null, sphere = null;
let canvas = null, starsCv = null, starsCtx = null;
let W = 0, H = 0, dpr = 1;
let stars = [];
let starBoost = 0;
let time = 0, camY = 0;
let reduced = false;

// the two bodies. cube = containment shell, sphere = the engine core.
let core = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, rz: 0 };
let shell = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, rz: 0 };

function compile(src, type) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  return sh;
}

function upload(geo) {
  const mk = (arr) => {
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
    return b;
  };
  const ib = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geo.idx, gl.STATIC_DRAW);
  return { pos: mk(geo.pos), norm: mk(geo.norm), idx: ib, count: geo.idx.length };
}

function resize() {
  if (!canvas) return;
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = Math.floor(W * dpr); canvas.height = Math.floor(H * dpr);
  canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
  if (gl) gl.viewport(0, 0, canvas.width, canvas.height);
  if (starsCv) {
    starsCv.width = Math.floor(W * dpr); starsCv.height = Math.floor(H * dpr);
    starsCv.style.width = W + 'px'; starsCv.style.height = H + 'px';
    starsCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
}

function makeStars() {
  stars = [];
  for (let i = 0; i < 150; i++) {
    stars.push({
      x: Math.random(), y: Math.random(),
      r: 0.5 + Math.random() * 1.6,
      a: 0.12 + Math.random() * 0.55,
      v: 0.006 + Math.random() * 0.02,
    });
  }
}

/* --------------------------------------------------------------- physics */
function collapse() {
  if (collapsed) return;
  collapsed = true;
  // the sphere lets go of the cube - they fall separately now
  shell.vx = (Math.random() - 0.5) * 0.5;
  shell.vy = -0.4;
  shell.vz = -0.7;
  shell.rz = (Math.random() - 0.5) * 0.8;
  core.vx = (Math.random() - 0.5) * 1.1 + (Math.random() < 0.5 ? -0.45 : 0.45);
  core.vy = 0.25;
  core.vz = -0.4;
  core.rz = (Math.random() - 0.5) * 1.4;
  starBoost = 0;
}

function rebuild() {
  voidEngine.revive();
  collapsed = false;
  core = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, rz: 0 };
  shell = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, rz: 0 };
  camY = 0;
  starBoost = 0;
}

/* ------------------------------------------------------------------ tick */
function tick(dtMs) {
  if (!open || !gl) return;
  const dt = Math.min(0.12, (dtMs || 16) / 1000); // the loop hands out ms
  time += dt;

  const s = voidEngine.state;
  const level = s.level || 0, bass = s.bass || 0, beat = s.beat || 0, pulse = s.pulse || 0;

  if (!collapsed) {
    // living: the shell drifts, the core spins with the music
    shell.ry += dt * (0.14 + level * 0.5);
    shell.rx += dt * 0.075;
    core.ry += dt * (0.55 + level * 2.3 + pulse * 1.6);
    core.rx += dt * (0.28 + level * 0.6);
    core.y = Math.sin(time * 0.8) * 0.08;
    camY += (core.y * 0.5 - camY) * Math.min(1, dt * 2);
    starBoost += (0 - starBoost) * Math.min(1, dt * 1.2);
  } else {
    // falling forever - the sphere is not part of the cube anymore, and both
    // drift away from the camera into the depth of the void
    const g = FALL_G * (reduced ? 0.5 : 1);
    shell.vy = Math.min(FALL_TERM, shell.vy + g * dt);
    shell.y += shell.vy * dt;
    shell.x += shell.vx * dt;
    shell.z += shell.vz * dt;
    shell.ry += dt * 0.22; shell.rx += dt * 0.13; shell.rz += dt * 0.16;

    core.vy = Math.min(FALL_TERM * 0.92, core.vy + g * 0.86 * dt);
    core.y += core.vy * dt;
    core.x += core.vx * dt;
    core.z += core.vz * dt;
    core.ry += dt * 0.9; core.rx += dt * 0.42; core.rz += dt * 0.3;

    // the camera trails ABOVE the wreck and keeps looking at it - it follows
    // the fall instead of racing down beside it
    const gy = (core.y + shell.y) / 2;
    camY += ((gy + 2.6) - camY) * Math.min(1, dt * 1.6);
    starBoost = Math.min(1, starBoost + dt * 0.55);
  }

  // stars drift down; the fall drags them upward fast to sell the speed
  const drift = 0.02 + starBoost * 1.35;
  for (const st of stars) {
    st.y -= st.v * drift * dt * 6;
    if (st.y < -0.02) { st.y = 1.02; st.x = Math.random(); }
  }
  drawStars();

  render(s, level, bass, beat, pulse);
  statLine(s, level, beat);
}

function statLine(s, level, beat) {
  const el = document.getElementById('voidStat');
  if (!el) return;
  el.textContent = collapsed
    ? '· falling'
    : '· ' + (s.playing ? 'listening' : 'idle')
      + ' · ' + (s.bpm ? Math.round(s.bpm) : '--') + ' bpm'
      + ' · lvl ' + level.toFixed(2)
      + (beat > 0.5 ? ' · beat' : '');
}

function drawStars() {
  if (!starsCtx) return;
  starsCtx.clearRect(0, 0, W, H);
  const streak = starBoost * 30;   // falling turns the stars into speed lines
  for (const st of stars) {
    starsCtx.globalAlpha = st.a;
    starsCtx.fillStyle = '#9fb0e0';
    starsCtx.fillRect(st.x * W, st.y * H, st.r, st.r + streak * (0.35 + st.v * 16));
  }
  starsCtx.globalAlpha = 1;
}

/* ---------------------------------------------------------------- render */
function drawMesh(m, model, color, emis, alpha) {
  gl.uniformMatrix4fv(loc.uModel, false, model);
  gl.uniform3fv(loc.uColor, color);
  gl.uniform3fv(loc.uEmis, emis);
  gl.uniform1f(loc.uAlpha, alpha);
  gl.bindBuffer(gl.ARRAY_BUFFER, m.pos);
  gl.enableVertexAttribArray(loc.aPos);
  gl.vertexAttribPointer(loc.aPos, 3, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, m.norm);
  gl.enableVertexAttribArray(loc.aNorm);
  gl.vertexAttribPointer(loc.aNorm, 3, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.idx);
  gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_SHORT, 0);
}

function render(s, level, bass, beat, pulse) {
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

  const proj = m4persp(Math.PI / 4, W / H, 0.1, 120);
  let eye, target;
  if (!collapsed) {
    eye = [0, camY, CAM_DIST];
    target = [0, camY * 0.6, 0];
  } else {
    // looking at the wreck from above and behind, keeping BOTH bodies in frame
    const gx = (core.x + shell.x) / 2, gy = (core.y + shell.y) / 2, gz = (core.z + shell.z) / 2;
    const spread = Math.hypot(core.x - shell.x, core.y - shell.y, core.z - shell.z);
    target = [gx, gy, gz];
    eye = [gx * 0.55, camY, CAM_DIST + spread * 1.15];
  }
  const view = m4lookAt(eye, target, [0, 1, 0]);
  gl.uniformMatrix4fv(loc.uProj, false, proj);
  gl.uniformMatrix4fv(loc.uView, false, view);
  gl.uniform3f(loc.uEye, eye[0], eye[1], eye[2]);

  // the engine core: dark body, cyan/violet emissive driven by the state
  const glow = Math.min(1.4, 0.3 + level * 0.85 + beat * 0.75 + pulse * 1.15);
  const mix = 0.5 + 0.5 * Math.sin(time * 0.35);
  const emis = [
    (0.16 + 0.22 * mix) * glow,
    (0.62 - 0.16 * mix) * glow,
    (1.0 - 0.1 * mix) * glow,
  ];
  const sc = 1 + bass * 0.13 + pulse * 0.16;
  const coreModel = m4mul(
    m4mul(m4trans(core.x, core.y, core.z), m4rotY(core.ry)),
    m4mul(m4rotX(core.rx), m4scale(sc))
  );
  gl.enable(gl.DEPTH_TEST);
  gl.depthMask(true);
  gl.disable(gl.BLEND);
  drawMesh(sphere, coreModel, [0.10, 0.12, 0.19], emis, 1);

  // the containment shell: gray, half transparent, fresnel rim
  const shellModel = m4mul(
    m4mul(m4trans(shell.x, shell.y, shell.z), m4rotY(shell.ry)),
    m4mul(m4rotX(shell.rx), m4rotZ(shell.rz))
  );
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.depthMask(false);
  drawMesh(cube, shellModel, [0.5, 0.53, 0.6], [0.1 + pulse * 0.5, 0.12 + pulse * 0.45, 0.2 + pulse * 0.6], 0.3);
  gl.depthMask(true);
  gl.disable(gl.BLEND);
}

/* ------------------------------------------------------------------- api */
export const voidView = {
  init() {
    canvas = document.getElementById('voidCanvas');
    starsCv = document.getElementById('voidStars');
    if (!canvas || !starsCv) return;
    starsCtx = starsCv.getContext('2d');
    gl = canvas.getContext('webgl', { alpha: true, antialias: true })
      || canvas.getContext('experimental-webgl', { alpha: true, antialias: true });
    if (!gl) return;
    reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

    prog = gl.createProgram();
    gl.attachShader(prog, compile(VS, gl.VERTEX_SHADER));
    gl.attachShader(prog, compile(FS, gl.FRAGMENT_SHADER));
    gl.linkProgram(prog);
    gl.useProgram(prog);
    ['uProj', 'uView', 'uModel', 'uColor', 'uEmis', 'uEye', 'uAlpha'].forEach((n) => { loc[n] = gl.getUniformLocation(prog, n); });
    ['aPos', 'aNorm'].forEach((n) => { loc[n] = gl.getAttribLocation(prog, n); });

    cube = upload(cubeGeo(1.62));
    sphere = upload(sphereGeo(1, 30, 22));

    resize();
    makeStars();
    window.addEventListener('resize', resize);

    // real engine failure = the sphere lets go
    voidEngine.on('error', () => collapse());

    document.getElementById('btnVoidView')?.addEventListener('click', () => voidView.open());
    document.getElementById('btnVoidBack')?.addEventListener('click', () => voidView.close());
    document.getElementById('btnVoidSever')?.addEventListener('click', collapse);
    document.getElementById('btnVoidRebuild')?.addEventListener('click', rebuild);

    loop.add(tick);
    return voidView;
  },

  open() {
    if (!canvas) return;
    open = true;
    const v = document.getElementById('viewVoid');
    if (v) v.hidden = false;
    resize();
  },

  close() {
    open = false;
    const v = document.getElementById('viewVoid');
    if (v) v.hidden = true;
  },

  isOpen() { return open; },
};

export default voidView;
