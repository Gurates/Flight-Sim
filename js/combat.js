import * as THREE from 'three';
import { FlightModel, G, atmosphere } from './flight.js';
import { createAircraftVisual } from './models.js';
import { randDir } from './effects.js';

const D2R = Math.PI / 180;
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();
const GRAV = new THREE.Vector3(0, -G, 0);
const CALLSIGNS = ['Viper', 'Ghost', 'Cobra', 'Falcon', 'Reaper', 'Raven', 'Mamba', 'Hunter', 'Shadow', 'Wolf'];
let csIdx = 0;

export function gunLeadPoint(shooter, target, out = new THREE.Vector3()) {
  const P0 = shooter.fm.pos, V0 = shooter.fm.vel, T0 = target.fm.pos, VT = target.fm.vel;
  const mv = shooter.spec.gun.vel;
  let t = P0.distanceTo(T0) / (mv + 1);
  for (let i = 0; i < 3; i++) {
    out.copy(T0).addScaledVector(VT, t).addScaledVector(V0, -t).addScaledVector(GRAV, -0.5 * t * t);
    t = out.distanceTo(P0) / mv;
  }
  return out;
}

export class Aircraft {
  constructor(game, id, team, opts = {}) {
    this.game = game; this.id = id; this.team = team;
    this.spec = game.AIRCRAFT[id];
    this.isPlayer = !!opts.isPlayer;
    this.callsign = opts.callsign || CALLSIGNS[csIdx++ % CALLSIGNS.length];
    this.fm = new FlightModel(this.spec);
    this.fm.groundFn = (x, z) => game.world.ground(x, z);
    this.visual = createAircraftVisual(id);
    this.radius = this.visual.obj.userData.radius;
    this.fm.gearHeight = -this.visual.obj.userData.bbox.min.y + 0.25;
    game.scene.add(this.visual.obj);
    this.maxHp = this.spec.hp; this.hp = this.maxHp;
    this.alive = true; this.dying = false; this.removed = false;
    this.ammo = this.spec.gun.ammo;
    this.missiles = this.spec.missiles.map(m => ({ ...m, left: m.count }));
    this.flares = this.spec.flares;
    this.weapon = 0;
    this.target = null; this.lockT = 0; this.locked = false; this.lockType = null;
    this.gunHeat = 0; this.firing = false; this.gunAcc = 0;
    this.missileCd = 0; this.flareCd = 0;
    this.kills = 0; this.lastAttacker = null;
    this.spin = new THREE.Vector3();
    this.t = Math.random() * 10;
    this.smokeAcc = 0;
    this.gearAnim = 1;
    this.visual.setGear(true);
  }

  get pos() { return this.fm.pos; }
  get vel() { return this.fm.vel; }

  setGear(down, instant = true) { this.fm.gear = down; this.visual.setGear(down, instant); }

  spawn(pos, heading, speed, throttle) {
    this.fm.reset(pos, heading, speed, throttle);
    this.setGear(speed < 5);
    this.syncVisual();
  }

  syncVisual() {
    this.visual.obj.position.copy(this.fm.pos);
    this.visual.obj.quaternion.copy(this.fm.quat);
  }

  localToWorld(arr, out = new THREE.Vector3()) {
    return out.set(arr[0], arr[1], arr[2]).applyQuaternion(this.fm.quat).add(this.fm.pos);
  }

