// こむぎガレージ core: parts, orientation, design analysis, presets, map. No DOM / three / rapier here.
export const U = 0.5;            // grid cell size (m)
export const MAX_PARTS = 60;
export const GRID = 14;          // build area: cells -GRID..GRID-1 in x/z, 0..2*GRID-1 in y

// ---------- orientation (integer 3x3 matrices, row-major) ----------
const I3 = [[1,0,0],[0,1,0],[0,0,1]];
const cs = k => [[1,0],[0,1],[-1,0],[0,-1]][k & 3];
const rx = k => { const [c, s] = cs(k); return [[1,0,0],[0,c,-s],[0,s,c]]; };
const ry = k => { const [c, s] = cs(k); return [[c,0,s],[0,1,0],[-s,0,c]]; };
const rz = k => { const [c, s] = cs(k); return [[c,-s,0],[s,c,0],[0,0,1]]; };
export const mmul = (A, B) => A.map((r, i) => [0,1,2].map(j => r[0]*B[0][j] + r[1]*B[1][j] + r[2]*B[2][j]));
export const mv = (M, v) => [0,1,2].map(i => M[i][0]*v[0] + M[i][1]*v[1] + M[i][2]*v[2]);
export const FACES = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
const FACE_ALIGN = [rz(3), rz(1), I3, rx(2), rx(1), rx(3)];
export const faceIndex = n => FACES.findIndex(f => f[0] === n[0] && f[1] === n[1] && f[2] === n[2]);
export function orientMat(r) { return mmul(FACE_ALIGN[r[0]] || I3, mmul(ry(r[1] || 0), rx(r[2] || 0))); }
// rotation matrix -> quaternion [x,y,z,w]
export function matQuat(m) {
  const t = m[0][0] + m[1][1] + m[2][2]; let x, y, z, w;
  if (t > 0) { const s = Math.sqrt(t + 1) * 2; w = s / 4; x = (m[2][1] - m[1][2]) / s; y = (m[0][2] - m[2][0]) / s; z = (m[1][0] - m[0][1]) / s; }
  else if (m[0][0] > m[1][1] && m[0][0] > m[2][2]) { const s = Math.sqrt(1 + m[0][0] - m[1][1] - m[2][2]) * 2; w = (m[2][1] - m[1][2]) / s; x = s / 4; y = (m[0][1] + m[1][0]) / s; z = (m[0][2] + m[2][0]) / s; }
  else if (m[1][1] > m[2][2]) { const s = Math.sqrt(1 + m[1][1] - m[0][0] - m[2][2]) * 2; w = (m[0][2] - m[2][0]) / s; x = (m[0][1] + m[1][0]) / s; y = s / 4; z = (m[1][2] + m[2][1]) / s; }
  else { const s = Math.sqrt(1 + m[2][2] - m[0][0] - m[1][1]) * 2; w = (m[1][0] - m[0][1]) / s; x = (m[0][2] + m[2][0]) / s; y = (m[1][2] + m[2][1]) / s; z = s / 4; }
  return [x, y, z, w];
}
// quaternion helpers (arrays [x,y,z,w])
export const qmul = (a, b) => [a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1], a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0], a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3], a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]];
export const qconj = q => [-q[0], -q[1], -q[2], q[3]];
export function qrot(q, v) { const p = qmul(qmul(q, [v[0], v[1], v[2], 0]), qconj(q)); return [p[0], p[1], p[2]]; }
export const qyaw = a => [0, Math.sin(a / 2), 0, Math.cos(a / 2)];

