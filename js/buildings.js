import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const FILES = {
  core: 'models/buildings/city_pack_8.glb',
  pack: 'models/buildings/building_pack.glb',
  nyc: 'models/buildings/building_buildify_nyc.glb',
};
const PACK_CUTS = [-563, -401, -201, -54, 74];
const PACK_SCALE = 0.1, CORE_SCALE = 0.025, NYC_SCALE = 1;

export const bldUniforms = { uNightEmit: { value: 0 } };

// Modeller yüklenmeden şehir yerleşimi kurulabilsin diye ölçülmüş sabitler (metre; roof = ana çatı yüksekliği)
export const BLD_LAYOUT = {
  hull: [[-938, -158.4], [-537.5, -563.8], [-88.1, -1018.6], [830.6, -110.9], [938, 1018], [937.4, 1018.6], [77.2, 844.5], [-493.4, 280.8]],
  protos: [
    { name: 'pack0', kind: 'pack', w: 15.29, d: 13.44, roof: 16.95 },
    { name: 'pack1', kind: 'pack', w: 16.21, d: 12.17, roof: 20.02 },
    { name: 'pack2', kind: 'pack', w: 19.89, d: 14.55, roof: 9.42 },
    { name: 'pack3', kind: 'pack', w: 15.65, d: 15.66, roof: 18.97 },
    { name: 'pack4', kind: 'pack', w: 12.76, d: 12.14, roof: 15.48 },
    { name: 'pack5', kind: 'pack', w: 19.3, d: 13.25, roof: 13.04 },
    { name: 'nyc', kind: 'nyc', w: 48.43, d: 27.48, roof: 18 },
  ],
};

export async function loadBuildingAssets(texMax, onProgress, lite = false) {
  const loader = new GLTFLoader();
  const keys = Object.keys(FILES).filter(k => !lite || k !== 'nyc');
  const g = {};
  let done = 0;
  await Promise.all(keys.map(k => loader.loadAsync(FILES[k]).then(r => {
    g[k] = r.scene;
    onProgress && onProgress(++done / keys.length);
  })));
  const shrunk = new WeakSet();
  for (const k of keys) prepMaterials(g[k], texMax, shrunk);
  return {
    core: prepCore(g.core),
    protos: [
      ...splitPack(g.pack).map((p, i) => ({ ...p, kind: 'pack', name: 'pack' + i })),
      ...(g.nyc ? [{ ...makeProto(bake(g.nyc), NYC_SCALE), kind: 'nyc', name: 'nyc' }] : []),
    ],
  };
}

function shrink(t, max, done) {
  if (!t || !t.image || done.has(t.source)) return;
  done.add(t.source);
  t.anisotropy = 4;
  const im = t.image, w = im.width, h = im.height;
  if (!w || Math.max(w, h) <= max) return;
  const k = max / Math.max(w, h);
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(w * k)); cv.height = Math.max(1, Math.round(h * k));
  cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
  t.image = cv; t.needsUpdate = true;
  if (im.close) im.close();
}

function prepMaterials(root, texMax, done) {
  const cache = new Map();
  root.traverse(o => {
    if (!o.isMesh) return;
    const m = o.material;
    if (cache.has(m)) { o.material = cache.get(m); return; }
    for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap']) shrink(m[key], texMax, done);
    const s = new THREE.MeshStandardMaterial({
      name: m.name, color: m.color, map: m.map, normalMap: m.normalMap,
      roughnessMap: m.roughnessMap, metalnessMap: m.metalnessMap, aoMap: m.aoMap,
      emissive: m.emissive, emissiveMap: m.emissiveMap,
      roughness: Math.max(0.3, m.roughness ?? 0.8),
      metalness: m.metalnessMap ? (m.metalness ?? 0) : Math.min(0.4, m.metalness ?? 0),
      transparent: m.transparent, opacity: m.opacity, alphaTest: m.alphaTest, side: m.side,
    });
    if (m.normalScale) s.normalScale.copy(m.normalScale);
    s.onBeforeCompile = (sh) => {
      sh.uniforms.uNightEmit = bldUniforms.uNightEmit;
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uNightEmit;')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
totalEmissiveRadiance += diffuseColor.rgb * uNightEmit * 0.3;
#ifdef USE_MAP
if (uNightEmit > 0.0) {
  float lt = dot(texture2D(map, vMapUv).rgb, vec3(0.3, 0.59, 0.11));
  float lb = dot(textureLod(map, vMapUv, 4.0).rgb, vec3(0.3, 0.59, 0.11)) + 0.02;
  vec3 nw = inverseTransformDirection(normal, viewMatrix);
  float win = smoothstep(0.85, 0.55, lt / lb) * (1.0 - smoothstep(0.3, 0.6, abs(nw.y)));
  vec2 cell = floor(vMapUv * 40.0);
  float on = step(fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453), 0.45);
  vec3 wc = mix(vec3(1.0, 0.68, 0.38), vec3(0.85, 0.9, 1.0), step(0.7, fract(cell.x * 0.37 + cell.y * 0.71)));
  totalEmissiveRadiance += wc * win * on * uNightEmit * 10.0;
}
#endif`);
    };
    cache.set(m, s);
    o.material = s;
  });
}

