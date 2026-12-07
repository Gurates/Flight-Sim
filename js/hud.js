import { t } from './i18n.js';
import * as THREE from 'three';

const D2R = Math.PI / 180;
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _f = new THREE.Vector3(), _u = new THREE.Vector3();
const GREEN = '#5dff9a', RED = '#ff4a3d', BLUE = '#58b4ff', AMBER = '#ffc14d';

let probe = null;
function safeInsets() {
  if (!probe) { probe = document.createElement('div'); probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding-left:env(safe-area-inset-left,0px);padding-right:env(safe-area-inset-right,0px)'; document.body.appendChild(probe); }
  const cs = getComputedStyle(probe), l = parseFloat(cs.paddingLeft) || 0, r = parseFloat(cs.paddingRight) || 0, m = Math.max(l, r);
  return { l: m, r: m };
}

export class HUD {
  constructor(canvas) {
    this.cv = canvas; this.ctx = canvas.getContext('2d');
    this.messages = [];
    this.visible = true;
    this.resize();
  }
  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.cv.width = innerWidth * dpr; this.cv.height = innerHeight * dpr;
    this.s = this.mobile ? Math.max(0.5, Math.min(1, Math.min(innerWidth, innerHeight) / 720)) : 1;
    const sa = this.mobile ? safeInsets() : { l: 0, r: 0 };
    this.sl = sa.l; this.ox = sa.l / this.s; this.FW = innerWidth / this.s;
    this.dpr = dpr; this.W = (innerWidth - sa.l - sa.r) / this.s; this.H = innerHeight / this.s;
  }
  msg(text, color = GREEN, time = 3) { this.messages.push({ text, color, t: time }); if (this.messages.length > 6) this.messages.shift(); }

  project(p, cam) {
    _v.copy(p).project(cam);
    const behind = _v.z > 1;
    return { x: (_v.x * 0.5 + 0.5) * this.FW - this.ox, y: (-_v.y * 0.5 + 0.5) * this.H, behind, on: !behind && Math.abs(_v.x) < 1 && Math.abs(_v.y) < 1 };
  }

  draw(game, dt) {
    const c = this.ctx, W = this.W, H = this.H;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.cv.width, this.cv.height);
    c.setTransform(this.dpr * this.s, 0, 0, this.dpr * this.s, this.sl * this.dpr, 0);
    for (const m of this.messages) m.t -= dt;
    this.messages = this.messages.filter(m => m.t > 0);
    const p = game.player;
    if (!p || !this.visible || game.cineCam) { if (p && game.cineCam) this._cine(c, game, W, H); this._messages(c, W, H); return; }
    const cam = game.camera, fm = p.fm;
    c.lineWidth = 1.6; c.strokeStyle = GREEN; c.fillStyle = GREEN;
    c.font = '600 14px "Consolas", "Courier New", monospace';
    c.shadowColor = 'rgba(0,0,0,0.6)'; c.shadowBlur = 3;

    const camPos = cam.position;
    const fwd = fm.forward(_f).clone();
    const nose = this.project(_w.copy(fm.pos).addScaledVector(fwd, 3000), cam);
    const vdir = fm.vel.clone().normalize();
    const fpm = fm.speed > 20 ? this.project(_w.copy(fm.pos).addScaledVector(vdir, 3000), cam) : null;
    if (nose.on) { this._cross(c, nose.x, nose.y); }
    if (fpm && fpm.on) this._fpm(c, fpm.x, fpm.y);

    if (p.alive) this._ladder(c, game, fwd, fpm || nose);

    const kmh = fm.speed * 3.6;
    const alt = fm.pos.y;
    this._tape(c, W / 2 - 300, H / 2, kmh, 50, 'left', 'km/s'.replace('/s', '/h'));
    this._tape(c, W / 2 + 300, H / 2, alt, 100, 'right', 'm');
    this._heading(c, W / 2, 70, (fm.heading / D2R + 360) % 360);
    c.textAlign = 'left';
    const lx = W / 2 - 360, ly = H / 2 + 140;
    c.fillText(`M ${fm.mach.toFixed(2)}`, lx, ly);
    c.fillText(`G ${fm.nz.toFixed(1)}`, lx, ly + 20);
    c.fillText(`α ${(fm.alpha / D2R).toFixed(1)}°`, lx, ly + 40);
    const thrPct = Math.min(100, fm.throttle * 100).toFixed(0);
    c.fillStyle = fm.ab ? AMBER : GREEN;
    c.fillText(fm.throttle > 1 ? `THR AB ${Math.round((fm.throttle - 1) / 0.2 * 100)}%` : `THR ${thrPct}%`, lx, ly + 60);
    c.fillStyle = GREEN;
    if (fm.gear) c.fillText('GEAR DOWN', lx, ly + 80);
    if (fm.input.brake) c.fillText(fm.onGround ? 'BRAKE' : 'AIRBRAKE', lx, ly + 100);
    c.textAlign = 'right';
    const rx = W / 2 + 360;
    const agl = fm.pos.y - game.world.ground(fm.pos.x, fm.pos.z).h + 0;
    c.fillText(`R ${Math.max(0, agl).toFixed(0)} m`, rx, ly);
    c.fillText(`VS ${(fm.vel.y).toFixed(0)} m/s`, rx, ly + 20);
    c.fillText(`${p.spec.name}`, rx, ly + 40);
    if (game.mouseAim) c.fillText('MOUSE AIM', rx, ly + 60);
    if (fm.input.superManeuver) { c.fillStyle = p.spec.tv === 'none' ? RED : AMBER; c.fillText(p.spec.tv === 'none' ? 'FBW LIMIT' : 'TVC OVERRIDE', rx, ly + 80); c.fillStyle = GREEN; }

    if (game.mouseAim && game.aimDir) {
      const a = this.project(_w.copy(fm.pos).addScaledVector(game.aimDir, 3000), cam);
      if (a.on) { c.beginPath(); c.arc(a.x, a.y, 9, 0, Math.PI * 2); c.stroke(); c.beginPath(); c.arc(a.x, a.y, 1.5, 0, Math.PI * 2); c.fill(); }
    }

    this._targets(c, game, cam);
    this._weapons(c, p, W, H);
    if (this.mobile) this._radar(c, game, 130 / this.s, H - 75 / this.s, 90);
    else this._radar(c, game, 110, H - 120, 90);
    this._hp(c, p, W, H);
    this._warnings(c, game, W, H);
    this._score(c, game, W, H);
    this._hitMarker(c, game, W, H, dt);
    this._messages(c, W, H);
    c.shadowBlur = 0;
  }

  _cine(c, game, W, H) {
    c.fillStyle = 'rgba(0,0,0,0.85)';
    const bar = H * 0.08;
    c.fillRect(0, 0, W, bar); c.fillRect(0, H - bar, W, bar);
    c.fillStyle = '#fff'; c.font = '600 14px Consolas, monospace'; c.textAlign = 'left';
    c.fillText(game.cineCam, 30, H - bar / 2 + 5);
  }

  _score(c, game, W, H) {
    const s = game.stats;
    if (!s) return;
    c.textAlign = 'left'; c.font = '600 13px Consolas, monospace';
    const x = this.mobile ? 24 + 56 / this.s : 24, y = this.mobile ? 34 + 50 / this.s : 34;
    if (game.settings.mode === 'dogfight') {
      const left = game.aircraft.filter(a => a.alive && a.team !== game.player.team).length;
      c.fillStyle = 'rgba(0,20,10,0.35)'; c.fillRect(x - 10, y - 20, 190, 92);
      c.fillStyle = GREEN;
      const lb = (k) => t(k).padEnd(8);
      c.fillText(`${lb('SKOR')}${s.score}`, x, y);
      c.fillText(`${lb('DALGA')}${game.wave}`, x, y + 20);
      c.fillText(`${lb('DÜŞMAN')}${left}`, x, y + 40);
      c.fillStyle = AMBER; c.fillText(`${lb('REKOR')}${game.best || 0}`, x, y + 60);
    } else if (game.online) {
      const n = game.net, rows = [...n.players.values()].sort((a, b) => b.k - a.k || a.d - b.d);
      c.fillStyle = 'rgba(0,20,10,0.35)'; c.fillRect(x - 10, y - 20, 210, 32 + rows.length * 18);
      c.fillStyle = AMBER; c.fillText(`${t('ODA')} ${n.code}`.padEnd(17) + 'K/D', x, y);
      rows.forEach((p, i) => {
        c.fillStyle = p.pid === n.me ? '#7affc1' : GREEN;
        c.fillText(p.name.padEnd(16).slice(0, 16) + ` ${p.k}/${p.d}`, x, y + 20 + i * 18);
      });
    }
    if (game.rearm > 0) {
      c.fillStyle = AMBER; c.textAlign = 'center'; c.font = '600 16px Consolas, monospace';
      c.fillText(game.rearm >= 1 ? t('İKMAL TAMAMLANDI') : `${t('İKMAL / ONARIM')} %${Math.round(game.rearm * 100)}`, W / 2, H / 2 - 120);
    }
  }

  _hitMarker(c, game, W, H, dt) {
    const h = game.hitMarker;
    if (!h || h.t <= 0) return;
    h.t -= dt;
    const a = Math.min(1, h.t / 0.15);
    const col = h.kill ? '255,70,50' : '255,255,255';
    c.strokeStyle = `rgba(${col},${a})`; c.lineWidth = h.kill ? 3 : 2;
    const cx = h.x ?? W / 2, cy = h.y ?? H / 2, r0 = h.kill ? 14 : 8, r1 = h.kill ? 30 : 18;
    c.beginPath();
    for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) { c.moveTo(cx + sx * r0, cy + sy * r0); c.lineTo(cx + sx * r1, cy + sy * r1); }
    c.stroke();
    c.lineWidth = 1.6; c.strokeStyle = GREEN;
  }

  _cross(c, x, y) {
    c.beginPath();
    c.moveTo(x - 18, y); c.lineTo(x - 8, y); c.lineTo(x - 4, y + 6); c.lineTo(x, y); c.lineTo(x + 4, y + 6); c.lineTo(x + 8, y); c.lineTo(x + 18, y);
    c.stroke();
  }
  _fpm(c, x, y) {
    c.beginPath(); c.arc(x, y, 7, 0, Math.PI * 2);
    c.moveTo(x - 7, y); c.lineTo(x - 17, y); c.moveTo(x + 7, y); c.lineTo(x + 17, y); c.moveTo(x, y - 7); c.lineTo(x, y - 13);
    c.stroke();
  }

  _ladder(c, game, fwd, center) {
    const cam = game.camera, fm = game.player.fm;
    const hd = new THREE.Vector3(fwd.x, 0, fwd.z);
    if (hd.lengthSq() < 1e-6) return;
    hd.normalize();
    const right = new THREE.Vector3().crossVectors(hd, new THREE.Vector3(0, 1, 0)).normalize();
    const cur = fm.pitchAngle / D2R;
    c.save();
    c.beginPath(); c.rect(this.W / 2 - 260, this.H / 2 - 230, 520, 430); c.clip();
    c.font = '12px Consolas, monospace';
    for (let a = -90; a <= 90; a += 5) {
      if (Math.abs(a - cur) > 30) continue;
      const dir = hd.clone().multiplyScalar(Math.cos(a * D2R)).add(new THREE.Vector3(0, Math.sin(a * D2R), 0));
      const P = cam.position.clone().addScaledVector(dir, 5000);
      const s0 = this.project(P, cam);
      if (s0.behind) continue;
      const s1 = this.project(P.clone().addScaledVector(right, 300), cam);
      let dx = s1.x - s0.x, dy = s1.y - s0.y; const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
      const w = a === 0 ? 220 : 80, gap = a === 0 ? 30 : 26;
      c.setLineDash(a < 0 ? [6, 5] : []);
      c.beginPath();
      c.moveTo(s0.x - dx * w, s0.y - dy * w); c.lineTo(s0.x - dx * gap, s0.y - dy * gap);
      c.moveTo(s0.x + dx * gap, s0.y + dy * gap); c.lineTo(s0.x + dx * w, s0.y + dy * w);
      if (a !== 0) {
        const tick = a > 0 ? 8 : -8;
        c.moveTo(s0.x - dx * w, s0.y - dy * w); c.lineTo(s0.x - dx * w - dy * tick * -1, s0.y - dy * w + dx * tick * -1 * -1);
      }
      c.stroke();
      if (a !== 0) {
        c.textAlign = 'right'; c.fillText(String(Math.abs(a)), s0.x - dx * (w + 8), s0.y - dy * (w + 8) + 4);
      }
    }
    c.setLineDash([]);
    c.restore();
  }

  _tape(c, x, y, val, step, side, unit) {
    const h = 260, ppu = 1.2 * 50 / step;
    c.save();
    c.beginPath(); c.rect(side === 'left' ? x - 70 : x - 10, y - h / 2, 80, h); c.clip();
    c.textAlign = side === 'left' ? 'right' : 'left';
    const base = Math.floor(val / step) * step;
    for (let k = -8; k <= 8; k++) {
      const v = base + k * step; if (v < 0) continue;
      const yy = y - (v - val) * ppu;
      c.beginPath();
      if (side === 'left') { c.moveTo(x, yy); c.lineTo(x - (v % (step * 2) === 0 ? 12 : 6), yy); }
      else { c.moveTo(x, yy); c.lineTo(x + (v % (step * 2) === 0 ? 12 : 6), yy); }
      c.stroke();
      if (v % (step * 2) === 0) c.fillText(String(v), side === 'left' ? x - 16 : x + 16, yy + 4);
    }
    c.restore();
    c.textAlign = 'center';
    const bx = side === 'left' ? x - 110 : x + 30;
    c.strokeRect(bx, y - 13, 80, 26);
    c.fillText(`${Math.round(val)}`, bx + 40, y + 5);
    c.font = '11px Consolas, monospace';
    c.fillText(unit, bx + 40, y + 28);
    c.font = '600 14px "Consolas", "Courier New", monospace';
  }

  _heading(c, x, y, hdg) {
    const w = 320, ppd = 4;
    c.save(); c.beginPath(); c.rect(x - w / 2, y - 22, w, 40); c.clip();
    c.textAlign = 'center';
    for (let d = Math.floor(hdg / 5) * 5 - 40; d <= hdg + 40; d += 5) {
      const xx = x + (d - hdg) * ppd;
      const dd = (d + 360) % 360;
      c.beginPath(); c.moveTo(xx, y); c.lineTo(xx, y - (dd % 10 === 0 ? 10 : 5)); c.stroke();
      if (dd % 10 === 0) {
        const lbl = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[dd] || String(dd / 10).padStart(2, '0');
        c.fillText(lbl, xx, y - 14);
      }
    }
    c.restore();
    c.beginPath(); c.moveTo(x, y + 2); c.lineTo(x - 6, y + 12); c.lineTo(x + 6, y + 12); c.closePath(); c.stroke();
  }

  _targets(c, game, cam) {
    const p = game.player;
    const W = this.W, H = this.H;
    for (const o of game.aircraft) {
      if (o === p || !o.alive) continue;
      const s = this.project(o.fm.pos, cam);
      const enemy = o.team !== p.team;
      const col = enemy ? RED : BLUE;
      const dist = o.fm.pos.distanceTo(p.fm.pos);
      const sel = p.target === o;
      c.strokeStyle = col; c.fillStyle = col;
      if (s.on) {
        const sz = sel ? 22 : 15;
        c.strokeRect(s.x - sz, s.y - sz, sz * 2, sz * 2);
        c.textAlign = 'left'; c.font = '12px Consolas, monospace';
        c.fillText(`${o.spec.name.split(' ')[0]} ${o.callsign}`, s.x + sz + 4, s.y - 4);
        c.fillText(`${(dist / 1000).toFixed(1)} km`, s.x + sz + 4, s.y + 10);
        if (enemy) {
          const hf = Math.max(0, o.hp / o.maxHp);
          c.fillStyle = 'rgba(0,0,0,0.4)'; c.fillRect(s.x - sz, s.y + sz + 4, sz * 2, 4);
          c.fillStyle = hf > 0.6 ? GREEN : hf > 0.3 ? AMBER : RED; c.fillRect(s.x - sz, s.y + sz + 4, sz * 2 * hf, 4);
          c.fillStyle = col;
        }
        if (sel && p.weapon > 0) {
          const lp = p.lockParams(p.weaponType(), o);
          const prog = Math.min(1, p.lockT / lp.time);
          c.beginPath(); c.arc(s.x, s.y, 45 - 20 * prog, 0, Math.PI * 2); c.stroke();
          if (p.locked) {
            c.lineWidth = 2.5;
            c.beginPath(); c.moveTo(s.x, s.y - 30); c.lineTo(s.x + 30, s.y); c.lineTo(s.x, s.y + 30); c.lineTo(s.x - 30, s.y); c.closePath(); c.stroke();
            c.lineWidth = 1.6;
            c.textAlign = 'center'; c.font = '600 14px Consolas, monospace'; c.fillText('LOCK', s.x, s.y + 48);
          }
        }
        if (sel && dist < 2500) {
          const lead = game.leadPoint(p, o);
          const ls = this.project(lead, cam);
          if (ls.on) {
            c.strokeStyle = AMBER; c.fillStyle = AMBER;
            c.beginPath(); c.arc(ls.x, ls.y, 12, 0, Math.PI * 2); c.stroke();
            c.beginPath(); c.arc(ls.x, ls.y, 2, 0, Math.PI * 2); c.fill();
            c.setLineDash([3, 4]); c.beginPath(); c.moveTo(s.x, s.y); c.lineTo(ls.x, ls.y); c.stroke(); c.setLineDash([]);
          }
        }
      } else if (sel || (enemy && dist < 15000)) {
        const v = o.fm.pos.clone().project(cam);
        let ax = v.x, ay = -v.y;
        if (s.behind) { ax = -ax; ay = -ay; }
        const ang = Math.atan2(ay, ax);
        const r = Math.min(W, H) * 0.42;
        const x = W / 2 + Math.cos(ang) * r, y = H / 2 + Math.sin(ang) * r;
        c.save(); c.translate(x, y); c.rotate(ang);
        c.beginPath(); c.moveTo(14, 0); c.lineTo(-8, -9); c.lineTo(-8, 9); c.closePath();
        sel ? c.fill() : c.stroke();
        c.restore();
        if (sel) { c.textAlign = 'center'; c.font = '12px Consolas, monospace'; c.fillText(`${(dist / 1000).toFixed(1)} km`, x, y + 22); }
      }
    }
    for (const m of game.weapons.missiles) {
      if (m.target !== p) continue;
      const v = m.p.clone().project(cam);
      let ax = v.x, ay = -v.y; if (v.z > 1) { ax = -ax; ay = -ay; }
      const ang = Math.atan2(ay, ax), r = Math.min(W, H) * 0.3;
      c.save(); c.translate(W / 2 + Math.cos(ang) * r, H / 2 + Math.sin(ang) * r); c.rotate(ang);
      c.fillStyle = RED; c.beginPath(); c.moveTo(18, 0); c.lineTo(-10, -11); c.lineTo(-10, 11); c.closePath(); c.fill();
      c.restore();
    }
    c.strokeStyle = GREEN; c.fillStyle = GREEN; c.font = '600 14px "Consolas", "Courier New", monospace';
  }

  _weapons(c, p, W, H) {
    const x = this.mobile ? W - 250 - 70 / this.s : W - 250, y = this.mobile ? 200 : H - 150;
    c.fillStyle = 'rgba(0,20,10,0.35)'; c.fillRect(x - 10, y - 24, 240, 140);
    c.fillStyle = GREEN; c.textAlign = 'left'; c.font = '600 13px Consolas, monospace';
    const rows = [[`GUN  ${p.spec.gun.name}`, p.ammo]];
    p.missiles.forEach(m => rows.push([`${m.type === 'ir' ? 'IR ' : 'RDR'}  ${m.name}`, m.left]));
    rows.forEach((r, i) => {
      const sel = p.weapon === i;
      c.fillStyle = sel ? AMBER : GREEN;
      c.fillText(`${sel ? '▶' : ' '} ${r[0]}`, x, y + i * 22);
      c.textAlign = 'right'; c.fillText(String(r[1]), x + 220, y + i * 22); c.textAlign = 'left';
    });
    c.fillStyle = GREEN;
    c.fillText(`  FLARE/CHAFF`, x, y + rows.length * 22); c.textAlign = 'right'; c.fillText(String(p.flares), x + 220, y + rows.length * 22);
    c.textAlign = 'left';
    if (p.target) {
      const d = p.target.fm.pos.distanceTo(p.fm.pos);
      c.fillText(`TGT ${p.target.callsign} ${(d / 1000).toFixed(1)}km`, x, y + (rows.length + 1) * 22);
    }
  }

  _radar(c, game, x, y, r) {
    const p = game.player, range = 12000;
    c.fillStyle = 'rgba(0,25,12,0.45)';
    c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
    c.strokeStyle = 'rgba(93,255,154,0.5)';
    c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.arc(x, y, r / 2, 0, Math.PI * 2); c.stroke();
    c.beginPath(); c.moveTo(x, y - r); c.lineTo(x, y + r); c.moveTo(x - r, y); c.lineTo(x + r, y); c.stroke();
    const hdg = p.fm.heading;
    const cs = Math.cos(-hdg), sn = Math.sin(-hdg);
    const plot = (pos, col, size) => {
      const dx = pos.x - p.fm.pos.x, dz = pos.z - p.fm.pos.z;
      let rx = dx * cs - (-dz) * sn, ry = dx * sn + (-dz) * cs;
      const d = Math.hypot(rx, ry);
      if (d > range) { rx *= range / d; ry *= range / d; }
      c.fillStyle = col; c.fillRect(x + rx / range * r - size / 2, y - ry / range * r - size / 2, size, size);
    };
    for (const o of game.aircraft) { if (o === p || !o.alive) continue; plot(o.fm.pos, o.team === p.team ? BLUE : RED, p.target === o ? 7 : 5); }
    for (const m of game.weapons.missiles) plot(m.p, m.target === p ? '#ff2020' : '#ffffff', 3);
    c.fillStyle = GREEN; c.beginPath(); c.moveTo(x, y - 6); c.lineTo(x - 5, y + 5); c.lineTo(x + 5, y + 5); c.closePath(); c.fill();
    c.font = '11px Consolas, monospace'; c.textAlign = 'center'; c.fillText('12 km', x, y + r + 14);
    c.strokeStyle = GREEN;
  }

  _hp(c, p, W, H) {
    const w = 200, x = W / 2 - w / 2, y = H - 40;
    const f = Math.max(0, p.hp / p.maxHp);
    c.strokeStyle = GREEN; c.strokeRect(x, y, w, 10);
    c.fillStyle = f > 0.6 ? GREEN : f > 0.3 ? AMBER : RED;
    c.fillRect(x + 1, y + 1, (w - 2) * f, 8);
    c.fillStyle = GREEN; c.textAlign = 'center'; c.font = '11px Consolas, monospace';
    c.fillText(t('HASAR DURUMU'), W / 2, y - 4);
  }

  _warnings(c, game, W, H) {
    const st = game.warn;
    const blink = (performance.now() / 300 | 0) % 2 === 0;
    c.textAlign = 'center'; c.font = '700 22px Consolas, monospace';
    let y = H / 2 + 110;
    const show = (t, col) => { c.fillStyle = col; c.fillText(t, W / 2, y); y += 28; };
    if (st.missileWarn && blink) show('⚠ MISSILE', RED);
    if (st.lockWarn && !st.missileWarn) show('RADAR LOCK', AMBER);
    if (st.pullUp && blink) show('PULL UP', RED);
    if (st.stall) show('STALL', AMBER);
    if (game.player.fm.nz > game.player.spec.maxG - 0.3) show('OVER-G', AMBER);
    if (game.player.weapon === 0 && game.player.ammo === 0) show('GUN EMPTY', AMBER);
  }

  _messages(c, W, H) {
    c.textAlign = 'right'; c.font = '600 15px Consolas, monospace';
    this.messages.forEach((m, i) => { c.fillStyle = m.color; c.globalAlpha = Math.min(1, m.t); c.fillText(m.text, W - 30, 40 + i * 22); });
    c.globalAlpha = 1;
  }
}
