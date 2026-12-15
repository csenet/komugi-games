// こむぎガレージ main: three.js rendering, garage editor, input, code worker, game modes, PeerJS rooms.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import {
  U, MAX_PARTS, PT, CH, FACES, faceIndex, cellsOf, key3, analyzeDesign, sanitizeDesign, newPart, keyName,
  keyActuators, sanitizeAct, terrainData, RAMPS, rampPoints, BOXES, RUNWAY, groundH, SPAWNS,
  PRESETS, PRESET_NAMES, EXAMPLES, computeSensors, jointAngle, qrot,
} from './core.js';
import { Sim, DT } from './sim.js';

const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const COLORS = ['#ff7a59', '#4cc3b5', '#ffd24a', '#a77bff', '#5ab0ff', '#7ad07a'];
const PREFIX = 'komugi-garage-v1-';
const LS_CUR = 'komugi-garage-cur', LS_SAVED = 'komugi-garage-saved', LS_NAME = 'komugi-garage-name';
const PAL = ['block', 'wheel', 'servo', 'spring', 'thruster', 'wing', 'rotor', 'cannon'];
// race course: [x, z]; gate 0 is start/finish
const RACE = [[0, 0], [40, -60], [115, -95], [-120, -95], [-110, -20], [-70, 80], [30, 60]];
const RACE_R = 8;

let RAPIER = null;
let mode = 'garage';            // 'garage' | 'drive'
let gmode = 'free';
let net = { role: 'solo', peer: null, conns: new Map(), conn: null, code: '' };
let myPid = 'h', roster = [];    // [{pid,name,color,slot,vid,kills,deaths,cp,lapStart,best,last}]
let snap = null, snapTime = 0;    // latest state for rendering
const vdefs = new Map();          // vid -> {design, owner}
let H = null;                     // host data (solo or host)
const toastEl = $('toast'); let toastT = 0;
function toast(msg, ms = 2200) { toastEl.textContent = msg; toastEl.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove('on'), ms); }
function feed(msg) { const d = document.createElement('div'); d.className = 'chip'; d.textContent = msg; $('feed').appendChild(d); setTimeout(() => d.remove(), 4100); while ($('feed').children.length > 5) $('feed').firstChild.remove(); }

// ================= sound =================
let AC = null, muted = localStorage.getItem('komugi-garage-mute') === '1';
$('mute').textContent = muted ? '🔇' : '🔊';
$('mute').onclick = () => { muted = !muted; localStorage.setItem('komugi-garage-mute', muted ? '1' : '0'); $('mute').textContent = muted ? '🔇' : '🔊'; };
function sfx(kind) {
  if (muted) return;
  try {
    AC = AC || new AudioContext(); const t = AC.currentTime, g = AC.createGain(); g.connect(AC.destination);
    if (kind === 'boom') {
      const n = AC.createBufferSource(), b = AC.createBuffer(1, AC.sampleRate * .4, AC.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 2);
      n.buffer = b; const f = AC.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900; n.connect(f); f.connect(g);
      g.gain.setValueAtTime(.35, t); n.start(t);
    } else {
      const o = AC.createOscillator(); o.connect(g);
      if (kind === 'fire') { o.type = 'square'; o.frequency.setValueAtTime(220, t); o.frequency.exponentialRampToValueAtTime(60, t + .15); g.gain.setValueAtTime(.12, t); g.gain.exponentialRampToValueAtTime(.001, t + .18); o.start(t); o.stop(t + .2); }
      else if (kind === 'cp') { o.type = 'triangle'; o.frequency.setValueAtTime(660, t); o.frequency.setValueAtTime(990, t + .08); g.gain.setValueAtTime(.15, t); g.gain.exponentialRampToValueAtTime(.001, t + .25); o.start(t); o.stop(t + .26); }
      else { o.type = 'sine'; o.frequency.setValueAtTime(520, t); g.gain.setValueAtTime(.1, t); g.gain.exponentialRampToValueAtTime(.001, t + .12); o.start(t); o.stop(t + .13); }
    }
  } catch {}
}

// ================= three setup =================
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const camera = new THREE.PerspectiveCamera(60, 1, .1, 2500);
const world = new THREE.Scene(), garage = new THREE.Scene();
function themeColors() { const dark = document.documentElement.getAttribute('data-theme') === 'dark'; return dark ? { sky: 0x1b2a36, gbg: 0x182226, floor: 0x223035 } : { sky: 0xbfe3f5, gbg: 0xe9f6f3, floor: 0xd9ece8 }; }
function applyTheme() { const c = themeColors(); world.background = new THREE.Color(c.sky); world.fog = new THREE.Fog(c.sky, 200, 900); garage.background = new THREE.Color(c.gbg); gFloor.material.color.set(c.floor); }
for (const sc of [world, garage]) {
  sc.add(new THREE.HemisphereLight(0xffffff, 0x6a7a5a, 1.1));
}
const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 300 }); world.add(sun, sun.target);
const gsun = new THREE.DirectionalLight(0xffffff, 1.4); gsun.position.set(6, 12, 8); gsun.castShadow = true; garage.add(gsun);
const gFloor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.MeshStandardMaterial({ color: 0xd9ece8 })); gFloor.rotation.x = -Math.PI / 2; gFloor.receiveShadow = true; garage.add(gFloor);
const gGrid = new THREE.GridHelper(14, 28, 0x4cc3b5, 0x88aaa5); gGrid.position.y = .003; garage.add(gGrid);
applyTheme(); addEventListener('k-theme', applyTheme);
const orbit = new OrbitControls(camera, canvas);
orbit.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: null };
orbit.target.set(0, 1, 0); orbit.enableDamping = true; orbit.maxDistance = 30; orbit.minDistance = 3;

// ---------- world geometry ----------
function buildWorld() {
  const T = terrainData(), g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(T.v, 3)); g.setIndex(new THREE.BufferAttribute(T.idx, 1));
  const col = new Float32Array(T.v.length), c = new THREE.Color();
  for (let i = 0; i < T.v.length; i += 3) {
    const x = T.v[i], y = T.v[i + 1], z = T.v[i + 2];
    if (Math.abs(z - RUNWAY.z) < RUNWAY.w / 2 && Math.abs(x) < RUNWAY.x1) c.set(Math.abs(z - RUNWAY.z) < .8 && Math.floor(x / 6) % 2 === 0 ? 0xeeeeee : 0x55595f);
    else if (Math.hypot(x, z - 10) < 55) c.set(0xd8c08a);
    else if (y > 40) c.set(0xf4f4f4);
    else c.setHSL(.28 - y * .002, .45, .42 + Math.sin(x * .3) * Math.cos(z * .3) * .03 + y * .003);
    col[i] = c.r; col[i + 1] = c.g; col[i + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .95 })); m.receiveShadow = true; world.add(m);
  for (const r of RAMPS) {
    const rm = new THREE.Mesh(new ConvexGeometry(rampPoints(r).map(p => new THREE.Vector3(...p))), new THREE.MeshStandardMaterial({ color: 0xf2b84b, roughness: .7 }));
    rm.position.set(r[0], groundH(r[0], r[1]), r[1]); rm.rotation.y = r[2]; rm.castShadow = rm.receiveShadow = true; world.add(rm);
  }
  for (const o of BOXES) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(o[3], o[4] + .6, o[5]), new THREE.MeshStandardMaterial({ color: o[6] }));
    b.position.set(o[0], groundH(o[0], o[1]) + o[4] / 2 - .3, o[1]); b.rotation.y = o[2]; b.castShadow = b.receiveShadow = true; world.add(b);
  }
  // race gates
  RACE.forEach(([x, z], i) => {
    const [nx, nz] = RACE[(i + 1) % RACE.length];
    const ring = new THREE.Mesh(new THREE.TorusGeometry(RACE_R, .35, 8, 40), new THREE.MeshStandardMaterial({ color: i ? 0x4cc3b5 : 0xff7a59, transparent: true, opacity: .5, emissive: 0x000000 }));
    ring.position.set(x, groundH(x, z) + RACE_R * .75, z); ring.rotation.y = Math.atan2(nx - x, nz - z); ring.visible = false;
    world.add(ring); gates.push(ring);
  });
}
const gates = [];
const crateMat = new THREE.MeshStandardMaterial({ color: 0xc9894a }), crateGeo = new THREE.BoxGeometry(1.2, 1.2, 1.2);
const crateMeshes = [];