  update(dt) {
    if (this.removed) return;
    this.t += dt;
    const fx = this.game.effects;
    if (this.dying) { this._updateDying(dt); return; }
    if (this.remote) this.game.net.drive(this, dt);
    else {
      this.fm.step(dt);
      if (this.fm.crashed) {
        this.hp = 0;
        this.game.onKilled(this, null, this.fm.crashReason);
        this.explodeFinal();
        return;
      }
    }
    this.syncVisual();
    this.visual.update(this.fm, this.t);
    if (this.visual.ignited) {
      for (const nz of this.spec.nozzles) {
        const p = this.localToWorld([nz[0], nz[1], nz[2] + this.spec.nozzleR * 2], _a);
        for (let i = 0; i < 6; i++) {
          const d = randDir();
          fx.fire.emit(p.x, p.y, p.z, this.fm.vel.x * 0.8 + d.x * 6, this.fm.vel.y * 0.8 + d.y * 6, this.fm.vel.z * 0.8 + d.z * 6, 0.18, this.spec.nozzleR * 2, this.spec.nozzleR * 5, [5, 2.6, 1, 1], [1, 0.3, 0.05, 0], 2, 0);
        }
      }
      if (this.isPlayer) this.game.audio && this.game.audio.abIgnite();
    }

    const fm = this.fm;
    const vapor = Math.max(0, (fm.nz - 5) / 3) + Math.max(0, (Math.abs(fm.alpha) * 57.3 - 14) / 15);
    if (vapor > 0 && fm.speed > 80 && fm.pos.y < 9000) {
      for (const wt of this.visual.tips) {
        const p = this.localToWorld(wt, _a);
        fx.smoke.emit(p.x, p.y, p.z, fm.vel.x * 0.85, fm.vel.y * 0.85, fm.vel.z * 0.85, 0.5 + vapor * 0.4, 0.25, 0.9, [1, 1, 1, Math.min(0.55, vapor * 0.4)], [1, 1, 1, 0], 6, 0);
      }
    }
    if (fm.mach > 0.97 && fm.mach < 1.04 && fm.pos.y < 6000) {
      const p = this.localToWorld([0, 0, 0], _a);
      for (let i = 0; i < 3; i++) { const d = randDir(); fx.smoke.emit(p.x + d.x * 3, p.y + d.y * 3, p.z + d.z * 3, fm.vel.x * 0.95, fm.vel.y * 0.95, fm.vel.z * 0.95, 0.2, 4, 8, [1, 1, 1, 0.16], [1, 1, 1, 0], 2, 0); }
    }
    const hpf = this.hp / this.maxHp;
    if (hpf < 0.6) {
      this.smokeAcc += dt * (hpf < 0.3 ? 40 : 18);
      while (this.smokeAcc > 1) {
        this.smokeAcc--;
        const nz = this.spec.nozzles[0];
        const p = this.localToWorld([nz[0] * 0.5, nz[1] + 0.3, nz[2] - 2], _a);
        fx.smoke.emit(p.x, p.y, p.z, fm.vel.x * 0.3, fm.vel.y * 0.3 + 2, fm.vel.z * 0.3, 3.5, 2, 12, [0.1, 0.1, 0.1, 0.7], [0.3, 0.3, 0.3, 0], 0.8, -1);
        if (hpf < 0.3) fx.fire.emit(p.x, p.y, p.z, fm.vel.x * 0.6, fm.vel.y * 0.6, fm.vel.z * 0.6, 0.3, 2.5, 1, [4, 1.6, 0.4, 1], [1, 0.2, 0, 0], 1, 0);
      }
    }
    if (fm.pos.y > 8000 && fm.speed > 150) {
      for (const nz of this.spec.nozzles) {
        const p = this.localToWorld([nz[0], nz[1], nz[2] + 3], _a);
        fx.smoke.emit(p.x, p.y, p.z, 0, 0, 0, 6, 0.8, 6, [1, 1, 1, 0.45], [1, 1, 1, 0], 0, 0);
      }
    }

    this.missileCd -= dt; this.flareCd -= dt;
    if (this.firing && this.ammo > 0) {
      this.gunAcc += dt * this.spec.gun.rps;
      while (this.gunAcc >= 1 && this.ammo > 0) { this.gunAcc--; this.game.weapons.fireBullet(this); }
    } else this.gunAcc = Math.min(this.gunAcc, 0.99);
    if (!this.remote) this._updateLock(dt);
  }

  weaponType() { return this.weapon === 0 ? 'gun' : this.missiles[this.weapon - 1].type; }

