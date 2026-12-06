import * as THREE from 'three';

// Tüm sesler ve müzik WebAudio ile kod içinde sentezlenir; harici dosya/lisans yok.
const C = 343;
const PROF = {
  f16: { n: 1, whine: 1.0, fan: 1.0, roar: 1.0, rumble: 1.0 },
  f18: { n: 2, whine: 1.1, fan: 1.05, roar: 0.95, rumble: 1.05 },
  f35: { n: 1, whine: 0.82, fan: 0.9, roar: 1.25, rumble: 1.35 },
  f22: { n: 2, whine: 0.92, fan: 0.95, roar: 1.15, rumble: 1.2 },
  su57: { n: 2, whine: 1.22, fan: 1.1, roar: 1.05, rumble: 1.1 },
  typhoon: { n: 2, whine: 1.15, fan: 1.1, roar: 1.0, rumble: 1.0 },
  f14: { n: 2, whine: 0.95, fan: 0.95, roar: 1.15, rumble: 1.25 },
};
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
const _d = new THREE.Vector3(), _f = new THREE.Vector3(), _v = new THREE.Vector3();

const SIX = 60 / 96 / 4;
const CHORDS = [
  { r: 38, t: [0, 3, 7, 10] },
  { r: 34, t: [0, 4, 7, 11] },
  { r: 41, t: [0, 4, 7, 9] },
  { r: 36, t: [0, 4, 7, 14] },
];
const SECT = [
  { pad: 1, arp: 900 },
  { pad: 1, arp: 1400, bass: 1, hat: 1 },
  { pad: 1, arp: 2400, bass: 1, hat: 1, kick: 1, snare: 1, lead: 1, crash: 1 },
  { pad: 1, arp: 2400, bass: 1, hat: 1, kick: 1, snare: 1, lead: 1, fill: 1 },
  { pad: 1, arp: 700 },
  { pad: 1, arp: 1800, bass: 1, hat: 1, kick: 2 },
  { pad: 1, arp: 2600, bass: 1, hat: 1, kick: 1, snare: 1, lead: 2, crash: 1 },
  { pad: 1, arp: 2600, bass: 1, hat: 1, kick: 1, snare: 1, lead: 2, fill: 1 },
];
const BASS = [1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 2, 0];
const ARP = [0, 2, 1, 3, 2, 4, 3, 5, 4, 3, 2, 4, 1, 3, 0, 2];
const MEL = [
  [[0, 69, 6], [6, 65, 4], [10, 67, 2], [12, 69, 4]],
  [[0, 74, 8], [8, 72, 4], [12, 69, 4]],
  [[0, 70, 6], [6, 69, 4], [10, 65, 6]],
  [[0, 62, 12]],
  [[0, 72, 6], [6, 69, 4], [10, 72, 2], [12, 77, 4]],
  [[0, 76, 8], [8, 72, 8]],
  [[0, 67, 6], [6, 64, 4], [10, 67, 2], [12, 72, 4]],
  [[0, 76, 8], [8, 74, 8]],
];

export class AudioSys {
  constructor() {
    this.ctx = null; this.vol = 0.8; this.musicOn = true; this.wantMusic = false;
    this.gunKey = ''; this.enemyGun = new WeakMap(); this.gunBufs = {};
    this.camVel = new THREE.Vector3(); this.camPrev = null;
  }

  init() {
    if (this.ctx) { if (this.ctx.state !== 'running') this.ctx.resume(); return; }
    const ctx = this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.knee.value = 12; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.25;
    this.master = ctx.createGain(); this.master.gain.value = this.vol;
    this.master.connect(comp).connect(ctx.destination);
    this.verb = ctx.createConvolver(); this.verb.buffer = this._impulse(2.8, 2.6);
    const vg = ctx.createGain(); vg.gain.value = 0.45; this.verb.connect(vg).connect(this.master);
    this.sfx = this._gain(1, this.master);
    this.play = this._gain(0, this.sfx);
    this.cockF = ctx.createBiquadFilter(); this.cockF.type = 'lowpass'; this.cockF.frequency.value = 18000; this.cockF.Q.value = 0.6;
    this.cockF.connect(this.play);
    this.ext = this._gain(1, this.cockF);
    this.music = this._gain(0, this.master);
    this.brown = this._noise(3, 'brown'); this.white = this._noise(2, 'white'); this.pink = this._noise(3, 'pink');
    this.crackle = this._crackleBuf(3);
    this._buildEngine(); this._buildEnv(); this._buildAvionics(); this._buildFlyby();
    this.t = 0; this.spool = 0; this.abLvl = 0; this.aliveLvl = 0; this.wasFiring = false;
    this.ph = { rd: 0, rw: 0, al: 0 };
    if (this.wantMusic) this.startMusic();
  }

