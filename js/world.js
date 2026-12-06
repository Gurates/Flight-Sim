import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeNoise, mulberry32 } from './noise.js';
import { bldUniforms, convexHullXZ, hullDist } from './buildings.js';

export const WORLD = 44000;
export const CITY = { x: 0, z: 0, r: 3300 };
export const RUNWAY = { x: -6400, z: 3600, len: 3200, w: 60, heading: Math.PI / 2, elev: 24 };
const CITY_ELEV = 30;
const HWY = { ax: RUNWAY.x + RUNWAY.len / 2 + 200, az: RUNWAY.z - 400, bx: -CITY.r * 0.7, bz: CITY.r * 0.7 };
export function cityRad(a) { return CITY.r * (1 + 0.13 * Math.sin(3 * a + 1.0) + 0.08 * Math.sin(5 * a + 2.0) + 0.05 * Math.sin(9 * a + 0.5)); }
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export const TIME_PRESETS = {
  day: {
    label: 'Öğle', elev: 50, az: 200, sunColor: 0xfff2df, sunI: 3.3, hemiSky: 0xbcd4ff, hemiGround: 0x4a4030, hemiI: 0.5,
    density: 0.00003, turbidity: 3.2, rayleigh: 2.2, mie: 0.004, mieG: 0.82, exposure: 0.55, night: 0, envI: 0.9,
    cloudSun: [1.35, 1.32, 1.26], cloudShadow: [0.78, 0.82, 0.92], tint: [1, 1, 1], glare: [1.0, 0.95, 0.85],
  },
  sunset: {
    label: 'Gün batımı', elev: 3.2, az: 262, sunColor: 0xff9a50, sunI: 2.9, hemiSky: 0x7f8fc4, hemiGround: 0x3a2a24, hemiI: 0.42,
    density: 0.000032, turbidity: 2.5, rayleigh: 3.5, mie: 0.004, mieG: 0.9, exposure: 0.5, night: 0.5, envI: 0.85,
    cloudSun: [1.6, 0.82, 0.45], cloudShadow: [0.32, 0.3, 0.42], tint: [1.0, 0.78, 0.62], glare: [0.65, 0.4, 0.2],
  },
  dusk: {
    label: 'Alacakaranlık', elev: -3.2, az: 262, sunColor: 0xff6a3a, sunI: 0.25, hemiSky: 0x3c4c80, hemiGround: 0x16131c, hemiI: 0.4,
    density: 0.00005, turbidity: 4, rayleigh: 3, mie: 0.005, mieG: 0.85, exposure: 1.05, night: 1, envI: 0.5,
    cloudSun: [0.2, 0.13, 0.15], cloudShadow: [0.045, 0.05, 0.075], tint: [0.32, 0.34, 0.45], glare: [0.6, 0.3, 0.2],
  },
};

const FOG_H = 1400;

const GLSL_NOISE = `
float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
float fbm4(vec2 p){ float s=0., a=.5; for(int i=0;i<4;i++){ s+=a*vnoise(p); p=p*2.03+17.1; a*=.5;} return s/0.9375; }
float box1(float x, float a, float b, float fw){ return smoothstep(a, a+fw, x) * smoothstep(b, b-fw, x); }
`;

const _rv = new THREE.Vector3();
const v3 = (v) => `vec3(${v.x.toFixed(5)}, ${v.y.toFixed(5)}, ${v.z.toFixed(5)})`;

