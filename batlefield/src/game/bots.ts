// ============================================================
// BOTS — AI combatants: loot, rotate, engage, flee, revive
// ============================================================
import { PLATE_FLINCH } from "./feedback";
import * as THREE from "three";
import { terrainHeight } from "./world";
import { WeaponInstance } from "./types";
import { WEAPONS } from "./weaponsData";
import { clamp, damp, angleDamp, pick, mulberry32 } from "./utils";
import { LootEntity } from "./loot";
import { SpatialHash } from "./spatial";
import { SoldierRig, soldierLibrary, uniformIndex, idleAnimation, type SoldierAnimation } from "./soldierRig";
import {
  TACTICS,
  createTactics,
  nadeSafe,
  planTactic,
  stepTactics,
  type TacticDecision,
  type TacticInput,
  type TacticState,
} from "./ai/tactics";
import {
  createPerception,
  hearShot,
  memoryFresh,
  observe,
  pinned,
  stepPerception,
  suppressionSpread,
  type Perception,
  type SmokeView,
} from "./ai/perception";
import { assignRoles, calloutFor, roleLabel, squadCallout, type SquadCallout, type SquadRole } from "./ai/squads";
import type { CoverField, CoverPoint } from "./ai/cover";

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
  | "revive" | "follow" | "downed" | "dead"
  /** Flashbanged: cannot see, does not shoot, recovers on its own (task 5C). */
  | "blind";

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
  /**
   * 5I: a bot throws a frag at a world point.
   *
   * The AI never spawns a grenade itself — the engine owns the physics, the
   * fuse and the blast (5C). By the time this is called the tactic layer has
   * already proved the throw is blast-safe via `nadeSafe`.
   */
  throwGrenade?(bot: Bot, target: THREE.Vector3): void;

}

