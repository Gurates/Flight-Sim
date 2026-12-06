import * as THREE from 'three';

export const G = 9.81;
const D2R = Math.PI / 180;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export function atmosphere(h) {
  h = Math.max(0, h);
  let T, rho;
  if (h < 11000) { T = 288.15 - 0.0065 * h; rho = 1.225 * Math.pow(T / 288.15, 4.2559); }
  else { T = 216.65; rho = 0.36392 * Math.exp(-(h - 11000) / 6341.6); }
  return { rho, a: Math.sqrt(401.874 * T), sigma: rho / 1.225 };
}

const FWD = new THREE.Vector3(0, 0, -1), UP = new THREE.Vector3(0, 1, 0), RIGHT = new THREE.Vector3(1, 0, 0);
const _qi = new THREE.Quaternion(), _vb = new THREE.Vector3(), _f = new THREE.Vector3(), _u = new THREE.Vector3(),
  _r = new THREE.Vector3(), _ld = new THREE.Vector3(), _sd = new THREE.Vector3(), _acc = new THREE.Vector3(),
  _dq = new THREE.Quaternion(), _w = new THREE.Vector3(), _vh = new THREE.Vector3(), _tmp = new THREE.Vector3();

export class FlightModel {
  constructor(spec) {
    this.s = spec;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.quat = new THREE.Quaternion();
    this.accel = new THREE.Vector3();
    this.input = { pitch: 0, roll: 0, yaw: 0, brake: false, superManeuver: false };
    this.throttle = 0.8;
    this.engine = 0.8;
    this.rollRate = 0;
    this.alpha = 0; this.beta = 0; this.mach = 0; this.ias = 0; this.qdyn = 0;
    this.nz = 1; this.stalled = false; this.onGround = false; this.gear = true;
    this.thrustN = 0; this.thrustFrac = 0; this.ab = false;
    this.damageFactor = 1;
    this.crashed = false; this.crashReason = '';
    this.groundFn = null;
    this.tvDeflect = { p: 0, y: 0 };
    this.sweep = spec.swing ? 0 : undefined;
  }

  forward(t = new THREE.Vector3()) { return t.copy(FWD).applyQuaternion(this.quat); }
  up(t = new THREE.Vector3()) { return t.copy(UP).applyQuaternion(this.quat); }
  right(t = new THREE.Vector3()) { return t.copy(RIGHT).applyQuaternion(this.quat); }

  get speed() { return this.vel.length(); }
  get pitchAngle() { const f = this.forward(_tmp); return Math.asin(clamp(f.y, -1, 1)); }
  get bankAngle() {
    const r = this.right(_r), u = this.up(_u);
    return Math.atan2(-r.y, u.y);
  }
  get heading() { const f = this.forward(_tmp); return Math.atan2(f.x, -f.z); }

  CL(a) {
    const s = this.s, as = s.alphaStall * D2R, aa = Math.abs(a), sg = Math.sign(a) || 1;
    const cla = s.clMax / as;
    if (aa <= as) return sg * cla * aa;
    const post = 1.15 * Math.sin(2 * Math.min(aa, Math.PI * 0.75)) * 0.95;
    const t = smooth(as, as + 10 * D2R, aa);
    return sg * (s.clMax * (1 - t) + Math.min(s.clMax * 0.85, post) * t);
  }

  machDrag(M, ws = 1) {
    const s = this.s;
    let f;
    if (M < 0.8) f = 1;
    else if (M < 1.05) f = 1 + (s.wave - 1) * smooth(0.8, 1.05, M);
    else f = s.wave - (s.wave - s.superDrag) * smooth(1.05, 1.6, M);
    f = 1 + (f - 1) * ws;
    if (M > s.machMax - 0.1) f *= 1 + 10 * Math.pow(M - (s.machMax - 0.1), 2);
    return f;
  }

  step(dt) {
    if (this.crashed) return;
    const n = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / n;
    for (let i = 0; i < n; i++) this._step(h);
  }

