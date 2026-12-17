// ============================================================
// STATIONS — buy stations, cash pickups and their props (Phase 5E)
// ============================================================
//
// Two halves, on purpose:
//
//   • **the placement rules** — six fixed sites plus two that appear when the
//     third circle closes — are pure data and pure functions, so a test can prove
//     every site is on land and reachable by a player who is *inside* the closing
//     circle;
//   • **the props** — a terminal, a screen and a canopy — are built once per site
//     and merged into three draws each (five in the plan's budget). The screens
//     share one pulsing material, so the whole network blinks in sync like a
//     franchise, not like thirty separate shops.
//
// Cash bundles are here too: they are economy props, and they share the station's
// material language (same amber glow), so a player learns "amber = money" in one
// glance.

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { POIS, terrainHeight } from "./world";

export interface StationSite {
  id: string;
  name: string;
  x: number;
  z: number;
  /**
   * Zone phase at which the site appears. `0` = open from the start; `3` = the
   * two mid-match stations, which exist to give the late game somewhere to spend
   * the money the early game paid.
   */
  spawnPhase: number;
}

/** How close the player must stand to open the terminal. */
export const STATION_RADIUS = 3.6;

/**
 * Six fixed sites + two late ones.
 *
 * Each sits 18–30 m off its POI's centre: close enough to be found while looting
 * a town, far enough that the terminal is not inside a building's collider (which
 * would make it unreachable).
 */
export const STATION_SITES: readonly StationSite[] = [
  { id: "st-downtown", name: "DOWNTOWN EXCHANGE", x: POIS[0].x + 26, z: POIS[0].z - 18, spawnPhase: 0 },
  { id: "st-port", name: "PORT DEPOT", x: POIS[1].x - 30, z: POIS[1].z + 22, spawnPhase: 0 },
  { id: "st-base", name: "BASE QUARTERMASTER", x: POIS[2].x + 24, z: POIS[2].z + 30, spawnPhase: 0 },
  { id: "st-hillside", name: "HILLSIDE STORE", x: POIS[4].x + 20, z: POIS[4].z - 26, spawnPhase: 0 },
  { id: "st-airport", name: "AIRPORT FREIGHT", x: POIS[5].x - 34, z: POIS[5].z - 20, spawnPhase: 0 },
  { id: "st-forest", name: "FOREST CACHE", x: POIS[6].x + 28, z: POIS[6].z + 18, spawnPhase: 0 },
  { id: "st-radar", name: "RADAR OUTPOST", x: POIS[8].x + 22, z: POIS[8].z - 24, spawnPhase: 3 },
  { id: "st-lighthouse", name: "LIGHTHOUSE KIOSK", x: POIS[9].x + 18, z: POIS[9].z + 20, spawnPhase: 3 },
];

/** The sites that exist at a given zone phase. */
export function activeSites(phase: number, sites: readonly StationSite[] = STATION_SITES): StationSite[] {
  const p = Number.isFinite(phase) ? Math.max(0, Math.floor(phase)) : 0;
  return sites.filter((s) => s.spawnPhase <= p);
}

/** The nearest open site, or `null` when none is in reach. */
export function nearestSite(
  x: number,
  z: number,
  radius: number = STATION_RADIUS,
  sites: readonly StationSite[] = STATION_SITES,
): StationSite | null {
  if (!Number.isFinite(x) || !Number.isFinite(z) || !(radius > 0)) return null;
  let best: StationSite | null = null;
  let bestD = radius;
  for (const site of sites) {
    const d = Math.hypot(x - site.x, z - site.z);
    if (d < bestD) {
      bestD = d;
      best = site;
    }
  }
  return best;
}

/** True when a site is standing on dry land (used by the placement test). */
export function siteIsOnLand(site: StationSite): boolean {
  return terrainHeight(site.x, site.z) > 0.4;
}

/** Every site is inside the island's playable radius. */
export const STATION_MAX_RADIUS = 540;

// ============================================================
// CASH BUNDLES
// ============================================================

export interface CashTier {
  tier: 1 | 2 | 3;
  /** Value in cash; mirrors `economy.CASH.pickupT*`. */
  value: number;
  /** Visual size, smallest first. */
  scale: number;
}

