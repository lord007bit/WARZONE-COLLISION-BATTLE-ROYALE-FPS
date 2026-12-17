// ============================================================
// BOTS — Intelligent AI Combatants & Friendly Squadmates
// Always explicitly flagged isBot = true (never disguised!)
// ============================================================
import * as THREE from "three";
import { BotDifficultySetting, Rarity, RARITY_ORDER, WeaponInstance } from "./types";
import { WEAPONS, createWeaponInstance } from "./weapons";
import { SoldierRig, animateSoldierRig, createSoldierRig } from "./characters";
import { World } from "./world";
import { terrainHeight } from "./terrain";
import { CrateEntity, LootEntity } from "./loot";
import { angleDamp, clamp, damp, pick } from "./math";

export type BotTier = 0 | 1 | 2; // Recruit | Regular | Veteran

export const BOT_SKILL = [
  { label: "RECRUIT", aimErr: 0.095, react: 0.85, spot: 92, burst: 3, dmgMult: 0.42, nadeChance: 0.0 },
  { label: "REGULAR", aimErr: 0.055, react: 0.48, spot: 135, burst: 5, dmgMult: 0.62, nadeChance: 0.08 },
  { label: "VETERAN", aimErr: 0.032, react: 0.28, spot: 175, burst: 7, dmgMult: 0.82, nadeChance: 0.16 },
] as const;

export const BOT_CALLSIGNS = [
  "VIPER", "JACKAL", "HAVOC", "TALON", "REAPER", "FROST", "COBRA", "SABER",
  "ONYX", "RANGER", "WARDEN", "KODIAK", "MIRAGE", "BANDIT", "TUNDRA", "RAPTOR",
  "SABLE", "HORNET", "FLINT", "ATLAS", "NOMAD", "SPECTER", "DRIFTER", "FALCON",
  "GUNNER", "HOUND", "KESTREL", "LYNX", "MAMBA", "OSPREY", "PANTHER", "RIDGE",
  "STORM", "TITAN", "VULTURE", "WOLF", "CIPHER", "DAGGER", "ECHO", "GRIZZLY",
  "HAMMER", "ANVIL", "BISHOP", "ROOK", "BADGER", "SHARD", "CINDER", "MANTIS",
];

const ENEMY_SUITS = [
  { suit: 0x5c4f42, vest: 0x2b2622, helm: 0x3b332c },
  { suit: 0x3e4740, vest: 0x1f2420, helm: 0x2c332e },
  { suit: 0x4b5058, vest: 0x22262b, helm: 0x2e333a },
  { suit: 0x6e6048, vest: 0x383024, helm: 0x4f4432 },
  { suit: 0x3b3538, vest: 0x1e1a1c, helm: 0x2a2427 },
];

export type BotState =
  | "drop"
  | "loot"
  | "rotate"
  | "follow"
  | "engage"
  | "cover"
  | "heal"
  | "revive"
  | "downed"
  | "dead";

export interface BotTarget {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  isPlayer: boolean;
  bot?: Bot;
  dist: number;
}

export interface BotContext {
  world: World;
  time: number;
  zone: { x: number; z: number; r: number; nx: number; nz: number; nr: number; shrinking: boolean };
  playerPos: THREE.Vector3;
  playerAlive: boolean;
  playerDowned: boolean;
  playerInVehicle: boolean;
  playerPing: THREE.Vector3 | null;
  acquire: (bot: Bot) => BotTarget | null;
  fire: (bot: Bot, dir: THREE.Vector3) => void;
  throwFrag: (bot: Bot, targetPos: THREE.Vector3) => void;
  footstep: (pos: THREE.Vector3) => void;
  nearestLoot: (pos: THREE.Vector3, r: number) => LootEntity | null;
  takeLoot: (it: LootEntity) => void;
  nearestCrate: (pos: THREE.Vector3, r: number) => CrateEntity | null;
  openCrate: (c: CrateEntity) => void;
  nearestAirdrop: (pos: THREE.Vector3, r: number) => THREE.Vector3 | null;
  revivePlayer: () => void;
}

let nextBotId = 1;

export class Bot {
  readonly id = nextBotId++;
  readonly isBot = true;
  name: string;
  team: number;
  friendly: boolean;
  tier: BotTier;
  color: string;

  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  yaw = 0;
  targetYaw = 0;
  hp = 100;
  armor = 50;
  plates = 2;
  alive = true;
  downed = false;
  everDowned = false;
  deathProcessed = false;
  bleedout = 0;
  crouched = false;
  ridingVehicle = false;
  kills = 0;

