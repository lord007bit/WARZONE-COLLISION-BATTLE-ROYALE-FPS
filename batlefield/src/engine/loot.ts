// ============================================================
// LOOT — Ground Items, Interactive Supply Crates, Airdrops,
// Loadout Drops, Buy Stations, Contract Tablets & Recon Ring
// ============================================================
import * as THREE from "three";
import {
  Caliber,
  ContractKind,
  LootSpec,
  Rarity,
  RARITY_COLORS,
  WeaponInstance,
} from "./types";
import {
  AMMO_STACK,
  ATTACH_IDS,
  ATTACHMENTS,
  CALIBER_NAMES,
  WEAPON_LIST,
  WEAPONS,
  createWeaponInstance,
} from "./weapons";
import { World } from "./world";
import { terrainHeight } from "./terrain";
import { fmtCash, weightedPick } from "./math";

let nextLootId = 1;

export interface LootEntity {
  id: number;
  spec: LootSpec;
  pos: THREE.Vector3;
  mesh: THREE.Group;
  label: string;
  sub: string;
  color: string;
  taken: boolean;
  bob: number;
  autoPickup: boolean;
}

export interface CrateEntity {
  id: number;
  pos: THREE.Vector3;
  tier: 1 | 2 | 3;
  opened: boolean;
  isScavenger?: boolean;
  mesh: THREE.Group;
  lid: THREE.Group;
  glow: THREE.Mesh;
  openAnim: number;
}

export interface AirdropEntity {
  id: number;
  kind: "supply" | "loadout";
  pos: THREE.Vector3;
  mesh: THREE.Group;
  chute: THREE.Group;
  state: "falling" | "landed" | "used";
  vy: number;
}

export interface BuyStationEntity {
  pos: THREE.Vector3;
  name: string;
  mesh: THREE.Group;
}

export interface ContractTablet {
  id: number;
  kind: ContractKind;
  pos: THREE.Vector3;
  mesh: THREE.Group;
  taken: boolean;
}

const RARITY_TABLES: Record<1 | 2 | 3, readonly (readonly [Rarity, number])[]> = {
  1: [["common", 48], ["uncommon", 34], ["rare", 14], ["epic", 4], ["legendary", 0]],
  2: [["common", 20], ["uncommon", 36], ["rare", 28], ["epic", 13], ["legendary", 3]],
  3: [["common", 0], ["uncommon", 10], ["rare", 36], ["epic", 36], ["legendary", 18]],
};

const WEAPON_WEIGHTS = WEAPON_LIST.map((w) => [w.id, w.lootWeight] as const);

const boxGeo = new THREE.BoxGeometry(1, 1, 1);
const beamGeo = new THREE.CylinderGeometry(0.06, 0.16, 1.55, 8, 1, true);
const ringGeo = new THREE.RingGeometry(0.26, 0.36, 16);
ringGeo.rotateX(-Math.PI / 2);

const beamCache = new Map<string, THREE.MeshBasicMaterial>();
const glowCache = new Map<string, THREE.MeshStandardMaterial>();
const M_DARK = new THREE.MeshStandardMaterial({ color: 0x22262b, roughness: 0.5, metalness: 0.6 });
const M_AMMO = new THREE.MeshStandardMaterial({ color: 0x5c6d3a, roughness: 0.65, metalness: 0.25 });
const M_PLATE = new THREE.MeshStandardMaterial({ color: 0x3b72b0, roughness: 0.4, metalness: 0.55 });
const M_MED = new THREE.MeshStandardMaterial({ color: 0xe5e7eb, roughness: 0.6 });
const M_RED = new THREE.MeshStandardMaterial({ color: 0xdc2626, emissive: 0x991b1b, emissiveIntensity: 0.4 });
const M_CASH = new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x15803d, emissiveIntensity: 0.4, roughness: 0.7 });
const M_FRAG = new THREE.MeshStandardMaterial({ color: 0x3d4d32, roughness: 0.5, metalness: 0.4 });
const M_SMOKE = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.45, metalness: 0.5 });

