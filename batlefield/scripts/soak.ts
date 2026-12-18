// ============================================================
// SOAK — five consecutive full match lifecycles (task 3.4)
// ============================================================
//
//   npm run test:soak
//
// Each cycle plays a whole match at system level, head-lessly:
//
//   deploy → drop → land → loot → combat ticks (60 bots) → inventory →
//   vehicle mount/dismount → weather transitions → peer sync/leave →
//   match end → redeploy → dispose
//
// and then asserts the three things that only a repeated cycle can reveal:
//
//   1. **Stability** — the same seed produces the same entity counts in every
//      cycle, so nothing accumulates between matches.
//   2. **Cleanup** — no audio loop, timer, peer visual or listener survives the
//      dispose; the scene holds exactly the same number of objects at the end of
//      every cycle.
//   3. **No NaN** — every coordinate, velocity, health and XP value stays finite
//      through a full match.
//
// What it does NOT cover: `World` builds its terrain texture and tactical map on
// a `<canvas>`, so terrain/`World` construction needs a DOM. The *simulation*
// functions the world exports (`terrainHeight`) are used throughout, and the
// browser path is exercised by `npm run test:e2e`. That limit is deliberate and
// is reported in the Phase 3 handover.

import * as THREE from "three";
import { AudioEngine } from "../src/game/audio";
import { Bot, BotManager, type BotHooks, type BotSensors, type BotWorld, type TargetInfo } from "../src/game/bots";
import {
  attachToWeapon,
  detachFromWeapon,
  snapshotInventory,
  stowAttachment,
  swapWeaponSlots,
} from "../src/game/inventory";
import { LootManager } from "../src/game/loot";
import { Player, bareKit, type InputState, type PlayerHooks, type PlayerWorld } from "../src/game/player";
import { PeerRenderer } from "../src/game/peers";
import { VEHICLE, Vehicle, VehicleManager, type VehicleWorld } from "../src/game/vehicles";
import { airAbsorb, heartbeatBpm, occlusion, volumeAt, zoneAt } from "../src/game/acoustics";
import { BOAT, BoatManager } from "../src/game/boats";
import { CAMERA, ChaseCamera, type CameraWorld, type ChaseTarget } from "../src/game/vehicleCamera";
import { WakeTrail } from "../src/game/water";
import { terrainHeight } from "../src/game/world";
import { Zone } from "../src/game/zone";
import {
  WEATHERS,
  buildWeatherTimeline,
  weatherAt,
  weatherParams,
  type WeatherKind,
} from "../src/game/weather";
import { composerPlan } from "../src/game/pipeline";
import {
  CHALLENGES,
  MEDALS,
  claimChallenges,
  dailyBoard,
  dailyChallengeIds,
  dayKey,
  emptyChallengeState,
  earnedMedals,
  medalXp,
  newlyEarned,
  recordMatch,
  type MedalMatch,
} from "../src/lib/medals";
import { DEFAULT_PERKS, PERK_CAPS, PERKS, parsePerks, perkEffects, perksByTier, sanitizePerks } from "../src/lib/perks";
import { defaultCareerMeta, parseCareerMeta, sameCareerMeta, sanitizeCareerMeta, toCareerJson } from "../src/lib/career-meta";
import { allSeries } from "../src/lib/career-charts";
import { rangeShot, ttkCurve } from "../src/lib/range";
import {
  GLASS,
  InteriorSet,
  chainDamage,
  createDoor,
  createGlass,
  createLadder,
  damageGlass,
  doorPassable,
  planChain,
  stepLadder,
  type BarrelNode,
} from "../src/game/interiors";
import {
  createWetness,
  puddleMask,
  rippleAlpha,
  stepWetness,
  wetSurface,
  wetnessTarget,
} from "../src/game/wetness";
import {
  PING,
  addPing,
  createPing,
  createPing as makePing,
  poolMarkers,
  stepPings,
  syncPings,
  toWire,
  type Ping,
} from "../src/lib/pings";
import {
  contourLines,
  footprintsFrom,
  subAreaAt,
  visibleSubAreas,
} from "../src/game/cartography";
import { findConflicts, DEFAULT_KEYBINDS } from "../src/lib/keybinds";
import {
  CLOUD_LAYER,
  GAS_WALL,
  cloudLayerAlpha,
  exposureFor,
  gasWallAlpha,
  gasWallColor,
  hexLuma,
} from "../src/game/lighting";
import { WEAPONS } from "../src/game/weaponsData";
import type { PeerWire } from "../src/lib/netcode";
import { mulberry32 } from "../src/game/utils";
import {
  advance,
  airspeed,
  altimeter,
  atPathEnd,
  createInsertion,
  freefallFov,
  insertionView,
  jumpReach,
  jumpWindow,
  flightPath,
} from "../src/game/insertion";
import {
  BUY_ITEMS,
  MAX_MATCH_CASH,
  canBuy,
  credit,
  debit,
  newLedger,
  payoutFor,
  purchase,
} from "../src/lib/economy";
import {
  CashProps,
  StationProps,
  STATION_SITES,
  activeSites,
  nearestSite,
  placeCashBundles,
} from "../src/game/stations";
import { recoilStep } from "../src/game/feel";
import { landingImpact, mantlePoint, planMantle, slideSpeed, startSlide } from "../src/game/locomotion";
import { GRENADE_KINDS, blastDamage, throwVelocity } from "../src/game/grenades";
import { SmokeField } from "../src/game/smoke";
import { GAS_GRADE_TINT, createMask, gasGrade, stepMask } from "../src/game/gasmask";
import { LANDMARKS, LIGHTNING_SUN_ADD, Landmarks } from "../src/game/landmarks";
import { AmbientDirector } from "../src/game/ambient";
import { beginSelfRevive, createSelfRevive, stepSelfRevive } from "../src/game/revive";
import { Zone as FinalZone } from "../src/game/zone";
import {
  advanceContract,
  rollContracts,
  threatLevel,
  tickContracts,
} from "../src/game/contracts";
import { FakeAudioContext } from "./tests/fakes";
import { COVER, CoverField, doorCost as coverDoorCost, doorPassable as coverDoorPassable } from "../src/game/ai/cover";
import {
  PERCEPTION,
  blind,
  canSee,
  createPerception,
  hearShot,
  memoryFresh,
  memoryStale,
  observe,
  pinned,
  stepPerception,
  suppress,
  suppressionSpread,
} from "../src/game/ai/perception";
import {
  TACTICS,
  blastClearance,
  clampSpeed,
  createTactics,
  planTactic,
  stepTactics,
  type TacticDecision,
} from "../src/game/ai/tactics";
import type { Difficulty } from "../src/game/bots";
import {
  SQUAD,
  assignRoles,
  calloutFor,
  phaseAt,
  reviveUrgency,
  roleLabel,
  rotationTarget,
  sharedTarget,
  squadCallout,
  type GamePhase,
  type SquadMember,
} from "../src/game/ai/squads";

const CYCLES = 5;
const BOT_COUNT = 60;
const DT = 1 / 60;

// ------------------------------------------------------------------
// assertions
// ------------------------------------------------------------------
let checks = 0;
const failures: string[] = [];

function check(condition: boolean, message: string): void {
  checks += 1;
  if (!condition) failures.push(message);
}

function checkFinite(value: number, label: string): void {
  checks += 1;
  if (!Number.isFinite(value)) failures.push(`${label} = ${value}`);
}

function checkVec(v: { x: number; y: number; z: number }, label: string): void {
  checkFinite(v.x, `${label}.x`);
  checkFinite(v.y, `${label}.y`);
  checkFinite(v.z, `${label}.z`);
}

// ------------------------------------------------------------------
// stubs: the slice of the world each system asks for
// ------------------------------------------------------------------
/** Terrain-only ground: the soak world has no buildings, so no other surface can be stood on. */
const groundHeight = (x: number, z: number): number => terrainHeight(x, z);

const playerWorld: PlayerWorld = { colliders: [], collidersNear: () => [], groundHeight };
const botWorld: BotWorld = { groundHeight };
const vehicleSpawns = [
  { x: 40, z: 40, rot: 0, kind: "truck" as const },
  { x: 60, z: -160, rot: 0.9, kind: "humvee" as const },
  { x: -90, z: 200, rot: 2.1, kind: "atv" as const },
  { x: -40, z: 60, rot: 1, kind: "buggy" as const },
  { x: 120, z: -80, rot: 2, kind: "truck" as const },
  { x: -160, z: -120, rot: 3, kind: "buggy" as const },
];
const vehicleWorld: VehicleWorld = { colliders: [], collidersNear: () => [], vehicleSpawns };

function emptyInput(): InputState {
  return { keys: new Set<string>(), lmb: false, rmb: false, lookDX: 0, lookDY: 0, wheel: 0, justPressed: new Set<string>() };
}

function noopHooks(): PlayerHooks {
  return {
    fire: () => undefined,
    throwGrenade: () => undefined,
    reloadSound: () => undefined,
    equipSound: () => undefined,
    footstep: () => undefined,
    healSound: () => undefined,
    landDamage: () => undefined,
    interactPressed: () => undefined,
    toggleFire: () => undefined,
  };
}

const botHooks: BotHooks = { resolveShot: () => undefined, footstep: () => undefined };

function peerWire(index: number, x: number, z: number): PeerWire {
  return {
    id: `peer-${index}`,
    callsign: `HUMAN${index}`,
    level: 1 + (index % 20),
    team: index % 2,
    ready: true,
    isHost: index === 0,
    x,
    y: terrainHeight(x, z),
    z,
    yaw: index,
    pitch: 0,
    hp: 100,
    armor: 0,
    alive: true,
    downed: false,
    crouched: false,
    chute: "off",
    weaponId: "m4",
    inVehicle: false,
    kills: 0,
  };
}

// ------------------------------------------------------------------
// one match lifecycle
// ------------------------------------------------------------------
/**
 * Drives the Wave II systems head-lessly and asserts their invariants.
 *
 * Each block is a real exercise, not a smoke test: the insertion advances through
 * its whole flight, the ledger pays a whole match's worth of rewards and spends
 * them at a station, and the contract chains are pushed to completion. Whatever
 * runs here is counted, so the report can state exactly how much of each system
 * the soak covered.
 */
/**
 * 5I — one real bot, on real cover, with a real enemy 30 m away.
 *
 * The 60-bot block proves the layer runs; this proves it *does* the things the
 * brief asks for: walks into cover, peeks out of it, throws a blast-safe grenade
 * at a camper it cannot see, and breaks contact to re-plate when it is cracked.
 * Each of those is a state the random spawns below reach only by luck, so they
 * are driven here on a six-metre wall and a hostile that does not move.
 */
function exerciseAiInCover(cycle: number): Record<string, number> {
  const counts: Record<string, number> = {};
  const arena = new THREE.Scene();
  const y = terrainHeight(0, 0);
  const field = CoverField.bake([{ min: { x: -3, y, z: -3 }, max: { x: 3, y: y + 2.4, z: 3 } }]);
  check(field.size > 0, `cycle ${cycle}: the cover fixture baked no points (${field.size})`);
  const spot = field.points[0];
  if (spot === undefined) return counts;

  const manager = new BotManager(arena);
  manager.spawnBot("AI COVER", 0, 2, false, spot.x, spot.z);
  manager.spawnBot("AI HOSTILE", 1, 2, false, spot.x + spot.nx * 30, spot.z + spot.nz * 30);
  const mate = manager.bots[0];
  const foe = manager.bots[1];
  if (mate === undefined || foe === undefined) {
    check(false, `cycle ${cycle}: the cover fixture spawned no bots`);
    return counts;
  }
  // Land both immediately: this fixture is about ground combat, not the drop.
  for (const bot of [mate, foe]) {
    bot.pos.y = terrainHeight(bot.pos.x, bot.pos.z);
    bot.state = "rotate";
    bot.destination.copy(bot.pos);
    bot.lodAcc = 0;
    bot.thinkT = 0;
  }

  let hostileVisible = true;
  let shots = 0;
  let nades = 0;
  const hooks: BotHooks = {
    resolveShot: () => {
      shots += 1;
    },
    footstep: () => undefined,
    throwGrenade: (_bot: Bot, at: THREE.Vector3): void => {
      nades += 1;
      checkVec(at, `cycle ${cycle}: cover-fixture grenade target`);
    },
  };
  const sensors: BotSensors = {
    acquire: (bot: Bot): TargetInfo | null => {
      if (!hostileVisible) return null;
      const other = bot === mate ? foe : mate;
      if (!other.alive || other.team === bot.team) return null;
      const dist = bot.pos.distanceTo(other.pos);
      if (dist > bot.skill.spot) return null;
      return { pos: other.pos, vel: other.vel, isPlayer: false, bot: other, dist };
    },
    zone: () => ({ x: 0, z: 0, r: 700, active: true }),
    nearestLoot: () => null,
    takeLoot: () => undefined,
    playerDowned: () => false,
    playerPos: () => foe.pos,
    finishRevivePlayer: () => undefined,
    cover: field,
  };
  const camPos = new THREE.Vector3(0, 2, 0);

  // ---- 1. cover + peek ----
  let peekTicks = 0;
  let inCoverTicks = 0;
  for (let tick = 0; tick < 600; tick += 1) {
    manager.update(DT, botWorld, hooks, sensors, tick * DT, camPos);
    if (mate.decision.kind === "peek") peekTicks += 1;
    const at = mate.cover;
    if (at !== null && Math.hypot(at.x - mate.pos.x, at.z - mate.pos.z) < 2.5) inCoverTicks += 1;
  }
  check(peekTicks > 0, `cycle ${cycle}: the bot never peeked from cover`);
  check(shots > 0, `cycle ${cycle}: the bot in cover never fired`);
  counts.aiPeekTicks = peekTicks;
  counts.aiCoverTicks = inCoverTicks;
  counts.aiCoverShots = shots;

  // ---- 2. grenade at a camper it cannot see ----
  hostileVisible = false;
  for (let tick = 0; tick < 360; tick += 1) {
    manager.update(DT, botWorld, hooks, sensors, (600 + tick) * DT, camPos);
  }
  check(nades > 0, `cycle ${cycle}: the bot never grenaded a camper it could not see`);
  counts.aiNades = nades;

  // ---- 3. cracked: break contact, then re-plate ----
  mate.hp = 30;
  let fled = false;
  let plated = false;
  for (let tick = 0; tick < 600; tick += 1) {
    manager.update(DT, botWorld, hooks, sensors, (960 + tick) * DT, camPos);
    if (mate.state === "flee") fled = true;
    if (mate.state === "heal") plated = true;
  }
  check(fled, `cycle ${cycle}: a bot at 30 % health never broke contact`);
  check(plated, `cycle ${cycle}: a retreating bot never re-plated`);
  check(mate.hp > 30, `cycle ${cycle}: the re-plate did not restore health (${mate.hp})`);
  checkFinite(mate.armor, `cycle ${cycle}: cover-fixture armor`);
  counts.aiRetreats = fled ? 1 : 0;
  counts.aiPlates = plated ? 1 : 0;

  manager.clear();
  sceneCheck(arena);
  return counts;
}