// ---------- part meshes ----------
const matCache = new Map();
const mat = (c, extra) => { const k = c + (extra ? JSON.stringify(extra) : ''); if (!matCache.has(k)) matCache.set(k, new THREE.MeshStandardMaterial({ color: c, roughness: .6, ...(extra || {}) })); return matCache.get(k); };
const Q = q => new THREE.Quaternion(q[0], q[1], q[2], q[3]);
// returns Object3D in body frame (origin = core center); userData.pi
function makePart(p, I, pi, ghost) {
  const g = new THREE.Group(); g.userData.pi = pi;
  const add = (geo, m, pos, rot) => { const o = new THREE.Mesh(geo, ghost ? ghostMat : m); if (pos) o.position.set(...pos); if (rot) o.rotation.set(...rot); o.castShadow = !ghost; o.userData.pi = pi; return o; };
  const inner = new THREE.Group(); inner.quaternion.copy(Q(I.q));
  if (p.t === 'wheel') {
    const r = p.cfg.radius, steerG = new THREE.Group(), spinG = new THREE.Group(), w = new THREE.Group(); w.quaternion.copy(Q(I.q));
    w.add(add(new THREE.CylinderGeometry(r, r, .26, 22), mat('#2b2b30')), add(new THREE.CylinderGeometry(r * .55, r * .55, .28, 12), mat('#d9d9de')), add(new THREE.BoxGeometry(r * 1.2, .3, .08), mat('#f2b84b')));
    spinG.add(w); steerG.add(spinG); g.add(steerG); g.position.set(...I.center);
    g.userData.wheel = { steerG, spinG, axle: new THREE.Vector3(...I.ax.y.map(Math.round)).normalize() };
    return g;
  }
  g.position.set(...I.center); g.add(inner);
  const s = U * .9;
  switch (p.t) {
    case 'block': { const z = p.cfg.size; g.quaternion.identity(); inner.add(add(new THREE.BoxGeometry(z[0] * U * .98, z[1] * U * .98, z[2] * U * .98), mat(p.cfg.color))); break; }
    case 'core': {
      inner.add(add(new THREE.BoxGeometry(U * .98, U * .98, U * .98), mat('#ff9a3a')));
      for (const x of [-.11, .11]) inner.add(add(new THREE.BoxGeometry(.06, .08, .02), mat('#222'), [x, .05, -U * .5]));
      for (const y of [-.12, .12]) inner.add(add(new THREE.BoxGeometry(U, .04, .04), mat('#3a2410'), [0, y + .12, U * .3]));
      inner.add(add(new THREE.BoxGeometry(.18, .08, .02), mat('#fff6e8'), [0, -.08, -U * .5]));
      break;
    }
    case 'servo': inner.add(add(new THREE.BoxGeometry(s, s * .6, s), mat('#6b7380'), [0, -s * .2, 0]), add(new THREE.CylinderGeometry(s * .35, s * .35, s * .45, 16), mat('#ffd24a'), [0, s * .3, 0])); break;
    case 'spring': inner.add(add(new THREE.CylinderGeometry(s * .45, s * .45, s * .3, 14), mat('#6b7380'), [0, -s * .3, 0])); for (let k = 0; k < 3; k++) inner.add(add(new THREE.TorusGeometry(s * .3, .03, 6, 16), mat('#4cc3b5'), [0, -s * .1 + k * .1, 0], [Math.PI / 2, 0, 0])); break;
    case 'thruster': {
      inner.add(add(new THREE.CylinderGeometry(s * .35, s * .5, s, 16), mat('#59606b')));
      const fl = add(new THREE.ConeGeometry(s * .3, 1, 12), mat('#ff8a3a', { emissive: 0xff6a00, emissiveIntensity: 1.2, transparent: true, opacity: .85 }), [0, s * .5 + .5, 0], [Math.PI, 0, 0]);
      fl.castShadow = false; inner.add(fl); g.userData.flame = fl; fl.visible = false; break;
    }
    case 'wing': inner.add(add(new THREE.BoxGeometry(.08, p.cfg.span * U * .98, 2 * U * .98), mat('#e8f1ff'))); break;
    case 'rotor': {
      inner.add(add(new THREE.CylinderGeometry(s * .3, s * .45, s * .7, 14), mat('#59606b')));
      const sp = new THREE.Group(); sp.position.y = s * .45; const b = p.cfg.blade;
      sp.add(add(new THREE.BoxGeometry(b * 2, .03, .16), mat(p.cfg.dir > 0 ? '#3a3f48' : '#4a3f38')), add(new THREE.BoxGeometry(.16, .03, b * 2), mat(p.cfg.dir > 0 ? '#3a3f48' : '#4a3f38')));
      inner.add(sp); g.userData.spin = sp; g.userData.dir = p.cfg.dir; break;
    }
    case 'cannon': inner.add(add(new THREE.BoxGeometry(s, s * .8, s), mat('#c9894a')), add(new THREE.CylinderGeometry(.12, .15, 1.1, 14), mat('#5a3a1a'), [0, .05, -.55], [Math.PI / 2, 0, 0])); break;
  }
  return g;
}
const ghostMat = new THREE.MeshStandardMaterial({ color: 0x4cc3b5, transparent: true, opacity: .45, depthWrite: false });

// vehicle mesh: one group per rigid body; all bodies share the core frame at spawn
function makeVehicle(design, owner) {
  const A = analyzeDesign(design), root = new THREE.Group(), bodies = A.bodies.map(() => { const g = new THREE.Group(); root.add(g); return g; });
  const parts = design.parts.map((p, i) => { const bi = A.partBody[i]; if (bi < 0) return null; const m = makePart(p, A.info[i], i); bodies[bi].add(m); return m; });
  const R = { root, bodies, parts, design, A, owner, label: null, init: false };
  if (owner) { R.label = makeLabel(owner); world.add(R.label); }
  world.add(root); return R;
}
function makeLabel(owner) {
  const P = roster.find(p => p.pid === owner), name = owner === 'dummy' ? '🎯 まと' : P ? P.name : '？', color = P ? P.color : '#ffffff';
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 64; const x = cv.getContext('2d');
  x.font = 'bold 30px sans-serif'; x.textAlign = 'center'; x.lineWidth = 6; x.strokeStyle = '#000a'; x.strokeText(name, 128, 42); x.fillStyle = color; x.fillText(name, 128, 42);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), depthTest: false, transparent: true })); s.scale.set(4, 1, 1); s.renderOrder = 9; s.userData.name = name; return s;
}

