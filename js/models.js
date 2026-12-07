import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as skClone } from 'three/addons/utils/SkeletonUtils.js';
import { AIRCRAFT } from './data.js';

const loader = new GLTFLoader();
const cache = {};
const clips = {};
const GEAR_TIME = 2.6;

const F22_SURFACES = {
  Aileron_D_16: ['z', 'le'], Aileron_G_17: ['z', 'le'],
  Elevator_D_19: ['z', 'c'], Elevator_G_20: ['z', 'c'],
  Flap_D_21: ['z', 'le'], Flap_G_22: ['z', 'le'],
  Rudder_1_41: ['y', 'c'], Rudder_2_42: ['y', 'c'],
};

const pending = {};
let texMax = 0;
export function setTexMax(n) { texMax = n; }
const TEX_KEYS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap'];
function shrinkTex(t, done) {
  if (!t || !t.image || done.has(t.source)) return;
  done.add(t.source);
  const im = t.image, w = im.width, h = im.height;
  if (!w || Math.max(w, h) <= texMax) return;
  const k = texMax / Math.max(w, h), cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(w * k)); cv.height = Math.max(1, Math.round(h * k));
  cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
  t.image = cv; t.needsUpdate = true;
  if (im.close) im.close();
}
export function loadAircraft(id) {
  if (!pending[id]) pending[id] = loader.loadAsync(AIRCRAFT[id].file).then(g => {
    clips[id] = g.animations && g.animations[0];
    cache[id] = prepare(id, g.scene, clips[id]);
    return cache[id];
  });
  return pending[id];
}

export function isAircraftLoaded(id) { return !!cache[id]; }

function prepare(id, root, clip) {
  const spec = AIRCRAFT[id], src = spec.src;
  if (src && src.gear === 'anim' && clip) {
    const mx = new THREE.AnimationMixer(root);
    mx.clipAction(clip).play();
    mx.setTime(src.gearAnim);
  }
  if (src && src.gear === 'proc') buildGear(root, src.gearLegs);
  root.updateMatrixWorld(true);
  if (src && src.gear === 'fold') foldGear(root, src.gearLegs);
  if (src && src.swing) splitSwing(root, src.swing);
  if (id === 'f22') {
    const nodes = [];
    root.traverse(o => { if (F22_SURFACES[o.name]) nodes.push(o); });
    for (const n of nodes) {
      const [axis, hinge] = F22_SURFACES[n.name];
      const bb = new THREE.Box3().setFromObject(n);
      const c = bb.getCenter(new THREE.Vector3());
      const pivot = new THREE.Object3D();
      pivot.name = 'pivot_' + n.name;
      pivot.position.set(hinge === 'le' ? bb.max.x - 0.05 : c.x, c.y, c.z);
      pivot.userData.axis = axis;
      root.add(pivot);
      pivot.updateMatrixWorld(true);
      pivot.attach(n);
    }
  }
  const shrunk = new Set();
  root.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = true; o.receiveShadow = true;
    const m = o.material;
    if (texMax) for (const mm of [].concat(m)) for (const k of TEX_KEYS) shrinkTex(mm[k], shrunk);
    if (o.isSkinnedMesh) o.frustumCulled = false;
    if (src) {
      if (m.map) m.map.anisotropy = 8;
      if (m.transparent) { m.depthWrite = false; o.castShadow = false; }
      if (src.glass && src.glass.includes(o.name)) { m.roughness = 0.05; m.envMapIntensity = 1.5; }
      return;
    }
    if (m.transparent || /glass|vitre|window|canopy/i.test(m.name + o.name + (o.parent && o.parent.name))) {
      m.transparent = true; m.depthWrite = false;
      if (m.opacity > 0.6) m.opacity = 0.35;
      m.roughness = 0.05; m.metalness = 0.2;
      m.envMapIntensity = 1.5;
      o.castShadow = false;
    }
    if (m.map) m.map.anisotropy = 8;
    if (/hud/i.test(m.name)) { m.transparent = true; m.opacity = 0.25; }
  });

  const wrap = new THREE.Group();
  const inner = new THREE.Group();
  inner.add(root);
  inner.rotation.y = src && src.nose === 'z' ? Math.PI : src && src.nose === '-x' ? -Math.PI / 2 : Math.PI / 2;
  wrap.add(inner);
  wrap.updateMatrixWorld(true);
  const bb = new THREE.Box3().setFromObject(wrap);
  const size = bb.getSize(new THREE.Vector3());
  const sc = spec.length / size.z;
  inner.scale.setScalar(sc);
  wrap.updateMatrixWorld(true);
  const bb2 = new THREE.Box3().setFromObject(wrap);
  const c = bb2.getCenter(new THREE.Vector3());
  inner.position.sub(c);
  wrap.updateMatrixWorld(true);
  const bb3 = new THREE.Box3().setFromObject(wrap);
  wrap.userData.bbox = bb3;
  let ck = null;
  wrap.traverse(o => { if (!ck && /cockpi/i.test(o.name)) ck = o; });
  if (ck) {
    const cb = new THREE.Box3().setFromObject(ck);
    const cc = cb.getCenter(new THREE.Vector3()), cs = cb.getSize(new THREE.Vector3());
    wrap.userData.eye = [cc.x, cb.min.y + cs.y * 0.7, cc.z + cs.z * 0.12];
  }
  if (src) {
    const tp = p => root.localToWorld(new THREE.Vector3(...p)).toArray().map(v => +v.toFixed(3));
    spec.nozzles = src.nozzles.map(tp);
    spec.nozzleR = src.nozzleR * sc;
    spec.wingtips = src.wingtips.map(tp).sort((a, b) => a[0] - b[0]);
    spec.cockpit = wrap.userData.eye = tp(src.eye);
  }
  wrap.userData.radius = bb3.getSize(new THREE.Vector3()).length() * 0.32;
  return wrap;
}