export interface BotSensors {
  acquire(bot: Bot): TargetInfo | null;
  zone(): { x: number; z: number; r: number; active: boolean };
  nearestLoot(pos: THREE.Vector3, range: number): LootEntity | null;
  takeLoot(it: LootEntity): void;
  playerDowned(): boolean;
  playerPos(): THREE.Vector3;
  finishRevivePlayer(): void;
  /**
   * 5I: the baked cover field.
   *
   * Optional so the benchmark and the soak can run the AI without a world — a
   * bot with no cover simply fights in the open, which is also the pre-5I
   * behaviour.
   */
  cover?: CoverField | null;
  /** 5I: the 5C smoke field — the AI obeys the same occlusion the player does. */
  smoke?: SmokeView | null;
  /** 5I: squad callouts raised this tick (the engine turns them into pings). */
  onCallout?: ((bot: Bot, callout: SquadCallout) => void) | null;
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

/**
 * The visual half of a bot: the rig, the canopy and the team accent, all of
 * which live in `soldierRig.ts`. Geometry and materials are shared process-wide,
 * so spawning 59 soldiers adds meshes but no new GPU buffers.
 */
export interface SoldierParts {
  group: THREE.Group;
  rig: SoldierRig;
  chute: THREE.Mesh;
}

export function makeSoldier(friendly: boolean, rng: () => number): SoldierParts {
  const rig = new SoldierRig(soldierLibrary(), { uniform: uniformIndex(rng), friendly });
  const group = rig.group;
  rig.setWeaponClass("ar");
  return { group, rig, chute: rig.chute };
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
  /** Seconds of flash blindness left; while > 0 the bot has no target. */
  blinded = 0;
  /** Stagger after a plate break; while > 0 the bot cannot pull the trigger. */
  flinch = 0;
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
  /** True once this bot's plates are gone — the tactics layer retreats on it. */
  armorBroke = false;

  // ---- 5I: the tactical layer ------------------------------------------
  /** What this bot knows: sight (smoke- and wall-gated), memory, hearing, suppression. */
  readonly perception: Perception = createPerception();
  /** Cooldown-gated behaviour state (peek/strafe/suppress/nade/flank/thirdParty). */
  readonly tactics: TacticState;
  /** Squad job, re-assigned by `BotManager.update` from the roster. */
  role: SquadRole = "support";
  /** Cover point this bot is working from (null = fighting in the open). */
  cover: CoverPoint | null = null;
  /**
   * Reused input record for `planTactic` (5I). Filled in place on every think
   * tick so the planner never allocates; the field values are overwritten before
   * each call, never read across ticks.
   */
  private readonly tacticInput: TacticInput = {
    dt: 0,
    rand: () => 0.5,
    difficulty: 1,
    hpFrac: 1,
    armor: 100,
    armorBroke: false,
    hasTarget: false,
    visible: false,
    distance: 0,
    pinned: false,
    inCover: false,
    coverAhead: false,
    heardAge: 0,
    heardDistance: 0,
    engaged: false,
  };

  /** Last tactic decision, applied by `update` until the next think tick. */
  readonly decision: TacticDecision = {
    kind: "hold", advance: 0, strafe: 0, crouch: false, fire: false, throwNade: false, speed: 1,
  };
  /** Seconds left in a re-plate channel (5I's armour economy). */
  plateT = 0;
  /** Cover re-evaluation clock — the world does not move, so this is rare. */
  private coverT = 0;
  /** True while hunting a last-known position (no live target). */
  private hunting = false;
  /** Seconds since this bot last raised a callout (rate limit for the HUD). */
  private calloutT = 0;
  /**
   * Animation LOD (5I, task 3.3 follow-up): whether the articulated rig is ticked
   * this frame, and the time it has accumulated while skipped.
   *
   * `SoldierRig.update` is the single most expensive thing in the bot pass —
   * measured at ~3 µs of the ~4.7 µs a bot costs per frame. A rig 200 m away is
   * a silhouette a few pixels tall, so it is ticked at 20 Hz instead of 60, and
   * a rig past the 360 m visibility cut is not ticked at all.
   */
  animDue = true;
  private animAcc = 0;
  /** Obstacle-probe ground reading and its 30 Hz refresh clock (5I). */
  private probeG = 0;
  private probeT = 0;
  /** True when the bot is standing on the cover point it picked (set in `think`). */
  private inCover = false;

  /**
   * The match RNG, retained for the bot's whole life.
   *
   * It used to be used only for the opening kit and then dropped, so every
   * decision after spawn (reaction time, strafe, aim error, repositioning) read
   * `Math.random()` — which made a "deterministic" soak run only accidentally so.
   */
  private readonly rand: () => number;

  constructor(name: string, team: number, difficulty: Difficulty, friendly: boolean, rng: () => number) {
    this.rand = rng;
    this.tactics = createTactics(difficulty);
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
    this.parts.rig.setWeaponClass(WEAPONS[this.weapon.defId].cls);
  }

  /**
   * Squad views (`ai/squads.ts`) read `x`/`z`; the AI's truth is `pos`.
   *
   * Two getters are cheaper than an adapter object per bot per frame, and they
   * let `assignRoles` mutate `role` on the real bot rather than on a copy.
   */
  get x(): number { return this.pos.x; }
  get z(): number { return this.pos.z; }

  get skill() { return SKILL[this.difficulty]; }
  get def() { return WEAPONS[this.weapon.defId]; }
  /**
   * Eye position, reused between calls.
   *
   * This used to allocate a `Vector3` on every access, and the AI reads it per
   * bot per frame (target acquisition, line of sight, squad revive checks) — with
   * 59 bots that was thousands of short-lived vectors per second feeding the GC.
   * Callers read it immediately and never retain it.
   */
  private readonly eyeScratch = new THREE.Vector3();
  get eyePos(): THREE.Vector3 { return this.eyeScratch.set(this.pos.x, this.pos.y + 1.55, this.pos.z); }
  /** Animation state, written in place every tick. */
  private readonly anim: SoldierAnimation = idleAnimation();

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
    // A broken plate is the loudest thing that happens to a soldier short of
    // dying: the shards ring, the shoulder drops, and for a beat they cannot
    // shoot back. Without the stagger, armour would just be a bigger health bar.
    if (broke && this.hp > 0) {
      this.flinch = PLATE_FLINCH;
      this.armorBroke = true;
    }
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
      this.parts.rig.update(dt, this.soldierAnimation(0));
      if (this.bleedout <= 0 || this.hp <= 0) {
        this.alive = false;
        this.state = "dead";
      }
      return;
    }

    // ---------- plate-break stagger (task 5C) ----------
    if (this.flinch > 0) this.flinch = Math.max(0, this.flinch - dt);

    // ---------- 5I: perception and the tactic clock ----------
    // Perception ages every frame (so suppression bleeds off smoothly); the
    // *decisions* are taken on the staggered think tick, which is what keeps the
    // whole layer inside the tick budget.
    stepPerception(this.perception, dt);
    if (this.blinded > 0) this.perception.blind = Math.max(this.perception.blind, this.blinded);
    stepTactics(this.tactics, dt, !this.perception.visible && this.perception.seenOnce);
    this.calloutT += dt;
    if (this.coverT > 0) this.coverT = Math.max(0, this.coverT - dt);

