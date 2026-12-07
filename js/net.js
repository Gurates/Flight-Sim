import * as THREE from 'three';
import { Aircraft } from './combat.js';
import { loadAircraft, isAircraftLoaded } from './models.js';
import { t } from './i18n.js';

const PEER_JS = 'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js';
const PREFIX = 'fsim-mp-v1-';
const VER = 1;
const MAX = 6;
const RATE = 0.05;
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _ax = new THREE.Vector3(), _w = new THREE.Vector3();
const r1 = (x) => Math.round(x * 10) / 10;
const r3 = (x) => Math.round(x * 1000) / 1000;
const arr = (v, f = r1) => [f(v.x), f(v.y), f(v.z)];
const genCode = () => Array.from({ length: 5 }, () => ALPHA[Math.floor(Math.random() * ALPHA.length)]).join('');
export const cleanName = (s) => String(s || '').replace(/[<>&"'`]/g, '').trim().slice(0, 12) || 'Pilot';

export class Net {
  constructor(game) {
    this.game = game;
    this.peer = null; this.hc = null;
    this.conns = new Map();
    this.players = new Map();
    this.ghosts = new Map();
    this.missiles = new Map();
    this.hits = new Map();
    this.loading = new Set();
    this.isHost = false; this.ready = false; this.busy = false;
    this.code = null; this.me = 0; this.mid = 0; this.life = 0;
    this.sendT = 0; this.status = '';
    this.onChange = null;
  }

  get active() { return this.ready && !!this.code; }
  get live() { return this.active && this.game.settings.mode === 'online'; }

  _changed() { this.onChange && this.onChange(); }
  _setStatus(s) { this.status = s; this._changed(); }

  async _lib() {
    if (window.Peer) return;
    await new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = PEER_JS; s.onload = res; s.onerror = () => rej(new Error(t('PeerJS yüklenemedi (internet bağlantısı gerekli)')));
      document.head.appendChild(s);
    });
  }

  _open(id) {
    return new Promise((res, rej) => {
      const p = id ? new window.Peer(id, { debug: 0 }) : new window.Peer({ debug: 0 });
      const onErr = (e) => { p.destroy(); rej(e); };
      p.once('error', onErr);
      p.once('open', () => {
        p.off('error', onErr);
        this.peer = p;
        p.on('error', (e) => this._peerError(e));
        p.on('disconnected', () => setTimeout(() => { if (this.peer === p && !p.destroyed) p.reconnect(); }, 1500));
        res(p);
      });
    });
  }

  _peerError(e) {
    if (this._joinFail) return this._joinFail(e.type === 'peer-unavailable' ? t('Oda bulunamadı') : e.message);
    if (e.type === 'peer-unavailable') return;
    this._setStatus(t('Bağlantı hatası: {msg}', { msg: e.type || e.message }));
  }

  async create(name, ac) {
    if (this.busy) return;
    this.leave(); this.busy = true; this._setStatus(t('Bağlanıyor…'));
    try {
      await this._lib();
      let err = null;
      for (let i = 0; i < 4 && !this.code; i++) {
        const code = genCode();
        try { await this._open(PREFIX + code); this.code = code; }
        catch (e) { err = e; if (e.type !== 'unavailable-id') break; }
      }
      if (!this.code) throw err || new Error('PeerJS');
      this.isHost = true; this.me = 1; this.nextPid = 2;
      this.players.set(1, { pid: 1, name: cleanName(name), ac, k: 0, d: 0 });
      this.peer.on('connection', (c) => this._accept(c));
      this.ready = true; this.status = '';
    } catch (e) {
      this.leave(); this.status = t('Bağlantı hatası: {msg}', { msg: e.type || e.message });
    }
    this.busy = false; this._changed();
  }

  async join(code, name, ac) {
    if (this.busy) return;
    code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 5) { this._setStatus(t('Geçersiz oda kodu')); return; }
    this.leave(); this.busy = true; this._setStatus(t('Bağlanıyor…'));
    try {
      await this._lib();
      const peer = await this._open();
      await new Promise((res, rej) => {
        const to = setTimeout(() => this._joinFail(t('Bağlantı zaman aşımı')), 15000);
        this._joinFail = (msg) => { clearTimeout(to); this._joinFail = null; rej(new Error(msg)); };
        const c = this.hc = peer.connect(PREFIX + code, { reliable: true, serialization: 'json' });
        c.on('open', () => c.send({ t: 'hello', v: VER, name: cleanName(name), ac }));
        c.on('data', (d) => {
          if (d.t === 'welcome') {
            clearTimeout(to); this._joinFail = null;
            this.me = d.me; this.code = code; this.ready = true;
            for (const p of d.players) this.players.set(p.pid, p);
            res();
          } else if (d.t === 'full') this._joinFail && this._joinFail(t('Oda dolu'));
          else if (d.t === 'ver') this._joinFail && this._joinFail(t('Sürüm uyumsuz'));
          else if (this.ready) this._handle(d);
        });
        c.on('close', () => { if (this._joinFail) this._joinFail(t('Oda bulunamadı')); else if (this.hc === c && this.ready) this._lost(); });
      });
      this.status = '';
    } catch (e) {
      this.leave(); this.status = e.message;
    }
    this.busy = false; this._changed();
  }

  leave() {
    const wasActive = this.active;
    this._joinFail = null;
    this.clearGhosts(true);
    if (this.peer) { try { this.peer.destroy(); } catch (e) { } }
    this.peer = null; this.hc = null;
    this.conns.clear(); this.players.clear(); this.hits.clear();
    this.isHost = false; this.ready = false; this.code = null; this.me = 0;
    this.status = '';
    if (wasActive) this._changed();
  }

  _lost() {
    this.leave();
    this.status = t('Oda kapandı: kurucu ayrıldı');
    this.game.hud && this.game.hud.msg(this.status, '#ff4a3d', 5);
    this._changed();
  }

  _accept(c) {
    c.on('data', (d) => {
      if (d.t === 'hello') {
        if (c.pid) return;
        if (d.v !== VER) { c.send({ t: 'ver' }); setTimeout(() => c.close(), 500); return; }
        if (this.players.size >= MAX) { c.send({ t: 'full' }); setTimeout(() => c.close(), 500); return; }
        const pid = c.pid = this.nextPid++;
        const pl = { pid, name: cleanName(d.name), ac: d.ac, k: 0, d: 0 };
        this.players.set(pid, pl);
        this.conns.set(pid, c);
        c.send({ t: 'welcome', me: pid, players: [...this.players.values()] });
        const j = { t: 'join', f: 1, pl };
        this._bc(j, pid); this._handle(j);
        return;
      }
      if (!c.pid) return;
      d.f = c.pid;
      this._handle(d); this._bc(d, c.pid);
    });
    const drop = () => {
      if (!c.pid || !this.conns.has(c.pid)) return;
      this.conns.delete(c.pid);
      const d = { t: 'leave', f: c.pid };
      this._bc(d); this._handle(d);
    };
    c.on('close', drop); c.on('error', drop);
  }

  _bc(d, except) {
    for (const [pid, c] of this.conns) if (pid !== except && c.open) { try { c.send(d); } catch (e) { } }
  }

  send(d, self = false) {
    if (!this.active) return;
    d.f = this.me;
    if (this.isHost) this._bc(d);
    else if (this.hc && this.hc.open) { try { this.hc.send(d); } catch (e) { } }
    if (self) this._handle(d);
  }

  _handle(d) {
    const g = this.game;
    switch (d.t) {
      case 'st': this._st(d); break;
      case 'join':
        this.players.set(d.pl.pid, d.pl);
        if (d.pl.pid !== this.me) g.hud && g.hud.msg(t('{name} odaya katıldı', { name: d.pl.name }), '#7affc1', 3);
        this._changed(); break;
      case 'leave': {
        const pl = this.players.get(d.f);
        this.players.delete(d.f); this._dropGhost(d.f);
        if (pl) g.hud && g.hud.msg(t('{name} odadan ayrıldı', { name: pl.name }), '#ffc14d', 3);
        this._changed(); break;
      }
      case 'gone': this._dropGhost(d.f); break;
      case 'hit': {
        const p = g.player;
        if (d.to !== this.me || !p || !p.alive || !this.live) return;
        p.damage(+d.dmg || 0, this.ghosts.get(d.f) || null);
        break;
      }
      case 'kill': {
        const v = this.players.get(d.f), b = d.by != null ? this.players.get(d.by) : null;
        if (v) { v.d++; v.deadSp = d.sp; }
        if (b) b.k++;
        if (d.f !== this.me) {
          const gh = this.ghosts.get(d.f);
          const att = d.by === this.me ? g.player : (this.ghosts.get(d.by) || null);
          if (gh && gh.alive) { g.onKilled(gh, att, d.info || ''); gh.startDying(); }
        }
        this._changed(); break;
      }
      case 'msl': this._msl(d); break;
      case 'mx': {
        const ms = this.missiles.get(d.k);
        if (!ms || !ms.alive) return;
        ms.auth = false; ms.p.fromArray(d.p);
        const w = g.weapons, i = w.missiles.indexOf(ms);
        if (i >= 0) w._detonate(ms, i);
        break;
      }
      case 'md': { const ms = this.missiles.get(d.k); if (ms) ms.target = null; break; }
      case 'flr': {
        const gh = this.ghosts.get(d.f);
        if (gh && gh.alive) { gh.flareCd = 0; gh.flares = 99; gh.dropFlares(); }
        break;
      }
    }
  }

  _st(d) {
    const pl = this.players.get(d.f);
    if (pl) {
      if (pl.ac !== d.id) { pl.ac = d.id; this._changed(); }
      if (pl.deadSp != null && d.sp <= pl.deadSp) return;
    }
    const g = this.game;
    if (!this.live || !g.player || (g.state !== 'play' && g.state !== 'pause')) return;
    let gh = this.ghosts.get(d.f);
    if (gh && (!gh.alive || gh.id !== d.id || gh.remote.sp !== d.sp)) { this._dropGhost(d.f); gh = null; }
    if (!gh) gh = this._makeGhost(d);
    if (!gh) return;
    const r = gh.remote, s = r.s;
    _q2.fromArray(d.q).normalize();
    if (r.has) {
      if (d.tm <= s.tm) return;
      const dts = (d.tm - s.tm) / 1000;
      if (dts < 0.6) {
        _q.copy(s.q).invert().premultiply(_q2);
        if (_q.w < 0) { _q.x = -_q.x; _q.y = -_q.y; _q.z = -_q.z; _q.w = -_q.w; }
        const sn = Math.sqrt(Math.max(0, 1 - _q.w * _q.w));
        if (sn > 1e-6) _w.set(_q.x / sn, _q.y / sn, _q.z / sn).multiplyScalar(2 * Math.acos(Math.min(1, _q.w)) / dts);
        else _w.set(0, 0, 0);
        r.w.lerp(_w, 0.6);
      } else r.w.set(0, 0, 0);
    }
    s.p.fromArray(d.p); s.v.fromArray(d.v); s.q.copy(_q2); s.tm = d.tm; s.rt = performance.now(); r.has = true;
    const fm = gh.fm;
    fm.engine = d.e; fm.throttle = Math.min(1.2, d.e); fm.ab = d.e > 1.0;
    if (fm.sweep !== undefined) fm.sweep = d.sw || 0;
    fm.input.pitch = d.i[0]; fm.input.roll = d.i[1]; fm.input.yaw = d.i[2];
    fm.alpha = d.al; fm.nz = d.nz; fm.mach = d.m;
    if (!!d.g !== fm.gear) gh.setGear(!!d.g, false);
    gh.hp = d.hp;
    gh.firing = !!d.gf;
    gh.target = d.tg == null ? null : d.tg === this.me ? g.player : (this.ghosts.get(d.tg) || null);
    gh.locked = !!d.lk;
  }

  _makeGhost(d) {
    const g = this.game;
    if (!g.AIRCRAFT[d.id]) return null;
    if (!isAircraftLoaded(d.id)) {
      if (!this.loading.has(d.id)) { this.loading.add(d.id); loadAircraft(d.id).finally(() => this.loading.delete(d.id)); }
      return null;
    }
    const pl = this.players.get(d.f);
    const gh = new Aircraft(g, d.id, 1, { callsign: pl ? pl.name : 'Pilot' });
    gh.remote = { pid: d.f, sp: d.sp, has: false, w: new THREE.Vector3(), s: { p: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Quaternion(), tm: 0, rt: 0 } };
    gh.ammo = 1e9; gh.flares = 99;
    gh.fm.pos.fromArray(d.p); gh.fm.quat.fromArray(d.q).normalize(); gh.fm.vel.fromArray(d.v);
    gh.setGear(!!d.g);
    gh.syncVisual();
    g.aircraft.push(gh);
    this.ghosts.set(d.f, gh);
    return gh;
  }

  _dropGhost(pid) {
    const gh = this.ghosts.get(pid);
    if (!gh) return;
    this.ghosts.delete(pid);
    const g = this.game;
    if (g.player && g.player.target === gh) g.player.target = null;
    if (gh.dying) return;
    gh.alive = false; gh.dispose();
    g.aircraft = g.aircraft.filter(a => a !== gh);
  }

  clearGhosts(dispose = false) {
    if (dispose) for (const pid of [...this.ghosts.keys()]) this._dropGhost(pid);
    this.ghosts.clear(); this.missiles.clear();
  }

  drive(ac, dt) {
    const r = ac.remote, s = r.s, fm = ac.fm;
    if (!r.has) return;
    const age = Math.min(0.35, (performance.now() - s.rt) / 1000);
    _p.copy(s.p).addScaledVector(s.v, age);
    const wl = r.w.length();
    if (wl > 1e-4) _q.setFromAxisAngle(_ax.copy(r.w).divideScalar(wl), wl * age).multiply(s.q);
    else _q.copy(s.q);
    if (fm.pos.distanceToSquared(_p) > 300 * 300) { fm.pos.copy(_p); fm.quat.copy(_q); fm.vel.copy(s.v); return; }
    fm.pos.addScaledVector(fm.vel, dt).lerp(_p, 1 - Math.exp(-6 * dt));
    fm.quat.slerp(_q, 1 - Math.exp(-14 * dt));
    fm.vel.lerp(s.v, 1 - Math.exp(-10 * dt));
  }

  hit(pid, dmg) { this.hits.set(pid, (this.hits.get(pid) || 0) + dmg); }

  missile(ms) {
    if (!this.live) return;
    ms.key = this.me + ':' + (++this.mid);
    ms.auth = !ms.target || !ms.target.remote;
    this.missiles.set(ms.key, ms);
    const tg = ms.target && ms.target.remote ? ms.target.remote.pid : null;
    this.send({ t: 'msl', k: this.mid, w: ms.owner.missiles.indexOf(ms.spec), tg, p: arr(ms.p), d: arr(ms.dir, r3), v: arr(ms.v) });
  }

  _msl(d) {
    const g = this.game, gh = this.ghosts.get(d.f);
    if (!gh || !gh.alive || !gh.missiles[d.w]) return;
    const p = g.player;
    const tgt = d.tg === this.me ? (p && p.alive ? p : null) : (this.ghosts.get(d.tg) || null);
    g.weapons.launchMissile(gh, gh.missiles[d.w], tgt);
    const ms = g.weapons.missiles[g.weapons.missiles.length - 1];
    ms.p.fromArray(d.p); ms.dir.fromArray(d.d).normalize(); ms.v.fromArray(d.v);
    ms.speed0 = ms.v.length(); ms.mesh.position.copy(ms.p);
    ms.key = d.f + ':' + d.k;
    ms.auth = !!tgt && tgt === p;
    this.missiles.set(ms.key, ms);
  }

  detonated(ms) {
    if (!ms.key) return;
    this.missiles.delete(ms.key);
    if (ms.auth && this.active) this.send({ t: 'mx', k: ms.key, p: arr(ms.p) });
  }

  decoyed(ms) { if (ms.key && this.active) this.send({ t: 'md', k: ms.key }); }
  flare() { if (this.live) this.send({ t: 'flr' }); }
  gone() { if (this.active) this.send({ t: 'gone' }); }
  respawned() { this.life++; }

  kill(ac, attacker, info) {
    if (!this.live) return;
    const a = attacker || (ac.lastAttacker && ac.lastAttacker.remote ? ac.lastAttacker : null);
    const by = a && a.remote ? a.remote.pid : null;
    this.send({ t: 'kill', by, info: info || '', sp: this.life }, true);
  }

  update(dt) {
    if (!this.live) return;
    this.sendT -= dt;
    if (this.sendT > 0) return;
    this.sendT += RATE;
    if (this.sendT < 0) this.sendT = RATE;
    if (this.hits.size) {
      for (const [to, dmg] of this.hits) this.send({ t: 'hit', to, dmg: r1(dmg) });
      this.hits.clear();
    }
    const g = this.game, p = g.player;
    if (g.aircraft.some(a => a.remote && a.removed)) g.aircraft = g.aircraft.filter(a => !(a.remote && a.removed));
    if (!p || !p.alive) return;
    const fm = p.fm, q = fm.quat;
    this.send({
      t: 'st', id: p.id, sp: this.life, tm: Math.round(performance.now()),
      p: arr(fm.pos), v: arr(fm.vel), q: [q.x, q.y, q.z, q.w].map(x => Math.round(x * 1e4) / 1e4),
      e: r3(fm.engine), g: fm.gear ? 1 : 0, sw: fm.sweep !== undefined ? r3(fm.sweep) : 0,
      i: [r3(fm.input.pitch), r3(fm.input.roll), r3(fm.input.yaw)],
      al: r3(fm.alpha), nz: r1(fm.nz), m: r3(fm.mach), hp: r1(p.hp), gf: p.firing && p.ammo > 0 ? 1 : 0,
      tg: p.target && p.target.remote ? p.target.remote.pid : null, lk: p.locked ? 1 : 0,
    });
  }
}
