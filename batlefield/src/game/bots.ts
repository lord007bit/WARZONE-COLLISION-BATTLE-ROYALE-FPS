// ============================================================
// BOTS — AI combatants: loot, rotate, engage, flee, revive
// ============================================================
import * as THREE from "three";
import { terrainHeight } from "./world";
import { WeaponInstance } from "./types";
import { WEAPONS } from "./weaponsData";
import { clamp, damp, angleDamp, pick, mulberry32 } from "./utils";
import { LootEntity } from "./loot";
import { SpatialHash } from "./spatial";

/**
 * The slice of the world the AI needs.
 *
 * Structural, like `PlayerWorld`: `World` satisfies it and the head-less
 * benchmark/soak pass a stub, which is how 60-bot tick cost can be measured
 * without a renderer.
 */
export interface BotWorld {
  groundHeight(x: number, z: number, footY: number, step?: number): number;
}

/**
 * AI update decimation (task 3.3).
 *
 * Nearby and *engaged* bots run every frame — that is where the player can see
 * and feel them. Distant ones are stepped less often with the accumulated `dt`,
 * so their motion, the zone clock and engagement pacing stay wall-clock exact;
 * only the resolution of their pathing changes.
 */
export const BOT_LOD = {
  /** Closer than this: every frame. */
  nearDistance: 150,
  /** Closer than this: 10 Hz. Beyond it: 5 Hz. */
  midDistance: 320,
  /** Seconds between updates for mid-range bots. */
  midInterval: 0.1,
  /** Seconds between updates for far bots. */
  farInterval: 0.2,
} as const;

export type Difficulty = 0 | 1 | 2; // recruit | regular | veteran
export type BotState =
  | "drop" | "loot" | "rotate" | "engage" | "flee" | "heal"
  | "revive" | "follow" | "downed" | "dead";

export interface TargetInfo {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  isPlayer: boolean;
  bot?: Bot;
  dist: number;
}

export interface BotHooks {
  resolveShot(bot: Bot, dir: THREE.Vector3): void;
  footstep(pos: THREE.Vector3): void;
}

export interface BotSensors {
  acquire(bot: Bot): TargetInfo | null;
  zone(): { x: number; z: number; r: number; active: boolean };
  nearestLoot(pos: THREE.Vector3, range: number): LootEntity | null;
  takeLoot(it: LootEntity): void;
  playerDowned(): boolean;
  playerPos(): THREE.Vector3;
  finishRevivePlayer(): void;
}

const SKILL = [
  { aimErr: 0.10, reaction: 0.85, spot: 95, burst: 3, dmgMult: 0.55, name: "RECRUIT" },
  { aimErr: 0.058, reaction: 0.5, spot: 135, burst: 5, dmgMult: 0.8, name: "REGULAR" },
  { aimErr: 0.034, reaction: 0.3, spot: 175, burst: 7, dmgMult: 1.0, name: "VETERAN" },
];

export const BOT_NAMES = [
  "VIPER", "JACKAL", "HAVOC", "GHOST", "TALON", "REAPER", "FROST", "BLAZE",
  "COBRA", "SABER", "ONYX", "PISTON", "RANGER", "DIESEL", "WARDEN", "KODIAK",
  "MIRAGE", "BANDIT", "TUNDRA", "VECTOR", "RAPTOR", "SABLE", "HORNET", "FLINT",
  "GRIM", "ATLAS", "NOMAD", "PYRO", "SPECTER", "BULL", "COMET", "DRIFTER",
  "FALCON", "GUNNER", "HOUND", "IRONS", "JESTER", "KESTREL", "LYNX", "MAMBA",
  "NITRO", "OSPREY", "PANTHER", "QUAKE", "RIDGE", "STORM", "TITAN", "UMBER",
  "VULTURE", "WOLF", "YETI", "ZERO", "ASHES", "BRICK", "CIPHER", "DAGGER",
  "ECHO", "FOXTROT", "GRIZZLY", "HAMMER", "ICE",
];