// ================= design / garage editor =================
let design = loadCur(), A = analyzeDesign(design);
let tool = 'block', mirror = false, rot = 0, tilt = 0, sel = -1, undoStack = [];
let gGroup = null, ghost = null, hover = null;
function loadCur() { try { const d = JSON.parse(localStorage.getItem(LS_CUR)); if (d) return sanitizeDesign(d); } catch {} return PRESETS.car(); }
function saveCur() { try { localStorage.setItem(LS_CUR, JSON.stringify(design)); } catch {} }
function pushUndo() { undoStack.push(JSON.stringify(design)); if (undoStack.length > 60) undoStack.shift(); }
function setDesign(d, keepSel) { design = sanitizeDesign(d); A = analyzeDesign(design); if (!keepSel || sel >= design.parts.length) sel = -1; saveCur(); rebuildGarage(); renderInsp(); renderDesignInfo(); }
function rebuildGarage() {
  if (gGroup) garage.remove(gGroup);
  gGroup = new THREE.Group(); garage.add(gGroup);
  const core = design.parts[A.coreIdx]; let minY = 0;
  design.parts.forEach((p, i) => { for (const c of A.info[i].cells) minY = Math.min(minY, (c[1] - (core ? core.c[1] : 0)) * U - U / 2); });
  design.parts.forEach((p, i) => { if (p.t === 'wheel' && core) minY = Math.min(minY, A.info[i].center[1] - p.cfg.radius); });
  gGroup.position.y = -minY;
  design.parts.forEach((p, i) => {
    const m = makePart(p, A.info[i], i); gGroup.add(m);
    if (i === sel || A.partBody[i] < 0) m.traverse(o => { if (o.isMesh) { o.material = o.material.clone(); o.material.emissive = new THREE.Color(i === sel ? 0x2a9d8f : 0x993322); o.material.emissiveIntensity = .7; } });
  });
}
function renderDesignInfo() {
  $('pcount').textContent = `${design.parts.length}/${MAX_PARTS}`;
  $('derr').textContent = A.ok ? '' : '⚠️ ' + A.errors.join(' ／ ');
  if (document.activeElement !== $('dname')) $('dname').value = design.name;
  if (document.activeElement !== $('code')) $('code').value = design.code;
  $('useCode').checked = design.useCode;
}
// palette
PAL.forEach((t, k) => { const b = document.createElement('button'); b.dataset.t = t; b.innerHTML = `${PT[t].emoji} ${PT[t].label.replace(/（.*/, '')}<kbd>${k + 1}</kbd>`; b.onclick = () => setTool(t); $('palGrid').appendChild(b); });
function setTool(t) { tool = t; document.querySelectorAll('#palGrid button').forEach(b => b.classList.toggle('on', b.dataset.t === t)); $('toolSel').classList.toggle('on', t === 'sel'); updateHelp(); }
$('toolSel').onclick = () => setTool('sel');
$('toolMirror').onclick = () => { mirror = !mirror; $('toolMirror').classList.toggle('on', mirror); };
$('undo').onclick = undo;
function undo() { const s = undoStack.pop(); if (s) setDesign(JSON.parse(s), true); }
setTool('block');
for (const [k, n] of Object.entries(PRESET_NAMES)) $('presetSel').add(new Option(n, k));
$('presetLoad').onclick = () => { pushUndo(); setDesign(PRESETS[$('presetSel').value]()); toast(PRESET_NAMES[$('presetSel').value] + ' をよみこんだで'); };
$('dname').oninput = () => { design.name = $('dname').value.slice(0, 20) || 'マイマシン'; saveCur(); };
$('clearAll').onclick = () => { if (!confirm('ぜんぶけす？（コアだけのこる）')) return; pushUndo(); setDesign({ ...design, parts: [newPart('core', [0, 1, 0], [2, 0, 0], new Set())] }); };
function savedAll() { try { return JSON.parse(localStorage.getItem(LS_SAVED)) || {}; } catch { return {}; } }
function refreshSaved() { const s = $('savedSel'); s.length = 1; for (const k of Object.keys(savedAll())) s.add(new Option(k, k)); }
refreshSaved();
$('save').onclick = () => { const all = savedAll(); all[design.name] = design; localStorage.setItem(LS_SAVED, JSON.stringify(all)); refreshSaved(); $('savedSel').value = design.name; toast('「' + design.name + '」を保存したで'); };
$('loadSaved').onclick = () => { const d = savedAll()[$('savedSel').value]; if (d) { pushUndo(); setDesign(d); } };
$('delSaved').onclick = () => { const k = $('savedSel').value; if (!k) return; const all = savedAll(); delete all[k]; localStorage.setItem(LS_SAVED, JSON.stringify(all)); refreshSaved(); };
// share codes
const enc = o => 'KG1:' + btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o))));
const dec = s => { s = s.trim(); if (!s.startsWith('KG1:')) throw new Error('KG1: で始まるコードを貼ってな'); return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(s.slice(4)), c => c.charCodeAt(0)))); };
$('share').onclick = () => { $('shareTxt').value = enc(design); $('shareNote').textContent = ''; $('shareModal').classList.remove('hidden'); };
$('shareCopy').onclick = () => { navigator.clipboard?.writeText($('shareTxt').value).then(() => toast('コピーしたで')); };
$('shareLoad').onclick = () => { try { const d = sanitizeDesign(dec($('shareTxt').value)); d.useCode = false; pushUndo(); setDesign(d); $('shareModal').classList.add('hidden'); toast('よみこんだで（自動操縦はオフ）'); } catch (e) { $('shareNote').textContent = '読めへんかった：' + e.message; } };
$('shareClose').onclick = () => $('shareModal').classList.add('hidden');

// placement
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
function pickGarage(ev) {
  if (!gGroup) return null;
  const r = canvas.getBoundingClientRect(); ndc.set((ev.clientX - r.left) / r.width * 2 - 1, -(ev.clientY - r.top) / r.height * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hits = ray.intersectObjects(gGroup.children, true); if (!hits.length) return null;
  let h = null, o = null;
  for (const x of hits) { let q = x.object; while (q && q.userData.pi === undefined) q = q.parent; if (q && q.userData.pi >= 0) { h = x; o = q; break; } }
  if (!o) return null;
  const pi = o.userData.pi, core = design.parts[A.coreIdx] ? design.parts[A.coreIdx].c : [0, 0, 0];
  const lp = gGroup.worldToLocal(h.point.clone()), cf = [lp.x / U + core[0], lp.y / U + core[1], lp.z / U + core[2]];
  let best = null, bd = Infinity; for (const c of A.info[pi].cells) { const d = (c[0] - cf[0]) ** 2 + (c[1] - cf[1]) ** 2 + (c[2] - cf[2]) ** 2; if (d < bd) { bd = d; best = c; } }
  const dv = [cf[0] - best[0], cf[1] - best[1], cf[2] - best[2]], ax = [0, 1, 2].reduce((a, k) => Math.abs(dv[k]) > Math.abs(dv[a]) ? k : a, 0);
  const n = [0, 0, 0]; n[ax] = Math.sign(dv[ax]) || 1;
  return { pi, cell: best, n, target: [best[0] + n[0], best[1] + n[1], best[2] + n[2]] };
}
function occupancy(skip) { const m = new Map(); design.parts.forEach((p, i) => { if (i !== skip) for (const c of A.info[i].cells) m.set(key3(c), i); }); return m; }
function candidate(h) { const names = new Set(design.parts.map(p => p.n)); return newPart(tool, h.target, [faceIndex(h.n), rot, tilt], names); }
function fits(p, occ) { return cellsOf(p).every(c => !occ.has(key3(c)) && Math.abs(c[0]) < 40 && Math.abs(c[1]) < 40 && Math.abs(c[2]) < 40); }
function mirrorOf(p) {
  const cx = design.parts[A.coreIdx] ? design.parts[A.coreIdx].c[0] : 0, f = p.r[0], m = JSON.parse(JSON.stringify(p));
  m.r = [f === 0 ? 1 : f === 1 ? 0 : f, p.r[1], p.r[2]];
  const want = new Set(cellsOf(p).map(c => key3([2 * cx - c[0], c[1], c[2]])));
  for (let dx = -8; dx <= 8; dx++) { m.c = [2 * cx - p.c[0] + dx, p.c[1], p.c[2]]; const got = cellsOf(m); if (got.length === want.size && got.every(c => want.has(key3(c)))) return m; }
  m.c = [2 * cx - p.c[0], p.c[1], p.c[2]]; return m;
}
function placeAt(h) {
  if (design.parts.length >= MAX_PARTS) { toast(`パーツは${MAX_PARTS}こまで`); return; }
  const p = candidate(h), occ = occupancy(-1); if (!fits(p, occ)) { toast('そこはぶつかるで'); return; }
  pushUndo(); design.parts.push(p);
  if (mirror) {
    const m = mirrorOf(p), occ2 = new Map(occ); for (const c of cellsOf(p)) occ2.set(key3(c), -2);
    if (key3(m.c) !== key3(p.c) && fits(m, occ2) && design.parts.length < MAX_PARTS) { const names = new Set(design.parts.map(q => q.n)); let k = 1; while (names.has(p.t + k)) k++; m.n = p.t + k; if (m.t === 'rotor') m.cfg.dir = -m.cfg.dir; design.parts.push(m); }
  }
  sel = design.parts.indexOf(p); setDesign(design, true); sfx('click');
}
function removeAt(pi) { if (design.parts[pi].t === 'core') { toast('コアはけされへん'); return; } pushUndo(); design.parts.splice(pi, 1); sel = -1; setDesign(design); }
function updateGhost(ev) {
  if (ghost && gGroup) { gGroup.remove(ghost); } ghost = null;
  if (!gGroup || mode !== 'garage' || tool === 'sel' || !ev) return;
  const h = pickGarage(ev); hover = h; if (!h) return;
  const p = candidate(h), names = design.parts; void names;
  const tmp = { ...design, parts: [...design.parts, p] }, TA = analyzeDesign(tmp), I = TA.info[TA.info.length - 1];
  ghost = makePart(p, I, -1, true); gGroup.add(ghost);
  if (!fits(p, occupancy(-1))) ghost.traverse(o => { if (o.isMesh) o.material = new THREE.MeshBasicMaterial({ color: 0xff4444, transparent: true, opacity: .35 }); });
}
let down = null;
canvas.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, b: e.button }; canvas.focus(); if (mode === 'drive' && e.button === 0) camDrag = { x: e.clientX, y: e.clientY }; ensureAudio(); });
canvas.addEventListener('pointermove', e => {
  if (mode === 'garage') updateGhost(e);
  if (camDrag) { cam.yawOff -= (e.clientX - camDrag.x) * .006; cam.pitch = clamp(cam.pitch + (e.clientY - camDrag.y) * .004, -.2, 1.3); camDrag = { x: e.clientX, y: e.clientY }; cam.dragT = performance.now(); }
});
addEventListener('pointerup', e => {
  camDrag = null; if (!down || mode !== 'garage' || e.target !== canvas) { down = null; return; }
  const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6, b = down.b; down = null; if (moved) return;
  const h = pickGarage(e);
  if (b === 2) { if (h) removeAt(h.pi); return; }
  if (b !== 0) return;
  if (!h) { sel = -1; rebuildGarage(); renderInsp(); return; }
  if (tool === 'sel' || e.ctrlKey || e.metaKey) { sel = h.pi; rebuildGarage(); renderInsp(); return; }
  placeAt(h); updateGhost(e);
});
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('wheel', e => { if (mode === 'drive') { cam.dist = clamp(cam.dist * (e.deltaY > 0 ? 1.1 : .9), 4, 60); e.preventDefault(); } }, { passive: false });
function ensureAudio() { if (!muted && !AC) { try { AC = new AudioContext(); } catch {} } }
function updateHelp() {
  if (mode !== 'garage') return;
  $('garHelp').innerHTML = tool === 'sel' ? '👆 パーツをクリックして設定。右クリックでけす。' :
    `${PT[tool].emoji} ${esc(PT[tool].label)}：くっつけたい面をクリック。<kbd>R</kbd> 回す(${rot}) <kbd>T</kbd> 倒す(${tilt})${mirror ? '　🪞左右対称ON' : ''}`;
}