function foldGear(root, legs) {
  const byName = {};
  root.traverse(o => { if (o.isMesh) byName[o.name] = o; });
  for (const L of legs) {
    const g = new THREE.Object3D();
    g.name = 'gearLeg_' + L.name;
    g.userData.retract = L.retract; g.userData.axis = L.axis || 'x';
    g.position.set(...L.top);
    root.add(g); g.updateMatrixWorld(true);
    for (const n of L.meshes) if (byName[n]) g.attach(byName[n]);
  }
}

// Kanat bölgesindeki üçgenleri sol/sağ menteşe pivotlarına taşır (değişken kanat açısı)
function splitSwing(root, sw) {
  const sides = [1, -1].map(sd => {
    const p = new THREE.Object3D();
    p.name = sd > 0 ? 'swing_R' : 'swing_L';
    p.userData.side = sd;
    p.position.set(sw.pivot[0], sw.pivot[1], sw.pivot[2] * sd);
    root.add(p); p.updateMatrixWorld(true);
    return p;
  });
  const meshes = [];
  root.traverse(o => { if (o.isMesh && !o.isSkinnedMesh) meshes.push(o); });
  const v = new THREE.Vector3();
  const inWing = (x, y, z) => Math.abs(z) > sw.zMin && x > sw.x[0] && x < sw.x[1] && y > sw.y[0] && y < sw.y[1];
  for (const m of meshes) {
    const geo = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry;
    const pos = geo.attributes.position, tris = pos.count / 3;
    const which = new Int8Array(tris);
    let any = false;
    for (let t = 0; t < tris; t++) {
      let cx = 0, cy = 0, cz = 0;
      for (let k = 0; k < 3; k++) { v.fromBufferAttribute(pos, t * 3 + k).applyMatrix4(m.matrixWorld); cx += v.x; cy += v.y; cz += v.z; }
      if (inWing(cx / 3, cy / 3, cz / 3)) { which[t] = cz > 0 ? 1 : 2; any = true; }
    }
    if (!any) continue;
    const sub = (b) => {
      let n = 0; for (let t = 0; t < tris; t++) if (which[t] === b) n++;
      if (!n) return null;
      const g = new THREE.BufferGeometry();
      for (const [name, attr] of Object.entries(geo.attributes)) {
        const isz = attr.itemSize, srcA = attr.array, dst = new srcA.constructor(n * 3 * isz);
        let k = 0;
        for (let t = 0; t < tris; t++) if (which[t] === b) { dst.set(srcA.subarray(t * 3 * isz, (t + 1) * 3 * isz), k); k += 3 * isz; }
        g.setAttribute(name, new THREE.BufferAttribute(dst, isz, attr.normalized));
      }
      return g;
    };
    for (const b of [1, 2]) {
      const g = sub(b);
      if (!g) continue;
      const wm = new THREE.Mesh(g, m.material);
      wm.name = m.name + '_swing' + b;
      m.matrixWorld.decompose(wm.position, wm.quaternion, wm.scale);
      sides[b - 1].attach(wm);
    }
    const rest = sub(0);
    if (rest) m.geometry = rest; else m.visible = false;
  }
}