let botIdCounter = 1;

const camoColors = [0x4a5340, 0x5b5a48, 0x3e4438, 0x55504a, 0x46503e, 0x6b6250];

export interface SoldierParts {
  group: THREE.Group;
  body: THREE.Mesh;
  head: THREE.Mesh;
  legL: THREE.Mesh;
  legR: THREE.Mesh;
  gun: THREE.Mesh;
  chute: THREE.Mesh;
  armband: THREE.Mesh;
}

export function makeSoldier(friendly: boolean, rng: () => number): SoldierParts {
  const group = new THREE.Group();
  const camo = new THREE.MeshStandardMaterial({ color: pick(rng, camoColors), roughness: 0.95 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x22252a, roughness: 0.8 });
  const skin = new THREE.MeshStandardMaterial({ color: 0x8a6f56, roughness: 0.9 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.58, 0.26), camo);
  body.position.y = 1.05;
  body.castShadow = true;
  group.add(body);
  // vest
  const vest = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.4, 0.3), dark);
  vest.position.y = 1.05;
  group.add(vest);
  // backpack
  const pack = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.42, 0.16), camo);
  pack.position.set(0, 1.08, 0.22);
  group.add(pack);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.24, 0.24), skin);
  head.position.y = 1.5;
  group.add(head);
  const helmet = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.14, 0.28), dark);
  helmet.position.y = 1.58;
  group.add(helmet);
  const legL = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.75, 0.2), dark);
  legL.geometry.translate(0, -0.375, 0);
  legL.position.set(-0.13, 0.76, 0);
  group.add(legL);
  const legR = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.75, 0.2), dark);
  legR.geometry.translate(0, -0.375, 0);
  legR.position.set(0.13, 0.76, 0);
  group.add(legR);
  // arms holding gun
  const armMat = camo;
  const armL = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.4, 0.11), armMat);
  armL.position.set(-0.28, 1.12, -0.14);
  armL.rotation.x = -1.1;
  group.add(armL);
  const armR = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.4, 0.11), armMat);
  armR.position.set(0.28, 1.12, -0.12);
  armR.rotation.x = -1.2;
  group.add(armR);
  const gun = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.12, 0.72), dark);
  gun.position.set(0.1, 1.14, -0.42);
  group.add(gun);
  // team armband
  const armband = new THREE.Mesh(
    new THREE.BoxGeometry(0.13, 0.1, 0.13),
    new THREE.MeshStandardMaterial({
      color: friendly ? 0x35e05a : 0xd8d8d8,
      emissive: friendly ? 0x1cff55 : 0x000000,
      emissiveIntensity: friendly ? 0.9 : 0,
    })
  );
  armband.position.set(0.32, 1.25, 0);
  group.add(armband);
  // parachute canopy
  const chute = new THREE.Mesh(
    new THREE.ConeGeometry(1.9, 1.6, 8, 1, true),
    new THREE.MeshStandardMaterial({ color: friendly ? 0x2f8a44 : 0xb04030, side: THREE.DoubleSide, roughness: 0.9 })
  );
  chute.position.y = 4.2;
  chute.visible = false;
  group.add(chute);
  return { group, body, head, legL, legR, gun, chute, armband };
}