  weapon: WeaponInstance;
  state: BotState = "drop";
  chute: "off" | "freefall" | "chute" = "freefall";
  dest = new THREE.Vector3();
  target: BotTarget | null = null;
  lastSeen = new THREE.Vector3();
  lastSeenT = -99;
  lootTarget: LootEntity | null = null;
  crateTarget: CrateEntity | null = null;
  reviveTarget: Bot | "player" | null = null;
  reviveT = 0;

  private thinkT = Math.random() * 0.3;
  private stateT = 0;
  private reactT = 0;
  private fireT = 0;
  private burstLeft = 0;
  private reloadT = 0;
  private healT = 0;
  private strafeDir = 1;
  private strafeT = 0;
  private avoidSign = Math.random() < 0.5 ? -1 : 1;
  private stuckT = 0;
  private nadeCd = 10 + Math.random() * 12;
  private landedAt = 0;
  private stepAcc = 0;
  private lastCheckPos = new THREE.Vector3();
  rig: SoldierRig;

  constructor(name: string, team: number, tier: BotTier, friendly: boolean, rng: () => number, color = "#22c55e") {
    this.name = name;
    this.team = team;
    this.tier = tier;
    this.friendly = friendly;
    this.color = color;
    this.armor = 50 + tier * 25;
    this.plates = 1 + tier;

    const starterPool = tier === 2 ? ["m4a1", "ak103", "mk14", "mp5k"] : tier === 1 ? ["m4a1", "mp5k", "ak103", "m870"] : ["mp5k", "x16", "m4a1", "m870"];
    const rar: Rarity = tier === 2 ? "rare" : tier === 1 ? "uncommon" : "common";
    this.weapon = createWeaponInstance(pick(rng, starterPool), rar, tier === 2 && rng() < 0.4 ? { muzzle: "suppressor" } : {});

    const pal = friendly
      ? { suit: 0x3d5240, vest: 0x222c24, helm: 0x2d3b2f }
      : pick(rng, ENEMY_SUITS);
    this.rig = createSoldierRig({
      suitColor: pal.suit,
      vestColor: pal.vest,
      helmetColor: pal.helm,
      role: friendly ? "ally" : "enemy",
    });
  }

  get skill() { return BOT_SKILL[this.tier]; }
  get def() { return WEAPONS[this.weapon.defId]; }
  get eyePos(): THREE.Vector3 {
    return new THREE.Vector3(this.pos.x, this.pos.y + (this.crouched ? 1.15 : 1.52), this.pos.z);
  }

  takeDamage(dmg: number, bypassArmor = false): { armorHit: boolean; broke: boolean; died: boolean } {
    if (!this.alive) return { armorHit: false, broke: false, died: false };
    let rem = dmg;
    let armorHit = false;
    let broke = false;
    if (!bypassArmor && !this.downed && this.armor > 0) {
      armorHit = true;
      const abs = Math.min(this.armor, rem);
      this.armor -= abs;
      rem -= abs;
      if (this.armor <= 0.05) { this.armor = 0; broke = true; }
    }
    this.hp -= rem;
    return { armorHit, broke, died: this.hp <= 0 };
  }

  respawnAbove(x: number, z: number) {
    this.alive = true;
    this.downed = false;
    this.everDowned = false;
    this.deathProcessed = false;
    this.hp = 100;
    this.armor = 100;
    this.state = "drop";
    this.chute = "chute";
    this.pos.set(x, terrainHeight(x, z) + 95, z);
    this.dest.set(x, 0, z);
    this.rig.root.visible = true;
  }

