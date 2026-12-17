// ============================================================
// FX — Pooled Particles, Tracers, Muzzle Flashes, Shockwaves,
// Bullet Decals, LOS-Blocking Smoke Clouds, Rain Streaks,
// C-130 Cargo Plane & Precision Airstrike Jets
// ============================================================
import * as THREE from "three";
import { QualitySetting } from "./types";

const P_VERT = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
attribute vec3 aColor;
varying float vAlpha;
varying vec3 vColor;
void main() {
  vAlpha = aAlpha;
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = clamp(aSize * (300.0 / max(0.6, -mv.z)), 1.0, 220.0);
  gl_Position = projectionMatrix * mv;
}
`;

const P_FRAG = /* glsl */ `
varying float vAlpha;
varying vec3 vColor;
uniform float uSoft;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, uSoft, d) * vAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(vColor, a);
}
`;

interface Particle {
  alive: boolean;
  vx: number; vy: number; vz: number;
  life: number; maxLife: number;
  grav: number; drag: number;
  size0: number; size1: number;
  alpha0: number;
}

class ParticlePool {
  private cap: number;
  private cursor = 0;
  private items: Particle[] = [];
  private pos: Float32Array;
  private col: Float32Array;
  private size: Float32Array;
  private alpha: Float32Array;
  private geo: THREE.BufferGeometry;
  mesh: THREE.Points;

  constructor(cap: number, additive: boolean, soft: number, scene: THREE.Scene) {
    this.cap = cap;
    this.pos = new Float32Array(cap * 3);
    this.col = new Float32Array(cap * 3);
    this.size = new Float32Array(cap);
    this.alpha = new Float32Array(cap);
    for (let i = 0; i < cap; i++) {
      this.items.push({ alive: false, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1, grav: 0, drag: 0, size0: 1, size1: 1, alpha0: 1 });
      this.pos[i * 3 + 1] = -9999;
    }
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute("aColor", new THREE.BufferAttribute(this.col, 3));
    this.geo.setAttribute("aSize", new THREE.BufferAttribute(this.size, 1));
    this.geo.setAttribute("aAlpha", new THREE.BufferAttribute(this.alpha, 1));
    const mat = new THREE.ShaderMaterial({
      vertexShader: P_VERT,
      fragmentShader: P_FRAG,
      uniforms: { uSoft: { value: soft } },
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.mesh = new THREE.Points(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    scene.add(this.mesh);
  }

  emit(
    x: number, y: number, z: number,
    opts: {
      count: number;
      spread: number;
      speed: number;
      up?: number;
      dir?: THREE.Vector3;
      dirSpread?: number;
      life: [number, number];
      size: [number, number];
      grow?: number;
      alpha?: number;
      color: [number, number, number];
      grav?: number;
      drag?: number;
    }
  ) {
    for (let n = 0; n < opts.count; n++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % this.cap;
      const p = this.items[i];
      p.alive = true;
      p.life = 0;
      p.maxLife = opts.life[0] + Math.random() * (opts.life[1] - opts.life[0]);
      p.size0 = opts.size[0] + Math.random() * (opts.size[1] - opts.size[0]);
      p.size1 = p.size0 * (opts.grow ?? 1);
      p.alpha0 = opts.alpha ?? 1;
      p.grav = opts.grav ?? -6;
      p.drag = opts.drag ?? 1;

      this.pos[i * 3] = x + (Math.random() - 0.5) * opts.spread;
      this.pos[i * 3 + 1] = y + (Math.random() - 0.5) * opts.spread;
      this.pos[i * 3 + 2] = z + (Math.random() - 0.5) * opts.spread;

      let dx = Math.random() * 2 - 1;
      let dy = Math.random() * 2 - 1 + (opts.up ?? 0);
      let dz = Math.random() * 2 - 1;
      if (opts.dir) {
        const ds = opts.dirSpread ?? 0.5;
        dx = opts.dir.x + dx * ds;
        dy = opts.dir.y + dy * ds;
        dz = opts.dir.z + dz * ds;
      }
      const l = Math.hypot(dx, dy, dz) || 1;
      const sp = opts.speed * (0.45 + Math.random() * 0.85);
      p.vx = (dx / l) * sp;
      p.vy = (dy / l) * sp;
      p.vz = (dz / l) * sp;

      const j = 0.9 + Math.random() * 0.2;
      this.col[i * 3] = Math.min(1, opts.color[0] * j);
      this.col[i * 3 + 1] = Math.min(1, opts.color[1] * j);
      this.col[i * 3 + 2] = Math.min(1, opts.color[2] * j);
      this.size[i] = p.size0;
      this.alpha[i] = p.alpha0;
    }
  }

  update(dt: number) {
    let dirty = false;
    for (let i = 0; i < this.cap; i++) {
      const p = this.items[i];
      if (!p.alive) continue;
      dirty = true;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.alive = false;
        this.pos[i * 3 + 1] = -9999;
        this.alpha[i] = 0;
        continue;
      }
      const k = p.life / p.maxLife;
      const dr = Math.exp(-p.drag * dt);
      p.vy += p.grav * dt;
      p.vx *= dr; p.vy *= dr; p.vz *= dr;
      this.pos[i * 3] += p.vx * dt;
      this.pos[i * 3 + 1] += p.vy * dt;
      this.pos[i * 3 + 2] += p.vz * dt;
      this.size[i] = p.size0 + (p.size1 - p.size0) * k;
      this.alpha[i] = p.alpha0 * (1 - k * k);
    }
    if (dirty) {
      this.geo.attributes.position.needsUpdate = true;
      this.geo.attributes.aColor.needsUpdate = true;
      this.geo.attributes.aSize.needsUpdate = true;
      this.geo.attributes.aAlpha.needsUpdate = true;
    }
  }
}

export interface SmokeCloud {
  pos: THREE.Vector3;
  radius: number;
  life: number;
  maxLife: number;
}

interface Tracer {
  mesh: THREE.Mesh;
  from: THREE.Vector3;
  to: THREE.Vector3;
  t: number;
  dur: number;
  active: boolean;
}

interface Ring {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
  maxR: number;
}

export class FXManager {
  private scene: THREE.Scene;
  private sparks: ParticlePool;
  private smoke: ParticlePool;
  private tracers: Tracer[] = [];
  private decals: THREE.Mesh[] = [];
  private decalIdx = 0;
  private rings: Ring[] = [];
  private flashLight: THREE.PointLight;
  private flashLife = 0;
  private rainLines: THREE.LineSegments | null = null;
  private rainPos: Float32Array | null = null;
  private rainCount = 0;
  private mult: number;
  smokeClouds: SmokeCloud[] = [];
  private jets: { group: THREE.Group; vel: THREE.Vector3; life: number }[] = [];

  constructor(scene: THREE.Scene, quality: QualitySetting) {
    this.scene = scene;
    this.mult = quality === "low" ? 0.5 : quality === "medium" ? 0.8 : 1.0;
    this.sparks = new ParticlePool(Math.floor(420 * this.mult), true, 0.08, scene);
    this.smoke = new ParticlePool(Math.floor(460 * this.mult), false, 0.12, scene);

    const tGeo = new THREE.BoxGeometry(0.04, 0.04, 1);
    const tMat = new THREE.MeshBasicMaterial({
      color: 0xffe094, transparent: true, opacity: 0.92,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    for (let i = 0; i < 48; i++) {
      const m = new THREE.Mesh(tGeo, tMat);
      m.visible = false;
      m.frustumCulled = false;
      scene.add(m);
      this.tracers.push({ mesh: m, from: new THREE.Vector3(), to: new THREE.Vector3(), t: 0, dur: 0.1, active: false });
    }

    // Bullet hole decals
    const dGeo = new THREE.CircleGeometry(0.075, 8);
    const dMat = new THREE.MeshBasicMaterial({
      color: 0x141517, transparent: true, opacity: 0.78, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -3,
    });
    for (let i = 0; i < 56; i++) {
      const m = new THREE.Mesh(dGeo, dMat);
      m.visible = false;
      scene.add(m);
      this.decals.push(m);
    }

    this.flashLight = new THREE.PointLight(0xffbd66, 0, 26, 2);
    scene.add(this.flashLight);
  }

  clear() {
    this.smokeClouds = [];
    for (const d of this.decals) d.visible = false;
    for (const j of this.jets) this.scene.remove(j.group);
    this.jets = [];
  }

  tracer(from: THREE.Vector3, to: THREE.Vector3, speed = 720) {
    const tr = this.tracers.find((x) => !x.active);
    if (!tr) return;
    const dist = from.distanceTo(to);
    if (dist < 1.5) return;
    tr.active = true;
    tr.from.copy(from);
    tr.to.copy(to);
    tr.t = 0;
    tr.dur = Math.max(0.025, Math.min(0.45, dist / speed));
    tr.mesh.scale.set(1, 1, Math.min(7.5, dist * 0.35));
    tr.mesh.position.copy(from);
    tr.mesh.lookAt(to);
    tr.mesh.visible = true;
  }

  muzzle(pos: THREE.Vector3, withLight = false) {
    this.sparks.emit(pos.x, pos.y, pos.z, {
      count: 3, spread: 0.08, speed: 6, life: [0.04, 0.09],
      size: [0.45, 0.9], color: [1, 0.82, 0.38], grav: 0, drag: 3,
    });
    if (withLight) {
      this.flashLight.position.copy(pos);
      this.flashLight.intensity = 22;
      this.flashLife = 0.05;
    }
  }

  impact(pos: THREE.Vector3, normal: THREE.Vector3, surface: string) {
    const isMetal = surface === "metal" || surface === "fuel" || surface === "glass";
    const isDirt = surface === "terrain";
    if (isMetal) {
      this.sparks.emit(pos.x, pos.y, pos.z, {
        count: Math.ceil(8 * this.mult), spread: 0.04, speed: 8.5, dir: normal, dirSpread: 0.9,
        life: [0.1, 0.32], size: [0.18, 0.38], color: [1, 0.78, 0.32], grav: -14, drag: 1.5,
      });
    } else {
      this.smoke.emit(pos.x, pos.y, pos.z, {
        count: Math.ceil(4 * this.mult), spread: 0.08, speed: 2.2, dir: normal, dirSpread: 0.8,
        life: [0.3, 0.75], size: [0.45, 0.9], grow: 2.2, alpha: 0.55,
        color: isDirt ? [0.46, 0.4, 0.29] : surface === "wood" ? [0.52, 0.38, 0.24] : [0.68, 0.68, 0.66],
        grav: isDirt ? -2.5 : 0.4, drag: 2.2,
      });
      this.sparks.emit(pos.x, pos.y, pos.z, {
        count: 2, spread: 0.04, speed: 4.5, dir: normal, dirSpread: 0.7,
        life: [0.06, 0.16], size: [0.14, 0.25], color: [1, 0.85, 0.55], grav: -10,
      });
    }
    if (!isDirt) {
      const d = this.decals[this.decalIdx];
      this.decalIdx = (this.decalIdx + 1) % this.decals.length;
      d.position.copy(pos).addScaledVector(normal, 0.025);
      d.lookAt(pos.x + normal.x, pos.y + normal.y, pos.z + normal.z);
      d.visible = true;
    }
  }

  blood(pos: THREE.Vector3, armor = false) {
    if (armor) {
      this.sparks.emit(pos.x, pos.y, pos.z, {
        count: 5, spread: 0.1, speed: 5.5, life: [0.1, 0.24],
        size: [0.2, 0.4], color: [0.35, 0.75, 1.0], grav: -8, drag: 2,
      });
    } else {
      this.smoke.emit(pos.x, pos.y, pos.z, {
        count: 5, spread: 0.12, speed: 2.6, up: 0.4, life: [0.18, 0.42],
        size: [0.35, 0.65], grow: 1.6, alpha: 0.75, color: [0.58, 0.06, 0.06], grav: -6, drag: 2,
      });
    }
  }

  explosion(pos: THREE.Vector3, radius = 9) {
    // Fireball core
    this.sparks.emit(pos.x, pos.y + 0.6, pos.z, {
      count: Math.ceil(42 * this.mult), spread: 0.8, speed: 18, up: 0.9,
      life: [0.22, 0.72], size: [0.8, 2.2], grow: 1.4, color: [1, 0.58, 0.14], grav: -8, drag: 2.4,
    });
    // Dark billowing smoke plume
    this.smoke.emit(pos.x, pos.y + 1.0, pos.z, {
      count: Math.ceil(26 * this.mult), spread: 1.5, speed: 7, up: 1.6,
      life: [1.0, 2.8], size: [1.8, 3.6], grow: 2.4, alpha: 0.78, color: [0.2, 0.19, 0.18], grav: 1.4, drag: 1.6,
    });
    // Shockwave ring
    const rm = new THREE.MeshBasicMaterial({
      color: 0xffd180, transparent: true, opacity: 0.75,
      side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.7, 1.0, 24), rm);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(pos.x, pos.y + 0.35, pos.z);
    this.scene.add(ring);
    this.rings.push({ mesh: ring, life: 0, maxLife: 0.42, maxR: radius * 1.15 });

    this.flashLight.position.set(pos.x, pos.y + 2, pos.z);
    this.flashLight.intensity = 140;
    this.flashLife = 0.22;
  }

  spawnSmokeCloud(pos: THREE.Vector3) {
    this.smokeClouds.push({ pos: pos.clone(), radius: 7.5, life: 0, maxLife: 11 });
    this.smoke.emit(pos.x, pos.y + 0.8, pos.z, {
      count: 18, spread: 1.2, speed: 4.5, up: 0.8, life: [3.2, 5.2],
      size: [2.8, 4.4], grow: 2.0, alpha: 0.82, color: [0.82, 0.85, 0.87], grav: 0.25, drag: 1.8,
    });
  }

  blocksSmoke(a: THREE.Vector3, b: THREE.Vector3): boolean {
    if (this.smokeClouds.length === 0) return false;
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const len2 = dx * dx + dy * dy + dz * dz || 1;
    for (const sc of this.smokeClouds) {
      const t = Math.max(0, Math.min(1, ((sc.pos.x - a.x) * dx + (sc.pos.y + 1.5 - a.y) * dy + (sc.pos.z - a.z) * dz) / len2));
      const px = a.x + dx * t - sc.pos.x;
      const py = a.y + dy * t - (sc.pos.y + 1.5);
      const pz = a.z + dz * t - sc.pos.z;
      if (px * px + py * py + pz * pz < sc.radius * sc.radius) return true;
    }
    return false;
  }

  signalSmoke(pos: THREE.Vector3, color: [number, number, number]) {
    this.smoke.emit(pos.x, pos.y + 0.8, pos.z, {
      count: 1, spread: 0.4, speed: 1.5, up: 3.5, life: [2.2, 3.8],
      size: [1.6, 2.6], grow: 2.3, alpha: 0.58, color, grav: 1.5, drag: 0.9,
    });
  }

  dust(pos: THREE.Vector3, count = 3) {
    this.smoke.emit(pos.x, pos.y + 0.2, pos.z, {
      count, spread: 0.6, speed: 1.8, up: 0.9, life: [0.4, 0.95],
      size: [0.7, 1.4], grow: 2.0, alpha: 0.42, color: [0.58, 0.52, 0.42], grav: 0.3, drag: 1.8,
    });
  }

  spawnAirstrikeJets(target: THREE.Vector3, dir: THREE.Vector3) {
    const mat = new THREE.MeshStandardMaterial({ color: 0x3b424a, metalness: 0.7, roughness: 0.35 });
    const perp = new THREE.Vector3(-dir.z, 0, dir.x);
    for (const off of [-10, 10]) {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.9, 12), mat));
      const w = new THREE.Mesh(new THREE.BoxGeometry(10.5, 0.2, 3.6), mat);
      g.add(w);
      g.position.copy(target).addScaledVector(dir, -280).addScaledVector(perp, off);
      g.position.y = Math.max(85, target.y + 68);
      g.lookAt(g.position.clone().add(dir));
      this.scene.add(g);
      this.jets.push({ group: g, vel: dir.clone().multiplyScalar(195), life: 3.2 });
    }
  }

  setRainIntensity(amount: number, quality: QualitySetting) {
    const on = amount > 0.08;
    if (on && !this.rainLines) {
      this.rainCount = quality === "low" ? 350 : quality === "medium" ? 650 : 1000;
      this.rainPos = new Float32Array(this.rainCount * 6);
      for (let i = 0; i < this.rainCount; i++) {
        const x = (Math.random() - 0.5) * 65;
        const y = Math.random() * 34;
        const z = (Math.random() - 0.5) * 65;
        this.rainPos[i * 6] = x; this.rainPos[i * 6 + 1] = y; this.rainPos[i * 6 + 2] = z;
        this.rainPos[i * 6 + 3] = x + 0.14; this.rainPos[i * 6 + 4] = y - 1.35; this.rainPos[i * 6 + 5] = z;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(this.rainPos, 3));
      const mat = new THREE.LineBasicMaterial({
        color: 0xc2d4e4, transparent: true, opacity: 0.35, depthWrite: false,
      });
      this.rainLines = new THREE.LineSegments(geo, mat);
      this.rainLines.frustumCulled = false;
      this.scene.add(this.rainLines);
    }
    if (this.rainLines) {
      this.rainLines.visible = on;
      (this.rainLines.material as THREE.LineBasicMaterial).opacity = 0.36 * amount;
    }
  }

  update(dt: number, camPos: THREE.Vector3) {
    this.sparks.update(dt);
    this.smoke.update(dt);

    for (let i = this.smokeClouds.length - 1; i >= 0; i--) {
      const sc = this.smokeClouds[i];
      sc.life += dt;
      if (sc.life < sc.maxLife - 2 && Math.random() < dt * 10) {
        this.smoke.emit(sc.pos.x, sc.pos.y + 1.2, sc.pos.z, {
          count: 1, spread: 4.5, speed: 1.4, up: 0.6, life: [2.5, 4.0],
          size: [3.2, 4.8], grow: 1.6, alpha: 0.72, color: [0.82, 0.85, 0.88], grav: 0.15, drag: 1.5,
        });
      }
      if (sc.life >= sc.maxLife) this.smokeClouds.splice(i, 1);
    }

    for (const tr of this.tracers) {
      if (!tr.active) continue;
      tr.t += dt;
      const k = tr.t / tr.dur;
      if (k >= 1) { tr.active = false; tr.mesh.visible = false; continue; }
      tr.mesh.position.lerpVectors(tr.from, tr.to, k);
    }

    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life += dt;
      const k = r.life / r.maxLife;
      if (k >= 1) {
        this.scene.remove(r.mesh);
        r.mesh.geometry.dispose();
        (r.mesh.material as THREE.Material).dispose();
        this.rings.splice(i, 1);
      } else {
        r.mesh.scale.setScalar(1 + k * r.maxR);
        (r.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - k) * 0.75;
      }
    }

    for (let i = this.jets.length - 1; i >= 0; i--) {
      const j = this.jets[i];
      j.life -= dt;
      j.group.position.addScaledVector(j.vel, dt);
      if (j.life <= 0) {
        this.scene.remove(j.group);
        this.jets.splice(i, 1);
      }
    }

    if (this.flashLife > 0) {
      this.flashLife -= dt;
      this.flashLight.intensity = this.flashLife <= 0 ? 0 : this.flashLight.intensity * 0.78;
    }

    if (this.rainLines && this.rainLines.visible && this.rainPos) {
      const fall = 38 * dt;
      const drift = 4 * dt;
      for (let i = 0; i < this.rainCount; i++) {
        const o = i * 6;
        let x = this.rainPos[o] + drift;
        let y = this.rainPos[o + 1] - fall;
        let z = this.rainPos[o + 2];
        if (y < camPos.y - 8 || Math.abs(x - camPos.x) > 35 || Math.abs(z - camPos.z) > 35) {
          x = camPos.x + (Math.random() - 0.5) * 65;
          y = camPos.y + 12 + Math.random() * 20;
          z = camPos.z + (Math.random() - 0.5) * 65;
        }
        this.rainPos[o] = x; this.rainPos[o + 1] = y; this.rainPos[o + 2] = z;
        this.rainPos[o + 3] = x + 0.14; this.rainPos[o + 4] = y - 1.35; this.rainPos[o + 5] = z;
      }
      this.rainLines.geometry.attributes.position.needsUpdate = true;
    }
  }
}

/** Detailed 4-engine C-130 Hercules facing +Z */
export function buildC130(): { group: THREE.Group; props: THREE.Object3D[] } {
  const group = new THREE.Group();
  const hullM = new THREE.MeshStandardMaterial({ color: 0x4f5650, roughness: 0.58, metalness: 0.32 });
  const darkM = new THREE.MeshStandardMaterial({ color: 0x262a2e, roughness: 0.5, metalness: 0.6 });
  const glassM = new THREE.MeshStandardMaterial({ color: 0x1a2c3d, roughness: 0.15, metalness: 0.8 });
  const stripeM = new THREE.MeshStandardMaterial({ color: 0xd99b1e, roughness: 0.5 });

  const fus = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.5, 28, 14), hullM);
  fus.rotation.x = Math.PI / 2;
  group.add(fus);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(2.5, 14, 10), hullM);
  nose.scale.set(1, 0.92, 1.45);
  nose.position.z = 13.5;
  group.add(nose);
  const cockpit = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.9, 2.8), glassM);
  cockpit.position.set(0, 1.25, 13.6);
  group.add(cockpit);
  // Open rear cargo ramp
  const ramp = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.3, 5.2), darkM);
  ramp.position.set(0, -1.6, -15.8);
  ramp.rotation.x = 0.28;
  group.add(ramp);
  // High wing + wingtip nav lights
  const wing = new THREE.Mesh(new THREE.BoxGeometry(36, 0.55, 4.6), hullM);
  wing.position.set(0, 2.0, 2.0);
  group.add(wing);
  const band = new THREE.Mesh(new THREE.BoxGeometry(36.1, 0.58, 0.8), stripeM);
  band.position.set(0, 2.0, 2.4);
  group.add(band);
  const navL = new THREE.Mesh(new THREE.SphereGeometry(0.32, 6, 6), new THREE.MeshBasicMaterial({ color: 0xff2a2a }));
  navL.position.set(-18.1, 2.0, 2.0);
  const navR = new THREE.Mesh(new THREE.SphereGeometry(0.32, 6, 6), new THREE.MeshBasicMaterial({ color: 0x22ff66 }));
  navR.position.set(18.1, 2.0, 2.0);
  group.add(navL, navR);
  // Tail
  const vTail = new THREE.Mesh(new THREE.BoxGeometry(0.55, 6.2, 4.2), hullM);
  vTail.position.set(0, 4.6, -12.5);
  vTail.rotation.x = -0.22;
  group.add(vTail);
  const hTail = new THREE.Mesh(new THREE.BoxGeometry(13.5, 0.38, 2.8), hullM);
  hTail.position.set(0, 1.8, -12.8);
  group.add(hTail);

  const props: THREE.Object3D[] = [];
  for (const sx of [-11.5, -6.0, 6.0, 11.5]) {
    const nac = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.85, 4.2, 10), darkM);
    nac.rotation.x = Math.PI / 2;
    nac.position.set(sx, 1.45, 3.2);
    group.add(nac);
    const pr = new THREE.Group();
    pr.position.set(sx, 1.45, 5.45);
    pr.add(new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.22, 0.08), darkM));
    pr.add(new THREE.Mesh(new THREE.BoxGeometry(0.22, 3.4, 0.08), darkM));
    group.add(pr);
    props.push(pr);
  }
  return { group, props };
}