export class Bot {
  id = botIdCounter++;
  name: string;
  team: number;
  difficulty: Difficulty;
  friendly: boolean;
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  yaw = 0;
  targetYaw = 0;
  hp = 100;
  armor = 0;
  alive = true;
  downed = false;
  bleedout = 0;
  weapon: WeaponInstance;
  state: BotState = "drop";
  stateT = 0;
  destination = new THREE.Vector3();
  lootTarget: LootEntity | null = null;
  target: TargetInfo | null = null;
  lastSeenPos = new THREE.Vector3();
  lastSeenT = 0;
  reactT = 0;
  fireT = 0;
  burstLeft = 0;
  reloadT = 0;
  healT = 0;
  reviveT = 0;
  reviveTarget: Bot | "player" | null = null;
  thinkT = 0;
  /** Accumulated time waiting for this bot's next (possibly decimated) tick. */
  lodAcc = 0;
  stuckT = 0;
  lastPos = new THREE.Vector3();
  /**
   * Reused temporaries for the think/move step (task 3.3).
   *
   * `update()` runs for every bot every frame — 60 bots × 60 Hz. Allocating a
   * handful of `Vector3`s inside it produced ~10 k short-lived objects per
   * second, which is exactly the kind of garbage that shows up as a hitch every
   * time the collector runs. The three scratch vectors belong to the bot, so a
   * nested call can never alias another bot's maths.
   */
  private readonly scratchA = new THREE.Vector3();
  private readonly scratchB = new THREE.Vector3();
  private readonly scratchC = new THREE.Vector3();
  /** Aim solve temporaries (`combatFire`). */
  private readonly aimPoint = new THREE.Vector3();
  avoidDir = 1;
  walkPhase = 0;
  chuteOpen = false;
  landedAt = 0;
  strafeDir = 1;
  strafeT = 0;
  parts: SoldierParts;
  kills = 0;
  magAmmo: number;
  everDowned = false;
  deathProcessed = false;

  constructor(name: string, team: number, difficulty: Difficulty, friendly: boolean, rng: () => number) {
    this.name = name;
    this.team = team;
    this.difficulty = difficulty;
    this.friendly = friendly;
    const pool = difficulty === 2
      ? ["m4", "ak", "svd", "awm", "acrx"]
      : difficulty === 1
        ? ["m4", "ak", "vector", "m870", "svd", "m249"]
        : ["vector", "m870", "p9", "ak"];
    const defId = pool[Math.floor(rng() * pool.length)];
    const rarities = (["common", "uncommon", "rare"] as const);
    this.weapon = {
      defId,
      rarity: rarities[Math.min(difficulty, 2)] ?? "common",
      attachments: difficulty >= 1 && rng() < 0.5 ? { muzzle: "suppressor" } : {},
      magAmmo: WEAPONS[defId].magSize,
    };
    this.magAmmo = this.weapon.magAmmo;
    this.armor = difficulty * 25;
    this.parts = makeSoldier(friendly, rng);
  }

  get skill() { return SKILL[this.difficulty]; }
  get def() { return WEAPONS[this.weapon.defId]; }
  get eyePos(): THREE.Vector3 { return new THREE.Vector3(this.pos.x, this.pos.y + 1.55, this.pos.z); }

  takeDamage(dmg: number): { died: boolean; armorBroke: boolean } {
    if (!this.alive || this.downed) {
      // damage to downed bot accelerates bleedout
      if (this.downed) {
        this.hp -= dmg;
        if (this.hp <= 0) return { died: true, armorBroke: false };
      }
      return { died: false, armorBroke: false };
    }
    let remaining = dmg;
    let broke = false;
    if (this.armor > 0) {
      const absorbed = Math.min(this.armor, remaining * 0.6);
      this.armor -= absorbed;
      remaining -= absorbed;
      if (this.armor <= 0) { this.armor = 0; broke = true; }
    }
    this.hp -= remaining;
    if (this.hp <= 0) return { died: true, armorBroke: broke };
    return { died: false, armorBroke: broke };
  }