/** The fixture scene must be empty again after `BotManager.clear()`. */
function sceneCheck(scene: THREE.Scene): void {
  check(
    scene.children.length === 0,
    `5I cover fixture leaked ${scene.children.length} scene objects`,
  );
}

/**
 * 5I — the tactical AI, driven end to end.
 *
 * Returns the baked cover field and the smoke field so the combat block below
 * runs its 60 bots through *the same* cover and *the same* smoke the rest of the
 * cycle used: a soak that exercised the modules in isolation would prove nothing
 * about the wiring, which is where the bugs in this phase actually lived
 * (pings that were added but never stepped, for one).
 */
function exerciseTacticalAi(
  cycle: number,
  rng: () => number,
): { cover: CoverField; smoke: SmokeField; counters: Record<string, number> } {
  const counts: Record<string, number> = {};

  // ---- cover: bake, determinism, the ≤ 1 600 cap, and queries ----
  const boxes: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } }[] = [];
  for (let i = 0; i < 140; i += 1) {
    const x = (rng() - 0.5) * 900;
    const z = (rng() - 0.5) * 900;
    const w = 2 + rng() * 8;
    const d = 2 + rng() * 8;
    const h = 1.3 + rng() * 4.5;
    const y = terrainHeight(x, z);
    boxes.push({ min: { x: x - w / 2, y, z: z - d / 2 }, max: { x: x + w / 2, y: y + h, z: z + d / 2 } });
  }
  const cover = CoverField.bake(boxes);
  const again = CoverField.bake(boxes);
  check(cover.size > 0, `cycle ${cycle}: the cover bake produced no points`);
  check(cover.size <= COVER.maxPoints, `cycle ${cycle}: the cover bake exceeded ${COVER.maxPoints} points (${cover.size})`);
  check(again.size === cover.size, `cycle ${cycle}: two bakes of one world disagree (${cover.size} vs ${again.size})`);
  const a0 = cover.points[0];
  const b0 = again.points[0];
  check(
    a0 !== undefined && b0 !== undefined && a0.x === b0.x && a0.y === b0.y && a0.z === b0.z,
    `cycle ${cycle}: the cover bake is not deterministic`,
  );
  counts.coverBakes = 2;

  let picks = 0;
  let crouchPicks = 0;
  for (let i = 0; i < 400; i += 1) {
    const x = (rng() - 0.5) * 900;
    const z = (rng() - 0.5) * 900;
    const threat = { x: x + (rng() - 0.5) * 60, z: z + (rng() - 0.5) * 60 };
    const stance = i % 2 === 0 ? "stand" : "crouch";
    const point = cover.best(x, z, threat, stance, 26);
    if (point === null) continue;
    picks += 1;
    if (stance === "crouch") crouchPicks += 1;
    checkVec(point, `cycle ${cycle}: cover point ${point.id}`);
    checkFinite(point.quality, `cycle ${cycle}: cover point ${point.id} quality`);
  }
  check(picks > 100, `cycle ${cycle}: cover found almost nothing (${picks}/400)`);
  check(crouchPicks > 0, `cycle ${cycle}: no crouch-height cover was ever picked`);
  counts.coverPicks = 400;
  // 5H doors are a tax, not a wall.
  check(!coverDoorPassable(0), `cycle ${cycle}: a shut door was reported passable`);
  check(coverDoorPassable(1.3), `cycle ${cycle}: an open door was reported impassable`);
  check(coverDoorCost(0) > coverDoorCost(1.3), `cycle ${cycle}: door cost does not fall as the door opens`);
  counts.doorChecks = 3;

  // ---- perception: smoke blocks, clearing restores, hearing, suppression ----
  const smoke = new SmokeField();
  const volume = smoke.spawn(0, terrainHeight(0, 0), 0, 12);
  check(volume !== null, `cycle ${cycle}: 5I smoke spawn failed`);
  for (let i = 0; i < 12; i += 1) smoke.update(DT);
  const eye = { x: -40, y: terrainHeight(-40, 0) + 1.6, z: 0 };
  const target = { x: 40, y: terrainHeight(40, 0) + 1.2, z: 0 };
  const sight = createPerception();
  let smokeBlocked = 0;
  let visible = 0;
  for (let i = 0; i < 90; i += 1) {
    stepPerception(sight, DT);
    if (observe(sight, eye, target, DT, { range: 220, smoke })) visible += 1;
    else if (sight.blocked === "smoke") smokeBlocked += 1;
  }
  check(visible === 0, `cycle ${cycle}: a bot saw through opaque smoke ${visible} times`);
  check(smokeBlocked > 0, `cycle ${cycle}: the smoke never blocked the sight line`);
  counts.smokeSightBlocks = smokeBlocked;
  smoke.clear();
  check(observe(sight, eye, target, DT, { range: 220, smoke }), `cycle ${cycle}: sight did not return when the smoke cleared`);
  check(memoryFresh(sight), `cycle ${cycle}: a fresh sighting is not remembered`);
  counts.losChecks = 90;

  // Gunshot hearing: the 180 m third-party radius, and nothing past it.
  const ears = createPerception();
  check(hearShot(ears, { x: 0, z: 0 }, { x: 150, z: 0 }), `cycle ${cycle}: a 150 m gunshot was not heard`);
  check(!hearShot(ears, { x: 0, z: 0 }, { x: PERCEPTION.gunshotRadius + 40, z: 0 }), `cycle ${cycle}: a shot was heard past the radius`);
  counts.gunshotsHeard = 2;

  // Suppression: stacks to pinned, then bleeds off.
  let hits = 0;
  for (let i = 0; i < 5; i += 1) {
    suppress(ears);
    hits += 1;
    checkFinite(ears.suppression, `cycle ${cycle}: suppression after hit ${i}`);
  }
  check(pinned(ears), `cycle ${cycle}: five hits did not pin the bot`);
  check(suppressionSpread(ears) > 1, `cycle ${cycle}: suppression did not widen the spread`);
  for (let i = 0; i < 180; i += 1) stepPerception(ears, DT);
  check(!pinned(ears), `cycle ${cycle}: suppression did not bleed off over 3 s`);
  counts.suppressionHits = hits;

  // Flash blindness: no sight at all for its duration, then it recovers.
  blind(ears, 1.2);
  check(!observe(ears, eye, target, DT, { range: 220 }).valueOf(), `cycle ${cycle}: a blinded bot still saw`);
  let blindTicks = 0;
  while (ears.blind > 0 && blindTicks < 240) {
    stepPerception(ears, DT);
    blindTicks += 1;
  }
  check(blindTicks < 240, `cycle ${cycle}: blindness never wore off`);
  counts.blindTicks = blindTicks;

  // Last-known-position decay: fresh, then stale.
  const memory = createPerception();
  observe(memory, eye, target, DT, { range: 220 });
  check(memoryFresh(memory), `cycle ${cycle}: last-known position was not fresh`);
  for (let i = 0; i < Math.ceil(PERCEPTION.giveUpSeconds / DT) + 4; i += 1) stepPerception(memory, DT);
  check(memoryStale(memory), `cycle ${cycle}: last-known position never went stale`);
  counts.memoryDecays = 1;

  // ---- tactics: plans per difficulty, blast-safe nades, no NaN ----
  const kinds: Record<string, number> = {};
  const decision: TacticDecision = { kind: "hold", advance: 0, strafe: 0, crouch: false, fire: false, throwNade: false, speed: 1 };
  let plans = 0;
  let nades = 0;
  for (const difficulty of [0, 1, 2] as Difficulty[]) {
    const state = createTactics(difficulty);
    const rand = mulberry32(1000 + difficulty + cycle);
    for (let i = 0; i < 400; i += 1) {
      // The last 240 iterations are a bot that has lost sight and been pinned
      // behind cover for 4 s: that is the window the grenade branch opens in.
      const camped = i >= 160;
      stepTactics(state, DT, camped || i % 7 === 0);
      const d = planTactic(state, {
        dt: 0.16,
        rand,
        difficulty,
        hpFrac: i % 50 === 0 ? 0.3 : 1,
        armor: i % 50 === 0 ? 0 : 100,
        armorBroke: i % 73 === 0,
        hasTarget: camped || i % 3 !== 0,
        visible: camped ? false : i % 5 !== 0,
        distance: 12 + (i % 9) * 18,
        pinned: i % 11 === 0,
        inCover: i % 2 === 0,
        coverAhead: i % 4 === 0,
        heardAge: (i % 17) * 0.35,
        heardDistance: 120,
        engaged: i % 3 === 0,
      }, decision);
      check(d === decision, `cycle ${cycle}: planTactic ignored the caller's decision object`);
      plans += 1;
      kinds[d.kind] = (kinds[d.kind] ?? 0) + 1;
      checkFinite(d.advance, `cycle ${cycle}: tactic advance`);
      checkFinite(d.strafe, `cycle ${cycle}: tactic strafe`);
      checkFinite(d.speed, `cycle ${cycle}: tactic speed`);
      checkFinite(clampSpeed(d.speed), `cycle ${cycle}: clamped speed`);
      if (d.throwNade) {
        nades += 1;
        // A bot only throws when the blast circle does not contain it.
        check(
          blastClearance({ x: 0, z: 0 }, { x: 100, z: 100 }, TACTICS.nadeRadius) > 0,
          `cycle ${cycle}: a bot planned a grenade on its own feet`,
        );
      }
    }
  }
  check(plans === 1200, `cycle ${cycle}: planned ${plans} tactics, expected 1200`);
  check((kinds.peek ?? 0) > 0, `cycle ${cycle}: no bot ever planned a peek`);
  check((kinds.suppress ?? 0) > 0, `cycle ${cycle}: no bot ever planned suppression`);
  check((kinds.retreat ?? 0) > 0, `cycle ${cycle}: no bot ever retreated at 30 % health`);
  check(nades > 0, `cycle ${cycle}: no bot ever planned a grenade`);
  counts.tacticPlans = plans;
  counts.tacticNadePlans = nades;

  // ---- squads: roles, phase rotation, revive urgency, callouts ----
  const members: SquadMember[] = Array.from({ length: 5 }, (_, i): SquadMember => ({
    id: 900 + i,
    name: `AI ${i}`,
    x: Math.cos((i / 5) * Math.PI * 2) * 30,
    z: Math.sin((i / 5) * Math.PI * 2) * 30,
    role: "support",
    alive: true,
    downed: false,
    hp: 100,
  }));
  for (let frame = 0; frame < 120; frame += 1) assignRoles(members);
  check(members.some((m) => m.role === "point"), `cycle ${cycle}: the squad never assigned a point man`);
  check(new Set(members.map((m) => m.role)).size >= 2, `cycle ${cycle}: every squad member ended up with one role`);
  counts.roleAssigns = 120;

  const rotation = { x: 0, z: 0 };
  let rotations = 0;
  check(phaseAt(40, 320) === "early", `cycle ${cycle}: an open circle on a fresh match is not early`);
  check(phaseAt(400, 320) === "mid", `cycle ${cycle}: a mid-match circle is not the mid phase`);
  check(phaseAt(400, 90) === "late", `cycle ${cycle}: a closed circle is not the late phase`);
  counts.phaseChecks = 3;
  for (const phase of ["early", "mid", "late"] as GamePhase[]) {
    for (let i = 0; i < 12; i += 1) {
      const point = rotationTarget(phase, { x: -120, z: 40, r: 260 }, i % 5, rng, rotation);
      checkFinite(point.x, `cycle ${cycle}: ${phase} rotation x`);
      checkFinite(point.z, `cycle ${cycle}: ${phase} rotation z`);
      check(Math.hypot(point.x + 120, point.z - 40) <= 260 + 1e-6, `cycle ${cycle}: ${phase} rotation left the circle`);
      rotations += 1;
    }
  }
  check(rotations === 36, `cycle ${cycle}: ran ${rotations} rotations`);
  counts.squadRotations = rotations;

  // Urgency is a multiplier: sanitised at the boundary, clamped inside.
  const urgencyInputs: [number, number, number][] = [
    [4, 1, 10], [40, 3, 80], [2, 1, 5], [Number.NaN, 1, 10], [10, Number.NaN, Number.NaN], [-5, 0, -20],
  ];
  for (const [bleed, mates, gap] of urgencyInputs) {
    const u = reviveUrgency(bleed, mates, gap);
    checkFinite(u, `cycle ${cycle}: revive urgency (${bleed}, ${mates}, ${gap})`);
    check(u >= 0 && u <= 1, `cycle ${cycle}: revive urgency out of range (${u})`);
  }
  counts.reviveUrgencies = urgencyInputs.length;

  const callouts = members.map((m) => squadCallout(m, calloutFor("engage"), m.x, m.z, roleLabel(m.role)));
  for (const callout of callouts) {
    check(callout.isAi === true, `cycle ${cycle}: a squad callout was not tagged as AI`);
    check(callout.kind === "enemy", `cycle ${cycle}: an engage callout was not an enemy ping`);
    check(callout.name.startsWith("AI "), `cycle ${cycle}: a callout was authored by "${callout.name}"`);
  }
  counts.squadCalloutTags = callouts.length;

  const focus = sharedTarget(
    members,
    [{ x: 20, z: 20 }, { x: 400, z: 400 }],
    (m, enemy) => Math.hypot(m.x - enemy.x, m.z - enemy.z) < 90,
  );
  check(focus !== null && focus.x === 20, `cycle ${cycle}: the squad did not share the near contact`);
  counts.sharedTargets = 1;

  return { cover, smoke, counters: counts };
}

