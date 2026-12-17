// ============================================================
// Dynamic World Entities — Loot, Supply Crates, Airdrops/Loadouts,
// Contract Tablets, and 3 Sculpted Drivable Ground Vehicles
// ============================================================
import * as THREE from "three";
import {
  Caliber, CamoId, ContractKind, LootSpec, RARITY_COLORS, Rarity, WeaponInstance,
} from "./types";
import {
  AMMO_PACK, ATTACHMENTS, ATTACH_LIST, CALIBER_LABELS, GROUND_WEAPON_POOL, WEAPONS, computeWeaponStats,
} from "./weapons";
import { AABB, clamp, damp, makeId, weightedPick } from "./math";
import { World } from "./world";
import { terrainHeight } from "./terrain";

let nextEntityId = 1;

// -------------------- LOOT & CRATES --------------------
export interface LootItem {
  id: number;
  spec: LootSpec;
  pos: THREE.Vector3;
  mesh: THREE.Group;
  label: string;
  sub: string;
  color: string;
  taken: boolean;
  phase: number;
}

export interface LootCrate {
  id: number;
  pos: THREE.Vector3;
  tier: 1 | 2 | 3;
  isScavenger?: boolean;
  opened: boolean;
  mesh: THREE.Group;
  lid: THREE.Object3D;
  glow: THREE.Mesh;
}

export interface AirDrop {
  id: number;
  kind: "supply" | "loadout";
  pos: THREE.Vector3;
  mesh: THREE.Group;
  chute: THREE.Object3D;
  state: "falling" | "landed" | "used";
  vy: number;
}

export interface ContractPickup {
  id: number;
  kind: ContractKind;
  pos: THREE.Vector3;
  mesh: THREE.Group;
  taken: boolean;
}

const RARITY_BY_TIER: Record<1 | 2 | 3, [Rarity, number][]> = {
  1: [["common", 46], ["uncommon", 34], ["rare", 16], ["epic", 4]],
  2: [["common", 18], ["uncommon", 36], ["rare", 28], ["epic", 14], ["legendary", 4]],
  3: [["uncommon", 12], ["rare", 34], ["epic", 34], ["legendary", 20]],
};

const sharedBox = new THREE.BoxGeometry(1, 1, 1);
const sharedRing = new THREE.RingGeometry(0.28, 0.36, 18).rotateX(-Math.PI / 2);
const sharedBeam = new THREE.CylinderGeometry(0.04, 0.12, 1.5, 8, 1, true);
const matCache = new Map<string, THREE.Material>();
function cachedBasic(color: string, opacity: number, add = true) {
  const k = `b|${color}|${opacity}|${add}`;
  let m = matCache.get(k) as THREE.MeshBasicMaterial | undefined;
  if (!m) {
    m = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide,
      blending: add ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    matCache.set(k, m);
  }
  return m;
}
function cachedStd(color: number | string, rough = 0.6, metal = 0.3, em = 0) {
  const k = `s|${color}|${rough}|${metal}|${em}`;
  let m = matCache.get(k) as THREE.MeshStandardMaterial | undefined;
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      color, roughness: rough, metalness: metal,
      emissive: em ? color : 0x000000, emissiveIntensity: em,
    });
    matCache.set(k, m);
  }
  return m;
}

