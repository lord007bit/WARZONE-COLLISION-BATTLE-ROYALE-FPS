// ============================================================
// Pooled Combat VFX — Sparks, Textured Smoke, LOS-Blocking Smoke
// Clouds, Tracers, Shockwave Rings, Muzzle Flashes, Rain Streaks
// ============================================================
import * as THREE from "three";
import { makeMuzzleStarTexture, makeSmokeTexture } from "./textures";
import { distPointToSegment } from "./math";

interface Puff {
  sprite: THREE.Sprite;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  s0: number;
  s1: number;
  alpha: number;
  grav: number;
  drag: number;
  rotSpd: number;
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

export interface SmokeCloud {
  pos: THREE.Vector3;
  radius: number;
  life: number;
  emitAcc: number;
}

export class EffectsSystem {
  private scene: THREE.Scene;
  private smokePool: Puff[] = [];
  private smokeCursor = 0;
  private sparkPool: Puff[] = [];
  private sparkCursor = 0;
  private tracers: Tracer[] = [];
  private tracerCursor = 0;
  private rings: Ring[] = [];
  private flashes: { s: THREE.Sprite; life: number }[] = [];
  private flashLight: THREE.PointLight;
  private flashLightT = 0;
  private rainLines: THREE.LineSegments | null = null;
  private rainPos: Float32Array | null = null;
  smokeClouds: SmokeCloud[] = [];
  private mult: number;