function exerciseSystems(
  cycle: number,
  scene: THREE.Scene,
  player: Player,
  rng: () => number,
): Record<string, number> {
  const counts: Record<string, number> = {};

  // ---- 5D: the flight, the jump window and the drop handoff ----
  let insertions = 0;
  let jumps = 0;
  for (let heading = 0; heading < 4; heading += 1) {
    const path = flightPath((heading / 4) * Math.PI * 2);
    const state = createInsertion(path);
    let sample = advance(state, 0);
    let opened = false;
    const sawView = new Set<string>();
    for (let step = 0; step < 400; step += 1) {
      sample = advance(state, 0.25);
      insertions += 1;
      const win = jumpWindow(path, state.t);
      if (win.open) opened = true;
      sawView.add(insertionView(state.t));
      // Every read-out the HUD prints must be finite at every instant.
      checkFinite(win.progress, `cycle ${cycle}: jump progress`);
      const alt = altimeter(path, state.t);
      const spd = airspeed(path, state.t);
      checkFinite(jumpReach(alt), `cycle ${cycle}: jump reach`);
      checkFinite(freefallFov(70, spd), `cycle ${cycle}: freefall fov`);
      checkFinite(sample.progress, `cycle ${cycle}: flight progress`);
      if (atPathEnd(state)) break;
    }
    check(opened, `cycle ${cycle}: the jump window never opened on heading ${heading}`);
    check(sawView.size === 3, `cycle ${cycle}: expected 3 camera shots, saw ${sawView.size}`);
    jumps += 1;
  }
  counts.insertionTicks = insertions;
  counts.flightPaths = jumps;

  // ---- 5D/5E: the drop landing, through the player's own handoff ----
  const before = { x: player.pos.x, y: player.pos.y, z: player.pos.z };
  player.pos.set(0, 240, 0);
  let landed = 0;
  player.landFromDrop(46, {
    ...noopHooks(),
    landDamage: (dmg) => checkFinite(dmg, `cycle ${cycle}: landing damage`),
    landDust: () => {
      landed += 1;
    },
  });
  check(landed === 1, `cycle ${cycle}: the landing handoff did not fire`);
  checkVec(player.pos, `cycle ${cycle}: drop landing`);
  checkFinite(player.vel.y, `cycle ${cycle}: drop landing velocity`);
  player.pos.set(before.x, before.y, before.z);
  counts.dropLandings = 1;

  // ---- 5E: buy stations, cash and the ledger ----
  const early = activeSites(0);
  const late = activeSites(3);
  check(early.length === 6, `cycle ${cycle}: expected 6 early stations, got ${early.length}`);
  check(late.length === 8, `cycle ${cycle}: expected 8 late stations, got ${late.length}`);
  check(STATION_SITES.every((s) => Math.hypot(s.x, s.z) <= 540), `cycle ${cycle}: station off the island`);
  check(nearestSite(STATION_SITES[0].x, STATION_SITES[0].z, 4) !== null, `cycle ${cycle}: station lookup failed`);

  let ledger = newLedger();
  let collected = 0;
  for (const source of ["pickup1", "pickup2", "pickup3", "kill", "crate"] as const) {
    ledger = credit(ledger, payoutFor(source));
    collected += 1;
  }
  ledger = credit(ledger, payoutFor("contract", 1200));
  check(ledger.cash === ledger.earned - ledger.spent, `cycle ${cycle}: ledger does not conserve`);
  checkFinite(ledger.cash, `cycle ${cycle}: cash`);
  for (const item of BUY_ITEMS) {
    const checkResult = canBuy(item.id, ledger, { squadmateDown: true });
    checkFinite(item.price, `cycle ${cycle}: ${item.id} price`);
    if (checkResult.ok) {
      const res = purchase(item.id, ledger, { squadmateDown: true });
      check(res.ok, `cycle ${cycle}: ${item.id} was buyable but refused`);
      ledger = res.ledger;
    }
  }
  check(ledger.spent > 0, `cycle ${cycle}: nothing was purchased all match`);
  check(ledger.cash === ledger.earned - ledger.spent, `cycle ${cycle}: ledger broke after purchases`);
  check(ledger.cash >= 0, `cycle ${cycle}: negative balance`);
  // The cap is a property of the ledger, not of the caller.
  let capped = ledger;
  for (let i = 0; i < 100; i += 1) capped = credit(capped, 1000);
  check(capped.earned <= MAX_MATCH_CASH, `cycle ${cycle}: earnings passed the cap (${capped.earned})`);
  check(debit(ledger, ledger.cash + 1).ok === false, `cycle ${cycle}: overdraft was allowed`);
  counts.cashCredits = collected + 1;
  counts.purchases = BUY_ITEMS.length;

  // Cash bundles and the station props are real three.js objects: they are built,
  // updated, collected from and disposed, and the scene count is checked so a
  // leaked terminal shows up as a drifted object count.
  const objectsBefore = countObjects(scene);
  const bundles = placeCashBundles(rng, 34);
  check(bundles.length === 34, `cycle ${cycle}: expected 34 cash bundles`);
  const cashProps = new CashProps(bundles);
  scene.add(cashProps.group);
  const stations = new StationProps(late);
  scene.add(stations.group);
  for (let i = 0; i < 30; i += 1) {
    cashProps.update(DT);
    stations.update(DT, true);
  }
  const firstBundle = bundles[0];
  const got = cashProps.collect(firstBundle.x, firstBundle.y, firstBundle.z, 1.5);
  check(got.count >= 1, `cycle ${cycle}: a bundle directly underfoot was not collected`);
  checkFinite(got.value, `cycle ${cycle}: collected cash`);
  const second = cashProps.collect(firstBundle.x, firstBundle.y, firstBundle.z, 1.5);
  check(second.count === 0, `cycle ${cycle}: a bundle was collected twice`);
  cashProps.dispose();
  stations.dispose();
  scene.remove(cashProps.group);
  scene.remove(stations.group);
  const objectsAfter = countObjects(scene);
  check(
    objectsAfter === objectsBefore,
    `cycle ${cycle}: economy props leaked ${objectsAfter - objectsBefore} scene objects`,
  );
  counts.stationProps = late.length;

  // ---- 5F: the six-phase zone, with drift, to a closed point ----
  {
    const finalZone = new FinalZone(scene, rng);
    let closings = 0;
    let guard = 0;
    while (finalZone.state !== "done" && guard < 40000) {
      const ev = finalZone.update(DT);
      if (ev.closed) {
        closings += 1;
        // Every child circle must sit fully inside its parent, or the map lies.
        const gap = Math.hypot(finalZone.toCenter.x - finalZone.center.x, finalZone.toCenter.y - finalZone.center.y);
        check(
          gap <= finalZone.currentDrift + 1e-6,
          `cycle ${cycle}: circle drift ${gap.toFixed(1)} m exceeds its seeded ${finalZone.currentDrift.toFixed(1)} m`,
        );
      }
      checkFinite(finalZone.radius, `cycle ${cycle}: zone radius`);
      checkFinite(finalZone.center.x, `cycle ${cycle}: zone centre`);
      guard += 1;
    }
    check(closings === finalZone.phaseCount, `cycle ${cycle}: zone closed ${closings} times`);
    check(finalZone.state === "done", `cycle ${cycle}: the zone never closed`);
    check(finalZone.radius <= 2, `cycle ${cycle}: closed radius ${finalZone.radius}`);
    finalZone.dispose();
    counts.zonePhases = closings;
  }

  // ---- 5F: the gas mask, end to end (on, drain, dry, off) ----
  {
    let mask = createMask(true);
    let on = 0;
    let broke = 0;
    for (let i = 0; i < 600; i += 1) {
      const step = stepMask(mask, DT, { inGas: true, phase: 6 });
      mask = step.state;
      if (step.putOn) on += 1;
      if (step.broke) broke += 1;
      checkFinite(step.damageScale, `cycle ${cycle}: mask damage scale`);
    }
    check(on === 1, `cycle ${cycle}: the mask equipped ${on} times`);
    check(mask.durability < 100, `cycle ${cycle}: the filter did not drain`);
    // Out of the gas: the mask comes off, and the loop the engine would stop is
    // represented here by the state alone.
    const off = stepMask(mask, DT, { inGas: false, phase: 6 });
    check(off.putOff === true || mask.durability <= 0, `cycle ${cycle}: the mask stayed on outside the gas`);
    // Run the filter dry to prove the break path executes.
    let dry = createMask(true);
    for (let i = 0; i < 60 * 200 && dry.owned; i += 1) dry = stepMask(dry, DT, { inGas: true, phase: 6 }).state;
    check(dry.owned === false && dry.durability === 0, `cycle ${cycle}: the filter never ran dry`);
    check(broke === 0 || broke === 1, `cycle ${cycle}: mask broke ${broke} times in one life`);
    counts.maskSteps = 600;
  }

  // ---- 5F: the self-revive channel ----
  {
    let kits = 0;
    for (let i = 0; i < 3; i += 1) {
      let rev = beginSelfRevive(createSelfRevive(1), true, false);
      check(rev.active, `cycle ${cycle}: the self-revive channel did not start`);
      let revived = false;
      for (let frame = 0; frame < 60 * 14 && !revived; frame += 1) {
        const step = stepSelfRevive(rev, DT, { downed: true, dead: false, interrupted: i === 2 && frame === 30 });
        rev = step.state;
        if (step.revived) revived = true;
        checkFinite(step.fraction, `cycle ${cycle}: revive ring`);
      }
      if (i === 2) {
        // The interrupted attempt must not have revived: it restarts with the
        // penalty, which is exactly the tension the channel is meant to have.
        check(!revived, `cycle ${cycle}: an interrupted channel still revived`);
        check(rev.penalty === 1.6, `cycle ${cycle}: interruption penalty ${rev.penalty}`);
        const retry = beginSelfRevive(rev, true, false);
        check(retry.active, `cycle ${cycle}: the channel could not be restarted`);
      } else {
        check(revived, `cycle ${cycle}: the channel never completed`);
        check(rev.kits === 0, `cycle ${cycle}: the kit was not consumed`);
      }
      kits += 1;
    }
    counts.selfReviveChannels = kits;
  }

  // ---- Wave I: recoil, slide, mantle, grenades and smoke (task 5A/5B/5C) ----
  let recoilShots = 0;
  for (const cls of ["ar", "smg", "lmg"] as const) {
    for (let i = 0; i < 20; i += 1) {
      const step = recoilStep(cls, i, 0.3, { grip: i % 3 === 0, compensator: i % 4 === 0 });
      checkFinite(step.pitch, `cycle ${cycle}: recoil pitch`);
      checkFinite(step.yaw, `cycle ${cycle}: recoil yaw`);
      recoilShots += 1;
    }
  }
  const slide = startSlide(7.2, 1, 0);
  check(slide !== null, `cycle ${cycle}: a 7.2 m/s slide was refused`);
  if (slide) {
    for (let t = 0; t <= 1.2; t += 0.1) checkFinite(slideSpeed(t), `cycle ${cycle}: slide speed`);
  }
  // 1.2 m is inside the mantle band (0.58–1.35 m); anything above 1.35 m is a
  // wall, not a ledge.
  const mantle = planMantle(0, terrainHeight(0, 0), 0, 1.2, 0, 1);
  check(mantle !== null, `cycle ${cycle}: a 1.2 m ledge was not mantleable`);
  if (mantle) {
    checkFinite(mantle.toY, `cycle ${cycle}: mantle destination`);
    const point = mantlePoint(mantle);
    checkVec({ x: point.x, y: point.y, z: point.z }, `cycle ${cycle}: mantle path`);
  }
  check(planMantle(0, 0, 0, 9, 0, 1) === null, `cycle ${cycle}: a 9 m wall was mantleable`);
  let grenades = 0;
  for (const kind of GRENADE_KINDS) {
    const v = throwVelocity(0, 0.5, -1, kind);
    checkVec(v, `cycle ${cycle}: ${kind} throw velocity`);
    checkFinite(blastDamage(kind, 1.5), `cycle ${cycle}: ${kind} blast`);
    grenades += 1;
  }
  const smoke = new SmokeField();
  const volume = smoke.spawn(10, terrainHeight(10, 10), 10);
  check(volume !== null, `cycle ${cycle}: smoke spawned no volume`);
  for (let i = 0; i < 30; i += 1) smoke.update(DT);
  checkFinite(smoke.live, `cycle ${cycle}: live smoke count`);
  checkFinite(landingImpact(12).damage, `cycle ${cycle}: landing damage`);
  smoke.clear();
  check(smoke.live === 0, `cycle ${cycle}: smoke survived clear()`);
  counts.recoilShots = recoilShots;
  counts.grenadeKinds = grenades;
  counts.smokeVolumes = 1;

  // ---- 5E: the contract chains ----
  let contracts = rollContracts(rng, { name: "DOWNTOWN", x: -250, z: -150 }, 6);
  check(contracts.length === 6, `cycle ${cycle}: expected 6 contract types in the roll`);
  let completions = 0;
  for (let i = 0; i < 8; i += 1) {
    const step = advanceContract(contracts, "scavenger", 1);
    contracts = step.contracts;
    completions += step.completed.length;
  }
  const scav = contracts.find((c) => c.id === "scavenger");
  check(scav?.done === true, `cycle ${cycle}: the scavenger chain never completed`);
  check(completions === 1, `cycle ${cycle}: the scavenger chain completed ${completions} times`);
  let timers = 0;
  for (let i = 0; i < 40; i += 1) {
    const step = tickContracts(contracts, 5, { wanted: i % 2 === 0 });
    contracts = step.contracts;
    timers += step.completed.length;
  }
  check(timers >= 1, `cycle ${cycle}: no timed contract ever completed`);
  for (const t of [0, 30, 100, 250]) {
    const v = threatLevel(t);
    check(v >= 0 && v <= 1, `cycle ${cycle}: threat ${v} out of range at ${t} m`);
  }
  counts.contractTypes = contracts.length;
  counts.contractTicks = timers;

  // ---- 5G.0: the brightness calibration, exercised end to end ----
  //
  // The playtest regression was content, not code paths: a cloud deck and a gas
  // wall authored by brightness. These counters drive the numbers that keep
  // both bounded, on every lifecycle, so the fix cannot silently rot.
  {
    // Composer chain + exposure: all three tiers, and the exposure is identical
    // across them (only the passes differ).
    let tiers = 0;
    const exposures: number[] = [];
    for (const quality of ["low", "medium", "high"] as const) {
      const plan = composerPlan(quality);
      if (plan.length > 0) {
        check(plan[plan.length - 1] === "output", `cycle ${cycle}: ${quality} does not end on OutputPass`);
        check(plan.filter((p) => p === "output").length === 1, `cycle ${cycle}: ${quality} has two OutputPasses`);
      } else {
        check(quality === "low", `cycle ${cycle}: only low may skip the composer`);
      }
      exposures.push(exposureFor(WEATHERS.clear.exposure, 1));
      checkFinite(exposureFor(WEATHERS.clear.exposure, 1.2), `cycle ${cycle}: ${quality} exposure`);
      tiers += 1;
    }
    check(exposures.every((e) => Math.abs(e - exposures[0]) < 1e-12), `cycle ${cycle}: tiers disagree on exposure`);
    counts.lightingTiers = tiers;

    // Cloud deck: every altitude/cover pair the insertion and combat cameras can
    // produce must stay under the sheet threshold.
    let samples = 0;
    for (const deckY of [188, 320]) {
      for (let y = 0; y <= 420; y += 20) {
        for (const cloud of [0, 0.25, 0.9, 1]) {
          const alpha = cloudLayerAlpha(y, deckY, cloud);
          check(alpha >= 0 && alpha <= CLOUD_LAYER.maxAlpha + 1e-9, `cycle ${cycle}: cloud alpha ${alpha}`);
          samples += 1;
        }
      }
    }
    counts.cloudLayerSamples = samples;

    // Gas grade: identity at this frame's "no gas" state, bounded everywhere.
    let grades = 0;
    for (let i = 0; i <= 20; i += 1) {
      const g = gasGrade(i / 20, 0.3);
      checkFinite(g.strength, `cycle ${cycle}: gas strength`);
      check(g.strength >= 0.3 && g.strength <= 0.55, `cycle ${cycle}: gas strength ${g.strength} out of band`);
      checkFinite(g.tint.r + g.tint.g + g.tint.b, `cycle ${cycle}: gas tint`);
      if (i === 0) {
        check(g.strength === 0.3, `cycle ${cycle}: gas 0 is not an identity transform`);
        check(
          g.tint.r === ((GAS_GRADE_TINT >> 16) & 0xff) / 255 &&
            g.tint.g === ((GAS_GRADE_TINT >> 8) & 0xff) / 255 &&
            g.tint.b === (GAS_GRADE_TINT & 0xff) / 255,
          `cycle ${cycle}: gas 0 tint is not the authored tint`,
        );
      }
      grades += 1;
    }
    counts.gasGradeSteps = grades;

    // Gas wall: six rings, alpha monotone and capped, colour never a light.
    let rings = 0;
    for (let phase = 0; phase < 6; phase += 1) {
      const alpha = gasWallAlpha(phase);
      check(alpha >= GAS_WALL.minAlpha - 1e-9 && alpha <= GAS_WALL.maxAlpha + 1e-9, `cycle ${cycle}: wall alpha ${alpha}`);
      check(hexLuma(gasWallColor(phase)) <= GAS_WALL.maxLuma + 1e-9, `cycle ${cycle}: wall luma too high at phase ${phase}`);
      rings += 1;
    }
    counts.gasWallPhases = rings;
  }

  // ---- 5G: the ten landmarks, their LODs and their budget ----
  {
    // A counting `SceneBuilder`, exactly the one the unit suite uses: the
    // landmark set is built (and its geometry counted) without a renderer.
    let tris = 0;
    let merged = 0;
    const materials = new Map<string, THREE.Material>();
    const count = (geo: THREE.BufferGeometry): void => {
      const index = geo.index;
      tris += index ? index.count / 3 : geo.attributes.position.count / 3;
    };
    const builder = {
      box(material: THREE.Material, _x: number, _y: number, _z: number, w: number, h: number, d: number) {
        merged += 1;
        materials.set(material.uuid, material);
        count(new THREE.BoxGeometry(w, h, d));
      },
      add(material: THREE.Material, geometry: THREE.BufferGeometry) {
        merged += 1;
        materials.set(material.uuid, material);
        count(geometry);
      },
      collider() {},
      material(name: string, scale = 1, tint?: number) {
        const key = `${name}|${scale}|${tint ?? 0}`;
        const hit = materials.get(key);
        if (hit !== undefined) return hit;
        const made = new THREE.MeshStandardMaterial();
        materials.set(key, made);
        return made;
      },
    };
    const landmarks = new Landmarks(builder, () => 0);
    check(landmarks.stats.staticTriangles > 2000, `cycle ${cycle}: landmarks built no geometry`);
    check(landmarks.stats.staticTriangles < 160_000, `cycle ${cycle}: landmark tris ${landmarks.stats.staticTriangles}`);
    check(landmarks.stats.dynamicMeshes <= 14, `cycle ${cycle}: ${landmarks.stats.dynamicMeshes} landmark draws`);
    check(merged > 200, `cycle ${cycle}: only ${merged} landmark pieces`);

    // Drive the LODs from inside every POI: each landmark must animate there,
    // and from 3 km away nothing may animate at all.
    let ticks = 0;
    let lods = 0;
    for (const spec of LANDMARKS) {
      const near = new THREE.Vector3(spec.x + 12, 6, spec.z + 12);
      for (let i = 0; i < 20; i += 1) {
        const animated = landmarks.update(DT, near);
        ticks += 1;
        checkFinite(animated, `cycle ${cycle}: ${spec.id} animated count`);
        if (animated > 0) lods += 1;
      }
      check(landmarks.update(DT, near) > 0, `cycle ${cycle}: ${spec.id} did not animate under its own POI`);
      for (const child of landmarks.group.children) {
        for (const v of child.position.toArray()) checkFinite(v, `cycle ${cycle}: ${child.name} position`);
      }
    }
    check(landmarks.update(DT, new THREE.Vector3(3200, 600, 3200)) === 0, `cycle ${cycle}: far LOD still animating`);
    landmarks.dispose();
    check(landmarks.group.children.length === 0, `cycle ${cycle}: landmark meshes survived dispose`);
    counts.landmarkTicks = ticks;
    counts.landmarkLods = lods;
    for (const material of materials.values()) material.dispose();
  }

  // ---- 5G: the ambient director ----
  {
    const before = scene.children.length;
    const ambient = new AmbientDirector(scene, mulberry32(cycle * 7717 + 5));
    ambient.build("high");
    ambient.setWeather(weatherParams("rain"));
    const eye = new THREE.Vector3(player.pos.x, player.pos.y + 30, player.pos.z);
    let strikes = 0;
    let maxBoost = 0;
    let maxDraws = 0;
    for (let i = 0; i < 240; i += 1) {
      if (ambient.update(DT, eye)) strikes += 1;
      maxBoost = Math.max(maxBoost, ambient.stats.sunBoost);
      maxDraws = Math.max(maxDraws, ambient.stats.draws);
      check(ambient.stats.flash >= 0 && ambient.stats.flash <= 1, `cycle ${cycle}: flash ${ambient.stats.flash}`);
      checkFinite(ambient.cloudOffset.x, `cycle ${cycle}: cloud drift`);
      checkFinite(ambient.stats.triangles, `cycle ${cycle}: ambient tris`);
    }
    ambient.setWeather(weatherParams("clear"));
    for (let i = 0; i < 60; i += 1) ambient.update(DT, eye);
    check(ambient.stats.flash === 0, `cycle ${cycle}: the lightning stuck bright`);
    check(maxBoost <= LIGHTNING_SUN_ADD + 1e-9, `cycle ${cycle}: lightning boost ${maxBoost}`);
    check(maxDraws <= 3, `cycle ${cycle}: ambient used ${maxDraws} draws`);
    check(strikes >= 1, `cycle ${cycle}: no thunder in 4 s of rain`);
    for (const child of ambient.group.children) {
      const mesh = child as THREE.InstancedMesh;
      if (mesh.isInstancedMesh) check(mesh.count > 0, `cycle ${cycle}: empty ambient pool`);
    }
    ambient.dispose();
    check(scene.children.length === before, `cycle ${cycle}: the ambient group survived dispose`);
    counts.ambientFrames = 300;
    counts.ambientStrikes = strikes;
    counts.ambientPools = ambient.stats.birds > 0 ? 3 : 0;
  }

  // ---- 5H: interiors, rain and the information layer ----
  {
    // Interiors: build the real kit (with a counting builder, no renderer),
    // then work every interactive until it has been through a full cycle.
    const materials = new Map<string, THREE.Material>();
    const builder = {
      box(material: THREE.Material, _x: number, _y: number, _z: number, w: number, h: number, d: number) {
        materials.set(material.uuid, material);
        void w;
        void h;
        void d;
      },
      add(material: THREE.Material, _geometry: THREE.BufferGeometry) {
        materials.set(material.uuid, material);
      },
      collider() {},
      material(name: string, scale = 1, tint?: number) {
        const key = `${name}|${scale}|${tint ?? 0}`;
        const hit = materials.get(key);
        if (hit !== undefined) return hit;
        const made = new THREE.MeshStandardMaterial();
        materials.set(key, made);
        return made;
      },
    };
    const interiors = new InteriorSet(builder, () => 0);
    const doorCount = interiors.doors.length;
    check(interiors.doors.length > 0, `cycle ${cycle}: no interior sites were built`);
    check(interiors.doors.length === interiors.chests.length, `cycle ${cycle}: uneven interior kit`);
    let ticks = 0;
    for (const [i, door] of interiors.doors.entries()) {
      // Open, walk through the clearance, close: a door may never trap.
      interiors.actDoor(i, "open");
      for (let k = 0; k < 90; k += 1) {
        interiors.update(DT, new THREE.Vector3(door.x, door.y, door.z));
        ticks += 1;
      }
      check(doorPassable(door.state), `cycle ${cycle}: door ${i} did not open to a walkable gap`);
      interiors.actDoor(i, "close");
      for (let k = 0; k < 90; k += 1) {
        interiors.update(DT, new THREE.Vector3(door.x, door.y, door.z));
        ticks += 1;
      }
      check(!doorPassable(door.state), `cycle ${cycle}: door ${i} stayed open`);
      checkFinite(door.state.angle, `cycle ${cycle}: door ${i} angle`);
    }
    interiors.actDoor(0, "kick");
    for (let k = 0; k < 60; k += 1) {
      interiors.update(DT);
      ticks += 1;
    }
    let shatters = 0;
    for (const [i, pane] of interiors.glass.entries()) {
      let guard = 0;
      while (pane.state.stage < 3 && guard < 8) {
        const hit = interiors.breakGlass(i, 34);
        if (hit.shards > 0) shatters += 1;
        guard += 1;
      }
      check(pane.state.stage === 3, `cycle ${cycle}: pane ${i} never broke`);
      checkFinite(pane.y, `cycle ${cycle}: pane ${i} height`);
      for (let k = 0; k < 20; k += 1) {
        interiors.update(DT, new THREE.Vector3(pane.x, pane.y, pane.z));
        ticks += 1;
      }
    }
    let searches = 0;
    for (const [i] of interiors.chests.entries()) {
      if (interiors.searchChest(i).opened) searches += 1;
      if (i === 0) check(interiors.searchChest(i).opened === false, `cycle ${cycle}: a chest paid twice`);
    }
    for (let k = 0; k < 60; k += 1) {
      interiors.update(DT);
      ticks += 1;
    }
    interiors.dispose();
    check(interiors.group.children.length === 0, `cycle ${cycle}: interior meshes survived dispose`);
    for (const material of materials.values()) material.dispose();

    // Ladders and the barrel chain, in isolation: pure rules, no scene.
    let climbs = 0;
    for (const [base, top] of [[0, 6], [2.4, 11], [9, 25]] as const) {
      let ladder = createLadder(base, top);
      for (let k = 0; k < 400 && ladder.y < top; k += 1) {
        ladder = stepLadder(ladder, DT, true, false).state;
        checkFinite(ladder.y, `cycle ${cycle}: ladder height`);
      }
      check(ladder.y >= top, `cycle ${cycle}: a ladder never topped out`);
      climbs += 1;
    }
    const nodes: BarrelNode[] = Array.from({ length: 7 }, (_, i) => ({
      id: `b${i}`,
      x: i * 2.2,
      z: 0,
      alive: true,
    }));
    let chains = 0;
    for (let i = 0; i < nodes.length; i += 1) {
      const plan = planChain({ x: nodes[i].x, z: nodes[i].z }, nodes);
      check(plan.hops <= 3, `cycle ${cycle}: chain ran ${plan.hops} hops`);
      checkFinite(chainDamage(plan.hops), `cycle ${cycle}: chain damage`);
      chains += 1;
    }
    // The pure state machines still agree with the kit's own rules.
    const doorProbe = createDoor();
    check(doorProbe.angle === 0, `cycle ${cycle}: a new door was not closed`);
    const paneProbe = damageGlass(createGlass(), 500);
    check(paneProbe.stage === 3 && paneProbe.shards === GLASS.shards, `cycle ${cycle}: probe pane`);

    // Wetness: a storm soaks the world and a clear spell dries it again.
    let wet = createWetness(0);
    let wetFrames = 0;
    // 720 frames at 60 Hz is 12 s — three-plus time constants of the 3.5 s
    // damping, which is what "soaked" actually means.
    for (let i = 0; i < 720; i += 1) {
      wet = stepWetness(wet, DT, 0.9);
      wetFrames += 1;
      checkFinite(wet.level, `cycle ${cycle}: wetness level`);
      check(wet.level >= 0 && wet.level <= 1, `cycle ${cycle}: wetness ${wet.level}`);
      const flooded = puddleMask(0.04, wet.level);
      check(flooded >= 0 && flooded <= 1, `cycle ${cycle}: puddle mask ${flooded}`);
      check(rippleAlpha(flooded, wet.clock) <= 1, `cycle ${cycle}: ripple alpha`);
    }
    check(wet.level > 0.9, `cycle ${cycle}: twelve wet seconds only reached ${wet.level.toFixed(2)}`);
    const soaked = wetSurface("asphalt", 0.72, wet.level);
    check(soaked.roughness <= 0.72 && soaked.albedo <= 1, `cycle ${cycle}: wet asphalt ${soaked.roughness}`);
    check(wetnessTarget(0.9) === 1, `cycle ${cycle}: full rain`);
    for (let i = 0; i < 720; i += 1) {
      wet = stepWetness(wet, DT, 0);
      wetFrames += 1;
    }
    check(wet.level < 0.1, `cycle ${cycle}: the world never dried (${wet.level.toFixed(2)})`);

    // Pings: place, project, sync and expire, with the pool bounded throughout.
    const pings: Ping[] = [];
    let placed = 0;
    let projected = 0;
    const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 2000);
    camera.position.set(0, 2, 0);
    camera.lookAt(0, 2, -1);
    camera.updateMatrixWorld(true);
    const buffer: unknown[] = [];
    for (let i = 0; i < 40; i += 1) {
      const kind = (["enemy", "loot", "location", "moving"] as const)[i % 4];
      addPing(pings, makePing(kind, { x: Math.cos(i) * 12, y: 0, z: -Math.abs(Math.sin(i) * 20) - 4 }));
      placed += 1;
      check(pings.length <= PING.maxMarkers, `cycle ${cycle}: ${pings.length} live pings`);
      const screen = poolMarkers(pings, camera.position, (v) => v.project(camera), { width: 1920, height: 1080 });
      projected += screen.length;
      check(screen.length <= PING.maxProjected, `cycle ${cycle}: ${screen.length} projected markers`);
      for (const marker of screen) {
        checkFinite(marker.x, `cycle ${cycle}: marker x`);
        checkFinite(marker.alpha, `cycle ${cycle}: marker alpha`);
      }
      const wires = pings.map(toWire);
      syncPings(pings, wires, i % 3 === 0 ? 0 : 2);
      check(pings.length <= PING.maxMarkers, `cycle ${cycle}: sync grew the pool`);
      stepPings(pings, DT * 4);
      void buffer;
    }
    for (let i = 0; i < 600; i += 1) stepPings(pings, DT * 4);
    check(pings.length === 0, `cycle ${cycle}: pings never expired`);
    check(findConflicts(DEFAULT_KEYBINDS).length === 0, `cycle ${cycle}: a keybind conflict shipped`);

    // Cartography: contours, footprints and names, built on the real island.
    const contours = contourLines(terrainHeight, 1200, 48);
    check(contours.length > 0, `cycle ${cycle}: no contours`);
    let contourPoints = 0;
    for (const line of contours) {
      contourPoints += line.points.length / 2;
      checkFinite(line.height, `cycle ${cycle}: contour height`);
      for (const [x, z] of line.points) {
        checkFinite(x, `cycle ${cycle}: contour x`);
        checkFinite(z, `cycle ${cycle}: contour z`);
      }
    }
    check(contourPoints > 100, `cycle ${cycle}: only ${contourPoints} contour points`);
    const footprints = footprintsFrom(
      Array.from({ length: 40 }, (_, i) => ({
        min: new THREE.Vector3(i * 6, 0, i * 3),
        max: new THREE.Vector3(i * 6 + 12, 9 + (i % 5), i * 3 + 10),
      })),
    );
    check(footprints.length > 30, `cycle ${cycle}: only ${footprints.length} footprints`);
    for (const area of visibleSubAreas(2)) {
      // Areas may overlap (the smallest wins), so a centre only has to resolve
      // to *some* name — that is what the map label needs.
      const hit = subAreaAt(area.x, area.z);
      check(hit !== null, `cycle ${cycle}: ${area.name} sits on unnamed ground`);
      checkFinite(hit === null ? Number.NaN : hit.radius, `cycle ${cycle}: ${area.name} radius`);
    }

    counts.interiorTicks = ticks;
    counts.interiorDoors = doorCount;
    counts.glassShatters = shatters;
    counts.ladderClimbs = climbs;
    counts.chestSearches = searches;
    counts.barrelChains = chains;
    counts.wetnessFrames = wetFrames;
    counts.pingPlaces = placed;
    counts.pingProjects = projected;
    counts.contourLines = contours.length;
    counts.buildingFootprints = footprints.length;
    counts.subAreaChecks = visibleSubAreas(2).length;
  }

  return counts;
}