  _step(dt) {
    const s = this.s, inp = this.input;
    const f = this.forward(_f), u = this.up(_u), r = this.right(_r);
    const v = this.vel.length();
    const atm = atmosphere(this.pos.y);
    const q = 0.5 * atm.rho * v * v;
    this.qdyn = q; this.mach = v / atm.a; this.ias = Math.sqrt(2 * q / 1.225);
    const W = s.mass * G;

    _qi.copy(this.quat).invert();
    _vb.copy(this.vel).applyQuaternion(_qi);
    const alpha = v > 1 ? Math.atan2(-_vb.y, -_vb.z) : 0;
    const beta = v > 1 ? Math.atan2(_vb.x, Math.hypot(_vb.y, _vb.z)) : 0;
    this.alpha = alpha; this.beta = beta;

    const thrCmd = this.throttle;
    const spool = thrCmd > this.engine ? 1.6 : 1.1;
    this.engine += clamp(thrCmd - this.engine, -dt / spool * 1.2, dt / spool * 1.2);
    const e = this.engine;
    this.ab = e > 1.0;
    let T = e <= 1 ? s.thrustDry * Math.max(0, e) : s.thrustDry + (s.thrustAB - s.thrustDry) * Math.min(1, (e - 1) / 0.2);
    T *= Math.pow(atm.sigma, 0.7) * (1 + 0.32 * Math.min(this.mach, 2.2)) * this.damageFactor;
    this.thrustN = T;
    this.thrustFrac = T / (s.thrustAB * Math.pow(atm.sigma, 0.7) * (1 + 0.32 * Math.min(this.mach, 2.2)));

    let swK = 1, swD = 1, swW = 1;
    if (s.swing) {
      const tgt = this.onGround ? 0 : smooth(s.swing.m0, s.swing.m1, this.mach);
      this.sweep += clamp(tgt - this.sweep, -dt * s.swing.rate, dt * s.swing.rate);
      const sw = this.sweep;
      swK = 1 - 0.15 * sw; swD = 1 + 1.6 * sw; swW = 1.5 - sw;
    }
    const aa = Math.abs(alpha), as = s.alphaStall * D2R;
    const cl = swK * this.CL(alpha) + (this.gear && Math.abs(alpha) < as ? 0.3 * Math.min(1, Math.abs(alpha) / (8 * D2R)) * Math.sign(alpha) : 0);
    const cd = s.cd0 * this.machDrag(this.mach, swW) + s.k * swD * Math.min(cl * cl, s.clMax * s.clMax)
      + 1.35 * Math.pow(Math.sin(aa), 2) * smooth(as * 0.7, as + 15 * D2R, aa)
      + (this.gear ? 0.022 : 0) + (inp.brake && !this.onGround ? 0.07 : 0);
    this.stalled = aa > as && !this.onGround;

    let lift = q * s.wingArea * cl;
    const maxLift = s.maxG * 1.08 * W;
    lift = clamp(lift, -maxLift * 0.5, maxLift);

    _acc.set(0, -G * s.mass, 0);
    if (v > 0.5) {
      _vh.copy(this.vel).multiplyScalar(1 / v);
      _ld.copy(u).addScaledVector(_vh, -u.dot(_vh));
      if (_ld.lengthSq() > 1e-6) { _ld.normalize(); _acc.addScaledVector(_ld, lift); }
      _acc.addScaledVector(_vh, -q * s.wingArea * cd);
      _sd.copy(r).addScaledVector(_vh, -r.dot(_vh));
      if (_sd.lengthSq() > 1e-6) { _sd.normalize(); _acc.addScaledVector(_sd, -q * s.wingArea * 0.9 * clamp(beta, -0.6, 0.6)); }
    }
    _acc.addScaledVector(f, T);
    _acc.multiplyScalar(1 / s.mass);

    this.nz = (_acc.dot(u) + G * u.y) / G;

    const authAero = clamp(q / s.qRef, 0, 1);
    const tvF = s.tv !== 'none' ? clamp(this.thrustN / (s.thrustDry * 0.6), 0, 1.3) : 0;

    let wfpPitch = 0, wfpYaw = 0;
    if (v > 5 && !this.onGround) {
      _tmp.copy(_acc).addScaledVector(_vh, -_acc.dot(_vh));
      wfpPitch = _tmp.dot(_ld) / v;
      wfpYaw = _tmp.dot(_sd) / v;
    }

    const pin = inp.pitch;
    const nCmd = pin >= 0 ? 1 + pin * (s.maxG - 1) : 1 + pin * (1 - s.minG);
    const cla = s.clMax / as;
    let alphaCmd = (nCmd * W) / (q * s.wingArea + 1) / cla;
    const aLim = s.alphaLimit * D2R;
    alphaCmd = clamp(alphaCmd, -aLim * 0.45, aLim);
    const belowCorner = q * s.wingArea * s.clMax < s.maxG * W;
    if (s.tv !== 'none') {
      if (inp.superManeuver && pin > 0.3) alphaCmd = Math.max(alphaCmd, s.tvAlphaMax * D2R * pin);
      else if (pin > 0.9 && belowCorner) alphaCmd = Math.max(alphaCmd, (s.alphaLimit + (Math.min(60, s.tvAlphaMax) - s.alphaLimit) * (pin - 0.9) / 0.1) * D2R);
    }
    if (this.onGround) alphaCmd = clamp(pin * 14 * D2R, 0, 14 * D2R);
    const pitchAuthRate = (s.pitchAuth * authAero + s.tvPitch * tvF) * D2R;
    let alphaRate = clamp((alphaCmd - alpha) * 4.5, -pitchAuthRate, pitchAuthRate);
    if (this.onGround && q < 0.25 * W / s.wingArea) alphaRate = Math.min(alphaRate, 0);
    let pitchRate = wfpPitch + alphaRate;
    if (pitchAuthRate < 0.05) pitchRate += -alpha * 0.4;
    this.tvDeflect.p = s.tv !== 'none' ? clamp((alphaRate - (s.pitchAuth * authAero * D2R) * Math.sign(alphaRate)) / (s.tvPitch * D2R + 1e-6), -1, 1) : 0;

    const rollAuth = clamp(q / (s.qRef * 0.8), 0.08, 1) * (1 - 0.6 * smooth(aLim * 0.5, aLim * 1.2, aa));
    const tvRoll = s.tvRoll * tvF * (1 - authAero);
    let rollCmd = inp.roll * (s.rollRate * rollAuth + tvRoll) * D2R;
    if (this.onGround) rollCmd = 0;
    this.rollRate += (rollCmd - this.rollRate) * Math.min(1, dt / s.rollTau);

    const betaCmd = -inp.yaw * (6 + (s.tvYaw > 0 ? 18 * (1 - authAero) : 0)) * D2R * (inp.superManeuver && s.tvYaw > 0 ? 4 : 1);
    const yawAuthRate = (s.yawRate * clamp(q / s.qRef, 0.05, 1) + s.tvYaw * tvF) * D2R;
    let betaRate = clamp((betaCmd - beta) * 3, -yawAuthRate, yawAuthRate);
    let yawRate = -wfpYaw + betaRate;
    if (this.onGround) yawRate = -inp.yaw * clamp(v / 15, 0, 1) * 0.35 * clamp(30 / (v + 1), 0.15, 1);

    _w.set(pitchRate, yawRate, -this.rollRate);
    const ang = _w.length() * dt;
    if (ang > 1e-9) { _dq.setFromAxisAngle(_w.normalize(), ang); this.quat.multiply(_dq).normalize(); }

    this.vel.addScaledVector(_acc, dt);
    this.accel.copy(_acc);
    this.pos.addScaledVector(this.vel, dt);

    this._ground(dt);
  }