// ---------- parts ----------
// channels: value ranges + lever rate (per second)
export const CH = {
  drive:    { min: -1, max: 1, rate: 2,   label: '前後' },
  steer:    { min: -1, max: 1, rate: 3,   label: 'ハンドル（+で右）' },
  brake:    { min: 0,  max: 1, rate: 3,   label: 'ブレーキ' },
  angle:    { min: -180, max: 180, rate: 90, label: '角度°' },
  extend:   { min: 0,  max: 1, rate: 1.5, label: 'のび' },
  throttle: { min: 0,  max: 1, rate: .6,  label: 'スロットル' },
  pitch:    { min: -1, max: 1, rate: 2,   label: 'ピッチ（+で機首上げ）' },
  roll:     { min: -1, max: 1, rate: 2,   label: 'ロール（+で右）' },
  yaw:      { min: -1, max: 1, rate: 2,   label: 'ヨー（+で右）' },
  flap:     { min: -1, max: 1, rate: 3,   label: 'フラップ' },
  fire:     { min: 0,  max: 1, rate: 99,  label: '発射' },
};
export const PT = {
  block:    { label: 'ブロック', emoji: '🧱', hp: 45, cellMass: 5, ch: [] },
  core:     { label: 'コア（こむぎ）', emoji: '🐯', hp: 120, mass: 30, ch: [] },
  wheel:    { label: 'タイヤ', emoji: '🛞', hp: 40, mass: 15, ch: ['drive', 'steer', 'brake'] },
  servo:    { label: 'サーボ／ヒンジ', emoji: '⚙️', hp: 45, mass: 10, ch: ['angle'] },
  spring:   { label: 'バネ', emoji: '🌀', hp: 35, mass: 8, ch: ['extend'] },
  thruster: { label: 'スラスター', emoji: '🔥', hp: 35, mass: 12, ch: ['throttle'] },
  wing:     { label: '翼', emoji: '🪽', hp: 30, cellMass: 3, ch: ['flap'] },
  rotor:    { label: 'ローター', emoji: '🚁', hp: 40, mass: 15, ch: ['throttle', 'pitch', 'roll', 'yaw'] },
  cannon:   { label: 'パン大砲', emoji: '🍞', hp: 45, mass: 25, ch: ['fire'] },
};
export const ACTUATORS = ['wheel', 'servo', 'spring', 'thruster', 'wing', 'rotor', 'cannon'];
export function defCfg(t) {
  switch (t) {
    case 'block': return { size: [1, 1, 1], color: '#f2b84b' };
    case 'core': return {};
    case 'wheel': return { radius: .4, power: 900, steer: 'none', grip: 1.6, susp: 1 };
    case 'servo': return { mode: 'servo', min: -180, max: 180, range: 45, stiff: 1 };
    case 'spring': return { travel: .5, stiff: 1, damp: 1 };
    case 'thruster': return { force: 2500 };
    case 'wing': return { span: 3, inc: 3, flapDeg: 15 };
    case 'rotor': return { thrust: 3000, dir: 1, tilt: 1, blade: 2.4, react: 1 };
    case 'cannon': return { speed: 55, cool: 1 };
  }
  return {};
}
export function defBind(t, cfg) {
  const d = (p, n) => ({ p, n, m: 'd' }), l = (p, n) => ({ p, n, m: 'l' });
  switch (t) {
    case 'wheel': return { drive: d('KeyW', 'KeyS'), steer: cfg && cfg.steer !== 'none' ? d('KeyD', 'KeyA') : d('', ''), brake: d('Space', '') };
    case 'servo': return { angle: d('KeyQ', 'KeyE') };
    case 'spring': return { extend: d('KeyX', '') };
    case 'thruster': return { throttle: d('ShiftLeft', '') };
    case 'wing': return { flap: d('', '') };
    case 'rotor': return { throttle: l('Space', 'ShiftLeft'), pitch: d('KeyS', 'KeyW'), roll: d('KeyD', 'KeyA'), yaw: d('KeyE', 'KeyQ') };
    case 'cannon': return { fire: d('KeyF', '') };
  }
  return {};
}
export function partMass(p) {
  const d = PT[p.t];
  if (d.cellMass) { const s = localSize(p); return d.cellMass * s[0] * s[1] * s[2]; }
  return d.mass;
}
export function localSize(p) {
  if (p.t === 'block') return p.cfg.size;
  if (p.t === 'wing') return [1, p.cfg.span, 2];
  return [1, 1, 1];
}
// occupied cells of a part (integer coords)
export function cellsOf(p) {
  const n = FACES[p.r[0]] || FACES[2], out = [], c = p.c;
  if (p.t === 'block') {
    const s = p.cfg.size;
    for (let i = 0; i < s[0]; i++) for (let j = 0; j < s[1]; j++) for (let k = 0; k < s[2]; k++) {
      const o = [i, j, k]; for (let a = 0; a < 3; a++) if (n[a] < 0) o[a] = -o[a];
      out.push([c[0] + o[0], c[1] + o[1], c[2] + o[2]]);
    }
    return out;
  }
  const M = orientMat(p.r), s = localSize(p), offs = [];
  for (let i = 0; i < s[0]; i++) for (let j = 0; j < s[1]; j++) for (let k = 0; k < s[2]; k++) offs.push(mv(M, [i, j, k]));
  let d = Infinity; for (const o of offs) d = Math.min(d, o[0] * n[0] + o[1] * n[1] + o[2] * n[2]);
  for (const o of offs) out.push([c[0] + o[0] - d * n[0], c[1] + o[1] - d * n[1], c[2] + o[2] - d * n[2]]);
  return out;
}
export const key3 = a => a[0] + ',' + a[1] + ',' + a[2];
export function partAxes(p) {
  const M = p.t === 'block' ? I3 : orientMat(p.r);
  return { M, x: mv(M, [1, 0, 0]), y: mv(M, [0, 1, 0]), z: mv(M, [0, 0, 1]) };
}