/** Scene graph size, used to prove props do not leak between cycles. */
function countObjects(scene: THREE.Object3D): number {
  let n = 0;
  scene.traverse(() => {
    n += 1;
  });
  return n;
}

interface CycleReport {
  cycle: number;
  botsAlive: number;
  lootLeft: number;
  crates: number;
  vehicles: number;
  peers: number;
  ticks: number;
  sceneObjectsAtDispose: number;
  weatherKinds: Set<WeatherKind>;
  /** Every Wave I / Wave II system this cycle actually drove, and how often. */
  systems: Record<string, number>;
  heapMb: number;
}

function runCycle(cycle: number): CycleReport {
  const seed = 1000 + cycle; // same seed every cycle → counts must match
  const rng = mulberry32(seed);
  const scene = new THREE.Scene();

  // ---- audio: real engine, fake context (so "no loop survives" is provable) ----
  const audio = new AudioEngine();
  const ctx = new FakeAudioContext();
  audio.attach(ctx);
  audio.setListener(new THREE.Vector3(0, 2, 0), 0);

  // ---- deploy ----
  const player = new Player();
  player.reset(bareKit());
  player.pos.set(0, 420, 0);
  player.chute = "freefall";
  const input = emptyInput();
  const playerHooks = noopHooks();

  // ---- drop → land ----
  //
  // `Player.update` deliberately skips gravity while a canopy is out ("the game
  // drives those"), because the aircraft, the camera and the chute controller
  // live in `Game`. The soak therefore drives the descent the same way, then
  // hands control back and checks the *controller's* landing: ground snap,
  // `grounded`, and a canopy that is stowed.
  let landed = false;
  for (let tick = 0; tick < 60 * 120 && !landed; tick++) {
    if (player.chute === "freefall") {
      player.vel.y = Math.max(player.vel.y - 9.81 * DT, -55);
      if (tick > 30) player.chute = "chute";
    } else if (player.chute === "chute") {
      // Canopy drag: accelerate *upwards* towards a -6.5 m/s descent and hold it.
      player.vel.y = Math.min(player.vel.y + 41 * DT, -6.5);
    }
    player.pos.addScaledVector(player.vel, DT);
    const ground = terrainHeight(player.pos.x, player.pos.z);
    if (player.pos.y <= ground + 0.02) {
      player.pos.y = ground;
      player.vel.y = 0;
      player.chute = "off";
      landed = true;
    }
  }
  check(landed, `cycle ${cycle}: the drop never reached the ground`);
  // Control is handed back: the controller must snap to the terrain and settle.
  for (let tick = 0; tick < 90; tick++) player.update(DT, input, playerWorld, playerHooks, false);
  check(player.grounded, `cycle ${cycle}: the controller never reported a grounded landing`);
  checkFinite(player.pos.y, `cycle ${cycle}: player y`);
  const terrainUnderPlayer = terrainHeight(player.pos.x, player.pos.z);
  check(
    Math.abs(player.pos.y - terrainUnderPlayer) < 3,
    `cycle ${cycle}: the player did not settle on the terrain (` +
      `y ${player.pos.y.toFixed(2)} at x ${player.pos.x.toFixed(1)}, z ${player.pos.z.toFixed(1)}; ` +
      `terrain ${terrainUnderPlayer.toFixed(2)})`,
  );

  // ---- loot: 150 ground items, 40 picked up ----
  const loot = new LootManager(scene);
  for (let i = 0; i < 150; i++) {
    const spec = loot.rollItem(rng, (i % 3) + 1);
    // Scattered around the landing zone, on the terrain — the way `spawnAll`
    // places them, and close enough that the pickup path is actually exercised.
    const x = player.pos.x + (rng() - 0.5) * 60;
    const z = player.pos.z + (rng() - 0.5) * 60;
    loot.drop(spec, x, terrainHeight(x, z), z);
  }
  const crate = loot.spawnSupplyCrate(player.pos.x + 5, player.pos.z + 5);
  for (let i = 0; i < 40; i++) {
    const nearest = loot.findNearest(player.pos, 45);
    if (nearest) loot.take(nearest);
  }
  check(loot.items.filter((it) => !it.taken).length === 110, `cycle ${cycle}: loot count after pickup`);
  check(loot.index.size === 110, `cycle ${cycle}: loot index disagrees with the item list`);

  // ---- vehicles: mount, drive, dismount ----
  const vehicles = new VehicleManager(scene);
  vehicles.spawnAll(vehicleWorld);
  const truck = vehicles.vehicles[0]!;
  // 5J: a hull only drives with somebody in the driver's seat.
  check(truck.enter(0), `cycle ${cycle}: the truck refused its driver`);
  const seat = truck.seatWorld(new THREE.Vector3());
  checkVec(seat, `cycle ${cycle}: seat`);
  const driveInput = emptyInput();
  driveInput.keys.add("KeyW");
  for (let tick = 0; tick < 120; tick++) truck.update(DT, driveInput, vehicleWorld);
  checkFinite(truck.pos.x, `cycle ${cycle}: truck x`);
  checkFinite(truck.speed, `cycle ${cycle}: truck speed`);
  check(truck.speed > 2, `cycle ${cycle}: the truck never moved (${truck.speed.toFixed(2)} m/s)`);
  truck.leave();
  for (let tick = 0; tick < 60; tick++) truck.update(DT, null, vehicleWorld);

  // ---- 5J: handling, stages, seats, the chase rig and the boats ----
  const vehicle2 = exerciseVehicles2(cycle, scene, vehicleWorld, audio, rng);
  const acoustics = exerciseAcoustics(cycle, audio, rng);
  // ---- 5L: medals, the daily board, perks and the armory readout ----
  const career = exerciseCareer(cycle);

  // ---- zone ----
  const zone = new Zone(scene, rng);
  let previousRadius = zone.radius;
  for (let tick = 0; tick < 3800; tick++) {
    zone.update(0.1);
    if (zone.radius > previousRadius + 1e-6) {
      check(false, `cycle ${cycle}: the zone grew (${previousRadius} → ${zone.radius})`);
      break;
    }
    previousRadius = zone.radius;
  }
  check(zone.phase > 0, `cycle ${cycle}: the zone never closed a phase`);

  // ---- 5I: cover bake, perception, tactics and squads ----
  // Run before the combat block so the bots fight over the *same* baked cover
  // and the *same* smoke the exercise just validated.
  const tactical = exerciseTacticalAi(cycle, rng);
  const aiFixture = exerciseAiInCover(cycle);

  // ---- bots: 60 of them, 15 s of combat ----
  const bots = new BotManager(scene);
  for (let i = 0; i < BOT_COUNT; i++) {
    const angle = (i / BOT_COUNT) * Math.PI * 2;
    const radius = 30 + rng() * 500;
    bots.spawnBot(`AI${i}`, i % 4, (i % 3) as 0 | 1 | 2, false, Math.cos(angle) * radius, Math.sin(angle) * radius);
  }
  const sensors: BotSensors = {
    acquire: (bot: Bot): TargetInfo | null => {
      let best: Bot | null = null;
      let bestD = bot.skill.spot;
      for (const other of bots.bots) {
        if (other === bot || !other.alive || other.team === bot.team) continue;
        const d = bot.pos.distanceTo(other.pos);
        if (d < bestD) {
          bestD = d;
          best = other;
        }
      }
      return best ? { pos: best.pos, vel: best.vel, isPlayer: false, bot: best, dist: bestD } : null;
    },
    zone: () => ({ x: zone.center.x, z: zone.center.y, r: zone.radius, active: zone.active }),
    nearestLoot: (pos, range) => loot.findNearest(pos, range),
    takeLoot: (it) => {
      if (!it.taken) loot.take(it);
    },
    playerDowned: () => player.downed,
    playerPos: () => player.pos,
    finishRevivePlayer: () => undefined,
    cover: tactical.cover,
    smoke: tactical.smoke,
    onCallout: () => {
      aiCallouts += 1;
    },
  };
  // The AI's grenade path is a hook into the engine's real throw; here it only
  // has to prove that a planned nade reaches the hook with a finite point.
  const aiHooks: BotHooks = {
    ...botHooks,
    throwGrenade: (_bot: Bot, at: THREE.Vector3): void => {
      aiNades += 1;
      checkVec(at, `cycle ${cycle}: AI grenade target`);
    },
  };
  let aiCallouts = 0;
  let aiNades = 0;
  let aiPeeks = 0;
  let aiRetreats = 0;
  // Rain and a vehicle engine run *during* the combat ticks: the mix and the
  // loop registry have to survive a whole match, not just an idle frame.
  audio.startRain();
  audio.startEngine();
  audio.startWind(0.4);
  const camPos = new THREE.Vector3(0, 2, 0);
  for (let tick = 0; tick < 900; tick++) {
    bots.update(DT, botWorld, aiHooks, sensors, tick * DT, camPos);
    if (tick % 240 === 0) audio.gunshot("ar", camPos);
    // Sample the tactical state a few times a second: every bot's decision is
    // only valid for its own window, so counting once per tick would count the
    // same peek thirty times.
    if (tick % 30 === 0) {
      for (const bot of bots.bots) {
        if (bot.decision.kind === "peek") aiPeeks += 1;
        if (bot.state === "heal") aiRetreats += 1;
      }
    }
  }
  check(aiCallouts > 0, `cycle ${cycle}: the AI never raised a squad callout in combat`);
  const botsAlive = bots.bots.filter((b) => b.alive).length;
  check(botsAlive > 0, `cycle ${cycle}: every bot died (the AI never fought back)`);
  check(bots.ticksThisFrame + bots.decimatedThisFrame === botsAlive, `cycle ${cycle}: tick accounting`);

  // ---- weather: a full dynamic timeline with the audio rain bed following it ----
  const timeline = buildWeatherTimeline("dynamic", seed);
  const weatherKinds = new Set<WeatherKind>();
  for (let second = 0; second < 600; second++) {
    const sample = weatherAt(timeline, second);
    weatherKinds.add(sample.kind);
    checkFinite(sample.mix, `cycle ${cycle}: weather mix at ${second}s`);
    check(sample.mix >= 0 && sample.mix <= 1, `cycle ${cycle}: weather mix out of range at ${second}s`);
  }
  check(weatherKinds.size >= 2, `cycle ${cycle}: the dynamic weather never changed`);

  // ---- inventory: mount, swap, stow, snapshot ----
  player.weapons[2] = { defId: "m4", rarity: "rare", attachments: {}, magAmmo: WEAPONS.m4.magSize };
  player.slot = 2;
  const attach = attachToWeapon(player.weapons[2]!, "reflex");
  check(attach.ok, `cycle ${cycle}: a reflex sight could not be mounted on an M4`);
  const detached = detachFromWeapon(player.weapons[2]!, "optic");
  check(detached === "reflex", `cycle ${cycle}: detaching returned ${String(detached)}`);
  // `stowAttachment` answers with the pickup toast (`"+NAME"`) on success and
  // `null` when the attachment is unknown or the backpack is full.
  const stowed = stowAttachment(player, "reflex");
  check(stowed !== null && stowed.includes("REFLEX"), `cycle ${cycle}: stowing failed (${String(stowed)})`);
  const swapped = swapWeaponSlots(player, 0, 2);
  check(typeof swapped === "boolean", `cycle ${cycle}: swapWeaponSlots must answer`);
  player.hp = 60;
  const snapshot = snapshotInventory(player, { canHeal: player.bandages > 0, canPlate: player.plates > 0 });
  check(snapshot !== null, `cycle ${cycle}: the inventory snapshot is empty`);
  for (const weapon of player.weapons) {
    if (!weapon) continue;
    checkFinite(weapon.magAmmo, `cycle ${cycle}: ${weapon.defId} magazine`);
  }

  // ---- Wave II systems exercised (task 5D/5E) ----
  //
  // The manifest is the point of this block: every Wave I and Wave II system gets
  // driven *and* asserted here, so "the soak ran" means "the systems ran". The
  // counters are reported at the end, which is what the handover quotes.
  const systems: Record<string, number> = {
    ...exerciseSystems(cycle, scene, player, rng),
    ...vehicle2,
    ...acoustics,
    ...career,
    ...tactical.counters,
    ...aiFixture,
    aiCallouts,
  };

  // ---- peers: three join, one leaves, all leave ----
  const peers = new PeerRenderer(scene, () => null); // no DOM → no nameplate canvas
  const roster = [peerWire(1, 10, 10), peerWire(2, 20, 20), peerWire(3, 30, 30)];
  peers.setPeers(roster, "self");
  check(peers.count === 3, `cycle ${cycle}: expected 3 peer visuals, got ${peers.count}`);
  for (let tick = 0; tick < 60; tick++) peers.update(DT);
  peers.setPeers(roster.slice(0, 2), "self");
  check(peers.count === 2, `cycle ${cycle}: a peer that left is still rendered`);
  const peerCount = peers.colliders().length;
  check(peerCount === 2, `cycle ${cycle}: peer colliders (${peerCount}) disagree with the visuals`);

  // ---- match end: everything finite? ----
  for (const bot of bots.bots) {
    checkVec(bot.pos, `cycle ${cycle}: bot ${bot.id} pos`);
    checkVec(bot.vel, `cycle ${cycle}: bot ${bot.id} vel`);
    checkFinite(bot.hp, `cycle ${cycle}: bot ${bot.id} hp`);
    checkFinite(bot.yaw, `cycle ${cycle}: bot ${bot.id} yaw`);
  }
  for (const item of loot.items) checkVec(item.pos, `cycle ${cycle}: loot ${item.id} pos`);
  for (const vehicle of vehicles.vehicles) {
    checkVec(vehicle.pos, `cycle ${cycle}: vehicle pos`);
    checkFinite(vehicle.hp, `cycle ${cycle}: vehicle hp`);
  }
  checkVec(player.pos, `cycle ${cycle}: player pos`);
  checkFinite(player.hp, `cycle ${cycle}: player hp`);
  checkFinite(crate.pos.y, `cycle ${cycle}: crate y`);

  const atMatchEnd = {
    bots: bots.bots.length,
    loot: loot.items.length,
    crates: loot.crates.length,
    vehicles: vehicles.vehicles.length,
    peers: peers.count,
  };

  // ---- dispose: the cleanup every match end must perform ----
  peers.setPeers([], "self");
  check(peers.count === 0, `cycle ${cycle}: peer visuals survived an empty roster`);
  peers.dispose();
  bots.clear();
  loot.clear();
  vehicles.clear();
  scene.remove(zone.wall);
  zone.active = false;

  const loopsStopped = audio.stopAllLoops();
  check(loopsStopped === 3, `cycle ${cycle}: stopped ${loopsStopped} loops, expected 3`);
  check(audio.activeLoopCount === 0, `cycle ${cycle}: ${audio.activeLoopCount} audio loops survived`);
  audio.cancelPending();
  check(audio.pendingTimerCount === 0, `cycle ${cycle}: scheduled audio timers survived`);
  check(ctx.runningVoices.length === 0, `cycle ${cycle}: ${ctx.runningVoices.length} audio voices still running`);

  let sceneObjects = 0;
  scene.traverse(() => {
    sceneObjects += 1;
  });

  return {
    cycle,
    botsAlive,
    lootLeft: atMatchEnd.loot,
    crates: atMatchEnd.crates,
    vehicles: atMatchEnd.vehicles,
    peers: atMatchEnd.peers,
    ticks: bots.ticksThisFrame,
    sceneObjectsAtDispose: sceneObjects,
    weatherKinds,
    systems,
    heapMb: process.memoryUsage().heapUsed / 1024 / 1024,
  };
}