  update(dt: number, ctx: BotContext, mates: Bot[], camPos: THREE.Vector3) {
    if (!this.alive) return;
    this.stateT += dt;
    this.nadeCd = Math.max(0, this.nadeCd - dt);

    // Friendly squadmates ride along cleanly when player drives nearby
    if (this.friendly && !this.downed && this.state !== "drop" && ctx.playerInVehicle) {
      if (this.ridingVehicle || this.pos.distanceTo(ctx.playerPos) < 28) {
        this.ridingVehicle = true;
        this.pos.copy(ctx.playerPos);
        this.rig.root.visible = false;
        return;
      }
    } else if (this.ridingVehicle) {
      this.ridingVehicle = false;
      const ang = (this.id * 2.1) % (Math.PI * 2);
      this.pos.set(ctx.playerPos.x + Math.cos(ang) * 3.2, ctx.playerPos.y + 0.2, ctx.playerPos.z + Math.sin(ang) * 3.2);
      this.pos.y = ctx.world.groundHeight(this.pos.x, this.pos.z, this.pos.y + 1, 1).y;
      this.rig.root.visible = true;
    }

    const dCam2 = this.pos.distanceToSquared(camPos);
    const visible = dCam2 < 420 * 420;
    this.rig.root.visible = visible;

    if (this.downed) {
      this.bleedout -= dt;
      if (this.bleedout <= 0 || this.hp <= 0) {
        this.alive = false;
        this.state = "dead";
      }
      if (visible) {
        animateSoldierRig(this.rig, dt, {
          pos: this.pos, yaw: this.yaw, speed: 0, crouched: false,
          chute: "off", downed: true, dead: !this.alive,
        });
      }
      return;
    }

    // Parachute insertion
    if (this.state === "drop") {
      const gy = Math.max(0, terrainHeight(this.pos.x, this.pos.z));
      const agl = this.pos.y - gy;
      if (this.chute === "freefall" && agl < 62) this.chute = "chute";
      const vy = this.chute === "chute" ? -9.5 : -42;
      this.vel.y = damp(this.vel.y, vy, 3, dt);
      const dx = this.dest.x - this.pos.x;
      const dz = this.dest.z - this.pos.z;
      const d = Math.hypot(dx, dz);
      const hSpd = d > 4 ? (this.chute === "chute" ? 9 : 18) : 0;
      if (d > 1) {
        this.pos.x += (dx / d) * hSpd * dt;
        this.pos.z += (dz / d) * hSpd * dt;
        this.yaw = Math.atan2(-dx, -dz);
      }
      this.pos.y += this.vel.y * dt;
      if (this.pos.y <= gy + 0.1) {
        this.pos.y = gy;
        this.chute = "off";
        this.state = "loot";
        this.landedAt = ctx.time;
        this.vel.set(0, 0, 0);
      }
      if (visible) {
        animateSoldierRig(this.rig, dt, {
          pos: this.pos, yaw: this.yaw, speed: 0, crouched: false,
          chute: this.chute, downed: false, dead: false,
        });
      }
      return;
    }

    // Distance-scaled AI think tick
    this.thinkT -= dt;
    if (this.thinkT <= 0) {
      this.thinkT = dCam2 < 160 * 160 ? 0.18 + Math.random() * 0.1 : dCam2 < 320 * 320 ? 0.45 : 0.9;
      this.think(ctx, mates);
    }

    let moveGoal: THREE.Vector3 | null = null;
    let speed = 0;
    this.crouched = false;

    switch (this.state) {
      case "loot": {
        if (this.crateTarget && !this.crateTarget.opened) {
          moveGoal = this.crateTarget.pos;
          speed = 5.2;
          if (this.pos.distanceTo(this.crateTarget.pos) < 2.2) {
            ctx.openCrate(this.crateTarget);
            this.crateTarget = null;
          }
        } else if (this.lootTarget && !this.lootTarget.taken) {
          moveGoal = this.lootTarget.pos;
          speed = 5.0;
          if (this.pos.distanceTo(this.lootTarget.pos) < 1.9) {
            this.consumeLoot(this.lootTarget);
            ctx.takeLoot(this.lootTarget);
            this.lootTarget = null;
          }
        } else {
          this.state = this.friendly ? "follow" : "rotate";
        }
        break;
      }
      case "rotate":
        moveGoal = this.dest;
        speed = 5.8;
        if (Math.hypot(this.dest.x - this.pos.x, this.dest.z - this.pos.z) < 6) {
          this.pickZoneDest(ctx);
        }
        break;
      case "follow": {
        const anchor = ctx.playerPing && ctx.playerPing.distanceTo(ctx.playerPos) < 90 ? ctx.playerPing : ctx.playerPos;
        const d = Math.hypot(anchor.x - this.pos.x, anchor.z - this.pos.z);
        if (d > 11) {
          moveGoal = anchor;
          speed = d > 24 ? 6.6 : 4.8;
        }
        break;
      }
      case "engage": {
        if (!this.target) { this.state = "rotate"; break; }
        const t = this.target;
        const dx = t.pos.x - this.pos.x;
        const dz = t.pos.z - this.pos.z;
        this.targetYaw = Math.atan2(-dx, -dz);
        this.strafeT -= dt;
        if (this.strafeT <= 0) {
          this.strafeDir = Math.random() < 0.5 ? -1 : 1;
          this.strafeT = 0.65 + Math.random() * 1.1;
        }
        this.crouched = t.dist > 36 && this.tier >= 1 && Math.sin(ctx.time * 1.5 + this.id) > 0.2;
        const pref = this.def.cls === "shotgun" ? 10 : this.def.cls === "smg" ? 20 : this.def.cls === "sniper" ? 75 : 38;
        const push = t.dist > pref + 14 ? 1 : t.dist < pref * 0.45 ? -1 : 0;
        const inv = 1 / (Math.hypot(dx, dz) || 1);
        const fx = dx * inv, fz = dz * inv;
        this.dest.set(
          this.pos.x + (-fz * this.strafeDir + fx * push * 0.85) * 8,
          this.pos.y,
          this.pos.z + (fx * this.strafeDir + fz * push * 0.85) * 8
        );
        moveGoal = this.dest;
        speed = this.crouched ? 2.1 : 3.6;
        this.combatStep(dt, ctx);
        break;
      }
      case "cover":
        moveGoal = this.dest;
        speed = 6.2;
        if (this.stateT > 2.2 || this.pos.distanceTo(this.dest) < 3) {
          this.state = "heal";
          this.healT = 2.0;
        }
        break;
      case "heal":
        this.crouched = true;
        this.healT -= dt;
        if (this.healT <= 0) {
          if (this.armor < 100 && this.plates > 0) {
            this.plates--;
            this.armor = Math.min(150, this.armor + 50);
          }
          this.hp = Math.min(100, this.hp + 45);
          this.state = this.friendly ? "follow" : "rotate";
        }
        break;
      case "revive": {
        const tp = this.reviveTarget === "player" ? ctx.playerPos : this.reviveTarget?.pos;
        const stillDown = this.reviveTarget === "player"
          ? ctx.playerDowned && ctx.playerAlive
          : !!(this.reviveTarget && this.reviveTarget.alive && this.reviveTarget.downed);
        if (!tp || !stillDown) {
          this.reviveTarget = null;
          this.reviveT = 0;
          this.state = this.friendly ? "follow" : "rotate";
          break;
        }
        if (this.pos.distanceTo(tp) < 2.4) {
          this.crouched = true;
          this.reviveT += dt;
          if (this.reviveT >= 3.4) {
            if (this.reviveTarget === "player") ctx.revivePlayer();
            else {
              const m = this.reviveTarget!;
              m.downed = false;
              m.hp = 60;
              m.bleedout = 0;
              m.state = m.friendly ? "follow" : "rotate";
            }
            this.reviveTarget = null;
            this.reviveT = 0;
            this.state = this.friendly ? "follow" : "rotate";
          }
        } else {
          moveGoal = tp;
          speed = 6.2;
        }
        break;
      }
    }

    // Move with real AABB collision & obstacle steering
    let actualSpd = 0;
    if (moveGoal && speed > 0) {
      const dx = moveGoal.x - this.pos.x;
      const dz = moveGoal.z - this.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.4) {
        let mx = dx / d;
        let mz = dz / d;
        if (this.stuckT > 0.25) {
          // Slide sideways around wall/building
          const ox = -mz * this.avoidSign;
          const oz = mx * this.avoidSign;
          mx = mx * 0.25 + ox * 0.95;
          mz = mz * 0.25 + oz * 0.95;
          const l = Math.hypot(mx, mz) || 1;
          mx /= l; mz /= l;
        }
        this.lastCheckPos.copy(this.pos);
        const waterM = this.pos.y < 0.1 ? 0.6 : 1;
        this.pos.x += mx * speed * waterM * dt;
        this.pos.z += mz * speed * waterM * dt;
        const hit = ctx.world.resolveHorizontal(this.pos, 0.38, this.crouched ? 1.2 : 1.72, 0.65);
        const moved = Math.hypot(this.pos.x - this.lastCheckPos.x, this.pos.z - this.lastCheckPos.z);
        actualSpd = moved / Math.max(0.001, dt);
        this.vel.set((this.pos.x - this.lastCheckPos.x) / Math.max(0.001, dt), 0, (this.pos.z - this.lastCheckPos.z) / Math.max(0.001, dt));
        if (hit && moved < speed * dt * 0.55) {
          this.stuckT += dt;
          if (this.stuckT > 1.6) {
            this.avoidSign *= -1;
            this.stuckT = 0;
            if (this.state === "loot") { this.lootTarget = null; this.crateTarget = null; }
            else if (this.state === "rotate") this.pickZoneDest(ctx);
          }
        } else {
          this.stuckT = Math.max(0, this.stuckT - dt * 1.5);
        }
        if (this.state !== "engage") this.targetYaw = Math.atan2(-mx, -mz);
        if (dCam2 < 42 * 42) {
          this.stepAcc += moved;
          if (this.stepAcc > 2.3) { this.stepAcc = 0; ctx.footstep(this.pos); }
        }
      }
    } else {
      this.vel.set(0, 0, 0);
    }

