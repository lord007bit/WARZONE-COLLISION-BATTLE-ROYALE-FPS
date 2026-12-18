// ============================================================
// ACOUSTICS — zones, occlusion, air absorption and tension (task 5K)
// ============================================================
//
// The whole point of this module is that the *decisions* of the mix are pure
// functions, so they can be tested without an AudioContext and cannot drift
// from the numbers the plan promised:
//
//   zones        open RT60 1.1 s, interior 0.55 s, bunker 2.4 s, crossfaded
//                over 0.35 s with an equal-power envelope (click-free by
//                construction: fadeOut² + fadeIn² === 1);
//   occlusion    a wall between shooter and listener costs 6 dB and a 2.2 kHz
//                low-pass; a second wall costs another 6 dB and 1.2 kHz;
//   air          distance absorbs the high end before it absorbs the level,
//                which is what makes a rifle across the valley read as *far*
//                rather than merely quiet;
//   tension      the heartbeat bed is monotonic in the number of players left
//                (60 BPM at six or more, 104 BPM alone).
//
// No `three`, no DOM, no `Math.random()`: the bed's cadence and the crack's
// radius are numbers, and the numbers are asserted by `acoustics.test.ts`.

export const ACOUSTIC_ZONES = ["open", "interior", "bunker"] as const;
export type AcousticZone = (typeof ACOUSTIC_ZONES)[number];

export interface ZoneProfile {
  /** Reverb time to -60 dB, seconds (the plan's 1.1 / 0.55 / 2.4). */
  readonly rt60: number;
  /** Level of the reverb return at this zone. */
  readonly send: number;
  /** One-pole cutoff of the impulse tail: a bunker is dark, a field is bright. */
  readonly dampingHz: number;
  /** Pre-delay before the first reflection, seconds. */
  readonly preDelaySec: number;
  /** How "late" the tail is: early reflections vs a diffuse wash, 0..1. */
  readonly diffusion: number;
}

export const ACOUSTICS = {
  /** Equal-power crossfade between zones (the plan's 0.35 s). */
  crossfadeSeconds: 0.35,
  zones: {
    open: { rt60: 1.1, send: 0.22, dampingHz: 7800, preDelaySec: 0.031, diffusion: 0.35 },
    interior: { rt60: 0.55, send: 0.34, dampingHz: 5200, preDelaySec: 0.009, diffusion: 0.7 },
    bunker: { rt60: 2.4, send: 0.52, dampingHz: 3200, preDelaySec: 0.018, diffusion: 0.9 },
  },
  /**
   * One obstruction: -6 dB and a 2.2 kHz ceiling. Two or more: -12 dB and a
   * 1.2 kHz ceiling — the second wall is what makes a bunker's interior sound
   * *buried* rather than merely indoors.
   */
  occlusion: {
    gain: 0.5,
    lowpassHz: 2200,
    deepGain: 0.25,
    deepLowpassHz: 1200,
    maxWalls: 2,
  },
  /** Distance: level falls off like a real point source, highs fall off faster. */
  air: {
    refDistance: 30,
    /** Metres over which the high end halves. */
    hfHalfDistance: 90,
    minCutoffHz: 900,
    maxCutoffHz: 18000,
    maxDistance: 900,
  },
  /** A supersonic crack is only audible inside this radius of the bullet path. */
  crack: { radius: 4, minGain: 0.12, panScale: 0.8 },
  /** Heartbeat bed: 60 BPM at `calmAlive`+, 104 BPM at one player left. */
  heartbeat: {
    bpmMin: 60,
    bpmMax: 104,
    calmAlive: 6,
    soloAlive: 1,
    /** Level of the bed at the calm end and at the solo end. */
    levelMin: 0.18,
    levelMax: 0.42,
    /** How far the bed ducks the ambience while it plays. */
    duck: 0.22,
  },
  /** The gas mask: everything except the breath goes through this low-pass. */
  mask: { cutoffHz: 900, resonanceQ: 0.8, fadeSeconds: 0.25 },
} as const;

/** A box of air that counts as indoors. `bunker` beats `interior` on overlap. */
export interface AcousticVolume {
  readonly kind: Exclude<AcousticZone, "open">;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly minZ: number;
  readonly maxZ: number;
  /** Human name, used by the HUD/telemetry and the soak's counters. */
  readonly name: string;
}