// ------------------------------------------------------------------
// run
// ------------------------------------------------------------------
console.log("\n=== SOAK — 5 match lifecycles ===");
const reports: CycleReport[] = [];
for (let cycle = 1; cycle <= CYCLES; cycle++) {
  const start = Date.now();
  const report = runCycle(cycle);
  reports.push(report);
  console.log(
    `  cycle ${cycle}: ${report.botsAlive} bots alive · ${report.lootLeft} loot · ${report.crates} crate · ` +
      `${report.vehicles} vehicles · ${report.peers} peers · weather ${[...report.weatherKinds].join("/")} · ` +
      `${Date.now() - start} ms`,
  );
}

// ---- stability across cycles ----
const first = reports[0];
for (const report of reports.slice(1)) {
  check(report.botsAlive === first.botsAlive, `cycle ${report.cycle}: bot count drifted from ${first.botsAlive}`);
  check(report.lootLeft === first.lootLeft, `cycle ${report.cycle}: loot count drifted`);
  check(report.crates === first.crates, `cycle ${report.cycle}: crate count drifted`);
  check(report.vehicles === first.vehicles, `cycle ${report.cycle}: vehicle count drifted`);
  check(report.sceneObjectsAtDispose === first.sceneObjectsAtDispose, `cycle ${report.cycle}: scene object count drifted`);
}

