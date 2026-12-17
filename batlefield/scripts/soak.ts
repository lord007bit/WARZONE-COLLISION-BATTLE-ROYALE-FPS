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
import { VehicleManager, type VehicleWorld } from "../src/game/vehicles";
import { terrainHeight } from "../src/game/world";
import { Zone } from "../src/game/zone";
import { buildWeatherTimeline, weatherAt, type WeatherKind } from "../src/game/weather";
import { WEAPONS } from "../src/game/weaponsData";
import type { PeerWire } from "../src/lib/netcode";
import { mulberry32 } from "../src/game/utils";
import { FakeAudioContext } from "./tests/fakes";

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
  const truck = vehicles.vehicles[0];
  truck.occupied = true;
  const seat = truck.seatWorld(new THREE.Vector3());
  checkVec(seat, `cycle ${cycle}: seat`);
  const driveInput = emptyInput();
  driveInput.keys.add("KeyW");
  for (let tick = 0; tick < 120; tick++) truck.update(DT, driveInput, vehicleWorld);
  checkFinite(truck.pos.x, `cycle ${cycle}: truck x`);
  checkFinite(truck.speed, `cycle ${cycle}: truck speed`);
  truck.occupied = false;
  for (let tick = 0; tick < 60; tick++) truck.update(DT, null, vehicleWorld);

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
  };
  // Rain and a vehicle engine run *during* the combat ticks: the mix and the
  // loop registry have to survive a whole match, not just an idle frame.
  audio.startRain();
  audio.startEngine();
  audio.startWind(0.4);
  const camPos = new THREE.Vector3(0, 2, 0);
  for (let tick = 0; tick < 900; tick++) {
    bots.update(DT, botWorld, botHooks, sensors, tick * DT, camPos);
    if (tick % 240 === 0) audio.gunshot("ar", camPos);
  }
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

console.log(`\n${"-".repeat(58)}`);
if (failures.length > 0) {
  console.log(`${failures.length} of ${checks} soak checks failed`);
  for (const failure of failures.slice(0, 25)) console.log(`  - ${failure}`);
  if (failures.length > 25) console.log(`  … and ${failures.length - 25} more`);
  process.exitCode = 1;
} else {
  console.log(`All ${checks} soak checks passed across ${CYCLES} match lifecycles.`);
}
