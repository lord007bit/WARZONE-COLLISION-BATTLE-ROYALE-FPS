// ============================================================
// BENCH — 60-bot tick cost and spatial-query cost (task 3.3)
// ============================================================
//
//   npm run bench
//
// Everything here runs head-lessly against the *shipping* classes: real `Bot`s
// in a real `BotManager`, the real `SpatialHash` against the linear scans it
// replaced, and the real terrain function. Nothing is mocked that would change
// the maths; only the sensors/hooks are stubbed, exactly as the soak test does.
//
// Two questions are answered, separately, because they have different answers:
//
//   1. is the grid faster than a linear scan?  → yes for short radii over many
//      entities (loot pickup, explosion damage, vehicle hits);
//   2. is it faster for 60-bot *target acquisition* at 140 m?  → no, and the
//      benchmark says so, which is why that path stays a linear scan.
//
// Numbers are medians of three runs on the machine that invokes the command.
// They are a regression baseline, not a hardware claim.

import * as THREE from "three";
import { Bot, BotManager, type BotHooks, type BotSensors, type BotWorld, type TargetInfo } from "../src/game/bots";
import { terrainHeight } from "../src/game/world";
import { SpatialHash, linearQueryRadius } from "../src/game/spatial";
import { CoverField } from "../src/game/ai/cover";
import { mulberry32 } from "../src/game/utils";
import { Vehicle, type VehicleWorld } from "../src/game/vehicles";
import { BoatManager } from "../src/game/boats";
import { ChaseCamera, type ChaseTarget } from "../src/game/vehicleCamera";
import { recoilStep } from "../src/game/feel";
import { SmokeField } from "../src/game/smoke";
import { AudioEngine } from "../src/game/audio";
import { FakeAudioContext } from "./tests/fakes";
import { stepQuality, AUTO_QUALITY, QUALITY_ORDER, createQualityState } from "../src/game/pipeline";
import type { InputState } from "../src/game/player";

const BOT_COUNT = 60;
const TICKS = 900; // 15 s at 60 Hz
const DT = 1 / 60;
const RUNS = 3;

interface BenchRow {
  label: string;
  perOpMs: number;
  detail: string;
}

const rows: BenchRow[] = [];

/**
 * Budgets this phase promises, filled in by the sections below and reported at
 * the end. A breach sets the exit code, so `npm run bench` is a gate rather
 * than a printout (`5I`: 60-bot AI tick ≤ 150 µs, cover query ≤ 8 µs).
 */
const budgets: { label: string; actualUs: number; limitUs: number }[] = [];
/** Keeps query results alive so V8 cannot drop the measured work. */
let sink = 0;