  lockParams(type, tgt) {
    const s = this.spec;
    if (type === 'ir') {
      _a.copy(this.fm.pos).sub(tgt.fm.pos).normalize();
      const tf = tgt.fm.forward(_b);
      const aspect = -_a.dot(tf);
      const range = s.irRange * (0.55 + 0.45 * Math.max(0, aspect)) * (tgt.fm.ab ? 1.4 : 1);
      return { cone: 22 * D2R, range, time: 0.9 };
    }
    const rcs = Math.pow(tgt.spec.rcs, 0.7);
    return { cone: 55 * D2R, range: s.radarRange * rcs, time: 1.4 / Math.pow(tgt.spec.rcs, 0.25) };
  }

  canLock(type, tgt) {
    if (!tgt || !tgt.alive) return false;
    const p = this.lockParams(type, tgt);
    _c.copy(tgt.fm.pos).sub(this.fm.pos);
    const d = _c.length();
    if (d > p.range || d < 250) return false;
    const ang = Math.acos(Math.max(-1, Math.min(1, _c.divideScalar(d).dot(this.fm.forward(_d)))));
    return ang < p.cone;
  }

  _updateLock(dt) {
    const type = this.weaponType();
    if (!this.target || !this.target.alive) { this.target = null; this.lockT = 0; this.locked = false; return; }
    if (type === 'gun') { this.lockT = 0; this.locked = false; return; }
    if (this.lockType !== type) { this.lockT = 0; this.locked = false; this.lockType = type; }
    if (this.canLock(type, this.target)) {
      this.lockT += dt;
      this.locked = this.lockT >= this.lockParams(type, this.target).time;
    } else { this.lockT = Math.max(0, this.lockT - dt * 2); this.locked = false; }
  }

  fireMissile() {
    if (this.weapon === 0 || this.missileCd > 0) return false;
    const m = this.missiles[this.weapon - 1];
    if (m.left <= 0) return false;
    m.left--;
    this.missileCd = 0.8;
    this.game.weapons.launchMissile(this, m, this.locked ? this.target : null);
    return true;
  }

  dropFlares() {
    if (this.flareCd > 0 || this.flares <= 0) return false;
    this.flares--; this.flareCd = 0.35;
    this.game.weapons.dropFlares(this);
    return true;
  }

  damage(amount, attacker) {
    if (!this.alive) return;
    if (this.remote) { if (attacker && attacker.isPlayer) this.game.net.hit(this.remote.pid, amount); return; }
    this.hp -= amount;
    if (attacker) this.lastAttacker = attacker;
    if (this.isPlayer) this.game.onPlayerDamaged && this.game.onPlayerDamaged(amount, attacker);
    this.fm.damageFactor = 0.55 + 0.45 * Math.max(0, this.hp / this.maxHp);
    if (this.hp <= 0) {
      this.game.onKilled(this, attacker, attacker ? attacker.callsign : '');
      this.startDying();
    }
  }

  startDying() {
    this.alive = false; this.dying = true; this.firing = false;
    this.spin.set((Math.random() - 0.5) * 2, (Math.random() - 0.5) * 1.5, (Math.random() - 0.5) * 6);
    this.game.effects.explosion(this.fm.pos, this.fm.vel, 0.7, 10);
    this.dieT = 0;
  }

  _updateDying(dt) {
    const fm = this.fm, fx = this.game.effects;
    this.dieT += dt;
    fm.vel.addScaledVector(GRAV, dt);
    fm.vel.multiplyScalar(Math.exp(-0.15 * dt));
    fm.pos.addScaledVector(fm.vel, dt);
    _a.copy(this.spin).multiplyScalar(dt);
    const dq = new THREE.Quaternion().setFromEuler(new THREE.Euler(_a.x, _a.y, _a.z));
    fm.quat.multiply(dq);
    this.syncVisual();
    for (let i = 0; i < 3; i++) {
      fx.fire.emit(fm.pos.x, fm.pos.y, fm.pos.z, fm.vel.x * 0.2 + (Math.random() - 0.5) * 6, fm.vel.y * 0.2, fm.vel.z * 0.2 + (Math.random() - 0.5) * 6, 0.5, 5, 2, [4, 1.8, 0.5, 1], [1, 0.2, 0, 0], 1, 0);
      fx.smoke.emit(fm.pos.x, fm.pos.y, fm.pos.z, fm.vel.x * 0.1, fm.vel.y * 0.1 + 3, fm.vel.z * 0.1, 6, 5, 28, [0.08, 0.08, 0.08, 0.8], [0.3, 0.3, 0.3, 0], 0.5, -1);
    }
    const g = this.game.world.ground(fm.pos.x, fm.pos.z);
    if (fm.pos.y <= g.h + 1 || this.dieT > 25) this.explodeFinal();
  }

