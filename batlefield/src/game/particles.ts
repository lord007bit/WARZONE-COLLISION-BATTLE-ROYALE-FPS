// ============================================================
// PARTICLES — pooled points systems, tracers, flashes, rain
// ============================================================
import * as THREE from "three";

const PVERT = `
attribute float aSize;
attribute float aLife;
attribute vec3 aColor;
varying float vLife;
varying vec3 vColor;
void main() {
  vLife = aLife;
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * (240.0 / -mv.z);
  gl_Position = projectionMatrix * mv;
}
`;
const PFRAG = `
varying float vLife;
varying vec3 vColor;
uniform float uSoft;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  float alpha = smoothstep(0.5, uSoft, d) * (1.0 - vLife);
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(vColor, alpha);
}
`;

interface Particle {
  alive: boolean;
  vx: number; vy: number; vz: number;
  life: number; maxLife: number;
  grav: number; drag: number;
  size: number;
  r: number; g: number; b: number;
}

class PointPool {
  mesh: THREE.Points;
  geo: THREE.BufferGeometry;
  parts: Particle[] = [];
  cap: number;
  pos: Float32Array;
  col: Float32Array;
  size: Float32Array;
  lifeA: Float32Array;

  constructor(cap: number, additive: boolean, soft: number, scene: THREE.Scene) {
    this.cap = cap;
    this.pos = new Float32Array(cap * 3);
    this.col = new Float32Array(cap * 3);
    this.size = new Float32Array(cap);
    this.lifeA = new Float32Array(cap);
    for (let i = 0; i < cap; i++) {
      this.parts.push({ alive: false, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1, grav: 0, drag: 0, size: 1, r: 1, g: 1, b: 1 });
      this.pos[i * 3 + 1] = -9999;
    }
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute("aColor", new THREE.BufferAttribute(this.col, 3));
    this.geo.setAttribute("aSize", new THREE.BufferAttribute(this.size, 1));
    this.geo.setAttribute("aLife", new THREE.BufferAttribute(this.lifeA, 1));
    const mat = new THREE.ShaderMaterial({
      vertexShader: PVERT,
      fragmentShader: PFRAG,
      uniforms: { uSoft: { value: soft } },
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.mesh = new THREE.Points(this.geo, mat);
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }

  emit(x: number, y: number, z: number, opts: {
    count: number; spread: number; speed: number; up?: number;
    life: [number, number]; size: [number, number];
    color: [number, number, number] | [number, number, number][];
    grav?: number; drag?: number; dir?: THREE.Vector3; dirSpread?: number;
  }) {
    // One linear scan per particle instead of `find()` + `indexOf()` (which
    // walked the pool twice), and the palette test is hoisted out of the loop:
    // an explosion emits ~90 particles and this runs while the frame is hot.
    const palette = Array.isArray(opts.color[0]) ? (opts.color as [number, number, number][]) : null;
    const flat = palette ? null : (opts.color as [number, number, number]);
    for (let n = 0; n < opts.count; n++) {
      let i = -1;
      for (let k = 0; k < this.cap; k++) {
        if (!this.parts[k].alive) {
          i = k;
          break;
        }
      }
      if (i < 0) return;
      const p = this.parts[i];
      p.alive = true;
      this.pos[i * 3] = x + (Math.random() - 0.5) * opts.spread;
      this.pos[i * 3 + 1] = y + (Math.random() - 0.5) * opts.spread;
      this.pos[i * 3 + 2] = z + (Math.random() - 0.5) * opts.spread;
      let dx = (Math.random() - 0.5) * 2;
      let dy = (Math.random() - 0.5) * 2 + (opts.up ?? 0);
      let dz = (Math.random() - 0.5) * 2;
      if (opts.dir) {
        const ds = opts.dirSpread ?? 0.4;
        dx = opts.dir.x + dx * ds;
        dy = opts.dir.y + dy * ds;
        dz = opts.dir.z + dz * ds;
      }
      const len = Math.hypot(dx, dy, dz) || 1;
      const sp = opts.speed * (0.4 + Math.random() * 0.9);
      p.vx = (dx / len) * sp;
      p.vy = (dy / len) * sp;
      p.vz = (dz / len) * sp;
      p.maxLife = opts.life[0] + Math.random() * (opts.life[1] - opts.life[0]);
      p.life = 0;
      p.size = opts.size[0] + Math.random() * (opts.size[1] - opts.size[0]);
      p.grav = opts.grav ?? -6;
      p.drag = opts.drag ?? 0.6;
      const c = palette ? palette[Math.floor(Math.random() * palette.length)] : flat!;
      p.r = c[0]; p.g = c[1]; p.b = c[2];
      this.size[i] = p.size;
      this.lifeA[i] = 0;
    }
  }

  update(dt: number) {
    for (let i = 0; i < this.cap; i++) {
      const p = this.parts[i];
      if (!p.alive) continue;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.alive = false;
        this.pos[i * 3 + 1] = -9999;
        this.lifeA[i] = 1;
        continue;
      }
      p.vy += p.grav * dt;
      const dr = Math.exp(-p.drag * dt);
      p.vx *= dr; p.vy *= dr; p.vz *= dr;
      this.pos[i * 3] += p.vx * dt;
      this.pos[i * 3 + 1] += p.vy * dt;
      this.pos[i * 3 + 2] += p.vz * dt;
      this.lifeA[i] = p.life / p.maxLife;
      this.col[i * 3] = p.r;
      this.col[i * 3 + 1] = p.g;
      this.col[i * 3 + 2] = p.b;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aColor.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true;
    this.geo.attributes.aLife.needsUpdate = true;
  }
}

// ---------------- tracers ----------------
interface Tracer {
  mesh: THREE.Mesh;
  from: THREE.Vector3;
  to: THREE.Vector3;
  t: number;
  dur: number;
  active: boolean;
}

// ---------------- flashes ----------------
interface Flash {
  sprite: THREE.Sprite;
  life: number;
  maxLife: number;
  active: boolean;
  grow: number;
}

function flashTexture(): THREE.Texture {
  const cv = document.createElement("canvas");
  cv.width = 64; cv.height = 64;
  const ctx = cv.getContext("2d")!;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, "rgba(255,240,200,1)");
  g.addColorStop(0.35, "rgba(255,190,90,0.85)");
  g.addColorStop(1, "rgba(255,120,20,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(cv);
  return t;
}

export class ParticleFX {
  sparks: PointPool;
  smoke: PointPool;
  tracers: Tracer[] = [];
  flashes: Flash[] = [];
  rain: THREE.Points | null = null;
  rainPos: Float32Array | null = null;
  /** Canvas texture owned by the rain material, disposed with it. */
  rainTex: THREE.CanvasTexture | null = null;
  /** 0..1 current rain intensity (driven by the dynamic weather scheduler). */
  rainLevel = 0;
  rainVel = 0;
  flashLight: THREE.PointLight;
  flashLightLife = 0;
  scene: THREE.Scene;
  quality: string;
  mult = 1;

  constructor(scene: THREE.Scene, quality: string) {
    this.scene = scene;
    this.quality = quality;
    this.mult = quality === "low" ? 0.45 : quality === "medium" ? 0.75 : 1;
    this.sparks = new PointPool(Math.floor(500 * this.mult), true, 0.12, scene);
    this.smoke = new PointPool(Math.floor(350 * this.mult), false, 0.42, scene);
    // tracers
    const tGeo = new THREE.BoxGeometry(0.035, 0.035, 1);
    const tMat = new THREE.MeshBasicMaterial({ color: 0xffd890, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
    for (let i = 0; i < 48; i++) {
      const m = new THREE.Mesh(tGeo, tMat);
      m.visible = false;
      m.frustumCulled = false;
      scene.add(m);
      this.tracers.push({ mesh: m, from: new THREE.Vector3(), to: new THREE.Vector3(), t: 0, dur: 0.1, active: false });
    }
    const fTex = flashTexture();
    for (let i = 0; i < 10; i++) {
      const sm = new THREE.SpriteMaterial({ map: fTex, color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
      const s = new THREE.Sprite(sm);
      s.visible = false;
      s.scale.setScalar(0.6);
      scene.add(s);
      this.flashes.push({ sprite: s, life: 0, maxLife: 0.06, active: false, grow: 1 });
    }
    this.flashLight = new THREE.PointLight(0xffc37a, 0, 18, 2);
    scene.add(this.flashLight);
  }

  fireTracer(from: THREE.Vector3, to: THREE.Vector3, speed = 380) {
    const tr = this.tracers.find((t) => !t.active);
    if (!tr) return;
    tr.active = true;
    tr.from.copy(from);
    tr.to.copy(to);
    const dist = from.distanceTo(to);
    tr.dur = Math.max(0.02, dist / speed);
    tr.t = 0;
    tr.mesh.visible = true;
    const len = Math.min(6, dist * 0.4);
    tr.mesh.scale.set(1, 1, len);
    tr.mesh.position.copy(from);
    tr.mesh.lookAt(to);
  }

  muzzle(pos: THREE.Vector3, big = false, withLight = false) {
    const f = this.flashes.find((x) => !x.active);
    if (f) {
      f.active = true;
      f.life = 0;
      f.maxLife = 0.05 + Math.random() * 0.03;
      f.grow = big ? 2.2 : 1;
      f.sprite.visible = true;
      f.sprite.position.copy(pos);
      f.sprite.scale.setScalar((0.5 + Math.random() * 0.4) * f.grow);
      f.sprite.material.rotation = Math.random() * Math.PI * 2;
    }
    if (withLight) {
      this.flashLight.position.copy(pos);
      this.flashLight.intensity = 26;
      this.flashLightLife = 0.06;
    }
    this.sparks.emit(pos.x, pos.y, pos.z, {
      count: Math.floor(3 * this.mult) + 1, spread: 0.1, speed: 7, life: [0.05, 0.16],
      size: [0.5, 1.1], color: [1, 0.75, 0.3], grav: -2, drag: 2,
    });
  }

  impact(pos: THREE.Vector3, surfaceHard: boolean) {
    this.sparks.emit(pos.x, pos.y, pos.z, {
      count: Math.floor((surfaceHard ? 7 : 3) * this.mult) + 1, spread: 0.05, speed: 5, up: 1.4,
      life: [0.1, 0.35], size: [0.4, 0.9],
      color: surfaceHard ? [[1, 0.8, 0.4], [1, 0.6, 0.2]] : [[0.5, 0.42, 0.3], [0.4, 0.36, 0.26]],
      grav: -9, drag: 1.2,
    });
    this.smoke.emit(pos.x, pos.y, pos.z, {
      count: Math.floor(3 * this.mult) + 1, spread: 0.08, speed: 1.2, up: 1.6,
      life: [0.4, 0.9], size: [1.2, 2.4],
      color: surfaceHard ? [0.6, 0.58, 0.55] : [0.42, 0.38, 0.3],
      grav: 0.4, drag: 1.6,
    });
  }

  blood(pos: THREE.Vector3) {
    this.smoke.emit(pos.x, pos.y, pos.z, {
      count: Math.floor(6 * this.mult) + 2, spread: 0.12, speed: 2.6, up: 0.6,
      life: [0.15, 0.45], size: [0.8, 1.6],
      color: [[0.5, 0.06, 0.05], [0.35, 0.04, 0.04]], grav: -7, drag: 1.4,
    });
  }

  explosion(pos: THREE.Vector3, radius = 8) {
    this.sparks.emit(pos.x, pos.y, pos.z, {
      count: Math.floor(46 * this.mult) + 10, spread: 0.6, speed: 22, up: 1.2,
      life: [0.2, 0.7], size: [1.6, 3.4],
      color: [[1, 0.72, 0.25], [1, 0.45, 0.1], [1, 0.9, 0.6]], grav: -4, drag: 2,
    });
    this.smoke.emit(pos.x, pos.y + 1, pos.z, {
      count: Math.floor(22 * this.mult) + 6, spread: 1.2, speed: 6, up: 2.2,
      life: [0.8, 2.2], size: [3, 7],
      color: [[0.25, 0.22, 0.2], [0.4, 0.36, 0.32]], grav: 1.2, drag: 1.6,
    });
    const f = this.flashes.find((x) => !x.active);
    if (f) {
      f.active = true; f.life = 0; f.maxLife = 0.16; f.grow = radius * 0.8;
      f.sprite.visible = true;
      f.sprite.position.set(pos.x, pos.y + 1, pos.z);
      f.sprite.scale.setScalar(2);
    }
    this.flashLight.position.set(pos.x, pos.y + 1.5, pos.z);
    this.flashLight.intensity = 120;
    this.flashLightLife = 0.14;
  }

  supplySmoke(pos: THREE.Vector3) {
    this.smoke.emit(pos.x + (Math.random() - 0.5), pos.y + 0.4, pos.z + (Math.random() - 0.5), {
      count: 2, spread: 0.2, speed: 1.2, up: 3.2,
      life: [1.4, 2.6], size: [2.2, 4],
      color: [[0.85, 0.15, 0.12], [0.7, 0.1, 0.1]], grav: 0.8, drag: 1.2,
    });
  }

  dustKick(pos: THREE.Vector3) {
    this.smoke.emit(pos.x, pos.y, pos.z, {
      count: Math.floor(4 * this.mult) + 1, spread: 0.4, speed: 1.6, up: 1.4,
      life: [0.4, 0.9], size: [1.4, 2.6],
      color: [0.5, 0.46, 0.4], grav: 0.3, drag: 1.8,
    });
  }

  /**
   * Sets the rain intensity, 0..1.
   *
   * Phase 2B turns this from a boolean into a level so a weather transition can
   * fade rain in and out instead of popping a 1400-point system into the scene.
   * The system is only created/removed at the edges (0.02 threshold), and while
   * it exists the level drives opacity directly — no allocation per frame.
   */
  setRain(level: number, quality: string) {
    const target = Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 0;
    this.rainLevel = target;
    const on = target > 0.02;
    if (on && !this.rain) {
      const n = quality === "low" ? 500 : quality === "medium" ? 900 : 1400;
      this.rainPos = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        this.rainPos[i * 3] = (Math.random() - 0.5) * 70;
        this.rainPos[i * 3 + 1] = Math.random() * 40;
        this.rainPos[i * 3 + 2] = (Math.random() - 0.5) * 70;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(this.rainPos, 3));
      const cv = document.createElement("canvas");
      cv.width = 8; cv.height = 32;
      const ctx = cv.getContext("2d")!;
      const g = ctx.createLinearGradient(0, 0, 0, 32);
      g.addColorStop(0, "rgba(180,200,220,0)");
      g.addColorStop(0.5, "rgba(180,200,220,0.7)");
      g.addColorStop(1, "rgba(180,200,220,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 8, 32);
      const tex = new THREE.CanvasTexture(cv);
      this.rainTex = tex;
      const mat = new THREE.PointsMaterial({
        size: 1.4, map: tex, transparent: true, opacity: 0.5,
        depthWrite: false, color: 0xaebfd0,
      });
      this.rain = new THREE.Points(geo, mat);
      this.rain.frustumCulled = false;
      this.scene.add(this.rain);
    } else if (!on && this.rain) {
      this.scene.remove(this.rain);
      this.rain.geometry.dispose();
      (this.rain.material as THREE.Material).dispose();
      this.rainTex?.dispose();
      this.rainTex = null;
      this.rain = null;
      this.rainPos = null;
    }
    if (this.rain) {
      const mat = this.rain.material as THREE.PointsMaterial;
      mat.opacity = 0.15 + 0.55 * target;
    }
  }

  update(dt: number, camPos: THREE.Vector3) {
    this.sparks.update(dt);
    this.smoke.update(dt);
    for (const tr of this.tracers) {
      if (!tr.active) continue;
      tr.t += dt;
      const k = tr.t / tr.dur;
      if (k >= 1) {
        tr.active = false;
        tr.mesh.visible = false;
        continue;
      }
      tr.mesh.position.lerpVectors(tr.from, tr.to, k);
    }
    for (const f of this.flashes) {
      if (!f.active) continue;
      f.life += dt;
      if (f.life >= f.maxLife) {
        f.active = false;
        f.sprite.visible = false;
        continue;
      }
      const k = f.life / f.maxLife;
      f.sprite.scale.setScalar((0.5 + k * 1.6) * f.grow);
      f.sprite.material.opacity = 1 - k;
    }
    if (this.flashLightLife > 0) {
      this.flashLightLife -= dt;
      if (this.flashLightLife <= 0) this.flashLight.intensity = 0;
      else this.flashLight.intensity *= 0.75;
    }
    if (this.rain && this.rainPos) {
      const n = this.rainPos.length / 3;
      const fall = (18 + 22 * this.rainLevel) * dt;
      for (let i = 0; i < n; i++) {
        this.rainPos[i * 3 + 1] -= fall;
        this.rainPos[i * 3] += dt * 3;
        if (this.rainPos[i * 3 + 1] < 0) {
          this.rainPos[i * 3] = camPos.x + (Math.random() - 0.5) * 70;
          this.rainPos[i * 3 + 1] = camPos.y + 20 + Math.random() * 20;
          this.rainPos[i * 3 + 2] = camPos.z + (Math.random() - 0.5) * 70;
        }
      }
      this.rain.geometry.attributes.position.needsUpdate = true;
    }
  }
}