/** Builds a volume centred on `(x, z)`, `height` tall from `floorY`. */
export function volumeAt(
  name: string,
  kind: Exclude<AcousticZone, "open">,
  x: number,
  z: number,
  halfWidth: number,
  halfDepth: number,
  floorY: number,
  height: number,
): AcousticVolume {
  return {
    kind,
    name,
    minX: x - halfWidth,
    maxX: x + halfWidth,
    minY: floorY,
    maxY: floorY + height,
    minZ: z - halfDepth,
    maxZ: z + halfDepth,
  };
}

/** Lenient zone lookup: anything unknown is `open`. */
export function zoneOf(value: unknown): AcousticZone {
  return typeof value === "string" && (ACOUSTIC_ZONES as readonly string[]).includes(value)
    ? (value as AcousticZone)
    : "open";
}

export function zoneProfile(zone: AcousticZone): ZoneProfile {
  return ACOUSTICS.zones[zone];
}

/**
 * Which acoustic zone a point is in.
 *
 * `bunker` wins over `interior` when both contain the point (a bunker inside a
 * base is still a bunker), and among equals the *smallest* volume wins so a
 * room inside a bigger shell is heard as the room. Volumes are few, so this is
 * a linear scan — it runs once per frame, not once per source.
 */
export function zoneAt(x: number, y: number, z: number, volumes: readonly AcousticVolume[]): AcousticZone {
  let best: AcousticVolume | null = null;
  let bestRank = -1;
  let bestVolume = Infinity;
  for (const v of volumes) {
    if (x < v.minX || x > v.maxX) continue;
    if (z < v.minZ || z > v.maxZ) continue;
    if (y < v.minY - 0.6 || y > v.maxY + 0.6) continue;
    const rank = v.kind === "bunker" ? 2 : 1;
    const volume = (v.maxX - v.minX) * (v.maxZ - v.minZ) * (v.maxY - v.minY);
    if (rank > bestRank || (rank === bestRank && volume < bestVolume)) {
      bestRank = rank;
      bestVolume = volume;
      best = v;
    }
  }
  return best === null ? "open" : best.kind;
}

/** The name of the volume a point is in, for telemetry and subtitles. */
export function volumeNameAt(x: number, y: number, z: number, volumes: readonly AcousticVolume[]): string | null {
  for (const v of volumes) {
    if (x < v.minX || x > v.maxX) continue;
    if (z < v.minZ || z > v.maxZ) continue;
    if (y < v.minY - 0.6 || y > v.maxY + 0.6) continue;
    return v.name;
  }
  return null;
}

/** Slab test: does the segment `a→b` cross this box at all? */
export function segmentHitsBox(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  box: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number },
): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  let tMin = 0;
  let tMax = 1;
  const axes: readonly [number, number, number, number][] = [
    [ax, dx, box.minX, box.maxX],
    [ay, dy, box.minY, box.maxY],
    [az, dz, box.minZ, box.maxZ],
  ];
  for (const [origin, delta, lo, hi] of axes) {
    if (Math.abs(delta) < 1e-9) {
      if (origin < lo || origin > hi) return false;
      continue;
    }
    let t1 = (lo - origin) / delta;
    let t2 = (hi - origin) / delta;
    if (t1 > t2) {
      const swap = t1;
      t1 = t2;
      t2 = swap;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }
  return true;
}

export interface OcclusionResult {
  /** Linear gain multiplier (0.5 for one wall, 0.25 for two). */
  readonly gain: number;
  /** Low-pass ceiling the voice should use. */
  readonly lowpassHz: number;
  /** Obstructions counted (capped at `ACOUSTICS.occlusion.maxWalls`). */
  readonly walls: number;
}

/**
 * How much a wall costs.
 *
 * `blockers` are the world's collider boxes; only those the segment actually
 * crosses count. The result is capped at two walls, because a third adds
 * nothing audible and the cap keeps the cost predictable.
 */
export function occlusion(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  blockers: readonly { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number }[],
): OcclusionResult {
  const o = ACOUSTICS.occlusion;
  let walls = 0;
  for (const box of blockers) {
    if (segmentHitsBox(ax, ay, az, bx, by, bz, box)) {
      walls += 1;
      if (walls >= o.maxWalls) break;
    }
  }
  if (walls === 0) return { gain: 1, lowpassHz: ACOUSTICS.air.maxCutoffHz, walls: 0 };
  if (walls === 1) return { gain: o.gain, lowpassHz: o.lowpassHz, walls: 1 };
  return { gain: o.deepGain, lowpassHz: o.deepLowpassHz, walls };
}