  explodeFinal() {
    if (this.removed) return;
    this.alive = false; this.dying = false; this.removed = true;
    const fm = this.fm;
    const g = this.game.world.ground(fm.pos.x, fm.pos.z);
    _a.copy(fm.pos); _a.y = Math.max(_a.y, g.h + 2);
    this.game.effects.explosion(_a, null, 1.4, 8);
    if (g.water) {
      for (let i = 0; i < 60; i++) this.game.effects.smoke.emit(_a.x, 1, _a.z, (Math.random() - 0.5) * 30, 20 + Math.random() * 50, (Math.random() - 0.5) * 30, 3 + Math.random() * 2, 4, 18, [0.95, 0.97, 1, 0.8], [0.9, 0.92, 0.95, 0], 1, 9);
    } else if (fm.pos.y < g.h + 40) this.game.effects.wreck(_a, 1);
    this.game.audio && this.game.audio.explosion(_a);
    this.visual.obj.visible = false;
    this.game.scene.remove(this.visual.obj);
  }

  dispose() {
    this.game.scene.remove(this.visual.obj);
    this.removed = true;
  }
}

function missileMesh() {
  const g = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: 0xe8e8e4, roughness: 0.5, metalness: 0.2 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x555a60, roughness: 0.5 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 3.2, 10).rotateX(Math.PI / 2), white);
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.5, 10).rotateX(-Math.PI / 2), dark);
  nose.position.z = -1.85;
  g.add(body, nose);
  for (let i = 0; i < 4; i++) {
    const f = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.32, 0.35), white);
    f.position.set(0, 0, 1.3); f.rotation.z = i * Math.PI / 2; f.translateY(0.2);
    g.add(f);
    const f2 = f.clone(); f2.scale.set(1, 0.7, 0.8); f2.position.z = -0.6; g.add(f2);
  }
  return g;
}

export class Weapons {
  constructor(game) {
    this.game = game;
    this.bullets = [];
    this.missiles = [];
    this.flares = [];
    this.tmpl = missileMesh();
  }

  fireBullet(ac) {
    const s = ac.spec.gun, fm = ac.fm;
    ac.ammo--;
    const f = fm.forward(_a);
    const spread = s.spread;
    _b.set((Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread, 0).applyQuaternion(fm.quat);
    f.add(_b).normalize();
    const p = fm.pos.clone().addScaledVector(f, 8).addScaledVector(fm.right(_c), 0.6);
    const v = fm.vel.clone().addScaledVector(f, s.vel);
    this.game.effects.muzzle(p, f, fm.vel, s.caliber > 25);
    ac._tc = ((ac._tc || 0) + 1) % 3;
    this.bullets.push({ p, v, life: 2.6, owner: ac, dmg: s.dmg, caliber: s.caliber, tracer: ac._tc === 0, col: ac.team === 0 ? [1, 0.75, 0.3] : [1, 0.45, 0.25] });
    if (ac.isPlayer || this.game.audio) this.game.audio && this.game.audio.gunShot(ac);
  }

  launchMissile(ac, m, target) {
    const fm = ac.fm;
    const mesh = this.tmpl.clone();
    if (m.type === 'radar') mesh.scale.set(1.25, 1.25, 1.15);
    const p = fm.pos.clone().addScaledVector(fm.up(_a), -1.2).addScaledVector(fm.right(_b), (Math.random() - 0.5) * 3);
    const dir = fm.forward(_c).clone();
    const v = fm.vel.clone().addScaledVector(dir, 20);
    mesh.position.copy(p);
    this.game.scene.add(mesh);
    const ms = { p, v, dir, mesh, spec: m, target, owner: ac, t: 0, alive: true, minDist: 1e9, speed0: v.length(), smokeAcc: 0 };
    this.missiles.push(ms);
    this.game.onMissileLaunch && this.game.onMissileLaunch(ms);
  }

  dropFlares(ac) {
    const fm = ac.fm;
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const v = fm.vel.clone().multiplyScalar(0.6).addScaledVector(fm.right(_a), side * 25).addScaledVector(fm.up(_b), -15);
      this.flares.push({ p: fm.pos.clone(), v, life: 4, owner: ac, fm: { pos: null, vel: null } });
    }
    const flares = this.flares.slice(-2), net = this.game.net;
    for (const ms of this.missiles) {
      if (ac.remote || !ms.alive || ms.target !== ac) continue;
      const d = ms.p.distanceTo(fm.pos);
      if (d > 4000) continue;
      const chance = ms.spec.type === 'ir' ? 0.32 : 0.14;
      if (Math.random() < chance) { ms.target = { decoy: flares[0] }; net && net.decoyed(ms); }
    }
    if (ac.isPlayer && net) net.flare();
    this.game.audio && this.game.audio.flare(ac);
  }