export function describeLoot(spec: LootSpec): { label: string; sub: string; color: string } {
  switch (spec.kind) {
    case "weapon": {
      const w = spec.weapon!;
      const def = WEAPONS[w.defId];
      const ac = Object.values(w.attachments).filter(Boolean).length;
      return {
        label: def.name,
        sub: `${w.rarity.toUpperCase()} • ${CALIBER_LABELS[def.caliber]}${ac ? ` • ${ac} ATT` : ""}`,
        color: RARITY_COLORS[w.rarity],
      };
    }
    case "ammo":
      return { label: `${CALIBER_LABELS[spec.caliber!]} AMMO`, sub: `×${spec.amount}`, color: "#eab308" };
    case "plate":
      return { label: "ARMOR PLATE", sub: `×${spec.amount ?? 1} (+50 ARMOR)`, color: "#38bdf8" };
    case "bandage":
      return { label: "STIM BANDAGE", sub: "+35 HP", color: "#4ade80" };
    case "medkit":
      return { label: "TRAUMA MEDKIT", sub: "FULL HP", color: "#22c55e" };
    case "frag":
      return { label: "FRAG GRENADE", sub: "LETHAL", color: "#fb923c" };
    case "smoke":
      return { label: "SMOKE GRENADE", sub: "TACTICAL", color: "#cbd5e1" };
    case "cash":
      return { label: `$${(spec.amount ?? 500).toLocaleString()}`, sub: "CASH", color: "#4ade80" };
    case "selfrevive":
      return { label: "SELF-REVIVE KIT", sub: "REVIVE WHEN DOWN", color: "#f59e0b" };
    case "attachment": {
      const a = ATTACHMENTS[spec.attachmentId!];
      return { label: a.name, sub: `${a.slot.toUpperCase()} • ${a.pros[0] ?? ""}`, color: "#c084fc" };
    }
  }
}

export function rollWeaponInstance(rng: () => number, tier: 1 | 2 | 3, forcedId?: string, forcedRarity?: Rarity): WeaponInstance {
  const defId = forcedId ?? weightedPick(rng, GROUND_WEAPON_POOL);
  const rarity = forcedRarity ?? weightedPick(rng, RARITY_BY_TIER[tier]);
  const def = WEAPONS[defId];
  const attCount = { common: 0, uncommon: 1, rare: 2, epic: 3, legendary: 5, custom: 5 }[rarity];
  const attachments: WeaponInstance["attachments"] = {};
  const pool = [...ATTACH_LIST].sort(() => rng() - 0.5);
  let added = 0;
  for (const a of pool) {
    if (added >= attCount) break;
    if (attachments[a.slot]) continue;
    if (def.cls === "pistol" && (a.slot === "barrel" || a.id === "sniper6x" || a.id === "acog4x" || a.id === "bipod")) continue;
    if (def.cls === "shotgun" && (a.id === "sniper6x" || a.id === "acog4x")) continue;
    attachments[a.slot] = a.id;
    added++;
  }
  const camos: CamoId[] = rarity === "legendary" ? ["gold", "crimson"] : rarity === "epic" ? ["crimson", "arctic"] : rarity === "rare" ? ["desert", "woodland"] : ["carbon"];
  const camo = camos[Math.floor(rng() * camos.length)];
  const stats = computeWeaponStats(def, rarity, attachments);
  return { uid: makeId("w"), defId, rarity, attachments, camo, magAmmo: stats.magSize };
}

export class EntityManager {
  group = new THREE.Group();
  items: LootItem[] = [];
  crates: LootCrate[] = [];
  drops: AirDrop[] = [];
  contracts: ContractPickup[] = [];
  vehicles: Vehicle[] = [];

  constructor(scene: THREE.Scene) {
    scene.add(this.group);
  }

  clear() {
    while (this.group.children.length) this.group.remove(this.group.children[0]);
    this.items = [];
    this.crates = [];
    this.drops = [];
    this.contracts = [];
    this.vehicles = [];
  }