// ---------- design analysis ----------
// returns {ok, errors, info:[per part {cells, center(m, rel. to core), M, q, axis...}], bodies:[{parts, parent, joint}], partBody, edges}
export function analyzeDesign(d) {
  const errors = [], parts = d.parts || [], info = [], occ = new Map();
  let coreIdx = -1;
  parts.forEach((p, i) => {
    if (p.t === 'core') { if (coreIdx >= 0) errors.push('コアは1こだけ'); else coreIdx = i; }
    const cells = cellsOf(p);
    for (const c of cells) { const k = key3(c); if (occ.has(k)) errors.push('パーツが重なってる'); occ.set(k, i); }
    info.push({ cells });
  });
  if (coreIdx < 0) errors.push('コア（🐯）が必要');
  if (parts.length > MAX_PARTS) errors.push(`パーツは${MAX_PARTS}こまで`);
  const core = coreIdx >= 0 ? parts[coreIdx].c : [0, 0, 0];
  parts.forEach((p, i) => {
    const I = info[i], ax = partAxes(p);
    let cx = 0, cy = 0, cz = 0; for (const c of I.cells) { cx += c[0]; cy += c[1]; cz += c[2]; }
    const n = I.cells.length; I.cell = [cx / n, cy / n, cz / n];
    I.center = [(cx / n - core[0]) * U, (cy / n - core[1]) * U, (cz / n - core[2]) * U];
    I.M = ax.M; I.q = matQuat(ax.M); I.ax = ax;
    if (p.t === 'servo' || p.t === 'spring') { const a = ax.y.map(Math.round); I.out = [p.c[0] + a[0], p.c[1] + a[1], p.c[2] + a[2]]; I.axis = a; }
  });
  // adjacency
  const edges = parts.map(() => []), jointOf = new Map(); // jointOf: "servoIdx" -> child part idx
  const seen = new Set();
  parts.forEach((p, i) => {
    for (const c of info[i].cells) for (const f of FACES) {
      const nb = [c[0] + f[0], c[1] + f[1], c[2] + f[2]], j = occ.get(key3(nb));
      if (j === undefined || j === i) continue;
      const k = i < j ? i + '-' + j : j + '-' + i; if (seen.has(k + ':' + key3(c) + key3(nb))) continue;
      let joint = false;
      if (info[i].out && key3(info[i].out) === key3(nb)) { joint = true; jointOf.set(i, j); }
      if (info[j].out && key3(info[j].out) === key3(c)) { joint = true; jointOf.set(j, i); }
      if (!joint && !edges[i].includes(j)) { edges[i].push(j); }
      seen.add(k + ':' + key3(c) + key3(nb));
    }
  });
  // bodies via BFS over rigid edges, joints spawn child bodies
  const partBody = parts.map(() => -1), bodies = [];
  function grow(start, bi) {
    const q = [start]; partBody[start] = bi; const list = [];
    while (q.length) { const i = q.shift(); list.push(i); for (const j of edges[i]) if (partBody[j] < 0) { partBody[j] = bi; q.push(j); } }
    return list;
  }
  if (coreIdx >= 0) {
    bodies.push({ parts: grow(coreIdx, 0), parent: -1, joint: -1 });
    for (let b = 0; b < bodies.length; b++) {
      for (const i of bodies[b].parts) {
        if (!jointOf.has(i)) continue; const ch = jointOf.get(i);
        if (partBody[ch] >= 0) { info[i].locked = true; continue; }
        const bi = bodies.length; bodies.push({ parts: grow(ch, bi), parent: b, joint: i });
      }
    }
  }
  const loose = parts.map((p, i) => i).filter(i => partBody[i] < 0);
  if (loose.length) errors.push(`つながってないパーツが${loose.length}こ（コアにつなげてな）`);
  // full graph for connectivity after damage (rigid + joint edges)
  const graph = edges.map(e => e.slice());
  for (const [s, c] of jointOf) { if (!graph[s].includes(c)) graph[s].push(c); if (!graph[c].includes(s)) graph[c].push(s); }
  return { ok: !errors.length, errors: [...new Set(errors)], info, bodies, partBody, graph, coreIdx, loose };
}
// lowest point (m, relative to core) of a design, for spawning
export function lowestPoint(d, A) {
  let lo = 0;
  d.parts.forEach((p, i) => {
    const I = A.info[i]; if (A.partBody[i] < 0) return;
    for (const c of I.cells) lo = Math.min(lo, (c[1] - d.parts[A.coreIdx].c[1]) * U - U / 2);
    if (p.t === 'wheel') lo = Math.min(lo, I.center[1] - .25 - p.cfg.radius);
  });
  return lo;
}

