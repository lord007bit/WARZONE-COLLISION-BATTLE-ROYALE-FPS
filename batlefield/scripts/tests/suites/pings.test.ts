// ============================================================
// PINGS — the squad information layer (task 5H)
// ============================================================
//
// Everything that can go wrong with a ping is a *communication* failure: a
// marker that never expires, a marker that hides the aim, a solo player whose
// pings are silently dropped because the netcode path is "online only", or a
// keybind that steals a shipped action. Each of those is a test here, plus the
// cartography the tactical map gained in the same task.

import assert from "node:assert/strict";
import * as THREE from "three";
import {
  PING,
  PING_KINDS,
  addPing,
  canPing,
  createPing,
  formatPingDistance,
  fromWire,
  markerAlpha,
  markerScale,
  pingColor,
  pingLabel,
  pingPosition,
  poolMarkers,
  stepPings,
  syncPings,
  toWire,
  type Ping,
  type PingWire,
} from "../../../src/lib/pings";
import { DEFAULT_KEYBINDS, findConflicts } from "../../../src/lib/keybinds";
import {
  CONTOUR_STEP,
  SUB_AREAS,
  contourLines,
  footprintsFrom,
  onIsland,
  subAreaAt,
  visibleSubAreas,
} from "../../../src/game/cartography";
import { POIS, terrainHeight } from "../../../src/game/world";
import { suite, section, test } from "../harness";

suite("pings");

section("the keybind is conflict-free");

test("the shipped bindings have no conflicts at all", () => {
  const conflicts = findConflicts(DEFAULT_KEYBINDS);
  assert.deepEqual(conflicts, [], `shipped conflicts: ${JSON.stringify(conflicts)}`);
  assert.equal(DEFAULT_KEYBINDS.ping, "KeyX");
  // It must not collide with the two keys spectating hard-codes.
  assert.notEqual(DEFAULT_KEYBINDS.ping, "KeyQ");
  assert.notEqual(DEFAULT_KEYBINDS.ping, "KeyE");
  assert.notEqual(DEFAULT_KEYBINDS.ping, DEFAULT_KEYBINDS.interact);
  assert.notEqual(DEFAULT_KEYBINDS.ping, DEFAULT_KEYBINDS.use);
  assert.notEqual(DEFAULT_KEYBINDS.ping, DEFAULT_KEYBINDS.map);
});

section("the four intents");