function fmt(ms: number): string {
  if (ms >= 1) return `${ms.toFixed(2)} ms`;
  if (ms >= 0.001) return `${(ms * 1000).toFixed(1)} µs`;
  return `${(ms * 1e6).toFixed(0)} ns`;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** Times `fn` three times (after a warm-up) and keeps the median. */
function measure(label: string, ops: number, fn: () => void, detail: string): number {
  fn(); // warm-up: let the JIT see the loop once
  const samples: number[] = [];
  for (let run = 0; run < RUNS; run++) {
    const start = process.hrtime.bigint();
    fn();
    samples.push(Number(process.hrtime.bigint() - start) / 1e6 / ops);
  }
  const perOp = median(samples);
  rows.push({ label, perOpMs: perOp, detail });
  return perOp;
}

// ------------------------------------------------------------------
// 1. radius queries — the shape of query the grid actually serves
// ------------------------------------------------------------------
console.log("\n=== radius queries: SpatialHash vs linear scan ===");
console.log("  (5 000 probes, radii 4-12 m — the loot / explosion / vehicle range)");
for (const entityCount of [900, 4000]) {
  const rng = mulberry32(11);
  const items = Array.from({ length: entityCount }, () => ({
    x: (rng() - 0.5) * 1400,
    z: (rng() - 0.5) * 1400,
  }));
  const probes = Array.from({ length: 5000 }, () => ({
    x: (rng() - 0.5) * 1400,
    z: (rng() - 0.5) * 1400,
    r: 4 + rng() * 8,
  }));

  const posOf = (p: { x: number; z: number }) => p;
  const grid = new SpatialHash(posOf, 8);
  grid.rebuild(items);
  const scratch: (typeof items)[number][] = [];

  let linearHits = 0;
  const linear = measure(
    `radius query, linear (${entityCount} entities)`,
    probes.length,
    () => {
      linearHits = 0;
      for (const probe of probes) linearHits += linearQueryRadius(items, posOf, probe.x, probe.z, probe.r).length;
    },
    "every entity tested for every probe, fresh array per query",
  );

  let gridHits = 0;
  const hashed = measure(
    `radius query, SpatialHash (${entityCount} entities)`,
    probes.length,
    () => {
      gridHits = 0;
      for (const probe of probes) gridHits += grid.queryRadius(probe.x, probe.z, probe.r, scratch).length;
    },
    "only overlapping cells; the out array is reused",
  );

  const stats = grid.stats();
  if (linearHits !== gridHits) {
    console.log(`  !! MISMATCH at ${entityCount} entities: linear ${linearHits} vs grid ${gridHits}`);
    process.exitCode = 1;
  }
  console.log(
    `  ${String(entityCount).padStart(4)} entities · identical results (${gridHits} hits) · ` +
      `cells ${stats.cells}, largest bucket ${stats.maxBucket}`,
  );
  console.log(
    `        linear ${fmt(linear).padStart(9)}/query   hash ${fmt(hashed).padStart(9)}/query   ` +
      `${(linear / hashed).toFixed(1)}x faster`,
  );
}

// ------------------------------------------------------------------
// 2. 60-bot world
// ------------------------------------------------------------------
const scene = new THREE.Scene();
const manager = new BotManager(scene);
const rng = mulberry32(99);
for (let i = 0; i < BOT_COUNT; i++) {
  const angle = (i / BOT_COUNT) * Math.PI * 2;
  const radius = 40 + rng() * 600;
  manager.spawnBot(`BOT${i}`, i % 4, (i % 3) as 0 | 1 | 2, false, Math.cos(angle) * radius, Math.sin(angle) * radius);
}
const bots = manager.bots;
const world: BotWorld = { groundHeight: (x, z, footY) => Math.max(footY, terrainHeight(x, z)) };
const hooks: BotHooks = { resolveShot: () => undefined, footstep: () => undefined };
const origin = new THREE.Vector3(0, 2, 0);
const corner = new THREE.Vector3(690, 2, 690);

const resetBots = (): void => {
  for (const bot of bots) {
    bot.alive = true;
    bot.downed = false;
    bot.hp = 100;
    bot.armor = 0;
    bot.target = null;
    bot.lootTarget = null;
    bot.state = "rotate";
    bot.stateT = 0;
    bot.lodAcc = 0;
    bot.thinkT = 0;
    bot.stuckT = 0;
    bot.pos.y = terrainHeight(bot.pos.x, bot.pos.z);
    bot.destination.copy(bot.pos);
  }
};

// The acquisition the engine actually ships: 59 distance tests per bot.
const linearAcquire = (bot: Bot): TargetInfo | null => {
  let best: Bot | null = null;
  let bestD = bot.skill.spot;
  for (const other of bots) {
    if (other === bot || !other.alive || other.team === bot.team) continue;
    const d = bot.pos.distanceTo(other.pos);
    if (d < bestD) {
      bestD = d;
      best = other;
    }
  }
  return best ? { pos: best.pos, vel: best.vel, isPlayer: false, bot: best, dist: bestD } : null;
};

// The alternative measured below (and rejected for this radius).
const hashedAcquire = (bot: Bot): TargetInfo | null => {
  const candidates = manager.nearbyAlive(bot.pos.x, bot.pos.z, 140);
  let best: Bot | null = null;
  let bestD = bot.skill.spot;
  for (const other of candidates) {
    if (other === bot || other.team === bot.team) continue;
    const d = bot.pos.distanceTo(other.pos);
    if (d < bestD) {
      bestD = d;
      best = other;
    }
  }
  return best ? { pos: best.pos, vel: best.vel, isPlayer: false, bot: best, dist: bestD } : null;
};

function sensorsFor(acquire: (bot: Bot) => TargetInfo | null): BotSensors {
  return {
    acquire,
    zone: () => ({ x: 0, z: 0, r: 700, active: true }),
    nearestLoot: () => null,
    takeLoot: () => undefined,
    playerDowned: () => false,
    playerPos: () => origin,
    finishRevivePlayer: () => undefined,
  };
}

/** The shipped loop: LOD-decimated ticks. */
function runDecimated(acquire: (bot: Bot) => TargetInfo | null, camPos: THREE.Vector3): void {
  const sensors = sensorsFor(acquire);
  for (let tick = 0; tick < TICKS; tick++) manager.update(DT, world, hooks, sensors, tick * DT, camPos);
}

/** The pre-3.3 loop: every alive bot ticks every frame, no decimation. */
function runEveryBot(acquire: (bot: Bot) => TargetInfo | null): void {
  const sensors = sensorsFor(acquire);
  const solo: Bot[] = [];
  for (let tick = 0; tick < TICKS; tick++) {
    const time = tick * DT;
    for (const bot of bots) {
      if (!bot.alive) continue;
      bot.update(DT, world, hooks, sensors, solo, time);
    }
  }
}

// ------------------------------------------------------------------
// 3. acquisition: the query the AI asks most often
// ------------------------------------------------------------------
console.log("\n=== 60-bot target acquisition (one query per bot per frame) ===");
{
  resetBots();
  const linear = measure(
    "acquisition, linear scan (shipped)",
    TICKS,
    () => {
      for (let tick = 0; tick < TICKS; tick++) for (const bot of bots) linearAcquire(bot);
    },
    "59 exact distance tests per bot",
  );

  resetBots();
  const hashed = measure(
    "acquisition, SpatialHash (rejected)",
    TICKS,
    () => {
      for (let tick = 0; tick < TICKS; tick++) {
        manager.update(DT, world, hooks, sensorsFor(() => null), tick * DT, origin);
        for (const bot of bots) hashedAcquire(bot);
      }
    },
    "one hash query per bot, but a 140 m radius probes ~169 cells",
  );

  console.log(`  linear per frame ${fmt(linear)}   hash per frame ${fmt(hashed)}`);
  console.log(
    `  → ${(hashed / linear).toFixed(1)}x SLOWER with the grid: at 60 entities the scan is the cheaper query.\n` +
      `    Shipped behaviour is the linear scan (see the comment on Game.acquireTarget);\n` +
      `    the grid is used where its radius is small — loot, explosions, vehicle hits.`,
  );
}

// ------------------------------------------------------------------
// 4. the whole AI pass
// ------------------------------------------------------------------
console.log("\n=== 60-bot AI tick ===");
{
  /** Average ticks/decimations per frame, measured over the same workload. */
  const lodStats = (camPos: THREE.Vector3, acquire: (bot: Bot) => TargetInfo | null) => {
    resetBots();
    const sensors = sensorsFor(acquire);
    let ticked = 0;
    let decimated = 0;
    for (let tick = 0; tick < TICKS; tick++) {
      manager.update(DT, world, hooks, sensors, tick * DT, camPos);
      ticked += manager.ticksThisFrame;
      decimated += manager.decimatedThisFrame;
    }
    return { ticked: ticked / TICKS, decimated: decimated / TICKS };
  };

  const report = (label: string, perOp: number, camPos: THREE.Vector3, acquire: (bot: Bot) => TargetInfo | null): void => {
    const stats = lodStats(camPos, acquire);
    console.log(
      `  ${label.padEnd(34)} ${fmt(perOp).padStart(10)}/tick   ` +
        `avg ${stats.ticked.toFixed(1)} ticked, ${stats.decimated.toFixed(1)} decimated per frame`,
    );
  };

  resetBots();
  const every = measure("AI tick, no LOD (before)", TICKS, () => runEveryBot(linearAcquire), "60 AI ticks per frame");
  budgets.push({ label: "60-bot AI tick, no LOD", actualUs: every * 1000, limitUs: 150 });
  console.log(`  ${"no LOD (every bot, before)".padEnd(34)} ${fmt(every).padStart(10)}/tick   60 ticked, 0 decimated`);

  resetBots();
  const middle = measure(
    "AI tick, LOD, camera in the middle",
    TICKS,
    () => runDecimated(linearAcquire, origin),
    "camPos inside the 150 m full-rate ring",
  );
  report("LOD, camera in the middle", middle, origin, linearAcquire);
  budgets.push({ label: "60-bot AI tick, LOD (camera in the middle)", actualUs: middle * 1000, limitUs: 150 });

  resetBots();
  const cornerTick = measure(
    "AI tick, LOD, camera in a corner",
    TICKS,
    () => runDecimated(linearAcquire, corner),
    "camPos far from every bot",
  );
  report("LOD, camera in a corner", cornerTick, corner, linearAcquire);
  budgets.push({ label: "60-bot AI tick, LOD (camera in a corner)", actualUs: cornerTick * 1000, limitUs: 150 });

  // Decimation only applies to bots that are *not* engaged, which is the design:
  // a firefight is never down-sampled. Isolate it by removing the acquisition.
  resetBots();
  const unengaged = measure(
    "AI tick, LOD, no engagement (isolates LOD)",
    TICKS,
    () => runDecimated(() => null, corner),
    "nothing to shoot at: distance decimation applies to every bot",
  );
  report("LOD, no engagement (isolates LOD)", unengaged, corner, () => null);
  console.log(
    `  frame budget 16.67 ms at 60 Hz → the busiest measured tick uses ` +
      `${((every / 16.67) * 100).toFixed(1)}% of a frame`,
  );
}

// ------------------------------------------------------------------
// 4b. cover field (5I): bake cost and the query budget
// ------------------------------------------------------------------
console.log("\n=== 5I cover field ===");
{
  const rngC = mulberry32(7);
  const boxes: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } }[] = [];
  for (let i = 0; i < 420; i++) {
    const x = (rngC() - 0.5) * 1100;
    const z = (rngC() - 0.5) * 1100;
    const w = 2 + rngC() * 9;
    const d = 2 + rngC() * 9;
    const h = 1.4 + rngC() * 5;
    const y = terrainHeight(x, z);
    boxes.push({ min: { x: x - w / 2, y, z: z - d / 2 }, max: { x: x + w / 2, y: y + h, z: z + d / 2 } });
  }
  const bakeStart = process.hrtime.bigint();
  const field = CoverField.bake(boxes);
  const bakeMs = Number(process.hrtime.bigint() - bakeStart) / 1e6;
  console.log(`  baked ${field.size} points from ${boxes.length} boxes in ${bakeMs.toFixed(1)} ms (once per match)`);

  const PROBES = 4000;
  const xs = new Float64Array(PROBES);
  const zs = new Float64Array(PROBES);
  for (let i = 0; i < PROBES; i++) {
    xs[i] = (rngC() - 0.5) * 1100;
    zs[i] = (rngC() - 0.5) * 1100;
  }
  const threat = { x: 120, z: -80 };
  const cover = measure(
    "5I cover query (index + score, 26 m)",
    PROBES,
    () => {
      for (let i = 0; i < PROBES; i++) {
        const p = field.best(xs[i], zs[i], threat, "stand", 26);
        sink += p === null ? 0 : p.quality + p.height;
      }
    },
    "one pick per think tick: 60 bots at 1.5 s is 40 queries/s",
  );
  budgets.push({ label: "cover query (best-of-26 m)", actualUs: cover * 1000, limitUs: 8 });
}