    // ---------- flash blindness (task 5C) ----------
    // A blinded bot keeps running but cannot acquire, aim or shoot: the smoke
    // and flash systems are only worth using if they actually take the AI out
    // of the fight for a moment.
    if (this.blinded > 0) {
      this.blinded = Math.max(0, this.blinded - dt);
      this.target = null;
      if (this.blinded === 0 && this.state === "blind") this.state = "rotate";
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
      this.thinkT = pd < 160 ? 0.16 + this.rand() * 0.1 : pd < 320 ? 0.4 + this.rand() * 0.2 : 0.85 + this.rand() * 0.4;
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
      case "blind": {
        // Staggered, weapon down, standing still. `update` restores the state
        // when the blind expires.
        break;
      }
      case "engage": {
        if (this.target && this.perception.visible) {
          const t = this.target;
          this.targetYaw = Math.atan2(t.pos.x - this.pos.x, t.pos.z - this.pos.z) + Math.PI;
          const plan = this.decision;
          // The strafe direction is the tactic's (a peek leans a specific way for
          // its whole window); fall back to the old timer when the bot is simply
          // holding a line.
          if (plan.strafe !== 0) this.strafeDir = plan.strafe;
          else {
            this.strafeT -= dt;
            if (this.strafeT <= 0) {
              this.strafeDir = this.rand() < 0.5 ? -1 : 1;
              this.strafeT = 0.5 + this.rand() * 0.9;
            }
          }
          moveSpeed = (t.dist > 40 ? 4.8 : 2.6) * plan.speed;
          // Crouching behind cover halves the profile *and* the pace: a bot that
          // peeks should be a smaller target, not a faster one.
          if (plan.crouch) moveSpeed *= 0.55;
          if (plan.kind === "hold" && this.cover !== null && !this.inCover) {
            // 5I: cover discipline. A bot that is holding walks into the baked
            // cover it picked instead of trading in the open; once it is there
            // the peek tactic unlocks and it fights from behind something.
            this.destination.set(this.cover.x, 0, this.cover.z);
            moveTarget = this.destination;
            moveSpeed = Math.min(5.6, moveSpeed * 1.2);
          } else {
            const away = plan.advance;
            const toT = this.scratchA.subVectors(t.pos, this.pos).normalize();
            const perp = this.scratchB.set(-toT.z, 0, toT.x).multiplyScalar(this.strafeDir);
            const mv = this.scratchC.copy(perp).addScaledVector(toT, away * 0.9);
            this.destination.copy(this.pos).addScaledVector(mv, 6);
            moveTarget = this.destination;
          }
          this.combatFire(dt, hooks);
        } else {
          // Lost sight: hunt the last known position, never the live one.
          this.target = null;
          this.state = "rotate";
          this.hunting = this.perception.seenOnce;
          this.destination.set(this.perception.lastSeenX, 0, this.perception.lastSeenZ);
        }
        break;
      }
      case "flee": {
        moveTarget = this.destination;
        moveSpeed = 5.6;
        if (this.stateT > 2.2) { this.state = "heal"; this.healT = TACTICS.plateSeconds; }
        break;
      }
      case "heal": {
        // 5I: the "heal" state is the re-plate channel. It restores plates as
        // well as health, which is what makes a retreating bot come back kitted
        // instead of limping — and it clears the flag so the retreat can happen
        // again when the next plate breaks.
        this.healT -= dt;
        this.plateT = Math.max(0, this.healT);
        if (this.healT <= 0) {
          this.hp = Math.min(this.hp + 55, 100);
          this.armor = Math.min(this.armor + 50, 150);
          this.armorBroke = false;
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
              b.parts.rig.update(0.016, b.soldierAnimation(0));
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

    // ---------- 5I: a grenade the tactics layer planned ----------
    // Safe by construction (`nadeSafe` runs in `think`), and fired exactly once:
    // `throwNade` is a one-shot flag, not a state.
    if (this.decision.throwNade) {
      this.decision.throwNade = false;
      if (hooks.throwGrenade && this.perception.seenOnce) {
        const tx = this.perception.lastSeenX;
        const tz = this.perception.lastSeenZ;
        let alliesClear = true;
        for (const mate of squadmates) {
          if (mate === this || !mate.alive || mate.downed) continue;
          if (!nadeSafe({ x: this.pos.x, z: this.pos.z }, { x: tx, z: tz }, [{ x: mate.pos.x, z: mate.pos.z }])) {
            alliesClear = false;
            break;
          }
        }
        if (alliesClear) {
          this.tactics.nades = Math.max(0, this.tactics.nades - 1);
          hooks.throwGrenade(this, this.scratchA.set(tx, 0, tz));
        }
      }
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
        // The obstacle probe is the only ground query the steering needs, and
        // terrain height is ~3 µs (two fbm octaves plus a road falloff), so it
        // runs at 30 Hz and the cached reading steers the two frames between.
        // A bot covers 18 cm in one frame at full sprint — far below the 60 cm
        // step the check is looking for.
        if (this.probeT <= 0) {
          this.probeT = 0.033;
          this.probeG = world.groundHeight(aheadX, aheadZ, this.pos.y + 0.6, 0.6);
        }
        let mx = dirX;
        let mz = dirZ;
        if (this.probeG > this.pos.y + 0.6) {
          // blocked — steer around
          mx = dirX * 0.3 + -dirZ * this.avoidDir;
          mz = dirZ * 0.3 + dirX * this.avoidDir;
          const l = Math.hypot(mx, mz);
          mx /= l; mz /= l;
          this.stuckT += dt;
          if (this.stuckT > 1.2) { this.avoidDir *= -1; this.stuckT = 0; }
        }
        // Feet in the surf slow a soldier down. `pos.y` is the contact height
        // resolved last frame — a free read compared with re-sampling the fbm.
        const surf = this.pos.y < 0.35 ? 0.55 : 1;
        this.pos.x += mx * moveSpeed * surf * dt;
        this.pos.z += mz * moveSpeed * surf * dt;
        this.pos.x = clamp(this.pos.x, -600, 600);
        this.pos.z = clamp(this.pos.z, -600, 600);
        if (this.state !== "engage") this.targetYaw = Math.atan2(mx, mz) + Math.PI;
        // stride is driven inside the rig from `speed`
        if (this.rand() < dt * moveSpeed * 0.4) hooks.footstep(this.pos);
      }
      this.pos.y = world.groundHeight(this.pos.x, this.pos.z, this.pos.y + 0.7, 0.7);
    } else {
      this.pos.y = world.groundHeight(this.pos.x, this.pos.z, this.pos.y + 0.7, 0.7);
    }

    this.syncMesh(dt, moveSpeed);
  }

  private think(world: BotWorld, sensors: BotSensors, squadmates: Bot[], time: number) {
    // 0. blinded: no acquisition, no plan. The flash has to actually take the bot
    // out of the fight, and `think` is where every decision (including target
    // acquisition) is made — without this early return the blind would be
    // cleared by the next think tick and would do nothing at all.
    if (this.blinded > 0) return;

    // 1. target acquisition — through 5I perception
    //
    // `acquire` already proves line of sight; this adds the two things it cannot
    // know: whether 5C smoke is in the way, and what this bot *remembers*. The
    // target object is only ever held while the bot can actually see it, so the
    // aim solver can never track a position through a wall.
    const acquired = sensors.acquire(this);
    if (acquired) {
      const visible = observe(this.perception, this.eyePos, acquired.pos, 0.16, {
        range: this.skill.spot,
        smoke: sensors.smoke ?? null,
      });
      if (visible) {
        const isNew = !this.target;
        this.target = acquired;
        this.hunting = false;
        this.lastSeenPos.copy(acquired.pos);
        this.lastSeenT = time;
        if (isNew) this.reactT = this.skill.reaction * (0.7 + this.rand() * 0.6);
        if (this.state !== "engage" && this.state !== "revive" && this.state !== "heal") {
          this.state = "engage";
          this.stateT = 0;
        }
      } else {
        // Seen the shape, not the soldier: smoke or a flash. Hunt the memory.
        this.target = null;
        this.hunting = this.perception.seenOnce;
      }
    } else {
      this.perception.visible = false;
      this.target = null;
    }

    // Give up a stale hunt: the bot goes back to the map rather than staring at
    // a wall forever.
    if (!this.target && this.hunting && !memoryFresh(this.perception)) {
      this.hunting = false;
      if (this.state === "engage") this.state = "rotate";
    }

    // 2. cover: pick the best point near this bot against the last known threat
    //    (or the zone centre when there is nothing to fight). Re-evaluated at
    //    1.5 s because the world's geometry does not move.
    if (sensors.cover && this.coverT <= 0) {
      this.coverT = 1.5;
      const threatX = this.hunting || this.target ? this.perception.lastSeenX : this.pos.x + 40;
      const threatZ = this.hunting || this.target ? this.perception.lastSeenZ : this.pos.z;
      this.cover = sensors.cover.best(this.pos.x, this.pos.z, { x: threatX, z: threatZ }, this.armorBroke ? "crouch" : "stand", 22);
    }
    const inCover = this.cover !== null && Math.hypot(this.cover.x - this.pos.x, this.cover.z - this.pos.z) < 2.5;
    this.inCover = inCover;

    // 3. the tactic plan for the next window, written straight into the bot's
    //    own decision object (no allocation on the think tick)
    const input = this.tacticInput;
    input.dt = 0.16;
    input.rand = this.rand;
    input.difficulty = this.difficulty;
    input.hpFrac = this.hp / 100;
    input.armor = this.armor;
    input.armorBroke = this.armorBroke;
    input.hasTarget = this.target !== null || this.hunting;
    input.visible = this.perception.visible;
    input.distance = this.target ? this.target.dist : this.perception.distance;
    input.pinned = pinned(this.perception);
    input.inCover = inCover;
    input.coverAhead = this.cover !== null && !inCover;
    input.heardAge = this.perception.heardAge;
    input.heardDistance = Math.hypot(this.perception.heardX - this.pos.x, this.perception.heardZ - this.pos.z);
    input.engaged = this.target !== null;
    const decision = planTactic(this.tactics, input, this.decision);
    if (decision !== this.decision) {
      this.decision.kind = decision.kind;
      this.decision.advance = decision.advance;
      this.decision.strafe = decision.strafe;
      this.decision.crouch = decision.crouch;
      this.decision.fire = decision.fire;
      this.decision.throwNade = decision.throwNade;
      this.decision.speed = decision.speed;
    }

    // 4. survive: a cracked bot breaks contact and re-plates (5I)
    if (decision.kind === "retreat" && this.state !== "flee" && this.state !== "heal" && this.state !== "revive") {
      this.state = "flee";
      this.stateT = 0;
      const away = this.scratchA.set(this.pos.x - this.perception.lastSeenX, 0, this.pos.z - this.perception.lastSeenZ);
      if (away.lengthSq() < 1e-4) away.set(this.rand() - 0.5, 0, this.rand() - 0.5);
      away.normalize();
      this.destination.copy(this.pos).addScaledVector(away, 26);
      return;
    }

    // 5. a callout the squad can act on (always tagged as AI by `squads.ts`)
    if (sensors.onCallout && this.target && this.calloutT > 2.5) {
      this.calloutT = 0;
      sensors.onCallout(this, squadCallout(
        { id: this.id, name: this.name, x: this.pos.x, z: this.pos.z, role: this.role, alive: this.alive, downed: this.downed, hp: this.hp },
        calloutFor("engage"),
        this.perception.lastSeenX,
        this.perception.lastSeenZ,
        roleLabel(this.role),
      ));
    }

    // hunting movement: walk to the last known position (not to the target)
    if (!this.target && this.hunting && this.state !== "flee" && this.state !== "heal" && this.state !== "revive") {
      this.state = "rotate";
      this.destination.set(this.perception.lastSeenX, 0, this.perception.lastSeenZ);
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
      if (downedMate && this.state !== "revive" && this.state !== "engage" && this.rand() < 0.6) {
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
        const ang = this.rand() * Math.PI * 2;
        const rr = this.rand() * zone.r * 0.6;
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
    const ang = this.rand() * Math.PI * 2;
    const rr = Math.sqrt(this.rand()) * cr * 0.85;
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
    // 5I: never shoot at a memory. `perception.visible` is false behind a wall,
    // inside smoke or while flashed — the three ways the AI used to cheat.
    if (!this.perception.visible) return;
    // Staggered by a plate break: hold the shot. The aim still tracks, so the
    // player wins tempo rather than free damage.
    if (this.flinch > 0) return;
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
        this.fireT = 0.35 + this.rand() * 0.5;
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
      // Suppression widens the cone: a pinned bot still fires, it just misses.
      const err = this.skill.aimErr * suppressionSpread(this.perception) * (1 + dist / 120) * (tgt.vel.lengthSq() > 4 ? 1.5 : 1);
      aimPoint.x += (this.rand() - 0.5) * err * dist;
      aimPoint.y += (this.rand() - 0.5) * err * dist * 0.6;
      aimPoint.z += (this.rand() - 0.5) * err * dist;
      const dir = aimPoint.sub(origin).normalize();
      hooks.resolveShot(this, dir);
    }
  }

  /**
   * Builds this bot's animation state from AI state.
   *
   * Kept as a method (rather than inline in `syncMesh`) because dead and downed
   * bots still need it: the collapse and the bleed-out pose are animation, and
   * the manager ticks them after the AI update has returned.
   */
  soldierAnimation(speed: number): SoldierAnimation {
    const a = this.anim;
    a.speed = speed;
    a.grounded = true;
    a.crouch = this.state === "loot" && speed < 0.2 ? 0.7 : this.state === "heal" ? 0.85 : 0;
    a.aim = this.target !== null ? 1 : 0;
    // `fireT` is the time left before the next shot at this weapon's rpm, so a
    // value shorter than one cycle means a round just left the barrel.
    a.firing = this.fireT > 0 && this.fireT <= 60 / this.def.rpm * 1.2 ? 1 : 0;
    a.airborne = this.state === "drop";
    a.downed = this.downed;
    a.dead = !this.alive;
    return a;
  }

  /** Advances the rig and copies the AI position onto the scene graph. */
  private syncMesh(dt: number, speed: number) {
    const g = this.parts.group;
    g.position.copy(this.pos);
    this.yaw = angleDamp(this.yaw, this.targetYaw, 10, dt);
    g.rotation.y = this.yaw;
    if (this.animDue) {
      // Skipped frames are paid back in one clamped step, so a stride keeps its
      // wall-clock cadence instead of slowing down at range.
      const step = Math.min(0.2, this.animAcc + dt);
      this.animAcc = 0;
      this.parts.rig.update(step, this.soldierAnimation(speed));
    } else {
      this.animAcc = Math.min(0.2, this.animAcc + dt);
    }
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
  /** Animation-LOD frame counter (0..8), so rig updates spread across frames. */
  private frame = 0;
  /** Shared "no teammates" array, so a solo bot does not allocate one per frame. */
  private readonly emptyRoster: Bot[] = [];

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  clear() {
    for (const b of this.bots) {
      b.parts.rig.dispose();
      this.scene.remove(b.parts.group);
    }
    this.bots = [];
    this.index.clear();
    this.rosters.clear();
    botIdCounter = 1;
  }

  /** Bots within `radius` of a point (uses the hash, not a full scan). */
  nearby(x: number, z: number, radius: number, out: Bot[] = this.scratch): Bot[] {
    return this.index.queryRadius(x, z, radius, out);
  }

  /**
   * A shot was fired at `(x, z)` (task 5I).
   *
   * Broadcast, not queried: every living bot inside `radius` gets a *bearing* on
   * the noise and nothing else. `radius` is the weapon's audibility (180 m
   * normally, 60 m suppressed), so silence is a suppressor's real reward.
   */
  hearGunshot(x: number, z: number, radius: number): number {
    let heard = 0;
    const r = Number.isFinite(radius) && radius > 0 ? radius : 0;
    if (r === 0) return 0;
    for (const b of this.bots) {
      if (!b.alive || b.downed) continue;
      if (hearShot(b.perception, { x: b.pos.x, z: b.pos.z }, { x, z }, r)) heard += 1;
    }
    return heard;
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
    // 5I: squad roles are re-derived from the roster once per frame. It is a
    // centroid plus two extrema per team, so the cost is a handful of adds.
    for (const roster of this.rosters.values()) {
      if (roster.length > 1) assignRoles(roster);
    }

    this.ticksThisFrame = 0;
    this.decimatedThisFrame = 0;
    this.frame = (this.frame + 1) % 9;
    for (const b of this.bots) {
      const d2 = b.pos.distanceToSquared(camPos);
      // LOD: hide distant, and swap the articulated rig for its two-mesh
      // silhouette past the range where a limb is even a few pixels tall.
      const visible = d2 < 360 * 360;
      b.parts.group.visible = visible;
      b.parts.rig.setDetailed(d2 < 90 * 90);
      // Animation LOD: full rate inside the detailed silhouette ring (90 m,
      // the same distance the rig swaps to its two-mesh stand-in), 20 Hz out to
      // the visibility cut, and nothing at all past it (the rig is off screen).
      b.animDue = visible && (d2 < 90 * 90 || this.frame % 3 === 0);
      if (!b.alive) {
        // Corpses still collapse: the death animation runs without the AI.
        if (b.animDue) b.parts.rig.update(dt, b.soldierAnimation(0));
        continue;
      }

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