  update(
    dt: number,
    world: BotWorld,
    hooks: BotHooks,
    sensors: BotSensors,
    squadmates: Bot[],
    time: number
  ) {
    if (!this.alive) return;
    this.stateT += dt;

    // ---------- downed ----------
    if (this.downed) {
      this.bleedout -= dt;
      this.parts.group.rotation.x = -Math.PI / 2.2;
      this.parts.group.position.y = 0.4;
      if (this.bleedout <= 0 || this.hp <= 0) {
        this.alive = false;
        this.state = "dead";
      }
      return;
    }

    // ---------- parachute descent ----------
    if (this.state === "drop") {
      if (!this.chuteOpen && this.pos.y < 130) {
        this.chuteOpen = true;
        this.parts.chute.visible = true;
      }
      const targetVy = this.chuteOpen ? -7.5 : -38;
      this.vel.y = damp(this.vel.y, targetVy, 2.2, dt);
      // drift toward destination
      const dx = this.destination.x - this.pos.x;
      const dz = this.destination.z - this.pos.z;
      const d = Math.hypot(dx, dz);
      const sp = this.chuteOpen ? 7 : 16;
      this.pos.x += (dx / (d || 1)) * sp * dt;
      this.pos.z += (dz / (d || 1)) * sp * dt;
      this.pos.y += this.vel.y * dt;
      const g = terrainHeight(this.pos.x, this.pos.z);
      if (this.pos.y <= g + 0.05) {
        this.pos.y = g + 0.05;
        this.state = "loot";
        this.parts.chute.visible = false;
        this.landedAt = time;
      }
      this.syncMesh(dt, 0);
      return;
    }

    // ---------- think (staggered, distance-scaled) ----------
    this.thinkT -= dt;
    if (this.thinkT <= 0) {
      const pd = this.pos.distanceTo(sensors.playerPos());
      this.thinkT = pd < 160 ? 0.16 + Math.random() * 0.1 : pd < 320 ? 0.4 + Math.random() * 0.2 : 0.85 + Math.random() * 0.4;
      this.think(world, sensors, squadmates, time);
    }

    // ---------- act on state ----------
    let moveSpeed = 0;
    let moveTarget: THREE.Vector3 | null = null;

    switch (this.state) {
      case "loot": {
        if (this.lootTarget && !this.lootTarget.taken) {
          moveTarget = this.lootTarget.pos;
          moveSpeed = 4.6;
          if (this.pos.distanceTo(this.lootTarget.pos) < 1.6) {
            sensors.takeLoot(this.lootTarget);
            this.upgradeFromLoot(this.lootTarget);
            this.lootTarget = null;
          }
        } else {
          this.lootTarget = null;
          this.state = "rotate";
        }
        break;
      }
      case "rotate": {
        moveTarget = this.destination;
        moveSpeed = 5.4;
        if (this.pos.distanceTo(this.destination) < 6) this.state = "loot";
        break;
      }
      case "follow": {
        const pp = sensors.playerPos();
        const d = this.pos.distanceTo(pp);
        if (d > 14) { moveTarget = pp; moveSpeed = d > 30 ? 5.6 : 4.6; }
        else this.state = "rotate";
        break;
      }
      case "engage": {
        if (this.target) {
          const t = this.target;
          this.targetYaw = Math.atan2(t.pos.x - this.pos.x, t.pos.z - this.pos.z) + Math.PI;
          // strafe
          this.strafeT -= dt;
          if (this.strafeT <= 0) {
            this.strafeDir = Math.random() < 0.5 ? -1 : 1;
            this.strafeT = 0.5 + Math.random() * 0.9;
          }
          moveSpeed = t.dist > 40 ? 4.8 : 2.6;
          const away = t.dist < 12 ? -1 : t.dist > 60 && this.def.cls !== "sniper" ? 1 : 0;
          // compose move dir: strafe perpendicular + approach/back
          const toT = this.scratchA.subVectors(t.pos, this.pos).normalize();
          const perp = this.scratchB.set(-toT.z, 0, toT.x).multiplyScalar(this.strafeDir);
          const mv = this.scratchC.copy(perp).addScaledVector(toT, away * 0.9);
          this.destination.copy(this.pos).addScaledVector(mv, 6);
          moveTarget = this.destination;
          this.combatFire(dt, hooks);
        } else {
          this.state = "rotate";
        }
        break;
      }
      case "flee": {
        moveTarget = this.destination;
        moveSpeed = 5.6;
        if (this.stateT > 2.2) { this.state = "heal"; this.healT = 2.6; }
        break;
      }
      case "heal": {
        this.healT -= dt;
        if (this.healT <= 0) {
          this.hp = Math.min(this.hp + 55, 100);
          this.armor = Math.min(this.armor + 50, 150);
          this.state = "rotate";
        }
        break;
      }
      case "revive": {
        if (this.reviveTarget === "player") {
          const pp = sensors.playerPos();
          if (this.pos.distanceTo(pp) < 2.4) {
            this.reviveT += dt;
            if (this.reviveT > 3.5) {
              sensors.finishRevivePlayer();
              this.reviveTarget = null;
              this.reviveT = 0;
              this.state = "follow";
            }
          } else {
            moveTarget = pp;
            moveSpeed = 5.6;
            this.reviveT = Math.max(0, this.reviveT - dt);
          }
        } else if (this.reviveTarget && this.reviveTarget.downed) {
          const tp = this.reviveTarget.pos;
          if (this.pos.distanceTo(tp) < 2.2) {
            this.reviveT += dt;
            if (this.reviveT > 3.5) {
              const b = this.reviveTarget;
              b.downed = false;
              b.hp = 60;
              b.bleedout = 0;
              b.parts.group.rotation.x = 0;
              b.state = "rotate";
              this.reviveTarget = null;
              this.reviveT = 0;
              this.state = this.friendly ? "follow" : "rotate";
            }
          } else {
            moveTarget = tp;
            moveSpeed = 5.6;
            this.reviveT = Math.max(0, this.reviveT - dt);
          }
        } else {
          this.reviveTarget = null;
          this.state = this.friendly ? "follow" : "rotate";
        }
        break;
      }
      default:
        this.state = "rotate";
    }

    // ---------- movement ----------
    if (moveTarget && moveSpeed > 0) {
      const dx = moveTarget.x - this.pos.x;
      const dz = moveTarget.z - this.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.5) {
        const dirX = dx / d;
        const dirZ = dz / d;
        // obstacle check
        const aheadX = this.pos.x + dirX * 1.4;
        const aheadZ = this.pos.z + dirZ * 1.4;
        const gHere = terrainHeight(this.pos.x, this.pos.z);
        const gAhead = world.groundHeight(aheadX, aheadZ, this.pos.y + 0.6, 0.6);
        let mx = dirX;
        let mz = dirZ;
        if (gAhead > this.pos.y + 0.6) {
          // blocked — steer around
          mx = dirX * 0.3 + -dirZ * this.avoidDir;
          mz = dirZ * 0.3 + dirX * this.avoidDir;
          const l = Math.hypot(mx, mz);
          mx /= l; mz /= l;
          this.stuckT += dt;
          if (this.stuckT > 1.2) { this.avoidDir *= -1; this.stuckT = 0; }
        }
        const surf = gHere < 0.3 ? 0.55 : 1;
        this.pos.x += mx * moveSpeed * surf * dt;
        this.pos.z += mz * moveSpeed * surf * dt;
        this.pos.x = clamp(this.pos.x, -600, 600);
        this.pos.z = clamp(this.pos.z, -600, 600);
        if (this.state !== "engage") this.targetYaw = Math.atan2(mx, mz) + Math.PI;
        this.walkPhase += dt * moveSpeed * 1.7;
        if (Math.random() < dt * moveSpeed * 0.4) hooks.footstep(this.pos);
      }
      this.pos.y = world.groundHeight(this.pos.x, this.pos.z, this.pos.y + 0.7, 0.7);
    } else {
      this.pos.y = world.groundHeight(this.pos.x, this.pos.z, this.pos.y + 0.7, 0.7);
    }

