// ============================================================
// INTERIORS — doors, glass, ladders, chests and barrels (task 5H)
// ============================================================
//
// The districts were *shapes*: a building was a shell you could not enter, a
// window was a texture, a barrel was a prop with an `hp` field. This module
// makes the ground floor fightable:
//
//   doors    hinged, open/close/kick-open, collider toggled by the leaf angle,
//            and a *clearance* contract so a door can never pin a player;
//   glass    three stages — intact → cracked → spidered → gone — with a pooled
//            shard burst on the last stage;
//   ladders  a vertical traversal that hands the player back to the existing
//            locomotion (see `stepLadder`), not a new camera mode;
//   chests   a humming loot container whose lid animates open and whose hum
//            fades once it has been taken;
//   barrels  a chain reaction over the world's existing explosive list, capped
//            at three hops so one shot can never level the whole district.
//
// Everything the rules need is a pure function so `interiors.test.ts` and the
// soak drive the same code the match does; only `InteriorSet` touches three.js,
// and it spends its draws on the handful of parts that actually move.

import * as THREE from "three";
import { clamp, lerp } from "./utils";
import type { SceneBuilder } from "./props";

// ------------------------------------------------------------
// doors
// ------------------------------------------------------------

export const DOOR = {
  /** Leaf width/height/thickness (m). */
  width: 1.15,
  height: 2.15,
  thickness: 0.09,
  /** Radians the leaf travels when open (about 97°). */
  openAngle: 1.7,
  /** Normal swing speed (rad/s) and the kick speed. */
  speed: 3.1,
  kickSpeed: 8.5,
  /** Seconds a kicked door keeps its slam bounce before settling. */
  slamSeconds: 0.35,
  /**
   * A leaf blocks the walkway while it is within this angle of closed; past it
   * the player can always fit through the frame (non-trapping clearance).
   * 1.2 rad is the smallest angle that clears `clearance` (1.15 − 1.15·cos 1.2
   * = 0.73 m), so the collider and the walkway can never disagree.
   */
  blockAngle: 1.2,
  /** The free gap a passable door must offer (m) — asserted by the suite. */
  clearance: 0.72,
} as const;

export type DoorAction = "toggle" | "open" | "close" | "kick";

export interface DoorState {
  /** Current hinge angle, 0 = closed. */
  angle: number;
  /** Angle the leaf is travelling toward. */
  target: number;
  open: boolean;
  /** Seconds left of the kick's overshoot bounce. */
  slam: number;
  /** 1 or -1: which jamb the hinge is on (the leaf swings the other way). */
  hinge: 1 | -1;
}

export function createDoor(open = false, hinge: 1 | -1 = 1): DoorState {
  return {
    angle: open ? DOOR.openAngle : 0,
    target: open ? DOOR.openAngle : 0,
    open,
    slam: 0,
    hinge,
  };
}

/** Applies a player/promise action. `kick` is the loud way to open a door. */
export function requestDoor(state: DoorState, action: DoorAction): DoorState {
  const next: DoorState = { ...state };
  switch (action) {
    case "open":
      next.open = true;
      next.target = DOOR.openAngle;
      break;
    case "close":
      next.open = false;
      next.target = 0;
      break;
    case "toggle":
      next.open = !state.open;
      next.target = next.open ? DOOR.openAngle : 0;
      break;
    case "kick":
      next.open = true;
      next.target = DOOR.openAngle;
      next.angle = Math.min(DOOR.openAngle, state.angle + 0.35);
      next.slam = DOOR.slamSeconds;
      break;
  }
  return next;
}

export interface DoorStep {
  state: DoorState;
  /** What changed this frame, for the audio/collider update. */
  event: "opening" | "opened" | "closing" | "closed" | "slammed" | null;
}