  populate(world: World, rng: () => number) {
    this.clear();
    // Supply crates
    for (const cs of world.crateSpawns) {
      this.spawnCrate(cs.x, cs.y, cs.z, cs.tier, cs.rot, false);
    }
    // Ground loot
    for (const ls of world.lootSpawns) {
      const spec = this.rollLoot(rng, ls.tier);
      this.spawnLoot(spec, ls.x, ls.y, ls.z);
      if (rng() < 0.45) {
        this.spawnLoot({ kind: "cash", amount: (ls.tier * 4 + Math.floor(rng() * 5)) * 100 }, ls.x + (rng() - 0.5) * 2.2, ls.y, ls.z + (rng() - 0.5) * 2.2);
      }
    }
    // Contract tablets
    for (const cp of world.contractSpawns) {
      this.spawnContract(cp.kind, cp.x, cp.y, cp.z);
    }
    // Vehicles
    for (const vs of world.vehicleSpawns) {
      const v = new Vehicle(vs.kind, vs.x, vs.z, vs.rot);
      this.vehicles.push(v);
      this.group.add(v.mesh);
    }
  }

  rollLoot(rng: () => number, tier: 1 | 2 | 3): LootSpec {
    const kind = weightedPick(rng, [
      ["weapon", 34], ["ammo", 18], ["plate", 13], ["cash", 11],
      ["bandage", 6], ["medkit", 5], ["frag", 4], ["smoke", 3], ["attachment", 6],
    ] as const);
    if (kind === "weapon") return { kind, weapon: rollWeaponInstance(rng, tier) };
    if (kind === "ammo") {
      const cal = weightedPick<Caliber>(rng, [["556", 30], ["9mm", 26], ["762", 24], ["12g", 11], ["50cal", 9]]);
      return { kind, caliber: cal, amount: AMMO_PACK[cal] };
    }
    if (kind === "cash") return { kind, amount: (3 + Math.floor(rng() * 6)) * 200 * (tier === 3 ? 2 : 1) };
    if (kind === "attachment") {
      const a = ATTACH_LIST[Math.floor(rng() * ATTACH_LIST.length)];
      return { kind, attachmentId: a.id };
    }
    if (kind === "plate") return { kind, amount: tier >= 2 && rng() < 0.4 ? 2 : 1 };
    return { kind, amount: 1 };
  }

  spawnLoot(spec: LootSpec, x: number, y: number, z: number): LootItem {
    const info = describeLoot(spec);
    const g = new THREE.Group();
    const ring = new THREE.Mesh(sharedRing, cachedBasic(info.color, 0.55));
    ring.position.y = 0.04;
    g.add(ring);

    if (spec.kind === "weapon" || spec.kind === "selfrevive" || spec.kind === "attachment") {
      const beam = new THREE.Mesh(sharedBeam, cachedBasic(info.color, spec.kind === "weapon" && spec.weapon!.rarity === "legendary" ? 0.42 : 0.22));
      beam.position.y = 0.78;
      g.add(beam);
    }

    const body = new THREE.Mesh(sharedBox, cachedStd(spec.kind === "weapon" ? 0x262b31 : info.color, 0.5, 0.4, spec.kind === "cash" ? 0.35 : 0.2));
    if (spec.kind === "weapon") {
      const cls = WEAPONS[spec.weapon!.defId].cls;
      const len = cls === "sniper" ? 1.0 : cls === "pistol" ? 0.34 : 0.72;
      body.scale.set(0.09, 0.14, len);
      const stripe = new THREE.Mesh(sharedBox, cachedStd(info.color, 0.3, 0.5, 0.9));
      stripe.scale.set(0.11, 0.04, len * 0.45);
      stripe.position.y = 0.28;
      g.add(stripe);
    } else if (spec.kind === "cash") {
      body.scale.set(0.28, 0.1, 0.18);
    } else if (spec.kind === "plate") {
      body.scale.set(0.28, 0.32, 0.06);
    } else {
      body.scale.set(0.24, 0.18, 0.2);
    }
    body.position.y = 0.22;
    g.add(body);
    g.position.set(x, y, z);
    this.group.add(g);

    const it: LootItem = {
      id: nextEntityId++, spec, pos: new THREE.Vector3(x, y, z), mesh: g,
      label: info.label, sub: info.sub, color: info.color, taken: false, phase: Math.random() * 6.28,
    };
    this.items.push(it);
    return it;
  }