function buildGear(root, legs) {
  const strutM = new THREE.MeshStandardMaterial({ color: 0xc9ccd0, metalness: 0.6, roughness: 0.4 });
  const tireM = new THREE.MeshStandardMaterial({ color: 0x1b1b1d, roughness: 0.9 });
  const hubM = new THREE.MeshStandardMaterial({ color: 0x9a9ea4, metalness: 0.7, roughness: 0.35 });
  const up = new THREE.Vector3(0, 1, 0);
  for (const L of legs) {
    const g = new THREE.Group();
    g.name = 'gearLeg_' + L.name;
    g.userData.retract = L.retract;
    g.position.set(...L.top);
    const axle = new THREE.Vector3(...L.axle).sub(g.position);
    const len = axle.length();
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(L.strutR, L.strutR * 1.15, len, 10), strutM);
    strut.position.copy(axle).multiplyScalar(0.5);
    strut.quaternion.setFromUnitVectors(up, axle.clone().normalize().negate());
    g.add(strut);
    for (const dx of L.wheels) {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(L.wheelR, L.wheelR, L.wheelW, 20).rotateZ(Math.PI / 2), tireM);
      w.position.copy(axle).x += dx;
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(L.wheelR * 0.55, L.wheelR * 0.55, L.wheelW * 1.04, 14).rotateZ(Math.PI / 2), hubM);
      hub.position.copy(w.position);
      g.add(w, hub);
    }
    g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    root.add(g);
  }
}

const flameVert = `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vO; varying vec3 vCam;
void main(){
  vO = position;
  vCam = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
#include <logdepthbuf_vertex>
}`;
const flameFrag = `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform float uPower, uAB, uTime, uLen, uR, uIgn, uNight;
varying vec3 vO; varying vec3 vCam;
float hh(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec3 flame(vec3 p){
  float y = p.y, r = length(p.xz);
  float L = uR * mix(4.5, 12.5, uAB) * (1.0 + 0.35 * uIgn);
  float t = y / L;
  if (t > 1.0 || y < 0.0) return vec3(0.0);
  float ang = atan(p.z, p.x);
  float turb = 1.0 + 0.12 * sin(y * 2.6 / uR - uTime * 55.0 + ang * 3.0) + 0.08 * sin(y * 5.3 / uR - uTime * 83.0 - ang * 5.0);
  float rad = uR * (1.0 - 0.45 * t) * (1.0 + 0.3 * uIgn);
  float core = smoothstep(rad, rad * 0.15, r * turb);
  float fall = pow(1.0 - t, 1.4);
  float sp = uR * 2.3, y0 = y - uR * 1.1;
  float dk = mod(y0, sp) - sp * 0.5, k = floor(y0 / sp);
  float dia = exp(-dk * dk / (uR * uR * 0.05)) * smoothstep(rad * 0.75, 0.0, r) * step(0.0, y0 + sp * 0.5) * exp(-k * 0.45);
  float inner = smoothstep(rad * 0.55, 0.0, r) * smoothstep(uR * 2.5, 0.0, y);
  vec3 cAB = mix(vec3(1.0, 0.32, 0.06), vec3(1.0, 0.72, 0.42), fall * fall);
  vec3 cDry = mix(vec3(0.35, 0.18, 0.55), vec3(0.45, 0.55, 1.0), fall);
  vec3 e = mix(cDry * (0.12 + 0.6 * uNight), cAB * (0.7 + 1.3 * uAB), uAB) * core * fall;
  e += vec3(1.0, 0.86, 0.66) * dia * uAB * 3.2;
  e += cAB * smoothstep(rad * 1.35, rad * 0.5, r * turb) * fall * uAB * 0.15;
  e += vec3(1.0, 0.55, 0.25) * inner * (0.3 + 1.0 * uAB);
  return e * uPower * (1.0 + uIgn * 1.5) * 0.6 / uR;
}
void main(){
  #include <logdepthbuf_fragment>
  vec3 ro = vCam, rd = normalize(vO - vCam);
  float Rb = uR * 1.35;
  float a = dot(rd.xz, rd.xz), b = dot(ro.xz, rd.xz), c = dot(ro.xz, ro.xz) - Rb * Rb;
  float t0, t1;
  if (a < 1e-6) { if (c > 0.0) discard; t0 = -1e5; t1 = 1e5; }
  else { float h = b * b - a * c; if (h < 0.0) discard; h = sqrt(h); t0 = (-b - h) / a; t1 = (-b + h) / a; }
  if (abs(rd.y) > 1e-5) { float ya = -ro.y / rd.y, yb = (uLen - ro.y) / rd.y; t0 = max(t0, min(ya, yb)); t1 = min(t1, max(ya, yb)); }
  t0 = max(t0, 0.0);
  if (t1 <= t0) discard;
  const int N = 16;
  float dt = (t1 - t0) / float(N);
  float j = hh(gl_FragCoord.xy + fract(uTime) * 61.0);
  vec3 acc = vec3(0.0);
  for (int i = 0; i < N; i++) acc += flame(ro + rd * (t0 + (float(i) + j) * dt)) * dt;
  if (max(acc.r, max(acc.g, acc.b)) < 0.002) discard;
  gl_FragColor = vec4(acc, 1.0);
}`;

