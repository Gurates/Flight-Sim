import * as THREE from 'three';
import { gunLeadPoint } from './combat.js';
import { WORLD } from './world.js';

const D2R = Math.PI / 180;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const _q = new THREE.Quaternion(), _l = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();

export function steerToward(fm, dir, gUse = 1, maxPitch = 0.92) {
  _q.copy(fm.quat).invert();
  _l.copy(dir).normalize().applyQuaternion(_q);
  const ahead = -_l.z;
  const angOff = Math.acos(clamp(ahead, -1, 1));
  const rollErr = Math.atan2(_l.x, _l.y);
  const bank = fm.bankAngle;
  const wLevel = 1 - smooth(1.5 * D2R, 10 * D2R, angOff);
  let rollTarget = rollErr * (1 - wLevel) + (-bank) * wLevel * 0.6;
  if (angOff < 25 * D2R && Math.abs(rollErr) > 100 * D2R) rollTarget = -bank * 0.5;
  const roll = clamp(rollTarget * 2.2, -1, 1);
  const elev = Math.atan2(_l.y, -_l.z);
  const aligned = smooth(1.6, 0.35, Math.abs(rollErr));
  let pitch;
  if (angOff < 12 * D2R) pitch = clamp(elev * 5, -0.6, 1);
  else pitch = clamp(elev * 3, -0.3, 1) * Math.max(aligned, wLevel);
  if (angOff > 60 * D2R && Math.abs(rollErr) < 0.5) pitch = 1;
  pitch = Math.min(pitch * gUse, maxPitch);
  const yaw = clamp(Math.atan2(_l.x, -_l.z) * 4, -1, 1) * (1 - smooth(4 * D2R, 15 * D2R, angOff));
  fm.input.pitch = pitch; fm.input.roll = roll; fm.input.yaw = yaw;
  return angOff;
}

export class AIPilot {
  constructor(game, ac, diff) {
    this.game = game; this.ac = ac; this.d = diff;
    this.state = 'patrol';
    this.retarget = 0; this.jinkT = 0; this.jink = new THREE.Vector3();
    this.noise = new THREE.Vector3(); this.noiseT = 0;
    this.burst = 0; this.burstCd = 0; this.missileWait = 4 + Math.random() * 4;
    this.desired = new THREE.Vector3(0, 0, -1);
    this.flareT = 0;
  }

  pickTarget() {
    const me = this.ac;
    let best = null, bd = Infinity;
    for (const o of this.game.aircraft) {
      if (!o.alive || o.team === me.team) continue;
      const d = o.fm.pos.distanceTo(me.fm.pos);
      if (d < bd) { bd = d; best = o; }
    }
    me.target = best;
  }