// ---------- inspector ----------
const FIELDS = {
  block: [['size', 'おおきさ xyz', 'size'], ['color', 'いろ', 'color']],
  wheel: [['radius', '半径 m', 'n', .2, 1, .05], ['power', 'パワー', 'n', 0, 4000, 100], ['steer', 'ハンドル', 's', ['none', 'steer', 'rear', 'tank'], ['なし', '前輪', '後輪', '戦車']], ['grip', 'グリップ', 'n', .3, 4, .1], ['susp', 'サスの硬さ', 'n', .3, 3, .1]],
  servo: [['mode', 'モード', 's', ['servo', 'free'], ['サーボ', 'フリー（ヒンジ）']], ['min', '最小°', 'n', -180, 180, 5], ['max', '最大°', 'n', -180, 180, 5], ['range', 'キーで動く角度°', 'n', 0, 180, 5], ['stiff', '力', 'n', .1, 5, .1]],
  spring: [['travel', 'のび m', 'n', .1, 1.5, .05], ['stiff', '硬さ', 'n', .1, 5, .1], ['damp', 'ダンパー', 'n', .1, 5, .1]],
  thruster: [['force', '推力 N', 'n', 0, 8000, 100]],
  wing: [['span', 'はば（マス）', 'n', 1, 6, 1], ['inc', '取付角°', 'n', -15, 15, 1], ['flapDeg', 'フラップ角°', 'n', 0, 35, 1]],
  rotor: [['thrust', '推力 N', 'n', 0, 8000, 100], ['dir', '回転', 's', [1, -1], ['右回り', '左回り']], ['tilt', 'ピッチ/ロール制御', 's', [1, 0], ['あり', 'なし（プロペラ）']], ['blade', 'ブレード m', 'n', .6, 4, .1], ['react', '反トルク', 'n', 0, 1, .1]],
  cannon: [['speed', '弾の速さ', 'n', 20, 90, 1], ['cool', 'クールダウン秒', 'n', .3, 5, .1]],
  core: [],
};
let waitBind = null;
function renderInsp() {
  const el = $('insp'), p = design.parts[sel];
  if (!p) { el.innerHTML = '<div class="sec"><h3>🔍 パーツ設定</h3><div class="small">「👆 えらぶ」かCtrl+クリックでパーツを選ぶと、ここで設定とキーをかえられるで。<br>コアの前（こむぎの顔がある方）が前進方向。</div></div>'; return; }
  let h = `<div class="sec"><h3>${PT[p.t].emoji} ${esc(PT[p.t].label)}</h3><div class="row"><label>なまえ</label><input class="k-input" id="pn" value="${esc(p.n)}" maxlength="16" style="width:130px"></div>`;
  for (const f of FIELDS[p.t]) {
    const [k, lab, type] = f, v = p.cfg[k];
    if (type === 'size') h += `<div class="row"><label>${lab}</label>${[0, 1, 2].map(i => `<input class="k-input" type="number" min="1" max="8" step="1" data-sz="${i}" value="${v[i]}" style="width:52px">`).join('')}</div>`;
    else if (type === 'color') h += `<div class="row"><label>${lab}</label><input type="color" data-k="${k}" value="${v}"></div>`;
    else if (type === 'n') h += `<div class="row"><label>${lab}</label><input class="k-input" type="number" data-k="${k}" min="${f[3]}" max="${f[4]}" step="${f[5]}" value="${+(+v).toFixed(3)}"></div>`;
    else h += `<div class="row"><label>${lab}</label><select class="k-select" data-k="${k}" data-num="${typeof f[3][0] === 'number' ? 1 : ''}">${f[3].map((o, i) => `<option value="${o}" ${o == v ? 'selected' : ''}>${f[4][i]}</option>`).join('')}</select></div>`;
  }
  h += `<div class="row"><button class="k-btn k-btn--sm k-btn--ghost" id="pdel" ${p.t === 'core' ? 'disabled' : ''}>🗑 けす</button></div></div>`;
  if (PT[p.t].ch.length) {
    h += `<div class="sec"><h3>⌨️ キー</h3><div class="small">＋キー／−キー。「レバー」は押してる間だけ値が動いて、離しても残る（スロットル向き）。</div>`;
    for (const ch of PT[p.t].ch) {
      const b = p.b[ch];
      h += `<div class="bind"><span>${esc(CH[ch].label)}</span><button data-bk="${ch}:p">${esc(keyName(b.p))}</button><button data-bk="${ch}:n">${esc(keyName(b.n))}</button>
        <select data-bm="${ch}"><option value="d" ${b.m === 'd' ? 'selected' : ''}>押す間</option><option value="l" ${b.m === 'l' ? 'selected' : ''}>レバー</option></select></div>`;
    }
    h += `<div class="small">ボタンを押してからキーを押す。Esc で空にする。コードで操縦するなら a.${esc(p.n)}.${PT[p.t].ch[0]} で書きかえられる。</div></div>`;
  }
  el.innerHTML = h;
  const commit = () => { pushUndo(); setDesign(design, true); };
  $('pn').onchange = e => { const n = e.target.value.replace(/[^\w]/g, ''); if (!n || /^\d/.test(n) || design.parts.some((q, i) => i !== sel && q.n === n)) { toast('その名前はつかえへん（英数字・かぶりなし）'); e.target.value = p.n; return; } p.n = n; commit(); };
  el.querySelectorAll('[data-sz]').forEach(i => i.onchange = () => { const sz = p.cfg.size.slice(); sz[+i.dataset.sz] = clamp(Math.round(+i.value || 1), 1, 8); const old = p.cfg.size; p.cfg.size = sz; if (!fits(p, occupancy(sel))) { p.cfg.size = old; toast('ぶつかるので大きくできへん'); renderInsp(); return; } commit(); });
  el.querySelectorAll('[data-k]').forEach(i => i.onchange = () => { const k = i.dataset.k, old = p.cfg[k]; p.cfg[k] = i.type === 'color' ? i.value : i.tagName === 'SELECT' ? (i.dataset.num ? +i.value : i.value) : +i.value;
    if (!fits(p, occupancy(sel))) { p.cfg[k] = old; toast('ぶつかるのでかえられへん'); renderInsp(); return; }
    if (k === 'steer' && p.cfg.steer !== 'none' && !p.b.steer.p && !p.b.steer.n) p.b.steer = { p: 'KeyD', n: 'KeyA', m: 'd' };
    commit(); });
  el.querySelectorAll('[data-bk]').forEach(b => b.onclick = () => { el.querySelectorAll('.wait').forEach(x => x.classList.remove('wait')); b.classList.add('wait'); b.textContent = '…'; waitBind = { p, ch: b.dataset.bk.split(':')[0], s: b.dataset.bk.split(':')[1] }; });
  el.querySelectorAll('[data-bm]').forEach(s => s.onchange = () => { p.b[s.dataset.bm].m = s.value; commit(); });
  $('pdel').onclick = () => removeAt(sel);
}

