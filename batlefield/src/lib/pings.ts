// ============================================================
// PINGS — the squad communication layer (task 5H)
// ============================================================
//
// A ping is a place, an intent and a lifetime. The four intents the brief asks
// for are `enemy`, `loot`, `location` and `moving` ("moving here"). Everything
// here is pure: the world marker list, the wheel, the HUD and the network all
// consume the same structures, which is what keeps a solo player and a squad
// player on one code path.
//
// Design rules that matter:
//
//   * **Pooled** — the marker layer never allocates per frame; `poolMarkers`
//     returns at most `PING.maxMarkers` and the React layer keyed on `id`.
//   * **Occlusion** — a marker is faded by wall distance, by age and by whether
//     the world query says the point is visible (`markerAlpha`). A marker never
//     disappears instantly, or the screen flickers as a squadmate walks behind
//     a container.
//   * **Squad vs solo** — `syncPings` serialises to a wire shape and back; with
//     no peers it is a no-op, so solo play is a clean local-only mode with the
//     same code.
//   * **Cooldown** — a ping is cheap to spam and expensive to read, so the wheel
//     rate-limits *per player*, asserted by `canPing`.

import * as THREE from "three";
import { clamp } from "../game/utils";

export type PingKind = "enemy" | "loot" | "location" | "moving";

export const PING_KINDS: readonly PingKind[] = ["enemy", "loot", "location", "moving"];

export const PING = {
  /** Seconds a marker stays on screen / in the world. */
  life: 7,
  /** Seconds before the same player may ping again. */
  cooldown: 1.1,
  /** Markers kept live at once (oldest is dropped). */
  maxMarkers: 8,
  /** Markers projected per frame (defensive: same as maxMarkers). */
  maxProjected: 8,
  /** Metres at which a marker is considered "far" and shrinks. */
  farRange: 260,
  /** Fraction of `life` after which the marker starts to fade out. */
  fadeFrom: 0.72,
  /** Metres the world query may be blocked before the marker is fully faded. */
  occlusionFade: 0.55,
  /** Seconds a "moving here" ping keeps its order (it is an order, not a spot). */
  movingLife: 9,
} as const;

export interface Ping {
  id: string;
  kind: PingKind;
  x: number;
  y: number;
  z: number;
  /** Who placed it: "self" for the local player. */
  author: string;
  /** Seconds since it was placed. */
  age: number;
  /** Total lifetime in seconds. */
  life: number;
  /** Optional name of the place (`DOWNTOWN`) for the distance readout. */
  label: string;
}

export interface PingWire {
  id: string;
  kind: PingKind;
  x: number;
  z: number;
  author: string;
  age: number;
}

let pingCounter = 0;

/** Creates a ping at a world position. Ids are stable within a session. */
export function createPing(
  kind: PingKind,
  position: { x: number; y: number; z: number },
  author = "self",
  label = "",
): Ping {
  pingCounter += 1;
  const life = kind === "moving" ? PING.movingLife : PING.life;
  return {
    id: `${author}-${pingCounter.toString(36)}`,
    kind,
    x: Number.isFinite(position.x) ? position.x : 0,
    y: Number.isFinite(position.y) ? position.y : 0,
    z: Number.isFinite(position.z) ? position.z : 0,
    author,
    age: 0,
    life,
    label,
  };
}

/** A ping in the air is not a ping: the wheel always has a world point. */
export function pingPosition(
  camera: { x: number; y: number; z: number },
  forward: { x: number; y: number; z: number },
  distance = 24,
): { x: number; y: number; z: number } {
  const len = Math.hypot(forward.x, forward.y, forward.z) || 1;
  const d = clamp(Number.isFinite(distance) ? distance : 24, 2, 120);
  return {
    x: camera.x + (forward.x / len) * d,
    y: camera.y + (forward.y / len) * d,
    z: camera.z + (forward.z / len) * d,
  };
}

/** Rate limit: `now` and `last` are seconds on the same clock. */
export function canPing(lastPingAt: number, now: number): boolean {
  if (!Number.isFinite(now)) return false;
  if (!Number.isFinite(lastPingAt)) return true;
  return now - lastPingAt >= PING.cooldown;
}

/** Advances one ping's age; returns true while it is still alive. */
export function stepPing(ping: Ping, dt: number): boolean {
  const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
  ping.age += step;
  return ping.age < ping.life;
}

/** Ages a list in place and returns the survivors (pooled, no allocation churn). */
export function stepPings(pings: Ping[], dt: number): Ping[] {
  const out: Ping[] = [];
  for (const ping of pings) {
    if (stepPing(ping, dt)) out.push(ping);
  }
  pings.length = 0;
  for (const ping of out) pings.push(ping);
  return pings;
}

/** Adds a ping, keeping at most `PING.maxMarkers` (oldest evicted first). */
export function addPing(pings: Ping[], ping: Ping): Ping[] {
  pings.push(ping);
  while (pings.length > PING.maxMarkers) pings.shift();
  return pings;
}

