// こむぎガレージ sim: host-authoritative physics (Rapier). No DOM / three here, so it can be tested in node.
import { U, PT, analyzeDesign, lowestPoint, terrainData, RAMPS, rampPoints, BOXES, CRATES, qmul, qrot, qconj, qyaw, groundH, WORLD } from './core.js';
export const DT = 1 / 60, G = 9.81, AERO = 2.4, RHO = 1.2;
const PROJ_R = .2, PROJ_M = 4;
const bit = k => 1 << k;
const groups = (mem, filt) => ((mem << 16) | (filt & 0xffff)) >>> 0;
const G_WORLD = groups(bit(0), 0xffff), G_DEBRIS = groups(bit(13), 0xffff), G_CRATE = groups(bit(0), 0xffff);
const vbit = slot => 1 + (slot % 12);
const len = v => Math.hypot(v[0], v[1], v[2]);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scl = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const nrm = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const V3 = a => ({ x: a[0], y: a[1], z: a[2] });
const A3 = v => [v.x, v.y, v.z];
const A4 = q => [q.x, q.y, q.z, q.w];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const D2R = Math.PI / 180;

export class Sim {
  constructor(R) {
    this.R = R; const w = this.w = new R.World({ x: 0, y: -G, z: 0 }); w.timestep = DT;
    this.eq = new R.EventQueue(true);
    this.vehs = new Map(); this.proj = []; this.debris = []; this.crates = []; this.col = new Map();
    this.time = 0; this.nid = 1; this.events = []; this.damageOn = true;
    // terrain
    const T = terrainData();
    const tb = w.createRigidBody(R.RigidBodyDesc.fixed());
    w.createCollider(R.ColliderDesc.trimesh(T.v, T.idx).setFriction(.9).setCollisionGroups(G_WORLD), tb);
    for (const r of RAMPS) {
      const pts = rampPoints(r).flat(), b = w.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(r[0], groundH(r[0], r[1]), r[1]).setRotation(V4(qyaw(r[2]))));
      w.createCollider(R.ColliderDesc.convexHull(new Float32Array(pts)).setFriction(.9).setCollisionGroups(G_WORLD), b);
    }
    for (const o of BOXES) {
      const b = w.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(o[0], groundH(o[0], o[1]) + o[4] / 2 - .3, o[1]).setRotation(V4(qyaw(o[2]))));
      w.createCollider(R.ColliderDesc.cuboid(o[3] / 2, o[4] / 2 + .3, o[5] / 2).setFriction(.8).setCollisionGroups(G_WORLD), b);
    }
    this.resetCrates();
  }
  resetCrates() {
    const R = this.R, w = this.w;
    for (const c of this.crates) w.removeRigidBody(c);
    this.crates = CRATES.map(p => {
      const b = w.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(p[0], groundH(p[0], p[2]) + p[1], p[2]).setLinearDamping(.1).setAngularDamping(.3));
      w.createCollider(R.ColliderDesc.cuboid(.6, .6, .6).setDensity(20).setFriction(.7).setCollisionGroups(G_CRATE), b); return b;
    });
  }
  // ---------- vehicles ----------
  spawn(design, opt) {
    const R = this.R, w = this.w, A = analyzeDesign(design);
    if (!A.ok) return null;
    const id = opt.id || this.nid++, slot = opt.slot || 0, mb = bit(vbit(slot)), grp = groups(mb, 0xffff & ~mb);
    const yaw = opt.yaw || 0, q0 = qyaw(yaw), lo = lowestPoint(design, A);
    const p0 = [opt.p[0], opt.air ? opt.p[1] : groundH(opt.p[0], opt.p[2]) - lo + .35, opt.p[2]];
    const v = { id, design, A, owner: opt.owner, slot, grp, mb, bodies: [], joints: [], cols: [], alive: design.parts.map((p, i) => A.partBody[i] >= 0), hp: design.parts.map(p => PT[p.t].hp),
      act: {}, vis: {}, nextFire: {}, fired: {}, wheels: [], dead: false, born: this.time, lastHitBy: null };
    for (let bi = 0; bi < A.bodies.length; bi++) {
      const rb = w.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(...p0).setRotation(V4(q0)).setLinearDamping(.04).setAngularDamping(.35).setCanSleep(false));
      v.bodies.push(rb);
      for (const pi of A.bodies[bi].parts) {
        const c = w.createCollider(this.colDesc(design.parts[pi], A.info[pi], false).setCollisionGroups(grp), rb);
        v.cols[pi] = c; this.col.set(c.handle, { v: id, pi });
      }
    }
    // joints
    for (let bi = 1; bi < A.bodies.length; bi++) {
      const B = A.bodies[bi], sp = design.parts[B.joint], I = A.info[B.joint], ax = I.axis;
      const anc = V3(I.center.map((c, k) => c + ax[k] * U / 2));
      let j;
      if (sp.t === 'servo') {
        j = w.createImpulseJoint(R.JointData.revolute(anc, anc, V3(ax)), v.bodies[B.parent], v.bodies[bi], true);
        if (sp.cfg.mode === 'free') j.configureMotorVelocity(0, .5); else j.configureMotorPosition(0, 600 * sp.cfg.stiff, 60 * Math.sqrt(sp.cfg.stiff));
      } else {
        const data = R.JointData.prismatic(anc, anc, V3(ax)); data.limitsEnabled = true; data.limits = [-.05, sp.cfg.travel];
        j = w.createImpulseJoint(data, v.bodies[B.parent], v.bodies[bi], true);
        j.configureMotorPosition(0, 300 * sp.cfg.stiff, 30 * sp.cfg.damp);
      }
      j.setContactsEnabled(false); v.joints[bi] = j;
    }
    this.buildWheels(v);
    if (opt.v) for (const rb of v.bodies) rb.setLinvel(V3(qrot(q0, [0, 0, -opt.v])), true);
    this.vehs.set(id, v);
    return v;
  }
  colDesc(p, I, debris) {
    const R = this.R, s = p.t === 'block' ? p.cfg.size : null; let d;
    const m = Math.max(1, p.t === 'block' ? PT.block.cellMass * s[0] * s[1] * s[2] : PT[p.t].cellMass ? PT[p.t].cellMass * p.cfg.span * 2 : PT[p.t].mass);
    if (p.t === 'block') d = R.ColliderDesc.cuboid(s[0] * U / 2 * .98, s[1] * U / 2 * .98, s[2] * U / 2 * .98);
    else if (p.t === 'wing') d = R.ColliderDesc.cuboid(.05, p.cfg.span * U / 2 * .98, U * .98).setRotation(V4(I.q));
    else if (p.t === 'wheel') d = R.ColliderDesc.cuboid(.12, .12, .12);
    else if (p.t === 'core') d = R.ColliderDesc.cuboid(U * .49, U * .49, U * .49);
    else d = R.ColliderDesc.cuboid(U * .45, U * .45, U * .45).setRotation(V4(I.q));
    if (debris && p.t === 'wheel') d = R.ColliderDesc.cylinder(.13, p.cfg.radius).setRotation(V4(I.q));
    if (!debris) d.setTranslation(...I.center);
    const hx = d.shape.halfExtents, vol = hx ? 8 * hx.x * hx.y * hx.z : Math.PI * p.cfg.radius ** 2 * .26;
    return d.setDensity(m / vol).setFriction(.7).setRestitution(.1);
  }
  buildWheels(v) {
    const w = this.w;
    for (const W of v.wheels) if (W.vc) { try { w.removeVehicleController(W.vc); } catch {} }
    v.wheels = [];
    const by = new Map();
    v.design.parts.forEach((p, i) => { if (p.t === 'wheel' && v.alive[i]) { const b = v.A.partBody[i]; if (!by.has(b)) by.set(b, []); by.get(b).push(i); } });
    for (const [bi, list] of by) {
      const rb = v.bodies[bi]; if (!rb) continue;
      const vc = w.createVehicleController(rb); vc.indexUpAxis = 1; vc.setIndexForwardAxis = 2;
      const W = { vc, bi, list, mass: 0 };
      list.forEach((pi, k) => {
        const p = v.design.parts[pi], I = v.A.info[pi];
        let ax = I.ax.y.map(Math.round); const big = Math.abs(ax[0]) >= Math.abs(ax[2]) ? 0 : 2; if (ax[big] < 0) ax = ax.map(c => -c);
        vc.addWheel(V3(I.center), { x: 0, y: -1, z: 0 }, V3(ax), .25, p.cfg.radius);
        vc.setWheelSuspensionStiffness(k, 32 * p.cfg.susp); vc.setWheelSuspensionCompression(k, 2.4); vc.setWheelSuspensionRelaxation(k, 3.2);
        vc.setWheelFrictionSlip(k, p.cfg.grip); vc.setWheelMaxSuspensionTravel(k, .3);
        vc.setWheelSideFrictionStiffness(k, p.cfg.steer === 'tank' ? .7 : 1);
      });
      v.wheels.push(W);
    }
  }
  remove(id) {
    const v = this.vehs.get(id); if (!v) return;
    for (const W of v.wheels) try { this.w.removeVehicleController(W.vc); } catch {}
    for (const c of v.cols) if (c) this.col.delete(c.handle);
    for (const rb of v.bodies) if (rb) this.w.removeRigidBody(rb);
    this.vehs.delete(id);
  }
  // ---------- per-step forces ----------
  applyVeh(v, dt) {
    const d = v.design, A = v.A, act = v.act || {};
    const val = (p, ch) => { const o = act[p.n]; const x = o ? o[ch] : 0; return Number.isFinite(x) ? x : 0; };
    // wheels
    for (const W of v.wheels) {
      const rb = v.bodies[W.bi]; if (!rb) continue;
      const lv = qrot(qconj(A4(rb.rotation())), A3(rb.linvel())), fwd = -lv[2], m = rb.mass();
      W.list.forEach((pi, k) => {
        const p = d.parts[pi], I = A.info[pi]; let drive = val(p, 'drive');
        const steer = val(p, 'steer'), side = Math.sign(I.center[0]) || 1;
        if (p.cfg.steer === 'tank') drive = clamp(drive - steer * side * .6, -1, 1);
        const vmax = 28, lim = drive * fwd > 0 ? Math.max(0, 1 - Math.abs(fwd) / vmax) : 1;
        W.vc.setWheelEngineForce(k, drive * p.cfg.power * lim);
        const sa = p.cfg.steer === 'steer' ? -steer * .5 : p.cfg.steer === 'rear' ? steer * .5 : 0;
        W.vc.setWheelSteering(k, sa);
        const br = val(p, 'brake');
        W.vc.setWheelBrake(k, br > 0 ? br * m * .02 : (Math.abs(drive) < .01 ? m * .0015 : 0));
      });
      W.vc.updateVehicle(dt, undefined, groups(0xffff, 0xffff & ~v.mb));
      W.list.forEach((pi, k) => { v.vis[pi] = [W.vc.wheelSteering(k) || 0, W.vc.wheelRotation(k) || 0, W.vc.wheelSuspensionLength(k) ?? .25]; });
    }
    for (let i = 0; i < d.parts.length; i++) {
      if (!v.alive[i]) continue;
      const p = d.parts[i], t = p.t; if (t === 'block' || t === 'core' || t === 'wheel') continue;
      const I = A.info[i], bi = A.partBody[i], rb = v.bodies[bi]; if (!rb) continue;
      const q = A4(rb.rotation()), P = A3(rb.translation()), wp = qrot(q, I.center).map((c, k) => c + P[k]);
      if (t === 'thruster') {
        const th = clamp(val(p, 'throttle'), 0, 1); v.vis[i] = [th];
        if (th > 0) { const f = qrot(q, scl(I.ax.y, -p.cfg.force * th * dt)); rb.applyImpulseAtPoint(V3(f), V3(wp), true); }
      } else if (t === 'rotor') {
        const th = clamp(val(p, 'throttle'), 0, 1), pc = clamp(val(p, 'pitch'), -1, 1), rc = clamp(val(p, 'roll'), -1, 1), yc = clamp(val(p, 'yaw'), -1, 1);
        v.vis[i] = [th]; const T = p.cfg.thrust * th, a = I.ax.y;
        let dir = a;
        if (p.cfg.tilt) {
          let tv = [rc, 0, pc]; tv = sub(tv, scl(a, dot(tv, a)));
          dir = nrm([a[0] + tv[0] * .2, a[1] + tv[1] * .2, a[2] + tv[2] * .2]);
          const hub = p.cfg.thrust * .22 * (.25 + th);
          const tq = [pc * hub, 0, -rc * hub]; const tqa = sub(tq, scl(a, dot(tq, a)));
          if (pc || rc) rb.applyTorqueImpulse(V3(qrot(q, scl(tqa, dt))), true);
        }
        if (T > 0) rb.applyImpulseAtPoint(V3(qrot(q, scl(dir, T * dt))), V3(wp), true);
        const react = -p.cfg.dir * T * .1 * (p.cfg.react ?? 1) - yc * p.cfg.thrust * .12;
        if (react) rb.applyTorqueImpulse(V3(qrot(q, scl(a, react * dt))), true);
      } else if (t === 'wing') {
        const fl = clamp(val(p, 'flap'), -1, 1); v.vis[i] = [fl];
        let n = I.ax.x.slice(); if (Math.abs(n[1]) > .5 ? n[1] < 0 : (Math.abs(n[0]) > .5 ? n[0] < 0 : n[2] < 0)) n = scl(n, -1);
        const inc = (p.cfg.inc + fl * p.cfg.flapDeg) * D2R;
        if (Math.abs(n[2]) < .9) n = nrm([n[0], n[1], n[2] + Math.tan(inc)]);
        const nw = qrot(q, n), com = A3(rb.worldCom()), lin = A3(rb.linvel()), ang = A3(rb.angvel());
        const vel = lin.map((c, k) => c + cross(ang, sub(wp, com))[k]), sp = len(vel);
        if (sp > .5) {
          const area = p.cfg.span * U * 2 * U, vn = dot(vel, nw), s = vn / sp;
          const cn = Math.sign(s) * Math.min(6.28 * Math.abs(s), 1.6), qd = .5 * RHO * AERO * area * sp * sp;
          let f = scl(nw, -qd * cn); f = f.map((c, k) => c - vel[k] / sp * qd * .025);
          const fl2 = len(f); if (fl2 > 30000) f = scl(f, 30000 / fl2);
          rb.applyImpulseAtPoint(V3(scl(f, dt)), V3(wp), true);
        }
      } else if (t === 'servo' || t === 'spring') {
        const bj = A.bodies.findIndex(B => B.joint === i), j = v.joints[bj]; if (!j || !v.bodies[bj]) continue;
        if (t === 'servo') { if (p.cfg.mode !== 'free') j.configureMotorPosition(clamp(clamp(val(p, 'angle'), Math.min(p.cfg.min, p.cfg.max), Math.max(p.cfg.min, p.cfg.max)), -178, 178) * D2R, 600 * p.cfg.stiff, 60 * Math.sqrt(p.cfg.stiff)); }
        else j.configureMotorPosition(clamp(val(p, 'extend'), 0, 1) * p.cfg.travel, 300 * p.cfg.stiff, 30 * p.cfg.damp);
      } else if (t === 'cannon') {
        if (val(p, 'fire') > .5 && this.time >= (v.nextFire[i] || 0) && this.time - v.born > .5) {
          v.nextFire[i] = this.time + p.cfg.cool; v.fired[i] = (v.fired[i] || 0) + 1;
          const dir = qrot(q, scl(I.ax.z, -1)), tip = wp.map((c, k) => c + dir[k] * (U * .5 + .45));
          const com = A3(rb.worldCom()), lin = A3(rb.linvel()), ang = A3(rb.angvel()), bv = lin.map((c, k) => c + cross(ang, sub(tip, com))[k]);
          this.fire(v, tip, bv.map((c, k) => c + dir[k] * p.cfg.speed), dir);
          rb.applyImpulse(V3(scl(dir, -PROJ_M * p.cfg.speed * .35)), true);
        }
        v.vis[i] = [v.fired[i] || 0];
      }
    }
  }
  fire(v, pos, vel, dir) {
    const R = this.R, rb = this.w.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(...pos).setLinvel(...vel).setCcdEnabled(true).setAngularDamping(.5)
      .setRotation(V4(lookQ(dir))));
    const c = this.w.createCollider(R.ColliderDesc.ball(PROJ_R).setDensity(PROJ_M / (4 / 3 * Math.PI * PROJ_R ** 3)).setRestitution(.2)
      .setCollisionGroups(groups(bit(14), 0xffff & ~v.mb)).setActiveEvents(R.ActiveEvents.COLLISION_EVENTS), rb);
    const pr = { id: this.nid++, rb, c, owner: v.owner, vid: v.id, t0: this.time };
    this.col.set(c.handle, { proj: pr }); this.proj.push(pr);
    this.events.push({ t: 'fire', p: pos.map(r2) });
  }
  // ---------- damage ----------
  damage(v, pi, dmg, by) {
    if (!v.alive[pi] || v.dead) return;
    if (this.time - v.born < 2) return; // spawn protection
    v.hp[pi] -= dmg; if (by != null) v.lastHitBy = by;
    if (v.hp[pi] <= 0) this.breakPart(v, pi, by);
  }
  breakPart(v, pi, by) {
    const p = v.design.parts[pi];
    if (p.t === 'core') { this.destroy(v, by); return; }
    this.detach(v, pi, 3);
    // connectivity from core
    const seen = new Set([v.A.coreIdx]), q = [v.A.coreIdx];
    while (q.length) { const i = q.shift(); for (const j of v.A.graph[i]) if (v.alive[j] && !seen.has(j)) { seen.add(j); q.push(j); } }
    let wheelsLost = p.t === 'wheel';
    v.alive.forEach((a, i) => { if (a && !seen.has(i)) { if (v.design.parts[i].t === 'wheel') wheelsLost = true; this.detach(v, i, 2); } });
    // remove joints whose servo or bodies are gone, then empty bodies (wheel controllers first)
    const B = v.A.bodies, empty = B.map(b => !b.parts.some(i => v.alive[i]));
    if (wheelsLost || empty.some((e, bi) => e && v.bodies[bi])) { for (const W of v.wheels) try { this.w.removeVehicleController(W.vc); } catch {} v.wheels = []; wheelsLost = true; }
    B.forEach((b, bi) => { if (bi > 0 && v.joints[bi] && (empty[bi] || empty[b.parent] || !v.alive[b.joint] || !v.bodies[b.parent])) { this.w.removeImpulseJoint(v.joints[bi], true); v.joints[bi] = null; } });
    B.forEach((b, bi) => { if (bi > 0 && empty[bi] && v.bodies[bi]) { for (let k = 1; k < B.length; k++) if (B[k].parent === bi) v.joints[k] = null; this.w.removeRigidBody(v.bodies[bi]); v.bodies[bi] = null; } });
    if (wheelsLost) this.buildWheels(v);
    this.events.push({ t: 'brk', v: v.id, pi });
  }
  detach(v, pi, kick) {
    if (!v.alive[pi]) return;
    v.alive[pi] = false;
    const c = v.cols[pi], rb = v.bodies[v.A.partBody[pi]]; if (!c || !rb) return;
    const pos = A3(c.translation()), rot = A4(c.rotation()), lin = A3(rb.linvel()), ang = A3(rb.angvel());
    this.col.delete(c.handle); this.w.removeCollider(c, true); v.cols[pi] = null;
    const p = v.design.parts[pi], I = v.A.info[pi], R = this.R;
    // debris body frame = the part's body frame shifted to part center, so meshes line up
    const bq = A4(rb.rotation()), wpos = qrot(bq, I.center).map((x, k) => x + A3(rb.translation())[k]);
    const db = this.w.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(...wpos).setRotation(V4(bq)).setLinearDamping(.2).setAngularDamping(.4)
      .setLinvel(lin[0] + (Math.random() - .5) * kick * 2, lin[1] + Math.random() * kick * 1.5, lin[2] + (Math.random() - .5) * kick * 2)
      .setAngvel({ x: ang[0] + (Math.random() - .5) * kick, y: ang[1] + (Math.random() - .5) * kick, z: ang[2] + (Math.random() - .5) * kick }));
    const dc = this.w.createCollider(this.colDesc(p, I, true).setCollisionGroups(G_DEBRIS), db);
    const deb = { id: this.nid++, rb: db, vid: v.id, pi, t0: this.time }; this.debris.push(deb); this.col.set(dc.handle, { deb });
    void pos; void rot;
    while (this.debris.length > 90) this.killDebris(this.debris[0]);
  }
  killDebris(d) { const i = this.debris.indexOf(d); if (i >= 0) this.debris.splice(i, 1); try { this.w.removeRigidBody(d.rb); } catch {} }
  destroy(v, by) {
    if (v.dead) return; v.dead = true;
    const core = v.bodies[0], cp = core ? A3(core.translation()) : [0, 0, 0];
    v.design.parts.forEach((p, i) => this.detach(v, i, 9));
    for (const W of v.wheels) try { this.w.removeVehicleController(W.vc); } catch {}
    v.wheels = [];
    for (const rb of v.bodies) if (rb) this.w.removeRigidBody(rb);
    v.bodies = v.bodies.map(() => null);
    this.vehs.delete(v.id);
    this.events.push({ t: 'kill', v: v.id, owner: v.owner, by: by ?? v.lastHitBy, p: cp.map(r2) });
  }
  // ---------- step ----------
  step() {
    const dt = DT;
    for (const v of this.vehs.values()) this.applyVeh(v, dt);
    this.w.step(this.eq);
    this.time += dt;
    const hits = [];
    this.eq.drainCollisionEvents((h1, h2, started) => { if (!started) return; const a = this.col.get(h1), b = this.col.get(h2);
      if (a && a.proj) hits.push([a.proj, b]); if (b && b.proj) hits.push([b.proj, a]); });
    for (const [pr, other] of hits) {
      if (pr.dead) continue; pr.dead = true;
      const pos = A3(pr.rb.translation()), vel = A3(pr.rb.linvel());
      if (other && other.v != null) {
        const v = this.vehs.get(other.v);
        if (v && !v.dead) {
          const rel = len(vel), dmg = 30 + rel * .7;
          const rb = v.bodies[v.A.partBody[other.pi]]; if (rb) rb.applyImpulseAtPoint(V3(scl(nrm(vel), 900)), V3(pos), true);
          if (v.owner !== pr.owner && this.damageOn) this.events.push({ t: 'hit', by: pr.owner, owner: v.owner, v: v.id });
          if (this.damageOn) {
            // splash to nearby parts
            const list = [];
            v.design.parts.forEach((p, i) => { if (!v.alive[i] || i === other.pi) return; const c = v.cols[i]; if (!c) return; const d = len(sub(A3(c.translation()), pos)); if (d < 1.3) list.push([i, dmg * .45 * (1 - d / 1.3)]); });
            this.damage(v, other.pi, dmg, pr.owner);
            for (const [i, d2] of list) if (!v.dead) this.damage(v, i, d2, pr.owner);
          }
        }
      }
      this.events.push({ t: 'boom', p: pos.map(r2) });
    }
    // projectiles cleanup
    this.proj = this.proj.filter(pr => {
      const old = this.time - pr.t0 > 6, y = pr.rb.translation().y;
      if (pr.dead || old || y < -50) { this.col.delete(pr.c.handle); this.w.removeRigidBody(pr.rb); return false; }
      return true;
    });
    for (const d of this.debris.slice()) if (this.time - d.t0 > 14 || d.rb.translation().y < -60) this.killDebris(d);
    // out of bounds / sunk
    for (const v of [...this.vehs.values()]) {
      const rb = v.bodies[0]; if (!rb) continue; const t = rb.translation();
      if (t.y < -40 || Math.abs(t.x) > WORLD.half + 40 || Math.abs(t.z) > WORLD.half + 40 || t.y > 600) this.destroy(v, null);
    }
  }
  // ---------- state (for render + network) ----------
  state() {
    const vs = [];
    for (const v of this.vehs.values()) {
      const b = v.bodies.map(rb => rb ? [...A3(rb.translation()), ...A4(rb.rotation())] : null);
      const rb = v.bodies[0], lv = rb ? A3(rb.linvel()) : [0, 0, 0], av = rb ? A3(rb.angvel()) : [0, 0, 0];
      const dead = []; v.alive.forEach((a, i) => { if (!a) dead.push(i); });
      vs.push({ id: v.id, b, lv, av, dead, vis: v.vis });
    }
    return {
      v: vs,
      p: this.proj.map(pr => [pr.id, ...A3(pr.rb.translation()), ...A4(pr.rb.rotation())]),
      d: this.debris.map(d => [d.id, d.vid, d.pi, ...A3(d.rb.translation()), ...A4(d.rb.rotation())]),
      c: this.crates.map(c => [...A3(c.translation()), ...A4(c.rotation())]),
    };
  }
}
const r2 = x => Math.round(x * 100) / 100;
function V4(q) { return { x: q[0], y: q[1], z: q[2], w: q[3] }; }
function lookQ(d) { // quaternion rotating -Z to d
  const f = [0, 0, -1], c = cross(f, d), w = 1 + dot(f, d);
  if (w < 1e-6) return [0, 1, 0, 0];
  const l = Math.hypot(c[0], c[1], c[2], w); return [c[0] / l, c[1] / l, c[2] / l, w / l];
}
