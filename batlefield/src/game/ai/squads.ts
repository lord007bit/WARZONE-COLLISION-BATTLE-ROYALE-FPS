// ============================================================
// AI / SQUADS — roles, rotation, shared information and callouts (task 5I)
// ============================================================
//
// A squad of bots that walks in single file and all shoots the nearest enemy is
// one bot drawn three times. This module gives a squad three things:
//
//   • **Roles.** `point` takes the ground, `support` holds the angle behind it,
//     `flank` swings wide. Assignment is deterministic (nearest-to-centroid gets
//     point, farthest gets flank), so a seeded soak produces identical squads
//     every cycle.
//   • **Phase-aware rotation.** Early game spreads out and loots, mid game
//     compresses to the inside of the circle, late game holds ground near the
//     centre — the same three-stage rotation a human squad does, expressed as a
//     ring radius rather than a waypoint list.
//   • **Shared information.** A target one member can see is a *callout* for the
//     squad, and a callout always carries `isAi: true`. The brief is explicit
//     that bots must never be presented as humans, so the tag is part of the data
//     model, not a UI detail: the HUD, the ping layer and the killfeed all read
//     it from here.
//
// Pure module: no three.js, no DOM, no allocation in steady state (the two
// helpers that build arrays take caller-owned `out` buffers).

import type { PingKind } from "@/lib/pings";
import { clamp } from "../utils";

export type SquadRole = "point" | "support" | "flank";

export type GamePhase = "early" | "mid" | "late";

/** The minimum a member must expose for role assignment and pings. */
export interface SquadMember {
  id: number;
  name: string;
  x: number;
  z: number;
  role: SquadRole;
  alive: boolean;
  downed: boolean;
  hp: number;
}

export const SQUAD = {
  /** Early game runs until this many seconds have elapsed… */
  earlySeconds: 120,
  /** …or until the circle is this small (whichever comes first). */
  earlyRadius: 300,
  /** Late game begins when the circle is inside this radius. */
  lateRadius: 120,
  /** Ring fraction of the zone each phase prefers. */
  earlySpread: 0.82,
  midSpread: 0.62,
  lateSpread: 0.34,
  /** Seconds a callout lives on the squad board. */
  calloutSeconds: 6,
  /** Bots sprint to a downed squadmate inside this many seconds of bleedout. */
  revivePanicSeconds: 12,
} as const;

/**
 * Assigns `point` / `support` / `flank` to a squad, in place.
 *
 * Deterministic and stable: ties break on id, so calling this every think tick
 * does not make bots swap roles. Only living, non-downed members are considered;
 * everyone else keeps whatever they had.
 */
export function assignRoles(members: readonly SquadMember[]): void {
  let cx = 0;
  let cz = 0;
  let count = 0;
  for (const m of members) {
    if (!m.alive || m.downed) continue;
    cx += m.x;
    cz += m.z;
    count += 1;
  }
  if (count === 0) return;
  cx /= count;
  cz /= count;

  let point: SquadMember | null = null;
  let flank: SquadMember | null = null;
  let bestPoint = Infinity;
  let bestFlank = -Infinity;
  for (const m of members) {
    if (!m.alive || m.downed) continue;
    const d = Math.hypot(m.x - cx, m.z - cz);
    if (d < bestPoint || (d === bestPoint && point !== null && m.id < point.id)) {
      bestPoint = d;
      point = m;
    }
    if (d > bestFlank || (d === bestFlank && flank !== null && m.id < flank.id)) {
      bestFlank = d;
      flank = m;
    }
  }
  for (const m of members) {
    if (!m.alive || m.downed) continue;
    m.role = m === point ? "point" : m === flank && count > 2 ? "flank" : "support";
  }
}

/** Which third of the match this is, from the clock and the circle. */
export function phaseAt(elapsed: number, zoneRadius: number): GamePhase {
  if (zoneRadius <= SQUAD.lateRadius) return "late";
  if (elapsed < SQUAD.earlySeconds && zoneRadius > SQUAD.earlyRadius) return "early";
  return "mid";
}

/** Fraction of the zone radius this phase wants to occupy. */
export function rotationSpread(phase: GamePhase): number {
  switch (phase) {
    case "early": return SQUAD.earlySpread;
    case "mid": return SQUAD.midSpread;
    case "late": return SQUAD.lateSpread;
  }
}

/**
 * A rotation destination for one squad member.
 *
 * Writes into `out` (`{x, z}`), so the AI can reuse one vector per bot. The three
 * phases differ in *radius*, not in kind: early wants room to loot, late wants to
 * be inside the next circle before it closes.
 */