// ---------- sanitize (designs from storage / share codes / network) ----------
const num = (v, a, b, d) => { v = Number(v); return Number.isFinite(v) ? Math.max(a, Math.min(b, v)) : d; };
const keyStr = k => typeof k === 'string' && /^[A-Za-z0-9]{0,20}$/.test(k) ? k : '';
export function sanitizeDesign(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.parts)) throw new Error('形式がちがう');
  const out = { v: 1, name: String(raw.name || 'マイマシン').slice(0, 20), parts: [], code: typeof raw.code === 'string' ? raw.code.slice(0, 20000) : '', useCode: !!raw.useCode };
  const names = new Set();
  for (const p of raw.parts.slice(0, MAX_PARTS)) {
    if (!p || !PT[p.t]) continue;
    const c = (Array.isArray(p.c) ? p.c : [0, 0, 0]).slice(0, 3).map(v => Math.round(num(v, -40, 40, 0)));
    const r = (Array.isArray(p.r) ? p.r : [2, 0, 0]).slice(0, 3).map((v, i) => Math.round(num(v, 0, i ? 3 : 5, i ? 0 : 2)));
    while (r.length < 3) r.push(0);
    const def = defCfg(p.t), cfg = {};
    const src = p.cfg && typeof p.cfg === 'object' ? p.cfg : {};
    for (const k in def) {
      const dv = def[k], v = src[k];
      if (Array.isArray(dv)) cfg[k] = (Array.isArray(v) ? v : dv).slice(0, 3).map(x => Math.round(num(x, 1, 8, 1)));
      else if (typeof dv === 'number') cfg[k] = num(v, -100000, 100000, dv);
      else if (typeof dv === 'string') cfg[k] = typeof v === 'string' && v.length < 12 ? v : dv;
    }
    if (p.t === 'wheel') { cfg.radius = num(cfg.radius, .2, 1, .4); cfg.power = num(cfg.power, 0, 4000, 900); if (!['none', 'steer', 'rear', 'tank'].includes(cfg.steer)) cfg.steer = 'none'; cfg.grip = num(cfg.grip, .3, 4, 1.6); cfg.susp = num(cfg.susp, .3, 3, 1); }
    if (p.t === 'wing') { cfg.span = Math.round(num(cfg.span, 1, 6, 3)); cfg.inc = num(cfg.inc, -15, 15, 3); cfg.flapDeg = num(cfg.flapDeg, 0, 35, 15); }
    if (p.t === 'rotor') { cfg.thrust = num(cfg.thrust, 0, 8000, 3000); cfg.dir = cfg.dir < 0 ? -1 : 1; cfg.tilt = cfg.tilt ? 1 : 0; cfg.blade = num(cfg.blade, .6, 4, 2.4); cfg.react = num(cfg.react, 0, 1, 1); }
    if (p.t === 'thruster') cfg.force = num(cfg.force, 0, 8000, 2500);
    if (p.t === 'cannon') { cfg.speed = num(cfg.speed, 20, 90, 55); cfg.cool = num(cfg.cool, .3, 5, 1); }
    if (p.t === 'servo') { if (!['servo', 'free'].includes(cfg.mode)) cfg.mode = 'servo'; cfg.min = num(cfg.min, -180, 180, -180); cfg.max = num(cfg.max, -180, 180, 180); cfg.range = num(cfg.range, 0, 180, 45); cfg.stiff = num(cfg.stiff, .1, 5, 1); }
    if (p.t === 'spring') { cfg.travel = num(cfg.travel, .1, 1.5, .5); cfg.stiff = num(cfg.stiff, .1, 5, 1); cfg.damp = num(cfg.damp, .1, 5, 1); }
    if (p.t === 'block') { if (!/^#[0-9a-fA-F]{6}$/.test(cfg.color)) cfg.color = '#f2b84b'; }
    let n = String(p.n || '').replace(/[^\w]/g, '').slice(0, 16);
    if (!n || names.has(n) || /^\d/.test(n)) { let k = 1; while (names.has(p.t + k)) k++; n = p.t + k; }
    names.add(n);
    const b = {};
    for (const ch of PT[p.t].ch) {
      const sb = p.b && p.b[ch] || {};
      b[ch] = { p: keyStr(sb.p), n: keyStr(sb.n), m: sb.m === 'l' ? 'l' : 'd' };
    }
    out.parts.push({ t: p.t, c, r, cfg, n, b });
  }
  return out;
}
export function newPart(t, c, r, names) {
  const cfg = defCfg(t); let k = 1; while (names.has(t + k)) k++;
  return { t, c, r, cfg, n: t + k, b: defBind(t, cfg) };
}

// ---------- key-driven actuator values ----------
export function keyName(code) {
  if (!code) return '—';
  return code.replace(/^Key/, '').replace(/^Digit/, '').replace('ShiftLeft', 'Shift').replace('ShiftRight', '右Shift').replace('ControlLeft', 'Ctrl')
    .replace('ArrowUp', '↑').replace('ArrowDown', '↓').replace('ArrowLeft', '←').replace('ArrowRight', '→').replace('Space', 'Space');
}
export function chRange(p, ch) {
  const c = CH[ch];
  if (ch === 'angle') return [Math.min(p.cfg.min, p.cfg.max), Math.max(p.cfg.min, p.cfg.max)];
  return [c.min, c.max];
}
// lever: persistent state object {name:{ch:v}}
export function keyActuators(design, keys, lever, dt) {
  const a = {};
  for (const p of design.parts) {
    const chs = PT[p.t].ch; if (!chs.length) continue;
    const o = a[p.n] = {};
    for (const ch of chs) {
      const b = p.b[ch] || {}, [lo, hi] = chRange(p, ch), dir = (b.p && keys[b.p] ? 1 : 0) - (b.n && keys[b.n] ? 1 : 0);
      if (b.m === 'l') {
        const L = lever[p.n] || (lever[p.n] = {}); let v = L[ch] || 0;
        v += dir * CH[ch].rate * dt;
        L[ch] = v = Math.max(lo, Math.min(hi, v)); o[ch] = v;
      } else {
        const span = ch === 'angle' ? p.cfg.range : 1;
        o[ch] = Math.max(lo, Math.min(hi, dir * span));
      }
    }
  }
  return a;
}
export function sanitizeAct(design, a) {
  const out = {};
  if (!a || typeof a !== 'object') return out;
  for (const p of design.parts) {
    const src = a[p.n]; if (!src || typeof src !== 'object') continue;
    const o = out[p.n] = {};
    for (const ch of PT[p.t].ch) {
      let v = src[ch]; if (typeof v === 'boolean') v = v ? 1 : 0; v = Number(v);
      if (!Number.isFinite(v)) continue; const [lo, hi] = chRange(p, ch); o[ch] = Math.max(lo, Math.min(hi, v));
    }
  }
  return out;
}

// ---------- map ----------
export const WORLD = { half: 400, res: 4 };
const HILLS = [[150, -170, 75, 26], [-160, 120, 85, 34], [175, 150, 60, 18], [-140, -190, 65, 20], [70, 200, 50, 14], [-230, -40, 55, 24], [230, 10, 50, 16]];
const sstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export const RUNWAY = { z: -95, w: 28, x0: -210, x1: 210 };
export function groundH(x, z) {
  let h = 0;
  for (const [hx, hz, r, a] of HILLS) { const d2 = ((x - hx) ** 2 + (z - hz) ** 2) / (r * r); h += a * Math.exp(-d2 * 2.2); }
  h += 1.4 * Math.sin(x * .031 + 1) * Math.cos(z * .027) + .8 * Math.sin(z * .05 + x * .02);
  const plaza = 1 - sstep(55, 85, Math.hypot(x, z - 10));
  const rw = (1 - sstep(RUNWAY.w / 2 + 6, RUNWAY.w / 2 + 26, Math.abs(z - RUNWAY.z))) * (1 - sstep(RUNWAY.x1 + 5, RUNWAY.x1 + 30, Math.abs(x)));
  h *= 1 - Math.max(plaza, rw);
  const e = Math.max(Math.abs(x), Math.abs(z));
  if (e > 330) h += Math.pow(e - 330, 1.35) * .9;
  return h;
}
export function terrainData() {
  const { half, res } = WORLD, n = Math.round(half * 2 / res) + 1, v = new Float32Array(n * n * 3), idx = new Uint32Array((n - 1) * (n - 1) * 6);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const x = -half + i * res, z = -half + j * res, k = (j * n + i) * 3; v[k] = x; v[k + 1] = groundH(x, z); v[k + 2] = z; }
  let t = 0;
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) { const a = j * n + i, b = a + 1, c = a + n, d = c + 1; idx[t++] = a; idx[t++] = c; idx[t++] = b; idx[t++] = b; idx[t++] = c; idx[t++] = d; }
  return { v, idx, n };
}
// ramps: wedge [x,z,yaw,L,W,H] (rises toward -Z local i.e. you drive "forward" up it)
export const RAMPS = [[30, 45, 0, 12, 7, 2.4], [-45, -20, Math.PI / 2, 20, 9, 5.5], [70, -25, -Math.PI / 4, 14, 8, 3.5], [140, RUNWAY.z, Math.PI / 2, 16, 10, 3], [-20, 60, Math.PI, 10, 6, 1.6]];
export function rampPoints(r) {
  const [, , , L, W, H] = r, w = W / 2, l = L / 2;
  return [[-w, 0, l], [w, 0, l], [-w, 0, -l], [w, 0, -l], [-w, H, -l], [w, H, -l], [-w, -.6, l], [w, -.6, l], [-w, -.6, -l], [w, -.6, -l]];
}
// static boxes [x,z,yaw,w,h,d,color]
export const BOXES = [
  [0, -40, 0, 3, 7, 3, '#e86f5a'], [-14, -40, 0, 3, 5, 3, '#ffc04a'], [14, -40, 0, 3, 5, 3, '#ffc04a'],
  [-60, 45, .3, 14, 3, 2, '#8fb3ff'], [-62, 62, -.2, 2, 6, 2, '#e86f5a'], [55, 60, 0, 2, 9, 2, '#a77bff'],
  [100, 30, .5, 6, 2, 6, '#7ad07a'], [-100, -60, 0, 4, 12, 4, '#e8a05a'], [0, 115, 0, 30, 2.5, 3, '#8fb3ff'],
];
// dynamic crates [x,y,z]
export const CRATES = (() => { const o = []; let k = 0; for (let l = 0; l < 3; l++) for (let i = 0; i < 3 - l; i++) o.push([-25 + i * 1.3 + l * .65, .6 + l * 1.2, 20 + (k++ % 2) * .02]); for (let i = 0; i < 4; i++) o.push([25 + i * 1.3, .6, -15]); for (let i = 0; i < 3; i++) o.push([25.65 + i * 1.3, 1.8, -15]); return o; })();
export const SPAWNS = {
  base: (k) => ({ p: [-20 + (k % 6) * 8, 0, 30 + Math.floor(k / 6) * 10], yaw: 0, v: 0 }),
  runway: (k) => ({ p: [RUNWAY.x0 + 20, 0, RUNWAY.z - 8 + (k % 4) * 6], yaw: -Math.PI / 2, v: 0 }),
  sky: (k) => ({ p: [-260, 80, -40 + (k % 6) * 25], yaw: -Math.PI / 2, v: 32, air: true }),
};