export function stepDoor(state: DoorState, dt: number): DoorStep {
  const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
  const speed = state.slam > 0 ? DOOR.kickSpeed : DOOR.speed;
  const slam = Math.max(0, state.slam - step);
  const delta = state.target - state.angle;
  if (Math.abs(delta) < 1e-4) {
    const event = slam === 0 && state.slam > 0 ? "slammed" : null;
    return { state: { ...state, angle: state.target, slam }, event };
  }
  const move = Math.sign(delta) * Math.min(Math.abs(delta), speed * step);
  const angle = clamp(state.angle + move, 0, DOOR.openAngle);
  const arrived = Math.abs(state.target - angle) < 1e-4;
  const event: DoorStep["event"] = arrived
    ? state.target === 0
      ? "closed"
      : "opened"
    : state.target === 0
      ? "closing"
      : "opening";
  return { state: { ...state, angle, slam }, event };
}

/** The collider follows the leaf: a door shut (or nearly shut) blocks. */
export function doorBlocks(state: DoorState): boolean {
  return state.angle < DOOR.blockAngle;
}

/**
 * The free gap the player can walk through, in metres.
 *
 * A door is 1.15 m wide, so any angle past {@link DOOR.blockAngle} leaves at
 * least 0.72 m on the free side of the leaf — a player capsule's width. The
 * function exists so the suite can assert *that*, rather than the angle.
 */
export function doorGap(state: DoorState): number {
  const swing = clamp(state.angle, 0, DOOR.openAngle);
  // The leaf projects cos(angle) of its width across the frame. Past 90° the
  // leaf has left the frame entirely, so the opening saturates at its width.
  const blocked = Math.max(0, Math.cos(swing)) * DOOR.width;
  return Math.min(DOOR.width, Math.max(0, DOOR.width - blocked));
}

export function doorPassable(state: DoorState): boolean {
  return !doorBlocks(state) && doorGap(state) >= DOOR.clearance;
}

// ------------------------------------------------------------
// glass
// ------------------------------------------------------------

export const GLASS = {
  /** Hit points of a full pane. */
  hp: 100,
  /** Stage thresholds: cracked at <= 62, spidered at <= 24, gone at <= 0. */
  crackedAt: 62,
  spideredAt: 24,
  /** Shards a final break may spawn (pooled). */
  shards: 9,
  shardLife: 1.4,
  /** Metres the shards spread. */
  shardSpread: 0.9,
} as const;

export type GlassStage = 0 | 1 | 2 | 3;

export interface GlassState {
  hp: number;
  stage: GlassStage;
  /** Live shards still falling. */
  shards: number;
  /** Seconds the current shard burst has been alive. */
  shardAge: number;
}

export function createGlass(hp = GLASS.hp): GlassState {
  return { hp: clamp(hp, 0, GLASS.hp), stage: 0, shards: 0, shardAge: 0 };
}

export function glassStageFor(hp: number): GlassStage {
  if (!Number.isFinite(hp) || hp <= 0) return 3;
  if (hp <= GLASS.spideredAt) return 2;
  if (hp <= GLASS.crackedAt) return 1;
  return 0;
}

export interface GlassHit {
  state: GlassState;
  stage: GlassStage;
  /** True on the frame the pane leaves stage 2. */
  broke: boolean;
  /** Shards spawned by this hit (0 unless `broke`). */
  shards: number;
}

export function damageGlass(state: GlassState, damage: number): GlassHit {
  const dmg = Number.isFinite(damage) && damage > 0 ? damage : 0;
  const hp = Math.max(0, state.hp - dmg);
  const stage = glassStageFor(hp);
  const broke = state.stage < 3 && stage === 3;
  const shards = broke ? GLASS.shards : Math.max(0, state.shards);
  return {
    state: { hp, stage, shards, shardAge: broke ? 0 : state.shardAge },
    stage,
    broke,
    shards: broke ? GLASS.shards : 0,
  };
}

/** A pane blocks the bullet path until it is fully gone. */
export function glassBlocks(state: GlassState): boolean {
  return state.stage < 3 && state.hp > 0;
}

/** Advanced by `InteriorSet`: shards live for `shardLife`, then are pooled. */
export function stepShards(state: GlassState, dt: number): GlassState {
  const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
  if (state.shards <= 0) return state.shardAge === 0 ? state : { ...state, shardAge: 0 };
  const age = state.shardAge + step;
  if (age >= GLASS.shardLife) return { ...state, shards: 0, shardAge: 0 };
  return { ...state, shardAge: age };
}

