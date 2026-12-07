import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { AIRCRAFT, AIRCRAFT_IDS, DIFFICULTY } from './data.js';
import { loadBuildingAssets } from './buildings.js';
import { World, RUNWAY, WORLD, TIME_PRESETS } from './world.js';
import { loadAircraft, isAircraftLoaded, createAircraftVisual, setFlameNight, setTexMax } from './models.js';
import { Effects } from './effects.js';
import { Aircraft, Weapons, gunLeadPoint } from './combat.js';
import { AIPilot, steerToward } from './ai.js';
import { HUD } from './hud.js';
import { AudioSys } from './audio.js';
import { t, acText, acStat, applyDom, setLang, lang } from './i18n.js';
import { TouchControls, IS_MOBILE } from './touch.js';
import { Net, cleanName } from './net.js';

const I18N_ROOTS = ['loading', 'menu', 'pause', 'dead', 'rotate'];

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const D2R = Math.PI / 180;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _q1 = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

const QUALITY = {
  low: { pr: 0.75, terrainSeg: 448, shadows: false, shadowSize: 1024, trees: 9000, clouds: 50, bloom: false, msaa: 0, texMax: 256, bldCap: { pack: 40, nyc: 2 } },
  medium: { pr: 1, terrainSeg: 640, shadows: true, shadowSize: 2048, trees: 22000, clouds: 90, bloom: true, msaa: 4, texMax: 512, bldCap: { pack: 100, nyc: 5 } },
  high: { pr: 1.5, terrainSeg: 896, shadows: true, shadowSize: 4096, trees: 40000, clouds: 140, bloom: true, msaa: 4, texMax: 1024, bldCap: { pack: 180, nyc: 8 } },
};
const KILL_SCORE = { f16: 100, f18: 110, f14: 110, typhoon: 130, su57: 130, f35: 150, f22: 150 };
const DIFF_MUL = { easy: 0.6, normal: 1, hard: 1.6 };
const VOL = { off: 0, low: 0.45, normal: 0.8, high: 1.1 };
const MOBILE_POOL = ['f16', 'su57', 'f22', 'typhoon'];
const pick = (a) => a[Math.floor(Math.random() * a.length)];

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null }, uTime: { value: 0 }, uAspect: { value: 1 },
    uBlack: { value: 0 }, uRed: { value: 0 }, uDmg: { value: 0 },
    uSun: { value: new THREE.Vector2(0.5, 0.5) }, uSunVis: { value: 0 }, uGlare: { value: new THREE.Vector3(1, 0.7, 0.4) },
  },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uTime, uAspect, uBlack, uRed, uDmg, uSunVis; uniform vec2 uSun; uniform vec3 uGlare;
    varying vec2 vUv;
    float hash(vec2 p){ p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
    void main(){
      vec2 uv = vUv;
      vec3 c = texture2D(tDiffuse, uv).rgb;
      vec2 d = uv - 0.5; d.x *= uAspect; float r = length(d);
      if (uSunVis > 0.001) {
        vec2 sd = uv - uSun; sd.x *= uAspect; float sr = length(sd);
        vec3 g = uGlare * uSunVis;
        c += g * (0.22 * exp(-sr * 9.0) + 0.07 * exp(-sr * 2.5));
        c += g * 0.12 * exp(-abs(sd.y) * 120.0) * exp(-abs(sd.x) * 3.0);
        vec2 axis = vec2(0.5) - uSun;
        for (int i = 0; i < 5; i++) {
          float fi = float(i);
          vec2 gp = uSun + axis * (0.55 + fi * 0.38);
          vec2 gd = uv - gp; gd.x *= uAspect;
          float sz = 0.018 + 0.022 * mod(fi * 1.7, 3.0);
          float ring = smoothstep(sz, sz * 0.7, length(gd));
          vec3 tint = mix(vec3(1.0, 0.6, 0.3), vec3(0.4, 0.7, 1.0), fract(fi * 0.37));
          c += g * tint * ring * 0.035;
        }
      }
      float l0 = dot(c, vec3(0.299, 0.587, 0.114));
      c = max(mix(vec3(l0), c, 1.1), 0.0);
      c += vec3(0.018, 0.004, -0.016) * smoothstep(0.35, 1.0, l0) + vec3(-0.008, 0.0, 0.014) * (1.0 - smoothstep(0.0, 0.35, l0));
      c *= 1.0 - 0.32 * smoothstep(0.4, 1.0, r);
      float lum = dot(c, vec3(0.299, 0.587, 0.114));
      c = mix(c, vec3(lum) * vec3(0.9, 0.9, 1.0), uBlack * 0.85);
      float tunnel = smoothstep(0.75 - uBlack * 0.7, 1.05 - uBlack * 0.75, r);
      c *= 1.0 - clamp(tunnel * min(1.0, uBlack * 2.0) + smoothstep(0.75, 1.0, uBlack), 0.0, 1.0);
      c = mix(c, vec3(lum * 0.9, 0.0, 0.0), uRed * 0.8);
      c *= 1.0 - smoothstep(0.6, 1.0, uRed) * 0.8;
      c += vec3(0.55, 0.02, 0.0) * uDmg * smoothstep(0.25, 0.95, r);
      c += (hash(gl_FragCoord.xy + fract(uTime) * 917.0) - 0.5) * 0.028;
      gl_FragColor = vec4(c, 1.0);
    }`,
};

const HazeShader = {
  uniforms: { tDiffuse: { value: null }, tHaze: { value: null } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: 'uniform sampler2D tDiffuse, tHaze; varying vec2 vUv; void main(){ vec2 o = texture2D(tHaze, vUv).rg; gl_FragColor = texture2D(tDiffuse, vUv + o); }',
};

class Game {
  constructor() {
    this.AIRCRAFT = AIRCRAFT;
    this.settings = Object.assign({ ac: 'f16', mode: 'free', start: 'runway', enemies: 1, enemyAc: 'random', diff: 'normal', wing: 0, ctrl: 'mouse', quality: IS_MOBILE ? 'low' : 'medium', mctl: 'gyro', gsens: 'normal', time: 'sunset', killcam: 'on', vol: 'normal', music: 'on', lang, name: 'Pilot' + Math.floor(100 + Math.random() * 900) },
      JSON.parse(localStorage.getItem('fsim-settings') || '{}'));
    if (IS_MOBILE && !this.settings.mq) { this.settings.quality = 'low'; this.settings.mq = 1; localStorage.setItem('fsim-settings', JSON.stringify(this.settings)); }
    if (IS_MOBILE) setTexMax(1024);
    this.q = QUALITY[this.settings.quality] || QUALITY.medium;
    this.state = 'loading';
    this.audio = new AudioSys();
    this.audio.vol = VOL[this.settings.vol] ?? 0.8;
    this.audio.musicOn = this.settings.music !== 'off';
    const unlock = () => { this.audio.init(); if (this.state === 'menu') this.audio.startMusic(); };
    for (const ev of ['pointerdown', 'touchend', 'click', 'keydown']) addEventListener(ev, unlock, { once: true });
    this.aircraft = []; this.pilots = [];
    this.keys = {};
    this.warn = {};
    this.camMode = 0;
    this.camModes = ['chase', 'cockpit', 'orbit', 'target', 'flyby'];
    this.aimYaw = 0; this.aimPitch = 0; this.aimDir = new THREE.Vector3(0, 0, -1);
    this.orbit = { yaw: 0.6, pitch: 0.15, dist: 30 };
    this.ctl = { pitch: 0, roll: 0, yaw: 0 };
    this.cam = { off: new THREE.Vector3(), dir: new THREE.Vector3(0, 0, -1), up: new THREE.Vector3(0, 1, 0), head: new THREE.Vector3(), free: { yaw: 0, pitch: 0 }, shake: 0, imp: 0, t: 0, init: false };
    this.time = 0;
    this.wave = 0;
    this.timeScale = 1;
    this.best = +(localStorage.getItem('fsim-best') || 0);
    this.fx = { black: 0, red: 0, dmg: 0, gloc: 0, sunVis: 0, sunOcc: 0 };
    this.net = new Net(this);
    this.net.onChange = () => this._netUi();
  }

  get online() { return this.net.live; }

  async init() {
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: false, logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio, IS_MOBILE ? 1.5 : 2) * this.q.pr);
    r.setSize(innerWidth, innerHeight);
    const tp = TIME_PRESETS[this.settings.time] || TIME_PRESETS.sunset;
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = tp.exposure;
    r.shadowMap.enabled = this.q.shadows; r.shadowMap.type = THREE.PCFSoftShadowMap;
    $('app').appendChild(r.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(65, innerWidth / innerHeight, 0.15, 350000);
    this.scene.add(this.camera);

    if (!AIRCRAFT[this.settings.ac]) this.settings.ac = 'f16';
    this._progress(0.1, t('{ac} yükleniyor, arazi hesaplanıyor…', { ac: AIRCRAFT[this.settings.ac].name }));
    const terrainP = (window.__fsimTerrain || Promise.resolve(null)).then(t => t && t.N === this.q.terrainSeg ? t : null);
    const [terrain] = await Promise.all([terrainP, loadAircraft(this.settings.ac)]);
    this._progress(0.6, t('Arazi ve şehir oluşturuluyor…'));
    await new Promise(res => setTimeout(res, 30));
    this.world = new World(this.scene, r, this.q, this.settings.time, { terrain });
    setFlameNight(this.world.night);
    this._progress(0.9, t('Efektler hazırlanıyor…'));
    this.effects = new Effects(this.scene, this.world);
    this.effects.onExplosion = (pos, scale) => this._onExplosion(pos, scale);
    this.weapons = new Weapons(this);
    this.hud = new HUD($('hud'));
    this.mobile = IS_MOBILE;
    if (this.mobile) { this.touch = new TouchControls(this); this.hud.mobile = true; this.hud.resize(); }
    this.audio.setListener(this.camera);

    const rt = new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: this.q.msaa });
    this.composer = new EffectComposer(r, rt);
    this.composer.setPixelRatio(r.getPixelRatio());
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.hazeRT = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    this._sizeHaze();
    this.depthMat = new THREE.MeshBasicMaterial({ colorWrite: false });
    this.hazePass = new ShaderPass(HazeShader);
    this.hazePass.uniforms.tHaze.value = this.hazeRT.texture;
    this.hazePass.enabled = !IS_MOBILE;
    this.composer.addPass(this.hazePass);
    if (this.q.bloom) {
      const th = this.world.night > 0.9 ? 1.4 : this.world.night > 0.3 ? 3.0 : 4.0;
      this.bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), this.world.night > 0.9 ? 0.75 : 0.55, 0.5, th);
      this.composer.addPass(this.bloom);
    }
    this.composer.addPass(new OutputPass());
    this.grade = new ShaderPass(GradeShader);
    this.grade.uniforms.uGlare.value.set(...tp.glare);
    this.composer.addPass(this.grade);

    this._bindInput();
    this._buildMenu();
    this._applyLang();
    window.addEventListener('resize', () => this._resize());
    this._progress(0.95, t('Gölgelendiriciler derleniyor…'));
    await (this.renderer.compileAsync ? this.renderer.compileAsync(this.scene, this.camera) : this.renderer.compile(this.scene, this.camera));
    this._progress(1, t('Hazır'));
    $('loading').classList.add('hidden');
    this.showMenu();
    this.clock = new THREE.Clock();
    this.renderer.setAnimationLoop(() => this.loop());

    if (!this.mobile) {
      this.allAircraft = Promise.all(AIRCRAFT_IDS.map(id => loadAircraft(id))).catch(e => console.warn('Uçak modeli yüklenemedi', e));
      this.allAircraft.then(() => this._parkedJets());
    }
    loadBuildingAssets(this.q.texMax, null, this.mobile).then(a => this.world.attachBuildings(a)).catch(e => console.warn('Bina modelleri yüklenemedi', e));
  }

  _progress(f, txt) { $('loadbar').style.width = (f * 100) + '%'; $('loadtxt').textContent = txt; }

  _resize() {
    this.camera.aspect = innerWidth / innerHeight; this.camera.updateProjectionMatrix();
    this.renderer.setSize(innerWidth, innerHeight);
    this.composer.setSize(innerWidth, innerHeight);
    this._sizeHaze();
    this.hud.resize();
  }

  _sizeHaze() {
    if (IS_MOBILE) return;
    const pr = this.renderer.getPixelRatio();
    this.hazeRT.setSize(Math.max(1, Math.round(innerWidth * pr / 2)), Math.max(1, Math.round(innerHeight * pr / 2)));
  }

  _renderHaze() {
    if (!this.hazePass.enabled) return;
    const r = this.renderer, cam = this.camera, sc = this.scene;
    const auto = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    r.setRenderTarget(this.hazeRT);
    r.setClearColor(0x000000, 0); r.clear(true, true, false);
    r.autoClear = false;
    cam.layers.set(1); sc.overrideMaterial = this.depthMat;
    r.render(sc, cam);
    sc.overrideMaterial = null; cam.layers.set(2);
    r.render(sc, cam);
    cam.layers.set(0);
    r.autoClear = true; r.setClearColor(0x000000, 1);
    r.setRenderTarget(null);
    r.shadowMap.autoUpdate = auto;
  }

  _updateABLight() {
    const l = this.effects.abLight, p = this.player;
    const ab = p && p.alive ? (p.visual._ab || 0) : 0;
    if (ab <= 0.01) { l.intensity = 0; return; }
    const nz = p.spec.nozzles[0];
    p.localToWorld([0, nz[1], nz[2] + p.spec.nozzleR * 9], l.position);
    l.intensity = ab * 22 * (0.85 + Math.random() * 0.3);
  }

  _parkedJets() {
    if (!AIRCRAFT_IDS.every(isAircraftLoaded)) return;
    const ap = this.world.apron;
    const list = [['f16', 226], ['f18', 256], ['su57', 290], ['f35', 324], ['f22', 354], ['typhoon', 386], ['f14', 418]];
    for (const [id, dx] of list) {
      const v = createAircraftVisual(id);
      v.setGear(true);
      if (id === 'f14') v.setSweep(55 / 48);
      v.update({ engine: 0, input: { pitch: 0, roll: 0, yaw: 0 }, alpha: 0, gear: true, tvDeflect: { p: 0 } }, 0);
      v.flames.forEach(f => f.visible = false);
      v.hazes.forEach(h => h.visible = false);
      v.navs.forEach(n => n.visible = this.world.night > 0.3);
      const bb = v.obj.userData.bbox;
      v.obj.position.set(ap.x + dx, ap.y - bb.min.y, ap.z - 40);
      v.obj.rotation.y = Math.PI;
      v.obj.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      this.scene.add(v.obj);
    }
  }

  _buildMenu() {
    const s = this.settings;
    const cards = $('acCards');
    AIRCRAFT_IDS.forEach(id => {
      const a = AIRCRAFT[id];
      const d = document.createElement('div');
      d.className = 'card' + (s.ac === id ? ' sel' : ''); d.dataset.v = id;
      d.innerHTML = `<div class="t">${a.name} <span style="opacity:.5;font-weight:400">${a.nick}</span></div><div class="o">${acText(a, 'origin')}</div>`;
      d.onclick = () => { s.ac = id; [...cards.children].forEach(c => c.classList.toggle('sel', c.dataset.v === id)); this._showroom(); this._spec(); };
      cards.appendChild(d);
    });
    const tabs = $('menuTabs');
    [...tabs.children].forEach(b => b.onclick = () => {
      [...tabs.children].forEach(x => x.classList.toggle('sel', x === b));
      document.querySelectorAll('#menu .tab').forEach(t => t.classList.toggle('hidden', t.dataset.t !== b.dataset.t));
    });
    const seg = (id, key, cb) => {
      const el = $(id);
      [...el.children].forEach(b => {
        b.classList.toggle('sel', String(s[key]) === b.dataset.v);
        b.onclick = () => { s[key] = isNaN(+b.dataset.v) ? b.dataset.v : +b.dataset.v; [...el.children].forEach(x => x.classList.toggle('sel', x === b)); cb && cb(); };
      });
    };
    const modeCb = () => { $('freeOpts').classList.toggle('hidden', s.mode !== 'free'); $('dfOpts').classList.toggle('hidden', s.mode !== 'dogfight'); $('onOpts').classList.toggle('hidden', s.mode !== 'online'); };
    seg('modeSeg', 'mode', modeCb); modeCb();
    seg('startSeg', 'start'); seg('enemySeg', 'enemies'); seg('enemyAcSeg', 'enemyAc'); seg('diffSeg', 'diff'); seg('wingSeg', 'wing'); seg('ctrlSeg', 'ctrl'); seg('kcSeg', 'killcam');
    const reload = (txt) => () => { localStorage.setItem('fsim-settings', JSON.stringify(s)); if (confirm(txt)) location.reload(); };
    seg('qSeg', 'quality', reload(t('Grafik kalitesi değişikliği için sayfa yeniden yüklenecek. Devam?')));
    seg('timeSeg', 'time', reload(t('Günün saati değişikliği için sayfa yeniden yüklenecek. Devam?')));
    const save = () => localStorage.setItem('fsim-settings', JSON.stringify(s));
    seg('volSeg', 'vol', () => { this.audio.setVolume(VOL[s.vol] ?? 0.8); save(); });
    seg('langSeg', 'lang', () => { setLang(s.lang); save(); this._applyLang(); });
    seg('musSeg', 'music', () => { this.audio.setMusic(s.music === 'on'); if (s.music === 'on' && this.state === 'menu') { this.audio.init(); this.audio.startMusic(); } save(); });
    let hov = null;
    for (const id of ['menu', 'pause', 'dead']) {
      $(id).addEventListener('click', (e) => { if (e.target.closest('button, .card')) this.audio.uiClick(); });
      $(id).addEventListener('mouseover', (e) => { const b = e.target.closest('button, .card'); if (b && b !== hov) this.audio.uiHover(); hov = b; });
    }
    const nm = $('netName');
    nm.value = s.name;
    nm.onchange = () => { s.name = nm.value = cleanName(nm.value); save(); };
    $('netCreate').onclick = () => { s.name = nm.value = cleanName(nm.value); save(); this.net.create(s.name, s.ac); };
    $('netJoin').onclick = () => { s.name = nm.value = cleanName(nm.value); save(); this.net.join($('netJoinCode').value, s.name, s.ac); };
    $('netJoinCode').onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') $('netJoin').click(); };
    nm.onkeydown = (e) => e.stopPropagation();
    $('netLeave').onclick = () => this.net.leave();
    this._netUi();
    $('startBtn').onclick = () => {
      if (s.mode === 'online' && !this.net.active) { this.net._setStatus(t('Önce bir oda oluşturun veya bir odaya katılın')); return; }
      localStorage.setItem('fsim-settings', JSON.stringify(s)); this.audio.init();
      if (this.touch) { this.touch.configure(s.mctl, s.gsens); this.touch.enable(); }
      this.start();
    };
    seg('mctlSeg', 'mctl', save); seg('gsensSeg', 'gsens', save);
    $('resumeBtn').onclick = () => this.resume();
    $('restartBtn').onclick = () => { $('pause').classList.add('hidden'); this.start(); };
    $('menuBtn').onclick = $('menuBtn2').onclick = () => { $('pause').classList.add('hidden'); $('dead').classList.add('hidden'); this.showMenu(); };
    $('respawnBtn').onclick = () => { $('dead').classList.add('hidden'); this.start(); };
  }

  _netUi() {
    const n = this.net, on = n.active;
    if (!$('netIdle')) return;
    $('netIdle').classList.toggle('hidden', on);
    $('netRoom').classList.toggle('hidden', !on);
    $('netCreate').disabled = $('netJoin').disabled = n.busy;
    if (on) {
      $('netCode').textContent = n.code;
      $('netPlayers').innerHTML = [...n.players.values()].map(p => `<div class="${p.pid === n.me ? 'me' : ''}"><b>${esc(p.name)}</b><span>${AIRCRAFT[p.ac] ? AIRCRAFT[p.ac].name : ''}</span>${p.k}/${p.d}</div>`).join('');
    }
    $('netMsg').textContent = n.status || '';
  }

  _applyLang() {
    applyDom(I18N_ROOTS);
    [...$('acCards').children].forEach(d => { const o = d.querySelector('.o'); if (o) o.textContent = acText(AIRCRAFT[d.dataset.v], 'origin'); });
    this._spec();
  }

  _spec() {
    const a = AIRCRAFT[this.settings.ac], st = (k) => acStat(a, k);
    $('specPanel').innerHTML = `<h2>${a.name}</h2><div class="nick">${a.nick.toUpperCase()} · ${acText(a, 'origin')}</div>
      <p>${acText(a, 'desc')}</p>
      <table>
        <tr><td>${t('Azami hız')}</td><td>${st('speed')}</td></tr>
        <tr><td>${t('İtki')}</td><td>${st('thrust')}</td></tr>
        <tr><td>${t('İtki/ağırlık')}</td><td>${st('tw')}</td></tr>
        <tr><td>${t('G limiti')}</td><td>${st('g')}</td></tr>
        <tr><td>${t('Tonoz hızı')}</td><td>${st('roll')}</td></tr>
        <tr><td>${t('İtki vektörü')}</td><td>${st('tvc')}</td></tr>
        <tr><td>${t('Gizlilik')}</td><td>${st('stealth')}</td></tr>
        <tr><td>${t('Top')}</td><td>${a.gun.name} · ${a.gun.ammo} ${t('mermi')}</td></tr>
        <tr><td>${t('Füzeler')}</td><td>${a.missiles.map(m => `${m.count}× ${m.name}`).join(', ')}</td></tr>
        <tr><td>${t('Karşı tedbir')}</td><td>${a.flares} flare/chaff</td></tr>
      </table>`;
  }

  showMenu() {
    this.net.gone();
    this.state = 'menu';
    this.audio.startMusic();
    document.exitPointerLock && document.exitPointerLock();
    this._clearBattle();
    $('menu').classList.remove('hidden'); $('specPanel').classList.remove('hidden');
    this.hud.visible = false;
    this.cineCam = null;
    this._showroom();
    this._spec();
  }

  _showroom() {
    if (this.show) { this.scene.remove(this.show.obj); this.show = null; }
    const id = this.settings.ac;
    if (!isAircraftLoaded(id)) {
      loadAircraft(id).then(() => { if (this.state === 'menu' && this.settings.ac === id && !this.show) this._showroom(); });
      return;
    }
    const v = createAircraftVisual(id);
    v.setGear(true);
    const bb = v.obj.userData.bbox;
    v.obj.position.set(RUNWAY.x + 200, RUNWAY.elev + 0.15 - bb.min.y, RUNWAY.z - 300);
    v.obj.rotation.y = -0.6;
    v.obj.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    this.scene.add(v.obj);
    this.show = v;
    this.showT = 0;
  }

  _clearBattle() {
    for (const a of this.aircraft) a.dispose();
    this.aircraft = []; this.pilots = []; this.player = null;
    this.net && this.net.clearGhosts();
    this.weapons && this.weapons.clear();
    this.effects && this.effects.clear();
  }

  async start() {
    const s = this.settings;
    this.audio.stopMusic();
    const foe = s.mode !== 'dogfight' ? [] : s.enemyAc !== 'random' ? [s.enemyAc] : this.mobile ? [pick(MOBILE_POOL)] : [];
    const need = [s.ac, ...foe].filter(id => !isAircraftLoaded(id));
    if (need.length) {
      const b = $('startBtn'), txt = b.textContent;
      b.textContent = t('Model yükleniyor…'); b.disabled = true;
      await Promise.all(need.map(id => loadAircraft(id)));
      b.textContent = txt; b.disabled = false;
    }
    $('menu').classList.add('hidden'); $('specPanel').classList.add('hidden'); $('dead').classList.add('hidden');
    if (this.show) { this.scene.remove(this.show.obj); this.show = null; }
    this._clearBattle();
    this.diff = DIFFICULTY[s.diff];
    this.mouseAim = s.ctrl === 'mouse' && !this.mobile;
    this.stats = { kills: 0, score: 0, start: performance.now() };
    this.wave = 0;
    this.waveEnding = false;
    this.timeScale = 1; this.killCam = null; this.missileCam = null; this.cineCam = null;
    this.fx.black = 0; this.fx.red = 0; this.fx.dmg = 0; this.fx.gloc = 0;
    this.rearm = 0; this.rearmDone = false;
    this.hitMarker = null;
    const p = this.player = new Aircraft(this, s.ac, 0, { isPlayer: true, callsign: 'Sen' });
    this.aircraft.push(p);
    if (s.mode === 'free' && s.start === 'runway') {
      const x = RUNWAY.x - RUNWAY.len / 2 + 120;
      p.spawn(new THREE.Vector3(x, RUNWAY.elev + p.fm.gearHeight, RUNWAY.z), Math.PI / 2, 0, 0);
      p.setGear(true);
      p.fm.onGround = true;
      p.fm.throttle = 0.0; p.fm.engine = 0.25;
      this._hint(this.mobile ? t('Pistte: soldaki gaz çubuğunu yukarı it, ~300 km/sa hızda burnu kaldır (telefonu kendine yatır ya da çubuğu aşağı çek). GEAR: iniş takımı.') : t('Pistte: Shift ile gaz ver (art yakıcı için tam gaz), ~300 km/sa hızda S ile burnu kaldır. G: iniş takımı.'));
    } else if (s.mode === 'online') {
      const a = Math.random() * Math.PI * 2, R = 6000 + Math.random() * 3000;
      const pos = new THREE.Vector3(Math.cos(a) * R, 3000 + Math.random() * 1500, Math.sin(a) * R);
      p.spawn(pos, Math.atan2(-pos.x, pos.z), 250, 0.9);
      p.setGear(false);
      this.net.respawned();
      this._hint(this.mobile ? t('Online it dalaşı! TGT: hedef, WPN: silah, kilitlenince MSL: füze. Duraklatınca oyun durmaz.') : t('Online it dalaşı! T: hedef, R: silah, kilitlenince F: füze. Duraklatınca oyun durmaz.'));
    } else if (s.mode === 'free') {
      p.spawn(new THREE.Vector3(-6000, 2500, 6000), 45 * D2R, 230, 0.8);
      p.setGear(false);
      this._hint(t('Serbest uçuş. Şehir doğuda, havalimanı batıda. Pistte durunca ikmal/onarım yapılır.'));
    } else {
      p.spawn(new THREE.Vector3(-11000, 3500, 0), Math.PI / 2, 260, 0.9);
      p.setGear(false);
      for (let i = 0; i < s.wing; i++) {
        const w = new Aircraft(this, s.ac, 0, { callsign: t(['Kartal', 'Şahin'][i]) });
        w.spawn(new THREE.Vector3(-11000 - 150 * (i + 1), 3500 + 40 * (i + 1), (i % 2 ? 1 : -1) * 180 * (i + 1)), Math.PI / 2, 260, 0.9);
        w.setGear(false);
        this.aircraft.push(w); this.pilots.push(new AIPilot(this, w, DIFFICULTY.normal));
      }
      this._spawnWave();
      this._hint(this.mobile ? t('Dogfight! TGT: hedef, WPN: silah, kilitlenince MSL: füze, FLR: flare.') : t('Dogfight! T: hedef, R: silah, kilitlenince F: füze. N: füze kamerası, Alt: serbest bakış.'));
    }
    if (s.mode !== 'online') this.net.gone();
    this.aimFromAircraft();
    this.camQuat = p.fm.quat.clone();
    this.camPos = null;
    this.camMode = 0;
    this.cam.init = false;
    this.state = 'play';
    this.hud.visible = true;
    this.hud.messages = [];
    if (this.touch) this.touch.onStart();
  }

  _spawnWave() {
    const s = this.settings;
    this.wave++;
    if (this.mobile && s.enemyAc === 'random') loadAircraft(pick(MOBILE_POOL)).catch(() => {});
    const n = Math.min(6, s.enemies + this.wave - 1);
    const count = this.wave === 1 ? s.enemies : n;
    const p = this.player;
    const base = p.fm.pos.clone().add(p.fm.forward(new THREE.Vector3()).setY(0).normalize().multiplyScalar(9000));
    if (Math.hypot(base.x, base.z) > WORLD * 0.4) base.set(0, 0, 0);
    for (let i = 0; i < count; i++) {
      const pool = AIRCRAFT_IDS.filter(isAircraftLoaded), id = s.enemyAc === 'random' ? pool[Math.floor(Math.random() * pool.length)] : s.enemyAc;
      const e = new Aircraft(this, id, 1);
      const pos = base.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2500, 0, (Math.random() - 0.5) * 2500));
      pos.y = Math.max(this.world.ground(pos.x, pos.z).h + 1500, 2500 + Math.random() * 2500);
      const toP = Math.atan2(p.fm.pos.x - pos.x, -(p.fm.pos.z - pos.z));
      e.spawn(pos, toP, 250, 1);
      e.setGear(false);
      this.aircraft.push(e);
      this.pilots.push(new AIPilot(this, e, this.diff));
    }
    if (this.wave > 1) {
      this.hud.msg(t('DALGA {n}: {c} düşman', { n: this.wave, c: count }), '#ffc14d', 4);
      this._refill(0.5);
    }
  }

  _refill(heal) {
    const p = this.player;
    p.ammo = p.spec.gun.ammo; p.missiles.forEach(m => m.left = m.count); p.flares = p.spec.flares;
    p.hp = Math.min(p.maxHp, p.hp + p.maxHp * heal); p.fm.damageFactor = 0.55 + 0.45 * p.hp / p.maxHp;
  }

  _hint(txt) {
    const h = $('hint'); h.textContent = txt; h.classList.remove('hidden'); h.style.opacity = 1;
    clearTimeout(this._ht); this._ht = setTimeout(() => { h.style.opacity = 0; }, 7000);
  }

  pause() { if (this.state !== 'play') return; this.state = 'pause'; $('pause').classList.remove('hidden'); document.exitPointerLock && document.exitPointerLock(); }
  resume() { this.state = 'play'; $('pause').classList.add('hidden'); this.clock.getDelta(); }

  onKilled(ac, attacker, info) {
    if (ac.isPlayer) {
      this.hud.msg(attacker ? t('{who} seni düşürdü', { who: `${attacker.callsign} (${attacker.spec.name})` }) : t('Kaza: {info}', { info: t(info) }), '#ff4a3d', 6);
      this.missileCam = null; this.killCam = null;
      this.cam.deathT = 0;
      this.net.kill(ac, attacker, info);
      setTimeout(() => this._showDead(attacker, info), 4000);
    } else {
      const who = attacker ? (attacker.isPlayer ? t('Sen') : attacker.callsign) : t('Kaza');
      this.hud.msg(`${who} ➜ ${ac.callsign} (${ac.spec.name}) ${attacker ? t('düşürüldü') : t(info)}`, attacker && attacker.team === 0 ? '#5dff9a' : '#ffc14d', 5);
      const byPlayer = (attacker && attacker.isPlayer) || (!attacker && ac.lastAttacker && ac.lastAttacker.isPlayer);
      if (byPlayer && ac.team !== 0) {
        this.stats.kills++;
        const pts = Math.round((KILL_SCORE[ac.id] || 100) * (this.online ? 1 : DIFF_MUL[this.settings.diff] || 1));
        this.stats.score += pts;
        this._saveBest();
        this.hud.msg(t('+{n} PUAN', { n: pts }), '#7affc1', 2.5);
        this.hitMarker = { t: 0.7, kill: true };
        this.audio.hit(true);
        if (this.settings.killcam === 'on' && !this.warn.missileWarn && this.player.alive && !this.missileCam) {
          const off = this.player.fm.pos.clone().sub(ac.fm.pos).setY(0);
          if (off.lengthSq() < 1) off.set(1, 0, 0);
          off.normalize().multiplyScalar(ac.spec.length * 3.5 + 25).add(new THREE.Vector3(0, 12, 0));
          off.applyAxisAngle(UP, (Math.random() - 0.5) * 1.2);
          this.killCam = { ac, t: 2.2, off };
        }
      }
    }
  }

  _saveBest() {
    if (this.settings.mode === 'online') return;
    if (this.stats.score > this.best) { this.best = this.stats.score; localStorage.setItem('fsim-best', String(this.best)); }
  }

  onPlayerHit(target, missile) {
    if (!target.alive) return;
    this.hitMarker = { t: missile ? 0.45 : 0.18, kill: false };
    if (!this._hitSnd || this.time - this._hitSnd > 0.07) { this.audio.hit(false); this._hitSnd = this.time; }
  }

  onPlayerDamaged(amount) {
    this.fx.dmg = Math.min(1, this.fx.dmg + amount / 25);
    this.cam.imp = Math.min(0.05, this.cam.imp + amount * 0.0012);
    this.audio.damage();
  }

  _onExplosion(pos, scale) {
    const d = pos.distanceTo(this.camera.position);
    this.cam.imp = Math.min(0.06, this.cam.imp + scale * 0.03 * clamp(1 - d / 1200, 0, 1));
  }

  onMissileLaunch(m) {
    if (!m.owner.remote) this.net.missile(m);
    this.audio.missileLaunch(m.owner);
    if (m.target === this.player) this.hud.msg(t('{who} füze attı! ({m})', { who: m.owner.callsign, m: m.spec.name }), '#ff4a3d', 3);
    if (m.owner.isPlayer) this.lastMissile = m;
  }

  _showDead(attacker, info) {
    if (this.state !== 'play' || (this.player && this.player.alive)) return;
    this._saveBest();
    $('deadTitle').textContent = attacker ? t('DÜŞÜRÜLDÜN') : t('KAZA');
    const sec = ((performance.now() - this.stats.start) / 1000) | 0;
    if (this.online) {
      const rows = [...this.net.players.values()].sort((a, b) => b.k - a.k || a.d - b.d)
        .map(p => `${p.pid === this.net.me ? '<b style="color:#7affc1">' : ''}${esc(p.name)} — ${p.k}/${p.d}${p.pid === this.net.me ? '</b>' : ''}`).join('<br>');
      $('stats').innerHTML = `${attacker ? `${esc(attacker.callsign)} — ${attacker.spec.name}` : t(info)}<br><br>${t('Skor tablosu')} (K/D)<br>${rows}`;
      $('dead').classList.remove('hidden');
      document.exitPointerLock && document.exitPointerLock();
      return;
    }
    const rec = this.stats.score > 0 && this.stats.score >= this.best ? ` <b style="color:#7affc1">${t('YENİ REKOR!')}</b>` : '';
    $('stats').innerHTML = `${attacker ? `${attacker.callsign} — ${attacker.spec.name}` : t(info)}<br>${t('Düşürülen')}: <b>${this.stats.kills}</b> · ${t('Dalga')}: ${this.wave} · ${t('Süre')}: ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}<br>${t('Skor')}: <b>${this.stats.score}</b> · ${t('Rekor')}: ${this.best}${rec}`;
    $('dead').classList.remove('hidden');
    document.exitPointerLock && document.exitPointerLock();
  }

  leadPoint(shooter, target) { return gunLeadPoint(shooter, target, new THREE.Vector3()); }

  _bindInput() {
    const k = this.keys;
    addEventListener('keydown', (e) => {
      if (e.code === 'AltLeft' || e.code === 'AltRight') e.preventDefault();
      if (e.repeat) { k[e.code] = true; return; }
      k[e.code] = true;
      if (this.state === 'menu' && e.code === 'Enter') { $('startBtn').click(); return; }
      if (e.code === 'Escape' || e.code === 'KeyP') { if (this.state === 'play') this.pause(); else if (this.state === 'pause') this.resume(); return; }
      if (this.state !== 'play' || !this.player) return;
      const p = this.player;
      switch (e.code) {
        case 'KeyG': if (!p.fm.onGround) { p.setGear(!p.fm.gear, false); this.audio.gear(); this.hud.msg(p.fm.gear ? t('İniş takımı AÇIK') : t('İniş takımı KAPALI')); } break;
        case 'KeyR': p.weapon = (p.weapon + 1) % (p.missiles.length + 1); p.lockT = 0; break;
        case 'Digit1': p.weapon = 0; break;
        case 'Digit2': p.weapon = 1; p.lockT = 0; break;
        case 'Digit3': if (p.missiles.length > 1) { p.weapon = 2; p.lockT = 0; } break;
        case 'Digit4': if (p.missiles.length > 2) { p.weapon = 3; p.lockT = 0; } break;
        case 'KeyT': this._cycleTarget(); break;
        case 'KeyF': this._playerMissile(); break;
        case 'KeyX': p.dropFlares(); break;
        case 'KeyN': this._toggleMissileCam(); break;
        case 'KeyC': this.camMode = (this.camMode + 1) % this.camModes.length; this.camPos = null; this.cam.init = false; this.hud.msg(t('Kamera') + ': ' + t(['Takip', 'Kokpit', 'Serbest yörünge', 'Hedef', 'Geçiş'][this.camMode])); break;
        case 'KeyM': this.mouseAim = !this.mouseAim; this.aimFromAircraft(); this.hud.msg(this.mouseAim ? t('Kontrol: Fare ile nişan') : t('Kontrol: Klavye')); break;
        case 'KeyH': this.hud.visible = !this.hud.visible; break;
      }
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
    });
    addEventListener('keyup', (e) => { k[e.code] = false; if (e.code.startsWith('Alt')) e.preventDefault(); });
    addEventListener('blur', () => { for (const key in k) k[key] = false; this.mouseFire = false; this.midLook = false; });
    const cv = this.renderer.domElement;
    cv.addEventListener('contextmenu', e => e.preventDefault());
    cv.addEventListener('mousedown', (e) => {
      if (this.state !== 'play' || this.mobile) return;
      this.audio.init();
      if (!document.pointerLockElement) { cv.requestPointerLock(); }
      if (e.button === 0) this.mouseFire = true;
      if (e.button === 1) { this.midLook = true; e.preventDefault(); }
      if (e.button === 2) this._playerMissile();
    });
    addEventListener('mouseup', (e) => { if (e.button === 0) this.mouseFire = false; if (e.button === 1) this.midLook = false; });
    addEventListener('mousemove', (e) => {
      if (this.state !== 'play' || !document.pointerLockElement) return;
      const mode = this.camModes[this.camMode];
      const sens = 0.0022 * (mode === 'cockpit' ? 0.7 : 1);
      if (mode === 'orbit') {
        this.orbit.yaw -= e.movementX * 0.004; this.orbit.pitch = clamp(this.orbit.pitch + e.movementY * 0.004, -1.4, 1.4);
      } else if (this._freeLookHeld() || !this.mouseAim) {
        const f = this.cam.free;
        f.yaw = clamp(f.yaw - e.movementX * 0.004, -Math.PI * 0.95, Math.PI * 0.95);
        f.pitch = clamp(f.pitch - e.movementY * 0.004, -1.2, 1.3);
        this._lookT = 0;
      } else {
        this.aimYaw -= e.movementX * sens;
        this.aimPitch = clamp(this.aimPitch - e.movementY * sens, -1.45, 1.45);
      }
    });
    addEventListener('wheel', (e) => {
      if (this.state !== 'play' || !this.player) return;
      if (this.camModes[this.camMode] === 'orbit') this.orbit.dist = clamp(this.orbit.dist * (e.deltaY > 0 ? 1.1 : 0.9), 12, 300);
      else this.player.fm.throttle = clamp(this.player.fm.throttle - Math.sign(e.deltaY) * 0.05, 0, 1.2);
    }, { passive: true });
  }

  _freeLookHeld() { return !!(this.keys.AltLeft || this.keys.AltRight || this.midLook); }

  _toggleMissileCam() {
    if (this.missileCam) { this.missileCam = null; return; }
    const m = this.lastMissile;
    if (m && m.alive) { this.missileCam = { m, t: 0, end: 0, pos: m.p.clone() }; }
    else this.hud.msg(t('Takip edilecek füze yok'), '#ffc14d', 1.5);
  }

  aimFromAircraft() {
    if (!this.player) return;
    const f = this.player.fm.forward(new THREE.Vector3());
    this.aimYaw = Math.atan2(-f.x, -f.z);
    this.aimPitch = Math.asin(clamp(f.y, -1, 1));
  }

  _cycleTarget() {
    const p = this.player;
    const enemies = this.aircraft.filter(a => a.alive && a.team !== p.team);
    if (!enemies.length) { p.target = null; return; }
    const f = p.fm.forward(new THREE.Vector3());
    enemies.sort((a, b) => {
      const sa = a.fm.pos.distanceTo(p.fm.pos) * (2 - f.dot(a.fm.pos.clone().sub(p.fm.pos).normalize()));
      const sb = b.fm.pos.distanceTo(p.fm.pos) * (2 - f.dot(b.fm.pos.clone().sub(p.fm.pos).normalize()));
      return sa - sb;
    });
    const i = enemies.indexOf(p.target);
    p.target = enemies[(i + 1) % enemies.length];
    p.lockT = 0;
    this.hud.msg(t('Hedef: {t}', { t: `${p.target.callsign} (${p.target.spec.name})` }));
  }

  _playerMissile() {
    const p = this.player;
    if (!p || !p.alive) return;
    if (p.weapon === 0) {
      const idx = p.missiles.findIndex(m => m.left > 0 && (!p.target || p.canLock(m.type, p.target)));
      if (idx < 0) return;
      p.weapon = idx + 1; p.lockT = 0;
      this.hud.msg(t('Silah: {w}', { w: p.missiles[idx].name }));
      return;
    }
    if (p.missiles[p.weapon - 1].left <= 0) { this.hud.msg(t('Füze kalmadı'), '#ffc14d'); return; }
    if (p.fireMissile()) this.hud.msg(t('{m} ateşlendi', { m: p.missiles[p.weapon - 1].name }) + (p.locked ? '' : t(' (kilitsiz)')), '#ffc14d', 2);
  }

  _playerControls(dt) {
    const p = this.player, fm = p.fm, k = this.keys;
    const axis = (pos, neg) => (k[pos] ? 1 : 0) - (k[neg] ? 1 : 0);
    let kp = axis('KeyS', 'KeyW') + axis('ArrowDown', 'ArrowUp');
    let kr = axis('KeyD', 'KeyA') + axis('ArrowRight', 'ArrowLeft');
    let ky = axis('KeyE', 'KeyQ');
    if (this.touch) { kp += this.touch.axes.pitch; kr += this.touch.axes.roll; }
    if (this.touchThrottle != null) { fm.throttle = this.touchThrottle; this.touchThrottle = null; }
    const gloc = this.fx.gloc > 0;
    if (gloc) { kp = 0; kr = 0; ky = 0; }
    const ramp = (cur, tgt, rate) => cur + clamp(tgt - cur, -rate * dt, rate * dt);
    this.ctl.pitch = ramp(this.ctl.pitch, clamp(kp, -1, 1), kp === 0 ? 6 : 3);
    this.ctl.roll = ramp(this.ctl.roll, clamp(kr, -1, 1), kr === 0 ? 8 : 5);
    this.ctl.yaw = ramp(this.ctl.yaw, ky, 4);
    fm.input.superManeuver = !!k.KeyV && !gloc;
    fm.input.brake = !!k.KeyB;
    if (k.ShiftLeft || k.ShiftRight) fm.throttle = clamp(fm.throttle + dt * 0.45, 0, 1.2);
    if (k.KeyZ) fm.throttle = clamp(fm.throttle - dt * 0.45, 0, 1.2);
    p.firing = !!(k.Space || this.mouseFire) && !gloc;

    this.aimDir.set(-Math.sin(this.aimYaw) * Math.cos(this.aimPitch), Math.sin(this.aimPitch), -Math.cos(this.aimYaw) * Math.cos(this.aimPitch));
    const manual = Math.abs(kp) + Math.abs(kr) > 0;
    if (gloc) {
      fm.input.pitch = 0; fm.input.roll = 0; fm.input.yaw = 0;
      if (this.mouseAim) this.aimFromAircraft();
    } else if (this.mouseAim && !fm.onGround && !manual) {
      steerToward(fm, this.aimDir, 1, fm.input.superManeuver ? 1 : 0.92);
      fm.input.yaw = clamp(fm.input.yaw + this.ctl.yaw, -1, 1);
    } else {
      fm.input.pitch = this.ctl.pitch; fm.input.roll = this.ctl.roll; fm.input.yaw = this.ctl.yaw;
      if (this.mouseAim && manual) this.aimFromAircraftSoft(dt);
    }
    if (fm.onGround) { fm.input.pitch = this.ctl.pitch; if (this.mouseAim) this.aimFromAircraft(); }
  }

  aimFromAircraftSoft(dt) {
    const f = this.player.fm.forward(new THREE.Vector3());
    const ty = Math.atan2(-f.x, -f.z), tp = Math.asin(clamp(f.y, -1, 1));
    let dy = ty - this.aimYaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    this.aimYaw += dy * Math.min(1, dt * 10); this.aimPitch += (tp - this.aimPitch) * Math.min(1, dt * 10);
  }

  _gEffects(dt) {
    const p = this.player, fx = this.fx;
    if (!p.alive) { fx.black = Math.max(0, fx.black - dt); fx.red = Math.max(0, fx.red - dt); fx.gloc = 0; return; }
    const g = p.fm.nz, tol = 7.3;
    if (fx.gloc > 0) {
      fx.gloc -= dt;
      fx.black = 1.1;
      if (fx.gloc <= 0) { fx.black = 0.9; this.hud.msg(t('Bilinç geri geldi'), '#7affc1', 2); }
    } else {
      if (g > tol) fx.black += (g - tol) * 0.11 * dt;
      else fx.black -= (g < 4 ? 0.32 : 0.12) * dt;
      fx.black = clamp(fx.black, 0, 1.1);
      if (fx.black >= 1) { fx.gloc = 3.5; this.hud.msg(t('G-LOC! Bilinç kaybı'), '#ff4a3d', 3); }
    }
    if (g < -2.2) fx.red += (-2.2 - g) * 0.3 * dt; else fx.red -= 0.4 * dt;
    fx.red = clamp(fx.red, 0, 1);
  }

  _updateCamera(dt) {
    const cam = this.camera, p = this.player, fm = p.fm, C = this.cam;
    let mode = this.camModes[this.camMode];
    const L = p.spec.length;
    const k = (r) => 1 - Math.exp(-r * dt);
    C.t += dt;
    this.cineCam = null;
    let fov = 62;
    let shakeOK = true;

    const freeActive = this._freeLookHeld() || (!this.mouseAim && (this._lookT = (this._lookT || 0) + dt) < 1.2);
    if (!freeActive && !(this._freeLookHeld())) { C.free.yaw *= 1 - k(5); C.free.pitch *= 1 - k(5); }

    if (!p.alive) mode = 'death';
    if (this.missileCam) mode = 'missile';
    else if (this.killCam && this.killCam.ac && p.alive) mode = 'kill';

    if (!C.init) {
      C.dir.copy(this.mouseAim ? this.aimDir : fm.forward(_v1));
      C.off.copy(C.dir).multiplyScalar(-(L * 1.35 + 10)).add(_v1.set(0, L * 0.3 + 2.5, 0));
      C.up.set(0, 1, 0);
      this.camQuat.copy(fm.quat);
      C.init = true;
    }

    if (mode === 'chase') {
      const pUp = fm.up(_v2);
      let baseDir, baseUp;
      if (this.mouseAim) {
        C.dir.lerp(this.aimDir, k(10)).normalize();
        baseDir = C.dir;
        C.up.lerp(_v3.copy(UP).lerp(pUp, 0.14).normalize(), k(4)).normalize();
        baseUp = C.up;
      } else {
        this.camQuat.slerp(fm.quat, k(6));
        baseDir = C.dir.set(0, 0, -1).applyQuaternion(this.camQuat);
        baseUp = C.up.set(0, 1, 0).applyQuaternion(this.camQuat);
      }
      const dir = _v1.copy(baseDir);
      const fAmt = Math.min(1, Math.hypot(C.free.yaw, C.free.pitch) / 0.6);
      if (C.free.yaw || C.free.pitch) {
        dir.applyAxisAngle(baseUp, C.free.yaw);
        const right = _v3.crossVectors(dir, baseUp).normalize();
        dir.applyAxisAngle(right, C.free.pitch);
      }
      const dist = L * 1.3 + 10 + clamp((fm.speed - 200) / 40, 0, 4);
      const h = L * 0.28 + 2.2;
      const want = _v3.copy(dir).multiplyScalar(-dist).addScaledVector(baseUp, h);
      want.addScaledVector(pUp, -clamp(fm.nz - 1, -3, 9) * L * 0.028);
      const acc = C.lastSpeed !== undefined ? (fm.speed - C.lastSpeed) / Math.max(dt, 1e-3) : 0;
      C.lastSpeed = fm.speed;
      C.acc = (C.acc || 0) + (clamp(acc, -40, 40) - (C.acc || 0)) * k(3);
      want.addScaledVector(dir, -C.acc * 0.06);
      C.off.lerp(want, k(this.mouseAim ? 8 : 10));
      cam.position.copy(fm.pos).add(C.off);
      cam.up.copy(baseUp);
      const look = _v2.copy(fm.pos).addScaledVector(dir, 300 * (1 - fAmt)).addScaledVector(baseUp, L * 0.22 * (1 - fAmt));
      cam.lookAt(look);
      fov = 62 + clamp((fm.speed - 250) / 30, 0, 8) + (fm.ab ? 2 : 0);
    } else if (mode === 'cockpit') {
      const c = p.visual.obj.userData.eye || p.spec.cockpit;
      const hy = -clamp(fm.nz - 1, -2, 9) * 0.014, hx = clamp(fm.beta || 0, -0.2, 0.2) * 0.3;
      C.head.x += (hx - C.head.x) * k(6); C.head.y += (hy - C.head.y) * k(8);
      cam.position.set(c[0] + C.head.x, c[1] + C.head.y, c[2]).applyQuaternion(fm.quat).add(fm.pos);
      if (this.mouseAim && !(C.free.yaw || C.free.pitch)) {
        C.dir.lerp(this.aimDir, k(14)).normalize();
        cam.up.set(0, 1, 0).applyQuaternion(fm.quat);
        cam.lookAt(_v1.copy(cam.position).addScaledVector(C.dir, 100));
      } else {
        cam.quaternion.copy(fm.quat);
        cam.rotateY(C.free.yaw); cam.rotateX(C.free.pitch);
        C.dir.copy(fm.forward(_v1));
      }
      fov = 74;
    } else if (mode === 'orbit') {
      const o = this.orbit;
      const off = _v1.set(Math.sin(o.yaw) * Math.cos(o.pitch), Math.sin(o.pitch), Math.cos(o.yaw) * Math.cos(o.pitch)).multiplyScalar(o.dist);
      cam.position.copy(fm.pos).add(off); cam.up.set(0, 1, 0); cam.lookAt(fm.pos);
    } else if (mode === 'target') {
      const t = p.target && p.target.alive ? p.target : null;
      if (t) {
        const dir = _v1.copy(t.fm.pos).sub(fm.pos).normalize();
        C.dir.lerp(dir, k(6)).normalize();
        const want = _v2.copy(C.dir).multiplyScalar(-(L * 1.6 + 12)).add(_v3.set(0, L * 0.35 + 3, 0));
        C.off.lerp(want, k(8));
        cam.position.copy(fm.pos).add(C.off);
        cam.up.set(0, 1, 0);
        cam.lookAt(t.fm.pos);
      } else { this.camMode = 0; }
    } else if (mode === 'flyby') {
      if (!this.camPos || this.camPos.distanceTo(fm.pos) > 900) {
        this.camPos = fm.pos.clone().addScaledVector(fm.vel, 3.5).add(new THREE.Vector3((Math.random() - 0.5) * 60, 10 + Math.random() * 20, (Math.random() - 0.5) * 60));
        const gh = this.world.ground(this.camPos.x, this.camPos.z).h;
        this.camPos.y = Math.max(this.camPos.y, gh + 3);
      }
      cam.position.copy(this.camPos); cam.up.set(0, 1, 0); cam.lookAt(fm.pos);
      fov = clamp(2400 / (this.camPos.distanceTo(fm.pos) + 10), 8, 60);
      shakeOK = false;
    } else if (mode === 'death') {
      C.deathT = (C.deathT || 0) + dt;
      const a = C.deathT * 0.22 + 0.5;
      const d = L * 2.5 + 40 + C.deathT * 3;
      cam.position.set(fm.pos.x + Math.cos(a) * d, fm.pos.y + 14 + C.deathT * 1.5, fm.pos.z + Math.sin(a) * d);
      cam.up.set(0, 1, 0); cam.lookAt(fm.pos);
      this.cineCam = t('İMHA');
      fov = 55;
    } else if (mode === 'missile') {
      const mc = this.missileCam, m = mc.m;
      if (m.alive) {
        mc.pos.copy(m.p);
        const tgt = m.target && !m.target.decoy && m.target.alive ? m.target.fm.pos : null;
        const behind = _v1.copy(m.dir).multiplyScalar(-14).add(_v2.set(0, 2.5, 0));
        cam.position.copy(m.p).add(behind);
        cam.up.set(0, 1, 0);
        cam.lookAt(tgt ? _v3.copy(tgt) : _v3.copy(m.p).addScaledVector(m.dir, 200));
        this.cineCam = `${t('FÜZE KAMERASI')} · ${m.spec.name}${tgt ? ` · ${(m.p.distanceTo(tgt) / 1000).toFixed(1)} km` : ''}`;
      } else {
        mc.end += dt;
        cam.lookAt(mc.pos);
        this.cineCam = t('FÜZE KAMERASI');
        if (mc.end > 1.6) { this.missileCam = null; C.init = false; }
      }
      fov = 55;
    } else if (mode === 'kill') {
      const kc = this.killCam, ka = kc.ac;
      cam.position.copy(ka.fm.pos).add(kc.off);
      cam.up.set(0, 1, 0); cam.lookAt(ka.fm.pos);
      this.cineCam = `${t('DÜŞÜRÜLDÜ')} · ${ka.callsign} (${ka.spec.name})`;
      fov = 50;
      shakeOK = false;
    }
    const gh = this.world.ground(cam.position.x, cam.position.z).h;
    if (cam.position.y < gh + 1.5) { cam.position.y = gh + 1.5; if (mode === 'chase') C.off.y = cam.position.y - fm.pos.y; }
    if (shakeOK) {
      const base = p.alive ? Math.max(0, (fm.nz - 5.5) * 0.0011) + (fm.ab ? 0.0005 : 0) + (fm.mach > 0.95 && fm.mach < 1.05 ? 0.0018 : 0)
        + (p.firing && p.ammo > 0 ? (p.spec.gun.caliber > 25 ? 0.0028 : 0.0016) : 0) + (fm.stalled ? 0.0015 : 0) + (fm.onGround ? Math.min(0.0012, fm.speed * 0.00001) : 0) : 0;
      C.imp *= Math.exp(-3.5 * dt);
      const a = (base + C.imp) * (mode === 'cockpit' ? 1.3 : 1);
      if (a > 1e-5) {
        const t = C.t;
        cam.rotateX(a * (Math.sin(t * 43.1) * 0.6 + Math.sin(t * 71.7 + 1.3) * 0.4));
        cam.rotateY(a * (Math.sin(t * 37.3 + 2.1) * 0.6 + Math.sin(t * 59.9 + 0.4) * 0.4));
        cam.rotateZ(a * 0.5 * Math.sin(t * 29.3 + 0.7));
      }
    }
    if (Math.abs(cam.fov - fov) > 0.05) { cam.fov += (fov - cam.fov) * k(4); cam.updateProjectionMatrix(); }
    p.visual.flames.forEach(f => f.visible = mode !== 'cockpit');
  }

  _menuCamera(dt) {
    this.showT = (this.showT || 0) + dt;
    const v = this.show;
    if (!v) return;
    const c = v.obj.position;
    const a = this.showT * 0.12 + 0.8;
    const L = AIRCRAFT[this.settings.ac].length;
    this.camera.position.set(c.x + Math.cos(a) * L * 1.25, c.y + L * 0.18, c.z + Math.sin(a) * L * 1.25);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(c.x - L * 0.25, c.y + 0.5, c.z + L * 0.1);
    if (this.camera.fov !== 50) { this.camera.fov = 50; this.camera.updateProjectionMatrix(); }
    v.update({ engine: 0.3, input: { pitch: Math.sin(this.showT * 0.8) * 0.5, roll: Math.sin(this.showT * 0.6), yaw: Math.sin(this.showT * 0.5) * 0.5 }, alpha: 0, gear: true, tvDeflect: { p: 0 } }, this.showT);
  }

  _updateGrade(dt) {
    const u = this.grade.uniforms, fx = this.fx, cam = this.camera;
    u.uTime.value = this.time; u.uAspect.value = innerWidth / innerHeight;
    this._sunF = (this._sunF || 0) + 1;
    if (this._sunF % 5 === 0) fx.sunOcc = this.world.sunVisibility(cam.position);
    const sp = _v1.copy(cam.position).addScaledVector(this.world.sunDir, 10000).project(cam);
    let vis = 0;
    if (sp.z < 1) {
      vis = 1 - smooth(0.85, 1.35, Math.max(Math.abs(sp.x), Math.abs(sp.y)));
      u.uSun.value.set(sp.x * 0.5 + 0.5, sp.y * 0.5 + 0.5);
    }
    fx.sunVis += (vis * fx.sunOcc - fx.sunVis) * (1 - Math.exp(-8 * dt));
    u.uSunVis.value = fx.sunVis * (this.state === 'menu' ? 0.6 : 1);
    u.uBlack.value = this.state === 'play' ? smooth(0.2, 1.0, fx.black) : 0;
    u.uRed.value = this.state === 'play' ? smooth(0.2, 1.0, fx.red) : 0;
    fx.dmg = Math.max(0, fx.dmg - dt * 1.5);
    const ho = (1 - u.uBlack.value * 0.85) * (1 - u.uRed.value * 0.6);
    if (Math.abs(ho - (this._hudO ?? 1)) > 0.01) { this._hudO = ho; $('hud').style.opacity = ho.toFixed(2); }
    u.uDmg.value = fx.dmg;
  }

  _updateRearm(dt) {
    const p = this.player, fm = p.fm;
    const atBase = Math.abs(fm.pos.x - RUNWAY.x) < RUNWAY.len / 2 + 300 && Math.abs(fm.pos.z - RUNWAY.z) < 520;
    if (p.alive && fm.onGround && fm.speed < 2 && atBase && fm.throttle < 0.5) {
      const need = p.hp < p.maxHp || p.ammo < p.spec.gun.ammo || p.flares < p.spec.flares || p.missiles.some(m => m.left < m.count);
      if (!need && !this.rearmDone) { this.rearm = 0; return; }
      if (!this.rearmDone) {
        this.rearm = Math.min(1, this.rearm + dt / 6);
        if (this.rearm >= 1) { this._refill(1); this.rearmDone = true; this.hud.msg(t('İkmal ve onarım tamamlandı'), '#7affc1', 3); setTimeout(() => { this.rearm = 0; }, 2000); }
      }
    } else { this.rearm = 0; this.rearmDone = false; }
  }

  loop() {
    const rdt = Math.min(0.05, this.clock.getDelta());
    if (this.touch) this.touch.update();
    this.time += rdt;
    if (this.state === 'menu') {
      this._menuCamera(rdt);
      this.world.update(rdt, this.camera, this.show ? this.show.obj.position : null);
      this.effects.update(rdt);
      this.hud.draw(this, rdt);
      this.audio.update(rdt, null);
    } else if (this.state === 'play') {
      this._step(rdt);
    } else if (this.state === 'pause' && this.online) {
      this._step(rdt);
    } else if (this.state === 'pause') {
      this.hud.draw(this, 0);
      this.audio.update(rdt, null, { paused: true });
    }
    if (this.state !== 'loading') { this._updateGrade(this.state === 'pause' ? 0 : rdt); this._renderHaze(); this.composer.render(); }
  }

  _step(rdt) {
    if (this.killCam) {
      this.killCam.t -= rdt;
      if (this.killCam.t <= 0 || !this.player.alive || this.warn.missileWarn) { this.killCam = null; this.cam.init = false; }
    }
    const tgtScale = this.killCam && !this.online ? 0.3 : 1;
    this.timeScale += (tgtScale - this.timeScale) * (1 - Math.exp(-(tgtScale < this.timeScale ? 12 : 4) * rdt));
    const dt = rdt * this.timeScale;
    const p = this.player;
    if (p.alive && this.state === 'play') this._playerControls(dt);
    else { p.firing = false; if (p.alive) { p.fm.input.pitch = 0; p.fm.input.roll = 0; p.fm.input.yaw = 0; } }
    for (const pi of this.pilots) pi.update(dt);
    for (const a of this.aircraft) a.update(dt);
    for (let i = 0; i < this.aircraft.length; i++) for (let j = i + 1; j < this.aircraft.length; j++) {
      const a = this.aircraft[i], b = this.aircraft[j];
      if (!a.alive || !b.alive) continue;
      if (a.fm.pos.distanceTo(b.fm.pos) < (a.radius + b.radius) * 0.55) { a.damage(999, null); b.damage(999, null); }
    }
    this.weapons.update(dt);
    this.net.update(rdt);
    this.effects.update(dt);
    this._updateABLight();
    this._gEffects(dt);
    this._updateRearm(dt);
    const fm = p.fm;
    let mw = false, lw = false;
    for (const m of this.weapons.missiles) if (m.target === p && m.p.distanceTo(fm.pos) < 12000) mw = true;
    for (const a of this.aircraft) if (a.alive && a.team !== p.team && a.target === p && a.locked) lw = true;
    let pullUp = false;
    if (p.alive && !fm.onGround && !fm.gear) {
      const t = Math.max(3, fm.speed / 80);
      const f = fm.pos.clone().addScaledVector(fm.vel, t);
      pullUp = f.y < this.world.ground(f.x, f.z).h + 50 && fm.vel.y < -5;
    }
    this.warn = { missileWarn: mw, lockWarn: lw, pullUp, stall: p.alive && fm.stalled && fm.speed < 120, paused: false, cockpit: this.camModes[this.camMode] === 'cockpit' };
    if (p.alive && (!p.target || !p.target.alive)) {
      const en = this.aircraft.filter(a => a.alive && a.team !== p.team);
      if (en.length && (this.settings.mode === 'dogfight' || this.online)) { p.target = null; this._cycleTarget(); }
    }
    if (this.settings.mode === 'dogfight' && p.alive && !this.waveEnding && !this.aircraft.some(a => a.team !== p.team && (a.alive || a.dying))) {
      this.waveEnding = true;
      const bonus = Math.round(200 * this.wave * (DIFF_MUL[this.settings.diff] || 1));
      this.stats.score += bonus; this._saveBest();
      this.hud.msg(t('DALGA {n} TAMAMLANDI  +{b}', { n: this.wave, b: bonus }), '#5dff9a', 4);
      setTimeout(() => {
        this.waveEnding = false;
        if (this.state !== 'play' && this.state !== 'pause') return;
        if (!this.player || !this.player.alive) return;
        this.aircraft = this.aircraft.filter(a => { if (a.removed && !a.isPlayer) { a.dispose(); return false; } return true; });
        this.pilots = this.pilots.filter(pp => this.aircraft.includes(pp.ac));
        this._spawnWave();
      }, 5000);
    }
    this._updateCamera(rdt);
    this.world.update(dt, this.camera, p.fm.pos);
    this.audio.update(rdt, p, this.warn, this.aircraft);
    this.hud.draw(this, rdt);
  }
}

const game = new Game();
window.game = game;
game.init().catch(e => { console.error(e); $('loadtxt').textContent = t('Hata: {msg}', { msg: e.message }); });
