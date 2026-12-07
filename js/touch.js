import { t } from './i18n.js';

export const IS_MOBILE = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches && navigator.maxTouchPoints > 0) || /[?&]mobile\b/.test(location.search);

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const D = 180 / Math.PI;
const shape = (x, dz) => { const a = Math.abs(x); if (a < dz) return 0; return Math.sign(x) * Math.pow(Math.min(1, (a - dz) / (1 - dz)), 1.35); };
const cap = (el, e) => { try { el.setPointerCapture(e.pointerId); } catch (_) { } };
const key = (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code, key: code }));

const CSS = `
#touch { position: fixed; top: 0; bottom: env(safe-area-inset-bottom, 0px); left: max(env(safe-area-inset-left, 0px), env(safe-area-inset-right, 0px)); right: max(env(safe-area-inset-left, 0px), env(safe-area-inset-right, 0px)); z-index: 15; pointer-events: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; touch-action: none; }
#touch .tb { position: absolute; pointer-events: auto; display: flex; align-items: center; justify-content: center; border-radius: 50%;
  background: rgba(10,20,16,.38); border: 1.5px solid rgba(122,255,193,.55); color: #c9ffe3; font: 700 11px Consolas, monospace; letter-spacing: 1px; touch-action: none; }
#touch .tb.on { background: rgba(122,255,193,.35); color: #fff; }
#touch .tb.sq { border-radius: 8px; }
#touch .thr { position: absolute; left: 8px; top: 56px; bottom: 16px; width: 44px; pointer-events: auto; border-radius: 10px; touch-action: none;
  background: rgba(10,20,16,.38); border: 1.5px solid rgba(122,255,193,.55); overflow: hidden; }
#touch .thr i { position: absolute; left: 0; right: 0; bottom: 0; background: rgba(122,255,193,.35); }
#touch .thr b { position: absolute; left: 0; right: 0; top: 0; height: 16.6%; background: rgba(255,140,60,.22); border-bottom: 1.5px dashed rgba(255,160,80,.8); }
#touch .thr span { position: absolute; left: 0; right: 0; text-align: center; font: 700 10px Consolas, monospace; color: #c9ffe3; top: 4px; }
#touch .stick { position: absolute; left: 64px; top: 70px; bottom: 0; width: 38%; pointer-events: auto; touch-action: none; }
#touch .ring { position: absolute; width: 120px; height: 120px; margin: -60px 0 0 -60px; border-radius: 50%; border: 1.5px solid rgba(122,255,193,.35); background: rgba(10,20,16,.15); }
#touch .knob { position: absolute; width: 52px; height: 52px; margin: -26px 0 0 -26px; border-radius: 50%; background: rgba(122,255,193,.4); }
`;

export class TouchControls {
  constructor(game) {
    this.game = game;
    this.axes = { pitch: 0, roll: 0 };
    this.mode = 'gyro'; this.sens = 1;
    this.raw = null; this.neutral = null; this.gyroSeen = false; this.recal = true;
    this.stick = null;
    document.body.classList.add('mobile');
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    this._build();
    this._onOri = (e) => this._ori(e);
  }

