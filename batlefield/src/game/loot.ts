// ============================================================
// LOOT — ground items, rarity beams, supply drops
// ============================================================
import * as THREE from "three";
import { World, terrainHeight } from "./world";
import { LootSpec, Rarity, RARITY_COLORS, WeaponInstance } from "./types";
import { WEAPONS, LOOT_WEAPON_POOL, ATTACH_POOL, ATTACHMENTS, AMMO_STACK, CALIBER_NAMES } from "./weaponsData";
import { weightedPick, clamp } from "./utils";
import { SpatialHash } from "./spatial";

let lootId = 1;

export interface LootEntity {
  id: number;
  spec: LootSpec;
  pos: THREE.Vector3;
  mesh: THREE.Group;
  label: string;
  color: string;
  taken: boolean;
  bob: number;
  isCrateLoot?: boolean;
}

export interface SupplyCrate {
  pos: THREE.Vector3;
  mesh: THREE.Group;
  chute: THREE.Mesh;
  state: "falling" | "landed" | "looted";
  vy: number;
}

const RARITY_TABLE: Record<number, [Rarity, number][]> = {
  1: [["common", 52], ["uncommon", 31], ["rare", 13], ["epic", 4], ["legendary", 0]],
  2: [["common", 28], ["uncommon", 35], ["rare", 23], ["epic", 11], ["legendary", 3]],
  3: [["common", 0], ["uncommon", 24], ["rare", 39], ["epic", 26], ["legendary", 11]],
};

const boxGeo = new THREE.BoxGeometry(1, 1, 1);
const beamGeo = new THREE.CylinderGeometry(0.09, 0.13, 1.7, 8, 1, true);
const beamMatCache = new Map<string, THREE.MeshBasicMaterial>();
function beamMatFor(color: string): THREE.MeshBasicMaterial {
  let m = beamMatCache.get(color);
  if (!m) {
    m = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    beamMatCache.set(color, m);
  }
  return m;
}

function makeItemMesh(spec: LootSpec, color: string): THREE.Group {
  const g = new THREE.Group();
  const c = new THREE.Color(color);
  const dark = new THREE.MeshStandardMaterial({ color: 0x24262a, roughness: 0.6, metalness: 0.4 });
  const glow = new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.9, roughness: 0.5 });
  let body: THREE.Mesh;
  switch (spec.kind) {
    case "weapon": {
      const def = WEAPONS[spec.weapon!.defId];
      const len = def.cls === "sniper" || def.cls === "dmr" ? 0.95 : def.cls === "pistol" ? 0.35 : 0.7;
      body = new THREE.Mesh(boxGeo, dark);
      body.scale.set(0.09, 0.12, len);
      const accent = new THREE.Mesh(boxGeo, glow);
      accent.scale.set(0.1, 0.03, len * 0.5);
      accent.position.y = 0.07;
      g.add(accent);
      break;
    }
    case "ammo":
      body = new THREE.Mesh(boxGeo, new THREE.MeshStandardMaterial({ color: 0x5c6e3c, roughness: 0.7 }));
      body.scale.set(0.22, 0.14, 0.16);
      break;
    case "plate":
      body = new THREE.Mesh(boxGeo, new THREE.MeshStandardMaterial({ color: 0x7080a0, roughness: 0.4, metalness: 0.6 }));
      body.scale.set(0.26, 0.32, 0.06);
      break;
    case "bandage":
      body = new THREE.Mesh(boxGeo, new THREE.MeshStandardMaterial({ color: 0xd8d2c4, roughness: 0.9 }));
      body.scale.set(0.2, 0.12, 0.2);
      break;
    case "medkit": {
      body = new THREE.Mesh(boxGeo, new THREE.MeshStandardMaterial({ color: 0xcfd4d8, roughness: 0.6 }));
      body.scale.set(0.3, 0.18, 0.24);
      const cross = new THREE.Mesh(boxGeo, new THREE.MeshStandardMaterial({ color: 0xd43a2e, emissive: 0xd43a2e, emissiveIntensity: 0.4 }));
      cross.scale.set(0.2, 0.05, 0.06);
      cross.position.y = 0.1;
      g.add(cross);
      break;
    }
    case "grenade":
      body = new THREE.Mesh(boxGeo, new THREE.MeshStandardMaterial({ color: 0x3a4a32, roughness: 0.5, metalness: 0.3 }));
      body.scale.set(0.12, 0.18, 0.12);
      break;
    case "attachment":
      body = new THREE.Mesh(boxGeo, glow);
      body.scale.set(0.16, 0.12, 0.16);
      break;
  }
  body.position.y = 0.12;
  body.castShadow = false;
  g.add(body);
  // rarity beam
  const beam = new THREE.Mesh(beamGeo, beamMatFor(color));
  beam.position.y = 0.85;
  g.add(beam);
  return g;
}