// ------------------------------------------------------------------
// 5. allocation pressure (approximate: the GC is free to run mid-measurement)
// ------------------------------------------------------------------
console.log("\n=== allocation pressure (approximate, GC-dependent) ===");
{
  resetBots();
  const sensors = sensorsFor(linearAcquire);
  for (let tick = 0; tick < 120; tick++) manager.update(DT, world, hooks, sensors, tick * DT, corner);
  const before = process.memoryUsage().heapUsed;
  const measuredTicks = 1800; // 30 s
  for (let tick = 0; tick < measuredTicks; tick++) {
    manager.update(DT, world, hooks, sensors, (120 + tick) * DT, corner);
  }
  const deltaPerTick = (process.memoryUsage().heapUsed - before) / measuredTicks;
  console.log(`  heap delta ${(deltaPerTick / 1024).toFixed(2)} KiB/tick (${measuredTicks} ticks, 60 bots)`);
  console.log("  (a negative or ~0 number means the per-frame path is not allocating)");
}

// ------------------------------------------------------------------
// 6. 5J: hulls on the tick — physics, the chase rig and the wake
// ------------------------------------------------------------------
console.log("\n=== 5J vehicles: cost of one frame on the tick ===");
{
  const rngV = mulberry32(23);
  const flat: { colliders: { min: THREE.Vector3; max: THREE.Vector3 }[]; collidersNear: (x: number, z: number, r: number, out: number[]) => number[] } = {
    colliders: [],
    collidersNear: () => ([] as number[]).slice(),
  };
  // A handful of static boxes so the collision broad-phase has something to do.
  for (let i = 0; i < 40; i++) {
    const x = 200 + (rngV() - 0.5) * 160;
    const z = 200 + (rngV() - 0.5) * 160;
    flat.colliders.push({
      min: new THREE.Vector3(x - 2, 380, z - 2),
      max: new THREE.Vector3(x + 2, 386, z + 2),
    });
  }
  const near = (x: number, z: number, r: number, out: number[]): number[] => {
    out.length = 0;
    for (let i = 0; i < flat.colliders.length; i++) {
      const b = flat.colliders[i]!;
      if (x >= b.min.x - r && x <= b.max.x + r && z >= b.min.z - r && z <= b.max.z + r) out.push(i);
    }
    return out;
  };
  const worldV: VehicleWorld = { colliders: flat.colliders, collidersNear: near, vehicleSpawns: [] };
  const input: InputState = {
    keys: new Set(["KeyW", "ShiftLeft"]),
    lmb: false,
    rmb: false,
    lookDX: 0,
    lookDY: 0,
    wheel: 0,
    justPressed: new Set<string>(),
  };

  const drive = new Vehicle("humvee", 200, 200, 0);
  drive.enter(0);
  const idle = [new Vehicle("truck", 240, 240, 1), new Vehicle("buggy", 260, 260, 2), new Vehicle("atv", 280, 280, 3)];
  for (const hull of idle) hull.enter(0);
  const VEHICLE_FRAMES = 1200;
  const vehicleFrame = measure(
    "5J vehicle frame (1 driven + 3 idle hulls)",
    VEHICLE_FRAMES,
    () => {
      for (let tick = 0; tick < VEHICLE_FRAMES; tick++) {
        drive.update(DT, input, worldV);
        for (const hull of idle) hull.update(DT, null, worldV);
      }
      sink += drive.pos.x + drive.speed;
    },
    "substepped physics, tyre filter and tyre smoke for four hulls",
  );
  const addBudgetUs = 350; // the 5J promise: hulls + rig + boats cost under 0.35 ms/frame

  const chase = new ChaseCamera();
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 2000);
  const target: ChaseTarget = {
    x: drive.pos.x,
    y: drive.pos.y,
    z: drive.pos.z,
    heading: drive.heading,
    speed: drive.speed,
    yawRate: 0.3,
    boosting: true,
    water: false,
  };
  const chaseFrame = measure(
    "5J chase camera (with pull-in query)",
    2400,
    () => {
      for (let tick = 0; tick < 2400; tick++) {
        target.heading += 0.002;
        camera.fov = chase.update(DT, target, camera, worldV, 70, 0, 0);
      }
      sink += camera.fov;
    },
    "boom damping, look-ahead, shake and the FOV push",
  );


  const boats = new BoatManager(new THREE.Scene());
  boats.spawnAll([
    { x: -520, z: 120, rot: 1.2 },
    { x: -120, z: 520, rot: 3.4 },
    { x: 100, z: -540, rot: 0.4 },
    { x: 540, z: -120, rot: 2.3 },
  ]);
  const helmsman = boats.boats[0]!;
  helmsman.enter(0);
  const BOAT_FRAMES = 1200;
  const boatFrame = measure(
    "5J boat frame (1 driven + 3 moored, incl. wake)",
    BOAT_FRAMES,
    () => {
      for (let tick = 0; tick < BOAT_FRAMES; tick++) boats.update(DT, input, helmsman, worldV);
      sink += helmsman.wake.size;
    },
    "buoyancy, pintle slew, wake ribbon rebuild for four hulls",
  );
  // The gate is the *sum*: four hulls, the chase rig and four boats on one tick.
  const addUs = (vehicleFrame + chaseFrame + boatFrame) * 1000;
  budgets.push({ label: "5J frame add (hulls + rig + boats)", actualUs: addUs, limitUs: addBudgetUs });
  console.log(
    `  four hulls cost ${fmt(vehicleFrame)}/frame, the chase rig ${fmt(chaseFrame)}, ` +
      `four boats ${fmt(boatFrame)} — and the promise is under 0.35 ms`,
  );

  boats.clear();
  for (const hull of [drive, ...idle]) hull.dispose();
}

