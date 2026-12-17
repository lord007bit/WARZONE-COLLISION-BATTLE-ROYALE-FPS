// ============================================================
// SMOKE — occlusion that AI and players both obey (Phase 5C)
// ============================================================
//
// A smoke grenade is only worth carrying if it changes what can see what. That
// means the *same* occlusion test has to gate the player's line of sight, a
// bot's target acquisition and a grenade's blast, or the screen lies.
//
// `SmokeField` is that one test plus the volumes it runs on:
//
//   • pooled: at most `MAX_VOLUMES` live, reused in place, so 200 throws in a
//     match allocate nothing after the first six;
//   • time-based: full density for 14 s, then a 4 s fade (18 s total);
//   • ray-based: a ray is blocked when it passes through enough of a volume,
//     not when it merely grazes the shell — grazing the edge of a smoke and
//     being blinded by it is the classic "smoke is useless" complaint.
//
// Pure module: no three.js, no DOM.

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface SmokeVolume {
  /** Monotonic spawn id, so the renderer can key a billboard on it. */
  id: number;
  x: number;
  y: number;
  z: number;
  radius: number;
  /** Seconds since the grenade popped. */
  age: number;
  /** Total lifetime in seconds. */
  life: number;
  /** 0..1 density multiplier, so a volume can be reused without popping. */
  density: number;
  alive: boolean;
}

export const SMOKE = {
  /** Volumes the field will hold. Six is the budget from the plan. */
  maxVolumes: 6,
  radius: 5.2,
  /** Seconds at full density. */
  fullSeconds: 14,
  /** Seconds of fade after that. */
  fadeSeconds: 4,
  /** Fraction of the cloud's diameter a ray must cross to count as blocked. */
  chordForBlock: 0.55,
  /** Opacity a ray picks up while crossing a full-density volume. */
  edgeOpacity: 0.35,
  /** Volumes beyond this many metres render at reduced cost. */
  farLod: 45,
} as const;

export class SmokeField {
  readonly volumes: SmokeVolume[] = [];
  private nextId = 1;
  /** Low-frequency drift, so smoke is not a static sphere. */
  private drift = 0;

  constructor() {
    for (let i = 0; i < SMOKE.maxVolumes; i += 1) {
      this.volumes.push({ id: i, x: 0, y: -9999, z: 0, radius: 0, age: 0, life: 0, density: 0, alive: false });
    }
  }

  /** Number of live volumes (the renderer draws exactly this many). */
  get live(): number {
    let n = 0;
    for (const v of this.volumes) if (v.alive) n += 1;
    return n;
  }

  /**
   * Pops a smoke at a point.
   *
   * Returns the volume it took (reusing the oldest when the pool is full) or
   * `null` when the pool is empty and nothing could be reclaimed — which cannot
   * happen with `maxVolumes ≥ 1`, but the signature says so.
   */
  spawn(x: number, y: number, z: number, radius: number = SMOKE.radius): SmokeVolume | null {
    let target: SmokeVolume | null = null;
    for (const v of this.volumes) {
      if (!v.alive) { target = v; break; }
    }
    if (target === null) {
      // Pool full: recycle the oldest, which is the one closest to fading.
      let oldest = Infinity;
      for (const v of this.volumes) {
        if (v.age > oldest) continue;
        oldest = v.age;
        target = v;
      }
    }
    if (target === null) return null;
    target.x = x;
    target.y = y;
    target.z = z;
    target.radius = Math.max(0.5, radius);
    target.age = 0;
    target.life = SMOKE.fullSeconds + SMOKE.fadeSeconds;
    target.density = 1;
    target.alive = true;
    target.id = this.nextId;
    this.nextId = this.nextId >= 1_000_000 ? 1 : this.nextId + 1;
    return target;
  }

  clear(): void {
    for (const v of this.volumes) {
      v.alive = false;
      v.density = 0;
      v.age = 0;
      v.life = 0;
      v.radius = 0;
    }
  }

  /** Advances lifetimes and the drift phase. */
  update(dt: number): void {
    if (!Number.isFinite(dt) || dt <= 0) return;
    this.drift += dt;
    for (const v of this.volumes) {
      if (!v.alive) continue;
      v.age += dt;
      if (v.age >= v.life) {
        v.alive = false;
        v.density = 0;
        continue;
      }
      const fadeStart = SMOKE.fullSeconds;
      v.density = v.age <= fadeStart ? 1 : Math.max(0, 1 - (v.age - fadeStart) / SMOKE.fadeSeconds);
      // Gentle growth over the first two seconds: smoke expands as it settles.
      const grow = Math.min(1, v.age / 2);
      v.density *= 0.65 + grow * 0.35;
    }
  }