  update(dt) {
    const me = this.ac, fm = me.fm, d = this.d;
    if (!me.alive) { me.firing = false; return; }
    this.retarget -= dt;
    if (this.retarget <= 0 || !me.target || !me.target.alive) { this.pickTarget(); this.retarget = 3; }
    const tgt = me.target;
    const world = this.game.world;
    this.noiseT -= dt;
    if (this.noiseT <= 0) { this.noise.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(d.aimTol * D2R * 1.2); this.noiseT = 0.8 + Math.random(); }

    let gUse = d.gUse, throttle = 1.0, fire = false, brake = false;
    const speed = fm.speed;
    const fwd = fm.forward(_a).clone();

    let threat = null, td = Infinity;
    for (const m of this.game.weapons.missiles) {
      if (m.target !== me) continue;
      const dd = m.p.distanceTo(fm.pos);
      if (dd < td) { td = dd; threat = m; }
    }
    let chaser = null;
    for (const o of this.game.aircraft) {
      if (!o.alive || o.team === me.team) continue;
      _b.copy(fm.pos).sub(o.fm.pos); const dd = _b.length();
      if (dd < 1400 && _b.normalize().dot(o.fm.forward(_c)) > 0.94 && fwd.dot(o.fm.forward(_c)) > 0.3) chaser = o;
    }

    const dir = this.desired;
    if (threat && td < 6000) {
      this.state = 'evade';
      _b.copy(threat.p).sub(fm.pos).normalize();
      _c.crossVectors(_b, new THREE.Vector3(0, 1, 0)).normalize();
      if (_c.dot(fwd) < 0) _c.negate();
      dir.copy(_c).addScaledVector(new THREE.Vector3(0, 1, 0), fm.pos.y > 2500 ? -0.35 : 0.25).normalize();
      throttle = td < 2500 ? 0.7 : 1.2;
      this.flareT -= dt;
      if (td < 2600 && this.flareT <= 0 && Math.random() < d.flareSkill) { me.dropFlares(); this.flareT = 0.45; }
    } else if (chaser) {
      this.state = 'defend';
      this.jinkT -= dt;
      if (this.jinkT <= 0) { this.jink.set(Math.random() - 0.5, (Math.random() - 0.3) * 0.8, Math.random() - 0.5).normalize(); this.jinkT = 1.5 + Math.random() * 2; }
      _b.copy(chaser.fm.pos).sub(fm.pos).normalize();
      _c.crossVectors(_b, this.jink).normalize();
      dir.copy(_c).addScaledVector(_b, -0.2).normalize();
      throttle = 1.2;
      if (Math.random() < dt * 0.5 * d.flareSkill) me.dropFlares();
    } else if (tgt) {
      this.state = 'attack';
      const tp = tgt.fm.pos;
      _b.copy(tp).sub(fm.pos);
      const dist = _b.length();
      if (dist < 2200) {
        const lead = gunLeadPoint(me, tgt, _c);
        const pure = _b.clone().normalize();
        const leadDir = lead.clone().sub(fm.pos).normalize();
        dir.copy(pure).lerp(leadDir, d.lead).normalize().add(this.noise).normalize();
        const off = fwd.angleTo(leadDir);
        if (off < d.aimTol * D2R && dist < 1150 && me.ammo > 0) fire = true;
        const closing = -(_a.copy(tgt.fm.vel).sub(fm.vel)).dot(pure);
        if (dist < 700 && closing > 60 && fwd.dot(pure) > 0.8) { throttle = 0.35; brake = true; }
        else throttle = speed < 210 ? 1.2 : 1.0;
      } else {
        const tgo = Math.min(dist / Math.max(speed, 150), 6);
        _c.copy(tp).addScaledVector(tgt.fm.vel, tgo * 0.6).sub(fm.pos).normalize();
        dir.copy(_c);
        throttle = dist > 5000 || speed < 230 ? 1.2 : 1.0;
      }
      this.missileWait -= dt;
      if (me.target && this.missileWait <= 0) {
        for (let k = 0; k < me.missiles.length; k++) {
          const ms = me.missiles[k];
          if (ms.left <= 0) continue;
          const minR = ms.type === 'ir' ? 600 : 2000, maxR = ms.type === 'ir' ? 3800 : Math.min(ms.range * 0.55, 14000);
          if (dist < minR || dist > maxR) continue;
          me.weapon = k + 1;
          if (me.locked && me.lockType === ms.type) {
            if (Math.random() < d.missileChance) { me.fireMissile(); }
            this.missileWait = 9 + Math.random() * 10;
          }
          break;
        }
        if (me.weapon !== 0 && this.missileWait > 0 && !me.locked && this.missileWait < -6) { me.weapon = 0; this.missileWait = 3; }
      }
      if (speed < 150) gUse *= 0.55;
    } else {
      this.state = 'patrol';
      dir.set(fwd.x, 0, fwd.z).normalize();
      throttle = 0.8;
    }

    const r = Math.hypot(fm.pos.x, fm.pos.z);
    if (r > WORLD * 0.42) { _b.set(-fm.pos.x, 0, -fm.pos.z).normalize(); dir.lerp(_b, smooth(WORLD * 0.42, WORLD * 0.5, r)).normalize(); }
    if (fm.pos.y > 11000 && dir.y > 0) { dir.y *= 0.2; dir.normalize(); }

    const look = Math.max(2.5, speed / 70);
    let minClear = Infinity;
    for (const t of [0.5, 1, 2, look]) {
      _b.copy(fm.pos).addScaledVector(fm.vel, t);
      const gh = world.ground(_b.x, _b.z).h;
      minClear = Math.min(minClear, _b.y - gh);
    }
    const agl = fm.pos.y - world.ground(fm.pos.x, fm.pos.z).h;
    const danger = minClear < 250 || agl < 180;
    if (danger) {
      _b.set(fwd.x, 0, fwd.z).normalize();
      dir.copy(_b).addScaledVector(new THREE.Vector3(0, 1, 0), minClear < 120 ? 1.6 : 0.8).normalize();
      gUse = 1; throttle = 1.2; fire = false;
    } else if (dir.y < 0 && agl < 900) {
      dir.y *= agl / 900; dir.normalize();
    }

    steerToward(fm, dir, gUse, me.spec.tv === 'none' ? 1 : 0.9);
    fm.throttle = throttle;
    fm.input.brake = brake;
    fm.input.superManeuver = false;

    this.burstCd -= dt;
    if (fire && this.burstCd <= 0) { this.burst = 0.5 + Math.random() * 0.5; this.burstCd = this.burst + 0.4 + d.react; }
    if (this.burst > 0) { this.burst -= dt; me.firing = true; } else me.firing = false;
    if (me.firing) me.weapon = me.weapon;
  }
}
