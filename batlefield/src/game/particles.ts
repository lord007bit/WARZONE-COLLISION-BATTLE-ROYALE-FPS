// ============================================================
// PARTICLES — pooled points, tracers, layered flashes, casings,
//             decals, explosions and rain (4B.4)
// ============================================================
//
// Every system here is a fixed pool created once: nothing in the firing path
// allocates, and nothing grows without bound no matter how long a match runs.
//
//   points   — sparks and smoke as two `Points` clouds with a custom soft-disc
//              shader (unchanged from Phase 2);
//   tracers  — 48 stretched additive quads, one per in-flight round;
//   flashes  — a layered muzzle flash: a hot core sprite plus two crossed
//              "star" quads, so the flash has a shape instead of being a blob;
//   casings  — one `InstancedMesh` of brass cases that eject to the right,
//              tumble, bounce off the ground and fade;
//   decals   — one `InstancedMesh` ring buffer of bullet holes (48), so surface
//              damage is visible but bounded;
//   explosions — dark core plume, ember burst, and two delayed smoke pulses,
//              with the point light intensity clamped.
import * as THREE from "three";
import { PLATE_SHARDS } from "./feedback";

/** Surfaces a bullet can strike, each with its own impact signature. */
export type ImpactSurface = "metal" | "concrete" | "dirt" | "flesh" | "armor";

/** Point-light ceiling, so a burst of explosions cannot white-out the frame. */
const FLASH_MAX_INTENSITY = 80;
/** A muzzle flash lights the room; it must not light the whole map. */
const MUZZLE_FLASH_INTENSITY = 14;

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
  mat!: THREE.ShaderMaterial;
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
    this.mat = mat;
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
  /** Core glow sprite plus two crossed star quads. */
  group: THREE.Group;
  glow: THREE.Sprite;
  starA: THREE.Mesh;
  starB: THREE.Mesh;
  starMat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  active: boolean;
  grow: number;
}

// ---------------- casings ----------------
interface Casing {
  active: boolean;
  life: number;
  maxLife: number;
  vx: number; vy: number; vz: number;
  spinX: number; spinY: number; spinZ: number;
  rx: number; ry: number; rz: number;
  x: number; y: number; z: number;
  bounced: number;
}

/**
 * Star-shaped flash texture.
 *
 * Four spikes plus a hot core: the quad reads as a muzzle flash rather than a
 * fuzzy ball, and because it is a single additive quad it stays cheap.
 */