const hazeVert = `
#include <common>
#include <logdepthbuf_pars_vertex>
uniform float uR, uHazeLen;
varying vec2 vUv; varying float vDist;
void main(){
  vUv = vec2(position.x, position.y);
  vec3 base = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec3 A = normalize((modelMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz);
  vec3 V = normalize(cameraPosition - base);
  vec3 S = cross(A, V);
  S = length(S) < 1e-3 ? vec3(1.0, 0.0, 0.0) : normalize(S);
  float y = position.y;
  float w = uR * (1.1 + 2.2 * y);
  vec3 wp = base + A * (y * uHazeLen) + S * (position.x * 2.0 * w);
  vec4 mv = viewMatrix * vec4(wp, 1.0);
  vDist = -mv.z;
  gl_Position = projectionMatrix * mv;
#include <logdepthbuf_vertex>
}`;
const hazeFrag = `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform float uHeat, uTime;
varying vec2 vUv; varying float vDist;
float hh(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hh(i), hh(i + vec2(1, 0)), f.x), mix(hh(i + vec2(0, 1)), hh(i + vec2(1, 1)), f.x), f.y); }
void main(){
  #include <logdepthbuf_fragment>
  float x = vUv.x, y = vUv.y;
  vec2 q = vec2(x * 5.0, y * 14.0 - uTime * 9.0);
  vec2 n = vec2(vn(q), vn(q + vec2(7.3, 2.1))) - 0.5;
  n += (vec2(vn(q * 2.3 + 3.0), vn(q * 2.3 + 9.0)) - 0.5) * 0.5;
  float fade = pow(1.0 - abs(x * 2.0), 2.0) * smoothstep(0.0, 0.06, y) * pow(1.0 - y, 1.6);
  float s = uHeat * fade * 0.009 * clamp(25.0 / max(vDist, 1.0), 0.0, 1.0);
  gl_FragColor = vec4(n * s, 0.0, 1.0);
}`;

