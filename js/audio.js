export class AudioSys {
  constructor() { this.ctx = null; this.enabled = true; }

  init() {
    if (this.ctx) { this.ctx.resume(); return; }
    const ctx = this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.master = ctx.createGain(); this.master.gain.value = 0.6; this.master.connect(ctx.destination);
    this.noiseBuf = this._noise(2, 'brown');
    this.whiteBuf = this._noise(1, 'white');
    this.eng = this._loop(this.noiseBuf); this.engF = ctx.createBiquadFilter(); this.engF.type = 'lowpass';
    this.engG = ctx.createGain(); this.engG.gain.value = 0;
    this.eng.connect(this.engF).connect(this.engG).connect(this.master);
    this.whine = ctx.createOscillator(); this.whine.type = 'sawtooth';
    this.whF = ctx.createBiquadFilter(); this.whF.type = 'bandpass'; this.whF.Q.value = 8;
    this.whG = ctx.createGain(); this.whG.gain.value = 0;
    this.whine.connect(this.whF).connect(this.whG).connect(this.master); this.whine.start();
    this.ab = this._loop(this.noiseBuf); this.abF = ctx.createBiquadFilter(); this.abF.type = 'lowpass'; this.abF.frequency.value = 260;
    this.abG = ctx.createGain(); this.abG.gain.value = 0;
    this.ab.connect(this.abF).connect(this.abG).connect(this.master);
    this.wind = this._loop(this.whiteBuf); this.wF = ctx.createBiquadFilter(); this.wF.type = 'bandpass'; this.wF.Q.value = 0.7;
    this.wG = ctx.createGain(); this.wG.gain.value = 0;
    this.wind.connect(this.wF).connect(this.wG).connect(this.master);
    this.gun = this._loop(this._gunBuf(100)); this.gunG = ctx.createGain(); this.gunG.gain.value = 0;
    this.gun.connect(this.gunG).connect(this.master);
    this.gun30 = this._loop(this._gunBuf(30)); this.gun30G = ctx.createGain(); this.gun30G.gain.value = 0;
    this.gun30.connect(this.gun30G).connect(this.master);
    this.tone = ctx.createOscillator(); this.toneG = ctx.createGain(); this.toneG.gain.value = 0;
    this.tone.connect(this.toneG).connect(this.master); this.tone.start();
    this.warn = ctx.createOscillator(); this.warn.type = 'square'; this.warnG = ctx.createGain(); this.warnG.gain.value = 0;
    this.warn.connect(this.warnG).connect(this.master); this.warn.start();
    this.t = 0;
  }

  _noise(sec, type) {
    const ctx = this.ctx, n = ctx.sampleRate * sec, b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
    let last = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      if (type === 'brown') { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
    }
    return b;
  }
  _gunBuf(rps) {
    const ctx = this.ctx, n = Math.floor(ctx.sampleRate / rps) * 4, b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
    const per = n / 4;
    for (let i = 0; i < n; i++) {
      const ph = (i % per) / per;
      const env = Math.exp(-ph * (rps > 50 ? 9 : 14));
      d[i] = (Math.random() * 2 - 1) * env * 0.9 + Math.sin(i / ctx.sampleRate * 2 * Math.PI * (rps > 50 ? 90 : 55)) * env * 0.6;
    }
    return b;
  }
  _loop(buf) { const s = this.ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.start(); return s; }

  _oneShot(buf, gain, filterFreq, dur, rate = 1) {
    if (!this.ctx) return;
    const ctx = this.ctx, s = ctx.createBufferSource(); s.buffer = buf; s.playbackRate.value = rate;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = filterFreq;
    const g = ctx.createGain(); const t = ctx.currentTime;
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f).connect(g).connect(this.master); s.start(); s.stop(t + dur + 0.1);
  }

  setListener(cam) { this.cam = cam; }
  _dist(p) { return this.cam ? this.cam.position.distanceTo(p) : 0; }

  explosion(p, scale = 1) {
    const d = this._dist(p), g = Math.min(1, 1600 / (d + 200)) * scale;
    if (g < 0.02) return;
    setTimeout(() => this._oneShot(this.noiseBuf, g * 1.4, 500, 2.5, 0.6), Math.min(3000, d / 340 * 1000 * 0.3));
  }
  flare(ac) { if (ac.isPlayer) this._oneShot(this.whiteBuf, 0.25, 3000, 0.25); }
  missileLaunch(ac) {
    const g = ac.isPlayer ? 0.7 : Math.min(0.5, 800 / (this._dist(ac.fm.pos) + 100));
    this._oneShot(this.whiteBuf, g, 1800, 1.4, 0.7);
  }
  gunShot() { }
  hit(kill) { this._oneShot(this.whiteBuf, kill ? 0.5 : 0.18, kill ? 1500 : 5000, kill ? 0.5 : 0.06, kill ? 0.5 : 1.6); }
  abIgnite() { this._oneShot(this.noiseBuf, 0.9, 380, 0.7, 0.8); }
  damage() { this._oneShot(this.noiseBuf, 0.5, 900, 0.25, 1.4); }

  update(dt, player, state) {
    if (!this.ctx || !player) return;
    const ctx = this.ctx, t = ctx.currentTime, fm = player.fm;
    this.t += dt;
    const alive = player.alive && !state.paused;
    const cockpit = state.cockpit;
    const e = Math.max(0, Math.min(1.2, fm.engine));
    const k = alive ? 1 : 0;
    this.engF.frequency.setTargetAtTime(200 + e * 900, t, 0.1);
    this.engG.gain.setTargetAtTime(k * (0.25 + e * 0.35) * (cockpit ? 0.6 : 1), t, 0.1);
    this.whine.frequency.setTargetAtTime(900 + e * 1600, t, 0.2);
    this.whF.frequency.setTargetAtTime(1800 + e * 2800, t, 0.2);
    this.whG.gain.setTargetAtTime(k * 0.018 * e * (cockpit ? 0.5 : 1), t, 0.2);
    const ab = fm.ab ? (e - 1) / 0.2 : 0;
    this.abG.gain.setTargetAtTime(k * ab * 0.9 * (cockpit ? 0.5 : 1), t, 0.15);
    const sp = fm.speed;
    this.wF.frequency.setTargetAtTime(300 + sp * 3, t, 0.2);
    this.wG.gain.setTargetAtTime(k * Math.min(0.35, sp / 900) * (1 + Math.abs(fm.alpha) * 2), t, 0.2);
    const firing = alive && player.firing && player.ammo > 0;
    const is30 = player.spec.gun.caliber > 25;
    this.gunG.gain.setTargetAtTime(firing && !is30 ? 0.55 : 0, t, 0.01);
    this.gun30G.gain.setTargetAtTime(firing && is30 ? 0.8 : 0, t, 0.01);
    let toneF = 0, toneGain = 0;
    if (alive && player.weapon > 0 && player.target) {
      const mt = player.weaponType();
      if (player.locked) { toneF = mt === 'ir' ? 1250 : 1600; toneGain = 0.07; }
      else if (player.lockT > 0) { toneF = mt === 'ir' ? 420 : 900; toneGain = 0.05 * ((this.t * 5) % 1 < 0.5 ? 1 : 0.3); }
    }
    this.tone.frequency.setTargetAtTime(toneF || 400, t, 0.01);
    this.toneG.gain.setTargetAtTime(toneGain, t, 0.01);
    let wf = 0, wg = 0;
    if (alive && state.missileWarn) { wf = 1000; wg = (this.t * 8) % 1 < 0.5 ? 0.06 : 0; }
    else if (alive && state.lockWarn) { wf = 700; wg = (this.t * 2) % 1 < 0.3 ? 0.04 : 0; }
    else if (alive && (state.pullUp || state.stall)) { wf = state.pullUp ? 520 : 380; wg = (this.t * 3) % 1 < 0.5 ? 0.05 : 0; }
    this.warn.frequency.setTargetAtTime(wf || 500, t, 0.01);
    this.warnG.gain.setTargetAtTime(wg, t, 0.005);
  }

  setMuted(m) { if (this.master) this.master.gain.value = m ? 0 : 0.6; }
}