  constructor(scene: THREE.Scene, quality: "low" | "medium" | "high") {
    this.scene = scene;
    this.mult = quality === "low" ? 0.5 : quality === "medium" ? 0.78 : 1.0;

    const smokeTex = makeSmokeTexture();
    const starTex = makeMuzzleStarTexture();

    const smokeCap = Math.floor(200 * this.mult);
    for (let i = 0; i < smokeCap; i++) {
      const m = new THREE.SpriteMaterial({ map: smokeTex, transparent: true, depthWrite: false, opacity: 0 });
      const s = new THREE.Sprite(m);
      s.visible = false;
      scene.add(s);
      this.smokePool.push({ sprite: s, vel: new THREE.Vector3(), life: 0, maxLife: 1, s0: 1, s1: 2, alpha: 0.6, grav: 0, drag: 1, rotSpd: 0 });
    }

    const sparkCap = Math.floor(140 * this.mult);
    for (let i = 0; i < sparkCap; i++) {
      const m = new THREE.SpriteMaterial({
        map: starTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0,
      });
      const s = new THREE.Sprite(m);
      s.visible = false;
      scene.add(s);
      this.sparkPool.push({ sprite: s, vel: new THREE.Vector3(), life: 0, maxLife: 0.3, s0: 0.2, s1: 0.05, alpha: 1, grav: -9, drag: 1, rotSpd: 0 });
    }

    const tGeo = new THREE.BoxGeometry(0.045, 0.045, 1);
    const tMat = new THREE.MeshBasicMaterial({
      color: 0xffe29a, transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    for (let i = 0; i < 48; i++) {
      const mesh = new THREE.Mesh(tGeo, tMat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      scene.add(mesh);
      this.tracers.push({ mesh, from: new THREE.Vector3(), to: new THREE.Vector3(), t: 0, dur: 0.1, active: false });
    }

    const rGeo = new THREE.RingGeometry(0.72, 1.0, 28);
    rGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(
        rGeo,
        new THREE.MeshBasicMaterial({ color: 0xffc870, transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
      );
      m.visible = false;
      scene.add(m);
      this.rings.push({ mesh: m, life: 0, maxLife: 0.4, maxR: 10 });
    }

    for (let i = 0; i < 12; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: starTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      s.visible = false;
      scene.add(s);
      this.flashes.push({ s, life: 0 });
    }

    this.flashLight = new THREE.PointLight(0xffb454, 0, 32, 1.8);
    scene.add(this.flashLight);
  }

  private spawnSmoke(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    color: number, s0: number, s1: number, maxLife: number, alpha: number, grav = 0.4, drag = 1.2
  ) {
    const p = this.smokePool[this.smokeCursor++ % this.smokePool.length];
    p.life = maxLife;
    p.maxLife = maxLife;
    p.sprite.visible = true;
    p.sprite.position.set(x, y, z);
    p.sprite.material.color.setHex(color);
    p.sprite.material.rotation = Math.random() * Math.PI * 2;
    p.vel.set(vx, vy, vz);
    p.s0 = s0; p.s1 = s1; p.alpha = alpha; p.grav = grav; p.drag = drag;
    p.rotSpd = (Math.random() - 0.5) * 1.4;
  }

  private spawnSpark(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    color: number, s0: number, maxLife: number, grav = -12
  ) {
    const p = this.sparkPool[this.sparkCursor++ % this.sparkPool.length];
    p.life = maxLife;
    p.maxLife = maxLife;
    p.sprite.visible = true;
    p.sprite.position.set(x, y, z);
    p.sprite.material.color.setHex(color);
    p.vel.set(vx, vy, vz);
    p.s0 = s0; p.s1 = s0 * 0.2; p.alpha = 1; p.grav = grav; p.drag = 1.6;
  }

  tracer(from: THREE.Vector3, to: THREE.Vector3, speed = 520) {
    const tr = this.tracers[this.tracerCursor++ % this.tracers.length];
    tr.active = true;
    tr.from.copy(from);
    tr.to.copy(to);
    const d = from.distanceTo(to);
    tr.dur = Math.max(0.025, Math.min(0.45, d / speed));
    tr.t = 0;
    tr.mesh.visible = true;
    tr.mesh.scale.set(1, 1, Math.min(7.5, Math.max(1.2, d * 0.28)));
    tr.mesh.position.copy(from);
    tr.mesh.lookAt(to);
  }

  muzzle(pos: THREE.Vector3, scale = 0.7, withLight = false) {
    const f = this.flashes.find((x) => x.life <= 0);
    if (f) {
      f.life = 0.05;
      f.s.visible = true;
      f.s.position.copy(pos);
      f.s.scale.setScalar(scale * (0.8 + Math.random() * 0.4));
      f.s.material.rotation = Math.random() * Math.PI * 2;
    }
    if (withLight) {
      this.flashLight.position.copy(pos);
      this.flashLight.intensity = 22;
      this.flashLightT = 0.055;
    }
  }

  impact(pos: THREE.Vector3, surface: "metal" | "concrete" | "wood" | "dirt") {
    const n = Math.max(2, Math.floor((surface === "metal" ? 7 : 4) * this.mult));
    const col = surface === "metal" ? 0xffcf70 : surface === "concrete" ? 0xd6d3ce : surface === "wood" ? 0xb08456 : 0x7c6a50;
    for (let i = 0; i < n; i++) {
      this.spawnSpark(
        pos.x, pos.y, pos.z,
        (Math.random() - 0.5) * 8, 1.5 + Math.random() * 5, (Math.random() - 0.5) * 8,
        surface === "metal" ? 0xffd27a : 0xffb866,
        surface === "metal" ? 0.34 : 0.16,
        0.14 + Math.random() * 0.18
      );
    }
    for (let i = 0; i < 2; i++) {
      this.spawnSmoke(
        pos.x, pos.y + 0.05, pos.z,
        (Math.random() - 0.5) * 2, 0.8 + Math.random() * 1.4, (Math.random() - 0.5) * 2,
        col, 0.35, 1.6, 0.55 + Math.random() * 0.35, 0.55, 0.3, 2.2
      );
    }
  }

  blood(pos: THREE.Vector3, armored: boolean) {
    const col = armored ? 0x60a5fa : 0x991b1b;
    const n = Math.max(2, Math.floor(4 * this.mult));
    for (let i = 0; i < n; i++) {
      if (armored) {
        this.spawnSpark(
          pos.x, pos.y, pos.z,
          (Math.random() - 0.5) * 6, 1 + Math.random() * 3, (Math.random() - 0.5) * 6,
          0x93c5fd, 0.28, 0.18
        );
      } else {
        this.spawnSmoke(
          pos.x, pos.y, pos.z,
          (Math.random() - 0.5) * 3, 0.5 + Math.random() * 1.5, (Math.random() - 0.5) * 3,
          col, 0.25, 0.95, 0.35, 0.65, -4, 2
        );
      }
    }
  }

  explosion(pos: THREE.Vector3, radius = 9) {
    const sc = radius / 9;
    // Fireball sparks
    const sn = Math.floor(24 * this.mult);
    for (let i = 0; i < sn; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = (6 + Math.random() * 18) * sc;
      this.spawnSpark(
        pos.x, pos.y + 0.5, pos.z,
        Math.cos(a) * sp, 3 + Math.random() * 14 * sc, Math.sin(a) * sp,
        i % 2 === 0 ? 0xffa63a : 0xffe49e,
        (0.9 + Math.random() * 1.4) * sc,
        0.28 + Math.random() * 0.38, -10
      );
    }
    // Fiery core + billowing dark smoke
    for (let i = 0; i < Math.floor(14 * this.mult); i++) {
      const fiery = i < 5;
      this.spawnSmoke(
        pos.x + (Math.random() - 0.5) * 2 * sc,
        pos.y + 0.6 + Math.random() * 1.5,
        pos.z + (Math.random() - 0.5) * 2 * sc,
        (Math.random() - 0.5) * 7 * sc,
        (fiery ? 2 : 4) + Math.random() * 5 * sc,
        (Math.random() - 0.5) * 7 * sc,
        fiery ? 0xff7b24 : 0x2c2a28,
        (fiery ? 2.4 : 2.0) * sc,
        (fiery ? 6.5 : 9.5) * sc,
        fiery ? 0.55 : 1.8 + Math.random() * 1.4,
        fiery ? 0.9 : 0.78,
        fiery ? 1.5 : 0.9, 1.3
      );
    }
    // Expanding shockwave ring
    const r = this.rings.find((x) => x.life <= 0);
    if (r) {
      r.life = 0.38; r.maxLife = 0.38; r.maxR = radius * 1.35;
      r.mesh.visible = true;
      r.mesh.position.set(pos.x, pos.y + 0.35, pos.z);
      r.mesh.scale.setScalar(0.5);
    }
    this.flashLight.position.set(pos.x, pos.y + 2, pos.z);
    this.flashLight.intensity = 140 * sc;
    this.flashLightT = 0.18;
  }

  deploySmokeCloud(pos: THREE.Vector3) {
    this.smokeClouds.push({ pos: pos.clone(), radius: 7.5, life: 11, emitAcc: 1 });
    for (let i = 0; i < 10; i++) {
      this.spawnSmoke(
        pos.x + (Math.random() - 0.5) * 4,
        pos.y + 1.2 + Math.random() * 1.8,
        pos.z + (Math.random() - 0.5) * 4,
        (Math.random() - 0.5) * 2.5, 0.8 + Math.random(), (Math.random() - 0.5) * 2.5,
        0xd8dde2, 3.2, 7.8, 3.8, 0.92, 0.1, 1.4
      );
    }
  }

  blocksLOS(a: THREE.Vector3, b: THREE.Vector3): boolean {
    for (const c of this.smokeClouds) {
      if (distPointToSegment(c.pos.x, c.pos.y + 2, c.pos.z, a.x, a.y, a.z, b.x, b.y, b.z) < c.radius * 0.85) {
        return true;
      }
    }
    return false;
  }

  flareSmoke(pos: THREE.Vector3, color = 0xef4444) {
    this.spawnSmoke(
      pos.x + (Math.random() - 0.5) * 0.4, pos.y + 0.8, pos.z + (Math.random() - 0.5) * 0.4,
      0.8 + (Math.random() - 0.5) * 0.6, 3.8 + Math.random() * 1.5, (Math.random() - 0.5) * 0.6,
      color, 1.3, 5.2, 3.4, 0.65, 0.4, 0.5
    );
  }

  stackSmoke(pos: THREE.Vector3) {
    this.spawnSmoke(
      pos.x, pos.y, pos.z,
      2.6, 3.4, 0.8, 0x3b3e42, 3.2, 11.5, 5.5, 0.42, 0.25, 0.2
    );
  }

  dust(pos: THREE.Vector3, scale = 1, color = 0x8f826c) {
    this.spawnSmoke(
      pos.x + (Math.random() - 0.5) * 0.8, pos.y + 0.25, pos.z + (Math.random() - 0.5) * 0.8,
      (Math.random() - 0.5) * 2, 0.8 + Math.random(), (Math.random() - 0.5) * 2,
      color, 0.7 * scale, 2.5 * scale, 0.75, 0.45, 0.2, 1.8
    );
  }

  setRain(on: boolean, quality: "low" | "medium" | "high") {
    if (on && !this.rainLines) {
      const count = quality === "low" ? 350 : quality === "medium" ? 650 : 1000;
      this.rainPos = new Float32Array(count * 6);
      for (let i = 0; i < count; i++) {
        const x = (Math.random() - 0.5) * 68;
        const y = Math.random() * 34;
        const z = (Math.random() - 0.5) * 68;
        this.rainPos[i * 6] = x; this.rainPos[i * 6 + 1] = y; this.rainPos[i * 6 + 2] = z;
        this.rainPos[i * 6 + 3] = x + 0.14; this.rainPos[i * 6 + 4] = y - 1.45; this.rainPos[i * 6 + 5] = z;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(this.rainPos, 3));
      const m = new THREE.LineBasicMaterial({ color: 0xc8dce8, transparent: true, opacity: 0.34, depthWrite: false });
      this.rainLines = new THREE.LineSegments(g, m);
      this.rainLines.frustumCulled = false;
      this.scene.add(this.rainLines);
    } else if (!on && this.rainLines) {
      this.scene.remove(this.rainLines);
      this.rainLines.geometry.dispose();
      (this.rainLines.material as THREE.Material).dispose();
      this.rainLines = null;
      this.rainPos = null;
    }
  }

  clear() {
    this.smokeClouds = [];
    for (const p of this.smokePool) { p.life = 0; p.sprite.visible = false; }
    for (const p of this.sparkPool) { p.life = 0; p.sprite.visible = false; }
    for (const t of this.tracers) { t.active = false; t.mesh.visible = false; }
  }

  update(dt: number, camPos: THREE.Vector3) {
    const stepPool = (pool: Puff[], fadeIn: boolean) => {
      for (let i = 0; i < pool.length; i++) {
        const p = pool[i];
        if (p.life <= 0) continue;
        p.life -= dt;
        if (p.life <= 0) { p.sprite.visible = false; continue; }
        const k = 1 - p.life / p.maxLife;
        p.vel.y += p.grav * dt;
        const dr = Math.exp(-p.drag * dt);
        p.vel.multiplyScalar(dr);
        p.sprite.position.addScaledVector(p.vel, dt);
        p.sprite.scale.setScalar(p.s0 + (p.s1 - p.s0) * k);
        const env = fadeIn ? Math.min(1, k * 5) * (1 - k) : 1 - k;
        p.sprite.material.opacity = p.alpha * env;
        p.sprite.material.rotation += p.rotSpd * dt;
      }
    };
    stepPool(this.smokePool, true);
    stepPool(this.sparkPool, false);

    for (let i = this.smokeClouds.length - 1; i >= 0; i--) {
      const c = this.smokeClouds[i];
      c.life -= dt;
      c.emitAcc += dt;
      if (c.emitAcc > 0.22 && c.life > 1.5) {
        c.emitAcc = 0;
        this.spawnSmoke(
          c.pos.x + (Math.random() - 0.5) * 6,
          c.pos.y + 1.0 + Math.random() * 2.2,
          c.pos.z + (Math.random() - 0.5) * 6,
          (Math.random() - 0.5) * 1.2, 0.5, (Math.random() - 0.5) * 1.2,
          0xd5dbe0, 3.8, 7.6, 2.8, 0.85, 0.08, 1.2
        );
      }
      if (c.life <= 0) this.smokeClouds.splice(i, 1);
    }

    for (const tr of this.tracers) {
      if (!tr.active) continue;
      tr.t += dt;
      const k = tr.t / tr.dur;
      if (k >= 1) { tr.active = false; tr.mesh.visible = false; continue; }
      tr.mesh.position.lerpVectors(tr.from, tr.to, k);
    }

    for (const r of this.rings) {
      if (r.life <= 0) continue;
      r.life -= dt;
      if (r.life <= 0) { r.mesh.visible = false; continue; }
      const k = 1 - r.life / r.maxLife;
      r.mesh.scale.setScalar(0.5 + r.maxR * (1 - Math.pow(1 - k, 3)));
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - k) * 0.7;
    }

    for (const f of this.flashes) {
      if (f.life <= 0) continue;
      f.life -= dt;
      if (f.life <= 0) f.s.visible = false;
    }

    if (this.flashLightT > 0) {
      this.flashLightT -= dt;
      this.flashLight.intensity = this.flashLightT <= 0 ? 0 : this.flashLight.intensity * 0.72;
    }

    if (this.rainLines && this.rainPos) {
      const n = this.rainPos.length / 6;
      const dy = 38 * dt;
      const dx = 3.8 * dt;
      for (let i = 0; i < n; i++) {
        const b = i * 6;
        let x = this.rainPos[b] + dx;
        let y = this.rainPos[b + 1] - dy;
        let z = this.rainPos[b + 2];
        if (y < camPos.y - 6 || Math.abs(x - camPos.x) > 36 || Math.abs(z - camPos.z) > 36) {
          x = camPos.x + (Math.random() - 0.5) * 68;
          y = camPos.y + 18 + Math.random() * 14;
          z = camPos.z + (Math.random() - 0.5) * 68;
        }
        this.rainPos[b] = x; this.rainPos[b + 1] = y; this.rainPos[b + 2] = z;
        this.rainPos[b + 3] = x + 0.14; this.rainPos[b + 4] = y - 1.45; this.rainPos[b + 5] = z;
      }
      this.rainLines.geometry.attributes.position.needsUpdate = true;
    }
  }
}