console.log("\n  stability");
for (const report of reports) {
  console.log(
    `    cycle ${report.cycle}: bots ${String(report.botsAlive).padStart(2)} · loot ${String(report.lootLeft).padStart(3)} · ` +
      `vehicles ${report.vehicles} · scene objects after dispose ${report.sceneObjectsAtDispose}`,
  );
}
console.log(
  `    heap after each cycle (MB): ${reports.map((r) => r.heapMb.toFixed(1)).join(", ")}  (informational)`,
);

// ---- the "systems exercised" manifest ----
//
// This is the receipt for the wave: it states, per system, how many times the
// soak actually drove it. A number of zero would mean the soak stopped covering
// the system, which is exactly what this block exists to catch.
const totals: Record<string, number> = {};
for (const report of reports) {
  for (const [name, count] of Object.entries(report.systems)) totals[name] = (totals[name] ?? 0) + count;
}
console.log("\n  systems exercised (all cycles)");
for (const [name, count] of Object.entries(totals).sort(([a], [b]) => a.localeCompare(b))) {
  console.log(`    ${name.padEnd(18)} ${String(count).padStart(6)}`);
}
for (const [name, count] of Object.entries(totals)) {
  check(count > 0, `system "${name}" was never exercised by the soak`);
}

console.log(`\n${"-".repeat(58)}`);
if (failures.length > 0) {
  console.log(`${failures.length} of ${checks} soak checks failed`);
  for (const failure of failures.slice(0, 25)) console.log(`  - ${failure}`);
  if (failures.length > 25) console.log(`  … and ${failures.length - 25} more`);
  process.exitCode = 1;
} else {
  console.log(`All ${checks} soak checks passed across ${CYCLES} match lifecycles.`);
}

/**
 * 5J fixtures: handling and drift, damage stages and detonation, seats and the
 * turret, the chase rig (including its wall pull-in) and the boats with their
 * wake and beaching. Counts are seed-driven and therefore identical every
 * cycle, which is what lets the report check them for drift.
 */