export const CASH_TIERS: readonly CashTier[] = [
  { tier: 1, value: 80, scale: 0.9 },
  { tier: 2, value: 160, scale: 1.15 },
  { tier: 3, value: 300, scale: 1.4 },
];

export function cashTier(tier: number): CashTier {
  // NaN survives Math.min/Math.max, so it is filtered first: the tier comes from
  // an rng roll in the engine and a junk roll must fall back, not crash.
  const t = Number.isFinite(tier) ? tier : 1;
  return CASH_TIERS[Math.max(0, Math.min(CASH_TIERS.length - 1, Math.floor(t) - 1))];
}

export interface CashBundle {
  x: number;
  y: number;
  z: number;
  tier: 1 | 2 | 3;
  taken: boolean;
  bob: number;
}

/**
 * Places cash bundles around the map.
 *
 * Deterministic from the injected rng and biased toward POIs, because money in
 * the middle of nowhere is money nobody finds. Bundles are laid on the terrain,
 * not at y = 0, or half of them would be underground.
 */
export function placeCashBundles(rng: () => number, count = 34): CashBundle[] {
  const out: CashBundle[] = [];
  const n = Math.max(0, Math.min(200, Math.floor(count)));
  for (let i = 0; i < n; i += 1) {
    const poi = POIS[Math.floor(rng() * POIS.length)];
    const ang = rng() * Math.PI * 2;
    const dist = 8 + rng() * 46;
    const x = poi.x + Math.cos(ang) * dist;
    const z = poi.z + Math.sin(ang) * dist;
    const roll = rng();
    const tier: 1 | 2 | 3 = roll < 0.62 ? 1 : roll < 0.9 ? 2 : 3;
    out.push({ x, y: terrainHeight(x, z) + 0.35, z, tier, taken: false, bob: rng() * Math.PI * 2 });
  }
  return out;
}

// ============================================================
// PROPS
// ============================================================

const SCREEN_ON = 0x2b6f5a;
const SCREEN_GLOW = 0x51ffc2;

/**
 * The map's visual language for a buy station: a dark terminal on a plinth, a
 * screen that glows, and a canopy that reads from a distance.
 *
 * Three draws: merged hull, the shared screen material, the canopy.
 */
export class StationProps {
  readonly group = new THREE.Group();
  private readonly screens: THREE.Mesh[] = [];
  private readonly disposables: (THREE.BufferGeometry | THREE.Material)[] = [];
  private readonly mat: THREE.MeshBasicMaterial;
  private pulse = 0;

  constructor(sites: readonly StationSite[] = STATION_SITES) {
    const hull = new THREE.MeshStandardMaterial({ color: 0x2a2f33, roughness: 0.55, metalness: 0.5 });
    this.mat = new THREE.MeshBasicMaterial({ color: SCREEN_ON });
    this.disposables.push(hull, this.mat);

    const hullParts: THREE.BufferGeometry[] = [];
    for (const site of sites) {
      const y = terrainHeight(site.x, site.z);
      // plinth
      hullParts.push(new THREE.BoxGeometry(2.6, 0.35, 2.0).translate(site.x, y + 0.17, site.z));
      // terminal body
      hullParts.push(new THREE.BoxGeometry(0.9, 1.15, 0.5).translate(site.x - 1.05, y + 0.9, site.z));
      // canopy posts
      for (const sx of [-1.2, 1.2]) {
        hullParts.push(new THREE.BoxGeometry(0.12, 2.5, 0.12).translate(site.x + sx, y + 1.25, site.z + 1.0));
      }
      // canopy roof
      hullParts.push(new THREE.BoxGeometry(3.0, 0.12, 2.4).translate(site.x, y + 2.55, site.z));
    }
    const merged = mergeGeometries(hullParts, false);
    for (const geo of hullParts) if (geo !== merged) geo.dispose();
    if (merged) {
      this.disposables.push(merged);
      const mesh = new THREE.Mesh(merged, hull);
      mesh.frustumCulled = false;
      this.group.add(mesh);
    }

    for (const site of sites) {
      const y = terrainHeight(site.x, site.z);
      const screen = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.8), this.mat);
      screen.position.set(site.x + 0.55, y + 1.15, site.z - 0.02);
      screen.rotation.y = Math.PI;
      this.group.add(screen);
      this.screens.push(screen);
      this.disposables.push(screen.geometry);
    }
  }

  /** Pulses the screens; the terminals blink together like one network. */
  update(dt: number, visible = true) {
    this.pulse += dt * 2.4;
    const k = 0.55 + 0.45 * Math.sin(this.pulse);
    this.mat.color.setHex(SCREEN_ON).lerp(new THREE.Color(SCREEN_GLOW), Math.max(0, Math.min(1, k)));
    for (const s of this.screens) s.visible = visible;
  }

  dispose() {
    this.group.removeFromParent();
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
    this.screens.length = 0;
    this.group.clear();
  }
}