  takeLoot(it: LootItem) {
    if (it.taken) return;
    it.taken = true;
    this.group.remove(it.mesh);
  }

  spawnCrate(x: number, y: number, z: number, tier: 1 | 2 | 3, rot = 0, isScavenger = false): LootCrate {
    const g = new THREE.Group();
    const col = isScavenger ? "#facc15" : tier === 3 ? "#f59e0b" : tier === 2 ? "#38bdf8" : "#5a684a";
    const baseMat = cachedStd(isScavenger ? 0x92400e : tier === 3 ? 0xb45309 : tier === 2 ? 0x1e3a5f : 0x3d4834, 0.55, 0.35);
    const base = new THREE.Mesh(sharedBox, baseMat);
    base.scale.set(1.25, 0.56, 0.72);
    base.position.y = 0.28;
    base.castShadow = true;
    g.add(base);

    const lidPivot = new THREE.Group();
    lidPivot.position.set(0, 0.56, -0.34);
    const lid = new THREE.Mesh(sharedBox, cachedStd(0x23272c, 0.5, 0.5));
    lid.scale.set(1.3, 0.16, 0.76);
    lid.position.set(0, 0.08, 0.34);
    lidPivot.add(lid);
    g.add(lidPivot);

    const glow = new THREE.Mesh(sharedBox, cachedStd(col, 0.2, 0.2, 1.8));
    glow.scale.set(1.28, 0.06, 0.75);
    glow.position.y = 0.54;
    g.add(glow);

    g.position.set(x, y, z);
    g.rotation.y = rot;
    this.group.add(g);

    const c: LootCrate = {
      id: nextEntityId++, pos: new THREE.Vector3(x, y, z), tier, isScavenger, opened: false, mesh: g, lid: lidPivot, glow,
    };
    this.crates.push(c);
    return c;
  }

  openCrate(c: LootCrate, rng: () => number): LootItem[] {
    if (c.opened) return [];
    c.opened = true;
    c.lid.rotation.x = -1.75;
    c.glow.visible = false;
    const spawned: LootItem[] = [];
    const burst = (spec: LootSpec, ang: number, dist: number) => {
      spawned.push(this.spawnLoot(spec, c.pos.x + Math.cos(ang) * dist, c.pos.y + 0.1, c.pos.z + Math.sin(ang) * dist));
    };
    // Guaranteed weapon + matching ammo + cash + plate + bonus!
    const w = rollWeaponInstance(rng, c.tier);
    const def = WEAPONS[w.defId];
    burst({ kind: "weapon", weapon: w }, 0.4, 1.25);
    burst({ kind: "ammo", caliber: def.caliber, amount: AMMO_PACK[def.caliber] }, 1.6, 1.15);
    burst({ kind: "cash", amount: (c.tier === 3 ? 2200 : c.tier === 2 ? 1200 : 700) + Math.floor(rng() * 5) * 100 }, 2.7, 1.2);
    burst({ kind: "plate", amount: c.tier === 3 ? 2 : 1 }, 3.8, 1.15);
    if (c.tier >= 2 || c.isScavenger) {
      burst(rng() < 0.5 ? { kind: "medkit", amount: 1 } : { kind: "attachment", attachmentId: ATTACH_LIST[Math.floor(rng() * ATTACH_LIST.length)].id }, 5.0, 1.25);
    }
    if (c.tier === 3 && rng() < 0.35) {
      burst({ kind: "selfrevive", amount: 1 }, 5.8, 1.35);
    }
    return spawned;
  }