    const gh = ctx.world.groundHeight(this.pos.x, this.pos.z, this.pos.y + 0.3, 0.75).y;
    this.pos.y = this.pos.y > gh + 0.4 ? Math.max(gh, this.pos.y - 14 * dt) : gh;
    this.yaw = angleDamp(this.yaw, this.targetYaw, 10, dt);

    if (visible) {
      animateSoldierRig(this.rig, dt, {
        pos: this.pos, yaw: this.yaw, speed: actualSpd,
        crouched: this.crouched, chute: "off", downed: false, dead: false,
      });
    }
  }

  private think(ctx: BotContext, mates: Bot[]) {
    // Priority 1: Urgent revive for friendly squadmate or player
    if (this.friendly && ctx.playerDowned && ctx.playerAlive && this.state !== "revive") {
      this.reviveTarget = "player";
      this.reviveT = 0;
      this.state = "revive";
      return;
    }
    const downMate = mates.find((m) => m.alive && m.downed && m.pos.distanceTo(this.pos) < 55);
    if (downMate && this.state !== "revive" && this.state !== "engage") {
      this.reviveTarget = downMate;
      this.reviveT = 0;
      this.state = "revive";
      return;
    }

    // Priority 2: Gas zone rotation if outside or near shrinking wall
    const dz = Math.hypot(this.pos.x - ctx.zone.x, this.pos.z - ctx.zone.z);
    if (dz > ctx.zone.r - 10) {
      this.state = "rotate";
      this.pickZoneDest(ctx);
      return;
    }

    // Priority 3: Combat acquisition
    const tgt = ctx.acquire(this);
    if (tgt) {
      const fresh = !this.target;
      this.target = tgt;
      this.lastSeen.copy(tgt.pos);
      this.lastSeenT = ctx.time;
      if (fresh) this.reactT = this.skill.react * (0.75 + Math.random() * 0.5);

      if ((this.hp < 38 || (this.armor <= 0 && this.plates > 0 && this.hp < 65)) && this.state !== "cover" && this.state !== "heal" && Math.random() < 0.45) {
        const awayX = this.pos.x - tgt.pos.x;
        const awayZ = this.pos.z - tgt.pos.z;
        const l = Math.hypot(awayX, awayZ) || 1;
        this.dest.set(this.pos.x + (awayX / l) * 24, this.pos.y, this.pos.z + (awayZ / l) * 24);
        this.state = "cover";
        this.stateT = 0;
        return;
      }
      if (this.state !== "revive") this.state = "engage";
      return;
    } else if (this.target && ctx.time - this.lastSeenT > 2.8) {
      this.target = null;
      if (this.state === "engage") {
        this.dest.copy(this.lastSeen);
        this.state = this.friendly ? "follow" : "rotate";
      }
    }

    if (this.state === "heal" || this.state === "cover" || this.state === "revive") return;

    // Heal/plate when safe
    if ((this.hp < 70 || (this.armor < 50 && this.plates > 0)) && !this.target) {
      this.state = "heal";
      this.healT = 1.8;
      return;
    }

    // Early rotation toward next safe ring
    const dNext = Math.hypot(this.pos.x - ctx.zone.nx, this.pos.z - ctx.zone.nz);
    if (!this.friendly && dNext > ctx.zone.nr * 0.95 && (ctx.zone.shrinking || ctx.time - this.landedAt > 25)) {
      this.state = "rotate";
      this.pickZoneDest(ctx);
      return;
    }

    // Friendly stays near player after brief initial loot
    if (this.friendly && ctx.playerAlive && ctx.time - this.landedAt > 10 && this.pos.distanceTo(ctx.playerPos) > 26) {
      this.state = "follow";
      return;
    }

    // Loot crates & better weapons
    if (!this.crateTarget || this.crateTarget.opened) {
      const cr = ctx.nearestCrate(this.pos, this.friendly ? 18 : 42);
      if (cr && !cr.isScavenger) {
        this.crateTarget = cr;
        this.state = "loot";
        return;
      }
    }
    if (!this.lootTarget || this.lootTarget.taken) {
      const it = ctx.nearestLoot(this.pos, this.friendly ? 16 : 38);
      if (it && this.wantsLoot(it)) {
        this.lootTarget = it;
        this.state = "loot";
        return;
      }
    }

    // Contest nearby supply drops
    if (!this.friendly && Math.random() < 0.3) {
      const drop = ctx.nearestAirdrop(this.pos, 130);
      if (drop) {
        this.dest.copy(drop);
        this.state = "rotate";
        return;
      }
    }

    if (this.friendly && ctx.playerAlive) this.state = "follow";
    else if (this.state !== "rotate") {
      this.state = "rotate";
      this.pickZoneDest(ctx);
    }
  }

  private pickZoneDest(ctx: BotContext) {
    const ang = Math.random() * Math.PI * 2;
    const r = Math.sqrt(Math.random()) * Math.max(4, ctx.zone.nr * 0.82);
    this.dest.set(
      clamp(ctx.zone.nx + Math.cos(ang) * r, -480, 480),
      0,
      clamp(ctx.zone.nz + Math.sin(ang) * r, -460, 460)
    );
  }

  private wantsLoot(it: LootEntity): boolean {
    if (it.spec.kind === "weapon" && it.spec.weapon) {
      return RARITY_ORDER.indexOf(it.spec.weapon.rarity) > RARITY_ORDER.indexOf(this.weapon.rarity);
    }
    if (it.spec.kind === "plate") return this.plates < 3 || this.armor < 100;
    if (it.spec.kind === "medkit" || it.spec.kind === "bandage") return this.hp < 85;
    return false;
  }

  private consumeLoot(it: LootEntity) {
    if (it.spec.kind === "weapon" && it.spec.weapon) this.weapon = it.spec.weapon;
    else if (it.spec.kind === "plate") {
      if (this.armor < 100) this.armor = Math.min(150, this.armor + 50);
      else this.plates = Math.min(4, this.plates + 1);
    } else if (it.spec.kind === "medkit" || it.spec.kind === "bandage") {
      this.hp = Math.min(100, this.hp + 40);
    }
  }

  private combatStep(dt: number, ctx: BotContext) {
    if (!this.target) return;
    if (this.reactT > 0) { this.reactT -= dt; return; }

    // Occasional tactical frag grenade
    if (this.nadeCd <= 0 && this.target.dist > 14 && this.target.dist < 32 && Math.random() < this.skill.nadeChance) {
      this.nadeCd = 20 + Math.random() * 15;
      ctx.throwFrag(this, this.target.pos);
    }

    if (this.reloadT > 0) {
      this.reloadT -= dt;
      if (this.reloadT <= 0) this.weapon.magAmmo = this.def.magSize;
      return;
    }
    if (this.weapon.magAmmo <= 0) {
      this.reloadT = this.def.reloadTime * 1.15;
      return;
    }

    this.fireT -= dt;
    if (this.fireT <= 0) {
      if (this.burstLeft <= 0) {
        this.burstLeft = this.def.fireModes[0] === "auto" ? this.skill.burst : 1;
        this.fireT = 0.28 + Math.random() * 0.42;
        return;
      }
      this.burstLeft--;
      this.weapon.magAmmo--;
      this.fireT = 60 / this.def.rpm;

      const origin = this.eyePos;
      const t = this.target;
      const aim = new THREE.Vector3(t.pos.x, t.pos.y + 1.15, t.pos.z);
      aim.addScaledVector(t.vel, (t.dist / 500) * 0.5);
      const err = this.skill.aimErr * (1 + t.dist / 160) * (t.vel.lengthSq() > 16 ? 1.35 : 1);
      aim.x += (Math.random() - 0.5) * err * t.dist;
      aim.y += (Math.random() - 0.5) * err * t.dist * 0.65;
      aim.z += (Math.random() - 0.5) * err * t.dist;
      ctx.fire(this, aim.sub(origin).normalize());
    }
  }
}

export function pickBotTier(setting: BotDifficultySetting, rng: () => number): BotTier {
  if (setting === "recruit") return 0;
  if (setting === "regular") return 1;
  if (setting === "veteran") return 2;
  const r = rng();
  return r < 0.28 ? 0 : r < 0.74 ? 1 : 2;
}