/**
 * The cash bundles in the world.
 *
 * One instanced mesh, tier carried by the instance scale, so 34 bundles cost one
 * draw. Collection is a proximity query against the CPU-side array — 34 items do
 * not justify a spatial hash.
 */
export class CashProps {
  readonly group = new THREE.Group();
  private mesh: THREE.InstancedMesh | null = null;
  private readonly mat: THREE.MeshStandardMaterial;
  private readonly geo: THREE.BoxGeometry;
  bundles: CashBundle[] = [];
  private time = 0;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly s = new THREE.Vector3();
  private readonly p = new THREE.Vector3();

  constructor(bundles: CashBundle[]) {
    this.geo = new THREE.BoxGeometry(0.34, 0.16, 0.22);
    this.mat = new THREE.MeshStandardMaterial({
      color: 0xd9b46a,
      emissive: 0x6a4a10,
      emissiveIntensity: 0.9,
      roughness: 0.45,
      metalness: 0.15,
    });
    this.setBundles(bundles);
  }

  setBundles(bundles: CashBundle[]) {
    this.bundles = bundles;
    if (this.mesh) {
      this.group.remove(this.mesh);
      this.mesh.dispose();
      this.mesh = null;
    }
    if (bundles.length === 0) return;
    this.mesh = new THREE.InstancedMesh(this.geo, this.mat, bundles.length);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.group.add(this.mesh);
    this.writeMatrices();
  }

  private writeMatrices() {
    if (!this.mesh) return;
    for (let i = 0; i < this.bundles.length; i += 1) {
      const b = this.bundles[i];
      const scale = b.taken ? 0.0001 : cashTier(b.tier).scale;
      this.q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), b.bob + this.time * 0.8);
      this.s.set(scale, scale, scale);
      this.p.set(b.x, b.y + Math.sin(b.bob + this.time * 1.6) * 0.06, b.z);
      this.m.compose(this.p, this.q, this.s);
      this.mesh.setMatrixAt(i, this.m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  update(dt: number) {
    this.time += dt;
    this.writeMatrices();
  }

  /**
   * Collects every bundle within `radius`, returning the cash value and how many
   * were taken. Mutates the bundles, which is why it returns the count: the caller
   * needs to know whether to play a sound.
   */
  collect(x: number, y: number, z: number, radius = 2.2): { value: number; count: number; tiers: number[] } {
    let value = 0;
    let count = 0;
    const tiers: number[] = [];
    for (const b of this.bundles) {
      if (b.taken) continue;
      const dy = Math.abs(b.y - y);
      if (dy > 2.5) continue;
      if (Math.hypot(b.x - x, b.z - z) > radius) continue;
      b.taken = true;
      value += cashTier(b.tier).value;
      tiers.push(b.tier);
      count += 1;
    }
    if (count > 0) this.writeMatrices();
    return { value, count, tiers };
  }

  /** Bundles still on the ground. */
  get remaining(): number {
    return this.bundles.reduce((n, b) => n + (b.taken ? 0 : 1), 0);
  }

  dispose() {
    this.group.removeFromParent();
    if (this.mesh) {
      this.mesh.dispose();
      this.mesh = null;
    }
    this.geo.dispose();
    this.mat.dispose();
    this.bundles = [];
  }
}