/**
 * Air absorption.
 *
 * Level falls off as a point source (`ref / (ref + d)`), while the high end
 * halves every `hfHalfDistance` metres — the second curve is the one that
 * carries distance in a mix, and it is what the `distantShot` voice uses.
 */
export function airAbsorb(distance: number): { gain: number; lowpassHz: number; distance: number } {
  const air = ACOUSTICS.air;
  const d = Number.isFinite(distance) ? Math.max(0, distance) : 0;
  const gain = clamp01(air.refDistance / (air.refDistance + d));
  const octaves = d / air.hfHalfDistance;
  const lowpassHz = Math.max(air.minCutoffHz, air.maxCutoffHz / (1 + octaves));
  return { gain, lowpassHz, distance: d };
}

/** True when a source is inside the audible range at all. */
export function audible(distance: number): boolean {
  return Number.isFinite(distance) && distance <= ACOUSTICS.air.maxDistance;
}

/** Reverb send for a zone (how wet a voice fired *there* should be). */
export function reverbSendFor(zone: AcousticZone): number {
  return ACOUSTICS.zones[zone].send;
}

export interface Crossfade {
  /** Gain of the zone being left (1 → 0). */
  readonly out: number;
  /** Gain of the zone being entered (0 → 1). */
  readonly in: number;
}

/**
 * Equal-power crossfade envelope.
 *
 * `out² + in² === 1` for every `t`, so a zone change cannot dip (a click) or
 * sum past unity (a clip) — that identity is the envelope test.
 */
export function crossfade(t: number, seconds = ACOUSTICS.crossfadeSeconds): Crossfade {
  const span = seconds > 0 ? seconds : ACOUSTICS.crossfadeSeconds;
  const k = clamp01(Number.isFinite(t) ? t / span : 1);
  return { out: Math.cos((k * Math.PI) / 2), in: Math.sin((k * Math.PI) / 2) };
}

/**
 * Heartbeat cadence for the number of players still alive.
 *
 * Monotonic by construction: one player left is `bpmMax`, `calmAlive` or more is
 * `bpmMin`, and the interpolation is linear in between.
 */
export function heartbeatBpm(alive: number): number {
  const hb = ACOUSTICS.heartbeat;
  const n = Number.isFinite(alive) ? alive : hb.calmAlive;
  if (n >= hb.calmAlive) return hb.bpmMin;
  if (n <= hb.soloAlive) return hb.bpmMax;
  const k = (hb.calmAlive - n) / (hb.calmAlive - hb.soloAlive);
  return hb.bpmMin + (hb.bpmMax - hb.bpmMin) * clamp01(k);
}

/** HUD/subtitle names for the zones. */
export const ACOUSTIC_ZONE_LABELS: Record<AcousticZone, string> = {
  open: "OPEN AIR",
  interior: "INDOORS",
  bunker: "BUNKER",
};

export function acousticZoneLabels(): Record<AcousticZone, string> {
  return ACOUSTIC_ZONE_LABELS;
}

/** Level of the heartbeat bed: louder as the lobby thins. */
export function heartbeatLevel(alive: number): number {
  const hb = ACOUSTICS.heartbeat;
  const n = Number.isFinite(alive) ? alive : hb.calmAlive;
  const k = clamp01((hb.calmAlive - n) / (hb.calmAlive - hb.soloAlive));
  return hb.levelMin + (hb.levelMax - hb.levelMin) * k;
}

/** Seconds between beats at a given cadence. */
export function heartbeatInterval(bpm: number): number {
  const rate = Number.isFinite(bpm) ? Math.max(20, Math.min(200, bpm)) : ACOUSTICS.heartbeat.bpmMin;
  return 60 / rate;
}

/**
 * Gain of a bullet crack at `miss` metres from the round's path.
 *
 * The crack is a *proximity* cue: outside 4 m it does not exist, and inside it
 * rises steeply so a round that parts your hair is unmistakable.
 */
export function crackGain(miss: number): number {
  const c = ACOUSTICS.crack;
  if (!Number.isFinite(miss)) return 0;
  // A zero or negative miss is a hit (the round did not pass by at all).
  const d = miss <= 0 ? 0 : miss;
  if (d > c.radius) return 0;
  const k = 1 - d / c.radius;
  return c.minGain + (1 - c.minGain) * k * k;
}

/** Convenience for callers: should a near miss play a crack at all? */
export function isCrack(miss: number): boolean {
  return crackGain(miss) > 0;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