function starTexture(): THREE.Texture | null {
  if (typeof document === "undefined") return null;
  const size = 128;
  const cv = document.createElement("canvas");
  cv.width = size; cv.height = size;
  const ctx = cv.getContext("2d");
  if (!ctx) return null;
  const c = size / 2;
  const core = ctx.createRadialGradient(c, c, 0, c, c, c * 0.42);
  core.addColorStop(0, "rgba(255,255,245,1)");
  core.addColorStop(0.4, "rgba(255,226,150,0.75)");
  core.addColorStop(1, "rgba(255,150,40,0)");
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(c, c, c * 0.42, 0, Math.PI * 2);
  ctx.fill();
  // Spikes: two long, two short, drawn as thin triangles.
  const spikes: [number, number, number][] = [[0, 1.0, 0.06], [Math.PI / 2, 1.0, 0.06], [Math.PI / 4, 0.55, 0.04], [-Math.PI / 4, 0.55, 0.04]];
  for (const [angle, len, width] of spikes) {
    ctx.save();
    ctx.translate(c, c);
    ctx.rotate(angle);
    const grad = ctx.createLinearGradient(0, 0, c * len, 0);
    grad.addColorStop(0, "rgba(255,240,200,0.95)");
    grad.addColorStop(1, "rgba(255,140,30,0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, -c * width);
    ctx.lineTo(c * len, 0);
    ctx.lineTo(0, c * width);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  return new THREE.CanvasTexture(cv);
}

function flashTexture(): THREE.Texture | null {
  // Head-less (tests, soak): no canvas, so the flash renders untextured. The
  // sprite still works — it is just additive colour without the soft falloff.
  if (typeof document === "undefined") return null;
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
  /** Ejected brass, one instanced mesh, ring buffer over `Casing` slots. */
  readonly casings: THREE.InstancedMesh;
  private readonly casingSlots: Casing[] = [];
  private casingCursor = 0;
  /** Bullet holes, one instanced mesh in a ring buffer (bounded, never grows). */
  readonly decals: THREE.InstancedMesh;
  private decalCursor = 0;
  private readonly decalMax: number;
  private readonly casingGeo: THREE.CylinderGeometry;
  private readonly casingMat: THREE.MeshStandardMaterial;
  private readonly decalGeo: THREE.PlaneGeometry;
  private readonly decalMat: THREE.MeshStandardMaterial;
  private readonly starTex: THREE.Texture | null;
  private readonly flashTex: THREE.Texture | null;
  /** Star quad geometry shared by every flash layer. */
  private readonly starQuadGeo = new THREE.PlaneGeometry(1, 1);
  /** Delayed secondary explosion puffs (bounded queue, no timers). */
  private readonly pending: { t: number; x: number; y: number; z: number; radius: number }[] = [];
  private readonly scratchMatrix = new THREE.Matrix4();
  private readonly scratchQuat = new THREE.Quaternion();
  private readonly scratchVec = new THREE.Vector3();
  private readonly scratchEuler = new THREE.Euler();
  private readonly decalNormal = new THREE.Vector3(0, 0, 1);
  private readonly decalScale = new THREE.Vector3(1, 1, 1);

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
    this.flashTex = fTex;
    this.starTex = starTexture();
    // Layered flash: hot core sprite + two crossed star quads, six of them.
    for (let i = 0; i < 6; i++) {
      // One material per flash: they fade independently, and six materials is
      // still six shader programs' worth of nothing.
      const starMat = new THREE.MeshBasicMaterial({
        map: this.starTex,
        color: 0xffd9a0,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const group = new THREE.Group();
      group.visible = false;
      const sm = new THREE.SpriteMaterial({ map: fTex, color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
      const glow = new THREE.Sprite(sm);
      glow.scale.setScalar(0.6);
      const starA = new THREE.Mesh(this.starQuadGeo, starMat);
      const starB = new THREE.Mesh(this.starQuadGeo, starMat);
      starB.rotation.z = Math.PI / 2;
      group.add(glow, starA, starB);
      scene.add(group);
      this.flashes.push({ group, glow, starA, starB, starMat, life: 0, maxLife: 0.06, active: false, grow: 1 });
    }
    // Brass casings: one instanced mesh, ring-buffered slots.
    this.casingGeo = new THREE.CylinderGeometry(0.009, 0.011, 0.032, 8, 1, false);
    this.casingMat = new THREE.MeshStandardMaterial({ color: 0xc9a227, metalness: 0.95, roughness: 0.32 });
    this.casings = new THREE.InstancedMesh(this.casingGeo, this.casingMat, 32);
    this.casings.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.casings.frustumCulled = false;
    this.casings.count = 0;
    for (let i = 0; i < 32; i++) {
      this.casingSlots.push({ active: false, life: 0, maxLife: 0, vx: 0, vy: 0, vz: 0, spinX: 0, spinY: 0, spinZ: 0, rx: 0, ry: 0, rz: 0, x: 0, y: 0, z: 0, bounced: 0 });
    }
    scene.add(this.casings);
    // Bullet holes: 48 instanced quads, overwritten oldest-first.
    this.decalMax = 48;
    this.decalGeo = new THREE.PlaneGeometry(1, 1);
    this.decalMat = new THREE.MeshStandardMaterial({
      map: this.holeTexture(),
      color: 0xffffff,
      transparent: true,
      depthWrite: false,
      roughness: 0.9,
      metalness: 0,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    this.decals = new THREE.InstancedMesh(this.decalGeo, this.decalMat, this.decalMax);
    this.decals.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.decals.frustumCulled = false;
    this.decals.count = 0;
    this.decals.instanceMatrix.needsUpdate = true;
    scene.add(this.decals);
    this.flashLight = new THREE.PointLight(0xffc37a, 0, 18, 2);
    scene.add(this.flashLight);
  }

  /** Small radial "hole" texture for bullet decals (round, dark, opaque core). */
  private holeTexture(): THREE.Texture | null {
    if (typeof document === "undefined") return null;
    const size = 64;
    const cv = document.createElement("canvas");
    cv.width = size; cv.height = size;
    const ctx = cv.getContext("2d");
    if (!ctx) return null;
    const c = size / 2;
    const grad = ctx.createRadialGradient(c, c, 1, c, c, c);
    grad.addColorStop(0, "rgba(6,6,7,1)");
    grad.addColorStop(0.45, "rgba(18,18,20,0.95)");
    grad.addColorStop(0.68, "rgba(52,50,46,0.55)");
    grad.addColorStop(1, "rgba(30,30,30,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    return new THREE.CanvasTexture(cv);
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

  /**
   * Muzzle flash.
   *
   * Three layers per shot: a rotating hot core sprite, two crossed star quads
   * (one spun 90° so the star reads from any angle) and a short shower of
   * burning powder. The point light is the only thing that touches the rest of
   * the scene, and its intensity is clamped — an unclamped flash was lighting
   * the whole treeline during a burst.
   */
  muzzle(pos: THREE.Vector3, big = false, withLight = false) {
    const f = this.flashes.find((x) => !x.active);
    if (f) {
      f.active = true;
      f.life = 0;
      f.maxLife = 0.05 + Math.random() * 0.035;
      f.grow = big ? 2.4 : 1;
      f.group.visible = true;
      f.group.position.copy(pos);
      const size = (0.42 + Math.random() * 0.3) * f.grow;
      f.group.scale.setScalar(size);
      // Random roll per shot: no two flashes look stamped out.
      f.group.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
      f.glow.material.rotation = Math.random() * Math.PI * 2;
    }
    if (withLight) this.setFlashLight(pos, MUZZLE_FLASH_INTENSITY, 0.06);
    this.sparks.emit(pos.x, pos.y, pos.z, {
      count: Math.floor(3 * this.mult) + 1, spread: 0.1, speed: 7, life: [0.05, 0.16],
      size: [0.5, 1.1], color: [1, 0.75, 0.3], grav: -2, drag: 2,
    });
  }

  /**
   * Ejects a brass case from the weapon's port.
   *
   * `right` is the shooter's right-hand axis: the case flies out and slightly
   * back, tumbles, bounces once and fades. All 32 cases live in one instanced
   * mesh, so a full-auto burst costs no draw calls and no allocation.
   */
  casing(pos: THREE.Vector3, right: THREE.Vector3) {
    const slot = this.casingSlots[this.casingCursor % this.casingSlots.length];
    this.casingCursor += 1;
    slot.active = true;
    slot.life = 0;
    slot.maxLife = 0.9 + Math.random() * 0.5;
    slot.x = pos.x + right.x * 0.05;
    slot.y = pos.y + 0.02;
    slot.z = pos.z + right.z * 0.05;
    const kick = 1.6 + Math.random() * 1.1;
    slot.vx = right.x * kick + (Math.random() - 0.5) * 0.4;
    slot.vy = 1.5 + Math.random() * 0.9;
    slot.vz = right.z * kick + (Math.random() - 0.5) * 0.4;
    slot.spinX = (Math.random() - 0.5) * 22;
    slot.spinY = (Math.random() - 0.5) * 18;
    slot.spinZ = (Math.random() - 0.5) * 22;
    slot.rx = 0; slot.ry = 0; slot.rz = 0;
    slot.bounced = 0;
    this.casings.count = Math.min(this.casingSlots.length, this.casings.count + 1);
  }

  /**
   * Stamps a bullet hole.
   *
   * `normal` is the surface normal (or, for a ray test, the incoming direction
   * negated). Holes go into a fixed ring buffer of 48 instances: after 48 rounds
   * into the same wall the oldest hole is recycled, so decals can never grow the
   * draw call count or the instance buffer.
   */
  decal(pos: THREE.Vector3, normal: THREE.Vector3, scale = 0.16) {
    const index = this.decalCursor % this.decalMax;
    this.decalCursor += 1;
    this.decals.count = Math.min(this.decalMax, this.decals.count + 1);
    this.scratchQuat.setFromUnitVectors(this.decalNormal, this.scratchVec.copy(normal).normalize());
    this.scratchMatrix.compose(
      this.scratchVec.copy(pos).addScaledVector(normal, 0.012),
      this.scratchQuat,
      this.decalScale.setScalar(scale),
    );
    this.decals.setMatrixAt(index, this.scratchMatrix);
    this.decals.instanceMatrix.needsUpdate = true;
  }

  /** Sets the flash light with a hard ceiling on intensity. */
  private setFlashLight(pos: THREE.Vector3, intensity: number, life: number): void {
    this.flashLight.position.copy(pos);
    this.flashLight.intensity = Math.min(intensity, FLASH_MAX_INTENSITY);
    this.flashLightLife = life;
  }

  /**
   * Bullet impact.
   *
   * Kept for callers that only know "hard or soft"; `impactOn` is the version
   * that knows the surface and gives each one a distinct signature:
   *   metal    — bright orange spark spray, almost no dust;
   *   concrete — grey dust puff plus a few chips;
   *   dirt     — dark brown spray that hangs, no sparks;
   *   flesh    — blood mist;
   *   armor    — dark mist with blue/amber sparks (plate hits read electrically).
   */
  impact(pos: THREE.Vector3, surfaceHard: boolean) {
    this.impactOn(pos, surfaceHard ? "metal" : "dirt");
  }

  impactOn(pos: THREE.Vector3, surface: ImpactSurface, normal?: THREE.Vector3) {
    const round = Math.floor;
    if (surface === "flesh") {
      this.blood(pos);
      return;
    }
    if (surface === "metal" || surface === "armor") {
      const armor = surface === "armor";
      this.sparks.emit(pos.x, pos.y, pos.z, {
        count: round((armor ? 9 : 8) * this.mult) + 2, spread: 0.05, speed: armor ? 6.5 : 5.5, up: 1.4,
        life: [0.1, 0.34], size: [0.35, 0.8],
        color: armor
          ? [[0.55, 0.8, 1], [1, 0.72, 0.28]]
          : [[1, 0.82, 0.42], [1, 0.55, 0.18]],
        grav: -9, drag: 1.2,
      });
      this.smoke.emit(pos.x, pos.y, pos.z, {
        count: round((armor ? 3 : 2) * this.mult) + 1, spread: 0.06, speed: 0.9, up: 1.2,
        life: [0.25, 0.6], size: [0.8, 1.6],
        color: armor ? [0.22, 0.26, 0.3] : [0.3, 0.29, 0.27],
        grav: 0.3, drag: 1.8,
      });
    } else if (surface === "concrete") {
      this.sparks.emit(pos.x, pos.y, pos.z, {
        count: round(4 * this.mult) + 1, spread: 0.06, speed: 3.6, up: 1.6,
        life: [0.08, 0.26], size: [0.3, 0.7],
        color: [[0.72, 0.7, 0.66], [0.55, 0.53, 0.5]],
        grav: -9, drag: 1.4,
      });
      this.smoke.emit(pos.x, pos.y, pos.z, {
        count: round(5 * this.mult) + 2, spread: 0.1, speed: 1.4, up: 1.8,
        life: [0.5, 1.1], size: [1.4, 2.8],
        color: [[0.66, 0.64, 0.6], [0.5, 0.48, 0.44]],
        grav: 0.35, drag: 1.5,
      });
    } else {
      // Dirt / wood / foliage: a low, dark, lingering spray.
      this.sparks.emit(pos.x, pos.y, pos.z, {
        count: round(3 * this.mult) + 1, spread: 0.07, speed: 2.6, up: 1.5,
        life: [0.12, 0.34], size: [0.3, 0.7],
        color: [[0.3, 0.25, 0.18], [0.22, 0.19, 0.14]],
        grav: -8, drag: 1.6,
      });
      this.smoke.emit(pos.x, pos.y, pos.z, {
        count: round(4 * this.mult) + 1, spread: 0.1, speed: 1.1, up: 1.3,
        life: [0.45, 1.0], size: [1.2, 2.4],
        color: [[0.36, 0.31, 0.24], [0.28, 0.24, 0.19]],
        grav: 0.25, drag: 1.7,
      });
    }
    // A hole in the surface, unless the caller says it is not a solid.
    if (normal !== undefined) this.decal(pos, normal);
  }

  blood(pos: THREE.Vector3) {
    this.smoke.emit(pos.x, pos.y, pos.z, {
      count: Math.floor(6 * this.mult) + 2, spread: 0.12, speed: 2.6, up: 0.6,
      life: [0.15, 0.45], size: [0.8, 1.6],
      color: [[0.5, 0.06, 0.05], [0.35, 0.04, 0.04]], grav: -7, drag: 1.4,
    });
  }

  /**
   * Explosion, built in layers rather than one puff:
   *
   *   1. core flash (hot, brief, clamped light);
   *   2. ember burst — fast, bright, gravity-arced;
   *   3. dark core plume — slow, dense, rises with the fireball;
   *   4. two delayed smoke pulses at 0.12 s and 0.3 s, which is what makes it
   *      read as an expanding event instead of a single frame of smoke.
   */
  explosion(pos: THREE.Vector3, radius = 8) {
    this.explosionCore(pos, radius);
    if (this.pending.length < 8) {
      this.pending.push({ t: 0.12, x: pos.x, y: pos.y + 0.4, z: pos.z, radius });
      this.pending.push({ t: 0.3, x: pos.x, y: pos.y + 1.1, z: pos.z, radius });
    }
  }

  private explosionCore(pos: THREE.Vector3, radius: number): void {
    this.sparks.emit(pos.x, pos.y, pos.z, {
      count: Math.floor(46 * this.mult) + 10, spread: 0.6, speed: 22, up: 1.2,
      life: [0.2, 0.7], size: [1.6, 3.4],
      color: [[1, 0.72, 0.25], [1, 0.45, 0.1], [1, 0.9, 0.6]], grav: -4, drag: 2,
    });
    // Dark, dense core.
    this.smoke.emit(pos.x, pos.y + 0.6, pos.z, {
      count: Math.floor(14 * this.mult) + 4, spread: 0.7, speed: 3.4, up: 1.6,
      life: [0.9, 1.9], size: [3, 6],
      color: [[0.14, 0.13, 0.12], [0.22, 0.2, 0.18]], grav: 1.4, drag: 1.4,
    });
    // Lighter outer plume.
    this.smoke.emit(pos.x, pos.y + 1.2, pos.z, {
      count: Math.floor(18 * this.mult) + 5, spread: 1.2, speed: 6, up: 2.6,
      life: [1.2, 2.8], size: [4, 8],
      color: [[0.3, 0.28, 0.26], [0.46, 0.43, 0.4]], grav: 1.0, drag: 1.5,
    });
    const f = this.flashes.find((x) => !x.active);
    if (f) {
      f.active = true;
      f.life = 0;
      f.maxLife = 0.16;
      f.grow = radius * 0.9;
      f.group.visible = true;
      f.group.position.set(pos.x, pos.y + 1, pos.z);
      f.group.scale.setScalar(radius * 0.35);
      f.group.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
    }
    this.setFlashLight(this.scratchVec.set(pos.x, pos.y + 1.5, pos.z), radius * 9, 0.14);
  }

  /**
   * Supply-crate smoke.
   *
   * `tall` switches to the phase-5E "pillar": a slower, much larger, higher column
   * that a player can see across a valley, which is the whole point of a dramatic
   * drop. Both variants come out of the same fixed pool, so neither allocates.
   */
  supplySmoke(pos: THREE.Vector3, tall = false) {
    if (tall) {
      this.smoke.emit(pos.x + (Math.random() - 0.5) * 0.6, pos.y + 0.6, pos.z + (Math.random() - 0.5) * 0.6, {
        count: 3, spread: 0.4, speed: 2.0, up: 7.5,
        life: [3.2, 5.4], size: [3.0, 6.2],
        color: [[0.9, 0.16, 0.12], [0.72, 0.09, 0.08]], grav: 0.5, drag: 0.8,
      });
      return;
    }
    this.smoke.emit(pos.x + (Math.random() - 0.5), pos.y + 0.4, pos.z + (Math.random() - 0.5), {
      count: 2, spread: 0.2, speed: 1.2, up: 3.2,
      life: [1.4, 2.6], size: [2.2, 4],
      color: [[0.85, 0.15, 0.12], [0.7, 0.1, 0.1]], grav: 0.8, drag: 1.2,
    });
  }

  /**
   * One puff of a smoke field (Phase 5C).
   *
   * `strength` scales count and size with the volume's density, so a fading
   * smoke screens visually thins out at exactly the rate it stops blocking
   * sight. The pool is fixed, so this is allocation-free.
   */
  smokeCloud(pos: THREE.Vector3, radius: number, strength: number) {
    const s = Math.max(0, Math.min(1, strength));
    if (s <= 0.02) return;
    const size = Math.max(2, Math.min(9, radius * (1.1 + s * 0.5)));
    this.smoke.emit(pos.x, pos.y + 0.6, pos.z, {
      count: Math.max(1, Math.floor(3 * this.mult * s)) + 1,
      spread: radius * 0.5,
      speed: 0.7,
      up: 1.1,
      life: [1.6, 3.0],
      size: [size, size * 1.5],
      color: [[0.82, 0.84, 0.86], [0.66, 0.69, 0.72]],
      grav: -0.15,
      drag: 0.9,
    });
  }

  /**
   * A damaged hull smoking (task 5J).
   *
   * Stage 1 (below 60 %) is oil smoke out of the engine bay; stage 2 (below 30 %)
   * is the same puff with fire added, which `vehicleFire` layers on top. `strength`
   * scales with how hurt it is, so the plume thickens as the hull dies.
   */
  vehicleSmoke(pos: THREE.Vector3, strength: number) {
    const s = Math.max(0, Math.min(1, strength));
    if (s <= 0.05) return;
    this.smoke.emit(pos.x, pos.y + 0.9, pos.z, {
      count: Math.max(1, Math.floor(this.mult * (1 + s * 2))),
      spread: 0.5,
      speed: 0.5,
      up: 1.8 + s * 1.6,
      life: [1.1, 2.4],
      size: [1.4, 3.0],
      color: [[0.22, 0.23, 0.24], [0.34, 0.33, 0.32]],
      grav: -0.4,
      drag: 1.1,
    });
  }

  /** A burning hull: black smoke with flame licks and a spark or two. */
  vehicleFire(pos: THREE.Vector3) {
    this.smoke.emit(pos.x, pos.y + 1.0, pos.z, {
      count: Math.max(1, Math.floor(this.mult * 2)),
      spread: 0.4,
      speed: 0.6,
      up: 2.6,
      life: [0.9, 1.9],
      size: [1.0, 2.2],
      color: [[0.06, 0.06, 0.07], [0.14, 0.13, 0.13]],
      grav: -0.6,
      drag: 1.2,
    });
    this.smoke.emit(pos.x, pos.y + 0.8, pos.z, {
      count: 2,
      spread: 0.3,
      speed: 0.8,
      up: 2.2,
      life: [0.18, 0.34],
      size: [0.5, 1.0],
      color: [[1.0, 0.62, 0.16], [1.0, 0.36, 0.06]],
      grav: -1.6,
      drag: 1.6,
    });
    this.sparks.emit(pos.x, pos.y + 0.9, pos.z, {
      count: 1,
      spread: 0.25,
      speed: 2.2,
      up: 3.4,
      life: [0.25, 0.5],
      size: [0.06, 0.12],
      color: [[1.0, 0.7, 0.3], [1.0, 0.4, 0.1]],
      grav: 9,
      drag: 0.4,
    });
  }

  /** Tyre smoke while the hull drifts. `slip` is m/s of lateral slide. */
  tyreSmoke(pos: THREE.Vector3, slip: number, right: THREE.Vector3) {
    const s = Math.max(0, Math.min(1, slip / 8));
    if (s <= 0.05) return;
    for (const side of [-1, 1]) {
      this.smoke.emit(
        pos.x + right.x * side * 0.9,
        pos.y + 0.25,
        pos.z + right.z * side * 0.9,
        {
          count: Math.max(1, Math.floor(this.mult * (1 + s * 2))),
          spread: 0.35,
          speed: 0.5 + s,
          up: 0.5 + s * 0.8,
          life: [0.5, 1.1],
          size: [0.8, 1.8],
          color: [[0.74, 0.74, 0.76], [0.6, 0.6, 0.62]],
          grav: -0.3,
          drag: 1.8,
          dir: right,
          dirSpread: 0.7,
        },
      );
    }
  }

  /** A short exhaust flame on boost. */
  boostFlame(pos: THREE.Vector3, dir: THREE.Vector3) {
    this.sparks.emit(pos.x, pos.y, pos.z, {
      count: Math.max(1, Math.floor(this.mult)),
      spread: 0.12,
      speed: 3.2,
      up: 0,
      life: [0.08, 0.16],
      size: [0.16, 0.3],
      color: [[1.0, 0.72, 0.2], [1.0, 0.42, 0.08]],
      grav: 0,
      drag: 2.2,
      dir,
      dirSpread: 0.25,
    });
  }

  /** Armour plate breaking: a burst of hard shards and a bright spark flash. */
  /**
   * A broken armour plate (Phase 5C).
   *
   * The shard count is deliberately fixed at eight regardless of the quality
   * multiplier: it is a read-out ("that was a plate, not health"), and a read-out
   * that changes shape with the graphics setting is not a read-out.
   */
  plateShards(pos: THREE.Vector3) {
    this.sparks.emit(pos.x, pos.y, pos.z, {
      count: PLATE_SHARDS,
      spread: 0.35,
      speed: 3.4,
      up: 2.2,
      life: [0.25, 0.55],
      size: [0.06, 0.12],
      color: [1.0, 0.78, 0.35],
      grav: 12,
      drag: 0.6,
    });
    this.smoke.emit(pos.x, pos.y, pos.z, {
      count: Math.floor(3 * this.mult) + 1, spread: 0.5, speed: 1.2, up: 0.8,
      life: [0.5, 1.0], size: [1.0, 2.0],
      color: [0.42, 0.45, 0.5], grav: 0.4, drag: 1.4,
    });
  }

  /** Flashbang pop: a huge additive quad and a hard light. */
  flashPop(pos: THREE.Vector3) {
    this.explosion(pos, 4);
    this.setFlashLight(this.scratchVec.set(pos.x, pos.y + 1, pos.z), 70, 0.3);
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
    if (on && !this.rain && typeof document !== "undefined") {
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
        f.group.visible = false;
        continue;
      }
      const k = f.life / f.maxLife;
      // Core swells slightly; the star quads flare and shrink faster, which is
      // what makes the flash feel like an event rather than a decal.
      f.glow.scale.setScalar(0.5 + k * 1.2);
      f.glow.material.opacity = (1 - k) * 0.95;
      const star = 0.55 + k * 1.9;
      f.starA.scale.setScalar(star);
      f.starB.scale.setScalar(star * 0.82);
      f.starMat.opacity = 1 - k;
      f.group.rotation.z += dt * 6;
    }
    // Delayed explosion pulses.
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const p = this.pending[i];
      p.t -= dt;
      if (p.t > 0) continue;
      this.smoke.emit(p.x, p.y, p.z, {
        count: Math.floor(8 * this.mult) + 2, spread: 1.3, speed: 3.2, up: 3.6,
        life: [1.2, 2.6], size: [3.5, 7.5],
        color: [[0.2, 0.19, 0.18], [0.34, 0.32, 0.3]], grav: 1.1, drag: 1.4,
      });
      this.pending.splice(i, 1);
    }
    // Casings: integrate, bounce off the ground, expire.
    let casingDirty = false;
    for (let i = 0; i < this.casingSlots.length; i++) {
      const c = this.casingSlots[i];
      if (!c.active) continue;
      c.life += dt;
      if (c.life >= c.maxLife) {
        c.active = false;
        casingDirty = true;
        this.scratchMatrix.makeScale(0, 0, 0);
        this.casings.setMatrixAt(i, this.scratchMatrix);
        continue;
      }
      c.vy -= 9.8 * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.z += c.vz * dt;
      if (c.y < 0.012) {
        c.y = 0.012;
        c.vy = Math.abs(c.vy) * 0.34;
        c.vx *= 0.6;
        c.vz *= 0.6;
        c.spinX *= 0.5; c.spinZ *= 0.5;
        c.bounced += 1;
        if (c.bounced > 2) { c.vx = 0; c.vz = 0; c.spinX = 0; c.spinY *= 0.4; c.spinZ = 0; }
      }
      c.rx += c.spinX * dt;
      c.ry += c.spinY * dt;
      c.rz += c.spinZ * dt;
      const fade = c.life > c.maxLife - 0.25 ? Math.max(0.01, (c.maxLife - c.life) / 0.25) : 1;
      this.scratchQuat.setFromEuler(this.scratchEuler.set(c.rx, c.ry, c.rz));
      this.scratchMatrix.compose(
        this.scratchVec.set(c.x, c.y, c.z),
        this.scratchQuat,
        this.decalScale.setScalar(fade),
      );
      this.casings.setMatrixAt(i, this.scratchMatrix);
      casingDirty = true;
    }
    if (casingDirty) this.casings.instanceMatrix.needsUpdate = true;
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

  /**
   * Releases every GPU resource this effect system created.
   *
   * A match can end and restart many times in one page session; without this the
   * tracers, flash quads, casing/decal instance buffers and rain points would be
   * re-created each time and the old ones only collected by luck.
   */
  dispose(): void {
    for (const pool of [this.sparks, this.smoke]) {
      this.scene.remove(pool.mesh);
      pool.geo.dispose();
      pool.mat.dispose();
    }
    for (const tr of this.tracers) {
      this.scene.remove(tr.mesh);
      (tr.mesh.material as THREE.Material).dispose();
      tr.mesh.geometry.dispose();
    }
    this.tracers.length = 0;
    for (const f of this.flashes) {
      this.scene.remove(f.group);
      f.glow.material.dispose();
      f.starMat.dispose();
    }
    this.flashes.length = 0;
    this.starQuadGeo.dispose();
    this.flashTex?.dispose();
    this.starTex?.dispose();
    this.scene.remove(this.casings);
    this.casings.dispose();
    this.casingGeo.dispose();
    this.casingMat.dispose();
    this.scene.remove(this.decals);
    this.decals.dispose();
    this.decalGeo.dispose();
    this.decalMat.dispose();
    this.decalMat.map?.dispose();
    this.scene.remove(this.flashLight);
    if (this.rain) {
      this.scene.remove(this.rain);
      this.rain.geometry.dispose();
      (this.rain.material as THREE.Material).dispose();
      this.rain = null;
    }
    this.rainTex?.dispose();
    this.rainTex = null;
    this.pending.length = 0;
    this.casingSlots.length = 0;
  }
}