    this.syncMesh(dt, moveSpeed);
  }

  private think(world: BotWorld, sensors: BotSensors, squadmates: Bot[], time: number) {
    // 1. target acquisition
    const t = sensors.acquire(this);
    if (t) {
      const isNew = !this.target;
      this.target = t;
      this.lastSeenPos.copy(t.pos);
      this.lastSeenT = time;
      if (isNew) this.reactT = this.skill.reaction * (0.7 + Math.random() * 0.6);
      // flee logic
      if (this.hp < 34 && Math.random() < 0.5 && this.state !== "flee" && this.state !== "heal") {
        this.state = "flee";
        this.stateT = 0;
        const away = this.scratchA.subVectors(this.pos, t.pos).normalize();
        this.destination.copy(this.pos).addScaledVector(away, 40);
        return;
      }
      if (this.state !== "engage" && this.state !== "revive") {
        this.state = "engage";
        this.stateT = 0;
      }
    } else if (this.target) {
      if (time - this.lastSeenT > 3.5) {
        // hunt last seen
        this.target = null;
        if (this.state === "engage") {
          this.state = "rotate";
          this.destination.copy(this.lastSeenPos);
        }
      } else if (this.state === "engage") {
        // move toward last seen
        this.destination.copy(this.lastSeenPos);
      }
    }

    // friendly squad behavior
    if (this.friendly) {
      if (sensors.playerDowned() && this.state !== "revive" && this.state !== "engage") {
        this.reviveTarget = "player";
        this.reviveT = 0;
        this.state = "revive";
        return;
      }
      const downedMate = squadmates.find((b) => b.downed && b.alive);
      if (downedMate && this.state !== "revive" && this.state !== "engage") {
        this.reviveTarget = downedMate;
        this.reviveT = 0;
        this.state = "revive";
        return;
      }
      if (this.state === "loot" || this.state === "rotate") {
        // follow player loosely after initial loot phase (12s)
        if (time - this.landedAt > 14) this.state = "follow";
      }
    } else {
      // enemy squads revive each other
      const downedMate = squadmates.find((b) => b.downed && b.alive && b.pos.distanceTo(this.pos) < 60);
      if (downedMate && this.state !== "revive" && this.state !== "engage" && Math.random() < 0.6) {
        this.reviveTarget = downedMate;
        this.reviveT = 0;
        this.state = "revive";
        return;
      }
    }

    // zone pressure
    const zone = sensors.zone();
    if (zone.active) {
      const d = Math.hypot(this.pos.x - zone.x, this.pos.z - zone.z);
      if (d > zone.r - 12 && this.state !== "engage" && this.state !== "revive") {
        this.state = "rotate";
        // pick point inside zone
        const ang = Math.random() * Math.PI * 2;
        const rr = Math.random() * zone.r * 0.6;
        this.destination.set(zone.x + Math.cos(ang) * rr, 0, zone.z + Math.sin(ang) * rr);
        return;
      }
    }

    // loot seeking
    if (this.state === "loot" || this.state === "rotate" || this.state === "follow") {
      if (this.state === "follow" && sensors.playerPos().distanceTo(this.pos) > 26) return;
      if (!this.lootTarget || this.lootTarget.taken) {
        const wantRange = this.state === "follow" ? 22 : 55;
        const it = sensors.nearestLoot(this.pos, wantRange);
        if (it && this.wantsLoot(it)) {
          this.lootTarget = it;
          this.state = "loot";
        } else if (this.state === "loot") {
          this.state = this.friendly ? "follow" : "rotate";
          if (this.state === "rotate" && this.pos.distanceTo(this.destination) < 8) {
            this.pickDestination(sensors);
          }
        }
      }
    }
    if (this.state === "rotate" && this.pos.distanceTo(this.destination) < 6) {
      this.pickDestination(sensors);
    }
  }

  private pickDestination(sensors: BotSensors) {
    const zone = sensors.zone();
    const cx = zone.active ? zone.x : 0;
    const cz = zone.active ? zone.z : 0;
    const cr = zone.active ? zone.r : 500;
    const ang = Math.random() * Math.PI * 2;
    const rr = Math.sqrt(Math.random()) * cr * 0.85;
    this.destination.set(cx + Math.cos(ang) * rr, 0, cz + Math.sin(ang) * rr);
  }

  private wantsLoot(it: LootEntity): boolean {
    const s = it.spec;
    if (s.kind === "weapon") {
      const myTier = WEAPONS[this.weapon.defId].cls;
      const newDef = WEAPONS[s.weapon!.defId];
      // upgrade if new weapon class is "better" or higher rarity
      const clsRank = (c: string) => ({ pistol: 0, smg: 1, shotgun: 1, ar: 2, lmg: 2, dmr: 3, sniper: 3 }[c] ?? 1);
      const rarRank = (r: string) => ["common", "uncommon", "rare", "epic", "legendary"].indexOf(r);
      return (
        clsRank(newDef.cls) > clsRank(myTier) ||
        (newDef.cls === myTier && rarRank(s.weapon!.rarity) > rarRank(this.weapon.rarity))
      );
    }
    return ["plate", "medkit", "bandage", "ammo", "attachment"].includes(s.kind);
  }

  private upgradeFromLoot(it: LootEntity) {
    const s = it.spec;
    if (s.kind === "weapon") {
      this.weapon = s.weapon!;
      this.magAmmo = this.weapon.magAmmo;
    } else if (s.kind === "plate") {
      this.armor = Math.min(this.armor + 50, 150);
    } else if (s.kind === "medkit" || s.kind === "bandage") {
      this.hp = Math.min(this.hp + 25, 100);
    }
  }

  private combatFire(dt: number, hooks: BotHooks) {
    if (!this.target) return;
    if (this.reactT > 0) { this.reactT -= dt; return; }
    if (this.reloadT > 0) {
      this.reloadT -= dt;
      if (this.reloadT <= 0) this.magAmmo = this.def.magSize;
      return;
    }
    if (this.magAmmo <= 0) {
      this.reloadT = this.def.reloadTime * 1.3;
      return;
    }
    this.fireT -= dt;
    if (this.fireT <= 0) {
      if (this.burstLeft <= 0) {
        this.burstLeft = Math.min(this.skill.burst, this.def.auto ? 12 : 1);
        this.fireT = 0.35 + Math.random() * 0.5;
        return;
      }
      this.burstLeft--;
      this.magAmmo--;
      this.fireT = 60 / this.def.rpm;
      // aim with error
      const origin = this.scratchB.set(this.pos.x, this.pos.y + 1.55, this.pos.z);
      const tgt = this.target;
      const aimPoint = this.aimPoint.set(
        tgt.pos.x,
        tgt.pos.y + (tgt.isPlayer ? 1.3 : 1.1),
        tgt.pos.z,
      );
      // lead
      const dist = tgt.dist;
      aimPoint.addScaledVector(tgt.vel, dist / 300 * 0.5);
      const err = this.skill.aimErr * (1 + dist / 120) * (tgt.vel.lengthSq() > 4 ? 1.5 : 1);
      aimPoint.x += (Math.random() - 0.5) * err * dist;
      aimPoint.y += (Math.random() - 0.5) * err * dist * 0.6;
      aimPoint.z += (Math.random() - 0.5) * err * dist;
      const dir = aimPoint.sub(origin).normalize();
      hooks.resolveShot(this, dir);
    }
  }

  private syncMesh(dt: number, speed: number) {
    const g = this.parts.group;
    g.position.copy(this.pos);
    this.yaw = angleDamp(this.yaw, this.targetYaw, 10, dt);
    g.rotation.y = this.yaw;
    // walk swing
    const amp = speed > 0.1 ? clamp(speed / 5, 0.2, 1) * 0.5 : 0;
    const sw = Math.sin(this.walkPhase) * amp;
    this.parts.legL.rotation.x = sw;
    this.parts.legR.rotation.x = -sw;
  }
}