  _gain(v, dest) { const g = this.ctx.createGain(); g.gain.value = v; if (dest) g.connect(dest); return g; }
  _filter(type, f, q = 0.7) { const b = this.ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; }
  _loop(buf, rate = 1) { const s = this.ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.playbackRate.value = rate; s.loopStart = 0; s.start(0, Math.random() * buf.duration); return s; }
  _layer(buf, type, f, q, dest) { const s = this._loop(buf), fl = this._filter(type, f, q), g = this._gain(0, dest); s.connect(fl).connect(g); return { s, f: fl, g }; }
  _osc(type, f) { const o = this.ctx.createOscillator(); o.type = type; o.frequency.value = f; o.start(); return o; }

  _noise(sec, type) {
    const ctx = this.ctx, n = ctx.sampleRate * sec, b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
    let last = 0, b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      if (type === 'brown') { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
      else if (type === 'pink') { b0 = 0.99765 * b0 + w * 0.099; b1 = 0.963 * b1 + w * 0.2965; b2 = 0.57 * b2 + w * 1.0526; d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2; }
      else d[i] = w;
    }
    const fade = Math.floor(ctx.sampleRate * 0.02);
    for (let i = 0; i < fade; i++) { const k = i / fade; d[n - fade + i] = d[n - fade + i] * (1 - k) + d[i] * k; }
    return b;
  }

  _crackleBuf(sec) {
    const ctx = this.ctx, sr = ctx.sampleRate, n = sr * sec, b = ctx.createBuffer(1, n, sr), d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * 0.04;
    const pops = Math.floor(sec * 70);
    for (let k = 0; k < pops; k++) {
      const at = Math.floor(Math.random() * n), a = Math.pow(Math.random(), 2) * (Math.random() < 0.5 ? -1 : 1), len = 30 + Math.random() * 260;
      for (let i = 0; i < len * 4; i++) d[(at + i) % n] += a * Math.exp(-i / len) * (Math.random() * 2 - 1);
    }
    let pk = 0; for (let i = 0; i < n; i++) pk = Math.max(pk, Math.abs(d[i]));
    for (let i = 0; i < n; i++) d[i] /= pk;
    return b;
  }