export function lootLabel(spec: LootSpec): string {
  switch (spec.kind) {
    case "weapon": return WEAPONS[spec.weapon!.defId].name;
    case "ammo": return `${spec.amount}× ${CALIBER_NAMES[spec.caliber!]}`;
    case "plate": return "ARMOR PLATE";
    case "bandage": return "BANDAGE";
    case "medkit": return "MEDKIT";
    case "grenade": return "FRAG GRENADE";
    case "attachment": return ATTACHMENTS[spec.attachmentId!].name;
  }
}

export function lootColor(spec: LootSpec): string {
  if (spec.kind === "weapon") return RARITY_COLORS[spec.weapon!.rarity];
  if (spec.kind === "attachment") return RARITY_COLORS.rare;
  if (spec.kind === "plate") return "#7d94c8";
  if (spec.kind === "medkit" || spec.kind === "bandage") return "#e8e3d8";
  if (spec.kind === "grenade") return "#8aa86a";
  return "#c8b25a";
}

export class LootManager {
  scene: THREE.Scene;
  items: LootEntity[] = [];
  crates: SupplyCrate[] = [];
  private grp = new THREE.Group();
  /**
   * Broadphase over ground items.
   *
   * `findNearest` used to walk every item in the world, and it is called by the
   * HUD, the interact key *and* every bot's think step — with ~900 items that
   * was the single hottest proximity query in the game (task 3.3).
   */
  readonly index = new SpatialHash<LootEntity>((it) => it.pos, 8);
  /** Reused result buffers so the per-frame HUD query allocates nothing. */
  private readonly nearScratch: LootEntity[] = [];
  /** Items whose mesh is currently visible (drives the animation pass). */
  private readonly visibleScratch: LootEntity[] = [];

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    scene.add(this.grp);
  }

  clear() {
    for (const it of this.items) this.grp.remove(it.mesh);
    for (const c of this.crates) this.grp.remove(c.mesh);
    this.items = [];
    this.crates = [];
    this.index.clear();
  }

  rollWeapon(rng: () => number, tier: number): WeaponInstance {
    const id = weightedPick(rng, LOOT_WEAPON_POOL.map((p) => [p.id, p.w] as [string, number]));
    const rarity = weightedPick(rng, RARITY_TABLE[tier]);
    // higher rarity comes with pre-installed attachments
    const attachments: WeaponInstance["attachments"] = {};
    const slots = ["optic", "muzzle", "mag", "under"] as const;
    const ri = ["common", "uncommon", "rare", "epic", "legendary"].indexOf(rarity);
    const numAtt = [0, 1, 1, 2, 3][ri];
    const pool = [...ATTACH_POOL];
    for (let i = 0; i < numAtt && pool.length; i++) {
      const pick = pool.splice(Math.floor(rng() * pool.length), 1)[0];
      const slot = ATTACHMENTS[pick].slot;
      if (!attachments[slot]) attachments[slot] = pick;
      void slots;
    }
    return { defId: id, rarity, attachments, magAmmo: WEAPONS[id].magSize };
  }

  rollItem(rng: () => number, tier: number): LootSpec {
    const kind = weightedPick(rng, [
      ["weapon", 34], ["ammo", 22], ["plate", 12], ["bandage", 10],
      ["medkit", 5], ["grenade", 8], ["attachment", 9],
    ] as [LootSpec["kind"], number][]);
    switch (kind) {
      case "weapon":
        return { kind, weapon: this.rollWeapon(rng, tier) };
      case "ammo": {
        const cal = weightedPick(rng, [["9mm", 25], ["556", 30], ["762", 25], ["12g", 12], ["338", 8]] as [LootSpec["caliber"] & string, number][]);
        return { kind, caliber: cal, amount: AMMO_STACK[cal] };
      }
      case "plate": return { kind, amount: 1 };
      case "bandage": return { kind, amount: 1 };
      case "medkit": return { kind, amount: 1 };
      case "grenade": return { kind, amount: 1 };
      case "attachment": {
        const id = ATTACH_POOL[Math.floor(rng() * ATTACH_POOL.length)];
        return { kind, attachmentId: id };
      }
    }
  }

  spawnAll(world: World, rng: () => number) {
    this.clear();
    for (const sp of world.lootSpawns) {
      if (rng() < 0.12) continue; // some spawns empty
      const spec = this.rollItem(rng, sp.tier);
      this.drop(spec, sp.x, sp.y, sp.z);
    }
  }

  drop(spec: LootSpec, x: number, y: number, z: number): LootEntity {
    const color = lootColor(spec);
    const mesh = makeItemMesh(spec, color);
    mesh.position.set(x, y, z);
    this.grp.add(mesh);
    const ent: LootEntity = {
      id: lootId++, spec, pos: new THREE.Vector3(x, y, z), mesh,
      label: lootLabel(spec), color, taken: false, bob: Math.random() * Math.PI * 2,
    };
    this.items.push(ent);
    this.index.insert(ent);
    return ent;
  }

  /**
   * Closest non-taken item within `range` (metres, 3-D).
   *
   * The hash narrows the candidates on the XZ plane and the exact 3-D distance
   * is still applied, so an item two floors below the player is never offered.
   */
  findNearest(pos: THREE.Vector3, range: number): LootEntity | null {
    if (!(range > 0)) return null;
    const candidates = this.index.queryRadius(pos.x, pos.z, range, this.nearScratch);
    let best: LootEntity | null = null;
    let bestD = range;
    for (const it of candidates) {
      if (it.taken) continue;
      const d = it.pos.distanceTo(pos);
      if (d < bestD) { bestD = d; best = it; }
    }
    return best;
  }

  findCrate(pos: THREE.Vector3, range: number): SupplyCrate | null {
    for (const c of this.crates) {
      if (c.state !== "landed") continue;
      if (c.pos.distanceTo(pos) < range) return c;
    }
    return null;
  }

  take(it: LootEntity) {
    it.taken = true;
    this.grp.remove(it.mesh);
    this.index.remove(it);
  }

  spawnSupplyCrate(x: number, z: number, fromY = 160): SupplyCrate {
    const mesh = new THREE.Group();
    const orange = new THREE.MeshStandardMaterial({ color: 0xc8641e, roughness: 0.6, metalness: 0.3 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x2a2c30, roughness: 0.7 });
    const body = new THREE.Mesh(boxGeo, orange);
    body.scale.set(1.5, 1.2, 1.5);
    body.position.y = 0.6;
    body.castShadow = true;
    mesh.add(body);
    const lid = new THREE.Mesh(boxGeo, dark);
    lid.scale.set(1.6, 0.15, 1.6);
    lid.position.y = 1.25;
    mesh.add(lid);
    const chuteGeo = new THREE.ConeGeometry(2.6, 2.2, 8, 1, true);
    const chute = new THREE.Mesh(chuteGeo, new THREE.MeshStandardMaterial({
      color: 0xd84a2a, side: THREE.DoubleSide, roughness: 0.9,
    }));
    chute.position.y = 4.4;
    mesh.add(chute);
    mesh.position.set(x, fromY, z);
    this.grp.add(mesh);
    const crate: SupplyCrate = {
      pos: mesh.position, mesh, chute, state: "falling", vy: -9,
    };
    this.crates.push(crate);
    return crate;
  }

  lootCrateContents(c: SupplyCrate): { weapon: WeaponInstance } {
    c.state = "looted";
    (c.mesh.children[0] as THREE.Mesh).rotation.z = 0.2;
    c.mesh.position.y += 0.02;
    const rng = Math.random;
    const id = rng() < 0.65 ? "acrx" : "awm";
    const weapon: WeaponInstance = {
      defId: id,
      rarity: "legendary",
      attachments: { optic: rng() < 0.5 ? "scope4x" : "holo2x", muzzle: "suppressor", mag: "extmag" },
      magAmmo: WEAPONS[id].magSize,
    };
    return { weapon };
  }

  update(dt: number, camPos?: THREE.Vector3) {
    const visDist2 = 80 * 80;
    if (!camPos) {
      for (const it of this.items) {
        if (it.taken) continue;
        it.bob += dt * 2;
        it.mesh.position.y = it.pos.y + Math.sin(it.bob) * 0.05 + 0.05;
        it.mesh.rotation.y += dt * 0.8;
      }
      return this.updateCrates(dt);
    }
    // Only items near the camera can be seen, so only those are animated. The
    // hash answers that in one pass instead of projecting every item on screen.
    const visible = this.index.queryRadius(camPos.x, camPos.z, 80, this.visibleScratch);
    for (const it of visible) {
      if (it.pos.distanceToSquared(camPos) >= visDist2) continue;
      if (!it.mesh.visible) it.mesh.visible = true;
      it.bob += dt * 2;
      it.mesh.position.y = it.pos.y + Math.sin(it.bob) * 0.05 + 0.05;
      it.mesh.rotation.y += dt * 0.8;
    }
    // Items that just left the radius are hidden once (a cheap flag compare).
    for (const it of this.items) {
      if (it.taken || !it.mesh.visible) continue;
      if (it.pos.distanceToSquared(camPos) >= visDist2) it.mesh.visible = false;
    }
    this.updateCrates(dt);
  }

  /** Supply-drop descent; kept separate so `update` stays readable. */
  private updateCrates(dt: number) {
    for (const c of this.crates) {
      if (c.state === "falling") {
        c.vy = Math.max(c.vy - dt * 2, -11);
        c.pos.y += c.vy * dt;
        c.mesh.rotation.y += dt * 0.4;
        const ground = terrainHeight(c.pos.x, c.pos.z);
        if (c.pos.y <= ground + 0.05) {
          c.pos.y = ground + 0.05;
          c.state = "landed";
          c.chute.visible = false;
          c.mesh.rotation.set(0, c.mesh.rotation.y, 0);
        }
      }
    }
  }

  activeCrates(): SupplyCrate[] {
    return this.crates.filter((c) => c.state === "landed");
  }
}