export class World {
  constructor(scene, renderer, quality, timeKey = 'sunset', assets = null) {
    this.scene = scene; this.renderer = renderer; this.q = quality; this.assets = assets;
    this.tp = TIME_PRESETS[timeKey] || TIME_PRESETS.sunset;
    this.night = this.tp.night;
    bldUniforms.uNightEmit.value = this.night * this.night * 0.07;
    this.noise = makeNoise(20261206);
    this.N = quality.terrainSeg;
    this.time = 0;
    this.uTime = { value: 0 };
    this.sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - this.tp.elev), THREE.MathUtils.degToRad(this.tp.az));
    this.lightDir = this.sunDir.clone();
    if (this.lightDir.y < 0.06) { this.lightDir.y = 0.06; this.lightDir.normalize(); }
    this._buildHeights();
    this._sky();
    this._installFog();
    this._terrain();
    this._water();
    this._city();
    this._suburbs();
    this._cityLights();
    this._airport();
    this._trees();
    this._clouds();
    if (this.night > 0.7) this._stars();
  }

  rawHeight(x, z) {
    const n = this.noise;
    const d = Math.hypot(x, z) / (WORLD / 2);
    const coast = 0.8 + 0.12 * n.fbm(x / 8000 + 11, z / 8000 - 4, 3);
    const land = 1 - smooth(coast - 0.14, coast, d);
    const hills = n.fbm(x / 2800, z / 2800, 5) * 110 + 70 + n.fbm(x / 700, z / 700, 3) * 18;
    const mMask = smooth(0.17, 0.42, d) * (0.55 + 0.45 * smooth(-0.3, 0.4, n.fbm(x / 14000 + 3, z / 14000 + 9, 2)));
    const wx = x + n.fbm(x / 6000 + 1, z / 6000, 3) * 2500, wz = z + n.fbm(x / 6000, z / 6000 + 7, 3) * 2500;
    const r = n.ridged(wx / 10000 + 5.3, wz / 10000 - 3.1, 6);
    const massif = Math.pow(n.fbm(wx / 16000 + 2, wz / 16000 - 1, 3) * 0.5 + 0.5, 1.5);
    const mountains = (Math.pow(r, 1.9) * 0.65 + massif * 0.45) * 2600 * mMask;
    const rx = Math.max(Math.abs(x - RUNWAY.x) - RUNWAY.len / 2, 0), rz = Math.max(Math.abs(z - RUNWAY.z) - 300, 0);
    const valley = smooth(800, 5000, Math.hypot(rx, rz));
    let h = (hills + mountains * valley) * land - (1 - land) * 140;
    const dc = Math.hypot(x - CITY.x, z - CITY.z) / cityRad(Math.atan2(z - CITY.z, x - CITY.x));
    h += (CITY_ELEV - h) * (1 - smooth(1, 1.3, dc));
    const ax = Math.abs(x - RUNWAY.x) - RUNWAY.len / 2 - 300, az = Math.abs(z - RUNWAY.z) - 450;
    const da = Math.hypot(Math.max(ax, 0), Math.max(az, 0));
    h += (RUNWAY.elev - h) * (1 - smooth(0, 700, da));
    return h;
  }

  _buildHeights() {
    const N = this.N, size = WORLD;
    this.hgrid = new Float32Array((N + 1) * (N + 1));
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
      const x = -size / 2 + i / N * size, z = -size / 2 + j / N * size;
      this.hgrid[j * (N + 1) + i] = this.rawHeight(x, z);
    }
  }

  getHeight(x, z) {
    const N = this.N, size = WORLD;
    const fx = (x + size / 2) / size * N, fz = (z + size / 2) / size * N;
    if (fx < 0 || fz < 0 || fx >= N || fz >= N) return -140;
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
    const g = this.hgrid, w = N + 1;
    const a = g[j * w + i], b = g[j * w + i + 1], c = g[(j + 1) * w + i], d = g[(j + 1) * w + i + 1];
    if (u + v < 1) return a + (b - a) * u + (c - a) * v;
    return d + (c - d) * (1 - u) + (b - d) * (1 - v);
  }

  slope(x, z, d = 20) {
    const h = this.getHeight(x, z);
    return (Math.abs(this.getHeight(x + d, z) - h) + Math.abs(this.getHeight(x, z + d) - h)) / d;
  }

  onRunway(x, z) {
    return Math.abs(x - RUNWAY.x) < RUNWAY.len / 2 && Math.abs(z - RUNWAY.z) < RUNWAY.w / 2 + 5;
  }

  buildingHeight(x, z) {
    const c = this.bgrid; if (!c) return 0;
    const i = Math.floor((x - c.x0) / c.cell), j = Math.floor((z - c.z0) / c.cell);
    if (i < 0 || j < 0 || i >= c.n || j >= c.n) return 0;
    return c.data[j * c.n + i];
  }

  ground(x, z) {
    const t = this.getHeight(x, z);
    const b = this.buildingHeight(x, z);
    const water = t < 0;
    const h = Math.max(t, 0, b > 0 ? CITY_ELEV + b : 0);
    const runway = this.onRunway(x, z);
    const slope = Math.abs(this.getHeight(x + 30, z) - t) + Math.abs(this.getHeight(x, z + 30) - t);
    return { h, runway, flat: !water && b === 0 && slope < 2.5, water };
  }

  _makeSky(scale) {
    const sky = new Sky(); sky.scale.setScalar(scale);
    const u = sky.material.uniforms, tp = this.tp;
    u.turbidity.value = tp.turbidity; u.rayleigh.value = tp.rayleigh; u.mieCoefficient.value = tp.mie; u.mieDirectionalG.value = tp.mieG;
    u.sunPosition.value.copy(this.sunDir);
    return sky;
  }

  _sampleSky(dirs) {
    const r = this.renderer, rt = new THREE.WebGLRenderTarget(8, 8, { type: THREE.FloatType });
    const sc = new THREE.Scene(); sc.add(this._makeSky(1000));
    const cam = new THREE.PerspectiveCamera(6, 1, 1, 1e5);
    const buf = new Float32Array(8 * 8 * 4), acc = new THREE.Vector3();
    for (const d of dirs) {
      cam.position.set(0, 0, 0); cam.lookAt(d);
      r.setRenderTarget(rt); r.render(sc, cam); r.setRenderTarget(null);
      r.readRenderTargetPixels(rt, 0, 0, 8, 8, buf);
      for (let i = 0; i < 64; i++) acc.x += buf[i * 4], acc.y += buf[i * 4 + 1], acc.z += buf[i * 4 + 2];
    }
    rt.dispose();
    acc.multiplyScalar(1 / (64 * dirs.length));
    return new THREE.Color(acc.x, acc.y, acc.z);
  }

  _sky() {
    const tp = this.tp;
    const sky = this._makeSky(400000);
    sky.material.depthWrite = false; sky.material.depthTest = false;
    sky.renderOrder = -10; sky.frustumCulled = false;
    this.sky = sky;
    this.scene.add(sky);

    const az = THREE.MathUtils.degToRad(tp.az);
    const dirAt = (a, e) => new THREE.Vector3().setFromSphericalCoords(1, Math.PI / 2 - THREE.MathUtils.degToRad(e), a);
    const away = [];
    for (let k = 0; k < 6; k++) away.push(dirAt(az + Math.PI + (k - 2.5) * 0.45, 2.5));
    this.fogColor = this._sampleSky(away);
    this.fogSunColor = this._sampleSky([dirAt(az + 0.45, Math.max(tp.elev, 0) + 1.5), dirAt(az - 0.45, Math.max(tp.elev, 0) + 1.5)]);
    const lim = (c, m) => { const mx = Math.max(c.r, c.g, c.b); if (mx > m) c.multiplyScalar(m / mx); return c; };
    lim(this.fogColor, 1.4); lim(this.fogSunColor, 2.2);
    this.scene.fog = new THREE.FogExp2(this.fogColor, tp.density);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    envScene.add(this._makeSky(1000));
    const groundMesh = new THREE.Mesh(new THREE.CircleGeometry(900, 32).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0x3a4a30).multiplyScalar(Math.max(0.15, 1 - this.night)) }));
    groundMesh.position.y = -10; envScene.add(groundMesh);
    this.envMap = pmrem.fromScene(envScene, 0, 1, 2000).texture;
    this.scene.environment = this.envMap;
    this.scene.environmentIntensity = tp.envI;

    const sun = new THREE.DirectionalLight(tp.sunColor, tp.sunI);
    sun.castShadow = this.q.shadows && this.night < 0.9;
    if (sun.castShadow) {
      sun.shadow.mapSize.set(this.q.shadowSize, this.q.shadowSize);
      const sc = sun.shadow.camera; sc.left = -220; sc.right = 220; sc.top = 220; sc.bottom = -220; sc.near = 10; sc.far = 8000;
      sun.shadow.bias = -0.0003; sun.shadow.normalBias = 0.8;
    }
    this.sun = sun;
    this.scene.add(sun, sun.target);
    this.hemi = new THREE.HemisphereLight(tp.hemiSky, tp.hemiGround, tp.hemiI);
    this.scene.add(this.hemi);
  }

  _installFog() {
    const glsl = `
const vec3 FOG_SUN_DIR = ${v3(this.sunDir)};
const vec3 FOG_SUN_COL = vec3(${this.fogSunColor.r.toFixed(4)}, ${this.fogSunColor.g.toFixed(4)}, ${this.fogSunColor.b.toFixed(4)});
const float FOG_H = ${FOG_H.toFixed(1)};
float fogFactorH(vec3 pv, out vec3 dirW){
  float dist = length(pv);
  dirW = (vec4(pv / max(dist, 1e-3), 0.0) * viewMatrix).xyz;
  float camY = max(cameraPosition.y, 0.0);
  float k = max(dirW.y * dist / FOG_H, -40.0);
  float avg = exp(-camY / FOG_H) * (abs(k) > 1e-4 ? (1.0 - exp(-k)) / k : 1.0);
  return clamp(1.0 - exp(-fogDensity * dist * avg), 0.0, 1.0);
}
vec3 applyFogH(vec3 col, vec3 pv){
  vec3 dW; float f = fogFactorH(pv, dW);
  float s = max(dot(dW, FOG_SUN_DIR), 0.0);
  vec3 fc = mix(fogColor, FOG_SUN_COL, pow(s, 5.0) * 0.9);
  return mix(col, fc, f);
}`;
    this.fogGLSL = glsl;
    THREE.ShaderChunk.fog_pars_vertex = '#ifdef USE_FOG\n varying float vFogDepth; varying vec3 vFogPV;\n#endif';
    THREE.ShaderChunk.fog_vertex = '#ifdef USE_FOG\n vFogDepth = - mvPosition.z; vFogPV = mvPosition.xyz;\n#endif';
    THREE.ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG
uniform vec3 fogColor; varying float vFogDepth; varying vec3 vFogPV;
#ifdef FOG_EXP2
uniform float fogDensity;
#else
uniform float fogNear; uniform float fogFar; const float fogDensity = 0.00005;
#endif
${glsl}
#endif`;
    THREE.ShaderChunk.fog_fragment = '#ifdef USE_FOG\n gl_FragColor.rgb = applyFogH(gl_FragColor.rgb, vFogPV);\n#endif';
  }

  fogUniforms() { return { fogColor: { value: this.fogColor }, fogDensity: { value: this.tp.density } }; }

  _terrain() {
    const N = this.N;
    const geo = new THREE.PlaneGeometry(WORLD, WORLD, N, N);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    for (let k = 0; k < pos.count; k++) {
      const i = k % (N + 1), j = Math.floor(k / (N + 1));
      pos.setY(k, this.hgrid[j * (N + 1) + i]);
    }
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.94, metalness: 0 });
    const uni = {
      uCity: { value: new THREE.Vector3(CITY.x, CITY.z, CITY.r) },
      uRoadA: { value: new THREE.Vector4(HWY.ax, HWY.az, HWY.bx, HWY.bz) },
    };
    const NIGHT = this.night.toFixed(3);
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, uni);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying vec3 vWN;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWP = (modelMatrix*vec4(transformed,1.0)).xyz; vWN = normalize(mat3(modelMatrix)*objectNormal);');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
varying vec3 vWP; varying vec3 vWN; uniform vec3 uCity; uniform vec4 uRoadA;
${GLSL_NOISE}
float segDist(vec2 p, vec2 a, vec2 b){ vec2 pa=p-a, ba=b-a; float h=clamp(dot(pa,ba)/dot(ba,ba),0.,1.); return length(pa-ba*h); }
vec3 srgb(vec3 c){ return pow(c, vec3(2.2)); }
float gRough = 0.94; vec3 gEmit = vec3(0.0);
const float NIGHT = ${NIGHT};
vec3 terrainColor(){
  vec2 p = vWP.xz; float h = vWP.y; float slope = 1.0 - normalize(vWN).y;
  float n1 = fbm4(p*0.0011), n2 = fbm4(p*0.013), n3 = vnoise(p*0.21), n4 = vnoise(p*1.7);
  vec3 grassA = srgb(vec3(0.29,0.35,0.17)), grassB = srgb(vec3(0.42,0.43,0.25)), forest = srgb(vec3(0.11,0.17,0.08)), dry = srgb(vec3(0.50,0.46,0.31));
  vec3 dirt = srgb(vec3(0.46,0.39,0.28)), rockA = srgb(vec3(0.47,0.45,0.42)), rockB = srgb(vec3(0.33,0.31,0.29));
  vec3 sand = srgb(vec3(0.80,0.74,0.56)), snow = vec3(0.92,0.94,0.98);
  vec3 c = mix(grassA, grassB, smoothstep(0.3,0.7,n1));
  c = mix(c, dry, smoothstep(0.55,0.8, fbm4(p*0.0007-3.1))*0.6);
  c = mix(c, forest, smoothstep(0.46,0.6, fbm4(p*0.00065+7.3) + (n2-0.5)*0.15) * (1.0-smoothstep(900.,1400.,h)));
  vec2 fc = floor(p/vec2(260.,180.)); float fh = h21(fc);
  float fieldMask = smoothstep(0.42,0.5, fbm4(p*0.0004+2.)) * (1.0-smoothstep(150.,320.,h)) * (1.0-smoothstep(0.03,0.08,slope));
  vec3 fcol = fh<0.3? srgb(vec3(0.56,0.50,0.31)) : fh<0.65? srgb(vec3(0.31,0.38,0.18)) : srgb(vec3(0.41,0.34,0.25));
  vec2 fl = fract(p/vec2(260.,180.)); float edge = smoothstep(0.0,0.02,fl.x)*smoothstep(1.0,0.98,fl.x)*smoothstep(0.0,0.03,fl.y)*smoothstep(1.0,0.97,fl.y);
  fcol *= 0.9 + 0.15*sin((fh<0.5? p.x: p.y)*0.9);
  c = mix(c, mix(srgb(vec3(0.28,0.33,0.18)), fcol, edge), fieldMask);
  c = mix(c, dirt, smoothstep(0.62,0.8,n2)*0.55);
  c = mix(sand, c, smoothstep(3.0, 9.0 + n2*8.0, h));
  float rockAmt = smoothstep(0.22,0.42, slope + (n2-0.5)*0.15) + smoothstep(800.,1500., h + (n1-0.5)*500.)*0.75;
  vec3 rockC = mix(mix(rockA, rockB, n3), srgb(vec3(0.45,0.38,0.30)), smoothstep(0.3,0.7,fbm4(p*0.003+5.)));
  rockC *= 0.8 + 0.35*fbm4(vec2(p.x*0.02, h*0.08));
  c = mix(c, rockC, clamp(rockAmt,0.,1.));
  float snowAmt = smoothstep(1700.,2000., h + (n1-0.5)*600.) * (1.0 - smoothstep(0.5,0.68, slope));
  c = mix(c, snow, snowAmt);
  c = mix(c*vec3(0.55,0.72,0.78), c, smoothstep(-6.,0.,h));
  c *= 0.82 + 0.22*n3 + 0.08*n4;
  gRough = mix(0.95, 0.55, snowAmt);
  vec2 cp = p - uCity.xy; float ca = atan(cp.y, cp.x);
  float crad = uCity.z * (1.0 + 0.13*sin(3.0*ca+1.0) + 0.08*sin(5.0*ca+2.0) + 0.05*sin(9.0*ca+0.5));
  float rn = length(cp) / crad;
  float cr = length(cp) + (fbm4(p*0.004)-0.5)*160.0;
  float cityMask = 1.0 - smoothstep(crad-150., crad+30., cr);
  if (cityMask > 0.0) {
    vec2 lc = mod(cp + 70.0, 140.0) - 70.0;
    float e = 70.0 - max(abs(lc.x), abs(lc.y));
    float road = 1.0 - smoothstep(8.5, 9.5, e);
    float side = 1.0 - smoothstep(12.0, 13.0, e);
    vec2 bid = floor((cp+70.0)/140.0);
    float park = step(0.9, h21(bid*1.7));
    vec3 block = park>0.5 ? srgb(vec3(0.26,0.36,0.16))*(0.8+0.3*n4) : srgb(vec3(0.44,0.43,0.41))*(0.8+0.25*vnoise(p*0.08));
    vec3 asph = srgb(vec3(0.14,0.14,0.15))*(0.9+0.15*n4);
    float along = abs(lc.x)>abs(lc.y)? cp.y: cp.x;
    float lane = (1.0-smoothstep(0.15,0.35, e)) * step(0.5, fract(along/12.0));
    float edgeL = (1.0-smoothstep(0.1,0.3, abs(e-8.0)));
    float inter = step(57.0, abs(lc.x)) * step(57.0, abs(lc.y));
    float zebra = (1.0-inter) * step(0.5, fract((abs(lc.x)>abs(lc.y)? cp.x: cp.y)*0.5)) * (1.0 - smoothstep(9.0, 9.5, 70.0-min(abs(lc.x),abs(lc.y))-0.0)) ;
    asph = mix(asph, vec3(0.7), clamp(lane + edgeL*0.8, 0.0, 1.0)*road);
    vec3 cc = mix(block, srgb(vec3(0.58,0.57,0.54))*(0.9+0.1*n4), side);
    cc = mix(cc, asph, road);
    c = mix(c, cc, cityMask);
    gRough = mix(gRough, 0.85, cityMask);
    gEmit += NIGHT * cityMask * (road*0.9 + side*0.5) * vec3(0.10,0.055,0.02) * (0.7 + 0.6*vnoise(p*0.05));
    gEmit += NIGHT * cityMask * (1.0-park) * (1.0-side) * vec3(0.02,0.014,0.008);
  }
  float sub = smoothstep(1.03,1.08,rn) * (1.0-smoothstep(1.42,1.5,rn)) * (1.0-smoothstep(0.03,0.06,slope)) * step(0.32, h21(floor(p/384.0)+3.1));
  if (sub > 0.0) {
    vec2 sc = mod(p, vec2(48.0, 192.0));
    float sr = (1.0 - smoothstep(2.8, 3.4, min(min(sc.x, 48.0-sc.x), 99.0))) + (1.0 - smoothstep(2.8, 3.4, min(sc.y, 192.0-sc.y)));
    sr = clamp(sr, 0.0, 1.0) * sub;
    vec3 yard = srgb(vec3(0.33,0.40,0.20))*(0.8+0.3*n4);
    c = mix(c, yard, sub*0.6);
    c = mix(c, srgb(vec3(0.2,0.2,0.21)), sr);
    gEmit += NIGHT * sr * vec3(0.06,0.035,0.012);
  }
  float rd = segDist(p, uRoadA.xy, uRoadA.zw);
  float hw = 1.0 - smoothstep(11.0, 13.0, rd);
  vec3 hwc = srgb(vec3(0.15,0.15,0.16)) * (0.9+0.1*n4);
  hwc = mix(hwc, vec3(0.8), (1.0-smoothstep(0.2,0.4,abs(rd-0.0)))*step(0.5,fract(length(p-uRoadA.xy)/14.0)));
  c = mix(c, hwc, hw*(1.0-cityMask));
  gEmit += NIGHT * hw * (1.0-cityMask) * vec3(0.09,0.05,0.02);
  return c;
}
`)
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= terrainColor();')
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = gRough;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += gEmit;');
    };
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    this.terrain = mesh;
    this.scene.add(mesh);
  }

  _water() {
    const size = 256, cv = document.createElement('canvas'); cv.width = cv.height = size;
    const ctx = cv.getContext('2d'), img = ctx.createImageData(size, size);
    const n = makeNoise(99);
    const H = new Float32Array(size * size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      let v = 0, a = 1, f = 1;
      for (let o = 0; o < 4; o++) {
        const ax = Math.cos(x / size * Math.PI * 2) * f * 1.2, ay = Math.sin(x / size * Math.PI * 2) * f * 1.2;
        const bx = Math.cos(y / size * Math.PI * 2) * f * 1.2, by = Math.sin(y / size * Math.PI * 2) * f * 1.2;
        v += a * n.simplex(ax + bx * 1.7 + o * 10, ay + by * 1.3 - o * 7);
        a *= 0.5; f *= 2;
      }
      H[y * size + x] = v;
    }
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const dx = H[y * size + (x + 1) % size] - H[y * size + (x - 1 + size) % size];
      const dy = H[((y + 1) % size) * size + x] - H[((y - 1 + size) % size) * size + x];
      const nx = -dx * 2, ny = -dy * 2, nz = 1, l = Math.hypot(nx, ny, nz);
      const k = (y * size + x) * 4;
      img.data[k] = (nx / l * 0.5 + 0.5) * 255; img.data[k + 1] = (ny / l * 0.5 + 0.5) * 255; img.data[k + 2] = (nz / l * 0.5 + 0.5) * 255; img.data[k + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    const nt = new THREE.CanvasTexture(cv);
    nt.wrapS = nt.wrapT = THREE.RepeatWrapping; nt.repeat.set(1600, 1600);
    nt.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    nt.colorSpace = THREE.NoColorSpace;
    const nt2 = nt.clone(); nt2.repeat.set(300, 300);
    this.waterNormals = [nt, nt2];
    const mat = new THREE.MeshStandardMaterial({ color: 0x0a2e40, roughness: 0.07, metalness: 0.0, normalMap: nt, normalScale: new THREE.Vector2(0.32, 0.32) });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uN2 = { value: nt2 };
      sh.uniforms.uOff = { value: new THREE.Vector2() };
      this._waterShader = sh;
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D uN2; uniform vec2 uOff;')
        .replace('#include <normal_fragment_maps>', `
  vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
  vec3 mapN2 = texture2D( uN2, vNormalMapUv*0.19 + uOff ).xyz * 2.0 - 1.0;
  mapN = normalize(vec3((mapN.xy + mapN2.xy*0.8) * normalScale, 1.0));
  normal = normalize( tbn * mapN );`);
    };
    const geo = new THREE.PlaneGeometry(400000, 400000, 1, 1).rotateX(-Math.PI / 2);
    this.water = new THREE.Mesh(geo, mat);
    this.scene.add(this.water);
  }

  _city() {
    const rnd = mulberry32(42);
    const list = [];
    const roofs = [];
    const antennas = [];
    const parks = [];
    const step = 140, half = Math.ceil(CITY.r * 1.3 / step);
    const pal = {
      office: [0xb8b2a6, 0xa9a39a, 0xc9c1b0, 0x8f949a, 0xd6d2c8, 0x7f8790, 0xb5a48e, 0x9aa0a6],
      glass: [0x5f7f99, 0x4f6f6a, 0x7a8b9c, 0x6d5f50, 0x3f5a78, 0x8899aa],
      resid: [0xcdb79a, 0xd8cdb8, 0xb99d84, 0xe0d6c4, 0xc4a98c, 0xa88f7a, 0xd2c2a0],
      concrete: [0x9c9890, 0xb0aca2, 0x8a8780, 0xc0b8a8],
    };
    const pick = (a) => a[Math.floor(rnd() * a.length)];
    const add = (x, z, w, d, y, h, style, seed, lit, col) => list.push({ x, z, w, d, y, h, style, seed, lit, col });

    const A = this.assets;
    this.coreHull = null;
    if (A) {
      const g = A.core.group;
      g.position.set(CITY.x, CITY_ELEV + 0.35, CITY.z);
      g.updateMatrixWorld(true);
      const pts = [], v = new THREE.Vector3();
      g.traverse(o => {
        if (!o.isMesh) return;
        const p = o.geometry.attributes.position;
        for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld); pts.push([v.x, v.z]); }
      });
      this.coreHull = convexHullXZ(pts);
      this.scene.add(g);
    }
    const inCore = this._inCore = (x, z, pad = 0) => !!this.coreHull && hullDist(this.coreHull, x, z) > -pad;
    const fpCore = (x, z, w, d) => inCore(x, z, 14) || inCore(x - w / 2, z - d / 2, 14) || inCore(x + w / 2, z - d / 2, 14) || inCore(x - w / 2, z + d / 2, 14) || inCore(x + w / 2, z + d / 2, 14);
    const real = [], yardTrees = [];

    for (let bj = -half; bj <= half; bj++) for (let bi = -half; bi <= half; bi++) {
      const bx = CITY.x + bi * step, bz = CITY.z + bj * step;
      const r0 = Math.hypot(bx - CITY.x, bz - CITY.z);
      const cr = cityRad(Math.atan2(bz - CITY.z, bx - CITY.x));
      if (r0 > cr - 200) continue;
      const rn = r0 / cr;
      if (glslHash(bi * 1.7, bj * 1.7) > 0.9) { if (!inCore(bx, bz, 80)) parks.push([bx, bz]); continue; }
      const inner = step - 26;
      const core = Math.exp(-Math.pow(rn / 0.33, 2));
      if (rn < (A ? 0.22 : 0.4) && rnd() < 0.75) {
        const n = rnd() < 0.5 ? 1 : 2;
        for (let k = 0; k < n; k++) {
          const w = n === 1 ? inner * (0.55 + rnd() * 0.35) : inner * (0.38 + rnd() * 0.08);
          const d = inner * (0.5 + rnd() * 0.4);
          const cx = bx + (n === 1 ? 0 : (k ? 1 : -1) * inner * 0.25), cz = bz + (rnd() - 0.5) * (inner - d) * 0.8;
          if (fpCore(cx, cz, w * 1.15, d * 1.15)) continue;
          const H = (60 + core * (90 + Math.pow(rnd(), 1.3) * 230) + rnd() * 40) * (A ? 0.62 : 1);
          const seed = rnd();
          const glass = rnd() < 0.6;
          const style = glass ? 1 : (rnd() < 0.5 ? 0 : 2);
          const col = new THREE.Color(glass ? pick(pal.glass) : pick(pal.office));
          const lit = 0.25 + rnd() * 0.4;
          if (rnd() < 0.55) {
            const pod = 12 + rnd() * 14;
            add(cx, cz, w * 1.15, d * 1.15, 0, pod, glass ? 0 : style, seed, lit, glass ? new THREE.Color(pick(pal.office)) : col);
            const mid = H * (0.6 + rnd() * 0.15);
            add(cx, cz, w * 0.85, d * 0.85, pod, mid - pod, style, seed, lit, col);
            add(cx, cz, w * 0.6, d * 0.6, mid, H - mid, style, seed, lit, col);
            roofs.push([cx, cz, w * 0.6, d * 0.6, H]);
          } else {
            add(cx, cz, w, d, 0, H, style, seed, lit, col);
            roofs.push([cx, cz, w, d, H]);
          }
          if (H > 190) antennas.push([cx, cz, H, 15 + rnd() * 25]);
        }
      } else {
        const lots = rn < 0.7 ? 2 : 3;
        const lw = inner / lots;
        for (let lj = 0; lj < lots; lj++) for (let li = 0; li < lots; li++) {
          if (rnd() < 0.08 + rn * 0.12) continue;
          const cx = bx - inner / 2 + lw * (li + 0.5), cz = bz - inner / 2 + lw * (lj + 0.5);
          if (fpCore(cx, cz, lw, lw)) continue;
          if (A && rn < 0.9) {
            const sides = [];
            if (lj === lots - 1) sides.push(0); if (li === lots - 1) sides.push(1); if (lj === 0) sides.push(2); if (li === 0) sides.push(3);
            const rr = rnd();
            if (sides.length && rr < 0.45 && this._placeReal(real, add, yardTrees, cx, cz, lw, rnd() < 0.5 ? sides : sides.slice().reverse(), lots === 2 && rr < 0.1, rnd, pal)) continue;
          }
          const w = lw * (0.62 + rnd() * 0.3), d = lw * (0.62 + rnd() * 0.3);
          let H, style, col;
          if (rn < 0.7) {
            H = 14 + rnd() * 22 + core * 60 + (rnd() < 0.15 ? 30 + rnd() * 40 : 0);
            const t = rnd();
            style = t < 0.35 ? 0 : t < 0.6 ? 2 : t < 0.8 ? 3 : 1;
            col = new THREE.Color(style === 1 ? pick(pal.glass) : style === 3 ? pick(pal.resid) : style === 2 ? pick(pal.concrete) : pick(pal.office));
          } else {
            H = 7 + rnd() * 14;
            style = rnd() < 0.7 ? 3 : 0;
            col = new THREE.Color(style === 3 ? pick(pal.resid) : pick(pal.office));
          }
          add(cx + (rnd() - 0.5) * 3, cz + (rnd() - 0.5) * 3, w, d, 0, H, style, rnd(), 0.2 + rnd() * 0.4, col);
          if (rnd() < 0.8) roofs.push([cx, cz, w, d, H]);
        }
      }
    }
    this.cityParks = parks;

    const geo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    const N = list.length;
    const aStyle = new Float32Array(N), aSeed = new Float32Array(N), aLit = new Float32Array(N);
    list.forEach((b, k) => { aStyle[k] = b.style; aSeed[k] = b.seed; aLit[k] = b.lit; });
    geo.setAttribute('aStyle', new THREE.InstancedBufferAttribute(aStyle, 1));
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(aSeed, 1));
    geo.setAttribute('aLit', new THREE.InstancedBufferAttribute(aLit, 1));
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0.0 });
    const NIGHT = (this.night * this.night).toFixed(3);
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aStyle; attribute float aSeed; attribute float aLit;\nvarying vec3 vBP; varying vec3 vBN; varying float vTop; varying float vStyle; varying float vSeed; varying float vLit;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
  vec4 bwp = modelMatrix * instanceMatrix * vec4(transformed,1.0); vBP = bwp.xyz;
  vBN = normalize(mat3(instanceMatrix) * objectNormal);
  vTop = instanceMatrix[3][1] + instanceMatrix[1][1];
  vStyle = aStyle; vSeed = aSeed; vLit = aLit;`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