// ============================================================
export class BotManager {
  bots: Bot[] = [];
  scene: THREE.Scene;
  rng = mulberry32(4242);
  /** Broadphase for proximity queries (targets, explosions, vehicle hits). */
  readonly index = new SpatialHash<Bot>((b) => b.pos, 24);
  /** Per-team rosters, rebuilt once per frame (was one array per bot). */
  private readonly rosters = new Map<number, Bot[]>();
  private readonly scratch: Bot[] = [];
  /** Counters for the benchmark: ticks actually simulated. */
  ticksThisFrame = 0;
  /** Bots that skipped their tick because of LOD decimation. */
  decimatedThisFrame = 0;
  /** Shared "no teammates" array, so a solo bot does not allocate one per frame. */
  private readonly emptyRoster: Bot[] = [];

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  clear() {
    for (const b of this.bots) this.scene.remove(b.parts.group);
    this.bots = [];
    this.index.clear();
    this.rosters.clear();
    botIdCounter = 1;
  }

  /** Bots within `radius` of a point (uses the hash, not a full scan). */
  nearby(x: number, z: number, radius: number, out: Bot[] = this.scratch): Bot[] {
    return this.index.queryRadius(x, z, radius, out);
  }

  /** Alive bots within `radius`, written into `out`. */
  nearbyAlive(x: number, z: number, radius: number, out: Bot[] = this.scratch): Bot[] {
    out.length = 0;
    const found = this.index.queryRadius(x, z, radius, this.indexScratch);
    for (const b of found) if (b.alive) out.push(b);
    return out;
  }
  private readonly indexScratch: Bot[] = [];