// ------------------------------------------------------------
// ladders
// ------------------------------------------------------------

export const LADDER = {
  /** Metres per second climbing up and sliding down. */
  upSpeed: 3.1,
  downSpeed: 4.4,
  /** How far from the rails a player can grab (m). */
  reach: 1.45,
  /** Metres above the top rung where the player steps onto the roof. */
  topExit: 1.05,
  /** A ladder longer than this is not placed by the kit (no tower climbs). */
  maxHeight: 16,
} as const;

export interface LadderState {
  baseY: number;
  topY: number;
  /** Player height along the ladder, clamped to [baseY, topY + topExit]. */
  y: number;
  climbing: boolean;
}

export function createLadder(baseY: number, topY: number): LadderState {
  const base = Number.isFinite(baseY) ? baseY : 0;
  const top = Number.isFinite(topY) ? Math.max(topY, base) : base;
  return { baseY: base, topY: top, y: base, climbing: false };
}

/** True when the player is standing close enough to the rails to grab them. */
export function ladderReach(state: LadderState, x: number, z: number, lx: number, lz: number): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  if (state.topY - state.baseY > LADDER.maxHeight + 1e-6) return false;
  return Math.hypot(x - lx, z - lz) <= LADDER.reach;
}

export interface LadderStep {
  state: LadderState;
  /** The height the player's feet should take this frame. */
  y: number;
  /** True on the frame the player steps onto the top (or back to the ground). */
  finished: boolean;
}

/**
 * Climbs or descends. The *game* owns the player transform; this returns the
 * height to apply, which is why the ladder needs no `MoveMode` of its own: the
 * brief asks for traversal that connects into 5B's movement, and handing back a
 * y each frame does exactly that (gravity, collision and the camera stay 5B's).
 */
export function stepLadder(state: LadderState, dt: number, up: boolean, down: boolean): LadderStep {
  const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
  if (!up && !down) return { state: { ...state, climbing: false }, y: state.y, finished: false };
  const cap = state.topY + LADDER.topExit;
  const speed = up ? LADDER.upSpeed : LADDER.downSpeed;
  const next = clamp(state.y + (up ? speed : -speed) * step, state.baseY, cap);
  const finished = up ? next >= cap - 1e-6 : next <= state.baseY + 1e-6;
  return { state: { ...state, y: next, climbing: true }, y: next, finished };
}

// ------------------------------------------------------------
// chests
// ------------------------------------------------------------

export const CHEST = {
  /** Lid travel in radians and the time it takes. */
  lidAngle: 1.85,
  openSeconds: 0.42,
  /** Metres at which the hum is audible, and its resting level in that radius. */
  humRange: 8,
  humLevel: 0.55,
} as const;

export interface ChestState {
  /** 0 closed … 1 fully open. */
  lid: number;
  opened: boolean;
  /** 0..1 hum emitted right now (fades with distance and after opening). */
  hum: number;
}

export function createChest(): ChestState {
  return { lid: 0, opened: false, hum: CHEST.humLevel };
}

export function openChest(state: ChestState): { state: ChestState; alreadyOpen: boolean } {
  if (state.opened) return { state, alreadyOpen: true };
  return { state: { ...state, opened: true }, alreadyOpen: false };
}

export function stepChest(state: ChestState, dt: number): ChestState {
  const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
  const speed = 1 / CHEST.openSeconds;
  const lid = state.opened ? Math.min(1, state.lid + speed * step) : Math.max(0, state.lid - speed * step);
  // The hum dies as the lid opens: an open chest is a spent chest.
  const target = state.opened ? 0 : CHEST.humLevel;
  const hum = lerp(state.hum, target, clamp(step * 3.5, 0, 1));
  return { ...state, lid, hum };
}