function getBeamMat(color: string): THREE.MeshBasicMaterial {
  let m = beamCache.get(color);
  if (!m) {
    m = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.28,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    beamCache.set(color, m);
  }
  return m;
}

function getGlowMat(color: string): THREE.MeshStandardMaterial {
  let m = glowCache.get(color);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      color, emissive: color, emissiveIntensity: 0.75, roughness: 0.35, metalness: 0.3,
    });
    glowCache.set(color, m);
  }
  return m;
}

export function describeLoot(spec: LootSpec): { label: string; sub: string; color: string } {
  switch (spec.kind) {
    case "weapon": {
      const w = spec.weapon!;
      const def = WEAPONS[w.defId];
      const attN = Object.values(w.attachments).filter(Boolean).length;
      return {
        label: def.name,
        sub: `${w.rarity.toUpperCase()} ${def.cls.toUpperCase()}${attN ? ` • ${attN} ATT` : ""}`,
        color: RARITY_COLORS[w.rarity],
      };
    }
    case "ammo":
      return { label: `${spec.amount}× ${CALIBER_NAMES[spec.caliber!]}`, sub: "AMMUNITION", color: "#eab308" };
    case "plate":
      return { label: "ARMOR PLATE", sub: "+50 ARMOR", color: "#38bdf8" };
    case "bandage":
      return { label: "TACTICAL STIM", sub: "+35 HEALTH", color: "#4ade80" };
    case "medkit":
      return { label: "TRAUMA MEDKIT", sub: "FULL HEALTH", color: "#22c55e" };
    case "frag":
      return { label: "FRAG GRENADE", sub: "LETHAL [G]", color: "#f97316" };
    case "smoke":
      return { label: "SMOKE GRENADE", sub: "TACTICAL [Q]", color: "#cbd5e1" };
    case "cash":
      return { label: fmtCash(spec.amount ?? 500), sub: "CASH", color: "#22c55e" };
    case "gasmask":
      return { label: "GAS MASK", sub: "ZONE PROTECTION", color: "#a3e635" };
    case "selfrevive":
      return { label: "SELF-REVIVE KIT", sub: "RARE GEAR", color: "#f59e0b" };
    case "attachment": {
      const a = ATTACHMENTS[spec.attachmentId!];
      return { label: a.name.toUpperCase(), sub: `${a.slot.toUpperCase()} MOD`, color: "#38bdf8" };
    }
  }
}

function makeLootMesh(spec: LootSpec, color: string): THREE.Group {
  const g = new THREE.Group();
  const gm = getGlowMat(color);
  const add = (m: THREE.Material, sx: number, sy: number, sz: number, y = 0.16) => {
    const mesh = new THREE.Mesh(boxGeo, m);
    mesh.scale.set(sx, sy, sz);
    mesh.position.y = y;
    g.add(mesh);
    return mesh;
  };

  if (spec.kind === "weapon") {
    const cls = WEAPONS[spec.weapon!.defId].cls;
    const len = cls === "sniper" ? 1.05 : cls === "dmr" || cls === "lmg" ? 0.88 : cls === "pistol" ? 0.36 : 0.72;
    add(M_DARK, 0.08, 0.13, len, 0.22);
    add(gm, 0.09, 0.03, len * 0.55, 0.28);
    if (cls !== "pistol") add(M_DARK, 0.05, 0.14, 0.08, 0.12);
  } else if (spec.kind === "ammo") {
    add(M_AMMO, 0.28, 0.16, 0.2);
  } else if (spec.kind === "plate") {
    const p = add(M_PLATE, 0.3, 0.36, 0.06, 0.22);
    p.rotation.x = -0.35;
  } else if (spec.kind === "medkit" || spec.kind === "bandage") {
    const s = spec.kind === "medkit" ? 1 : 0.7;
    add(M_MED, 0.34 * s, 0.2 * s, 0.26 * s);
    add(M_RED, 0.2 * s, 0.22 * s, 0.07 * s);
    add(M_RED, 0.07 * s, 0.22 * s, 0.2 * s);
  } else if (spec.kind === "cash") {
    add(M_CASH, 0.32, 0.09, 0.18);
  } else if (spec.kind === "frag") {
    add(M_FRAG, 0.15, 0.22, 0.15);
  } else if (spec.kind === "smoke") {
    add(M_SMOKE, 0.14, 0.26, 0.14);
  } else {
    add(gm, 0.26, 0.2, 0.24);
  }

  const bm = getBeamMat(color);
  const ring = new THREE.Mesh(ringGeo, bm);
  ring.position.y = 0.03;
  g.add(ring);
  if (spec.kind === "weapon" || spec.kind === "selfrevive" || spec.kind === "gasmask" || spec.kind === "attachment") {
    const beam = new THREE.Mesh(beamGeo, bm);
    beam.position.y = 0.78;
    g.add(beam);
  }
  return g;
}