export function rotationTarget(
  phase: GamePhase,
  zone: { x: number; z: number; r: number },
  index: number,
  rand: () => number,
  out: { x: number; z: number },
): { x: number; z: number } {
  const spread = zone.r * rotationSpread(phase);
  // Deterministic-ish bearing: the member index spaces squads out evenly, and a
  // little jitter stops four bots landing on one point.
  const angle = (index / 4) * Math.PI * 2 + rand() * 0.9;
  const radius = Math.sqrt(rand()) * spread;
  out.x = zone.x + Math.cos(angle) * radius;
  out.z = zone.z + Math.sin(angle) * radius;
  return out;
}

/**
 * How badly a squad should be sprinting to a downed member, 0..1.
 *
 * `bleedoutLeft` is in seconds; a member with 4 s left is a 1, one with 40 s is a
 * 0.3. Extra members alive nearby lower the urgency (somebody else has it).
 */
export function reviveUrgency(bleedoutLeft: number, aliveMates: number, distance: number): number {
  // Every input is sanitised first: urgency feeds a movement multiplier, and a
  // NaN there would teleport a squadmate across the island.
  const bleed = Number.isFinite(bleedoutLeft) ? bleedoutLeft : SQUAD.revivePanicSeconds;
  const mates = Number.isFinite(aliveMates) ? Math.max(1, aliveMates) : 1;
  const gap = Number.isFinite(distance) && distance > 0 ? distance : 0;
  const boss = clamp(1 - bleed / SQUAD.revivePanicSeconds, 0.15, 1);
  const crowding = clamp(1 - Math.max(0, mates - 1) * 0.25, 0.4, 1);
  const far = clamp(1 - gap / 90, 0.35, 1);
  return clamp(boss * crowding * far, 0, 1);
}

/** A squad callout: a ping with an author that is *always* tagged as AI. */
export interface SquadCallout {
  /** Stable key for React, and the dedupe key in the HUD. */
  key: string;
  /** The squadmate's name (`VIPER`), never a player name. */
  name: string;
  role: SquadRole;
  kind: PingKind;
  x: number;
  z: number;
  /** Seconds since the callout was raised — the HUD fades on it. */
  age: number;
  /** Place/role label shown after the kind (`MAIN STREET`, `SEARCHING`). */
  label: string;
  /** Never false. Present so every consumer has to read it. */
  isAi: true;
}

/** Builds a callout. `label` is the place name the HUD shows after the kind. */
export function squadCallout(
  member: SquadMember,
  kind: PingKind,
  x: number,
  z: number,
  label: string,
  age = 0,
): SquadCallout {
  return {
    key: `${member.id}:${kind}:${Math.round(x)}:${Math.round(z)}`,
    name: member.name,
    role: member.role,
    kind,
    x,
    z,
    age,
    label,
    isAi: true,
  };
}

/**
 * Picks the target a squad should *share*.
 *
 * The rule: prefer the enemy the most living members can see, breaking ties by
 * distance to the squad centroid. That is what turns four bots from four duels
 * into one firefight, without giving anyone wall-hacks — `visibleTo` is the
 * caller's own per-member sight test, i.e. 5I's smoke- and wall-aware
 * `perception.canSee`.
 */
export function sharedTarget<T extends { x: number; z: number }>(
  members: readonly SquadMember[],
  enemies: readonly T[],
  visibleTo: (member: SquadMember, enemy: T) => boolean,
  maxDistance = 90,
): T | null {
  let best: T | null = null;
  let bestVotes = 0;
  let bestDistance = Infinity;
  for (const enemy of enemies) {
    let votes = 0;
    for (const m of members) {
      if (!m.alive || m.downed) continue;
      if (Math.hypot(m.x - enemy.x, m.z - enemy.z) > maxDistance) continue;
      if (visibleTo(m, enemy)) votes += 1;
    }
    if (votes === 0) continue;
    let d = 0;
    let n = 0;
    for (const m of members) {
      if (!m.alive || m.downed) continue;
      d += Math.hypot(m.x - enemy.x, m.z - enemy.z);
      n += 1;
    }
    const avg = n > 0 ? d / n : Infinity;
    if (votes > bestVotes || (votes === bestVotes && avg < bestDistance)) {
      best = enemy;
      bestVotes = votes;
      bestDistance = avg;
    }
  }
  return best;
}

/** Callout kind for a state a bot wants to share. */
export function calloutFor(state: string): PingKind {
  switch (state) {
    case "engage": return "enemy";
    case "loot": return "loot";
    case "revive": return "location";
    default: return "moving";
  }
}

/** Human label used by the squad panel — always prefixed so the AI tag is explicit. */
export function roleLabel(role: SquadRole): string {
  switch (role) {
    case "point": return "POINT";
    case "support": return "SUPPORT";
    case "flank": return "FLANK";
  }
}