export function createAircraftVisual(id) {
  const spec = AIRCRAFT[id];
  const src = cache[id];
  const obj = skClone(src);
  obj.userData.bbox = src.userData.bbox.clone();
  obj.userData.radius = src.userData.radius;
  obj.userData.eye = src.userData.eye;
  obj.traverse(o => { if (o.isMesh) o.material = o.material.clone(); });

  const surfaces = {};
  obj.traverse(o => { if (o.name.startsWith('pivot_')) surfaces[o.name.slice(6)] = o; });
  const gearOn = [], gearOff = [], legs = [], swing = [];
  obj.traverse(o => { if (o.name === 'swing_R' || o.name === 'swing_L') swing.push(o); });
  obj.traverse(o => {
    if (/landingOn/i.test(o.name)) gearOn.push(o);
    if (/landingOff/i.test(o.name)) gearOff.push(o);
    if (o.name.startsWith('gearLeg_')) legs.push(o);
  });
  let mixer = null;
  if (spec.src && spec.src.gear === 'anim' && clips[id]) {
    mixer = new THREE.AnimationMixer(obj);
    mixer.clipAction(clips[id]).play();
  }
  const applyGear = (g) => {
    if (mixer) mixer.setTime(g * spec.src.gearAnim);
    for (const l of legs) { l.rotation[l.userData.axis || 'x'] = (1 - g) * l.userData.retract; l.visible = g > 0.04; }
  };

  obj.traverse(o => { if (o.isMesh) o.layers.enable(1); });

  const flames = [], hazes = [];
  const uniforms = { uPower: { value: 0 }, uAB: { value: 0 }, uTime: { value: 0 }, uLen: { value: 1 }, uR: { value: spec.nozzleR }, uIgn: { value: 0 }, uNight: { value: flameNight } };
  const fmat = new THREE.ShaderMaterial({
    uniforms, vertexShader: flameVert, fragmentShader: flameFrag,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.BackSide,
  });
  const len = spec.nozzleR * 17;
  uniforms.uLen.value = len;
  const hUni = { uR: { value: spec.nozzleR }, uHazeLen: { value: spec.nozzleR * 22 }, uHeat: { value: 0 }, uTime: uniforms.uTime };
  const hmat = new THREE.ShaderMaterial({
    uniforms: hUni, vertexShader: hazeVert, fragmentShader: hazeFrag,
    transparent: true, depthWrite: false, depthTest: true,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendEquation: THREE.AddEquation,
  });
  const hazeGeo = new THREE.PlaneGeometry(1, 1, 1, 8).translate(0, 0.5, 0);
  const diskTex = nozzleTexture();
  for (const n of spec.nozzles) {
    const geo = new THREE.CylinderGeometry(spec.nozzleR * 1.35, spec.nozzleR * 1.35, len, 16, 1, false).translate(0, len / 2, 0);
    const m = new THREE.Mesh(geo, fmat);
    m.rotation.x = Math.PI / 2;
    m.position.set(n[0], n[1], n[2] - spec.nozzleR * 0.15);
    m.frustumCulled = false;
    m.renderOrder = 3;
    obj.add(m);
    flames.push(m);
    const disk = new THREE.Mesh(new THREE.CircleGeometry(spec.nozzleR * 0.92, 24), new THREE.MeshBasicMaterial({ map: diskTex, color: new THREE.Color(5, 2, 0.7), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    disk.position.set(n[0], n[1], n[2] - 0.05);
    obj.add(disk);
    flames.push(disk);
    const hz = new THREE.Mesh(hazeGeo, hmat);
    hz.position.set(n[0], n[1], n[2] + spec.nozzleR * 0.3);
    hz.layers.set(2);
    hz.frustumCulled = false;
    obj.add(hz);
    hazes.push(hz);
  }

  const navs = [];
  const mkNav = (p, c) => {
    const s = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), new THREE.MeshBasicMaterial({ color: c }));
    s.position.set(...p); obj.add(s); navs.push(s);
  };
  mkNav(spec.wingtips[0], new THREE.Color(4, 0.2, 0.2));
  mkNav(spec.wingtips[1], new THREE.Color(0.2, 4, 0.4));
  const sw = spec.src && spec.src.swing;
  let tips = null;
  if (swing.length) {
    obj.updateMatrixWorld(true);
    for (const n of navs) swing.find(p => p.userData.side === (n.position.x * sw.navSign > 0 ? 1 : -1)).attach(n);
    tips = [new THREE.Vector3(), new THREE.Vector3()];
  }
  const applySweep = (k) => {
    const ang = (sw.min + (sw.max - sw.min) * k - sw.model) * Math.PI / 180;
    for (const p of swing) p.rotation.y = ang * p.userData.side * sw.dir;
    if (tips) {
      obj.updateMatrixWorld(true);
      const inv = new THREE.Matrix4().copy(obj.matrixWorld).invert();
      navs.forEach((n, i) => n.getWorldPosition(tips[i]).applyMatrix4(inv));
    }
  };

  return {
    obj, flames, hazes, uniforms, surfaces, navs,
    gearT: 1, gearTarget: 1, sweep: -1,
    get tips() { return tips ? tips.map(t => t.toArray()) : spec.wingtips; },
    setSweep(k) { if (swing.length && k !== this.sweep) { this.sweep = k; applySweep(k); } },
    setGear(down, instant = true) {
      gearOn.forEach(o => o.visible = down); gearOff.forEach(o => o.visible = !down);
      this.gearTarget = down ? 1 : 0;
      if (instant && this.gearT !== this.gearTarget) { this.gearT = this.gearTarget; applyGear(this.gearT); }
    },
    update(fm, t) {
      const dt = Math.min(0.1, Math.max(0, t - (this._t ?? t))); this._t = t;
      if (this.gearT !== this.gearTarget) {
        const d = this.gearTarget - this.gearT, st = dt / GEAR_TIME;
        this.gearT = Math.abs(d) <= st ? this.gearTarget : this.gearT + Math.sign(d) * st;
        applyGear(this.gearT);
      }
      if (swing.length && fm.sweep !== undefined) this.setSweep(fm.sweep);
      const e = fm.engine;
      const ab = Math.max(0, Math.min(1, (e - 1) / 0.2));
      this.ignited = ab > 0.05 && (this._ab ?? 0) <= 0.05;
      this._ab = ab;
      if (this.ignited) uniforms.uIgn.value = 1;
      uniforms.uIgn.value = Math.max(0, uniforms.uIgn.value - dt * 2.5);
      uniforms.uAB.value = ab; uniforms.uTime.value = t;
      const pw = Math.max(0, Math.min(1, (e - 0.3) * 1.6));
      uniforms.uPower.value = pw;
      hUni.uHeat.value = pw * 0.7 + ab * 0.6;
      for (const f of flames) {
        if (f.geometry.type === 'CircleGeometry') {
          f.material.opacity = 0.06 + 0.25 * pw + 0.7 * ab;
          f.material.color.setRGB(2 + 3 * ab, 0.6 + 1.6 * ab, 0.15 + 0.6 * ab);
        }
      }
      const inp = fm.input, a = 0.35;
      const set = (n, ang) => { const p = surfaces[n]; if (!p) return; p.rotation.set(0, 0, 0); p.rotation[p.userData.axis] = ang; };
      if (surfaces.Aileron_D_16) {
        const pitchDef = -inp.pitch * a - fm.tvDeflect.p * 0.1;
        set('Aileron_D_16', -inp.roll * a); set('Aileron_G_17', inp.roll * a);
        set('Elevator_D_19', pitchDef * 0.8 - inp.roll * 0.15); set('Elevator_G_20', pitchDef * 0.8 + inp.roll * 0.15);
        const flap = Math.min(0.5, Math.max(0, fm.alpha * 1.2)) + (fm.gear ? 0.25 : 0);
        set('Flap_D_21', flap - inp.roll * 0.15); set('Flap_G_22', flap + inp.roll * 0.15);
        set('Rudder_1_41', inp.yaw * 0.25); set('Rudder_2_42', inp.yaw * 0.25);
      }
    },
  };
}

function nozzleTexture() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.55, 'rgba(255,200,150,0.75)'); g.addColorStop(0.85, 'rgba(255,120,60,0.35)'); g.addColorStop(1, 'rgba(80,20,0,0.1)');
  c.fillStyle = g; c.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(cv);
}

let flameNight = 0;
export function setFlameNight(v) { flameNight = v; }

export function getModelTemplate(id) { return cache[id]; }