/** Audible hum at a distance, so the audio layer can duck it correctly. */
export function chestHumAt(state: ChestState, distance: number): number {
  if (state.opened || !Number.isFinite(distance)) return 0;
  if (distance >= CHEST.humRange) return 0;
  const falloff = 1 - distance / CHEST.humRange;
  return state.hum * falloff * falloff;
}

// ------------------------------------------------------------
// barrel chain reaction
// ------------------------------------------------------------

export const BARREL = {
  /** Metres a blast reaches for the next barrel. */
  radius: 7.5,
  /** Hard cap from the brief: a chain is at most three hops. */
  maxHops: 3,
  /** Seconds between hops, so the player sees the chain travel. */
  delay: 0.18,
  /** Damage at the centre, and the falloff per hop. */
  damage: 110,
  falloff: 0.55,
} as const;

export interface BarrelNode {
  id: string;
  x: number;
  z: number;
  alive: boolean;
}

export interface ChainPlan {
  /** Barrels in the order they will go up, excluding the one that was hit. */
  order: BarrelNode[];
  hops: number;
}

/**
 * Plans the chain from a barrel that just exploded.
 *
 * Each hop picks the nearest *live* barrel inside {@link BARREL.radius} of the
 * previous one, and the plan stops after {@link BARREL.maxHops} hops. Nearest-
 * first (rather than all-in-radius) is what makes the chain read as a chain
 * rather than a synchronised explosion.
 */
export function planChain(
  origin: { x: number; z: number },
  nodes: readonly BarrelNode[],
  maxHops: number = BARREL.maxHops,
): ChainPlan {
  const cap = clamp(Math.floor(maxHops), 0, BARREL.maxHops);
  const order: BarrelNode[] = [];
  const used = new Set<string>();
  let cursor = { x: origin.x, z: origin.z };
  for (let hop = 0; hop < cap; hop += 1) {
    let best: BarrelNode | null = null;
    let bestDist: number = BARREL.radius;
    for (const node of nodes) {
      if (!node.alive || used.has(node.id)) continue;
      const d = Math.hypot(node.x - cursor.x, node.z - cursor.z);
      if (d <= bestDist) {
        best = node;
        bestDist = d;
      }
    }
    if (best === null) break;
    order.push(best);
    used.add(best.id);
    cursor = { x: best.x, z: best.z };
  }
  return { order, hops: order.length };
}

/** Damage of hop `n` (0 = the barrel that was shot). */
export function chainDamage(hop: number): number {
  const h = Number.isFinite(hop) && hop > 0 ? Math.floor(hop) : 0;
  return BARREL.damage * Math.pow(BARREL.falloff, h);
}

/** Radius of hop `n`'s blast. */
export function chainRadius(hop: number): number {
  const h = Number.isFinite(hop) && hop > 0 ? Math.floor(hop) : 0;
  return BARREL.radius * Math.pow(0.8, h);
}

// ------------------------------------------------------------
// the scene kit
// ------------------------------------------------------------

export type InteriorKind = "door" | "glass" | "ladder" | "chest";

export interface InteriorNode {
  kind: InteriorKind;
  index: number;
  x: number;
  y: number;
  z: number;
  /** Prompt the HUD shows in reach (`OPEN DOOR`, `CLIMB`, `SEARCH`…). */
  prompt: string;
  distance: number;
}

interface DoorEntry {
  state: DoorState;
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  x: number;
  y: number;
  z: number;
  ry: number;
}

interface ChestEntry {
  state: ChestState;
  lid: THREE.Mesh;
  x: number;
  y: number;
  z: number;
  glow: THREE.MeshStandardMaterial;
}

interface GlassEntry {
  state: GlassState;
  x: number;
  y: number;
  z: number;
  shards: THREE.InstancedMesh;
  frames: THREE.Mesh[];
}

interface LadderEntry {
  state: LadderState;
  x: number;
  z: number;
}