  spawnAirDrop(kind: "supply" | "loadout", x: number, z: number, fromY = 175): AirDrop {
    const g = new THREE.Group();
    const isLoadout = kind === "loadout";
    const body = new THREE.Mesh(sharedBox, cachedStd(isLoadout ? 0x1e293b : 0xb45309, 0.5, 0.45));
    body.scale.set(1.75, 1.4, 1.75);
    body.position.y = 0.7;
    body.castShadow = true;
    g.add(body);
    const trim = new THREE.Mesh(sharedBox, cachedStd(isLoadout ? 0xfb7185 : 0xfacc15, 0.3, 0.5, 1.4));
    trim.scale.set(1.82, 0.22, 1.82);
    trim.position.y = 1.2;
    g.add(trim);

    const chute = new THREE.Group();
    const canopy = new THREE.Mesh(
      new THREE.SphereGeometry(2.8, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5),
      new THREE.MeshStandardMaterial({ color: isLoadout ? 0xe11d48 : 0xf97316, side: THREE.DoubleSide, roughness: 0.85 })
    );
    canopy.position.y = 4.6;
    chute.add(canopy);
    g.add(chute);

    g.position.set(x, fromY, z);
    this.group.add(g);
    const drop: AirDrop = { id: nextEntityId++, kind, pos: g.position, mesh: g, chute, state: "falling", vy: -12 };
    this.drops.push(drop);
    return drop;
  }

  spawnContract(kind: ContractKind, x: number, y: number, z: number) {
    const g = new THREE.Group();
    const col = kind === "bounty" ? "#ef4444" : kind === "scavenger" ? "#facc15" : "#38bdf8";
    const tab = new THREE.Mesh(sharedBox, cachedStd(col, 0.3, 0.4, 1.2));
    tab.scale.set(0.42, 0.52, 0.09);
    tab.position.y = 0.9;
    g.add(tab);
    const beam = new THREE.Mesh(sharedBeam, cachedBasic(col, 0.34));
    beam.scale.set(1.2, 2.2, 1.2);
    beam.position.y = 1.65;
    g.add(beam);
    g.position.set(x, y, z);
    this.group.add(g);
    this.contracts.push({ id: nextEntityId++, kind, pos: new THREE.Vector3(x, y, z), mesh: g, taken: false });
  }

  update(dt: number, time: number, camPos: THREE.Vector3) {
    const vis2 = 95 * 95;
    for (const it of this.items) {
      if (it.taken) continue;
      const v = it.pos.distanceToSquared(camPos) < vis2;
      if (it.mesh.visible !== v) it.mesh.visible = v;
      if (!v) continue;
      it.mesh.position.y = it.pos.y + Math.sin(time * 2.4 + it.phase) * 0.05;
      it.mesh.rotation.y = time * 0.9 + it.phase;
    }
    for (const c of this.crates) {
      const v = c.pos.distanceToSquared(camPos) < 130 * 130;
      if (c.mesh.visible !== v) c.mesh.visible = v;
    }
    for (const cp of this.contracts) {
      if (cp.taken) continue;
      cp.mesh.visible = cp.pos.distanceToSquared(camPos) < 160 * 160;
      if (cp.mesh.visible) {
        cp.mesh.children[0].rotation.y = time * 1.8;
        cp.mesh.children[0].position.y = 0.9 + Math.sin(time * 3) * 0.1;
      }
    }
    for (const d of this.drops) {
      if (d.state === "falling") {
        d.pos.y += d.vy * dt;
        d.mesh.rotation.y += dt * 0.35;
        const gy = terrainHeight(d.pos.x, d.pos.z);
        if (d.pos.y <= gy + 0.05) {
          d.pos.y = gy + 0.05;
          d.state = "landed";
          d.chute.visible = false;
        }
      }
    }
  }
}

// -------------------- GROUND VEHICLES --------------------
export type VehicleKind = "ltv" | "buggy" | "truck";

export const VEHICLE_SPECS: Record<VehicleKind, { name: string; hp: number; maxSpd: number; accel: number; turn: number; w: number; l: number; h: number }> = {
  ltv: { name: "TACTICAL LTV", hp: 320, maxSpd: 24, accel: 11, turn: 1.8, w: 1.2, l: 2.5, h: 2.1 },
  buggy: { name: "RECON ATV", hp: 190, maxSpd: 30, accel: 15, turn: 2.25, w: 0.95, l: 1.75, h: 1.6 },
  truck: { name: "CARGO TRUCK", hp: 480, maxSpd: 19, accel: 8, turn: 1.35, w: 1.35, l: 3.1, h: 2.6 },
};