// ---------- presets ----------
function P(t, c, f, cfg, n, b, s = 0, tp = 0) { const C = { ...defCfg(t), ...(cfg || {}) }; return { t, c, r: [f, s, tp], cfg: C, n, b: { ...defBind(t, C), ...(b || {}) } }; }
const d_ = (p, n) => ({ p, n, m: 'd' }), l_ = (p, n) => ({ p, n, m: 'l' });
const NOB = d_('', '');
export const EXAMPLES = {
  hover: `// 🚁 ヘリのホバー自動操縦（PID）
// Space/Shift: 目標高度 ↑↓   W/S: 前後   A/D: 左右   Q/E: 旋回
let target = 8, iErr = 0, iP = 0, iR = 0;
function update(dt, s, a) {
  if (s.keys.Space) target += 6 * dt;
  if (s.keys.ShiftLeft) target = Math.max(1, target - 6 * dt);
  // 高さ: P + I + D(上下の速さ)
  const err = target - s.alt;
  iErr = clamp(iErr + err * dt, -4, 4);
  const up = Math.max(0.3, s.upTilt);               // 傾いてると上向きの力が減るので補正
  const thr = clamp((0.42 + 0.06 * err + 0.03 * iErr - 0.12 * s.vel.y) / up, 0, 1);
  // 姿勢: 目標の傾き (度) に合わせる
  const wantPitch = s.keys.KeyW ? -12 : s.keys.KeyS ? 12 : 0;
  const wantRoll  = s.keys.KeyD ? 12 : s.keys.KeyA ? -12 : 0;
  iP = clamp(iP + (wantPitch - s.pitch) * dt, -20, 20);
  iR = clamp(iR + (wantRoll - s.roll) * dt, -20, 20);
  const pitch = clamp(0.05 * (wantPitch - s.pitch) + 0.02 * iP - 0.012 * s.angVel.pitch, -1, 1);
  const roll  = clamp(0.05 * (wantRoll - s.roll) + 0.02 * iR - 0.012 * s.angVel.roll, -1, 1);
  const wantYawRate = s.keys.KeyE ? 60 : s.keys.KeyQ ? -60 : 0;
  const yaw = clamp(0.02 * (wantYawRate - s.angVel.yaw), -1, 1);
  for (const r of ['rotor1', 'rotor2']) {
    if (!a[r]) continue;
    a[r].throttle = thr; a[r].pitch = pitch; a[r].roll = roll; a[r].yaw = yaw;
  }
  log('高度', s.alt.toFixed(1), '目標', target.toFixed(1));
}`,
  level: `// ✈️ 飛行機の水平オートパイロット
// W/S: スロットル（キー設定のまま）  ←→: 目標バンク角   ↑↓: 目標ピッチ
let wantPitch = 4;
function update(dt, s, a) {
  if (s.keys.ArrowUp) wantPitch = Math.max(-20, wantPitch - 20 * dt);
  if (s.keys.ArrowDown) wantPitch = Math.min(25, wantPitch + 20 * dt);
  const wantRoll = s.keys.ArrowRight ? 45 : s.keys.ArrowLeft ? -45 : 0;
  // ロール: 補助翼（左右の翼を逆向きに）
  const r = clamp(0.04 * (wantRoll - s.roll) - 0.01 * s.angVel.roll, -1, 1);
  if (a.wingL) a.wingL.flap = r;
  if (a.wingR) a.wingR.flap = -r;
  // ピッチ: 水平尾翼（+で尾が上がる = 機首下げ）
  const p = clamp(-0.06 * (wantPitch - s.pitch) + 0.015 * s.angVel.pitch, -1, 1);
  if (a.tailL) a.tailL.flap = p;
  if (a.tailR) a.tailR.flap = p;
  log('速度', s.kmh.toFixed(0), 'km/h  高度', s.alt.toFixed(0), 'm');
}`,
  aim: `// 🎯 自動照準タレット（一番近い相手を狙う）
// F: 撃つ（照準が合ってる時だけ自動でも撃つ）
const G = 9.81, V = 55;   // 重力, 砲弾の速さ (大砲の設定と合わせてな)
function update(dt, s, a) {
  const e = s.enemy;
  if (!e || !a.turret || !a.gun) return;
  // 左右: サーボは +で左回り、enemy.yaw は車体から見て +で右
  const yawT = clamp(-e.yaw, -180, 180);
  a.turret.angle = yawT;
  // 上下: 山なり弾道の角度を足す（enemy.pitch は車体から見た仰角）
  const d = Math.hypot(e.x, e.z), drop = 0.5 * Math.asin(clamp(G * d / (V * V), -1, 1)) * 180 / Math.PI;
  a.gun.angle = clamp(e.pitch + drop, -10, 40);
  const aimed = Math.abs(yawT - s.servo.turret) < 1.5 && Math.abs(a.gun.angle - s.servo.gun) < 1.5;
  if (aimed && e.dist < 160) a.cannon1.fire = true;
  log('距離', e.dist.toFixed(0), 'm  方位', e.yaw.toFixed(1), '°');
}`,
  blank: `// s = センサー, a = アクチュエーター（パーツ名で）
// 例: a.wheel1.drive = 1;  a.rotor1.throttle = 0.5;  a.cannon1.fire = true;
function update(dt, s, a) {
}`,
};
export const PRESETS = {
  car: () => ({ v: 1, name: 'こむぎカー', useCode: false, code: EXAMPLES.blank, parts: [
    P('core', [0, 1, -1], 2, {}, 'core'),
    P('block', [-1, 0, -3], 2, { size: [3, 1, 7], color: '#f29a3a' }, 'chassis'),
    P('block', [-1, 1, 1], 2, { size: [3, 1, 2], color: '#fff1d6' }, 'seat'),
    P('block', [-1, 1, -3], 2, { size: [3, 1, 1], color: '#ff6b5a' }, 'bumper'),
    P('wheel', [2, 0, -2], 0, { steer: 'steer' }, 'wheelFR', { steer: d_('KeyD', 'KeyA') }),
    P('wheel', [-2, 0, -2], 1, { steer: 'steer' }, 'wheelFL', { steer: d_('KeyD', 'KeyA') }),
    P('wheel', [2, 0, 2], 0, {}, 'wheelRR'),
    P('wheel', [-2, 0, 2], 1, {}, 'wheelRL'),
    P('thruster', [0, 0, 4], 4, { force: 2200 }, 'boost', { throttle: d_('ShiftLeft', '') }),
  ] }),
  plane: () => ({ v: 1, name: 'こむぎ号（飛行機）', useCode: false, code: EXAMPLES.level, parts: [
    P('block', [0, 0, -4], 2, { size: [1, 1, 9], color: '#fff6e8' }, 'body'),
    P('core', [0, 1, -2], 2, {}, 'core'),
    P('rotor', [0, 0, -5], 5, { thrust: 2600, tilt: 0, blade: 1.1, react: 0 }, 'prop', { throttle: l_('KeyW', 'KeyS'), pitch: NOB, roll: NOB, yaw: NOB }),
    P('wing', [-1, 0, -1], 1, { span: 4, inc: 2 }, 'wingL', { flap: d_('ArrowRight', 'ArrowLeft') }),
    P('wing', [1, 0, -1], 0, { span: 4, inc: 2 }, 'wingR', { flap: d_('ArrowLeft', 'ArrowRight') }),
    P('wing', [-1, 0, 3], 1, { span: 2, inc: 0, flapDeg: 20 }, 'tailL', { flap: d_('ArrowUp', 'ArrowDown') }),
    P('wing', [1, 0, 3], 0, { span: 2, inc: 0, flapDeg: 20 }, 'tailR', { flap: d_('ArrowUp', 'ArrowDown') }),
    P('wing', [0, 1, 3], 2, { span: 2, inc: 0, flapDeg: 20 }, 'fin', { flap: d_('KeyA', 'KeyD') }),
    P('wheel', [1, 0, 1], 0, { power: 0, radius: .35 }, 'gearR', { drive: NOB }),
    P('wheel', [-1, 0, 1], 1, { power: 0, radius: .35 }, 'gearL', { drive: NOB }),
    P('wheel', [1, 0, -4], 0, { power: 0, radius: .35, steer: 'steer' }, 'noseR', { drive: NOB, steer: d_('KeyD', 'KeyA') }),
    P('wheel', [-1, 0, -4], 1, { power: 0, radius: .35, steer: 'steer' }, 'noseL', { drive: NOB, steer: d_('KeyD', 'KeyA') }),
  ] }),
  heli: () => ({ v: 1, name: 'こむぎヘリ', useCode: true, code: EXAMPLES.hover, parts: [
    P('core', [0, 0, -3], 2, {}, 'core'),
    P('block', [-1, 0, -2], 2, { size: [3, 2, 4], color: '#5ab0ff' }, 'cabin'),
    P('block', [0, 1, 2], 2, { size: [1, 1, 5], color: '#5ab0ff' }, 'boom'),
    P('wing', [0, 2, 5], 2, { span: 1, inc: 0, flapDeg: 0 }, 'fin'),
    P('block', [-1, -1, -2], 2, { size: [1, 1, 4], color: '#444b5a' }, 'skidL'),
    P('block', [1, -1, -2], 2, { size: [1, 1, 4], color: '#444b5a' }, 'skidR'),
    P('rotor', [0, 2, 0], 2, { dir: 1, thrust: 3000, blade: 2.6 }, 'rotor1'),
    P('rotor', [0, 3, 0], 2, { dir: -1, thrust: 3000, blade: 2.6 }, 'rotor2'),
  ] }),
  tank: () => ({ v: 1, name: 'パン戦車', useCode: false, code: EXAMPLES.aim, parts: [
    P('block', [-2, 0, -3], 2, { size: [5, 1, 7], color: '#7c8a4a' }, 'hull'),
    P('core', [0, 1, 2], 2, {}, 'core'),
    ...[-2, 0, 2].flatMap((z, i) => [
      P('wheel', [3, 0, z], 0, { steer: 'tank', radius: .45, power: 1000 }, 'trackR' + (i + 1), { steer: d_('KeyD', 'KeyA'), brake: NOB }),
      P('wheel', [-3, 0, z], 1, { steer: 'tank', radius: .45, power: 1000 }, 'trackL' + (i + 1), { steer: d_('KeyD', 'KeyA'), brake: NOB })]),
    P('servo', [0, 1, -1], 2, { range: 0 }, 'turret', { angle: l_('ArrowLeft', 'ArrowRight') }),
    P('block', [-1, 2, -2], 2, { size: [3, 1, 3], color: '#95a35c' }, 'turretTop'),
    P('servo', [2, 2, -1], 0, { min: -10, max: 40, range: 0 }, 'gun', { angle: l_('ArrowUp', 'ArrowDown') }),
    P('cannon', [3, 2, -1], 0, {}, 'cannon1', { fire: d_('Space', '') }),
  ] }),
};
export const PRESET_NAMES = { car: '🚗 くるま', plane: '✈️ 飛行機', heli: '🚁 ヘリ', tank: '🍞 パン戦車' };

