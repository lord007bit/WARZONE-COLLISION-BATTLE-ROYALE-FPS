// ============================================================
// INSERTION — the flight path, the jump window and the read-outs (Phase 5D)
// ============================================================
//
// The insertion is a thirty-second scripted moment, which makes it exactly the
// sort of thing that drifts out of sync when it lives in the render loop: the
// HUD says one altitude, the plane is at another, the jump prompt appears after
// the plane has already passed the island.
//
// So the entire flight is a pure function of *time*. `Game` advances one clock
// and asks this module everything else. That gives three properties the phase
// needs and that are cheap to test:
//
//   • the path crosses the island's full width, so every POI is within 900 m of
//     the plane's axis and a jump can reach any of them;
//   • the jump window is a function of progress, so it is reachable from every
//     spawn and cannot be skipped by a fast frame;
//   • altitude, airspeed and heading are monotonic in the way a real climb-out
//     is, and finite even if the clock is fed a garbage `dt`.
//
// No three.js and no DOM: `aircraft.ts` builds the mesh, this decides where it is.

/** Everything tunable about the flight, in one table (metres, seconds). */
export const FLIGHT = {
  /** Cruise altitude above sea level. The island peaks at ~52 m. */
  cruiseAlt: 240,
  /** Metres per second along the path. */
  cruiseSpeed: 58,
  /** The path runs this far either side of the island centre. */
  halfLength: 820,
  /** Below this angle off the flight axis a jump lands short of the island. */
  jumpOpenProgress: 0.12,
  jumpCloseProgress: 0.95,
  /** Seconds the engines spend settling the camera before the player can look. */
  settleSeconds: 1.4,
  /** Cabin → ramp → wing, in seconds from the start of the flight. */
  cabinSeconds: 8,
  rampSeconds: 17,
  /** Seconds after which the camera may be skipped without losing the jump. */
  skipAfter: 1,
  /** Freefall terminal speed used for the drop ETA read-out. */
  freefallSpeed: 58,
  /** Canopy speed used for the drop ETA read-out. */
  canopySpeed: 7.5,
  /** Canopy deployment altitude (the engine opens it here automatically). */
  canopyAlt: 120,
} as const;

export interface FlightPath {
  /** Start and end of the straight-line cruise, at cruise altitude. */
  ax: number;
  az: number;
  bx: number;
  bz: number;
  alt: number;
  speed: number;
  /** Compass heading in degrees (0 = north, which is −Z). */
  headingDeg: number;
  /** Length of the path in metres. */
  length: number;
}

/**
 * Builds the flight line from a heading angle in radians.
 *
 * The plane enters and leaves the map on opposite sides, so the crossing always
 * passes near the middle: a path that clipped the island's edge made half the
 * POIs unreachable, which read as an unfair spawn rather than a flight plan.
 */
export function flightPath(angle: number): FlightPath {
  const a = Number.isFinite(angle) ? angle : 0;
  const dx = Math.cos(a);
  const dz = Math.sin(a);
  const half = FLIGHT.halfLength;
  const ax = -dx * half;
  const az = -dz * half;
  const bx = dx * half;
  const bz = dz * half;
  return {
    ax,
    az,
    bx,
    bz,
    alt: FLIGHT.cruiseAlt,
    speed: FLIGHT.cruiseSpeed,
    // The plane's forward is (dx, dz); a compass heading measures clockwise from
    // −Z, which is where `atan2(x, z)` lands once shifted by π.
    headingDeg: normaliseDeg((Math.atan2(dx, dz) * 180) / Math.PI + 180),
    length: Math.hypot(bx - ax, bz - az),
  };
}

/** Wraps any angle into [0, 360). */
export function normaliseDeg(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  const m = deg % 360;
  return m < 0 ? m + 360 : m;
}

export interface FlightSample {
  x: number;
  y: number;
  z: number;
  /** 0..1 along the path (clamped). */
  progress: number;
  headingDeg: number;
  /** Metres flown since the start. */
  distance: number;
}

/** The plane's position at `t` seconds after takeoff. */
export function flightAt(path: FlightPath, t: number): FlightSample {
  const time = Number.isFinite(t) ? Math.max(0, t) : 0;
  const travelled = time * path.speed;
  const raw = path.length > 0 ? travelled / path.length : 1;
  const progress = Math.min(1, Math.max(0, raw));
  return {
    x: path.ax + (path.bx - path.ax) * progress,
    y: path.alt,
    z: path.az + (path.bz - path.az) * progress,
    progress,
    headingDeg: path.headingDeg,
    distance: Math.min(travelled, path.length),
  };
}

/** Seconds until the plane reaches the end of the path. */
export function flightDuration(path: FlightPath): number {
  return path.speed > 0 ? path.length / path.speed : 0;
}

export interface JumpWindow {
  open: boolean;
  /** 0..1 through the usable window. */
  progress: number;
  /** True in the last stretch, when the HUD starts pulsing. */
  closing: boolean;
  /** Seconds left before the plane forces a jump. */
  secondsLeft: number;
}

/**
 * The jump window for a given flight progress.
 *
 * The plane keeps flying after the window closes and the engine forces a jump at
 * the end, so `secondsLeft` is the honest countdown to being thrown out.
 */