  _ground(dt) {
    if (!this.groundFn) return;
    const s = this.s;
    const g = this.groundFn(this.pos.x, this.pos.z);
    const gh = g.h + (this.gearHeight ?? s.gearHeight);
    const bottom = this.pos.y - gh;
    if (bottom > 0.05) { this.onGround = false; return; }
    const pitch = this.pitchAngle * 180 / Math.PI, bank = Math.abs(this.bankAngle * 180 / Math.PI);
    const vs = this.vel.y;
    const okSurface = g.runway || g.flat;
    if (!this.gear || !okSurface || vs < -6 || bank > 12 || pitch < -6 || pitch > 18) {
      this.crash(!this.gear ? 'Gövde üstü iniş' : !okSurface ? 'Araziye çarpma' : 'Sert iniş');
      return;
    }
    this.onGround = true;
    this.pos.y = gh;
    if (this.vel.y < 0) this.vel.y = 0;
    const f = this.forward(_f);
    const yaw = Math.atan2(f.x, -f.z);
    let p = Math.max(0, this.pitchAngle);
    const level = new THREE.Quaternion().setFromEuler(new THREE.Euler(p, -yaw, 0, 'YXZ'));
    this.quat.slerp(level, Math.min(1, dt * 8));
    this.rollRate = 0;
    const vh = Math.hypot(this.vel.x, this.vel.z);
    const fric = (this.input.brake ? 7 : 0.25) * dt;
    const nv = Math.max(0, vh - fric);
    const fh = Math.hypot(f.x, f.z) || 1;
    this.vel.x = f.x / fh * nv; this.vel.z = f.z / fh * nv;
  }

  crash(reason) {
    if (this.crashed) return;
    this.crashed = true; this.crashReason = reason;
  }

  reset(pos, headingRad, speed, throttle = 0.85) {
    this.pos.copy(pos);
    this.quat.setFromAxisAngle(UP, -headingRad);
    this.vel.copy(this.forward(new THREE.Vector3())).multiplyScalar(speed);
    this.throttle = throttle; this.engine = throttle;
    this.rollRate = 0; this.crashed = false; this.onGround = false;
  }
}