function bake(root) {
  root.updateMatrixWorld(true);
  const out = [];
  root.traverse(o => {
    if (!o.isMesh) return;
    const geo = o.geometry.clone().applyMatrix4(o.matrixWorld);
    geo.computeBoundingBox();
    const b = geo.boundingBox;
    if (b.max.y - b.min.y < 0.5 && b.min.y < 1) return;
    out.push({ geo, mat: o.material });
  });
  return out;
}

function splitPack(root) {
  const buckets = Array.from({ length: PACK_CUTS.length + 1 }, () => []);
  const bucketOf = (x) => { let b = 0; while (b < PACK_CUTS.length && x > PACK_CUTS[b]) b++; return b; };
  for (const { geo, mat } of bake(root)) {
    const bb = geo.boundingBox;
    if (bb.max.x - bb.min.x < 250) { buckets[bucketOf((bb.min.x + bb.max.x) / 2)].push({ geo, mat }); continue; }
    const g = geo.index ? geo.toNonIndexed() : geo;
    const pos = g.attributes.position, tris = pos.count / 3;
    const which = new Int8Array(tris);
    for (let t = 0; t < tris; t++) {
      which[t] = bucketOf((pos.getX(t * 3) + pos.getX(t * 3 + 1) + pos.getX(t * 3 + 2)) / 3);
    }
    for (let b = 0; b < buckets.length; b++) {
      let n = 0; for (let t = 0; t < tris; t++) if (which[t] === b) n++;
      if (!n) continue;
      const sub = new THREE.BufferGeometry();
      for (const [name, attr] of Object.entries(g.attributes)) {
        const isz = attr.itemSize, src = attr.array;
        const dst = new src.constructor(n * 3 * isz);
        let k = 0;
        for (let t = 0; t < tris; t++) if (which[t] === b) { dst.set(src.subarray(t * 3 * isz, (t + 1) * 3 * isz), k); k += 3 * isz; }
        sub.setAttribute(name, new THREE.BufferAttribute(dst, isz, attr.normalized));
      }
      buckets[b].push({ geo: sub, mat });
    }
  }
  return buckets.filter(b => b.length).map(parts => makeProto(parts, PACK_SCALE));
}

function makeProto(parts, scale) {
  const box = new THREE.Box3();
  for (const p of parts) { p.geo.computeBoundingBox(); box.union(p.geo.boundingBox); }
  const c = box.getCenter(new THREE.Vector3());
  const m = new THREE.Matrix4().makeScale(scale, scale, scale).multiply(new THREE.Matrix4().makeTranslation(-c.x, -box.min.y, -c.z));
  const byMat = new Map();
  for (const p of parts) {
    p.geo.applyMatrix4(m);
    if (!byMat.has(p.mat)) byMat.set(p.mat, []);
    byMat.get(p.mat).push(p.geo);
  }
  const out = [];
  for (const [mat, geos] of byMat) {
    let geo = null;
    if (geos.length > 1) { try { geo = mergeGeometries(geos.map(g => g.index ? g.toNonIndexed() : g)); } catch (e) { geo = null; } }
    if (geo) out.push({ geo, mat }); else geos.forEach(g => out.push({ geo: g, mat }));
  }
  let tris = 0;
  for (const p of out) { p.geo.computeBoundingSphere(); tris += (p.geo.index ? p.geo.index.count : p.geo.attributes.position.count) / 3; }
  const s = box.getSize(new THREE.Vector3()).multiplyScalar(scale);
  return { parts: out, w: s.x, d: s.z, h: s.y, tris };
}

function prepCore(root) {
  const group = new THREE.Group();
  const inner = new THREE.Group();
  inner.add(root);
  inner.scale.setScalar(CORE_SCALE);
  group.add(inner);
  group.updateMatrixWorld(true);
  const b = new THREE.Box3().setFromObject(group);
  const c = b.getCenter(new THREE.Vector3());
  inner.position.set(-c.x, -b.min.y, -c.z);
  group.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return { group };
}

export function convexHullXZ(pts) {
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], hi = [];
  for (const p of pts) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], p) <= 0) hi.pop(); hi.push(p); }
  hi.pop(); lo.pop();
  return lo.concat(hi);
}

export function hullDist(h, x, z) {
  let d = Infinity;
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length];
    const ex = b[0] - a[0], ez = b[1] - a[1], L = Math.hypot(ex, ez);
    if (L < 0.5) continue;
    d = Math.min(d, ((x - a[0]) * ez - (z - a[1]) * ex) / L * -1);
  }
  return d;
}