/** A compact kit of interactive pieces, one cluster per listed site. */
export const INTERIOR_SITES: readonly { name: string; x: number; z: number; ry: number }[] = [
  { name: "DOWNTOWN LOBBY", x: -250, z: -150, ry: 0 },
  { name: "PORT WAREHOUSE", x: 244, z: -56, ry: Math.PI / 2 },
  { name: "BASE BARRACKS", x: -284, z: 250, ry: 0 },
  { name: "BUNKER 07 GATE", x: -256, z: 250, ry: Math.PI / 2 },
  { name: "AIRPORT TERMINAL", x: 286, z: 268, ry: 0 },
  { name: "HILLSIDE HOUSE", x: 26, z: 286, ry: Math.PI / 2 },
];

export class InteriorSet {
  readonly group = new THREE.Group();
  readonly doors: DoorEntry[] = [];
  readonly glass: GlassEntry[] = [];
  readonly ladders: LadderEntry[] = [];
  readonly chests: ChestEntry[] = [];
  /** Draw calls this set adds (doors + chests + shard bursts). */
  readonly stats = { draws: 0, triangles: 0 };
  private readonly builder: SceneBuilder;
  private readonly yAt: (x: number, z: number) => number;
  private readonly owned: THREE.Material[] = [];

  constructor(builder: SceneBuilder, yAt: (x: number, z: number) => number = () => 0) {
    this.builder = builder;
    this.yAt = yAt;
    this.group.name = "interiors";
    for (const site of INTERIOR_SITES) this.buildSite(site);
    this.stats.draws = this.doors.length + this.chests.length + this.glass.length;
    this.stats.triangles = this.doors.length * 24 + this.chests.length * 60 + this.glass.length * 12;
  }

  private buildSite(site: { name: string; x: number; z: number; ry: number }): void {
    const y = this.yAt(site.x, site.z);
    const concrete = this.builder.material("concreteDark");
    const steel = this.builder.material("metalDark");
    const glass = this.builder.material("glass");
    const wood = this.builder.material("wood");
    const cos = Math.cos(site.ry);
    const sin = Math.sin(site.ry);
    const at = (lx: number, lz: number): [number, number] => [site.x + lx * cos - lz * sin, site.z + lx * sin + lz * cos];

    // ---- doorway: two jambs, a lintel, then the leaf on its own pivot ----
    const [jx1, jz1] = at(-1.0, 0);
    const [jx2, jz2] = at(1.0, 0);
    this.builder.box(concrete, jx1, y, jz1, 0.35, DOOR.height + 0.3, 0.45, site.ry, false);
    this.builder.box(concrete, jx2, y, jz2, 0.35, DOOR.height + 0.3, 0.45, site.ry, false);
    const [lx, lz] = at(0, 0);
    this.builder.box(concrete, lx, y + DOOR.height, lz, 2.7, 0.32, 0.5, site.ry, false);

    const leafMat = new THREE.MeshStandardMaterial({ color: 0x4a4238, roughness: 0.82, metalness: 0.08 });
    this.owned.push(leafMat);
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(DOOR.width, DOOR.height, DOOR.thickness), leafMat);
    leaf.castShadow = true;
    // Pivot at one jamb: the leaf's local origin sits on the hinge.
    leaf.geometry.translate(DOOR.width / 2, DOOR.height / 2, 0);
    leaf.position.set(jx1, y, jz1);
    leaf.rotation.y = site.ry;
    leaf.name = `door-${this.doors.length}`;
    this.group.add(leaf);
    this.doors.push({ state: createDoor(false, 1), mesh: leaf, material: leafMat, x: jx1, y, z: jz1, ry: site.ry });