test("every kind has a label, a colour and a sane lifetime", () => {
  for (const kind of PING_KINDS) {
    assert.ok(pingLabel(kind).length > 0);
    assert.match(pingColor(kind), /^#[0-9a-f]{6}$/);
    const ping = createPing(kind, { x: 1, y: 2, z: 3 });
    assert.equal(ping.kind, kind);
    assert.ok(ping.life === (kind === "moving" ? PING.movingLife : PING.life));
    assert.ok(ping.id.length > 0);
    assert.equal(ping.author, "self");
  }
  // "moving here" outlives a spot ping: it is an order, not a dot.
  assert.ok(PING.movingLife > PING.life);
});

test("a ping placed at a wall lands on the wall, not in the sky", () => {
  const at = pingPosition({ x: 0, y: 5, z: 0 }, { x: 1, y: 0, z: 0 }, 30);
  assert.deepEqual([at.x, at.y, at.z], [30, 5, 0]);
  // Distance is clamped to something a player can actually see.
  const near = pingPosition({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, 0.1);
  assert.ok(near.z >= 2);
  const far = pingPosition({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, 9000);
  assert.ok(far.z <= 120);
  // A non-normalised direction still works.
  const scaled = pingPosition({ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, 5);
  assert.ok(Math.abs(scaled.x - 5) < 1e-9);
});

section("lifetime, pooling and the cooldown");

test("a ping expires and a list never exceeds the pool", () => {
  const pings: Ping[] = [];
  for (let i = 0; i < PING.maxMarkers + 5; i += 1) {
    addPing(pings, createPing("loot", { x: i, y: 0, z: 0 }));
  }
  assert.equal(pings.length, PING.maxMarkers, "the pool must bound the list");
  const ids = new Set(pings.map((p) => p.id));
  assert.equal(ids.size, pings.length, "the oldest must be evicted, not duplicated");
  // Ageing runs to zero and drops the marker.
  for (let i = 0; i < 600; i += 1) stepPings(pings, 0.25);
  assert.equal(pings.length, 0, "pings must expire");
  // The cooldown is a rate limit, not a suggestion: a ping one frame after the
  // last one is refused, and the very first ping (no previous stamp) is free.
  assert.equal(canPing(-PING.cooldown, 0), true);
  assert.equal(canPing(0, 0), false, "a ping at t=0 must not allow a second at t=0");
  assert.equal(canPing(0, PING.cooldown * 0.5), false);
  assert.equal(canPing(0, PING.cooldown), true);
  assert.equal(canPing(Number.NaN, 5), true);
  assert.equal(canPing(0, Number.NaN), false);
});

test("marker alpha and size stay inside the aim", () => {
  const ping = createPing("enemy", { x: 0, y: 0, z: 0 });
  assert.equal(markerAlpha(ping, 10), 1, "a fresh near marker is fully opaque");
  const far = markerAlpha(ping, PING.farRange + 200);
  assert.ok(far > 0.25 && far < 1, `a far marker fades but stays visible (${far})`);
  assert.ok(markerAlpha(ping, PING.farRange + 1000) >= 0.25, "distance alone never hides a marker");
  const aged = { ...ping, age: ping.life * 0.99 };
  assert.ok(markerAlpha(aged, 10) < 0.1, "an almost-expired marker must fade");
  const dead = { ...ping, age: ping.life };
  assert.equal(markerAlpha(dead, 10), 0);
  // Occlusion fades but never hides completely once you have seen it.
  const hidden = markerAlpha(ping, 10, 1);
  assert.ok(hidden > 0 && hidden < 1, `occluded alpha ${hidden}`);
  // Size: near markers are bigger, and nothing exceeds the cap.
  assert.ok(markerScale(5) > markerScale(120));
  assert.ok(markerScale(0.5) <= 26 * 1.6);
  assert.ok(markerScale(5000) >= 11);
});

section("projection");

test("projection puts pings on screen and pools the result", () => {
  const pings: Ping[] = [
    createPing("enemy", { x: 0, y: 0, z: -20 }),
    createPing("loot", { x: 4, y: 0, z: -10 }),
    createPing("moving", { x: 0, y: 0, z: 30 }),
  ];
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 2000);
  camera.position.set(0, 1.7, 0);
  camera.lookAt(0, 1.7, -1);
  camera.updateMatrixWorld(true);
  const screen = poolMarkers(
    pings,
    camera.position,
    (v) => v.project(camera),
    { width: 1920, height: 1080 },
  );
  assert.equal(screen.length, 3, "every live ping must project");
  const ahead = screen.find((m) => m.kind === "enemy");
  assert.ok(ahead !== undefined);
  assert.ok(ahead.onscreen, "a ping straight ahead must be on screen");
  assert.ok(ahead.x > 800 && ahead.x < 1100, `x ${ahead.x}`);
  assert.ok(ahead.distance > 19 && ahead.distance < 21);
  const behind = screen.find((m) => m.kind === "moving");
  assert.ok(behind !== undefined);
  assert.equal(behind.onscreen, false, "a ping behind the camera is off screen");
  // The buffer is reused, not reallocated.
  const again = poolMarkers(pings, camera.position, (v) => v.project(camera), { width: 1920, height: 1080 }, () => 0, screen);
  assert.equal(again, screen, "projection must reuse the caller's buffer");
});

section("squad sync and solo mode");

test("pings round-trip the wire and solo mode is a clean no-op", () => {
  const ping = createPing("loot", { x: 12, y: 3, z: -8 }, "mate", "PORT");
  const wire = toWire(ping);
  assert.equal(wire.kind, "loot");
  assert.equal(wire.x, 12);
  const local = fromWire(wire);
  assert.ok(local !== null);
  assert.equal(local.id, ping.id);
  assert.equal(local.y, 0, "the wire carries x/z only");

  // Unsupported kinds and junk coordinates are rejected.
  assert.equal(fromWire({ ...wire, kind: "nuke" as never }), null);
  assert.equal(fromWire({ ...wire, x: Number.NaN }), null);

  // Solo: peers = 0 leaves the list untouched (local-only play).
  const solo: Ping[] = [createPing("enemy", { x: 0, y: 0, z: 0 })];
  const before = solo.length;
  syncPings(solo, [wire], 0);
  assert.equal(solo.length, before, "solo play must not pull in squad pings");

  // Squad: the remote ping is added once, and not again next frame.
  const squad: Ping[] = [];
  syncPings(squad, [wire as PingWire], 2);
  syncPings(squad, [wire as PingWire], 2);
  assert.equal(squad.length, 1, "a remote ping was duplicated");
  assert.equal(squad[0].author, "mate");
});

test("distances read the way a player says them", () => {
  assert.equal(formatPingDistance(42.4), "42 M");
  assert.equal(formatPingDistance(999), "999 M");
  assert.equal(formatPingDistance(1240), "1.2 KM");
  assert.equal(formatPingDistance(Number.NaN), "—");
});

section("cartography");

test("contours follow the island and every district has a name", () => {
  const lines = contourLines(terrainHeight, 1200, 48);
  assert.ok(lines.length > 0, "the island must produce contours");
  const heights = lines.map((l) => l.height);
  for (const height of heights) {
    assert.ok(height >= 0 && height < 200, `contour at ${height} m`);
    const octaves = height / CONTOUR_STEP;
    assert.ok(Math.abs(octaves - Math.round(octaves)) < 1e-6, `contour at ${height} m is off the interval`);
    assert.ok(!Object.is(height, -0), "a contour must not be negative zero");
  }
  assert.ok(Math.max(...heights) >= 40, "the hill must show at least a couple of rings");
  for (const line of lines) {
    assert.ok(line.points.length >= 2 && line.points.length % 2 === 0);
    for (const [x, z] of line.points) {
      assert.ok(Number.isFinite(x) && Number.isFinite(z));
      assert.ok(Math.abs(x) <= 620 && Math.abs(z) <= 620);
    }
  }
  // Every POI resolves to a named sub-area, and the most specific one wins.
  for (const poi of POIS) {
    const area = subAreaAt(poi.x, poi.z);
    assert.ok(area !== null, `${poi.name} has no sub-area`);
    assert.ok(area.radius > 0);
  }
  assert.equal(subAreaAt(0, 0), null, "open water has no name");
  assert.ok(SUB_AREAS.length >= 12, "the map needs a real vocabulary");
  assert.ok(visibleSubAreas(2).length <= SUB_AREAS.length);
  assert.ok(visibleSubAreas(1).length <= visibleSubAreas(2).length);
});

test("footprints come from real colliders and stay on the island", () => {
  const colliders = [
    { min: new THREE.Vector3(0, 0, 0), max: new THREE.Vector3(20, 12, 14) },
    { min: new THREE.Vector3(-30, 0, -30), max: new THREE.Vector3(-12, 8, -16) },
    // A terrain slab and a railing: neither is a building.
    { min: new THREE.Vector3(-600, -1, -600), max: new THREE.Vector3(600, 0, 600) },
    { min: new THREE.Vector3(5, 0, 5), max: new THREE.Vector3(5.4, 1.2, 40) },
  ];
  const fps = footprintsFrom(colliders);
  assert.equal(fps.length, 2, `kept ${fps.length} footprints`);
  for (const fp of fps) {
    assert.ok(fp.w >= 2.5 && fp.d >= 2.5 && fp.height >= 3);
    assert.equal(onIsland(fp.x, fp.z), true);
  }
  assert.equal(onIsland(0, 0), true);
  assert.equal(onIsland(900, 900), false);
});