varying vec3 vBP; varying vec3 vBN; varying float vTop; varying float vStyle; varying float vSeed; varying float vLit;
float gWin = 0.0; float gGlassMetal = 0.5; vec3 gEmit = vec3(0.0);
const float NIGHT = ${NIGHT};
${GLSL_NOISE}`)
        .replace('#include <color_fragment>', `#include <color_fragment>
  vec3 bn = normalize(vBN);
  float v = vBP.y - ${CITY_ELEV.toFixed(1)};
  float top = vTop - ${CITY_ELEV.toFixed(1)};
  vec3 baseCol = diffuseColor.rgb;
  if (bn.y > 0.5) {
    float g = vnoise(vBP.xz*0.6)*0.2 + vnoise(vBP.xz*4.0)*0.1;
    diffuseColor.rgb = vec3(0.13,0.13,0.125) * (0.8 + g) + baseCol*0.05;
  } else {
    float u = abs(bn.x) > 0.5 ? vBP.z : vBP.x;
    int st = int(vStyle + 0.5);
    float fh = st == 3 ? 3.0 : 3.7;
    float cw = st == 0 ? 3.4 : st == 1 ? 1.6 : st == 2 ? 6.0 : 3.6;
    vec2 g = vec2(u / cw, v / fh);
    vec2 fw = fwidth(g); vec2 f = fract(g); vec2 cell = floor(g);
    float wx, wy, avg;
    if (st == 0) { wx = box1(f.x, .16, .84, fw.x); wy = box1(f.y, .26, .86, fw.y); avg = 0.45; }
    else if (st == 1) { wx = box1(f.x, .05, .95, fw.x); wy = box1(f.y, .14, .97, fw.y); avg = 0.8; }
    else if (st == 2) { wx = 1.0; wy = box1(f.y, .34, .84, fw.y); avg = 0.5; }
    else { wx = box1(f.x, .28, .72, fw.x); wy = box1(f.y, .3, .82, fw.y); avg = 0.2; }
    float fade = 1.0 - smoothstep(0.15, 0.45, max(fw.x, fw.y));
    float inside = step(4.2, v) * step(v, top - 1.4);
    float w = mix(avg, wx * wy, fade) * inside;
    float sh = box1(fract(u / 5.0), .08, .92, fwidth(u / 5.0)) * step(0.7, v) * (1.0 - step(4.0, v));
    float ch = h21(cell + vSeed * 91.7);
    float fl = h21(vec2(cell.y, vSeed * 37.0));
    vec3 glass = mix(vec3(0.05,0.06,0.075), vec3(0.11,0.12,0.135), fl * 0.7 + ch * 0.3);
    if (st == 1) glass = mix(glass, baseCol * 0.5, 0.55);
    vec3 wall = baseCol * (0.86 + 0.14 * vnoise(vec2(u, v) * 0.3)) * (0.92 + 0.16 * vSeed);
    if (st == 3) wall *= 1.0 + 0.22 * box1(f.y, 0.0, 0.1, fw.y) * fade;
    if (st == 2) wall *= 1.0 - 0.1 * box1(f.y, 0.86, 1.0, fw.y) * fade;
    float W = max(w, sh * 0.95);
    diffuseColor.rgb = mix(wall, glass, W);
    diffuseColor.rgb *= mix(0.55, 1.0, smoothstep(0.0, 9.0, v));
    diffuseColor.rgb *= 1.0 - 0.25 * (1.0 - smoothstep(0.0, 0.8, top - v));
    gWin = W; gGlassMetal = st == 1 ? 0.75 : 0.45;
    float on = step(h21(cell * 1.37 + vSeed * 13.1), vLit) * NIGHT;
    vec3 lc = mix(vec3(1.0,0.68,0.36), vec3(0.8,0.88,1.0), step(0.6, h21(cell * 0.71 + vSeed)));
    float lit = mix(vLit * avg * NIGHT * 0.3, wx * wy * on, fade) * inside;
    gEmit = lc * lit * 1.4 + vec3(1.0,0.8,0.55) * sh * NIGHT * 1.6;
  }`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.06, gWin);')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, gGlassMetal, gWin);')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += gEmit;');
    };
    const im = new THREE.InstancedMesh(geo, mat, N);
    const m = new THREE.Matrix4();
    const cell = 20, n = Math.ceil(CITY.r * 2.6 / cell);
    const data = new Float32Array(n * n);
    const x0 = CITY.x - CITY.r * 1.3, z0 = CITY.z - CITY.r * 1.3;
    list.forEach((b, k) => {
      m.makeScale(b.w, b.h, b.d).setPosition(b.x, CITY_ELEV - 0.5 + b.y, b.z);
      im.setMatrixAt(k, m);
      im.setColorAt(k, b.col);
      const top = b.y + b.h;
      for (let zz = b.z - b.d / 2; zz <= b.z + b.d / 2; zz += cell / 2) for (let xx = b.x - b.w / 2; xx <= b.x + b.w / 2; xx += cell / 2) {
        const i = Math.floor((xx - x0) / cell), j = Math.floor((zz - z0) / cell);
        if (i >= 0 && j >= 0 && i < n && j < n) data[j * n + i] = Math.max(data[j * n + i], top);
      }
    });
    im.castShadow = true; im.receiveShadow = true;
    im.computeBoundingSphere();
    this.bgrid = { x0, z0, cell, n, data };
    this.buildings = im;
    this.scene.add(im);
    if (A) {
      this._rasterCore(A.core.group);
      this._buildReal(real);
    }

    const boxes = [];
    for (const [x, z, w, d, H] of roofs) {
      const k = 1 + Math.floor(rnd() * 4);
      for (let i = 0; i < k; i++) {
        const big = i === 0 && rnd() < 0.6;
        const bw = big ? Math.min(w, d) * (0.25 + rnd() * 0.15) : 2 + rnd() * 4;
        const bh = big ? 3.5 + rnd() * 3 : 1.2 + rnd() * 2;
        boxes.push([x + (rnd() - 0.5) * (w - bw) * 0.8, z + (rnd() - 0.5) * (d - bw) * 0.8, bw, bw * (0.7 + rnd() * 0.6), H, bh]);
      }
    }
    const rm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: 0x8c8c88, roughness: 0.7, metalness: 0.3 }), boxes.length);
    const col = new THREE.Color();
    boxes.forEach((b, i) => {
      m.makeScale(b[2], b[5], b[3]).setPosition(b[0], CITY_ELEV - 0.5 + b[4], b[1]);
      rm.setMatrixAt(i, m); rm.setColorAt(i, col.setHSL(0, 0, 0.35 + rnd() * 0.35));
    });
    rm.castShadow = true; rm.receiveShadow = true; rm.computeBoundingSphere();
    this.scene.add(rm);

    const am = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.25, 0.6, 1, 6).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: 0xb0b0b0, metalness: 0.8, roughness: 0.35 }), Math.max(1, antennas.length));
    antennas.forEach((a, i) => { m.makeScale(1, a[3], 1).setPosition(a[0], CITY_ELEV - 0.5 + a[2], a[1]); am.setMatrixAt(i, m); });
    am.count = antennas.length; am.computeBoundingSphere();
    this.scene.add(am);
    this.antennas = antennas;

    this.cityTrees = yardTrees;
    for (const [px, pz] of parks) {
      for (let i = 0; i < 26; i++) this.cityTrees.push([px + (rnd() - 0.5) * 110, CITY_ELEV - 0.5, pz + (rnd() - 0.5) * 110, 0.7 + rnd() * 0.6]);
    }
    for (let k = -half; k <= half; k += 4) {
      const line = CITY.x + 70 + k * 140;
      for (let t = -CITY.r * 1.3; t < CITY.r * 1.3; t += 16) {
        for (const s of [-11, 11]) {
          const x = line + s, z = t;
          const r = Math.hypot(x, z) / cityRad(Math.atan2(z, x));
          if (r > 0.92 || inCore(x, z, 10)) continue;
          const lc = ((z + 70) % 140 + 140) % 140;
          if (lc < 14 || lc > 126) continue;
          this.cityTrees.push([x, CITY_ELEV - 0.5, z, 0.55 + rnd() * 0.25]);
        }
      }
    }
  }

  _placeReal(real, add, trees, cx, cz, lw, sides, wantNyc, rnd, pal) {
    const protos = this.assets.protos;
    const packs = protos.filter(p => p.kind === 'pack'), nyc = protos.find(p => p.kind === 'nyc');
    const dirs = [];
    let placed = 0;
    for (const side of sides.slice(0, 2)) {
      const rot = [0, Math.PI / 2, Math.PI, -Math.PI / 2][side];
      const fx = Math.sin(rot), fz = Math.cos(rot), ax = Math.cos(rot), az = -Math.sin(rot);
      const along = Math.abs(fz) > 0.5;
      let lo = -lw / 2 + 1.5, hi = lw / 2 - 1.5;
      for (const d of dirs) {
        const s = d.fx * ax + d.fz * az;
        if (s > 0.5) hi = lw / 2 - d.depth - 1; else if (s < -0.5) lo = -lw / 2 + d.depth + 1;
      }
      const place = (p, t) => {
        const off = lw / 2 - p.d / 2 - 0.6;
        const x = cx + fx * off + ax * t, z = cz + fz * off + az * t;
        real.push({ p, x, z, rot });
        const col = new THREE.Color(p.kind === 'nyc' ? 0xa8735a : pal.resid[Math.floor(rnd() * pal.resid.length)]);
        add(x, z, (along ? p.w : p.d) - 2.4, (along ? p.d : p.w) - 2.4, 0, p.roof - 0.8, 3, rnd(), 0.2 + rnd() * 0.4, col);
        placed++;
        return p.d;
      };
      let depth = 0;
      const len = hi - lo, mid = (lo + hi) / 2;
      if (!dirs.length && wantNyc && nyc && len > nyc.w + 2) {
        depth = place(nyc, mid + (rnd() - 0.5) * (len - nyc.w - 2));
      } else {
        const row = [];
        let tot = 0;
        for (let k = 0; k < 6; k++) {
          const p = packs[Math.floor(rnd() * packs.length)];
          if (tot + p.w > len) break;
          row.push(p); tot += p.w + 0.3;
        }
        let t = mid - tot / 2;
        for (const p of row) { depth = Math.max(depth, place(p, t + p.w / 2)); t += p.w + 0.3; }
      }
      if (depth) dirs.push({ fx, fz, depth });
    }
    if (!placed) return false;
    for (let i = 0; i < 3; i++) {
      const x = cx + (rnd() - 0.5) * lw * 0.3, z = cz + (rnd() - 0.5) * lw * 0.3;
      trees.push([x, CITY_ELEV - 0.5, z, 0.5 + rnd() * 0.35]);
    }
    return true;
  }

  _rasterCore(g) {
    const c = this.bgrid, a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3();
    g.traverse(o => {
      if (!o.isMesh) return;
      const p = o.geometry.attributes.position, idx = o.geometry.index, m = o.matrixWorld;
      const tri = idx ? idx.count / 3 : p.count / 3;
      for (let t = 0; t < tri; t++) {
        const i0 = idx ? idx.getX(t * 3) : t * 3, i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1, i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
        a.fromBufferAttribute(p, i0).applyMatrix4(m); b.fromBufferAttribute(p, i1).applyMatrix4(m); d.fromBufferAttribute(p, i2).applyMatrix4(m);
        const top = Math.max(a.y, b.y, d.y) - CITY_ELEV;
        if (top < 3) continue;
        const i0x = Math.floor((Math.min(a.x, b.x, d.x) - c.x0) / c.cell), i1x = Math.floor((Math.max(a.x, b.x, d.x) - c.x0) / c.cell);
        const j0 = Math.floor((Math.min(a.z, b.z, d.z) - c.z0) / c.cell), j1 = Math.floor((Math.max(a.z, b.z, d.z) - c.z0) / c.cell);
        for (let j = Math.max(0, j0); j <= Math.min(c.n - 1, j1); j++) for (let i = Math.max(0, i0x); i <= Math.min(c.n - 1, i1x); i++) {
          const k = j * c.n + i;
          if (c.data[k] < top) c.data[k] = top;
        }
      }
    });
  }

  _buildReal(real) {
    this.real = [];
    const cap = this.q.bldCap || { pack: 70, nyc: 5 };
    const q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1), pv = new THREE.Vector3();
    for (const p of this.assets.protos) {
      const inst = real.filter(r => r.p === p);
      if (!inst.length) continue;
      inst.forEach(r => { r.m = new THREE.Matrix4().compose(pv.set(r.x, CITY_ELEV - 0.05, r.z), q.setFromAxisAngle(Y, r.rot), one); });
      const n = Math.min(inst.length, cap[p.kind]);
      const attr = new THREE.InstancedBufferAttribute(new Float32Array(n * 16), 16);
      attr.setUsage(THREE.DynamicDrawUsage);
      const meshes = p.parts.map(part => {
        const im = new THREE.InstancedMesh(part.geo, part.mat, n);
        im.instanceMatrix = attr; im.count = 0;
        im.frustumCulled = false; im.castShadow = false; im.receiveShadow = true;
        this.scene.add(im);
        return im;
      });
      this.real.push({ p, inst, n, attr, meshes, R: p.kind === 'nyc' ? 1300 : 1800 });
    }
  }

  _updateReal(cam) {
    if (!this.real || !this.real.length) return;
    const c = cam.position, f = cam.getWorldDirection(_rv);
    for (const rb of this.real) {
      const R2 = rb.R * rb.R, cand = [];
      for (const r of rb.inst) {
        const dx = r.x - c.x, dy = CITY_ELEV + 10 - c.y, dz = r.z - c.z, d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > R2) continue;
        const behind = dx * f.x + dy * f.y + dz * f.z < -60;
        cand.push([behind ? d2 * 6 + 1e6 : d2, r]);
      }
      cand.sort((a, b) => a[0] - b[0]);
      const n = Math.min(rb.n, cand.length);
      for (let i = 0; i < n; i++) cand[i][1].m.toArray(rb.attr.array, i * 16);
      rb.attr.needsUpdate = true;
      for (const m of rb.meshes) m.count = n;
    }
  }

  _suburbs() {
    const rnd = mulberry32(77);
    const houses = [];
    const range = CITY.r * 1.6;
    for (let z = -range; z < range; z += 48) {
      for (let x = -range; x < range; x += 48) {
        const cx = x + 24, cz = z + 24;
        const zc = ((cz % 192) + 192) % 192;
        if (zc < 10 || zc > 182) continue;
        const r = Math.hypot(cx - CITY.x, cz - CITY.z), rn = r / cityRad(Math.atan2(cz - CITY.z, cx - CITY.x));
        if (rn < 1.09 || rn > 1.44) continue;
        if (glslHash(Math.floor(cx / 384) + 3.1, Math.floor(cz / 384) + 3.1) < 0.32) continue;
        const h = this.getHeight(cx, cz);
        if (h < 4 || this.slope(cx, cz, 30) > 0.03) continue;
        if (Math.abs(cx - RUNWAY.x) < RUNWAY.len / 2 + 500 && Math.abs(cz - RUNWAY.z) < 800) continue;
        for (const side of [-1, 1]) {
          if (rnd() < 0.2) continue;
          const w = 9 + rnd() * 5, d = 8 + rnd() * 4, wh = 3 + (rnd() < 0.4 ? 3 : 0);
          houses.push([cx + side * 11, h, cz + (rnd() - 0.5) * 10, w, d, wh, rnd() < 0.5 ? 0 : Math.PI / 2]);
        }
      }
    }
    const walls = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0).toNonIndexed();
    const roofShape = new THREE.Shape([new THREE.Vector2(-0.58, 0), new THREE.Vector2(0.58, 0), new THREE.Vector2(0, 0.55)]);
    const roof = new THREE.ExtrudeGeometry(roofShape, { depth: 1.1, bevelEnabled: false }).translate(0, 1, -0.55).toNonIndexed();
    roof.deleteAttribute('uv'); walls.deleteAttribute('uv');
    const mark = (g, val) => g.setAttribute('aRoof', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(val), 1));
    mark(walls, 0); mark(roof, 1);
    const geo = mergeGeometries([walls, roof]);
    const NIGHT = this.night.toFixed(3);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.85 });
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aRoof; varying float vRoof; varying vec3 vHP; varying vec3 vHN; varying float vHS;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoof = aRoof; vHP = position; vHN = objectNormal; vHS = fract(instanceMatrix[3][0]*0.0137 + instanceMatrix[3][2]*0.0291);');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying float vRoof; varying vec3 vHP; varying vec3 vHN; varying float vHS; vec3 gEmit = vec3(0.0); const float NIGHT = ${NIGHT};`)
        .replace('#include <color_fragment>', `#include <color_fragment>
  if (vRoof > 0.5) {
    vec3 r1 = vec3(0.42,0.12,0.08), r2 = vec3(0.25,0.24,0.25), r3 = vec3(0.35,0.2,0.12);
    diffuseColor.rgb = vHS < 0.5 ? r1 : vHS < 0.8 ? r3 : r2;
    diffuseColor.rgb *= 0.85 + 0.15 * step(0.5, fract(vHP.z * 6.0));
  } else {
    float wnd = 0.0;
    if (abs(vHN.y) < 0.5) {
      float u = abs(vHN.x) > 0.5 ? vHP.z : vHP.x;
      wnd = step(0.3, fract(u * 3.0)) * step(fract(u * 3.0), 0.7) * step(0.35, fract(vHP.y * 1.0 + 0.0)) * step(fract(vHP.y), 0.75);
    }
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.08,0.09,0.1), wnd * 0.85);
    gEmit = vec3(1.0,0.7,0.4) * wnd * NIGHT * step(0.45, fract(vHS * 7.3 + u_dummy())) * 0.9;
  }`)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += gEmit;');
      sh.fragmentShader = sh.fragmentShader.replace('u_dummy()', '0.0');
    };
    const im = new THREE.InstancedMesh(geo, mat, Math.max(1, houses.length));
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);
    const wallCols = [0xf0e8d8, 0xe6d8bc, 0xd8c8a8, 0xf4f0e8, 0xc8b8a0, 0xe8dcc8, 0xd0d8d8];
    const col = new THREE.Color();
    houses.forEach((hh, i) => {
      q.setFromAxisAngle(Y, hh[6]);
      s.set(hh[3], hh[5], hh[4]);
      p.set(hh[0], hh[1] - 0.3, hh[2]);
      m.compose(p, q, s);
      im.setMatrixAt(i, m);
      im.setColorAt(i, col.setHex(wallCols[Math.floor(rnd() * wallCols.length)]));
      if (rnd() < 0.7) this.cityTrees.push([hh[0] + (rnd() - 0.5) * 30, hh[1] - 0.5, hh[2] + (rnd() - 0.5) * 30, 0.6 + rnd() * 0.5]);
    });
    im.count = houses.length;
    im.castShadow = true; im.receiveShadow = true; im.computeBoundingSphere();
    this.houses = im;
    this.scene.add(im);
  }

  _makeLightPoints(arr, opts = {}) {
    const n = arr.length;
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n), phase = new Float32Array(n), move = new Float32Array(n * 4);
    arr.forEach((L, i) => {
      pos.set([L.x, L.y, L.z], i * 3); col.set(L.c, i * 3); size[i] = L.s; phase[i] = L.ph || 0;
      if (L.m) move.set(L.m, i * 4);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('size', new THREE.BufferAttribute(size, 1));
    g.setAttribute('phase', new THREE.BufferAttribute(phase, 1));
    g.setAttribute('move', new THREE.BufferAttribute(move, 4));
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: this.uTime, uOn: { value: opts.on ?? this.night }, uPR: { value: this.renderer.getPixelRatio() }, ...this.fogUniforms() },
      vertexShader: `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        attribute vec3 color; attribute float size; attribute float phase; attribute vec4 move;
        uniform float uTime, uOn, uPR;
        varying vec3 vCol; varying float vA; varying vec3 vPV;
        void main(){
          vec3 p = position;
          if (move.w != 0.0) { float s = mod(phase * move.z + uTime * move.w, move.z); p.xz += move.xy * s; }
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float d = -mv.z;
          gl_PointSize = clamp(size * uPR * 220.0 / d, 1.2 * uPR, size * 3.0 * uPR);
          float blink = phase < 0.0 ? step(0.55, fract(uTime * 0.7 + phase)) : 1.0;
          vA = uOn * blink * (1.0 - smoothstep(25000.0, 45000.0, d));
          vA *= clamp(size * 220.0 / d / 1.2, 0.35, 1.0);
          vCol = color; vPV = mv.xyz;
          gl_Position = projectionMatrix * mv;
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: `
        #include <common>
        #include <logdepthbuf_pars_fragment>
        uniform vec3 fogColor; uniform float fogDensity;
        ${this.fogGLSL}
        varying vec3 vCol; varying float vA; varying vec3 vPV;
        void main(){
          #include <logdepthbuf_fragment>
          float r = length(gl_PointCoord - 0.5) * 2.0;
          float a = pow(max(0.0, 1.0 - r), 2.0) * vA;
          vec3 dW; float f = fogFactorH(vPV, dW);
          a *= 1.0 - f * 0.85;
          if (a < 0.004) discard;
          gl_FragColor = vec4(vCol * a, a);
        }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const pts = new THREE.Points(g, mat);
    pts.frustumCulled = false;
    pts.renderOrder = 4;
    this.scene.add(pts);
    return pts;
  }

  _cityLights() {
    if (this.night <= 0.05) return;
    const rnd = mulberry32(11);
    const L = [];
    const half = Math.ceil(CITY.r * 1.3 / 140);
    const sodium = [3.2, 1.7, 0.6], white = [2.6, 2.5, 2.2], red = [3.2, 0.25, 0.1];
    const lines = [];
    for (let k = -half; k <= half; k++) {
      const c = CITY.x + 70 + k * 140;
      for (const axis of [0, 1]) {
        let best = null, start = null;
        for (let t = -CITY.r * 1.35; t <= CITY.r * 1.35; t += 20) {
          const x = axis ? t : c, z = axis ? c : t;
          const inside = Math.hypot(x, z) < cityRad(Math.atan2(z, x)) - 60 && !this._inCore(x, z, 25);
          if (inside && start === null) start = t;
          if ((!inside || t + 20 > CITY.r * 1.35) && start !== null) {
            if (!best || t - start > best[1] - best[0]) best = [start, t];
            start = null;
          }
        }
        if (best && best[1] - best[0] > 100) lines.push({ axis, c, a: best[0], b: best[1] });
      }
    }
    for (const ln of lines) {
      const len = ln.b - ln.a;
      for (let t = ln.a; t < ln.b; t += 32) for (const s of [-9.5, 9.5]) {
        const x = ln.axis ? t : ln.c + s, z = ln.axis ? ln.c + s : t;
        L.push({ x, y: CITY_ELEV + 8, z, c: sodium, s: 2.2 });
      }
      const nCars = Math.floor(len / 38);
      for (let i = 0; i < nCars; i++) for (const dirS of [1, -1]) {
        const lane = dirS * 3.2;
        const sx = ln.axis ? ln.a : ln.c + lane, sz = ln.axis ? ln.c - lane : ln.a;
        const dx = ln.axis ? 1 : 0, dz = ln.axis ? 0 : 1;
        const startX = dirS > 0 ? sx : (ln.axis ? ln.b : sx), startZ = dirS > 0 ? sz : (ln.axis ? sz : ln.b);
        L.push({ x: startX, y: CITY_ELEV + 1, z: startZ, c: dirS > 0 ? white : red, s: 1.6, ph: rnd(), m: [dx * dirS, dz * dirS, len, (9 + rnd() * 7)] });
      }
    }
    const hx = HWY.bx - HWY.ax, hz = HWY.bz - HWY.az, hl = Math.hypot(hx, hz), ux = hx / hl, uz = hz / hl;
    for (let t = 0; t < hl; t += 45) for (const s of [-13, 13]) L.push({ x: HWY.ax + ux * t - uz * s, y: this.getHeight(HWY.ax + ux * t, HWY.az + uz * t) + 10, z: HWY.az + uz * t + ux * s, c: sodium, s: 2.4 });
    for (let i = 0; i < hl / 30; i++) for (const d of [1, -1]) {
      const sx = d > 0 ? HWY.ax : HWY.bx, sz = d > 0 ? HWY.az : HWY.bz;
      L.push({ x: sx - uz * 4 * d, y: CITY_ELEV - 4, z: sz + ux * 4 * d, c: d > 0 ? white : red, s: 1.8, ph: rnd(), m: [ux * d, uz * d, hl, 22 + rnd() * 8] });
    }
    for (const a of this.antennas) L.push({ x: a[0], y: CITY_ELEV + a[2] + a[3], z: a[1], c: [5, 0.2, 0.1], s: 3.5, ph: -rnd() });
    this.cityLightPts = this._makeLightPoints(L);
  }

  _airport() {
    const R = RUNWAY;
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 8192;
    const c = cv.getContext('2d');
    c.fillStyle = '#3a3b3d'; c.fillRect(0, 0, 256, 8192);
    for (let i = 0; i < 26000; i++) { const g = 45 + Math.random() * 25; c.fillStyle = `rgb(${g},${g},${g + 2})`; c.fillRect(Math.random() * 256, Math.random() * 8192, 2, 2 + Math.random() * 3); }
    for (const y0 of [300, R.len - 900]) for (let i = 0; i < 400; i++) {
      c.fillStyle = `rgba(15,15,15,${0.05 + Math.random() * 0.08})`;
      c.fillRect(128 + (Math.random() - 0.5) * 70, (y0 + Math.random() * 600) * 8192 / R.len, 3 + Math.random() * 4, 20 + Math.random() * 60);
    }
    const ppm = 8192 / R.len, ppw = 256 / R.w;
    c.fillStyle = '#e8e8e8';
    c.fillRect(1.5 * ppw, 0, 0.9 * ppw, 8192); c.fillRect(256 - 2.4 * ppw, 0, 0.9 * ppw, 8192);
    for (let y = 120; y < R.len - 120; y += 50) c.fillRect(128 - 0.45 * ppw, y * ppm, 0.9 * ppw, 30 * ppm);
    const keys = (y0, dir) => { for (let k = 0; k < 12; k++) { if (k === 5 || k === 6) continue; c.fillRect((4 + k * 4.4) * ppw, y0, 1.8 * ppw, dir * 30 * ppm); } };
    keys(6 * ppm, 1); keys(8192 - 6 * ppm, -1);
    c.save(); c.font = `bold ${Math.floor(26 * ppm)}px Arial`; c.textAlign = 'center';
    c.translate(128, 70 * ppm); c.fillText('09', 0, 0); c.restore();
    c.save(); c.font = `bold ${Math.floor(26 * ppm)}px Arial`; c.textAlign = 'center';
    c.translate(128, 8192 - 70 * ppm); c.rotate(Math.PI); c.fillText('27', 0, 0); c.restore();
    for (const y of [300, 450, 600, R.len - 300, R.len - 450, R.len - 600]) { c.fillRect(10 * ppw, y * ppm, 3 * ppw, 22 * ppm); c.fillRect(256 - 13 * ppw, y * ppm, 3 * ppw, 22 * ppm); }
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    const rw = new THREE.Mesh(new THREE.PlaneGeometry(R.w, R.len), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 }));
    rw.rotation.x = -Math.PI / 2; rw.rotation.z = Math.PI / 2;
    rw.position.set(R.x, R.elev + 0.25, R.z); rw.receiveShadow = true;
    this.scene.add(rw);
    const asph = new THREE.MeshStandardMaterial({ color: 0x4a4b4d, roughness: 0.9 });
    const tw = new THREE.Mesh(new THREE.PlaneGeometry(R.len, 24).rotateX(-Math.PI / 2), asph);
    tw.position.set(R.x, R.elev + 0.2, R.z - 180); tw.receiveShadow = true; this.scene.add(tw);
    for (const dx of [-R.len / 2 + 100, 0, R.len / 2 - 100]) {
      const c2 = new THREE.Mesh(new THREE.PlaneGeometry(24, 150).rotateX(-Math.PI / 2), asph);
      c2.position.set(R.x + dx, R.elev + 0.2, R.z - 105); c2.receiveShadow = true; this.scene.add(c2);
    }
    const apron = new THREE.Mesh(new THREE.PlaneGeometry(900, 200).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x6c6c68, roughness: 0.9 }));
    apron.position.set(R.x + 200, R.elev + 0.15, R.z - 300); apron.receiveShadow = true; this.scene.add(apron);
    this.apron = { x: R.x + 200, z: R.z - 300, y: R.elev + 0.15 };
    const hm = new THREE.MeshStandardMaterial({ color: 0x8a8f94, roughness: 0.5, metalness: 0.6 });
    for (let i = 0; i < 6; i++) {
      const g = new THREE.CylinderGeometry(22, 22, 50, 24, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateY(Math.PI / 2);
      const hg = new THREE.Mesh(g, hm); hg.position.set(R.x - 150 + i * 75, R.elev, R.z - 440);
      hg.castShadow = hg.receiveShadow = true; this.scene.add(hg);
    }
    const tower = new THREE.Group();
    const t1 = new THREE.Mesh(new THREE.CylinderGeometry(4, 5, 40, 16), new THREE.MeshStandardMaterial({ color: 0xd8d8d0, roughness: 0.7 }));
    t1.position.y = 20;
    const t2 = new THREE.Mesh(new THREE.CylinderGeometry(8, 6, 6, 16), new THREE.MeshStandardMaterial({ color: 0x223040, roughness: 0.1, metalness: 0.8, emissive: new THREE.Color(0.4, 0.5, 0.35).multiplyScalar(this.night) }));
    t2.position.y = 43;
    tower.add(t1, t2); tower.position.set(R.x + 700, R.elev, R.z - 420);
    tower.traverse(o => { o.castShadow = true; });
    this.scene.add(tower);
    const L = [];
    const y = R.elev + 0.6;
    for (let t = -R.len / 2; t <= R.len / 2; t += 60) for (const s of [-1, 1]) L.push({ x: R.x + t, y, z: R.z + s * (R.w / 2 + 1), c: [2.6, 2.4, 2.0], s: 1.6 });
    for (let k = -12; k <= 12; k++) {
      L.push({ x: R.x - R.len / 2 - 1, y, z: R.z + k * 2.2, c: [0.3, 3, 0.6], s: 1.6 });
      L.push({ x: R.x + R.len / 2 + 1, y, z: R.z + k * 2.2, c: [3, 0.3, 0.2], s: 1.6 });
    }
    for (let d = 60; d <= 900; d += 60) {
      for (let k = -2; k <= 2; k++) L.push({ x: R.x - R.len / 2 - d, y: this.getHeight(R.x - R.len / 2 - d, R.z) + 1.5, z: R.z + k * 3, c: [2.4, 2.4, 2.4], s: 1.6 });
      L.push({ x: R.x - R.len / 2 - d, y: this.getHeight(R.x - R.len / 2 - d, R.z) + 2.5, z: R.z, c: [6, 6, 6], s: 2.6, ph: -(1 - d / 900) * 0.5 });
    }
    for (let t = -R.len / 2; t <= R.len / 2; t += 50) L.push({ x: R.x + t, y: R.elev + 0.5, z: R.z - 192, c: [0.3, 0.6, 3.2], s: 1.3 });
    this.runwayLights = this._makeLightPoints(L, { on: 0.25 + 0.75 * this.night });
  }

  _trees() {
    const rnd = mulberry32(7);
    const colorize = (g, split, c1, c2) => {
      const n = g.attributes.position.count, col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const c = i < split ? c1 : c2;
        const k = i < split ? 1 : 0.8 + 0.4 * Math.random();
        col.set([c.r * k, c.g * k, c.b * k], i * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    };
    const trunk1 = new THREE.CylinderGeometry(0.25, 0.35, 2.4, 5).translate(0, 1.2, 0).toNonIndexed();
    const tN1 = trunk1.attributes.position.count;
    const con = mergeGeometries([trunk1,
      new THREE.ConeGeometry(2.4, 5, 8).translate(0, 4.4, 0).toNonIndexed(),
      new THREE.ConeGeometry(1.8, 4.2, 8).translate(0, 6.6, 0).toNonIndexed()]);
    con.deleteAttribute('uv');
    colorize(con, tN1, new THREE.Color(0x4a3526), new THREE.Color(0x1d3a1e));
    const trunk2 = new THREE.CylinderGeometry(0.3, 0.4, 3, 5).translate(0, 1.5, 0).toNonIndexed();
    const tN2 = trunk2.attributes.position.count;
    const leaf = mergeGeometries([trunk2,
      new THREE.IcosahedronGeometry(2.6, 1).scale(1, 0.85, 1).translate(0, 4.8, 0).toNonIndexed(),
      new THREE.IcosahedronGeometry(1.8, 0).translate(1.2, 5.6, 0.6).toNonIndexed()]);
    leaf.deleteAttribute('uv');
    colorize(leaf, tN2, new THREE.Color(0x4f3a28), new THREE.Color(0x3d5a23));
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true });
    const count = this.q.trees;
    const extra = this.cityTrees || [];
    const a = new THREE.InstancedMesh(con, mat, count), b = new THREE.InstancedMesh(leaf, mat, count + extra.length);
    const m = new THREE.Matrix4(), qq = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);
    const tint = new THREE.Color();
    let na = 0, nb = 0, tries = 0;
    const n = this.noise;
    while ((na < count || nb < count) && tries < count * 30) {
      tries++;
      const x = (rnd() - 0.5) * WORLD * 0.92, z = (rnd() - 0.5) * WORLD * 0.92;
      const h = this.getHeight(x, z);
      if (h < 6 || h > 1500) continue;
      if (Math.hypot(x - CITY.x, z - CITY.z) < cityRad(Math.atan2(z - CITY.z, x - CITY.x)) + 100) continue;
      if (Math.abs(x - RUNWAY.x) < RUNWAY.len / 2 + 400 && Math.abs(z - RUNWAY.z) < 700) continue;
      if (this.slope(x, z) > 0.7) continue;
      const forest = n.fbm(x / 1500 + 7.3, z / 1500 - 2.1, 3);
      if (forest < 0.05 && rnd() > 0.08) continue;
      const conifer = h > 450 || n.simplex(x / 3000, z / 3000) > 0.2;
      const s = 0.8 + rnd() * 1.1;
      sc.set(s, s * (0.8 + rnd() * 0.5), s);
      qq.setFromAxisAngle(Y, rnd() * 6.28);
      p.set(x, h - 0.5, z);
      m.compose(p, qq, sc);
      tint.setRGB(0.85 + rnd() * 0.3, 0.85 + rnd() * 0.3, 0.8 + rnd() * 0.2);
      if (conifer && na < count) { a.setColorAt(na, tint); a.setMatrixAt(na++, m); }
      else if (!conifer && nb < count) { b.setColorAt(nb, tint); b.setMatrixAt(nb++, m); }
    }
    for (const t of extra) {
      sc.setScalar(t[3]); qq.setFromAxisAngle(Y, rnd() * 6.28); p.set(t[0], t[1], t[2]);
      m.compose(p, qq, sc); tint.setRGB(0.9 + rnd() * 0.2, 0.95 + rnd() * 0.2, 0.85);
      b.setColorAt(nb, tint); b.setMatrixAt(nb++, m);
    }
    a.count = na; b.count = nb;
    a.receiveShadow = b.receiveShadow = true;
    a.castShadow = b.castShadow = this.q.shadows;
    a.computeBoundingSphere(); b.computeBoundingSphere();
    this.scene.add(a, b);
  }

  _cloudAtlas() {
    const S = 128, W = S * 2;
    const data = new Uint8Array(W * W * 4);
    const nz = makeNoise(5), rnd = mulberry32(17);
    for (let v = 0; v < 4; v++) {
      const blobs = [];
      const nb = 7 + Math.floor(rnd() * 6);
      for (let b = 0; b < nb; b++) {
        const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * 0.45;
        blobs.push([Math.cos(a) * r, Math.sin(a) * r * 0.8 + 0.05, 0.22 + rnd() * 0.25]);
      }
      const D = new Float32Array(S * S);
      for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
        const x = (i + 0.5) / S * 2 - 1, y = (j + 0.5) / S * 2 - 1;
        let s = 0;
        for (const [bx, by, br] of blobs) { const d2 = ((x - bx) ** 2 + (y - by) ** 2) / (br * br); s += Math.exp(-d2 * 1.6); }
        const n = nz.fbm(x * 3.2 + v * 11, y * 3.2 - v * 7, 5) * 0.5 + 0.5;
        const flatBase = 1 - Math.max(0, Math.min(1, (-0.55 - y) * 6));
        const n2 = nz.fbm(x * 9 + v * 3, y * 9 + v, 3) * 0.5 + 0.5;
        let d = (s * (0.6 + 0.6 * n) - 0.3 - (1 - Math.min(1, s)) * n2 * 0.35) * 1.15;
        d = Math.max(0, Math.min(1, d));
        d = d * d * (3 - 2 * d) * flatBase;
        d *= Math.max(0, Math.min(1, (0.97 - Math.hypot(x, y)) * 8));
        D[j * S + i] = d;
      }
      const ox = (v % 2) * S, oy = Math.floor(v / 2) * S;
      const H = (i, j) => Math.sqrt(D[Math.min(S - 1, Math.max(0, j)) * S + Math.min(S - 1, Math.max(0, i))]);
      for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
        const k = 2.2;
        let nx = -(H(i + 1, j) - H(i - 1, j)) * k, ny = -(H(i, j + 1) - H(i, j - 1)) * k, nzz = 0.6;
        const l = Math.hypot(nx, ny, nzz); nx /= l; ny /= l; nzz /= l;
        const p = ((oy + j) * W + ox + i) * 4;
        data[p] = (nx * 0.5 + 0.5) * 255; data[p + 1] = (ny * 0.5 + 0.5) * 255; data[p + 2] = (nzz * 0.5 + 0.5) * 255;
        data[p + 3] = D[j * S + i] * 255;
      }
    }
    const tex = new THREE.DataTexture(data, W, W, THREE.RGBAFormat);
    tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  }

  _clouds() {
    const tex = this._cloudAtlas();
    const rnd = mulberry32(3);
    const puffs = [];
    for (let i = 0; i < this.q.clouds; i++) {
      const cx = (rnd() - 0.5) * WORLD * 1.7, cz = (rnd() - 0.5) * WORLD * 1.7, cy = 2300 + rnd() * 1300;
      const big = 800 + rnd() * 1600;
      const np = 16 + Math.floor(rnd() * 18);
      const tall = 0.45 + rnd() * 0.55;
      const sx = 0.8 + rnd() * 0.5, sz = 0.6 + rnd() * 0.5;
      for (let k = 0; k < np; k++) {
        const a = rnd() * Math.PI * 2, r = Math.pow(rnd(), 0.65);
        const dome = Math.sqrt(Math.max(0, 1 - r * r));
        const yy = cy + big * tall * dome * Math.pow(rnd(), 0.6);
        const sh = (yy - cy) / (big * tall);
        const size = (420 + rnd() * 520) * (0.65 + 0.6 * dome) * (big / 1600 * 0.5 + 0.6);
        puffs.push([cx + Math.cos(a) * r * big * sx, yy + size * 0.18, cz + Math.sin(a) * r * big * sz, size, sh, Math.floor(rnd() * 4), (rnd() - 0.5) * 0.6]);
      }
    }
    for (let i = 0; i < this.q.clouds * 0.25; i++) {
      const cx = (rnd() - 0.5) * WORLD * 2.5, cz = (rnd() - 0.5) * WORLD * 2.5;
      for (let k = 0; k < 6; k++) puffs.push([cx + (rnd() - 0.5) * 6000, 9000 + rnd() * 800, cz + (rnd() - 0.5) * 2500, 1800 + rnd() * 1500, 1.4, Math.floor(rnd() * 4), rnd() * 6.28]);
    }
    const base = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index; geo.attributes.position = base.attributes.position; geo.attributes.uv = base.attributes.uv;
    const n = puffs.length;
    const off = new Float32Array(n * 3), size = new Float32Array(n), shade = new Float32Array(n), vr = new Float32Array(n * 2);
    this.cloudData = puffs;
    geo.setAttribute('iOff', new THREE.InstancedBufferAttribute(off, 3));
    geo.setAttribute('iSize', new THREE.InstancedBufferAttribute(size, 1));
    geo.setAttribute('iShade', new THREE.InstancedBufferAttribute(shade, 1));
    geo.setAttribute('iVar', new THREE.InstancedBufferAttribute(vr, 2));
    geo.instanceCount = n;
    const tp = this.tp;
    const hemi = new THREE.Color(tp.hemiSky);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        map: { value: tex }, uSun: { value: this.sunDir },
        uSunCol: { value: new THREE.Vector3(...tp.cloudSun) }, uShadowCol: { value: new THREE.Vector3(...tp.cloudShadow) },
        uSky: { value: new THREE.Vector3(hemi.r, hemi.g, hemi.b) },
        ...this.fogUniforms(),
      },
      vertexShader: `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        attribute vec3 iOff; attribute float iSize; attribute float iShade; attribute vec2 iVar;
        varying vec2 vUv; varying float vDist; varying float vShade; varying float vSize; varying vec3 vPV; varying vec3 vV;
        varying vec3 vT; varying vec3 vB; varying vec3 vZ;
        void main(){
          float v = iVar.x;
          vUv = (uv + vec2(mod(v, 2.0), floor(v / 2.0))) * 0.5;
          vShade = iShade; vSize = iSize;
          float c = cos(iVar.y), s = sin(iVar.y);
          float px = position.x * (iShade > 1.2 ? 1.0 : 1.4);
          vec2 q = vec2(px * c - position.y * s, px * s + position.y * c);
          vZ = normalize(cameraPosition - iOff);
          vec3 R = cross(vec3(0.0, 1.0, 0.0), vZ);
          R = length(R) < 1e-3 ? vec3(1.0, 0.0, 0.0) : normalize(R);
          vec3 U = cross(vZ, R);
          vec3 wp = iOff + (R * q.x + U * q.y) * iSize;
          vec4 mv = viewMatrix * vec4(wp, 1.0);
          vDist = -mv.z; vPV = mv.xyz;
          vT = R * c + U * s; vB = -R * s + U * c;
          vV = -vZ;
          gl_Position = projectionMatrix * mv;
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: `
        #include <common>
        #include <logdepthbuf_pars_fragment>
        uniform sampler2D map; uniform vec3 uSun, uSunCol, uShadowCol, uSky;
        uniform vec3 fogColor; uniform float fogDensity;
        ${this.fogGLSL}
        varying vec2 vUv; varying float vDist; varying float vShade; varying float vSize; varying vec3 vPV; varying vec3 vV;
        varying vec3 vT; varying vec3 vB; varying vec3 vZ;
        void main(){
          #include <logdepthbuf_fragment>
          vec4 t = texture2D(map, vUv);
          if (t.a < 0.01) discard;
          vec3 nl = t.rgb * 2.0 - 1.0;
          vec3 N = normalize(vT * nl.x + vB * nl.y + vZ * nl.z);
          float ndl = dot(N, uSun);
          float sh = clamp(vShade, 0.0, 1.0);
          float lit = clamp(ndl * 0.3 + 0.7, 0.0, 1.0) * (0.35 + 0.65 * sh);
          vec3 amb = mix(uShadowCol * 0.8, uShadowCol * 0.6 + uSky * 0.45, clamp(sh * 0.7 + N.y * 0.3, 0.0, 1.0));
          vec3 col = amb + uSunCol * lit * 0.85;
          float fs = pow(max(dot(normalize(vV), uSun), 0.0), 8.0);
          col += uSunCol * fs * (1.0 - t.a) * 2.2;
          float a = t.a * ${(0.95 - 0.2 * this.night).toFixed(2)};
          a *= smoothstep(0.0, vSize * 0.6, vDist);
          col = applyFogH(col, vPV);
          a *= 1.0 - smoothstep(60000.0, 90000.0, vDist);
          if (a < 0.01) discard;
          gl_FragColor = vec4(col, a);
          #include <colorspace_fragment>
        }`,
      transparent: true, depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    this.clouds = mesh; this.cloudOff = off; this.cloudSize = size; this.cloudShade = shade; this.cloudVar = vr;
    this._sortIdx = puffs.map((_, i) => i);
    this.scene.add(mesh);
    this._sortClouds({ position: new THREE.Vector3() });
  }

  _stars() {
    const n = 2500, pos = new Float32Array(n * 3), rnd = mulberry32(9);
    for (let i = 0; i < n; i++) {
      const u = rnd(), v = rnd() * 0.95 + 0.05;
      const th = u * Math.PI * 2, y = v;
      const r = Math.sqrt(1 - y * y);
      pos.set([Math.cos(th) * r * 150000, y * 150000, Math.sin(th) * r * 150000], i * 3);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const pts = new THREE.Points(g, new THREE.PointsMaterial({ color: new THREE.Color(1.6, 1.6, 1.8), size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0.8, fog: false, depthWrite: false }));
    pts.renderOrder = -9; pts.frustumCulled = false;
    this.stars = pts;
    this.scene.add(pts);
  }

  _sortClouds(cam) {
    const p = this.cloudData, c = cam.position;
    const idx = this._sortIdx;
    const d = this._cd || (this._cd = new Float32Array(p.length));
    for (let i = 0; i < p.length; i++) { const q = p[i]; d[i] = (q[0] - c.x) ** 2 + (q[1] - c.y) ** 2 + (q[2] - c.z) ** 2; }
    idx.sort((a, b) => d[b] - d[a]);
    for (let k = 0; k < idx.length; k++) {
      const q = p[idx[k]];
      this.cloudOff[k * 3] = q[0]; this.cloudOff[k * 3 + 1] = q[1]; this.cloudOff[k * 3 + 2] = q[2];
      this.cloudSize[k] = q[3]; this.cloudShade[k] = q[4]; this.cloudVar[k * 2] = q[5]; this.cloudVar[k * 2 + 1] = q[6];
    }
    const g = this.clouds.geometry;
    g.attributes.iOff.needsUpdate = true; g.attributes.iSize.needsUpdate = true; g.attributes.iShade.needsUpdate = true; g.attributes.iVar.needsUpdate = true;
  }

  sunVisibility(pos) {
    const d = this.sunDir;
    if (d.y < -0.02) return 0;
    for (let t = 30; t < 30000; t *= 1.35) {
      const x = pos.x + d.x * t, y = pos.y + d.y * t, z = pos.z + d.z * t;
      if (y < this.getHeight(x, z)) return 0;
    }
    let vis = 1;
    const p = this.cloudData;
    for (let i = 0; i < p.length; i += 1) {
      const q = p[i];
      const ox = q[0] - pos.x, oy = q[1] - pos.y, oz = q[2] - pos.z;
      const t = ox * d.x + oy * d.y + oz * d.z;
      if (t < 0) continue;
      const r = q[3] * 0.38;
      const dx = ox - d.x * t, dy = oy - d.y * t, dz = oz - d.z * t;
      const dd = dx * dx + dy * dy + dz * dz;
      if (dd < r * r) { vis *= 0.55 + 0.45 * Math.sqrt(dd) / r; if (vis < 0.05) return 0; }
    }
    return vis;
  }

  update(dt, cam, focus) {
    this.time += dt;
    this.uTime.value = this.time;
    this.sky.position.copy(cam.position);
    if (this.stars) this.stars.position.copy(cam.position);
    if (focus) {
      this.sun.target.position.copy(focus);
      this.sun.position.copy(focus).addScaledVector(this.lightDir, 3000);
    }
    if (this._waterShader) this._waterShader.uniforms.uOff.value.set(this.time * 0.004, this.time * 0.0025);
    this.waterNormals[0].offset.set(this.time * -0.006, this.time * 0.003);
    this._cf = (this._cf || 0) + 1;
    if (this._cf % 20 === 0) this._sortClouds(cam);
    if (this._cf % 8 === 0) this._updateReal(cam);
  }
}

export function glslHash(x, y) {
  const fr = (v) => v - Math.floor(v);
  let px = fr(x * 123.34), py = fr(y * 456.21);
  const dd = px * (px + 45.32) + py * (py + 45.32);
  px += dd; py += dd;
  return fr(px * py);
}