    // ---- window: three panes of breakable glass with a stone sill ----
    const [wx, wz] = at(6.2, 0);
    this.builder.box(concrete, wx, y + 1.1, wz, 2.4, 0.16, 0.34, site.ry, false);
    for (const dy of [1.2, 2.4]) {
      this.builder.box(concrete, wx, y + dy, wz, 2.4, 0.12, 0.3, site.ry, false);
    }
    const shardGeo = new THREE.BoxGeometry(0.12, 0.12, 0.03);
    const shardMat = new THREE.MeshStandardMaterial({ color: 0x9fb4bd, roughness: 0.2, metalness: 0.1, transparent: true, opacity: 0.85 });
    this.owned.push(shardMat);
    const shards = new THREE.InstancedMesh(shardGeo, shardMat, GLASS.shards);
    shards.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    shards.frustumCulled = false;
    shards.count = 0;
    shards.position.set(wx, y + 1.4, wz);
    this.group.add(shards);
    const panes: THREE.Mesh[] = [];
    for (let i = 0; i < 2; i += 1) {
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.1), glass);
      pane.position.set(wx + (i === 0 ? -0.58 : 0.58) * cos, y + 1.85, wz + (i === 0 ? -0.58 : 0.58) * sin);
      pane.rotation.y = site.ry;
      pane.name = `glass-${this.glass.length}-${i}`;
      this.group.add(pane);
      panes.push(pane);
    }
    this.glass.push({ state: createGlass(), x: wx, y: y + 1.85, z: wz, shards, frames: panes });

    // ---- ladder: rails and rungs merged, the state is the interaction ----
    const [lx2, lz2] = at(-7.4, 2.2);
    const topY = y + 6.4;
    for (const off of [-0.32, 0.32]) {
      const rail = new THREE.BoxGeometry(0.09, topY - y, 0.09);
      rail.rotateY(site.ry);
      rail.translate(lx2 + off * cos, y + (topY - y) / 2, lz2 + off * sin);
      this.builder.add(steel, rail);
    }
    for (let i = 0; i < 10; i += 1) {
      const rung = new THREE.BoxGeometry(0.68, 0.07, 0.07);
      rung.rotateY(site.ry);
      rung.translate(lx2, y + 0.55 + i * 0.62, lz2);
      this.builder.add(steel, rung);
    }
    this.ladders.push({ state: createLadder(y, topY), x: lx2, z: lz2 });

    // ---- chest: a wooden body, a hinged lid, a warm glow inside ----
    const [cx, cz] = at(3.4, -3.6);
    this.builder.box(wood, cx, y, cz, 1.15, 0.62, 0.8, site.ry, true, "chest");
    const glow = new THREE.MeshStandardMaterial({ color: 0x27301f, emissive: 0xffb347, emissiveIntensity: 0.55, roughness: 0.5 });
    this.owned.push(glow);
    const lid = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.12, 0.85), glow);
    lid.geometry.translate(0, 0.06, -0.42);
    lid.position.set(cx, y + 0.62, cz);
    lid.rotation.y = site.ry;
    lid.castShadow = true;
    lid.name = `chest-${this.chests.length}`;
    this.group.add(lid);
    this.chests.push({ state: createChest(), lid, x: cx, y: y + 0.62, z: cz, glow });
  }

  /** Nearest interactive within `maxDistance`, for the HUD prompt. */
  nearest(x: number, y: number, z: number, maxDistance = 2.6): InteriorNode | null {
    let best: InteriorNode | null = null;
    const consider = (kind: InteriorKind, index: number, px: number, py: number, pz: number, prompt: string): void => {
      const d = Math.hypot(px - x, py - y, pz - z);
      if (d > maxDistance) return;
      if (best === null || d < best.distance) best = { kind, index, x: px, y: py, z: pz, prompt, distance: d };
    };
    this.doors.forEach((door, i) => {
      consider("door", i, door.x, door.y + 1, door.z, door.state.open ? "CLOSE DOOR" : "OPEN DOOR");
    });
    this.ladders.forEach((ladder, i) => {
      consider("ladder", i, ladder.x, ladder.state.y, ladder.z, ladder.state.climbing ? "CLIMB" : "CLIMB LADDER");
    });
    this.chests.forEach((chest, i) => {
      consider("chest", i, chest.x, chest.y, chest.z, chest.state.opened ? "EMPTY" : "SEARCH CHEST");
    });
    this.glass.forEach((pane, i) => {
      if (!glassBlocks(pane.state)) return;
      consider("glass", i, pane.x, pane.y, pane.z, pane.state.stage === 0 ? "WINDOW" : "BROKEN WINDOW");
    });
    return best;
  }

  /** Runs a door action (the HUD's interact key, or a kick). */
  actDoor(index: number, action: DoorAction): DoorState | null {
    const door = this.doors[index];
    if (door === undefined) return null;
    door.state = requestDoor(door.state, action);
    return door.state;
  }

  /** Loot search: opens the lid and returns the hum it was making. */
  searchChest(index: number): { opened: boolean; hum: number } {
    const chest = this.chests[index];
    if (chest === undefined) return { opened: false, hum: 0 };
    const result = openChest(chest.state);
    chest.state = result.state;
    return { opened: !result.alreadyOpen, hum: chest.state.hum };
  }

  /** Applies bullet/explosion damage to a pane; returns the shard burst size. */
  breakGlass(index: number, damage: number): { stage: GlassStage; shards: number } {
    const pane = this.glass[index];
    if (pane === undefined) return { stage: 3, shards: 0 };
    const hit = damageGlass(pane.state, damage);
    pane.state = hit.state;
    for (const frame of pane.frames) frame.visible = glassBlocks(hit.state);
    if (hit.broke) {
      pane.shards.count = GLASS.shards;
      const dummy = new THREE.Object3D();
      for (let i = 0; i < GLASS.shards; i += 1) {
        dummy.position.set(0, 0, 0);
        dummy.scale.setScalar(0.0001);
        dummy.updateMatrix();
        pane.shards.setMatrixAt(i, dummy.matrix);
      }
      pane.shards.instanceMatrix.needsUpdate = true;
    }
    return { stage: hit.stage, shards: hit.shards };
  }

  /**
   * Advances every animated piece: door leaves, lids, shards, and the ladders'
   * idle state. `focus` gates the shard simulation to nearby panes.
   */
  update(dt: number, focus?: THREE.Vector3): number {
    let animated = 0;
    for (const door of this.doors) {
      const step = stepDoor(door.state, dt);
      door.state = step.state;
      door.mesh.rotation.y = door.ry + door.state.angle * door.state.hinge;
      animated += 1;
    }
    for (const chest of this.chests) {
      chest.state = stepChest(chest.state, dt);
      chest.lid.rotation.x = -chest.state.lid * CHEST.lidAngle;
      chest.glow.emissiveIntensity = 0.25 + chest.state.hum * 1.1;
      animated += 1;
    }
    for (const pane of this.glass) {
      if (pane.state.shards <= 0) continue;
      const near = focus === undefined || Math.hypot(focus.x - pane.x, focus.z - pane.z) < 26;
      pane.state = stepShards(pane.state, dt);
      if (!near) continue;
      const dummy = new THREE.Object3D();
      const t = pane.state.shardAge / GLASS.shardLife;
      for (let i = 0; i < GLASS.shards; i += 1) {
        const angle = (i / GLASS.shards) * Math.PI * 2;
        const spread = GLASS.shardSpread * Math.sin(t * Math.PI);
        const fall = 3.2 * t * t;
        dummy.position.set(
          Math.cos(angle) * spread,
          -fall + Math.sin(angle * 2) * 0.12,
          Math.sin(angle) * spread,
        );
        dummy.rotation.set(t * 4 + i, t * 3, 0);
        dummy.scale.setScalar(pane.state.shards > 0 ? 1 : 0.0001);
        dummy.updateMatrix();
        pane.shards.setMatrixAt(i, dummy.matrix);
        animated += 1;
      }
      pane.shards.instanceMatrix.needsUpdate = true;
      if (pane.state.shards === 0) pane.shards.count = 0;
    }
    return animated;
  }

  dispose(): void {
    for (const door of this.doors) door.mesh.geometry.dispose();
    for (const chest of this.chests) chest.lid.geometry.dispose();
    for (const pane of this.glass) {
      pane.shards.geometry.dispose();
      pane.shards.dispose();
      for (const frame of pane.frames) frame.geometry.dispose();
    }
    for (const material of this.owned) material.dispose();
    this.owned.length = 0;
    this.doors.length = 0;
    this.glass.length = 0;
    this.ladders.length = 0;
    this.chests.length = 0;
    this.group.clear();
    this.group.removeFromParent();
  }
}