  /** Density of the smoke at a point, 0 when outside every volume. */
  opacityAt(point: Vec3Like): number {
    let out = 0;
    for (const v of this.volumes) {
      if (!v.alive || v.density <= 0) continue;
      const d = Math.hypot(point.x - v.x, point.y - v.y, point.z - v.z);
      if (d >= v.radius) continue;
      // Denser at the core than at the shell.
      const k = 1 - d / v.radius;
      out = Math.max(out, v.density * (0.55 + 0.45 * k));
    }
    return out;
  }

  /**
   * True when smoke blocks the segment `a → b`.
   *
   * Two rules, and the second exists because the first one has a hole:
   *
   * 1. **A chord long enough to matter.** The segment must cross at least
   *    `chordForBlock` of the cloud's *diameter*. A ray that clips the outermost
   *    half-metre of a 5.2 m cloud sees through it; a ray through the middle does
   *    not. Measuring against the diameter keeps the threshold meaningful at
   *    every radius (a fraction of the radius would let twice as much smoke
   *    through a small cloud as a large one).
   * 2. **Standing in it.** If either end of the segment is inside a live volume,
   *    the sight line is blocked regardless of chord. A short segment between two
   *    people in the same cloud crosses almost no chord, and without this rule
   *    they could see each other perfectly inside a smoke screen.
   */
  blocks(a: Vec3Like, b: Vec3Like): boolean {
    if (this.inside(a) || this.inside(b)) return true;
    return this.chord(a, b) >= SMOKE.chordForBlock;
  }

  /** True when a point is within a live volume at meaningful density. */
  inside(p: Vec3Like): boolean {
    for (const v of this.volumes) {
      if (!v.alive || v.density < 0.35) continue;
      const dx = p.x - v.x;
      const dy = p.y - v.y;
      const dz = p.z - v.z;
      if (dx * dx + dy * dy + dz * dz <= v.radius * v.radius) return true;
    }
    return false;
  }

  /** How much smoke sits along `a → b`, 0..1 — used for the HUD's "obscured" hint. */
  obscuration(a: Vec3Like, b: Vec3Like): number {
    let out = 0;
    for (const v of this.volumes) {
      if (!v.alive || v.density <= 0) continue;
      const chord = this.chordFor(v, a, b);
      if (chord <= 0) continue;
      const k = Math.min(1, chord / (v.radius * 2));
      out = Math.max(out, v.density * (0.4 + 0.6 * k));
    }
    return Math.min(1, out);
  }

  /** Longest chord (in radii) any live volume cuts through the segment. */
  private chord(a: Vec3Like, b: Vec3Like): number {
    let best = 0;
    for (const v of this.volumes) {
      if (!v.alive || v.density <= 0) continue;
      const c = this.chordFor(v, a, b);
      if (c > 0) best = Math.max(best, c / Math.max(0.001, v.radius * 2));
    }
    return best;
  }

  /**
   * Length of the segment's intersection with one volume, in metres.
   *
   * Standard ray/sphere maths with the two roots clamped to the segment; the
   * result is the length *inside* the sphere, which is what shading and
   * occlusion both actually care about.
   */
  private chordFor(v: SmokeVolume, a: Vec3Like, b: Vec3Like): number {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return 0;
    const ux = dx / len;
    const uy = dy / len;
    const uz = dz / len;
    // Vector from the sphere centre to the segment start.
    const ox = a.x - v.x;
    const oy = a.y - v.y;
    const oz = a.z - v.z;
    const bDot = ox * ux + oy * uy + oz * uz;
    const c = ox * ox + oy * oy + oz * oz - v.radius * v.radius;
    const disc = bDot * bDot - c;
    if (disc <= 0) return 0;
    const sqrt = Math.sqrt(disc);
    const t0 = -bDot - sqrt;
    const t1 = -bDot + sqrt;
    const enter = Math.max(0, t0);
    const exit = Math.min(len, t1);
    return Math.max(0, exit - enter);
  }

  /** Drift phase, so the renderer can offset its noise animation. */
  get phase(): number {
    return this.drift;
  }
}