export class Vehicle {
  id = nextEntityId++;
  kind: VehicleKind;
  pos = new THREE.Vector3();
  heading = 0; // +Z forward when heading = 0
  speed = 0;
  steer = 0;
  boost = 100;
  hp: number;
  maxHp: number;
  dead = false;
  occupied = false;
  mesh = new THREE.Group();
  private wheels: THREE.Object3D[] = [];
  private frontPivots: THREE.Object3D[] = [];
  private bodyMat!: THREE.MeshStandardMaterial;
  private brakeMat!: THREE.MeshStandardMaterial;

  constructor(kind: VehicleKind, x: number, z: number, rot: number) {
    this.kind = kind;
    const sp = VEHICLE_SPECS[kind];
    this.hp = this.maxHp = sp.hp;
    this.pos.set(x, terrainHeight(x, z), z);
    this.heading = rot;
    this.build();
    this.mesh.position.copy(this.pos);
    this.mesh.rotation.y = rot;
  }

  get spec() { return VEHICLE_SPECS[this.kind]; }

  private build() {
    const col = this.kind === "ltv" ? 0x5c634c : this.kind === "buggy" ? 0xb48a4e : 0x3e4a3a;
    this.bodyMat = new THREE.MeshStandardMaterial({ color: col, roughness: 0.52, metalness: 0.35 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1e2226, roughness: 0.72, metalness: 0.45 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x263d4d, roughness: 0.12, metalness: 0.85 });
    const tireM = new THREE.MeshStandardMaterial({ color: 0x161719, roughness: 0.94 });
    const rimM = new THREE.MeshStandardMaterial({ color: 0x6b7280, roughness: 0.35, metalness: 0.8 });
    const headM = new THREE.MeshStandardMaterial({ color: 0xfff7d6, emissive: 0xffe49e, emissiveIntensity: 2.0 });
    this.brakeMat = new THREE.MeshStandardMaterial({ color: 0x7f1d1d, emissive: 0xef4444, emissiveIntensity: 0.4 });

    const b = (m: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      this.mesh.add(mesh);
    };

    const addWheel = (wx: number, wz: number, r: number, front: boolean) => {
      const piv = new THREE.Group();
      piv.position.set(wx, r, wz);
      const wg = new THREE.Group();
      const tire = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.36, 14).rotateZ(Math.PI / 2), tireM);
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.55, r * 0.55, 0.38, 8).rotateZ(Math.PI / 2), rimM);
      wg.add(tire, rim);
      piv.add(wg);
      this.mesh.add(piv);
      this.wheels.push(wg);
      if (front) this.frontPivots.push(piv);
    };

    if (this.kind === "ltv") {
      b(dark, 2.2, 0.35, 4.8, 0, 0.55, 0);
      b(this.bodyMat, 2.15, 0.75, 4.5, 0, 1.0, 0);
      b(this.bodyMat, 2.05, 0.72, 2.35, 0, 1.72, -0.35);
      b(glass, 1.9, 0.5, 0.1, 0, 1.72, 0.84);
      b(glass, 2.08, 0.42, 1.8, 0, 1.72, -0.35);
      b(dark, 2.2, 0.25, 0.25, 0, 0.78, 2.38); // bullbar
      b(dark, 1.6, 0.14, 1.9, 0, 2.14, -0.35); // roof rack
      b(headM, 0.38, 0.18, 0.08, -0.72, 1.05, 2.27);
      b(headM, 0.38, 0.18, 0.08, 0.72, 1.05, 2.27);
      b(this.brakeMat, 0.4, 0.16, 0.08, -0.75, 1.05, -2.27);
      b(this.brakeMat, 0.4, 0.16, 0.08, 0.75, 1.05, -2.27);
      addWheel(-1.08, 1.5, 0.5, true); addWheel(1.08, 1.5, 0.5, true);
      addWheel(-1.08, -1.45, 0.5, false); addWheel(1.08, -1.45, 0.5, false);
    } else if (this.kind === "buggy") {
      b(dark, 1.55, 0.28, 3.2, 0, 0.48, 0);
      b(this.bodyMat, 1.48, 0.48, 2.6, 0, 0.8, 0.1);
      b(dark, 0.1, 0.9, 0.1, -0.66, 1.35, -0.55);
      b(dark, 0.1, 0.9, 0.1, 0.66, 1.35, -0.55);
      b(dark, 0.1, 0.85, 0.1, -0.62, 1.3, 0.55);
      b(dark, 0.1, 0.85, 0.1, 0.62, 1.3, 0.55);
      b(dark, 1.36, 0.1, 1.25, 0, 1.78, 0);
      b(headM, 0.28, 0.14, 0.08, -0.5, 0.88, 1.42);
      b(headM, 0.28, 0.14, 0.08, 0.5, 0.88, 1.42);
      b(this.brakeMat, 0.3, 0.12, 0.08, -0.5, 0.88, -1.22);
      b(this.brakeMat, 0.3, 0.12, 0.08, 0.5, 0.88, -1.22);
      addWheel(-0.92, 1.1, 0.46, true); addWheel(0.92, 1.1, 0.46, true);
      addWheel(-0.95, -1.1, 0.5, false); addWheel(0.95, -1.1, 0.5, false);
    } else {
      b(dark, 2.45, 0.4, 6.0, 0, 0.6, 0);
      b(this.bodyMat, 2.35, 1.65, 1.85, 0, 1.6, 1.9); // cab
      b(glass, 2.1, 0.68, 0.1, 0, 1.95, 2.84);
      b(this.bodyMat, 2.45, 0.35, 3.8, 0, 0.95, -1.0); // flatbed
      b(dark, 0.16, 1.1, 3.8, -1.18, 1.6, -1.0);
      b(dark, 0.16, 1.1, 3.8, 1.18, 1.6, -1.0);
      b(headM, 0.4, 0.2, 0.08, -0.85, 1.05, 2.85);
      b(headM, 0.4, 0.2, 0.08, 0.85, 1.05, 2.85);
      b(this.brakeMat, 0.42, 0.18, 0.08, -0.85, 1.0, -2.92);
      b(this.brakeMat, 0.42, 0.18, 0.08, 0.85, 1.0, -2.92);
      addWheel(-1.2, 1.95, 0.56, true); addWheel(1.2, 1.95, 0.56, true);
      addWheel(-1.2, -1.1, 0.56, false); addWheel(1.2, -1.1, 0.56, false);
      addWheel(-1.2, -2.25, 0.56, false); addWheel(1.2, -2.25, 0.56, false);
    }
  }

  getAABB(): AABB {
    const sp = this.spec;
    const c = Math.abs(Math.cos(this.heading));
    const s = Math.abs(Math.sin(this.heading));
    const ew = sp.w * c + sp.l * s;
    const el = sp.w * s + sp.l * c;
    return {
      minX: this.pos.x - ew, maxX: this.pos.x + ew,
      minY: this.pos.y, maxY: this.pos.y + sp.h,
      minZ: this.pos.z - el, maxZ: this.pos.z + el,
      surface: "metal",
    };
  }

  forward(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(Math.sin(this.heading), 0, Math.cos(this.heading));
  }

  update(dt: number, keys: Set<string> | null, world: World): boolean {
    if (this.dead) return false;
    const sp = this.spec;
    let braking = false;
    if (keys) {
      const fwd = (keys.has("KeyW") ? 1 : 0) - (keys.has("KeyS") ? 1 : 0);
      const st = (keys.has("KeyA") ? 1 : 0) - (keys.has("KeyD") ? 1 : 0);
      const boosting = keys.has("ShiftLeft") && fwd > 0 && this.boost > 5;
      if (boosting) this.boost = Math.max(0, this.boost - dt * 32);
      else this.boost = Math.min(100, this.boost + dt * 16);
      const top = sp.maxSpd * (boosting ? 1.32 : 1);
      const acc = sp.accel * (boosting ? 1.55 : 1);
      if (fwd > 0) this.speed = Math.min(top, this.speed + acc * dt);
      else if (fwd < 0) { this.speed = Math.max(-top * 0.4, this.speed - acc * 1.25 * dt); braking = true; }
      else this.speed = damp(this.speed, 0, 1.4, dt);
      if (keys.has("Space")) { this.speed = damp(this.speed, 0, 5.5, dt); braking = true; }
      this.steer = damp(this.steer, st, 9, dt);
      const auth = clamp(Math.abs(this.speed) / 4.5, 0, 1) * sp.turn * (keys.has("Space") ? 1.35 : 1);
      this.heading += this.steer * auth * dt * (this.speed >= -0.05 ? 1 : -1);
    } else {
      this.speed = damp(this.speed, 0, 2.0, dt);
      this.steer = damp(this.steer, 0, 6, dt);
      this.boost = Math.min(100, this.boost + dt * 12);
    }
    this.brakeMat.emissiveIntensity = braking ? 2.6 : 0.35;

    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const nx = clamp(this.pos.x + fx * this.speed * dt, -660, 660);
    const nz = clamp(this.pos.z + fz * this.speed * dt, -660, 660);

    let hit = false;
    if (Math.abs(this.speed) > 0.15) {
      const idxs = world.collidersNear(nx, nz, 3.6);
      for (const i of idxs) {
        const c = world.colliders[i];
        if (c.disabled || c.maxY < this.pos.y + 0.55 || c.minY > this.pos.y + 2.0) continue;
        if (nx + 1.15 > c.minX && nx - 1.15 < c.maxX && nz + 1.15 > c.minZ && nz - 1.15 < c.maxZ) {
          hit = true;
          break;
        }
      }
    }
    if (hit) {
      if (Math.abs(this.speed) > 12) this.hp -= Math.abs(this.speed) * 1.1;
      this.speed *= -0.28;
    } else {
      this.pos.x = nx;
      this.pos.z = nz;
    }

    const h = terrainHeight(this.pos.x, this.pos.z);
    const hF = terrainHeight(this.pos.x + fx * 2.2, this.pos.z + fz * 2.2);
    const hR = terrainHeight(this.pos.x - fz * 1.1, this.pos.z + fx * 1.1);
    const hL = terrainHeight(this.pos.x + fz * 1.1, this.pos.z - fx * 1.1);
    this.pos.y = damp(this.pos.y, h, 14, dt);
    this.mesh.position.copy(this.pos);
    this.mesh.rotation.order = "YXZ";
    this.mesh.rotation.y = this.heading;
    this.mesh.rotation.x = clamp((h - hF) / 2.4, -0.45, 0.45);
    this.mesh.rotation.z = clamp((hR - hL) / 2.2, -0.35, 0.35);

    for (const w of this.wheels) w.rotation.x += (this.speed / 0.5) * dt;
    for (const fp of this.frontPivots) fp.rotation.y = this.steer * 0.45;

    if (h < -0.6) {
      this.speed = damp(this.speed, 0, 3, dt);
      this.hp -= dt * 10;
    }
    return this.hp <= 0;
  }

  destroy() {
    if (this.dead) return;
    this.dead = true;
    this.speed = 0;
    this.bodyMat.color.setHex(0x18181b);
    this.bodyMat.roughness = 0.98;
    this.mesh.rotation.z += 0.14;
  }
}
