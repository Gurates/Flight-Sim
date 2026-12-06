import * as THREE from 'three';

function softTexture() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.4, 'rgba(255,255,255,0.6)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g; c.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(cv);
}
function smokeTexture() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const c = cv.getContext('2d');
  for (let i = 0; i < 40; i++) {
    const x = 64 + (Math.random() - 0.5) * 50, y = 64 + (Math.random() - 0.5) * 50, r = 14 + Math.random() * 26;
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(255,255,255,0.22)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g; c.fillRect(0, 0, 128, 128);
  }
  return new THREE.CanvasTexture(cv);
}

class ParticleSystem {
  constructor(scene, max, additive, tex, world) {
    this.max = max; this.n = 0;
    this.p = new Float32Array(max * 3); this.v = new Float32Array(max * 3);
    this.life = new Float32Array(max); this.maxLife = new Float32Array(max);
    this.s0 = new Float32Array(max); this.s1 = new Float32Array(max);
    this.c0 = new Float32Array(max * 4); this.c1 = new Float32Array(max * 4);
    this.drag = new Float32Array(max); this.grav = new Float32Array(max); this.rot = new Float32Array(max);
    const base = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index; geo.attributes.position = base.attributes.position; geo.attributes.uv = base.attributes.uv;
    this.aPos = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.aSR = new THREE.InstancedBufferAttribute(new Float32Array(max * 2), 2).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iPos', this.aPos); geo.setAttribute('iCol', this.aCol); geo.setAttribute('iSR', this.aSR);
    geo.instanceCount = 0;
    this.geo = geo;
    const tint = world ? world.tp.tint : [1, 1, 1];
    const mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: tex }, uTint: { value: new THREE.Vector3(...tint) }, ...(world ? world.fogUniforms() : { fogColor: { value: new THREE.Color() }, fogDensity: { value: 0 } }) },
      vertexShader: `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        attribute vec3 iPos; attribute vec4 iCol; attribute vec2 iSR;
        varying vec2 vUv; varying vec4 vCol; varying vec3 vPV;
        void main(){
          vUv = uv; vCol = iCol;
          vec4 mv = modelViewMatrix * vec4(iPos, 1.0);
          float c = cos(iSR.y), s = sin(iSR.y);
          vec2 q = vec2(position.x*c - position.y*s, position.x*s + position.y*c);
          mv.xy += q * iSR.x;
          vPV = mv.xyz;
          gl_Position = projectionMatrix * mv;
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: `
        #include <common>
        #include <logdepthbuf_pars_fragment>
        uniform sampler2D map; uniform vec3 uTint; uniform vec3 fogColor; uniform float fogDensity;
        ${world ? world.fogGLSL : 'vec3 applyFogH(vec3 c, vec3 p){ return c; } float fogFactorH(vec3 p, out vec3 d){ d = vec3(0.0); return 0.0; }'}
        varying vec2 vUv; varying vec4 vCol; varying vec3 vPV;
        void main(){
          #include <logdepthbuf_fragment>
          vec4 t = texture2D(map, vUv);
          float a = t.a * vCol.a;
          if (a < 0.003) discard;
          ${additive
            ? 'vec3 dW; float f = fogFactorH(vPV, dW); a *= 1.0 - f * 0.9; gl_FragColor = vec4(vCol.rgb * a, a);'
            : 'vec3 col = applyFogH(vCol.rgb * t.rgb * uTint, vPV); gl_FragColor = vec4(col, a);'}
        }`,
      transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 7 : 6;
    scene.add(this.mesh);
  }
  emit(x, y, z, vx, vy, vz, life, s0, s1, c0, c1, drag = 0, grav = 0) {
    let i;
    if (this.n < this.max) i = this.n++;
    else i = Math.floor(Math.random() * this.max);
    this.p[i * 3] = x; this.p[i * 3 + 1] = y; this.p[i * 3 + 2] = z;
    this.v[i * 3] = vx; this.v[i * 3 + 1] = vy; this.v[i * 3 + 2] = vz;
    this.life[i] = 0; this.maxLife[i] = life; this.s0[i] = s0; this.s1[i] = s1;
    this.c0.set(c0, i * 4); this.c1.set(c1, i * 4);
    this.drag[i] = drag; this.grav[i] = grav; this.rot[i] = Math.random() * 6.28;
  }
  update(dt) {
    let i = 0;
    while (i < this.n) {
      this.life[i] += dt;
      if (this.life[i] >= this.maxLife[i]) {
        const j = --this.n;
        if (i !== j) {
          this.p.copyWithin(i * 3, j * 3, j * 3 + 3); this.v.copyWithin(i * 3, j * 3, j * 3 + 3);
          this.life[i] = this.life[j]; this.maxLife[i] = this.maxLife[j]; this.s0[i] = this.s0[j]; this.s1[i] = this.s1[j];
          this.c0.copyWithin(i * 4, j * 4, j * 4 + 4); this.c1.copyWithin(i * 4, j * 4, j * 4 + 4);
          this.drag[i] = this.drag[j]; this.grav[i] = this.grav[j]; this.rot[i] = this.rot[j];
        }
        continue;
      }
      const k = Math.exp(-this.drag[i] * dt);
      this.v[i * 3] *= k; this.v[i * 3 + 1] = this.v[i * 3 + 1] * k - this.grav[i] * dt; this.v[i * 3 + 2] *= k;
      this.p[i * 3] += this.v[i * 3] * dt; this.p[i * 3 + 1] += this.v[i * 3 + 1] * dt; this.p[i * 3 + 2] += this.v[i * 3 + 2] * dt;
      i++;
    }
    const P = this.aPos.array, C = this.aCol.array, S = this.aSR.array;
    for (let i = 0; i < this.n; i++) {
      const t = this.life[i] / this.maxLife[i];
      P[i * 3] = this.p[i * 3]; P[i * 3 + 1] = this.p[i * 3 + 1]; P[i * 3 + 2] = this.p[i * 3 + 2];
      for (let c = 0; c < 4; c++) C[i * 4 + c] = this.c0[i * 4 + c] + (this.c1[i * 4 + c] - this.c0[i * 4 + c]) * t;
      S[i * 2] = this.s0[i] + (this.s1[i] - this.s0[i]) * Math.sqrt(t);
      S[i * 2 + 1] = this.rot[i] + t * 0.6;
    }
    this.aPos.needsUpdate = true; this.aCol.needsUpdate = true; this.aSR.needsUpdate = true;
    this.geo.instanceCount = this.n;
  }
}

const MAX_DEBRIS = 120;

export class Effects {
  constructor(scene, world) {
    this.scene = scene; this.world = world;
    this.fire = new ParticleSystem(scene, 7000, true, softTexture(), world);
    this.smoke = new ParticleSystem(scene, 11000, false, smokeTexture(), world);
    this.maxTracers = 3000;
    const tg = new THREE.BufferGeometry();
    this.tracerPos = new Float32Array(this.maxTracers * 6);
    this.tracerCol = new Float32Array(this.maxTracers * 6);
    tg.setAttribute('position', new THREE.BufferAttribute(this.tracerPos, 3).setUsage(THREE.DynamicDrawUsage));
    tg.setAttribute('color', new THREE.BufferAttribute(this.tracerCol, 3).setUsage(THREE.DynamicDrawUsage));
    this.tracers = new THREE.LineSegments(tg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    this.tracers.frustumCulled = false;
    scene.add(this.tracers);
    this.lights = [];
    for (let i = 0; i < 2; i++) {
      const l = new THREE.PointLight(0xffaa55, 0, 900, 1.6);
      l.userData.t = 0; scene.add(l); this.lights.push(l);
    }
    this.muzzleLight = new THREE.PointLight(0xffc070, 0, 60, 1.5);
    scene.add(this.muzzleLight);
    this.muzzleT = 0;
    this.abLight = new THREE.PointLight(0xff8a40, 0, 220, 1.1);
    scene.add(this.abLight);
    const dg = new THREE.BoxGeometry(1, 1, 1);
    this.debrisMesh = new THREE.InstancedMesh(dg, new THREE.MeshStandardMaterial({ color: 0x3a3c40, roughness: 0.6, metalness: 0.7 }), MAX_DEBRIS);
    this.debrisMesh.count = 0; this.debrisMesh.frustumCulled = false;
    this.debrisMesh.castShadow = true;
    scene.add(this.debrisMesh);
    this.debris = [];
    this.wrecks = [];
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._e = new THREE.Euler(); this._s = new THREE.Vector3(); this._p = new THREE.Vector3();
  }

  setTracers(bullets) {
    const P = this.tracerPos, C = this.tracerCol;
    let n = 0;
    for (const b of bullets) {
      if (n >= this.maxTracers) break;
      const k = n * 6, L = b.caliber > 25 ? 0.03 : 0.022;
      P[k] = b.p.x; P[k + 1] = b.p.y; P[k + 2] = b.p.z;
      P[k + 3] = b.p.x - b.v.x * L; P[k + 4] = b.p.y - b.v.y * L; P[k + 5] = b.p.z - b.v.z * L;
      const br = b.tracer ? 14 : 1.5;
      C[k] = br * b.col[0]; C[k + 1] = br * b.col[1]; C[k + 2] = br * b.col[2];
      C[k + 3] = 0; C[k + 4] = 0; C[k + 5] = 0;
      n++;
    }
    const g = this.tracers.geometry;
    g.setDrawRange(0, n * 2);
    g.attributes.position.needsUpdate = true; g.attributes.color.needsUpdate = true;
  }

  flash(pos, intensity = 8e5, dur = 0.5) {
    const l = this.lights.reduce((a, b) => (a.userData.t < b.userData.t ? a : b));
    l.position.copy(pos); l.userData.t = dur; l.userData.d = dur; l.userData.i = intensity;
  }

  muzzle(pos, dir, vel, big) {
    const s = big ? 1.6 : 1;
    for (let i = 0; i < 2; i++) {
      const sp = 20 + Math.random() * 40;
      this.fire.emit(pos.x + dir.x * i * 0.8, pos.y + dir.y * i * 0.8, pos.z + dir.z * i * 0.8, vel.x + dir.x * sp, vel.y + dir.y * sp, vel.z + dir.z * sp,
        0.04 + Math.random() * 0.03, 1.3 * s, 0.6 * s, [7, 4, 1.6, 1], [3, 1, 0.2, 0], 0, 0);
    }
    if (Math.random() < 0.3) this.smoke.emit(pos.x, pos.y, pos.z, vel.x * 0.9, vel.y * 0.9, vel.z * 0.9, 0.6, 0.5, 3, [0.6, 0.6, 0.6, 0.25], [0.7, 0.7, 0.7, 0], 3, 0);
    this.muzzleLight.position.copy(pos);
    this.muzzleT = 0.05;
  }

  explosion(pos, vel, scale = 1, debris = 0) {
    const vx = vel ? vel.x * 0.3 : 0, vy = vel ? vel.y * 0.3 : 0, vz = vel ? vel.z * 0.3 : 0;
    this.fire.emit(pos.x, pos.y, pos.z, vx, vy, vz, 0.14, 16 * scale, 34 * scale, [5, 3.4, 1.8, 1], [2, 0.8, 0.2, 0], 0, 0);
    for (let i = 0; i < 70 * scale; i++) {
      const d = randDir(), sp = (10 + Math.random() * 45) * scale;
      this.fire.emit(pos.x, pos.y, pos.z, vx + d.x * sp, vy + d.y * sp, vz + d.z * sp, 0.6 + Math.random() * 1.0,
        6 * scale, 24 * scale, [4, 2.2, 0.8, 1], [1.2, 0.3, 0.05, 0], 2.5, -2);
    }
    for (let i = 0; i < 45 * scale; i++) {
      const d = randDir(), sp = (5 + Math.random() * 25) * scale;
      this.smoke.emit(pos.x, pos.y, pos.z, vx + d.x * sp, vy + d.y * sp + 3, vz + d.z * sp, 4 + Math.random() * 6,
        10 * scale, 50 * scale, [0.12, 0.11, 0.1, 0.85], [0.32, 0.31, 0.3, 0], 1.2, -1.5);
    }
    for (let i = 0; i < 50 * scale; i++) {
      const d = randDir(), sp = 60 + Math.random() * 140;
      this.fire.emit(pos.x, pos.y, pos.z, vx + d.x * sp, vy + d.y * sp, vz + d.z * sp, 0.8 + Math.random() * 1.2,
        1.2, 0.4, [5, 3, 1, 1], [2, 0.5, 0.1, 0], 0.6, 9.8);
    }
    for (let i = 0; i < debris; i++) this._addDebris(pos, vel, scale);
    this.flash(pos, 1.2e6 * scale, 0.6);
    this.onExplosion && this.onExplosion(pos, scale);
  }

  _addDebris(pos, vel, scale) {
    if (this.debris.length >= MAX_DEBRIS) this.debris.shift();
    const d = randDir(), sp = 25 + Math.random() * 70;
    this.debris.push({
      p: pos.clone(), v: new THREE.Vector3(d.x * sp, d.y * sp + 15, d.z * sp).addScaledVector(vel || this._p.set(0, 0, 0), 0.5),
      r: new THREE.Vector3(Math.random() * 6, Math.random() * 6, Math.random() * 6), w: new THREE.Vector3((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14),
      s: new THREE.Vector3(0.4 + Math.random() * 1.6, 0.1 + Math.random() * 0.4, 0.3 + Math.random() * 1.2).multiplyScalar(scale),
      life: 6 + Math.random() * 6, fire: Math.random() < 0.7, acc: 0,
    });
  }

  wreck(pos, big = 1) {
    if (this.wrecks.length > 10) this.wrecks.shift();
    this.wrecks.push({ p: pos.clone(), t: 0, life: 50 + Math.random() * 25, big, acc: 0 });
    for (let i = 0; i < 40 * big; i++) {
      const a = Math.random() * 6.28, sp = 30 + Math.random() * 40;
      this.smoke.emit(pos.x, pos.y + 1, pos.z, Math.cos(a) * sp, 2 + Math.random() * 4, Math.sin(a) * sp, 3 + Math.random() * 2, 6, 22, [0.42, 0.37, 0.3, 0.7], [0.5, 0.46, 0.4, 0], 1.6, 0);
    }
  }

  smallHit(pos) {
    for (let i = 0; i < 8; i++) {
      const d = randDir(), sp = 20 + Math.random() * 50;
      this.fire.emit(pos.x, pos.y, pos.z, d.x * sp, d.y * sp, d.z * sp, 0.25 + Math.random() * 0.25, 1.6, 0.3, [6, 3.5, 1.2, 1], [2, 0.6, 0.1, 0], 2, 5);
    }
    this.fire.emit(pos.x, pos.y, pos.z, 0, 0, 0, 0.07, 4, 6, [8, 6, 3, 1], [2, 1, 0.3, 0], 0, 0);
    this.smoke.emit(pos.x, pos.y, pos.z, 0, 2, 0, 1.5, 2, 8, [0.2, 0.2, 0.2, 0.6], [0.4, 0.4, 0.4, 0], 1, 0);
  }

  groundHit(pos, water) {
    const c0 = water ? [0.9, 0.95, 1.0, 0.7] : [0.45, 0.38, 0.28, 0.7];
    for (let i = 0; i < 3; i++)
      this.smoke.emit(pos.x, pos.y, pos.z, (Math.random() - 0.5) * 8, 6 + Math.random() * 10, (Math.random() - 0.5) * 8, 1.4, 2, 7, c0, [c0[0], c0[1], c0[2], 0], 2, 6);
    if (!water && Math.random() < 0.3) this.fire.emit(pos.x, pos.y + 0.3, pos.z, 0, 4, 0, 0.08, 2, 1, [6, 4, 2, 1], [1, 0.5, 0.1, 0], 0, 0);
  }

  update(dt) {
    this.fire.update(dt); this.smoke.update(dt);
    for (const l of this.lights) {
      if (l.userData.t > 0) {
        l.userData.t -= dt;
        const k = Math.max(0, l.userData.t / l.userData.d);
        l.intensity = k * k * l.userData.i;
      } else l.intensity = 0;
    }
    this.muzzleT -= dt;
    this.muzzleLight.intensity = this.muzzleT > 0 ? 3500 * (0.6 + Math.random() * 0.6) : 0;

    const world = this.world, M = this._m, q = this._q, e = this._e;
    let n = 0;
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.life -= dt;
      if (d.life <= 0) { this.debris.splice(i, 1); continue; }
      if (!d.rest) {
        d.v.y -= 9.81 * dt; d.v.multiplyScalar(Math.exp(-0.25 * dt));
        d.p.addScaledVector(d.v, dt);
        d.r.addScaledVector(d.w, dt);
        const gh = world ? world.ground(d.p.x, d.p.z).h : 0;
        if (d.p.y < gh + 0.3) { d.p.y = gh + 0.3; d.rest = true; d.life = Math.min(d.life, 20); }
        d.acc += dt * 30;
        while (d.acc > 1) {
          d.acc--;
          this.smoke.emit(d.p.x, d.p.y, d.p.z, 0, 1, 0, 2.5, 1.2, 7, [0.1, 0.1, 0.1, 0.6], [0.3, 0.3, 0.3, 0], 0.5, -0.5);
          if (d.fire) this.fire.emit(d.p.x, d.p.y, d.p.z, d.v.x * 0.1, d.v.y * 0.1, d.v.z * 0.1, 0.25, 1.6, 0.6, [5, 2.2, 0.6, 1], [1, 0.2, 0, 0], 0, 0);
        }
      } else if (d.fire && Math.random() < dt * 8) {
        this.fire.emit(d.p.x, d.p.y, d.p.z, 0, 2, 0, 0.5, 1.2, 0.4, [4, 1.8, 0.5, 1], [1, 0.2, 0, 0], 0, -1);
      }
      e.set(d.r.x, d.r.y, d.r.z); q.setFromEuler(e);
      M.compose(d.p, q, d.s);
      this.debrisMesh.setMatrixAt(n++, M);
    }
    this.debrisMesh.count = n;
    this.debrisMesh.instanceMatrix.needsUpdate = true;

    for (let i = this.wrecks.length - 1; i >= 0; i--) {
      const w = this.wrecks[i];
      w.t += dt;
      if (w.t > w.life) { this.wrecks.splice(i, 1); continue; }
      const k = 1 - w.t / w.life;
      w.acc += dt * 26 * k * w.big;
      while (w.acc > 1) {
        w.acc--;
        const ox = (Math.random() - 0.5) * 12 * w.big, oz = (Math.random() - 0.5) * 12 * w.big;
        this.fire.emit(w.p.x + ox, w.p.y + 1, w.p.z + oz, (Math.random() - 0.5) * 2, 6 + Math.random() * 6, (Math.random() - 0.5) * 2, 0.6 + Math.random() * 0.6, 4 * w.big, 2, [4, 1.7, 0.45, 1], [1.2, 0.25, 0.02, 0], 0.5, -3);
        if (Math.random() < 0.6) this.smoke.emit(w.p.x + ox, w.p.y + 4, w.p.z + oz, 2 + Math.random() * 2, 8 + Math.random() * 6, (Math.random() - 0.5) * 2, 10 + Math.random() * 8, 6 * w.big, 50 * w.big, [0.07, 0.065, 0.06, 0.8 * k], [0.22, 0.21, 0.2, 0], 0.15, -0.6);
      }
    }
  }

  clear() {
    this.debris = []; this.wrecks = [];
    this.debrisMesh.count = 0;
  }
}

const _d = new THREE.Vector3();
export function randDir() {
  _d.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1);
  if (_d.lengthSq() < 1e-4) _d.set(0, 1, 0);
  return _d.normalize();
}