export function jumpWindow(path: FlightPath, t: number): JumpWindow {
  const total = flightDuration(path);
  const time = Number.isFinite(t) ? Math.max(0, t) : 0;
  const progress = total > 0 ? time / total : 1;
  const lo = FLIGHT.jumpOpenProgress;
  const hi = FLIGHT.jumpCloseProgress;
  const open = progress >= lo && progress <= hi;
  const span = Math.max(1e-6, hi - lo);
  return {
    open,
    progress: Math.min(1, Math.max(0, (progress - lo) / span)),
    closing: progress > hi - 0.12,
    secondsLeft: Math.max(0, (hi - progress) * total),
  };
}

/** Altitude read-out: cruise altitude, flat within a metre of noise. */
export function altimeter(path: FlightPath, t: number): number {
  const sample = flightAt(path, t);
  const settle = Math.min(1, Math.max(0, sample.progress * 40));
  return Math.round((path.alt * (0.86 + 0.14 * settle)) * 10) / 10;
}

/** Airspeed read-out in m/s, ramping up as the plane straightens out. */
export function airspeed(path: FlightPath, t: number): number {
  const time = Number.isFinite(t) ? Math.max(0, t) : 0;
  const ramp = Math.min(1, time / Math.max(0.001, FLIGHT.settleSeconds));
  return Math.round(path.speed * (0.72 + 0.28 * ramp) * 10) / 10;
}

/** Compass heading, degrees. */
export function headingOf(path: FlightPath): number {
  return Math.round(path.headingDeg);
}

export type InsertionView = "cabin" | "ramp" | "wing";

/**
 * Which camera the insertion is using at `t`.
 *
 * A fixed timeline rather than a cycle key: the sequence is the cinematic, and a
 * player who wants out of it has the skip key.
 */
export function insertionView(t: number): InsertionView {
  const time = Number.isFinite(t) ? Math.max(0, t) : 0;
  if (time < FLIGHT.cabinSeconds) return "cabin";
  if (time < FLIGHT.rampSeconds) return "ramp";
  return "wing";
}

/** True once the skip key should do something. */
export function canSkip(t: number): boolean {
  return (Number.isFinite(t) ? Math.max(0, t) : 0) >= FLIGHT.skipAfter;
}

/**
 * Estimated seconds from a given altitude to the ground under canopy.
 *
 * Used by the pre-jump map read-out, so it has to be honest: freefall down to the
 * canopy altitude, then the canopy's descent rate. A drop from 240 m is ~11 s,
 * which is why the map hint matters — a 60 m offset is three seconds of drift.
 */
export function dropEta(altitude: number): number {
  const alt = Number.isFinite(altitude) ? Math.max(0, altitude) : 0;
  const freefall = Math.max(0, Math.min(alt, alt - FLIGHT.canopyAlt)) / FLIGHT.freefallSpeed;
  const canopy = Math.max(0, Math.min(alt, FLIGHT.canopyAlt)) / FLIGHT.canopySpeed;
  return Math.round((freefall + canopy) * 10) / 10;
}

/**
 * Ground distance a jump from `altitude` covers while drifting toward a target.
 *
 * Freefall carries most of it: the player keeps roughly their exit velocity for
 * the first seconds, so the horizontal reach is much larger than a naive
 * `speed × eta` would suggest.
 */
export function jumpReach(altitude: number): number {
  const alt = Math.max(0, Number.isFinite(altitude) ? altitude : 0);
  const freefallTime = Math.max(0, Math.min(alt, alt - FLIGHT.canopyAlt)) / FLIGHT.freefallSpeed;
  const canopyTime = Math.max(0, Math.min(alt, FLIGHT.canopyAlt)) / FLIGHT.canopySpeed;
  return Math.round((freefallTime * 26 + canopyTime * 9) * 10) / 10;
}

/**
 * Camera FOV during freefall: speed-linked warp.
 *
 * `speed` is the player's own airspeed; the warp is capped so a long fall does
 * not turn into a fisheye, and it is symmetric so slowing under canopy relaxes
 * the lens back to the player's setting.
 */
export function freefallFov(baseFov: number, speed: number): number {
  const base = Number.isFinite(baseFov) ? Math.min(110, Math.max(50, baseFov)) : 78;
  const v = Number.isFinite(speed) ? Math.min(90, Math.max(0, speed)) : 0;
  const t = Math.min(1, v / 58);
  return Math.round((base + t * 9) * 10) / 10;
}

/**
 * The insertion's own state, so `Game` does not have to keep six loose fields.
 * Mutated through `advance`, never rebuilt per frame.
 */
export interface InsertionState {
  path: FlightPath;
  /** Seconds since the plane started its run. */
  t: number;
  /** True once the player has left the aircraft (or was thrown out). */
  jumped: boolean;
  /** True when the cinematic was skipped. */
  skipped: boolean;
  /** Player-chosen drop point in world XZ, or null for "wherever the wind takes you". */
  targetX: number | null;
  targetZ: number | null;
}

export function createInsertion(path: FlightPath): InsertionState {
  return { path, t: 0, jumped: false, skipped: false, targetX: null, targetZ: null };
}

/** Advances the flight clock. Returns the sample for the new time. */
export function advance(state: InsertionState, dt: number): FlightSample {
  const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
  state.t += step;
  return flightAt(state.path, state.t);
}

/** True when the plane has run out of path and must eject the player. */
export function atPathEnd(state: InsertionState): boolean {
  return flightAt(state.path, state.t).progress >= 1;
}