// ================= input =================
const keys = {};
const typing = () => { const a = document.activeElement; return a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT'); };
addEventListener('keydown', e => {
  if (waitBind) { e.preventDefault(); waitBind.p.b[waitBind.ch][waitBind.s] = e.code === 'Escape' ? '' : e.code; waitBind = null; pushUndo(); setDesign(design, true); return; }
  if (typing()) return;
  if (mode === 'drive') {
    keys[e.code] = true;
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Backspace', 'Tab'].includes(e.code)) e.preventDefault();
    if (e.code === 'Backspace' && !e.repeat) requestRespawn();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') { e.preventDefault(); undo(); return; }
  if (e.code === 'KeyR') { rot = (rot + 1) % 4; updateHelp(); updateGhost(lastMove); }
  else if (e.code === 'KeyT') { tilt = (tilt + 1) % 4; updateHelp(); updateGhost(lastMove); }
  else if (/^Digit[1-8]$/.test(e.code)) setTool(PAL[+e.code.slice(5) - 1]);
  else if ((e.code === 'Delete') && sel >= 0) removeAt(sel);
});
addEventListener('keyup', e => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
let lastMove = null; canvas.addEventListener('pointermove', e => { lastMove = e; });

// ================= code worker =================
const WORKER_SRC = `
let update = null, logs = [];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, t) => a + (b - a) * t;
const log = (...x) => { if (logs.length < 12) logs.push(x.map(v => typeof v === 'object' ? JSON.stringify(v) : String(v)).join(' ')); };
for (const k of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts', 'indexedDB', 'caches', 'BroadcastChannel']) { try { self[k] = undefined; } catch (e) {} }
onmessage = e => {
  const m = e.data;
  if (m.code != null) {
    try { update = new Function('clamp', 'lerp', 'log', '"use strict";\\n' + m.code + '\\n;return typeof update === "function" ? update : null;')(clamp, lerp, log);
      postMessage({ compiled: true, err: update ? null : 'function update(dt, s, a) が見つからへん' }); }
    catch (err) { postMessage({ compiled: true, err: String(err) }); }
    return;
  }
  logs = [];
  if (!update) { postMessage({ a: m.a, logs }); return; }
  try { update(m.dt, m.s, m.a); postMessage({ a: m.a, logs }); } catch (err) { postMessage({ a: m.a, logs, err: String(err && err.message || err) }); }
};`;
const CW = { w: null, ready: false, busy: 0, out: null, outT: 0, err: '' };
function codeOut(msg, isErr) { const o = $('codeOut'); o.textContent = msg; o.style.color = isErr ? 'var(--k-ng)' : ''; }
function stopCode() { if (CW.w) CW.w.terminate(); CW.w = null; CW.ready = false; CW.busy = 0; CW.out = null; }
function startCode() {
  stopCode(); if (!design.useCode) { codeOut('（コード操縦はオフ。「使う」にチェックで有効）'); return; }
  const w = CW.w = new Worker(URL.createObjectURL(new Blob([WORKER_SRC], { type: 'text/javascript' })));
  CW.busy = performance.now();
  w.onmessage = e => {
    if (CW.w !== w) return; const d = e.data; CW.busy = 0;
    if (d.compiled) { CW.ready = !d.err; codeOut(d.err ? '❌ ' + d.err : '✅ 読みこんだで。出撃中は毎フレーム update が動く。', !!d.err); return; }
    if (myVeh()) { CW.out = sanitizeAct(myVeh().design, d.a); CW.outT = performance.now(); }
    if (d.err) codeOut('❌ ' + d.err, true); else if (d.logs.length) codeOut(d.logs.join('\n'));
  };
  w.onerror = e => { codeOut('❌ ' + e.message, true); CW.ready = false; };
  w.postMessage({ code: design.code });
}
function tickCode(dt, keyAct, me) {
  if (!CW.w || !CW.ready) return keyAct;
  const now = performance.now();
  if (CW.busy && now - CW.busy > 250) { stopCode(); codeOut('⏱ update が 250ms 以上かかったので止めたで。「▶ 適用」でもう一回。', true); return keyAct; }
  if (!CW.busy && me) { CW.busy = now; CW.w.postMessage({ dt, s: me, a: keyAct }); }
  if (!CW.out || now - CW.outT > 300) return keyAct;
  const out = {}; for (const k in keyAct) out[k] = { ...keyAct[k], ...(CW.out[k] || {}) }; return out;
}
$('codeBtn').onclick = () => { $('codeP').classList.toggle('hidden'); renderDesignInfo(); };
$('closeCode').onclick = () => $('codeP').classList.add('hidden');
$('refBtn').onclick = () => $('codeRef').classList.toggle('hidden');
$('code').oninput = () => { design.code = $('code').value.slice(0, 20000); saveCur(); };
$('code').addEventListener('keydown', e => { if (e.key === 'Tab') { e.preventDefault(); const t = e.target, s = t.selectionStart; t.setRangeText('  ', s, t.selectionEnd, 'end'); design.code = t.value; saveCur(); } });
$('useCode').onchange = () => { design.useCode = $('useCode').checked; saveCur(); if (mode === 'drive') startCode(); };
$('exSel').onchange = () => { const k = $('exSel').value; if (!k) return; if (design.code.trim() && !confirm('いまのコードを例でうわがきする？')) { $('exSel').value = ''; return; } design.code = EXAMPLES[k]; $('code').value = design.code; saveCur(); $('exSel').value = ''; };
$('runCode').onclick = () => { design.code = $('code').value; design.useCode = true; $('useCode').checked = true; saveCur(); startCode(); };

// ================= game state (host-authoritative) =================
const myName = () => (localStorage.getItem(LS_NAME) || 'こむぎ').slice(0, 10);

function newHost() {
  const sim = new Sim(RAPIER);
  H = { sim, players: new Map(), acc: 0, bcT: 0, ev: [], dummy: null };
  addPlayer(myPid, myName(), null);
  sim.damageOn = gmode === 'battle';
}
function addPlayer(pid, name, conn) {
  const used = new Set([...H.players.values()].map(p => p.slot)); let slot = 0; while (used.has(slot)) slot++;
  const P = { pid, name: String(name || 'ゲスト').slice(0, 10), color: COLORS[slot % 6], slot, vid: null, design: null, spawnKey: 'base', act: {}, kills: 0, deaths: 0, cp: 0, lapStart: null, best: null, last: null, deadAt: null, conn };
  H.players.set(pid, P); pushRoster(); return P;
}
function removePlayer(pid) { const P = H.players.get(pid); if (!P) return; if (P.vid) H.sim.remove(P.vid); H.players.delete(pid); pushRoster(); }
function hostSpawn(P) {
  if (P.vid) { H.sim.remove(P.vid); P.vid = null; }
  if (!P.design) return;
  const sp = (SPAWNS[P.spawnKey] || SPAWNS.base)(P.slot);
  const v = H.sim.spawn(P.design, { ...sp, owner: P.pid, slot: P.slot });
  if (!v) return;
  P.vid = v.id; P.deadAt = null; P.cp = 0; P.lapStart = null; P.act = {};
  vdefs.set(v.id, { design: P.design, owner: P.pid });
  broadcast({ t: 'vdef', vid: v.id, design: P.design, owner: P.pid }); pushRoster();
}
function hostDespawn(P) { if (P.vid) H.sim.remove(P.vid); P.vid = null; P.deadAt = null; pushRoster(); }
function placeDummy() {
  if (!H) return;
  if (H.dummy) H.sim.remove(H.dummy);
  const d = PRESETS.tank(), v = H.sim.spawn(d, { p: [10, 0, -20], yaw: Math.PI * .1, owner: 'dummy', slot: 11 });
  H.dummy = v.id; vdefs.set(v.id, { design: d, owner: 'dummy' }); broadcast({ t: 'vdef', vid: v.id, design: d, owner: 'dummy' });
  toast('🎯 まとの戦車を置いたで（前方 50m くらい）');
}
function setGmode(m, quiet) {
  gmode = m; $('gmode').value = m;
  if (H) {
    H.sim.damageOn = m === 'battle';
    for (const P of H.players.values()) { P.kills = P.deaths = 0; P.cp = 0; P.lapStart = null; P.best = P.last = null; }
    pushRoster(); broadcast({ t: 'mode', m });
  }
  gates.forEach(g => g.visible = m === 'race');
  $('dummy').classList.toggle('hidden', !(m === 'battle' && net.role !== 'guest'));
  if (!quiet) toast({ free: '🛝 フリー：好きに走って飛んで！', race: '🏁 レース：光る輪を順番にくぐって1周！', battle: '⚔️ バトル：パン大砲で相手のコアをこわせ！' }[m], 3000);
}
function hostStep(dt) {
  const sim = H.sim; H.acc = Math.min(H.acc + dt, DT * 6);
  while (H.acc >= DT) {
    H.acc -= DT;
    for (const P of H.players.values()) { const v = P.vid && sim.vehs.get(P.vid); if (v) v.act = P.act || {}; }
    sim.step();
    for (const e of sim.events) hostEvent(e);
    sim.events.length = 0;
    if (gmode === 'race') raceCheck();
  }
  for (const P of H.players.values()) if (P.vid && !sim.vehs.has(P.vid) && P.deadAt == null) { P.deadAt = sim.time; pushRoster(); }
  for (const P of H.players.values()) if (P.deadAt != null && sim.time - P.deadAt > 3 && P.design) hostSpawn(P);
  if (H.dummy && !sim.vehs.has(H.dummy)) H.dummy = null;
  snap = sim.state(); snap.time = sim.time; snapTime = performance.now();
  if (net.role === 'host' && net.conns.size && performance.now() - H.bcT > 50) {
    H.bcT = performance.now(); broadcast({ t: 'st', s: snap, ev: H.ev }); H.ev = [];
  } else if (net.role !== 'host') H.ev = [];
}
function hostEvent(e) {
  if (e.t === 'kill') {
    const victim = H.players.get(e.owner), killer = e.by != null ? H.players.get(e.by) : null;
    if (H.sim.damageOn) { if (victim) victim.deaths++; if (killer && killer !== victim) killer.kills++; }
    e.vn = victim ? victim.name : e.owner === 'dummy' ? '🎯まと' : '？'; e.kn = killer ? killer.name : null;
    pushRoster();
  }
  H.ev.push(e); clientEvent(e);
}
function raceCheck() {
  for (const P of H.players.values()) {
    const v = P.vid && H.sim.vehs.get(P.vid); if (!v || !v.bodies[0]) continue;
    const t = v.bodies[0].translation(), [gx, gz] = RACE[P.cp], gy = groundH(gx, gz) + RACE_R * .75;
    if (Math.hypot(t.x - gx, t.z - gz) < RACE_R + 2 && Math.abs(t.y - gy) < RACE_R + 6) {
      const ev = { t: 'cp', pid: P.pid, cp: P.cp };
      if (P.cp === 0) {
        if (P.lapStart != null) { P.last = H.sim.time - P.lapStart; if (P.best == null || P.last < P.best) P.best = P.last; ev.lap = P.last; ev.name = P.name; }
        P.lapStart = H.sim.time;
      }
      P.cp = (P.cp + 1) % RACE.length; pushRoster(); H.ev.push(ev); clientEvent(ev);
    }
  }
}
function pushRoster() {
  if (!H) return;
  roster = [...H.players.values()].map(P => ({ pid: P.pid, name: P.name, color: P.color, slot: P.slot, vid: P.vid, kills: P.kills, deaths: P.deaths, cp: P.cp, lapStart: P.lapStart, best: P.best, last: P.last, dead: P.deadAt != null }));
  broadcast({ t: 'roster', r: roster, m: gmode });
  renderScore();
}
// ---------- events (all clients) ----------
const booms = [];
const evCount = {};
function clientEvent(e) {
  evCount[e.t] = (evCount[e.t] || 0) + 1;
  if (e.t === 'fire') sfx('fire');
  else if (e.t === 'boom') { sfx('boom'); const m = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffb347, transparent: true, opacity: .8 })); m.position.set(...e.p); world.add(m); booms.push({ m, t: 0 }); }
  else if (e.t === 'kill') { feed(e.kn && e.kn !== e.vn ? `💥 ${e.kn} が ${e.vn} をこわした！` : `💥 ${e.vn} がこわれた`); if (e.owner === myPid) toast('こわれた！3秒でリスポーンするで'); }
  else if (e.t === 'cp' && e.pid === myPid) { sfx('cp'); if (e.lap != null) feed(`🏁 ラップ ${fmtT(e.lap)}！`); }
  else if (e.t === 'cp' && e.lap != null) feed(`🏁 ${e.name}：${fmtT(e.lap)}`);
}
const fmtT = s => s == null ? '—' : `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

// ---------- my actions (route to host or local) ----------
function requestSpawn() {
  if (!A.ok) { toast('⚠️ ' + A.errors[0]); return false; }
  const d = JSON.parse(JSON.stringify(design)), sk = $('spawnSel').value;
  if (net.role === 'guest') send(net.conn, { t: 'spawn', design: d, sk });
  else { const P = H.players.get(myPid); P.design = d; P.spawnKey = sk; hostSpawn(P); }
  return true;
}
function requestDespawn() { if (net.role === 'guest') send(net.conn, { t: 'despawn' }); else { const P = H.players.get(myPid); P.design = null; hostDespawn(P); } }
function requestRespawn() { if (mode !== 'drive') return; if (net.role === 'guest') send(net.conn, { t: 'respawn' }); else hostSpawn(H.players.get(myPid)); lever = {}; }
function myVeh() { const me = roster.find(p => p.pid === myPid); return me && me.vid ? vmesh.get(me.vid) : null; }
function mySnap() { const me = roster.find(p => p.pid === myPid); return me && me.vid && snap ? snap.v.find(v => v.id === me.vid) : null; }

// ================= mode switching =================
let lever = {};
$('modeBtn').onclick = () => {
  if (mode === 'garage') { if (requestSpawn()) enterDrive(); }
  else { requestDespawn(); enterGarage(); }
};
function enterDrive() {
  mode = 'drive'; lever = {}; for (const k in keys) keys[k] = false;
  $('modeBtn').textContent = '🔧 ガレージ'; ['pal', 'insp', 'garHelp'].forEach(i => $(i).classList.add('hidden')); ['hudL', 'hudK', 'respawn'].forEach(i => $(i).classList.remove('hidden'));
  orbit.enabled = false; if (ghost) { gGroup.remove(ghost); ghost = null; }
  cam.init = false; startCode(); renderKeys(); renderScore(); canvas.focus();
}
function enterGarage() {
  mode = 'garage'; stopCode();
  $('modeBtn').textContent = '🚀 出撃！'; ['pal', 'insp', 'garHelp'].forEach(i => $(i).classList.remove('hidden')); ['hudL', 'hudK', 'respawn'].forEach(i => $(i).classList.add('hidden'));
  orbit.enabled = true; camera.position.set(4.5, 4, 6); orbit.target.set(0, .8, 0); orbit.update(); updateHelp(); renderScore();
}
$('respawn').onclick = requestRespawn;
document.querySelectorAll('#top button').forEach(b => b.addEventListener('click', () => { if (mode === 'drive') canvas.focus(); }));
$('spawnSel').onchange = e => e.target.blur();
$('gmode').onchange = () => { $('gmode').blur(); if (net.role === 'guest') { $('gmode').value = gmode; toast('あそびかたはホストが決めるで'); return; } setGmode($('gmode').value); };
$('dummy').onclick = placeDummy;
function renderKeys() {
  const seen = new Map();
  for (const p of design.parts) for (const ch of PT[p.t].ch) {
    const b = p.b[ch]; if (!b.p && !b.n) continue;
    const k = (b.p ? keyName(b.p) : '') + (b.n ? '/' + keyName(b.n) : ''), lab = CH[ch].label.replace(/（.*/, '') + (b.m === 'l' ? '(レバー)' : '');
    if (!seen.has(k)) seen.set(k, new Set()); seen.get(k).add(lab);
  }
  let h = '<b>⌨️ そうさ</b><br>'; let n = 0;
  for (const [k, s] of seen) { if (n++ > 12) break; h += `<kbd>${esc(k)}</kbd> ${esc([...s].join('・'))}<br>`; }
  h += `<kbd>Backspace</kbd> リスポーン　ドラッグ：カメラ　ホイール：ズーム${design.useCode ? '<br>📝 コード操縦 ON' : ''}`;
  $('hudK').innerHTML = h;
}

// ================= rendering of world state =================
const vmesh = new Map(), projMeshes = new Map(), debMeshes = new Map();
const projGeo = new THREE.SphereGeometry(.22, 10, 8), projMat = new THREE.MeshStandardMaterial({ color: 0xe0a050 });
const cam = { yawOff: 0, pitch: .3, dist: 13, init: false, dragT: 0, pos: new THREE.Vector3(), tgt: new THREE.Vector3(), back: new THREE.Vector3(0, 0, 1) };
let camDrag = null;
const tv = new THREE.Vector3(), tq = new THREE.Quaternion();
function applySnap(dt) {
  if (!snap) return;
  const k = net.role === 'guest' ? 1 - Math.exp(-dt * 18) : 1;
  const live = new Set();
  for (const sv of snap.v) {
    live.add(sv.id);
    let M = vmesh.get(sv.id);
    if (!M) { const def = vdefs.get(sv.id); if (!def) continue; M = makeVehicle(def.design, def.owner); vmesh.set(sv.id, M); }
    sv.b.forEach((b, bi) => {
      const g = M.bodies[bi]; if (!g) return;
      if (!b) { g.visible = false; return; }
      tv.set(b[0], b[1], b[2]); tq.set(b[3], b[4], b[5], b[6]);
      if (!M.init || k === 1) { g.position.copy(tv); g.quaternion.copy(tq); } else { g.position.lerp(tv, k); g.quaternion.slerp(tq, k); }
    });
    M.init = true;
    for (const pi of sv.dead) if (M.parts[pi]) M.parts[pi].visible = false;
    for (const pi in sv.vis) {
      const o = M.parts[pi], vv = sv.vis[pi]; if (!o) continue;
      if (o.userData.wheel) { const W = o.userData.wheel; W.steerG.rotation.y = vv[0]; W.steerG.position.y = -vv[2]; W.spinG.quaternion.setFromAxisAngle(W.axle, -vv[1]); }
      else if (o.userData.spin) o.userData.spin.rotation.y += vv[0] * dt * 40 * o.userData.dir;
      else if (o.userData.flame) { o.userData.flame.visible = vv[0] > .02; o.userData.flame.scale.set(1, .3 + vv[0] * (.7 + Math.random() * .3), 1); }
    }
    if (M.label) { const g = M.bodies[0]; M.label.position.copy(g.position).y += 2.6; }
  }
  for (const [id, M] of vmesh) if (!live.has(id)) { world.remove(M.root); if (M.label) world.remove(M.label); vmesh.delete(id); }
  // projectiles
  const pl = new Set();
  for (const p of snap.p) { pl.add(p[0]); let m = projMeshes.get(p[0]); if (!m) { m = new THREE.Mesh(projGeo, projMat); world.add(m); projMeshes.set(p[0], m); } m.position.set(p[1], p[2], p[3]); }
  for (const [id, m] of projMeshes) if (!pl.has(id)) { world.remove(m); projMeshes.delete(id); }
  // debris
  const dl = new Set();
  for (const d of snap.d) {
    dl.add(d[0]); let m = debMeshes.get(d[0]);
    if (!m) {
      const def = vdefs.get(d[1]); if (!def) continue; const DA = analyzeDesign(def.design), p = def.design.parts[d[2]]; if (!p) continue;
      const part = makePart(p, DA.info[d[2]], d[2]); part.position.set(0, 0, 0); m = new THREE.Group(); m.add(part); world.add(m); debMeshes.set(d[0], m);
    }
    tv.set(d[3], d[4], d[5]); tq.set(d[6], d[7], d[8], d[9]); m.position.lerp(tv, m.userData.i ? k : 1); m.quaternion.slerp(tq, m.userData.i ? k : 1); m.userData.i = 1;
  }
  for (const [id, m] of debMeshes) if (!dl.has(id)) { world.remove(m); debMeshes.delete(id); }
  // crates
  snap.c.forEach((c, i) => { let m = crateMeshes[i]; if (!m) { m = crateMeshes[i] = new THREE.Mesh(crateGeo, crateMat); m.castShadow = m.receiveShadow = true; world.add(m); } tv.set(c[0], c[1], c[2]); tq.set(c[3], c[4], c[5], c[6]); m.position.lerp(tv, k); m.quaternion.slerp(tq, k); });
  for (const b of booms.slice()) { b.t += dt; b.m.scale.setScalar(1 + b.t * 10); b.m.material.opacity = Math.max(0, .8 - b.t * 2.5); if (b.t > .35) { world.remove(b.m); b.m.geometry.dispose(); b.m.material.dispose(); booms.splice(booms.indexOf(b), 1); } }
}
function driveCamera(dt) {
  const M = myVeh(); let tgt;
  if (M && M.bodies[0].visible !== false) {
    const g = M.bodies[0]; tgt = g.position;
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(g.quaternion); f.y = 0;
    if (f.lengthSq() > .01) { f.normalize().negate(); cam.back.lerp(f, cam.init ? 1 - Math.exp(-dt * 3) : 1).normalize(); }
  } else if (!cam.init) return; else tgt = cam.tgt;
  if (!camDrag && performance.now() - cam.dragT > 1500) cam.yawOff *= Math.exp(-dt * 1.5);
  const b = cam.back.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), cam.yawOff);
  const want = tgt.clone().addScaledVector(b, cam.dist * Math.cos(cam.pitch)); want.y += cam.dist * Math.sin(cam.pitch) + 1.5;
  want.y = Math.max(want.y, groundH(want.x, want.z) + 1);
  if (!cam.init) { cam.pos.copy(want); cam.tgt.copy(tgt); cam.init = true; }
  cam.pos.lerp(want, 1 - Math.exp(-dt * 8)); cam.tgt.lerp(tgt, 1 - Math.exp(-dt * 12));
  camera.position.copy(cam.pos); camera.lookAt(cam.tgt.x, cam.tgt.y + 1, cam.tgt.z);
  sun.position.set(cam.tgt.x + 40, cam.tgt.y + 80, cam.tgt.z + 30); sun.target.position.copy(cam.tgt);
}
function hud(me) {
  const sv = mySnap(); const R = roster.find(p => p.pid === myPid);
  if (!sv || !me) { $('speed').textContent = R && R.dead ? '💥' : '—'; $('hudInfo').textContent = R && R.dead ? 'リスポーン待ち…' : ''; $('bars').innerHTML = ''; return; }
  $('speed').textContent = `${Math.round(me.kmh)} km/h`;
  let info = `高さ ${me.alt.toFixed(1)} m　ピッチ ${me.pitch.toFixed(0)}°　ロール ${me.roll.toFixed(0)}°`;
  if (gmode === 'race' && R) info += `<br>🏁 次のゲート ${R.cp + 1}/${RACE.length}　ラップ ${R.lapStart != null && snap ? fmtT(snap.time - R.lapStart) : 'スタートゲートへ'}　ベスト ${fmtT(R.best)}`;
  $('hudInfo').innerHTML = info;
  // bars: lever / throttle-ish channels
  let h = '', n = 0;
  for (const p of design.parts) for (const ch of PT[p.t].ch) {
    if (n >= 6) break; const b = p.b[ch]; if (!(b.m === 'l' || ch === 'throttle' || ch === 'angle')) continue;
    const v = (lastAct[p.n] || {})[ch] ?? 0, lo = ch === 'angle' ? Math.min(p.cfg.min, p.cfg.max) : CH[ch].min, hi = ch === 'angle' ? Math.max(p.cfg.min, p.cfg.max) : CH[ch].max;
    const z = (0 - lo) / (hi - lo || 1), x = (v - lo) / (hi - lo || 1);
    h += `<div class="bar"><span>${esc(p.n)}</span><i><b style="left:${Math.min(z, x) * 100}%;width:${Math.max(1, Math.abs(x - z) * 100)}%"></b></i><span>${ch === 'angle' ? v.toFixed(0) + '°' : (v * 100).toFixed(0) + '%'}</span></div>`; n++;
  }
  $('bars').innerHTML = h;
}
function renderScore() {
  const show = mode === 'drive' && (net.role !== 'solo' || gmode !== 'free');
  $('score').classList.toggle('hidden', !show); if (!show) return;
  let h = `<b>${{ free: '🛝 フリー', race: '🏁 レース', battle: '⚔️ バトル' }[gmode]}</b><table>`;
  for (const p of roster) {
    const val = gmode === 'battle' ? `💥${p.kills} 💀${p.deaths}` : gmode === 'race' ? `ベスト ${fmtT(p.best)}` : p.vid ? '🚗' : '🔧';
    h += `<tr><td><span class="dot" style="background:${p.color}"></span>${esc(p.name)}${p.pid === myPid ? '（じぶん）' : ''}</td><td class="n">${val}</td></tr>`;
  }
  $('score').innerHTML = h + '</table>';
}
// sensors for code mode
function sensors(dt) {
  const sv = mySnap(), M = myVeh(); if (!sv || !M || !sv.b[0]) return null;
  const others = snap.v.filter(v => v.id !== sv.id && v.b[0]).map(v => [v.b[0][0], v.b[0][1], v.b[0][2], ...v.lv]);
  const servo = {}, parts = {};
  M.design.parts.forEach((p, i) => {
    parts[p.n] = !sv.dead.includes(i);
    if (p.t === 'servo') { const bj = M.A.bodies.findIndex(B => B.joint === i); const pb = M.A.bodies[bj]; if (bj > 0 && sv.b[bj] && sv.b[pb.parent]) servo[p.n] = jointAngle(sv.b[pb.parent].slice(3), sv.b[bj].slice(3), M.A.info[i].axis); else servo[p.n] = 0; }
  });
  return computeSensors({ pose: sv.b[0], lv: sv.lv, av: sv.av }, others, snap.time || 0, dt, keys, servo, parts);
}

// ================= networking =================
const roomCode = () => { const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; let s = ''; for (let i = 0; i < 4; i++) s += a[Math.floor(Math.random() * a.length)]; return s; };
const rep = (k, v) => typeof v === 'number' ? Math.round(v * 1000) / 1000 : v;
function send(conn, msg) { try { if (conn && conn.open) conn.send(JSON.stringify(msg, rep)); } catch {} }
function broadcast(msg) { if (net.role !== 'host' || !net.conns.size) return; const s = JSON.stringify(msg, rep); for (const c of net.conns.values()) { try { if (c.open) c.send(s); } catch {} } }
const note = t => { $('note').textContent = t; };
$('room').onclick = () => {
  if (net.role !== 'solo') { if (confirm('部屋から出る？')) { location.hash = ''; location.reload(); } return; }
  $('pname').value = myName(); $('roomModal').classList.remove('hidden'); note('');
};
$('closeRoom').onclick = () => $('roomModal').classList.add('hidden');
$('copy').onclick = () => navigator.clipboard?.writeText(location.origin + location.pathname + '#' + net.code).then(() => toast('招待リンクをコピーしたで'));
function saveName() { const n = $('pname').value.trim().slice(0, 10) || 'こむぎ'; localStorage.setItem(LS_NAME, n); return n; }
function inRoom(code) {
  net.code = code; $('roomchip').classList.remove('hidden'); $('roomcode').textContent = code; $('copy').classList.remove('hidden');
  $('room').textContent = '🚪 退出'; $('roomModal').classList.add('hidden'); location.hash = code;
}
$('host').onclick = () => {
  if (typeof Peer === 'undefined') { note('PeerJS が読みこめてへん（ネットを確認してな）'); return; }
  const name = saveName(); const P = H.players.get(myPid); P.name = name; note('部屋をつくってるとこ…');
  const tryOpen = (n) => {
    const code = roomCode(), peer = new Peer(PREFIX + code, { secure: true });
    peer.on('open', () => { net.role = 'host'; net.peer = peer; inRoom(code); pushRoster(); toast('部屋 ' + code + ' をつくったで'); });
    peer.on('error', err => { if (err.type === 'unavailable-id' && n < 4) { peer.destroy(); tryOpen(n + 1); } else if (net.role !== 'host') note('つくれへんかった（' + err.type + '）'); });
    peer.on('connection', conn => {
      conn.on('open', () => { if (H.players.size >= 6) { send(conn, { t: 'full' }); setTimeout(() => conn.close(), 300); } });
      conn.on('data', raw => { let m; try { m = JSON.parse(raw); } catch { return; } hostMsg(conn, m); });
      conn.on('close', () => { if (net.conns.has(conn.peer)) { const P = H.players.get(conn.peer); net.conns.delete(conn.peer); if (P) feed(`👋 ${P.name} が出ていった`); removePlayer(conn.peer); } });
    });
    peer.on('disconnected', () => { setTimeout(() => { if (!peer.destroyed && peer.disconnected) peer.reconnect(); }, 1500); });
  };
  tryOpen(0);
};
function hostMsg(conn, m) {
  const pid = conn.peer;
  if (m.t === 'hello') {
    if (H.players.size >= 6 || net.conns.has(pid)) return;
    net.conns.set(pid, conn); const P = addPlayer(pid, m.name, conn);
    send(conn, { t: 'welcome', pid, m: gmode });
    for (const [vid, d] of vdefs) if (H.sim.vehs.has(vid)) send(conn, { t: 'vdef', vid, design: d.design, owner: d.owner });
    pushRoster(); feed(`👋 ${P.name} が来た！`); return;
  }
  const P = H.players.get(pid); if (!P) return;
  if (m.t === 'spawn') {
    try { const d = sanitizeDesign(m.design); if (!analyzeDesign(d).ok) return; P.design = d; P.spawnKey = SPAWNS[m.sk] ? m.sk : 'base'; hostSpawn(P); } catch {}
  } else if (m.t === 'despawn') { P.design = null; hostDespawn(P); }
  else if (m.t === 'respawn') { if (P.design) hostSpawn(P); }
  else if (m.t === 'act') { const v = P.vid && H.sim.vehs.get(P.vid); if (v) P.act = sanitizeAct(v.design, m.a); }
}
$('join').onclick = () => {
  const code = $('rcode').value.trim().toUpperCase(); if (!/^[A-Z]{4}$/.test(code)) { note('4文字のコードを入れてな'); return; }
  if (typeof Peer === 'undefined') { note('PeerJS が読みこめてへん'); return; }
  const name = saveName(); note('つないでるとこ…');
  const peer = new Peer({ secure: true });
  peer.on('open', () => {
    const conn = peer.connect(PREFIX + code, { reliable: true, serialization: 'raw' });
    const to = setTimeout(() => { if (net.role !== 'guest') { note('つながらへんかった（コードを確認してな）'); peer.destroy(); } }, 12000);
    conn.on('open', () => send(conn, { t: 'hello', name }));
    conn.on('data', raw => { let m; try { m = JSON.parse(raw); } catch { return; } guestMsg(peer, conn, m, code, to); });
    conn.on('close', () => { if (net.role === 'guest') { alert('ホストとの接続が切れたで。ひとりモードにもどるな。'); location.hash = ''; location.reload(); } });
  });
  peer.on('error', err => { if (net.role !== 'guest') note(err.type === 'peer-unavailable' ? 'その部屋は見つからへん' : 'エラー：' + err.type); });
};
function guestMsg(peer, conn, m, code, to) {
  if (m.t === 'full') { note('満員（6人）やった'); return; }
  if (m.t === 'welcome') {
    clearTimeout(to); net.role = 'guest'; net.peer = peer; net.conn = conn; myPid = m.pid;
    // drop local sim; world now comes from the host
    if (H) { H = null; } for (const [, M] of vmesh) { world.remove(M.root); if (M.label) world.remove(M.label); } vmesh.clear(); snap = null;
    inRoom(code); $('gmode').disabled = true; gmode = m.m; $('gmode').value = gmode; gates.forEach(g => g.visible = gmode === 'race'); $('dummy').classList.add('hidden');
    if (mode === 'drive') requestSpawn();
    toast('部屋 ' + code + ' に入ったで'); return;
  }
  if (net.role !== 'guest') return;
  if (m.t === 'vdef') { try { vdefs.set(m.vid, { design: sanitizeDesign(m.design), owner: String(m.owner) }); } catch {} }
  else if (m.t === 'roster') { roster = m.r; if (m.m !== gmode) { gmode = m.m; $('gmode').value = gmode; gates.forEach(g => g.visible = gmode === 'race'); } renderScore(); for (const [, M] of vmesh) if (M.label) { const P = roster.find(p => p.pid === M.owner); if (P && P.name !== M.label.userData.name) { world.remove(M.label); M.label = makeLabel(M.owner); world.add(M.label); } } }
  else if (m.t === 'mode') { gmode = m.m; $('gmode').value = gmode; gates.forEach(g => g.visible = gmode === 'race'); toast({ free: '🛝 フリー', race: '🏁 レース', battle: '⚔️ バトル' }[gmode] + ' になったで'); }
  else if (m.t === 'st') { snap = m.s; snapTime = performance.now(); for (const e of m.ev || []) clientEvent(e); }
}

// ================= main loop =================
let last = performance.now(), lastAct = {}, actSendT = 0;
function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
addEventListener('resize', resize);
function frame(now) {
  const dt = Math.min(.1, (now - last) / 1000); last = now;
  // local input -> actuators
  if (mode === 'drive') {
    const M = myVeh(); const d = M ? M.design : design;
    let act = keyActuators(d, keys, lever, dt);
    const me = sensors(dt);
    if (design.useCode) act = tickCode(dt, act, me);
    lastAct = act;
    if (net.role === 'guest') { if (now - actSendT > 33) { actSendT = now; send(net.conn, { t: 'act', a: act }); } }
    else if (H) { const P = H.players.get(myPid); if (P) P.act = act; }
    if (me) hud(me); else hud(null);
  }
  if (H) hostStep(dt);
  if (mode === 'drive') { applySnap(dt); driveCamera(dt); for (const [i, g] of gates.entries()) { const R = roster.find(p => p.pid === myPid); g.material.opacity = R && R.cp === i ? .95 : .25; g.material.emissive.setHex(R && R.cp === i ? 0x2a6a60 : 0); } renderer.render(world, camera); }
  else { if (H || net.role === 'guest') applySnap(dt); orbit.update(); renderer.render(garage, camera); }
  requestAnimationFrame(frame);
}

// ================= boot =================
async function boot() {
  try {
    $('loadtxt').textContent = '物理エンジン（Rapier）をよみこみ中…';
    RAPIER = (await import('https://cdn.jsdelivr.net/npm/@dimforge/rapier3d-compat@0.14.0/rapier.es.js')).default;
    await RAPIER.init();
    $('loadtxt').textContent = 'ワールドをつくってるとこ…';
    buildWorld(); newHost(); setGmode('free', true);
    resize(); rebuildGarage(); renderInsp(); renderDesignInfo(); enterGarage();
    $('loading').classList.add('hidden');
    if (/^#[A-Z]{4}$/.test(location.hash)) { $('rcode').value = location.hash.slice(1); $('pname').value = myName(); $('roomModal').classList.remove('hidden'); note('招待されたで。なまえを決めて「参加」を押してな'); }
    requestAnimationFrame(frame);
  } catch (e) {
    console.error(e); $('loadtxt').textContent = 'よみこみに失敗した：' + (e.message || e) + '（再読みこみしてみてな）';
  }
}
// test hook for automated checks
window.__garage = { get design() { return design; }, get snap() { return snap; }, get mode() { return mode; }, keys, setDesign, PRESETS, enterDrive, requestSpawn, setGmode, placeDummy, get roster() { return roster; }, evCount,
  project(i) { const o = gGroup && gGroup.children.find(c => c.userData.pi === i); if (!o) return null; const v = o.getWorldPosition(new THREE.Vector3()).project(camera); return [(v.x + 1) / 2 * innerWidth, (1 - v.y) / 2 * innerHeight]; } };
boot();