/** Alpha of a marker: 0..1 from age, distance and occlusion. */
export function markerAlpha(ping: Ping, distance: number, occludedFraction = 0): number {
  const progress = clamp(ping.age / Math.max(0.001, ping.life), 0, 1);
  if (progress >= 1) return 0;
  const ageFade = progress <= PING.fadeFrom ? 1 : 1 - (progress - PING.fadeFrom) / (1 - PING.fadeFrom);
  const far = clamp(1 - Math.max(0, distance - PING.farRange) / 400, 0.25, 1);
  const occlusion = 1 - clamp(occludedFraction, 0, 1) * PING.occlusionFade;
  return clamp(ageFade * far * occlusion, 0, 1);
}

/** Marker size in pixels: nearer is larger, clamped so it never covers the aim. */
export function markerScale(distance: number, base = 26): number {
  const d = Number.isFinite(distance) && distance > 0 ? distance : 0;
  return clamp(base * (34 / (d + 18)), 11, base * 1.6);
}

export interface ScreenMarker {
  id: string;
  kind: PingKind;
  x: number;
  y: number;
  /** Distance in metres, rounded by the caller for the readout. */
  distance: number;
  alpha: number;
  scale: number;
  label: string;
  /** True when the marker's world point is in front of the camera. */
  onscreen: boolean;
}

const projected = new THREE.Vector3();

/**
 * Projects pings into screen space.
 *
 * `project` is the renderer's own `Vector3.project`, passed in rather than
 * imported so the React layer (and the tests) can use a plain maths stub. The
 * result is pooled in the caller's array; nothing here allocates per marker
 * except the returned object, and `maxProjected` bounds that.
 */
export function poolMarkers(
  pings: readonly Ping[],
  cameraPosition: { x: number; y: number; z: number },
  project: (out: THREE.Vector3) => THREE.Vector3,
  viewport: { width: number; height: number },
  occlusion: (ping: Ping) => number = () => 0,
  out: ScreenMarker[] = [],
): ScreenMarker[] {
  out.length = 0;
  let count = 0;
  for (const ping of pings) {
    if (count >= PING.maxProjected) break;
    const distance = Math.hypot(ping.x - cameraPosition.x, ping.y - cameraPosition.y, ping.z - cameraPosition.z);
    projected.set(ping.x, ping.y + 0.4, ping.z);
    const ndc = project(projected.clone());
    const onscreen = ndc.z >= -1 && ndc.z <= 1 && Math.abs(ndc.x) <= 1.2 && Math.abs(ndc.y) <= 1.2;
    const alpha = markerAlpha(ping, distance, occlusion(ping));
    if (alpha <= 0.01) continue;
    out.push({
      id: ping.id,
      kind: ping.kind,
      x: (ndc.x * 0.5 + 0.5) * viewport.width,
      y: (-ndc.y * 0.5 + 0.5) * viewport.height,
      distance,
      alpha,
      scale: markerScale(distance),
      label: ping.label,
      onscreen,
    });
    count += 1;
  }
  return out;
}

/** Human label for the kind, used by the wheel and the marker chip. */
export function pingLabel(kind: PingKind): string {
  switch (kind) {
    case "enemy": return "ENEMY";
    case "loot": return "LOOT";
    case "location": return "LOCATION";
    case "moving": return "MOVING HERE";
  }
}

/** The colour the HUD paints a kind with. */
export function pingColor(kind: PingKind): string {
  switch (kind) {
    case "enemy": return "#ff4d4d";
    case "loot": return "#ffcf4d";
    case "location": return "#7fd4ff";
    case "moving": return "#8dff9b";
  }
}

/** Distance readout: metres under 1 km, one decimal of a km above. */
export function formatPingDistance(distance: number): string {
  if (!Number.isFinite(distance) || distance < 0) return "—";
  if (distance < 1000) return `${Math.round(distance)} M`;
  return `${(distance / 1000).toFixed(1)} KM`;
}

/** Wire form for the squad channel (id/kind/position/author/age only). */
export function toWire(ping: Ping): PingWire {
  return { id: ping.id, kind: ping.kind, x: ping.x, z: ping.z, author: ping.author, age: ping.age };
}

/** A wire ping back into a local marker (matches the author's lifetime). */
export function fromWire(wire: PingWire): Ping | null {
  if (!PING_KINDS.includes(wire.kind)) return null;
  if (!Number.isFinite(wire.x) || !Number.isFinite(wire.z)) return null;
  const life = wire.kind === "moving" ? PING.movingLife : PING.life;
  return {
    id: wire.id,
    kind: wire.kind,
    x: wire.x,
    // The wire carries x/z only: a remote ping lands on the ground plane.
    y: 0,
    z: wire.z,
    author: wire.author,
    age: clamp(Number.isFinite(wire.age) ? wire.age : 0, 0, life),
    life,
    label: "",
  };
}

/**
 * Merges remote pings into the local list.
 *
 * Solo play passes `peers = 0` and nothing happens — that is the "clean local
 * only" mode, not a special case in the caller. Ids are matched, so a remote
 * ping is not duplicated frame after frame.
 */
export function syncPings(local: Ping[], wires: readonly PingWire[], peers: number): Ping[] {
  if (peers <= 0) return local;
  for (const wire of wires) {
    if (local.some((p) => p.id === wire.id)) continue;
    const ping = fromWire(wire);
    if (ping !== null) addPing(local, ping);
  }
  return local;
}