// ---------- sensors for user scripts ----------
const R2D = 180 / Math.PI;
// me: {pose:[x,y,z,qx,qy,qz,qw], lv:[..], av:[..]}, others: [[x,y,z,vx,vy,vz]], servo: {name: deg}
export function computeSensors(me, others, t, dt, keys, servo, parts) {
  const q = me.pose.slice(3, 7), P = me.pose.slice(0, 3), iq = qconj(q);
  const f = qrot(q, [0, 0, -1]), r = qrot(q, [1, 0, 0]), u = qrot(q, [0, 1, 0]);
  const lv = me.lv, wl = qrot(iq, me.av), vl = qrot(iq, lv);
  const speed = Math.hypot(lv[0], lv[1], lv[2]);
  let enemy = null, best = Infinity;
  for (const o of others) {
    const d = [o[0] - P[0], o[1] - P[1], o[2] - P[2]], dist = Math.hypot(d[0], d[1], d[2]);
    if (dist < best) {
      best = dist; const dl = qrot(iq, d);
      enemy = { dist, x: d[0], y: d[1], z: d[2], yaw: Math.atan2(dl[0], -dl[2]) * R2D, pitch: Math.atan2(dl[1], Math.hypot(dl[0], dl[2])) * R2D,
        elev: Math.atan2(d[1], Math.hypot(d[0], d[2])) * R2D, vel: { x: o[3] || 0, y: o[4] || 0, z: o[5] || 0 } };
    }
  }
  return {
    t, dt, speed, kmh: speed * 3.6,
    vel: { x: lv[0], y: lv[1], z: lv[2] }, fwd: -vl[2], right: vl[0], up: vl[1],
    pos: { x: P[0], y: P[1], z: P[2] }, alt: P[1] - groundH(P[0], P[2]),
    pitch: Math.asin(Math.max(-1, Math.min(1, f[1]))) * R2D, roll: Math.atan2(-r[1], u[1]) * R2D, yaw: Math.atan2(f[0], -f[2]) * R2D,
    upTilt: u[1],
    angVel: { pitch: wl[0] * R2D, roll: -wl[2] * R2D, yaw: -wl[1] * R2D },
    keys: { ...keys }, enemy, servo: { ...servo }, parts: { ...parts },
  };
}
// angle (deg) of child body relative to parent around a body-local axis
export function jointAngle(qp, qc, axis) {
  const rel = qmul(qconj(qp), qc); const s = rel[0] * axis[0] + rel[1] * axis[1] + rel[2] * axis[2];
  let a = 2 * Math.atan2(s, rel[3]) * R2D; if (a > 180) a -= 360; if (a < -180) a += 360; return a;
}