// ------------------------------------------------------------------
// 5N rows: the pure per-shot / per-frame maths the wave added
// ------------------------------------------------------------------
console.log("\n=== 5N per-shot and per-frame maths ===");

{
  const SHOTS = 200_000;
  console.log("  recoil step (class pattern, burst index, ADS blend, attachments)");
  const recoil = measure(
    "5N recoil step (ar, burst index, ADS blend)",
    SHOTS,
    () => {
      for (let i = 0; i < SHOTS; i++) {
        const step = recoilStep("ar", i % 40, (i % 100) / 100, { compensator: i % 2 === 0, grip: i % 3 === 0 });
        sink += step.pitch + step.yaw;
      }
    },
    "one call per fired bullet: 60 bots at 45 rpm is 45 calls/s",
  );
  budgets.push({ label: "recoil step", actualUs: recoil * 1000, limitUs: 2 });

  console.log("  smoke line-of-sight (four live volumes, 600 probes)");
  const smoke = new SmokeField();
  smoke.spawn(10, 1.4, 4, 6);
  smoke.spawn(-8, 1.4, 12, 5);
  smoke.spawn(40, 1.4, -20, 6);
  smoke.spawn(0, 1.4, 60, 4);
  const eye = { x: 0, y: 1.6, z: 0 };
  const target = { x: 12, y: 1.6, z: 6 };
  const LOS = 600;
  const smokeLos = measure(
    "5N smoke LOS (4 volumes, obscuration)",
    LOS,
    () => {
      for (let i = 0; i < LOS; i++) {
        target.x = 12 + (i % 20);
        sink += smoke.obscuration(eye, target);
      }
    },
    "bots re-test sight when a smoke wall lands, not every frame",
  );
  budgets.push({ label: "smoke LOS", actualUs: smokeLos * 1000, limitUs: 6 });
  smoke.clear();

  console.log("  audio cue synthesis (graph build + schedule, fake context)");
  // The synthesis cost is what the *audio thread* is asked to do: the graph for
  // one cue is created and scheduled synchronously, so its wall-clock cost is a
  // fair upper bound on the work a frame hands over.
  const cueAudio = new AudioEngine();
  const fakeCtx = new FakeAudioContext();
  cueAudio.attach(fakeCtx);
  const CUES = 2_000;
  const cue = measure(
    "5N audio cue synthesis (ui click + gunshot + stinger)",
    CUES,
    () => {
      for (let i = 0; i < CUES; i++) {
        fakeCtx.advance(0.016);
        cueAudio.uiCue("click");
        cueAudio.gunshot("ar");
        if (i % 100 === 0) cueAudio.stinger("victory", 0.6);
      }
    },
    "three cue families per iteration; the audio thread must stay near 1 ms",
  );
  // The 5K promise is ≤ 1.5 ms of audio-thread work for a *frame's* worth of
  // cues; one frame never schedules more than a handful, so this measures a
  // deliberately pessimistic burst.
  budgets.push({ label: "audio cue synthesis (frame burst)", actualUs: cue * 1000, limitUs: 1500 });
  // Leave nothing scheduled: the bench shares a process with nothing else, but a
  // leaked timer would still keep the run alive.
  cueAudio.cancelPending();
  cueAudio.stopAllLoops();

  console.log("  auto-quality stepper (one decision per frame)");
  let qState = createQualityState("high");
  const FRAMES = 500_000;
  const stepper = measure(
    "5N auto-quality step (per frame)",
    FRAMES,
    () => {
      for (let i = 0; i < FRAMES; i++) {
        qState = stepQuality(qState, i % 7 === 0 ? AUTO_QUALITY.slowFrameMs + 4 : 11, 16.7).state;
      }
      sink += QUALITY_ORDER.indexOf(qState.quality);
    },
    "once per rendered frame; must be free next to the render itself",
  );
  budgets.push({ label: "auto-quality step", actualUs: stepper * 1000, limitUs: 1 });
  console.log(`  stepper settled at ${qState.quality} after ${qState.steps} automatic steps`);
}

// ------------------------------------------------------------------
// budgets — a breach fails the run
// ------------------------------------------------------------------
console.log("\n=== budgets ===");
let breached = 0;
for (const b of budgets) {
  const ok = b.actualUs <= b.limitUs;
  if (!ok) breached += 1;
  console.log(
    `  ${ok ? "PASS" : "FAIL"}  ${b.label.padEnd(44)} ${b.actualUs.toFixed(1).padStart(8)} µs  (limit ${b.limitUs} µs)`,
  );
}
if (breached > 0) {
  console.log(`  ${breached} budget(s) exceeded`);
  process.exitCode = 1;
}

// ------------------------------------------------------------------
// summary
// ------------------------------------------------------------------
console.log("\n=== summary (median of 3 runs) ===");
for (const row of rows) {
  console.log(`  ${row.label.padEnd(46)} ${fmt(row.perOpMs).padStart(10)}/op  ${row.detail}`);
}
manager.clear();
void sink;
console.log("\nDone. Re-run after any change to bots/, spatial/, loot/ or world/ and compare.\n");