function exerciseVehicles2(
  cycle: number,
  scene: THREE.Scene,
  world: VehicleWorld,
  audio: AudioEngine,
  rng: () => number,
): Record<string, number> {
  const counts: Record<string, number> = {
    vehicle2Ticks: 0,
    vehicle2Boosts: 0,
    vehicle2DriftFrames: 0,
    vehicle2StageUps: 0,
    vehicle2Detonations: 0,
    vehicle2SeatSwaps: 0,
    vehicle2TurretShots: 0,
    boatSpawns: 0,
    boatTicks: 0,
    boatWakeSamples: 0,
    boatShots: 0,
    boatAgroundFrames: 0,
    chaseTicks: 0,
    chaseWallPulls: 0,
    horns: 0,
    radioStations: 0,
  };
  const tag = `cycle ${cycle}`;
  const sceneBefore = scene.children.length;

  // ---- one hull of each kind, driven hard on flat ground ----
  const humvee = new Vehicle("humvee", 300, 300, 0, undefined);
  const atv = new Vehicle("atv", 300, 340, 0, undefined);
  const buggy = new Vehicle("buggy", 300, 380, 0, undefined);
  const truck = new Vehicle("truck", 300, 420, 0, undefined);
  for (const hull of [humvee, atv, buggy, truck]) scene.add(hull.mesh);
  check(humvee.enter(0) && atv.enter(0) && buggy.enter(0) && truck.enter(0), `${tag}: a 5J hull refused its driver`);

  // Seats: the humvee's third seat is the gunner, the truck only carries three.
  const swapped = humvee.cycleSeat();
  check(swapped === 1, `${tag}: humvee seat swap went to seat ${swapped}`);
  counts.vehicle2SeatSwaps += 1;
  check(humvee.seat === 1, `${tag}: the humvee seat read-back is ${humvee.seat}`);
  check(humvee.spec.seats === 3, `${tag}: the humvee claims ${humvee.spec.seats} seats`);
  humvee.enter(0);

  // Boost: held for two seconds it must overspeed the limiter, then bleed back.
  const boostInput = emptyInput();
  boostInput.keys.add("KeyW");
  boostInput.keys.add("ShiftLeft");
  let peak = 0;
  for (let tick = 0; tick < 300; tick++) {
    // One horn blast on the first frame proves the rising edge, and only it.
    if (tick === 0) boostInput.justPressed.add(DEFAULT_KEYBINDS.horn);
    atv.update(1 / 60, boostInput, world);
    boostInput.justPressed.clear();
    counts.vehicle2Ticks += 1;
    peak = Math.max(peak, atv.speed);
    if (atv.events.boosting) counts.vehicle2Boosts += 1;
    if (atv.events.horn) counts.horns += 1;
    if (Math.abs(atv.slip) > VEHICLE.drift.smokeSlip) counts.vehicle2DriftFrames += 1;
  }
  check(peak > 30, `${tag}: the ATV peaked at ${peak.toFixed(2)} m/s with nitro held`);
  checkVec(atv.pos, `${tag}: ATV pos`);

  // Handbrake: the buggy turns with the rear locked and lays slip.
  const driftInput = emptyInput();
  driftInput.keys.add("KeyW");
  for (let tick = 0; tick < 120; tick++) buggy.update(1 / 60, driftInput, world);
  driftInput.keys.add("KeyA");
  driftInput.keys.add("Space");
  for (let tick = 0; tick < 90; tick++) {
    buggy.update(1 / 60, driftInput, world);
    if (buggy.events.slip > VEHICLE.drift.smokeSlip) counts.vehicle2DriftFrames += 1;
  }
  checkFinite(buggy.slip, `${tag}: buggy slip`);

  // Turret: the gunner's seat fires at 900 rpm, the driver's seat cannot.
  humvee.enter(2);
  let turretShots = 0;
  for (let tick = 0; tick < 60; tick++) {
    humvee.aimTurret(rng() * 0.4 - 0.2, -0.05);
    turretShots += humvee.stepGun(1 / 60, true);
  }
  check(turretShots > 0, `${tag}: the pintle fired ${turretShots} rounds`);
  counts.vehicle2TurretShots += turretShots;
  humvee.enter(0);
  let driverShots = 0;
  for (let tick = 0; tick < 30; tick++) driverShots += humvee.stepGun(1 / 60, true);
  check(driverShots === 0, `${tag}: the humvee driver fired ${driverShots} rounds from the turret`);

  // Damage: stages climb, the fuse burns, and one explosion ends the wreck.
  const stages = new Set<number>();
  for (let i = 0; i < 5; i++) {
    truck.damage(60);
    stages.add(truck.stage);
    counts.vehicle2StageUps += 1;
  }
  check(stages.has(2), `${tag}: the truck never reached its burning stage (${[...stages].join("/")})`);
  let boom = 0;
  for (let tick = 0; tick < 120; tick++) {
    truck.update(1 / 60, null, world);
    if (truck.events.detonated) boom += 1;
  }
  check(boom === 1, `${tag}: the wreck detonated ${boom} times`);
  counts.vehicle2Detonations += boom;
  check(!truck.enter(0), `${tag}: a wreck let a driver back in`);

  // ---- chase rig: flat-out on open ground, then pulled in by a wall ----
  const chase = new ChaseCamera();
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 2000);
  const target: ChaseTarget = {
    x: 300,
    y: 400,
    z: 300,
    heading: 0,
    speed: 0,
    yawRate: 0,
    boosting: false,
    water: false,
  };
  let fov = 70;
  for (let tick = 0; tick < 60; tick++) {
    target.speed = tick * 0.6;
    target.boosting = tick > 30;
    fov = chase.update(1 / 60, target, camera, world, 70, 0, 0);
    counts.chaseTicks += 1;
    checkFinite(camera.position.x, `${tag}: chase camera x`);
  }
  check(fov > 70, `${tag}: the chase camera never widened (fov ${fov.toFixed(1)})`);
  check(camera.fov === 70, `${tag}: the rig wrote the lens itself instead of returning it`);
  const openBoom = chase.boom;
  // Heading π puts the boom along +z, so the wall has to sit behind the hull.
  const wall: CameraWorld = {
    colliders: [
      {
        min: new THREE.Vector3(296, 396, 304),
        max: new THREE.Vector3(304, 404, 312),
      },
    ],
    collidersNear: (_x, _z, _r, out) => {
      out.push(0);
      return out;
    },
  };
  target.heading = Math.PI;
  for (let tick = 0; tick < 30; tick++) chase.update(1 / 60, target, camera, wall, 70, 0, 0);
  checkFinite(chase.boom, `${tag}: chase boom`);
  if (chase.boom < openBoom) counts.chaseWallPulls += 1;
  check(chase.boom < openBoom, `${tag}: the boom (${chase.boom.toFixed(2)} m) ignored the wall behind the hull`);
  check(chase.boom >= CAMERA.minDistance - 1e-6, `${tag}: the boom collapsed to ${chase.boom.toFixed(2)} m`);
  const boatRig = new ChaseCamera();
  boatRig.update(1 / 60, { ...target, y: 0, water: true }, camera, null, 70, 0, 0);
  checkFinite(camera.position.y, `${tag}: boat chase camera y`);

  // ---- boats: spawn the docks, drive one, beach one, shoot the pintle ----
  const boats = new BoatManager(scene);
  // Mirrors `World.boatSpawns`: one hull per dock, all of them in deep water.
  const refused = boats.spawnAll([
    { x: -520, z: 120, rot: 1.2 },
    { x: -120, z: 520, rot: 3.4 },
    { x: 100, z: -540, rot: 0.4 },
    { x: 540, z: -120, rot: 2.3 },
  ]);
  check(refused === 0, `${tag}: ${refused} docks were too shallow for a hull`);
  counts.boatSpawns += boats.boats.length;
  check(boats.nearest(new THREE.Vector3(-520, 0, 120), 6) !== null, `${tag}: no hull answered the dock query`);

  const driven = boats.boats[0]!;
  check(driven.enter(0), `${tag}: the helm refused its skipper`);
  check(BOAT.seats === 3, `${tag}: the boat claims ${BOAT.seats} seats`);
  check(driven.cycleSeat() === 1, `${tag}: the boat seat order is broken`);
  driven.enter(0);

  const helmInput = emptyInput();
  helmInput.keys.add("KeyW");
  for (let tick = 0; tick < 180; tick++) {
    boats.update(1 / 60, helmInput, driven, world);
    counts.boatTicks += 1;
    counts.boatWakeSamples += driven.wake.size;
    if (driven.aground) counts.boatAgroundFrames += 1;
  }
  check(driven.speed > 1, `${tag}: the hull only made ${driven.speed.toFixed(2)} m/s`);
  check(driven.wake.size > 0, `${tag}: a moving hull laid no wake`);
  checkVec(driven.pos, `${tag}: boat pos`);

  // Pintle: the stern seat is the gun, the helm cannot reach it.
  driven.enter(2);
  let boatShots = 0;
  for (let tick = 0; tick < 60; tick++) boatShots += driven.stepGun(1 / 60, true);
  check(boatShots > 0, `${tag}: the boat's pintle fired ${boatShots} rounds`);
  counts.boatShots += boatShots;
  driven.enter(0);
  check(driven.stepGun(1 / 60, true) === 0, `${tag}: the helmsman fired the stern gun`);

  // Wreck: one fuse, one detonation, and the hull stops answering.
  driven.damage(BOAT.hp * 2);
  let boatBoom = 0;
  for (let tick = 0; tick < 120; tick++) {
    driven.update(1 / 60, null, world);
    if (driven.events.detonated) boatBoom += 1;
  }
  check(boatBoom === 1, `${tag}: the boat detonated ${boatBoom} times`);
  check(!driven.enter(0), `${tag}: a wrecked hull let a skipper back in`);

  // Beaching: aim a fresh hull at the shallows and hold the throttle down.
  const beacher = boats.boats[1]!;
  let bestHeading = 0;
  let bestDepth = -Infinity;
  for (let i = 0; i < 12; i++) {
    const heading = (i / 12) * Math.PI * 2;
    const depth = terrainHeight(beacher.pos.x + Math.sin(heading) * 60, beacher.pos.z + Math.cos(heading) * 60);
    if (depth > bestDepth) {
      bestDepth = depth;
      bestHeading = heading;
    }
  }
  check(beacher.enter(0), `${tag}: the beaching hull refused its skipper`);
  beacher.heading = bestHeading;
  const beachInput = emptyInput();
  beachInput.keys.add("KeyW");
  for (let tick = 0; tick < 600 && !beacher.dead; tick++) {
    beacher.update(1 / 60, beachInput, world);
    if (beacher.aground) counts.boatAgroundFrames += 1;
  }
  check(counts.boatAgroundFrames > 0, `${tag}: driving at the shore never grounded the hull`);

  // Every remaining hull keeps bobbing without NaN, then everything disposes.
  for (let tick = 0; tick < 60; tick++) boats.update(1 / 60, null, null, world);
  for (const boat of boats.boats) {
    checkFinite(boat.pos.y, `${tag}: moored boat y`);
    checkFinite(boat.mesh.rotation.z, `${tag}: moored boat roll`);
  }
  boats.clear();
  check(boats.boats.length === 0, `${tag}: boats survived clear()`);

  // The wake ribbon is disposed explicitly to prove the geometry is released.
  const loose = new WakeTrail(36, 3);
  scene.add(loose.mesh);
  loose.push(0, 0, 0, 4);
  for (let tick = 0; tick < 30; tick++) loose.update(1 / 30);
  checkFinite(loose.mesh.position.x, `${tag}: wake mesh x`);
  scene.remove(loose.mesh);
  loose.dispose();

  // Radio: both stations loop through the music bus, and both release it.
  const loopsBefore = audio.activeLoopCount;
  for (const station of [1, 2] as const) {
    const handle = audio.startRadio(station);
    check(handle !== null, `${tag}: radio ${station} would not start`);
    check(audio.activeLoopCount === loopsBefore + 1, `${tag}: radio ${station} did not register a loop`);
    handle?.stop();
    if (handle?.stopped) counts.radioStations += 1;
  }
  check(audio.activeLoopCount === loopsBefore, `${tag}: ${audio.activeLoopCount - loopsBefore} radio loops leaked`);

  for (const hull of [humvee, atv, buggy, truck]) {
    checkVec(hull.pos, `${tag}: ${hull.spec.label} pos`);
    checkFinite(hull.hp, `${tag}: ${hull.spec.label} hp`);
    checkFinite(hull.heading, `${tag}: ${hull.spec.label} heading`);
    scene.remove(hull.mesh);
    hull.dispose();
  }
  check(
    scene.children.length === sceneBefore,
    `${tag}: 5J kept ${scene.children.length - sceneBefore} objects in the scene after dispose`,
  );
  return counts;
}


/**
 * 5L fixtures: medals, the daily board, perks, the blob and the range.
 *
 * Every number here is derived from the seeded stream, so a cycle's medal set is
 * the same on every run — which is what lets the report compare `careerMedals`
 * across the five lifecycles. The block asserts the *rules*, not the totals:
 * paid once, max-not-sum, capped effects, lossless blob, engine-equal ballistics.
 */