  _build() {
    const root = this.root = document.createElement('div');
    root.id = 'touch'; root.style.display = 'none';
    document.body.appendChild(root);
    const btn = (label, css, code, hold, cls = '') => {
      const b = document.createElement('div');
      b.className = 'tb ' + cls; b.textContent = label; b.style.cssText = css;
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault(); cap(b, e); b.classList.add('on');
        if (typeof code === 'function') code(); else key('keydown', code);
      });
      const up = () => { if (!b.classList.contains('on')) return; b.classList.remove('on'); if (hold && typeof code === 'string') key('keyup', code); };
      b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
      if (!hold && typeof code === 'string') b.addEventListener('pointerup', () => key('keyup', code));
      root.appendChild(b);
      return b;
    };
    const s = (x) => `${x}px`;
    btn('❚❚', `left:8px;top:8px;width:${s(40)};height:${s(40)}`, 'Escape', false, 'sq');
    this.recBtn = btn('⊕', `left:56px;top:8px;width:${s(40)};height:${s(40)};font-size:20px`, () => this.recenter(true), false, 'sq');
    btn('GEAR', `left:104px;top:8px;width:${s(52)};height:${s(40)}`, 'KeyG', false, 'sq');
    btn('BRK', `left:164px;top:8px;width:${s(52)};height:${s(40)}`, 'KeyB', true, 'sq');
    btn('TGT', `right:10px;top:56px;width:${s(46)};height:${s(46)}`, 'KeyT', false);
    btn('WPN', `right:10px;top:108px;width:${s(46)};height:${s(46)}`, 'KeyR', false);
    btn('CAM', `right:10px;top:160px;width:${s(46)};height:${s(46)}`, 'KeyC', false);
    btn('GUN', `right:16px;bottom:16px;width:${s(84)};height:${s(84)};font-size:14px`, 'Space', true);
    btn('MSL', `right:112px;bottom:22px;width:${s(64)};height:${s(64)};font-size:13px`, 'KeyF', false);
    btn('FLR', `right:118px;bottom:100px;width:${s(54)};height:${s(54)}`, 'KeyX', false);
    btn('TVC', `right:188px;bottom:28px;width:${s(52)};height:${s(52)}`, 'KeyV', true);

    const thr = this.thr = document.createElement('div');
    thr.className = 'thr'; thr.innerHTML = '<b></b><i></i><span>AB</span>';
    this.thrFill = thr.querySelector('i');
    const setThr = (e) => {
      const r = thr.getBoundingClientRect();
      let v = clamp((r.bottom - e.clientY) / r.height, 0, 1) * 1.2;
      if (Math.abs(v - 1) < 0.04) v = 1;
      this.game.touchThrottle = v;
    };
    thr.addEventListener('pointerdown', (e) => { e.preventDefault(); cap(thr, e); this.thrId = e.pointerId; setThr(e); });
    thr.addEventListener('pointermove', (e) => { if (e.pointerId === this.thrId) setThr(e); });
    const thrUp = (e) => { if (e.pointerId === this.thrId) this.thrId = null; };
    thr.addEventListener('pointerup', thrUp); thr.addEventListener('pointercancel', thrUp);
    root.appendChild(thr);

    const sz = this.stickZone = document.createElement('div');
    sz.className = 'stick';
    sz.innerHTML = '<div class="ring"></div><div class="knob"></div>';
    this.ring = sz.querySelector('.ring'); this.knob = sz.querySelector('.knob');
    const place = (x, y, kx, ky) => {
      this.ring.style.left = x + 'px'; this.ring.style.top = y + 'px';
      this.knob.style.left = kx + 'px'; this.knob.style.top = ky + 'px';
    };
    this._stickHome = () => { const r = sz.getBoundingClientRect(); const x = Math.min(r.width - 70, 175), y = r.height - 80; place(x, y, x, y); };
    sz.addEventListener('pointerdown', (e) => {
      e.preventDefault(); cap(sz, e);
      const r = sz.getBoundingClientRect();
      this.stick = { id: e.pointerId, x: e.clientX - r.left, y: e.clientY - r.top };
      place(this.stick.x, this.stick.y, this.stick.x, this.stick.y);
    });
    sz.addEventListener('pointermove', (e) => {
      const st = this.stick; if (!st || e.pointerId !== st.id) return;
      const r = sz.getBoundingClientRect(), R = 60;
      let dx = e.clientX - r.left - st.x, dy = e.clientY - r.top - st.y;
      const d = Math.hypot(dx, dy); if (d > R) { dx *= R / d; dy *= R / d; }
      this.knob.style.left = (st.x + dx) + 'px'; this.knob.style.top = (st.y + dy) + 'px';
      this.axes.roll = shape(dx / R, 0.08); this.axes.pitch = shape(dy / R, 0.08);
    });
    const stUp = (e) => { if (this.stick && e.pointerId === this.stick.id) { this.stick = null; this.axes.pitch = 0; this.axes.roll = 0; this._stickHome(); } };
    sz.addEventListener('pointerup', stUp); sz.addEventListener('pointercancel', stUp);
    root.appendChild(sz);
  }

  configure(mode, sens) {
    this.mode = mode === 'stick' ? 'stick' : 'gyro';
    this.sens = { low: 0.7, normal: 1, high: 1.45 }[sens] || 1;
  }

  enable() {
    const go = () => { window.removeEventListener('deviceorientation', this._onOri); window.addEventListener('deviceorientation', this._onOri); };
    go();
    if (this.mode === 'gyro' && !this.gyroSeen && typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      DeviceOrientationEvent.requestPermission().then(r => { if (r === 'granted') go(); }).catch(() => {});
    }
    const el = document.documentElement;
    if (!document.fullscreenElement && el.requestFullscreen) {
      el.requestFullscreen({ navigationUI: 'hide' }).then(() => screen.orientation && screen.orientation.lock && screen.orientation.lock('landscape')).catch(() => {});
    }
  }

  onStart() {
    this.recal = true; this.axes.pitch = 0; this.axes.roll = 0; this.stick = null;
    this._useGyro = this.mode === 'gyro';
    clearTimeout(this._gt);
    if (this._useGyro && !this.gyroSeen) {
      this._gt = setTimeout(() => {
        if (this.gyroSeen || this.game.state !== 'play') return;
        this._useGyro = false;
        this.game.hud.msg(t('Jiroskop bulunamadı — dokunmatik çubuk kullanılıyor (jiroskop için HTTPS gerekir)'), '#ffc14d', 6);
      }, 1500);
    }
  }

  _ori(e) {
    if (e.beta == null || e.gamma == null) return;
    this.gyroSeen = true;
    const b = e.beta / D, g = e.gamma / D;
    const ux = -Math.cos(b) * Math.sin(g), uy = Math.sin(b), uz = Math.cos(b) * Math.cos(g);
    const ang = ((screen.orientation && screen.orientation.angle) ?? window.orientation ?? 0) / D;
    const sx = ux * Math.cos(ang) - uy * Math.sin(ang), sy = ux * Math.sin(ang) + uy * Math.cos(ang);
    const roll = Math.asin(clamp(-sx, -1, 1)) * D, pitch = Math.atan2(sy, uz) * D;
    if (!this.raw) this.raw = { roll, pitch };
    this.raw.roll += (roll - this.raw.roll) * 0.35;
    let dp = pitch - this.raw.pitch; if (dp > 180) dp -= 360; if (dp < -180) dp += 360;
    this.raw.pitch += dp * 0.35;
    if (this.recal) this.recenter(false);
  }

  recenter(manual) {
    if (!this.raw) return;
    this.neutral = { roll: this.raw.roll, pitch: this.raw.pitch };
    this.recal = false;
    if (manual) this.game.hud.msg(t('Jiroskop ortalandı'), '#7affc1', 1.5);
  }

  update() {
    const g = this.game, play = g.state === 'play';
    document.body.classList.toggle('ingame', play || g.state === 'pause');
    const show = play && g.player && g.player.alive;
    this.root.style.display = show ? '' : 'none';
    if (play && matchMedia('(orientation: portrait)').matches) g.pause();
    if (!show) return;
    const gyro = this._useGyro && this.gyroSeen;
    this.stickZone.style.display = gyro ? 'none' : '';
    this.recBtn.style.display = gyro ? '' : 'none';
    if (!gyro && !this.stick && this._stickHome) this._stickHome();
    if (gyro && this.raw && this.neutral) {
      let dp = this.raw.pitch - this.neutral.pitch; if (dp > 180) dp -= 360; if (dp < -180) dp += 360;
      this.axes.roll = shape((this.raw.roll - this.neutral.roll) / (30 / this.sens), 0.07);
      this.axes.pitch = shape(dp / (24 / this.sens), 0.07);
    }
    const th = g.player.fm.throttle;
    this.thrFill.style.height = (th / 1.2 * 100) + '%';
    this.thrFill.style.background = th > 1 ? 'rgba(255,150,70,.5)' : '';
  }
}