  _impulse(sec, decay) {
    const ctx = this.ctx, n = ctx.sampleRate * sec, b = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, decay);
    }
    return b;
  }

  _gunBuf(rps, cal) {
    const key = rps + '_' + cal;
    if (this.gunBufs[key]) return this.gunBufs[key];
    const ctx = this.ctx, sr = ctx.sampleRate, per = Math.round(sr / rps), cnt = Math.max(4, Math.round(rps * 0.5)), n = per * cnt;
    const b = ctx.createBuffer(1, n, sr), d = b.getChannelData(0);
    const big = cal > 25, mid = cal > 20;
    const tail = Math.round(sr * (big ? 0.14 : 0.07)), fb = big ? 58 : mid ? 82 : 112;
    for (let k = 0; k < cnt; k++) {
      const a = 0.75 + Math.random() * 0.25, off = k * per + Math.floor(Math.random() * per * 0.06);
      for (let i = 0; i < tail; i++) {
        const tt = i / sr;
        const crack = (Math.random() * 2 - 1) * Math.exp(-tt / (big ? 0.007 : 0.0035));
        const body = Math.sin(2 * Math.PI * fb * tt * (1 - tt * 2.5)) * Math.exp(-tt / (big ? 0.04 : 0.014));
        d[(off + i) % n] += a * (crack * 0.7 + body * (big ? 1.2 : mid ? 0.95 : 0.8));
      }
    }
    let pk = 0; for (let i = 0; i < n; i++) pk = Math.max(pk, Math.abs(d[i]));
    for (let i = 0; i < n; i++) d[i] *= 0.9 / pk;
    return (this.gunBufs[key] = b);
  }

  _buildEngine() {
    const ctx = this.ctx;
    this.rumble = this._layer(this.brown, 'lowpass', 120, 0.7, this.ext);
    this.roar = this._layer(this.white, 'bandpass', 700, 0.55, this.ext);
    this.abRum = this._layer(this.brown, 'lowpass', 170, 0.9, this.ext);
    this.abCrk = this._layer(this.crackle, 'highpass', 280, 0.7, this.ext);
    this.turb = [];
    for (let i = 0; i < 2; i++) {
      const o = this._osc('sawtooth', 800), bp = this._filter('bandpass', 800, 14), g = this._gain(0, this.ext);
      const fan = this._osc('triangle', 120), fg = this._gain(0, this.ext);
      const lfo = this._osc('sine', 4.3 + i * 1.7), lg = this._gain(5, o.frequency);
      lfo.connect(lg);
      o.connect(bp).connect(g); fan.connect(fg);
      this.turb.push({ o, bp, g, fan, fg });
    }
    this.gunF = this._filter('lowpass', 9000, 0.5); this.gunF.connect(this.play);
    this.gunG = this._gain(0, this.gunF);
  }

  _buildEnv() {
    this.wind = this._layer(this.white, 'bandpass', 400, 0.8, this.ext);
    this.buffet = this._layer(this.brown, 'lowpass', 90, 1.2, this.ext);
    this.buffet.s.playbackRate.value = 0.5;
    this.ecs = this._layer(this.pink, 'highpass', 2200, 0.5, this.play);
  }

  _buildAvionics() {
    const hp = this._filter('highpass', 280, 0.7), lp = this._filter('lowpass', 5200, 0.7);
    hp.connect(lp).connect(this.play);
    this.avi = this._gain(1, hp);
    this.sk = this._osc('triangle', 300);
    const growl = this._loop(this.brown, 3);
    this.skDev = this._gain(0, this.sk.frequency); growl.connect(this.skDev);
    this.skAM = this._gain(0.65, null);
    const am = this._osc('sine', 23); this.skAMd = this._gain(0.35, this.skAM.gain); am.connect(this.skAMd);
    this.skG = this._gain(0, this.avi);
    this.sk.connect(this.skAM).connect(this.skG);
    this.rd = this._osc('sine', 1000); this.rdG = this._gain(0, this.avi); this.rd.connect(this.rdG);
    this.rw = this._osc('square', 1200); const rwl = this._filter('lowpass', 2600, 0.7); this.rwG = this._gain(0, this.avi); this.rw.connect(rwl).connect(this.rwG);
    this.al = this._osc('square', 500); const all = this._filter('lowpass', 2200, 0.7); this.alG = this._gain(0, this.avi); this.al.connect(all).connect(this.alG);
  }

  _buildFlyby() {
    const ctx = this.ctx;
    this.fly = [0, 1].map(() => {
      const pan = ctx.createStereoPanner(), g = this._gain(0, null);
      g.connect(pan).connect(this.ext);
      const roar = this._layer(this.white, 'bandpass', 600, 0.6, g);
      const rum = this._layer(this.brown, 'lowpass', 200, 0.7, g);
      const o = this._osc('sawtooth', 900), bp = this._filter('bandpass', 900, 10), wg = this._gain(0, g);
      o.connect(bp).connect(wg);
      return { pan, g, roar, rum, o, bp, wg };
    });
  }

  setListener(cam) { this.cam = cam; }

  _spatial(p) {
    const cam = this.cam;
    if (!cam) return { d: 0, pan: 0 };
    _v.copy(p).applyMatrix4(cam.matrixWorldInverse);
    const d = _v.length();
    return { d, pan: clamp(_v.x / (d + 1), -0.85, 0.85) };
  }

  _out(pan, verb, dest) {
    const ctx = this.ctx, g = ctx.createGain();
    let node = g;
    if (pan) { const p = ctx.createStereoPanner(); p.pan.value = pan; g.connect(p); node = p; }
    node.connect(dest || this.sfx);
    if (verb) { const v = ctx.createGain(); v.gain.value = verb; node.connect(v).connect(this.verb); }
    return g;
  }

  _shot(o) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + (o.delay || 0), dur = o.dur;
    const s = ctx.createBufferSource(); s.buffer = o.buf || this.white; s.playbackRate.value = o.rate || 1;
    const f = this._filter(o.type || 'lowpass', o.f0 || 8000, o.q || 0.7);
    if (o.f1) f.frequency.exponentialRampToValueAtTime(o.f1, t + dur);
    const g = ctx.createGain(), a = o.attack || 0.002;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(o.gain, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(this._out(o.pan, o.verb, o.dest));
    s.start(t, Math.random() * (s.buffer.duration - dur - 0.1 > 0 ? s.buffer.duration - dur - 0.1 : 0)); s.stop(t + dur + 0.05);
  }

  _tone(o) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + (o.delay || 0), dur = o.dur;
    const osc = ctx.createOscillator(); osc.type = o.wave || 'sine'; osc.frequency.setValueAtTime(o.f0, t);
    if (o.f1) osc.frequency.exponentialRampToValueAtTime(o.f1, t + dur);
    const g = ctx.createGain(), a = o.attack || 0.003;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(o.gain, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let n = osc;
    if (o.lp) { const f = this._filter('lowpass', o.lp, 0.7); n.connect(f); n = f; }
    n.connect(g).connect(this._out(o.pan, o.verb, o.dest));
    osc.start(t); osc.stop(t + dur + 0.05);
  }

  explosion(p, scale = 1) {
    if (!this.ctx) return;
    const { d, pan } = this._spatial(p);
    const g = scale * Math.min(1.2, 700 / (d + 150));
    if (g < 0.012) return;
    const delay = Math.min(2.5, d / C * 0.5), lp = 250 + 9000 / (1 + d / 250);
    if (d < 1500) this._shot({ buf: this.white, type: 'bandpass', f0: Math.min(lp, 3000), q: 0.6, gain: g * 0.8, dur: 0.14, delay, pan });
    this._shot({ buf: this.brown, rate: 0.7, f0: Math.min(1000, lp), f1: 80, gain: Math.min(1.4, g * 1.6), dur: 2.8, attack: 0.006, delay, pan, verb: 0.5 + Math.min(0.5, d / 3000) });
    this._tone({ f0: 72, f1: 28, gain: Math.min(1, g * 0.9), dur: 0.9, delay, pan });
    if (d < 900) this._shot({ buf: this.crackle, type: 'bandpass', f0: 1800, q: 0.8, gain: g * 0.25, dur: 1.4, attack: 0.05, delay: delay + 0.1, pan });
  }

  flare(ac) {
    if (!this.ctx) return;
    let g = 1, pan = 0;
    if (!ac.isPlayer) { const s = this._spatial(ac.fm.pos); if (s.d > 1500) return; g = Math.min(0.6, 150 / (s.d + 50)); pan = s.pan; }
    this._shot({ type: 'highpass', f0: 1200, gain: 0.3 * g, dur: 0.07, pan });
    this._tone({ f0: 170, f1: 55, gain: 0.25 * g, dur: 0.14, pan });
    this._shot({ type: 'bandpass', f0: 3200, f1: 1800, q: 1.2, gain: 0.07 * g, dur: 0.6, attack: 0.03, delay: 0.04, pan });
  }

  missileLaunch(ac) {
    if (!this.ctx) return;
    let g = 1, pan = (Math.random() - 0.5) * 0.4, lp = 1;
    if (!ac.isPlayer) { const s = this._spatial(ac.fm.pos); g = Math.min(0.55, 400 / (s.d + 80)); pan = s.pan; lp = 1 / (1 + s.d / 800); if (g < 0.02) return; }
    this._shot({ buf: this.brown, f0: 500, f1: 120, gain: 0.8 * g, dur: 0.4, pan });
    this._shot({ type: 'bandpass', f0: 600 + 1400 * lp, f1: 450, q: 0.8, gain: 0.5 * g, dur: 2.4, attack: 0.03, pan, verb: 0.3 });
    this._shot({ type: 'highpass', f0: 4000 * lp + 500, gain: 0.08 * g, dur: 1.6, attack: 0.05, pan });
  }

  gunShot(ac) {
    if (!this.ctx || ac.isPlayer) return;
    const now = this.ctx.currentTime, last = this.enemyGun.get(ac) || 0;
    if (now - last < 0.25) return;
    this.enemyGun.set(ac, now);
    const { d, pan } = this._spatial(ac.fm.pos);
    if (d > 3000) return;
    const g = Math.min(0.5, 180 / (d + 60)), gn = ac.spec.gun;
    this._shot({ buf: this._gunBuf(gn.rps, gn.caliber), f0: 12000 / (1 + d / 300), gain: g, dur: 0.27, attack: 0.01, delay: Math.min(2, d / C * 0.5), pan, verb: 0.3 });
  }

  hit(kill) {
    if (kill) {
      this._tone({ f0: 660, gain: 0.09, dur: 0.16, dest: this.sfx });
      this._tone({ f0: 990, gain: 0.09, dur: 0.3, delay: 0.09, verb: 0.2 });
      this._shot({ buf: this.brown, f0: 500, f1: 120, gain: 0.4, dur: 0.4 });
    } else {
      this._shot({ type: 'bandpass', f0: 4200, q: 3, gain: 0.22, dur: 0.05 });
      this._tone({ wave: 'square', f0: 2400, gain: 0.025, dur: 0.03 });
    }
  }

  damage() {
    [317, 523, 811, 1190].forEach((f, i) => this._tone({ wave: 'triangle', f0: f, f1: f * 0.97, gain: 0.08 / (i + 1), dur: 0.45 }));
    this._shot({ type: 'bandpass', f0: 2500, q: 0.9, gain: 0.45, dur: 0.12 });
    this._shot({ buf: this.brown, f0: 300, gain: 0.6, dur: 0.3 });
  }

  abIgnite() {
    this._shot({ buf: this.brown, f0: 900, f1: 140, gain: 0.9, dur: 0.9, attack: 0.02 });
    this._tone({ f0: 55, f1: 32, gain: 0.5, dur: 0.5 });
    this._shot({ buf: this.crackle, type: 'highpass', f0: 400, gain: 0.25, dur: 0.6, attack: 0.03 });
  }

  gear() {
    if (!this.ctx) return;
    this._tone({ wave: 'sawtooth', f0: 300, f1: 345, lp: 900, gain: 0.035, dur: 2.4, attack: 0.25, dest: this.play });
    this._shot({ buf: this.brown, f0: 320, gain: 0.5, dur: 0.25, delay: 2.3, dest: this.play });
    this._tone({ f0: 95, f1: 50, gain: 0.3, dur: 0.2, delay: 2.3, dest: this.play });
  }

  uiHover() { if (this.ctx) this._tone({ f0: 1900, gain: 0.018, dur: 0.035 }); }
  uiClick() {
    if (!this.ctx) return;
    this._tone({ wave: 'triangle', f0: 880, f1: 1320, gain: 0.06, dur: 0.08 });
    this._shot({ type: 'highpass', f0: 5000, gain: 0.03, dur: 0.03 });
  }

  _setGun(g) {
    if (this.gunSrc) { this.gunSrc.stop(); this.gunSrc.disconnect(); }
    this.gunSrc = this._loop(this._gunBuf(g.rps, g.caliber));
    this.gunSrc.connect(this.gunG);
    this.rotary = g.rps >= 50;
    this.gunLvl = g.caliber > 25 ? 0.85 : g.caliber > 20 ? 0.7 : 0.6;
  }

  update(dt, player, state = {}, others) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const on = !!player && !state.paused;
    this.play.gain.setTargetAtTime(on ? 1 : 0, t, on ? 0.15 : 0.06);
    if (!on) { this.gunG.gain.setTargetAtTime(0, t, 0.02); this.camPrev = null; return; }
    const set = (p, v, tc = 0.08) => p.setTargetAtTime(v, t, tc);
    const fm = player.fm, cam = this.cam, prof = PROF[player.id] || PROF.f16;
    this.t += dt;
    if (this.gunKey !== player.id) { this._setGun(player.spec.gun); this.gunKey = player.id; }

    if (cam && dt > 0) {
      if (this.camPrev) { _v.copy(cam.position).sub(this.camPrev).divideScalar(dt); if (_v.length() > 700) _v.setLength(700); this.camVel.lerp(_v, 0.25); }
      else this.camPrev = new THREE.Vector3();
      this.camPrev.copy(cam.position);
    }

    const alive = player.alive;
    this.aliveLvl += ((alive ? 1 : 0) - this.aliveLvl) * (1 - Math.exp(-dt / 0.25));
    const e = alive ? clamp(fm.engine, 0, 1.2) : 0;
    this.spool += (Math.min(1, e) - this.spool) * (1 - Math.exp(-dt / (e > this.spool ? 0.9 : 1.6)));
    const ab = alive && fm.ab ? clamp((e - 1) / 0.2, 0, 1) : 0;
    this.abLvl += (ab - this.abLvl) * (1 - Math.exp(-dt / 0.35));
    const sp = this.spool, al = this.abLvl, cockpit = !!state.cockpit;

    let att = 1, dop = 1, rear = 1;
    if (cam && !cockpit) {
      _d.copy(cam.position).sub(fm.pos);
      const dist = _d.length() || 1; _d.divideScalar(dist);
      att = Math.pow(Math.min(1, 45 / dist), 0.8);
      rear = clamp((1 - _d.dot(fm.forward(_f))) / 2, 0, 1);
      dop = clamp((C - this.camVel.dot(_d)) / (C - fm.vel.dot(_d)), 0.5, 2);
    }
    set(this.cockF.frequency, cockpit ? 1500 : 18000, 0.05);
    const k = att * (cockpit ? 0.6 : 1) * this.aliveLvl;

    set(this.rumble.f.frequency, 70 + sp * 170 + al * 60);
    set(this.rumble.g.gain, k * prof.rumble * (0.16 + sp * 0.32 + al * 0.4));
    set(this.rumble.s.playbackRate, dop);
    set(this.roar.f.frequency, (350 + sp * 1100 + al * 300) * dop);
    set(this.roar.g.gain, k * prof.roar * (0.03 + sp * sp * 0.2 + al * 0.18) * (0.45 + 0.75 * rear));
    set(this.roar.s.playbackRate, dop);
    set(this.abRum.f.frequency, 150 + al * 90);
    set(this.abRum.g.gain, k * al * 0.6 * prof.rumble);
    set(this.abCrk.g.gain, k * al * 0.3 * (0.4 + 0.8 * rear));
    set(this.abCrk.s.playbackRate, dop * (0.9 + 0.2 * al));
    this.turb.forEach((tb, i) => {
      const act = i < prof.n ? 1 / Math.sqrt(prof.n) : 0;
      const f = 2400 * prof.whine * (0.32 + 0.68 * sp) * dop * (1 + i * 0.006);
      set(tb.o.frequency, f, 0.05); set(tb.bp.frequency, f, 0.05);
      set(tb.g.gain, act * k * 0.04 * (0.25 + 0.75 * sp) * (1.3 - 0.6 * rear) * (cockpit ? 1.8 : 1));
      set(tb.fan.frequency, f * 0.135 * prof.fan, 0.05);
      set(tb.fg.gain, act * k * 0.03 * sp);
    });

    const spd = fm.speed, aoa = Math.abs(fm.alpha || 0);
    const gearAir = fm.gear && !fm.onGround ? 0.05 * clamp(spd / 150, 0, 1) : 0;
    set(this.wind.f.frequency, 250 + spd * 2.2);
    set(this.wind.g.gain, att * (Math.pow(clamp(spd / 320, 0, 1), 1.5) * 0.26 * (1 + Math.min(1.5, aoa * 4)) + gearAir) * (cockpit ? 0.7 : 1));
    const buf = clamp((aoa - 0.22) / 0.3, 0, 1) * clamp((fm.qdyn || 0) / 15000, 0, 1) * 0.6 + (fm.stalled ? 0.25 : 0);
    const roll = fm.onGround ? clamp(spd / 80, 0, 1) * 0.35 : 0;
    set(this.buffet.g.gain, att * (buf + roll), 0.1);
    set(this.ecs.g.gain, cockpit ? 0.018 : 0, 0.2);

    const firing = alive && player.firing && player.ammo > 0;
    if (firing && !this.wasFiring && this.rotary) {
      const pr = this.gunSrc.playbackRate; pr.cancelScheduledValues(t); pr.setValueAtTime(0.6, t); pr.linearRampToValueAtTime(1, t + 0.25);
    }
    if (!firing && this.wasFiring && this.rotary) this._tone({ wave: 'sawtooth', f0: 170, f1: 40, lp: 700, gain: 0.05, dur: 0.6, dest: this.play });
    this.wasFiring = firing;
    set(this.gunG.gain, firing ? this.gunLvl : 0, firing ? 0.01 : 0.025);
    set(this.gunF.frequency, cockpit ? 2800 : 9000, 0.05);

    this._avionics(dt, player, state, alive);
    this._flyby(player, others, cockpit);
  }

  _avionics(dt, player, state, alive) {
    const t = this.ctx.currentTime, ph = this.ph;
    const fast = (p, v) => p.setTargetAtTime(v, t, 0.004);
    let skF = 220, skG = 0, skD = 0, skAm = 0.35, rdG = 0, rdF = 1000;
    if (alive && player.weapon > 0) {
      const mt = player.weaponType(), tg = player.target;
      let prog = 0;
      if (tg && tg.alive && mt !== 'gun') { try { prog = clamp(player.lockT / player.lockParams(mt, tg).time, 0, 1); } catch (e) { prog = 0; } }
      if (mt === 'ir') {
        if (player.locked) { skF = 1350; skG = 0.06; skD = 14; skAm = 0.08; }
        else if (prog > 0) { skF = 260 + 420 * prog; skG = 0.035 + 0.02 * prog; skD = 90 - 50 * prog; }
        else if (tg) { skF = 220; skG = 0.012; skD = 70; }
      } else if (mt === 'radar') {
        if (player.locked) { ph.rd += dt * 12; rdF = 1560; rdG = ph.rd % 1 < 0.75 ? 0.04 : 0; }
        else if (prog > 0) { ph.rd += dt * (2.5 + 9 * prog); rdF = 1050; rdG = ph.rd % 1 < 0.35 ? 0.035 : 0; }
      }
    }
    this.sk.frequency.setTargetAtTime(skF, t, 0.03);
    this.skDev.gain.setTargetAtTime(skD, t, 0.05);
    this.skAMd.gain.setTargetAtTime(skAm, t, 0.05);
    this.skG.gain.setTargetAtTime(skG, t, 0.03);
    this.rd.frequency.setValueAtTime(rdF, t);
    fast(this.rdG.gain, rdG);

    let rwG = 0, rwF = 1200;
    if (alive && state.missileWarn) { ph.rw += dt * 14; rwF = ph.rw % 2 < 1 ? 850 : 1250; rwG = 0.05; }
    else if (alive && state.lockWarn) { ph.rw = (ph.rw + dt) % 1.1; rwF = 1150; rwG = (ph.rw < 0.08 || (ph.rw > 0.14 && ph.rw < 0.22)) ? 0.045 : 0; }
    else ph.rw = 0;
    this.rw.frequency.setValueAtTime(rwF, t); fast(this.rwG.gain, rwG);

    let alG = 0, alF = 500;
    if (alive && state.pullUp) { ph.al = (ph.al + dt) % 0.75; alF = 480 + 700 * Math.min(1, ph.al / 0.45); alG = ph.al < 0.45 ? 0.045 : 0; }
    else if (alive && state.stall) { ph.al = (ph.al + dt) % 0.25; alF = 420; alG = ph.al < 0.13 ? 0.04 : 0; }
    else ph.al = 0;
    this.al.frequency.setTargetAtTime(alF, t, 0.01); fast(this.alG.gain, alG);
  }

  _flyby(player, others, cockpit) {
    const t = this.ctx.currentTime, cam = this.cam;
    const set = (p, v, tc = 0.08) => p.setTargetAtTime(v, t, tc);
    const near = [];
    if (cam && others) for (const a of others) {
      if (a === player || !a.alive || a.removed) continue;
      const d = cam.position.distanceTo(a.fm.pos);
      if (d < 2000) near.push({ a, d });
    }
    near.sort((x, y) => x.d - y.d);
    this.fly.forEach((v, i) => {
      const n = near[i];
      if (!n) { set(v.g.gain, 0, 0.15); return; }
      const fm = n.a.fm, d = Math.max(1, n.d), prof = PROF[n.a.id] || PROF.f16;
      _d.copy(cam.position).sub(fm.pos).divideScalar(d);
      const dop = clamp((C - this.camVel.dot(_d)) / (C - fm.vel.dot(_d)), 0.5, 2);
      const rear = clamp((1 - _d.dot(fm.forward(_f))) / 2, 0, 1);
      const e = clamp(fm.engine, 0, 1.2), ab = fm.ab ? 1 : 0;
      const g = 1 / (1 + Math.pow(d / 90, 1.5)) * (0.5 + 0.5 * Math.min(1, e) + ab * 0.4) * (cockpit ? 0.6 : 1);
      set(v.g.gain, g * 1.2);
      set(v.pan.pan, this._spatial(fm.pos).pan, 0.05);
      set(v.roar.f.frequency, (450 + 700 * Math.min(1, e)) * dop / (1 + d / 1500));
      set(v.roar.g.gain, 0.25 * (0.5 + rear));
      set(v.roar.s.playbackRate, dop);
      set(v.rum.g.gain, 0.3 + ab * 0.3);
      set(v.rum.s.playbackRate, dop);
      const wf = 2400 * prof.whine * (0.32 + 0.68 * Math.min(1, e)) * dop;
      set(v.o.frequency, wf, 0.05); set(v.bp.frequency, wf, 0.05);
      set(v.wg.gain, 0.05 * (1.3 - rear) / (1 + d / 250));
    });
  }

  setVolume(v) { this.vol = v; if (this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05); }
  setMusic(on) { this.musicOn = on; if (!on) this.stopMusic(0.6); }
  setMuted(m) { this.setVolume(m ? 0 : this.vol || 0.8); }

  startMusic() {
    this.wantMusic = true;
    if (!this.ctx || !this.musicOn) return;
    const ctx = this.ctx, t = ctx.currentTime;
    this.music.gain.cancelScheduledValues(t);
    this.music.gain.setTargetAtTime(0.7, t, 1.0);
    if (this.mus) { clearTimeout(this.mus.stopT); this.mus.stopT = null; return; }
    const bus = this._gain(1, this.music);
    const duck = this._gain(1, bus);
    const dl = ctx.createDelay(1); dl.delayTime.value = SIX * 3;
    const fb = this._gain(0.38, null), dlf = this._filter('lowpass', 2400, 0.5);
    dl.connect(dlf).connect(fb).connect(dl); dlf.connect(bus);
    const dsend = this._gain(0.35, dl);
    const vsend = this._gain(0.4, this.verb);
    bus.connect(vsend);
    this.mus = { bus, duck, dsend, step: 0, next: t + 0.15, stopT: null };
    this.mus.timer = setInterval(() => this._musTick(), 40);
  }

  stopMusic(fade = 1.5) {
    this.wantMusic = false;
    if (!this.ctx || !this.mus) return;
    const m = this.mus, t = this.ctx.currentTime;
    this.music.gain.cancelScheduledValues(t);
    this.music.gain.setTargetAtTime(0, t, fade / 4);
    clearTimeout(m.stopT);
    m.stopT = setTimeout(() => {
      clearInterval(m.timer); m.bus.disconnect(); m.dsend.disconnect();
      if (this.mus === m) this.mus = null;
    }, fade * 1000 + 300);
  }

  _musTick() {
    const m = this.mus, now = this.ctx.currentTime;
    if (!m || this.ctx.state !== 'running') return;
    if (m.next < now - 0.05) { const skip = Math.ceil((now - m.next) / SIX); m.step += skip; m.next += skip * SIX; }
    while (m.next < now + 0.2) { this._musStep(m.step, m.next); m.step++; m.next += SIX; }
  }

  _musStep(step, t) {
    const s = step % 16, bar = Math.floor(step / 16), barIn = bar % 8, sec = SECT[Math.floor(bar / 8) % 8];
    const ch = CHORDS[Math.floor(bar / 2) % 4], m = this.mus;
    if (s === 0 && bar % 2 === 0) this._mPad(ch, t, SIX * 32);
    if (sec.bass && BASS[s]) this._mBass(ch.r + (BASS[s] === 2 ? 12 : 0), t);
    if (sec.arp) {
      const tones = ch.t.concat(ch.t.map(x => x + 12));
      const swell = sec.arp * (0.7 + 0.3 * Math.sin(step / 64 * Math.PI));
      this._mArp(ch.r + 24 + tones[ARP[s] % tones.length], t, swell);
    }
    const kick = sec.kick === 1 ? (s === 0 || s === 8 || (s === 10 && barIn % 2 === 1)) : sec.kick === 2 ? s === 0 : false;
    if (kick) this._mKick(t);
    if (sec.snare && (s === 4 || s === 12)) this._mSnare(t);
    if (sec.hat && s % 2 === 0) this._mHat(t, s % 4 === 2 ? 1 : 0.5);
    if (sec.crash && barIn === 0 && s === 0) this._mCrash(t);
    if (sec.fill && barIn === 7 && s >= 12) this._mTom(t, s - 12);
    if (sec.lead) for (const [st, note, len] of MEL[barIn]) if (st === s) this._mLead(note + (sec.lead === 2 && barIn % 2 ? 12 : 0), t, len * SIX);
    if (kick) { m.duck.gain.setValueAtTime(0.45, t); m.duck.gain.linearRampToValueAtTime(1, t + 0.28); }
  }

  _env(g, t, peak, a, dur, r) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.setValueAtTime(peak, t + Math.max(a, dur - r));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  }

  _mPad(ch, t, dur) {
    const ctx = this.ctx, m = this.mus;
    const lp = this._filter('lowpass', 700, 0.8);
    lp.frequency.setValueAtTime(500, t); lp.frequency.linearRampToValueAtTime(1300, t + dur * 0.5); lp.frequency.linearRampToValueAtTime(600, t + dur + 1.5);
    const g = ctx.createGain(); this._env(g, t, 0.05, 1.4, dur + 1.5, 1.8);
    lp.connect(g).connect(m.duck);
    for (const iv of ch.t) for (const det of [-8, 7]) {
      const o = ctx.createOscillator(); o.type = 'sawtooth';
      o.frequency.value = mtof(ch.r + 24 + iv); o.detune.value = det;
      o.connect(lp); o.start(t); o.stop(t + dur + 1.6);
    }
  }

  _mBass(note, t) {
    const ctx = this.ctx, m = this.mus, f = mtof(note);
    const lp = this._filter('lowpass', 900, 3);
    lp.frequency.setValueAtTime(900, t); lp.frequency.exponentialRampToValueAtTime(180, t + 0.25);
    const g = ctx.createGain(); this._env(g, t, 0.14, 0.008, 0.32, 0.1);
    lp.connect(g).connect(m.duck);
    const a = ctx.createOscillator(); a.type = 'sawtooth'; a.frequency.value = f;
    const b = ctx.createOscillator(); b.type = 'sine'; b.frequency.value = f / 2;
    const bg = this._gain(0.8, g); b.connect(bg);
    a.connect(lp); a.start(t); b.start(t); a.stop(t + 0.35); b.stop(t + 0.35);
  }

  _mArp(note, t, cut) {
    const ctx = this.ctx, m = this.mus;
    const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = mtof(note);
    const lp = this._filter('lowpass', cut, 2);
    const g = ctx.createGain(); this._env(g, t, 0.028, 0.004, 0.16, 0.12);
    o.connect(lp).connect(g); g.connect(m.bus); g.connect(m.dsend);
    o.start(t); o.stop(t + 0.18);
  }

  _mLead(note, t, dur) {
    const ctx = this.ctx, m = this.mus, f = mtof(note);
    const lp = this._filter('lowpass', 2400, 0.6);
    const g = ctx.createGain(); this._env(g, t, 0.045, 0.04, dur + 0.25, 0.3);
    lp.connect(g); g.connect(m.bus); g.connect(m.dsend);
    const vib = ctx.createOscillator(); vib.frequency.value = 5.2;
    const vg = ctx.createGain(); vg.gain.setValueAtTime(0, t); vg.gain.linearRampToValueAtTime(f * 0.006, t + Math.min(0.6, dur));
    vib.connect(vg);
    for (const [type, det] of [['sawtooth', -6], ['triangle', 5]]) {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = det;
      vg.connect(o.frequency); o.connect(lp); o.start(t); o.stop(t + dur + 0.3);
    }
    vib.start(t); vib.stop(t + dur + 0.3);
  }

  _mKick(t) {
    const ctx = this.ctx, o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    g.gain.setValueAtTime(0.5, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
    o.connect(g).connect(this.mus.bus); o.start(t); o.stop(t + 0.42);
  }

  _mNoise(t, type, f, q, gain, dur, dest) {
    const ctx = this.ctx, s = ctx.createBufferSource(); s.buffer = this.white;
    const fl = this._filter(type, f, q), g = ctx.createGain();
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(fl).connect(g).connect(dest || this.mus.bus);
    s.start(t, Math.random() * 1.5); s.stop(t + dur + 0.02);
  }

  _mSnare(t) {
    this._mNoise(t, 'bandpass', 1900, 0.8, 0.16, 0.2);
    const ctx = this.ctx, o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(200, t); o.frequency.exponentialRampToValueAtTime(150, t + 0.08);
    g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
    o.connect(g).connect(this.mus.bus); o.start(t); o.stop(t + 0.14);
  }

  _mHat(t, a) { this._mNoise(t, 'highpass', 7500, 0.7, 0.035 * a, 0.04); }
  _mCrash(t) { this._mNoise(t, 'highpass', 5000, 0.5, 0.05, 1.8); }

  _mTom(t, i) {
    const ctx = this.ctx, o = ctx.createOscillator(), g = ctx.createGain(), f = [170, 140, 115, 95][i];
    o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 0.6, t + 0.2);
    g.gain.setValueAtTime(0.22, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
    o.connect(g).connect(this.mus.bus); o.start(t); o.stop(t + 0.27);
  }
}