  spawnBot(name: string, team: number, diff: Difficulty, friendly: boolean, x: number, z: number): Bot {
    const b = new Bot(name, team, diff, friendly, this.rng);
    b.pos.set(x, 160 + this.rng() * 60, z);
    b.destination.set(x, 0, z);
    this.bots.push(b);
    this.scene.add(b.parts.group);
    return b;
  }

  aliveBots(): Bot[] {
    return this.bots.filter((b) => b.alive);
  }

  teammatesOf(bot: Bot): Bot[] {
    return this.bots.filter((b) => b.team === bot.team && b !== bot && b.alive);
  }

  /**
   * Ticks every living bot, with distance-based decimation.
   *
   * One pass builds the team rosters (the AI uses them for revive/follow) and
   * refreshes the spatial index; a second pass decides, per bot, whether this
   * frame is its turn. Engaged bots and anything near the camera always tick.
   */
  update(
    dt: number,
    world: BotWorld,
    hooks: BotHooks,
    sensors: BotSensors,
    time: number,
    camPos: THREE.Vector3,
  ) {
    this.rosters.clear();
    this.index.clear();
    for (const b of this.bots) {
      if (!b.alive) continue;
      this.index.insert(b);
      const roster = this.rosters.get(b.team);
      if (roster) roster.push(b);
      else this.rosters.set(b.team, [b]);
    }

    this.ticksThisFrame = 0;
    this.decimatedThisFrame = 0;
    for (const b of this.bots) {
      if (!b.alive) continue;
      const d2 = b.pos.distanceToSquared(camPos);
      // LOD: hide distant
      b.parts.group.visible = d2 < 360 * 360;

      const dist = Math.sqrt(d2);
      const engaged = b.state === "engage" || b.target !== null;
      const interval = engaged || dist < BOT_LOD.nearDistance
        ? 0
        : dist < BOT_LOD.midDistance
          ? BOT_LOD.midInterval
          : BOT_LOD.farInterval;
      b.lodAcc += dt;
      if (interval > 0 && b.lodAcc < interval) {
        this.decimatedThisFrame += 1;
        continue;
      }
      // Step with the time this bot actually skipped, so motion and the zone
      // clock stay in wall-clock sync.
      const step = interval > 0 ? b.lodAcc : dt;
      b.lodAcc = 0;
      b.update(step, world, hooks, sensors, this.rosters.get(b.team) ?? this.emptyRoster, time);
      this.ticksThisFrame += 1;
    }
  }
}