export class LootManager {
  private grp = new THREE.Group();
  items: LootEntity[] = [];
  crates: CrateEntity[] = [];
  airdrops: AirdropEntity[] = [];
  buyStations: BuyStationEntity[] = [];
  contracts: ContractTablet[] = [];
  reconRing: THREE.Group;
  private nextCrateId = 1;
  private nextDropId = 1;

  constructor(scene: THREE.Scene) {
    scene.add(this.grp);
    // Reusable Recon contract capture zone visual
    this.reconRing = new THREE.Group();
    const rm = new THREE.MeshBasicMaterial({
      color: 0xf5b82e, transparent: true, opacity: 0.28,
      side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(6, 6, 8, 28, 1, true), rm);
    cyl.position.y = 4;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.25, 2.2, 8), M_DARK);
    pole.position.y = 1.1;
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 8), getGlowMat("#f5b82e"));
    beacon.position.y = 2.3;
    this.reconRing.add(cyl, pole, beacon);
    this.reconRing.visible = false;
    scene.add(this.reconRing);
  }

  clear() {
    while (this.grp.children.length > 0) this.grp.remove(this.grp.children[0]);
    this.items = [];
    this.crates = [];
    this.airdrops = [];
    this.buyStations = [];
    this.contracts = [];
    this.reconRing.visible = false;
    nextLootId = 1;
  }

  rollWeapon(rng: () => number, tier: 1 | 2 | 3): WeaponInstance {
    const id = weightedPick(rng, WEAPON_WEIGHTS);
    const rarity = weightedPick(rng, RARITY_TABLES[tier]);
    const ri = ["common", "uncommon", "rare", "epic", "legendary"].indexOf(rarity);
    const targetAtt = [0, 1, 2, 3, 4][ri];
    const attachments: WeaponInstance["attachments"] = {};
    const pool = [...ATTACH_IDS];
    while (Object.keys(attachments).length < targetAtt && pool.length > 0) {
      const pickId = pool.splice(Math.floor(rng() * pool.length), 1)[0];
      const a = ATTACHMENTS[pickId];
      if (id === "x16" && (a.slot === "under" || a.id === "sniper6x" || a.id === "acog")) continue;
      if (id === "m870" && a.id === "sniper6x") continue;
      if (!attachments[a.slot]) attachments[a.slot] = pickId;
    }
    const camo = rarity === "legendary" ? "gold" : rarity === "epic" ? "crimson" : rarity === "rare" ? "arctic" : rarity === "uncommon" ? "woodland" : "carbon";
    return createWeaponInstance(id, rarity, attachments, camo);
  }

  rollGroundSpec(rng: () => number, tier: 1 | 2 | 3): LootSpec {
    const kind = weightedPick(rng, [
      ["weapon", 30], ["ammo", 18], ["plate", 13], ["cash", 13],
      ["bandage", 7], ["medkit", 4], ["frag", 5], ["smoke", 4], ["attachment", 6],
    ] as const);
    switch (kind) {
      case "weapon": return { kind, weapon: this.rollWeapon(rng, tier) };
      case "ammo": {
        const cal = weightedPick(rng, [["556", 30], ["9mm", 26], ["762", 24], ["12g", 12], ["338", 8]] as const) as Caliber;
        return { kind, caliber: cal, amount: AMMO_STACK[cal] };
      }
      case "cash": return { kind, amount: (250 + tier * 200 + Math.floor(rng() * 4) * 100) };
      case "attachment": return { kind, attachmentId: ATTACH_IDS[Math.floor(rng() * ATTACH_IDS.length)] };
      default: return { kind, amount: 1 };
    }
  }

  spawnAll(world: World, rng: () => number) {
    this.clear();
    for (const sp of world.lootSpawns) {
      this.drop(this.rollGroundSpec(rng, sp.tier), sp.x, sp.y, sp.z);
    }
    for (const cs of world.crateSpawns) {
      this.spawnCrate(cs.x, cs.y, cs.z, cs.rot, cs.tier, false);
    }
    for (const bs of world.buySpawns) {
      this.spawnBuyStation(bs.x, bs.y, bs.z, bs.rot, bs.name);
    }
    let cid = 1;
    for (const ct of world.contractSpawns) {
      const g = new THREE.Group();
      const col = ct.kind === "bounty" ? "#ef4444" : ct.kind === "scavenger" ? "#f5b82e" : "#38bdf8";
      const pad = new THREE.Mesh(boxGeo, getGlowMat(col));
      pad.scale.set(0.45, 0.32, 0.08);
      pad.position.y = 0.9;
      g.add(pad);
      const beam = new THREE.Mesh(beamGeo, getBeamMat(col));
      beam.position.y = 0.9;
      g.add(beam);
      g.position.set(ct.x, ct.y, ct.z);
      this.grp.add(g);
      this.contracts.push({ id: cid++, kind: ct.kind, pos: new THREE.Vector3(ct.x, ct.y, ct.z), mesh: g, taken: false });
    }
  }

  spawnCrate(x: number, y: number, z: number, rot: number, tier: 1 | 2 | 3, isScavenger = false): CrateEntity {
    const g = new THREE.Group();
    const isLeg = tier === 3 || isScavenger;
    const bodyCol = isScavenger ? 0xd99b1e : isLeg ? 0xb45309 : tier === 2 ? 0x2d4a5e : 0x3b4738;
    const glowHex = isScavenger ? "#facc15" : isLeg ? "#f59e0b" : tier === 2 ? "#38bdf8" : "#4ade80";
    const body = new THREE.Mesh(boxGeo, new THREE.MeshStandardMaterial({ color: bodyCol, roughness: 0.55, metalness: 0.35 }));
    body.scale.set(1.25, 0.62, 0.78);
    body.position.y = 0.31;
    body.castShadow = true;
    g.add(body);
    const glow = new THREE.Mesh(boxGeo, getGlowMat(glowHex));
    glow.scale.set(1.28, 0.07, 0.81);
    glow.position.y = 0.58;
    g.add(glow);
    const lid = new THREE.Group();
    lid.position.set(0, 0.62, -0.39);
    const lidM = new THREE.Mesh(boxGeo, M_DARK);
    lidM.scale.set(1.28, 0.14, 0.82);
    lidM.position.set(0, 0.07, 0.39);
    lid.add(lidM);
    g.add(lid);
    g.position.set(x, y, z);
    g.rotation.y = rot;
    this.grp.add(g);
    const c: CrateEntity = { id: this.nextCrateId++, pos: new THREE.Vector3(x, y, z), tier, opened: false, isScavenger, mesh: g, lid, glow, openAnim: 0 };
    this.crates.push(c);
    return c;
  }

  openCrate(c: CrateEntity, rng: () => number, cashMult = 1): LootEntity[] {
    if (c.opened) return [];
    c.opened = true;
    c.glow.visible = false;
    const dropped: LootEntity[] = [];
    const specs: LootSpec[] = [
      { kind: "weapon", weapon: this.rollWeapon(rng, c.tier) },
      { kind: "cash", amount: Math.round((450 + c.tier * 350) * cashMult) },
      { kind: "plate", amount: 1 },
      { kind: "ammo", caliber: "556", amount: 45 },
    ];
    if (c.tier >= 2) specs.push({ kind: rng() < 0.5 ? "medkit" : "attachment", attachmentId: ATTACH_IDS[Math.floor(rng() * ATTACH_IDS.length)] });
    if (c.tier === 3) {
      specs.push({ kind: rng() < 0.55 ? "selfrevive" : "gasmask" });
      specs.push({ kind: "plate", amount: 1 });
    }
    specs.forEach((sp, i) => {
      const ang = (i / specs.length) * Math.PI * 2 + rng() * 0.4;
      const rad = 1.15 + rng() * 0.55;
      dropped.push(this.drop(sp, c.pos.x + Math.cos(ang) * rad, c.pos.y + 0.08, c.pos.z + Math.sin(ang) * rad));
    });
    return dropped;
  }

  private spawnBuyStation(x: number, y: number, z: number, rot: number, name: string) {
    const g = new THREE.Group();
    const base = new THREE.Mesh(boxGeo, M_DARK);
    base.scale.set(1.8, 1.05, 0.9);
    base.position.y = 0.52;
    base.castShadow = true;
    g.add(base);
    const screen = new THREE.Mesh(boxGeo, getGlowMat("#22c55e"));
    screen.scale.set(1.4, 0.55, 0.08);
    screen.position.set(0, 1.38, -0.2);
    screen.rotation.x = -0.25;
    g.add(screen);
    const beam = new THREE.Mesh(beamGeo, getBeamMat("#22c55e"));
    beam.scale.set(1.4, 2.2, 1.4);
    beam.position.y = 1.7;
    g.add(beam);
    g.position.set(x, y, z);
    g.rotation.y = rot;
    this.grp.add(g);
    this.buyStations.push({ pos: new THREE.Vector3(x, y, z), name, mesh: g });
  }

  spawnAirdrop(x: number, z: number, kind: "supply" | "loadout", fromY = 175): AirdropEntity {
    const g = new THREE.Group();
    const col = kind === "loadout" ? 0x2563eb : 0xdc2626;
    const body = new THREE.Mesh(boxGeo, new THREE.MeshStandardMaterial({ color: col, roughness: 0.45, metalness: 0.35 }));
    body.scale.set(1.65, 1.35, 1.65);
    body.position.y = 0.675;
    body.castShadow = true;
    g.add(body);
    const trim = new THREE.Mesh(boxGeo, M_DARK);
    trim.scale.set(1.74, 0.22, 1.74);
    trim.position.y = 1.35;
    g.add(trim);
    const strip = new THREE.Mesh(boxGeo, getGlowMat(kind === "loadout" ? "#38bdf8" : "#f59e0b"));
    strip.scale.set(1.7, 0.14, 1.7);
    strip.position.y = 0.72;
    g.add(strip);

    const chute = new THREE.Group();
    const canopy = new THREE.Mesh(
      new THREE.ConeGeometry(3.2, 2.2, 10, 1, true),
      new THREE.MeshStandardMaterial({ color: kind === "loadout" ? 0x38bdf8 : 0xef4444, side: THREE.DoubleSide, roughness: 0.85 })
    );
    canopy.position.y = 5.2;
    chute.add(canopy);
    g.add(chute);

    g.position.set(x, fromY, z);
    this.grp.add(g);
    const drop: AirdropEntity = { id: this.nextDropId++, kind, pos: g.position, mesh: g, chute, state: "falling", vy: -13 };
    this.airdrops.push(drop);
    return drop;
  }

  drop(spec: LootSpec, x: number, y: number, z: number): LootEntity {
    const info = describeLoot(spec);
    const mesh = makeLootMesh(spec, info.color);
    mesh.position.set(x, y, z);
    this.grp.add(mesh);
    const ent: LootEntity = {
      id: nextLootId++,
      spec,
      pos: new THREE.Vector3(x, y, z),
      mesh,
      label: info.label,
      sub: info.sub,
      color: info.color,
      taken: false,
      bob: Math.random() * Math.PI * 2,
      autoPickup: spec.kind === "ammo" || spec.kind === "cash" || spec.kind === "plate",
    };
    this.items.push(ent);
    return ent;
  }

  take(it: LootEntity) {
    if (it.taken) return;
    it.taken = true;
    this.grp.remove(it.mesh);
  }

  takeContract(ct: ContractTablet) {
    ct.taken = true;
    this.grp.remove(ct.mesh);
  }

  findNearestItem(pos: THREE.Vector3, range: number, skipAuto = false): LootEntity | null {
    let best: LootEntity | null = null;
    let bd = range * range;
    for (const it of this.items) {
      if (it.taken || (skipAuto && it.autoPickup)) continue;
      const d2 = it.pos.distanceToSquared(pos);
      if (d2 < bd) { bd = d2; best = it; }
    }
    return best;
  }

  findItemsNear(pos: THREE.Vector3, range: number): LootEntity[] {
    const r2 = range * range;
    return this.items
      .filter((it) => !it.taken && it.pos.distanceToSquared(pos) < r2)
      .sort((a, b) => a.pos.distanceToSquared(pos) - b.pos.distanceToSquared(pos))
      .slice(0, 12);
  }

  findNearestCrate(pos: THREE.Vector3, range: number): CrateEntity | null {
    let best: CrateEntity | null = null;
    let bd = range * range;
    for (const c of this.crates) {
      if (c.opened) continue;
      const d2 = c.pos.distanceToSquared(pos);
      if (d2 < bd) { bd = d2; best = c; }
    }
    return best;
  }

  findNearestAirdrop(pos: THREE.Vector3, range: number): AirdropEntity | null {
    for (const d of this.airdrops) {
      if (d.state === "landed" && d.pos.distanceTo(pos) < range) return d;
    }
    return null;
  }

  findNearestBuy(pos: THREE.Vector3, range: number): BuyStationEntity | null {
    for (const b of this.buyStations) {
      if (b.pos.distanceTo(pos) < range) return b;
    }
    return null;
  }

  findNearestContract(pos: THREE.Vector3, range: number): ContractTablet | null {
    for (const c of this.contracts) {
      if (!c.taken && c.pos.distanceTo(pos) < range) return c;
    }
    return null;
  }

  update(dt: number, camPos: THREE.Vector3, time: number) {
    const vis2 = 88 * 88;
    for (const it of this.items) {
      if (it.taken) continue;
      const vis = it.pos.distanceToSquared(camPos) < vis2;
      if (it.mesh.visible !== vis) it.mesh.visible = vis;
      if (!vis) continue;
      it.bob += dt * 2.4;
      it.mesh.position.y = it.pos.y + Math.sin(it.bob) * 0.05;
      it.mesh.rotation.y += dt * 0.9;
    }
    for (const c of this.crates) {
      const vis = c.pos.distanceToSquared(camPos) < 160 * 160;
      if (c.mesh.visible !== vis) c.mesh.visible = vis;
      if (c.opened && c.openAnim < 1) {
        c.openAnim = Math.min(1, c.openAnim + dt * 5);
        c.lid.rotation.x = -c.openAnim * 1.85;
      }
    }
    for (const ct of this.contracts) {
      if (ct.taken) continue;
      ct.mesh.visible = ct.pos.distanceToSquared(camPos) < 120 * 120;
      if (ct.mesh.visible) {
        ct.mesh.rotation.y = time * 1.6;
        ct.mesh.position.y = ct.pos.y + Math.sin(time * 3 + ct.id) * 0.08;
      }
    }
    for (const d of this.airdrops) {
      if (d.state === "falling") {
        d.pos.y += d.vy * dt;
        d.mesh.rotation.y += dt * 0.35;
        const gy = Math.max(0.2, terrainHeight(d.pos.x, d.pos.z));
        if (d.pos.y <= gy) {
          d.pos.y = gy;
          d.state = "landed";
          d.chute.visible = false;
        }
      }
    }
    if (this.reconRing.visible) {
      this.reconRing.rotation.y = time * 0.5;
    }
  }
}