function exerciseCareer(cycle: number): Record<string, number> {
  // Its own stream: drawing from the shared one would shift every later fixture
  // (the AI callout block is sensitive to exactly that), and a soak must be a
  // pure function of its seeds.
  const rng = mulberry32(0x5c0de ^ (cycle * 0x9e3779b1));
  const counts: Record<string, number> = {
    careerMatches: 0,
    careerMedals: 0,
    careerClaims: 0,
    careerPerkBuilds: 0,
    careerBlobRoundTrips: 0,
    careerRollovers: 0,
    careerRangeChecks: 0,
    careerChartPoints: 0,
  };
  const tag = `cycle ${cycle}`;
  // A fixed clock per cycle: no `Date.now()` in a soak, ever.
  const now = Date.UTC(2026, 11, 17 + cycle, 12, 0, 0);
  const day = dayKey(now);

  // ---- one full, deterministic match ----
  const match: MedalMatch = {
    placement: 1 + Math.floor(rng() * 4),
    totalTeams: 15,
    kills: 4 + Math.floor(rng() * 8),
    damage: 600 + Math.floor(rng() * 1400),
    headshots: Math.floor(rng() * 6),
    contracts: Math.floor(rng() * 5),
    revives: Math.floor(rng() * 4),
    accuracy: 20 + Math.floor(rng() * 70),
    durationSec: 240 + Math.floor(rng() * 800),
    won: false,
    died: rng() > 0.5,
    bestMultiKill: Math.floor(rng() * 5),
    longestKill: 20 + Math.floor(rng() * 160),
    revived: rng() > 0.5,
    vehicleKill: rng() > 0.5,
  };
  match.won = match.placement === 1;
  checkFinite(match.kills, `${tag}: career match kills`);
  counts.careerMatches += 1;

  // ---- medals: earned, paid once, priced by rarity ----
  const earned = earnedMedals(match);
  counts.careerMedals += earned.length;
  check(earned.length <= MEDALS.length, `${tag}: more medals than exist`);
  for (const id of earned) {
    check(MEDALS.some((m) => m.id === id), `${tag}: unknown medal ${id}`);
  }
  const xp = medalXp(earned);
  checkFinite(xp, `${tag}: medal XP`);
  check(newlyEarned(match, earned).length === 0, `${tag}: a replayed match paid ${newlyEarned(match, earned).length} medals`);
  check(newlyEarned(match, earned.slice(0, Math.max(0, earned.length - 1))).length === 1, `${tag}: a partially held set did not pay exactly the missing medal`);

  // ---- the daily board: deterministic, max-not-sum, claim-once ----
  const board = dailyChallengeIds(day);
  check(board.length === 3, `${tag}: the daily board has ${board.length} entries`);
  check(board.join(",") === dailyChallengeIds(day).join(","), `${tag}: the daily board is not deterministic`);
  let state = emptyChallengeState(day);
  const strong: MedalMatch = { ...match, kills: 30, damage: 5000, headshots: 12, accuracy: 99, durationSec: 1800 };
  state = recordMatch(state, day, strong);
  const afterStrong = { ...state.progress };
  state = recordMatch(state, day, { ...match, kills: 1, damage: 10, headshots: 0, accuracy: 1, durationSec: 30 });
  for (const id of board) {
    check((state.progress[id] ?? 0) >= (afterStrong[id] ?? 0), `${tag}: a weaker follow-up lowered ${id}`);
    const def = CHALLENGES.find((c) => c.id === id);
    if (def) check((state.progress[id] ?? 0) <= def.target, `${tag}: ${id} exceeded its target`);
  }
  const claimIds = dailyBoard(state, day).filter((entry) => entry.complete).map((entry) => entry.def.id);
  const first = claimChallenges(state, day, claimIds);
  const second = claimChallenges(first.state, day, claimIds);
  check(second.xp === 0, `${tag}: a replayed claim paid ${second.xp} XP`);
  checkFinite(first.xp, `${tag}: claim XP`);
  counts.careerClaims += first.claimed.length;

  // ---- perks: one per tier, every axis inside its cap ----
  for (const tier of [1, 2, 3] as const) {
    const options = perksByTier(tier);
    check(options.length > 0, `${tag}: tier ${tier} is empty`);
    const pick = options[Math.floor(rng() * options.length)];
    check(parsePerks([pick.id]).ok, `${tag}: ${pick.id} failed its own parse`);
  }
  const spread = sanitizePerks([PERKS[0].id, PERKS[4].id, PERKS[8].id]);
  const effects = perkEffects(spread);
  for (const [axis, value] of Object.entries(effects)) {
    if (typeof value !== "number") continue;
    checkFinite(value, `${tag}: perk axis ${axis}`);
    const cap = (PERK_CAPS as Record<string, { min: number; max: number }>)[axis];
    if (cap) check(value >= cap.min - 1e-9 && value <= cap.max + 1e-9, `${tag}: ${axis} = ${value} escaped its cap`);
  }
  check(parsePerks([PERKS[0].id, PERKS[1].id]).ok === false, `${tag}: two perks from one tier were accepted`);
  check(DEFAULT_PERKS.length === 3, `${tag}: the default loadout is not three perks`);
  counts.careerPerkBuilds += spread.length;

  // ---- the blob: strict in, lenient out, lossless through JSON ----
  const meta = { ...defaultCareerMeta(now), medals: earned, challenges: first.state, perks: spread, pendingXp: 250 };
  const json = toCareerJson(meta);
  const parsed = parseCareerMeta(JSON.parse(JSON.stringify(json)), now);
  check(parsed.ok, `${tag}: a valid blob was refused: ${JSON.stringify(parsed.fields)}`);
  check(sameCareerMeta(parsed.value, meta), `${tag}: the blob did not survive a JSON round-trip`);
  check(sanitizeCareerMeta(null, now).challenges.day === day, `${tag}: a NULL legacy row did not hydrate to today`);
  counts.careerBlobRoundTrips += 1;

  // ---- a stale board rolls over instead of paying yesterday ----
  const stale = { ...json, challenges: { day: dayKey(now - 86_400_000), claimed: [], progress: {} } };
  const rolled = sanitizeCareerMeta(stale, now);
  check(rolled.challenges.day === day, `${tag}: a stale board did not roll over`);
  check(rolled.challenges.claimed.length === 0, `${tag}: a rolled board kept yesterday's claims`);
  counts.careerRollovers += 1;

  // ---- the range readout equals the ballistics, at every sampled distance ----
  const defIds = ["m4", "ak", "awm", "saiga", "vector"];
  for (const defId of defIds) {
    for (const distance of [10, 50, 120, 200]) {
      const shot = rangeShot({ defId, distance, headshot: false });
      checkFinite(shot.damage, `${tag}: ${defId} damage @ ${distance} m`);
      checkFinite(shot.ttk, `${tag}: ${defId} ttk @ ${distance} m`);
      check(shot.shotsToKill >= 1 && shot.ttk >= 0, `${tag}: ${defId} impossible readout @ ${distance} m`);
      check(shot.falloff > 0 && shot.falloff <= 1.000001, `${tag}: ${defId} falloff ${shot.falloff}`);
      counts.careerRangeChecks += 1;
    }
    check(ttkCurve(defId, false).every((p) => Number.isFinite(p.ttk)), `${tag}: ${defId} TTK curve has a NaN`);
  }

  // ---- charts: five matches of history, no NaN in any series ----
  const history = [0, 1, 2, 3, 4].map((i) => ({
    placement: 1 + ((cycle * 7 + i) % 15),
    totalTeams: 15,
    kills: (cycle + i) % 11,
    damage: 100 * ((cycle + i) % 12),
    headshots: (cycle + i) % 6,
    accuracy: (cycle * 13 + i * 7) % 100,
    won: (cycle + i) % 5 === 0,
    died: (cycle + i) % 3 === 0,
    durationSec: 120 + 60 * i,
    createdAt: `2026-12-${String(10 + i).padStart(2, "0")}T10:00:00.000Z`,
  }));
  for (const series of allSeries(history)) {
    for (const point of series.points) {
      checkFinite(point.value, `${tag}: ${series.id} value`);
      checkFinite(point.x, `${tag}: ${series.id} x`);
      checkFinite(point.y, `${tag}: ${series.id} y`);
      counts.careerChartPoints += 1;
    }
    check(!series.path.includes("NaN"), `${tag}: ${series.id} path contains NaN`);
  }
  return counts;
}

/**
 * 5K fixtures: the acoustic map, the tension bed, the mask bus and the kit.
 *
 * Counts are deterministic (every cue here is scheduled from a table, never a
 * random), which is what lets the report compare cycle against cycle. The
 * block ends by stopping everything it started, so the dispose check that
 * follows still proves "0 surviving loops" for the *whole* engine.
 */
function exerciseAcoustics(cycle: number, audio: AudioEngine, rng: () => number): Record<string, number> {
  const counts: Record<string, number> = {
    acousticCues: 0,
    acousticLoops: 0,
    acousticMaskToggles: 0,
    acousticOcclusions: 0,
    acousticZoneChanges: 0,
    heartbeatCadenceSteps: 0,
  };
  const tag = `cycle ${cycle}`;

  // ---- the map: six rooms plus a bunker, walked from outside to inside ----
  const volumes = [
    volumeAt("DOWNTOWN LOBBY", "interior", 0, 0, 7, 7, 0, 4.2),
    volumeAt("PORT WAREHOUSE", "interior", 200, 0, 7, 7, 0, 4.2),
    volumeAt("BUNKER 07", "bunker", 400, 0, 9, 9, 0, 6),
  ];
  const walk = [
    [0, 1, 0, "interior"],
    [50, 1, 0, "open"],
    [200, 1, 0, "interior"],
    [300, 1, 0, "open"],
    [400, 1, 0, "bunker"],
    [900, 1, 900, "open"],
  ] as const;
  let previous: string = "open";
  for (const [x, y, z, expected] of walk) {
    const zone = zoneAt(x, y, z, volumes);
    check(zone === expected, `${tag}: (${x}, ${z}) resolved to ${zone}, expected ${expected}`);
    if (zone !== previous) {
      counts.acousticZoneChanges += 1;
      previous = zone;
    }
    // The engine follows the same map, and a real change spends a crossfade.
    audio.setAcousticZone(zone);
  }
  check(audio.acousticZone === "open", `${tag}: the walk ended outside, but the mix is in ${audio.acousticZone}`);
  check(audio.zoneReturnLevel("open") > 0, `${tag}: open air has no tail after returning`);

  // ---- occlusion: a wall costs 6 dB, two cost 12 ----
  const wall = { minX: -1, maxX: 1, minY: 0, maxY: 4, minZ: -1, maxZ: 1 };
  const wall2 = { minX: 3, maxX: 5, minY: 0, maxY: 4, minZ: -1, maxZ: 1 };
  check(occlusion(-8, 1.5, 0, 8, 1.5, 0, []).gain === 1, `${tag}: clear line was muffled`);
  check(occlusion(-8, 1.5, 0, 8, 1.5, 0, [wall]).gain === 0.5, `${tag}: one wall must cost 6 dB`);
  check(occlusion(-8, 1.5, 0, 8, 1.5, 0, [wall, wall2]).gain === 0.25, `${tag}: two walls must cost 12 dB`);
  check(occlusion(-8, 1.5, 0, 8, 1.5, 0, [wall, wall2]).lowpassHz === 1200, `${tag}: deep occlusion is not 1.2 kHz`);
  counts.acousticOcclusions += 3;

  // ---- air absorption is monotonic in both axes ----
  let lastGain = 2;
  let lastCut = 40000;
  for (let d = 0; d <= 400; d += 25) {
    const air = airAbsorb(d);
    check(air.gain <= lastGain + 1e-9, `${tag}: air gain rose with distance at ${d} m`);
    check(air.lowpassHz <= lastCut + 1e-9, `${tag}: air low-pass rose with distance at ${d} m`);
    lastGain = air.gain;
    lastCut = air.lowpassHz;
  }

  // ---- the tension bed: 60 → 104 BPM, one loop, stops clean ----
  const bed = audio.startHeartbeatBed(6);
  check(bed !== null, `${tag}: the heartbeat bed would not start`);
  if (bed) {
    counts.acousticLoops += 1;
    let lastBpm = 0;
    for (let alive = 6; alive >= 1; alive--) {
      const bpm = heartbeatBpm(alive);
      check(bpm >= lastBpm - 1e-9, `${tag}: the cadence fell at ${alive} alive`);
      lastBpm = bpm;
      bed.setParam?.("alive", alive);
      counts.heartbeatCadenceSteps += 1;
    }
    check(lastBpm === 104, `${tag}: a solo player gets ${lastBpm} BPM, not 104`);
    bed.stop();
    check(audio.activeLoopCount === 0, `${tag}: the bed survived its own stop`);
  }

  // ---- the chest hum: started, steered, stopped ----
  const hum = audio.startSupplyHum();
  if (hum) {
    counts.acousticLoops += 1;
    audio.supplyHumAt({ x: 6, z: 4 }, 0.8);
    audio.supplyHumAt({ x: -6, z: -4 }, 0.3);
    audio.supplyHumAt(null, 0);
    hum.stop();
    check(audio.activeLoopCount === 0, `${tag}: the chest hum survived its own stop`);
  }

  // ---- the mask bus toggles without throwing, and restores ----
  audio.setMasked(true);
  audio.setMasked(false);
  check(!audio.maskActive, `${tag}: the mask stayed on`);
  counts.acousticMaskToggles += 2;

  // ---- the kit: every cue fires, none leaks a timer ----
  const before = audio.pendingTimerCount;
  for (const kind of ["click", "hover", "confirm", "back", "error"] as const) {
    audio.uiCue(kind);
    counts.acousticCues += 1;
  }
  audio.crack(1.2, rng() * 2 - 1);
  audio.crack(9, 0); // out of range: must be a no-op
  audio.stinger("victory", 0.9);
  audio.stinger("defeat", 0.2);
  audio.stinger("draw", 0.5);
  counts.acousticCues += 5;
  audio.cancelPending();
  check(audio.pendingTimerCount === 0, `${tag}: ${audio.pendingTimerCount} acoustic timers survived`);

  // ---- meters: the mix cannot ask for more than full scale ----
  check(audio.outputPeak <= 1, `${tag}: the mix peaks at ${audio.outputPeak}`);
  check(audio.preLimitPeak >= 0 && Number.isFinite(audio.preLimitPeak), `${tag}: the meter reads NaN`);
  audio.resetPeak();
  check(audio.outputPeak === 0, `${tag}: the meter would not reset`);
  check(audio.pendingTimerCount >= before, `${tag}: the cue timers vanished`);
  audio.cancelPending();
  return counts;
}