  update(dt) {
    const game = this.game, world = game.world, fx = game.effects;
    const acs = game.aircraft;
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      b.life -= dt;
      _a.copy(b.p);
      b.v.y -= G * dt;
      b.p.addScaledVector(b.v, dt);
      let hit = false;
      if (!b.owner.remote) for (const ac of acs) {
        if (ac === b.owner || !ac.alive) continue;
        if (segSphere(_a, b.p, ac.fm.pos, ac.radius)) {
          ac.damage(b.dmg, b.owner); fx.smallHit(b.p); hit = true;
          if (b.owner.isPlayer) game.onPlayerHit && game.onPlayerHit(ac);
          break;
        }
      }
      if (!hit && b.p.y < world.getHeight(b.p.x, b.p.z) + 0.5) {
        const water = world.getHeight(b.p.x, b.p.z) < 0;
        if (water && b.p.y > 0.5) {  }
        else { fx.groundHit(b.p, water); hit = true; }
      }
      if (hit || b.life <= 0) { this.bullets[i] = this.bullets[this.bullets.length - 1]; this.bullets.pop(); }
    }
    fx.setTracers(this.bullets);

    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const m = this.missiles[i];
      m.t += dt;
      const sp = m.spec;
      const atm = atmosphere(m.p.y);
      let speed = m.v.length();
      if (m.t < sp.burn) speed = Math.min(speed + 260 * dt, m.speed0 + sp.speed);
      else speed -= (18 + speed * speed * 0.00006) * atm.sigma * dt + 4 * dt;
      let tgtPos = null, tgtVel = null;
      if (m.target) {
        if (m.target.decoy) { if (m.target.decoy.life > 0) { tgtPos = m.target.decoy.p; tgtVel = m.target.decoy.v; } else m.target = null; }
        else if (m.target.alive) { tgtPos = m.target.fm.pos; tgtVel = m.target.fm.vel; }
        else m.target = null;
      }
      const dir = m.dir;
      if (tgtPos && m.t > 0.35) {
        _a.copy(tgtPos).sub(m.p);
        const dist = _a.length();
        const closing = Math.max(150, speed - _b.copy(tgtVel).dot(_a) / dist * 0.0 + 0.0);
        const tgo = Math.min(dist / closing, 8);
        _b.copy(tgtPos).addScaledVector(tgtVel, tgo * 0.9).sub(m.p).normalize();
        if (_a.normalize().dot(dir) < Math.cos(70 * D2R)) m.target = null;
        const maxTurn = sp.g * G / Math.max(speed, 100) * dt * Math.min(1, atm.sigma * 2 + 0.2);
        const ang = dir.angleTo(_b);
        if (ang > 1e-5) {
          const k = Math.min(1, maxTurn / ang);
          dir.lerp(_b, k).normalize();
          speed -= Math.min(ang, maxTurn) / dt * 0.5 * dt * 40;
        }
        if (dist < m.minDist) m.minDist = dist;
        if (m.auth !== false && m.target && !m.target.decoy && (dist < 14 || (m.minDist < 45 && dist > m.minDist + 3))) {
          const dmg = dist < 14 ? 95 : 95 * (1 - (m.minDist - 14) / 40);
          if (m.owner.isPlayer) this.game.onPlayerHit && this.game.onPlayerHit(m.target, true);
          m.target.damage(dmg, m.owner);
          this._detonate(m, i); continue;
        }
        if (m.target && m.target.decoy && dist < 10) { this._detonate(m, i); continue; }
      }
      speed = Math.max(speed, 60);
      m.v.copy(dir).multiplyScalar(speed);
      m.v.y -= m.t > sp.burn ? G * dt * 0.0 : 0;
      m.p.addScaledVector(m.v, dt);
      m.mesh.position.copy(m.p);
      m.mesh.quaternion.setFromUnitVectors(_c.set(0, 0, -1), dir);
      if (m.t < sp.burn + 0.3) {
        _d.copy(m.p).addScaledVector(dir, -2);
        const steps = Math.max(1, Math.ceil(speed * dt / 6));
        for (let s = 0; s < steps; s++) {
          const k = s / steps;
          const px = _d.x - m.v.x * dt * k, py = _d.y - m.v.y * dt * k, pz = _d.z - m.v.z * dt * k;
          fx.smoke.emit(px, py, pz, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, 4 + Math.random() * 2, 1.2, 9, [0.92, 0.92, 0.92, 0.55], [0.8, 0.8, 0.82, 0], 0.4, -0.3);
        }
        if (m.t < sp.burn) fx.fire.emit(_d.x, _d.y, _d.z, -dir.x * 30, -dir.y * 30, -dir.z * 30, 0.08, 1.6, 0.5, [6, 3, 1.2, 1], [3, 0.6, 0.1, 0], 0, 0);
      }
      if (m.p.y < world.getHeight(m.p.x, m.p.z) || m.p.y < 0 || m.t > sp.life) { this._detonate(m, i); continue; }
    }

    for (let i = this.flares.length - 1; i >= 0; i--) {
      const f = this.flares[i];
      f.life -= dt;
      f.v.multiplyScalar(Math.exp(-1.2 * dt)); f.v.y -= G * 0.6 * dt;
      f.p.addScaledVector(f.v, dt);
      fx.fire.emit(f.p.x, f.p.y, f.p.z, 0, 0, 0, 0.18, 4, 1.5, [8, 6, 3, 1], [3, 1, 0.3, 0], 0, 0);
      fx.smoke.emit(f.p.x, f.p.y, f.p.z, 0, 0, 0, 2.5, 1.2, 5, [0.9, 0.9, 0.9, 0.35], [0.9, 0.9, 0.9, 0], 0, -0.5);
      if (f.life <= 0) { this.flares[i] = this.flares[this.flares.length - 1]; this.flares.pop(); }
    }
  }

  _detonate(m, i) {
    m.alive = false;
    this.game.net && this.game.net.detonated(m);
    this.game.effects.explosion(m.p, m.v, 0.45);
    this.game.audio && this.game.audio.explosion(m.p, 0.6);
    for (const ac of this.game.aircraft) {
      if (!ac.alive || ac === m.target) continue;
      const d = ac.fm.pos.distanceTo(m.p);
      if (d < 30) ac.damage(60 * (1 - d / 30), m.owner);
    }
    this.game.scene.remove(m.mesh);
    this.missiles.splice(i, 1);
  }

  clear() {
    for (const m of this.missiles) this.game.scene.remove(m.mesh);
    this.missiles = []; this.bullets = []; this.flares = [];
  }
}

function segSphere(a, b, c, r) {
  _c.copy(b).sub(a);
  const L2 = _c.lengthSq();
  _d.copy(c).sub(a);
  let t = L2 > 0 ? _d.dot(_c) / L2 : 0;
  t = Math.max(0, Math.min(1, t));
  _d.copy(a).addScaledVector(_c, t);
  return _d.distanceToSquared(c) < r * r;
}
