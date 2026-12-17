// ============================================================
// NETCODE — peers, event cursor, room maths (task 2.3)
// ============================================================
//
// Ported from the Phase 1/2 `verify-logic.ts` monolith; only the file
// boundary changed, so every assertion below is the one that already
// guarded this module. 5 checks.

import assert from "node:assert/strict";
import { MATCH_COMBATANTS, botBackfill, callsignTag, dedupeEvents, humanCount, interpolatePosition, isRoomCode, lerpYaw, normalizeRoomCode, parseRoom, parseRoomList, parseSync, peerAlpha, peerTeleported, roomReadiness, sanitizeLocalState, type NetEventWire, type RoomWire } from "../../../src/lib/netcode";
import { suite, section, test } from "../harness";

suite("netcode");

section("online netcode (task 2.3)");

const event = (seq: number, from = "a", type: NetEventWire["type"] = "shot"): NetEventWire => ({
  seq, from, type, data: {}, t: seq,
});

test("the event cursor drops duplicates, gaps and replays", () => {
  const batch = [event(3), event(2), event(2), event(5), event(1), event(4)];
  const first = dedupeEvents(batch, 0);
  assert.deepEqual(first.events.map((e) => e.seq), [1, 2, 3, 4, 5]);
  assert.equal(first.cursor, 5);

  // Replaying the same batch yields nothing and never moves the cursor back.
  const again = dedupeEvents(batch, first.cursor);
  assert.equal(again.events.length, 0);
  assert.equal(again.cursor, 5);

  // A batch that starts above the cursor is still accepted (ring-buffer gaps).
  const gap = dedupeEvents([event(9), event(11)], 5);
  assert.deepEqual(gap.events.map((e) => e.seq), [9, 11]);
  assert.equal(gap.cursor, 11);

  // Batches are capped, oldest first, so nothing is silently skipped.
  const many = Array.from({ length: 30 }, (_, i) => event(i + 1));
  const capped = dedupeEvents(many, 0, 12);
  assert.equal(capped.events.length, 12);
  assert.equal(capped.cursor, 12);

  // Non-finite input cannot corrupt the cursor.
  const junk = dedupeEvents([event(Number.NaN)], Number.NaN);
  assert.equal(junk.events.length, 0);
  assert.equal(junk.cursor, 0);
});

test("peer interpolation is frame-rate independent and bounded", () => {
  const from = { x: 0, y: 0, z: 0 };
  const to = { x: 10, y: 2, z: -10 };
  // alpha 0 and 1 are exact endpoints.
  assert.deepEqual(interpolatePosition(from, to, 0), from);
  assert.deepEqual(interpolatePosition(from, to, 1), to);
  const half = interpolatePosition(from, to, 0.5);
  assert.equal(half.x, 5);

  // One second of 60 fps and one second of 15 fps settle to the same place.
  let slow = { ...from };
  const fast = { ...from };
  const slowStep = peerAlpha(1 / 15, 10);
  for (let i = 0; i < 15; i++) slow = interpolatePosition(slow, to, slowStep);
  let fastPos = { ...from };
  const fastStep = peerAlpha(1 / 60, 10);
  for (let i = 0; i < 60; i++) fastPos = interpolatePosition(fastPos, to, fastStep);
  assert.ok(Math.abs(slow.x - fastPos.x) < 0.05, "same distance travelled at 15 and 60 fps");

  // Alpha is always inside 0..1, even for absurd dt or rate.
  for (const dt of [-1, 0, 1e-6, 0.016, 10, Number.NaN]) {
    const a = peerAlpha(dt, 12);
    assert.ok(a >= 0 && a <= 1, `alpha bounded for dt=${dt}`);
  }
  // A huge jump is a teleport: the renderer snaps instead of dragging.
  assert.equal(peerTeleported({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 5 }), false);
  assert.equal(peerTeleported({ x: 0, y: 0, z: 0 }, { x: 400, y: 0, z: 0 }), true);
});

test("yaw interpolation takes the shortest arc across the wrap point", () => {
  const near = lerpYaw(Math.PI - 0.1, -Math.PI + 0.1, 0.5);
  assert.ok(Math.abs(Math.abs(near) - Math.PI) < 0.11, "crosses ±π the short way");
  assert.equal(lerpYaw(0.4, 0.4, 0.5), 0.4);
  assert.ok(Number.isFinite(lerpYaw(Number.NaN, 1, 0.5)));
  // Never returns an angle outside the input's neighbourhood.
  const step = lerpYaw(0, 1, 0.25);
  assert.ok(step > 0 && step < 1);
});

test("room payloads parse strictly and junk is rejected", () => {
  const room = parseRoom({
    id: "ABC23", code: "ABC23", name: "TEST", mode: "duo", weather: "dynamic",
    botDifficulty: "mixed", fillBots: true, seed: 1234, status: "lobby",
    maxPlayers: 16, startedAt: null, nextSeq: 4,
    players: [
      { id: "p1", callsign: "alpha", level: 3, team: 0, ready: true, isHost: true, hp: 100, armor: 50, x: 1, y: 2, z: 3, yaw: 0.5 },
      { nonsense: true },
    ],
  });
  assert.ok(room);
  assert.equal(room!.players.length, 1, "the malformed player is dropped");
  assert.equal(room!.players[0].callsign, "ALPHA");
  assert.equal(room!.players[0].hp, 100);
  assert.equal(room!.mode, "duo");

  assert.equal(parseRoom(null), null);
  assert.equal(parseRoom({ code: "" }), null);
  assert.equal(parseRoom("nope"), null);

  const sync = parseSync({ players: [], events: [{ seq: 1, from: "x", type: "shot", data: {}, t: 1 }, { seq: 2, type: "bogus" }], seq: 2, status: "in_match" });
  assert.ok(sync);
  assert.equal(sync!.events.length, 1, "unknown event types are rejected");

  const list = parseRoomList({ rooms: [{ code: "AAA22", playerCount: 1 }, null, { code: "" }] });
  assert.equal(list.length, 1);

  assert.equal(isRoomCode("ABC23"), true);
  assert.equal(isRoomCode("abc23"), false, "codes are canonical upper case");
  assert.equal(isRoomCode("ABC1O"), false, "I/O/0/1 are not in the room alphabet");
  assert.equal(normalizeRoomCode(" ab c23 "), "ABC23");
});

test("room maths and local state sanitising stay honest", () => {
  assert.equal(botBackfill(2), MATCH_COMBATANTS - 2);
  assert.equal(botBackfill(0), MATCH_COMBATANTS);
  assert.equal(botBackfill(Number.NaN), MATCH_COMBATANTS);
  assert.equal(humanCount(null), 0);
  assert.equal(callsignTag("nightowl", true), "[HUMAN] NIGHTOWL");
  assert.equal(callsignTag("bot-17", false), "BOT-17");

  const lobby: RoomWire = {
    id: "X", code: "X1", name: "n", mode: "squad", weather: "dynamic", botDifficulty: "mixed",
    fillBots: true, seed: 1, status: "lobby", maxPlayers: 16, startedAt: null, nextSeq: 1,
    players: [
      { id: "a", callsign: "A", level: 1, team: 0, ready: true, isHost: true, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, hp: 100, armor: 0, alive: true, downed: false, crouched: false, chute: "off", weaponId: "p9", inVehicle: false, kills: 0 },
      { id: "b", callsign: "B", level: 1, team: 1, ready: false, isHost: false, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, hp: 100, armor: 0, alive: true, downed: false, crouched: false, chute: "off", weaponId: "p9", inVehicle: false, kills: 0 },
    ],
  };
  const readiness = roomReadiness(lobby);
  assert.equal(readiness.humans, 2);
  assert.equal(readiness.ready, 1);
  assert.equal(readiness.canStart, false, "a match cannot start while someone is not ready");
  assert.equal(roomReadiness(null).canStart, false);

  const state = sanitizeLocalState({ x: 1, y: 2, z: 3, hp: 5000, armor: -20, weaponId: "m4", kills: 2.7, junk: 1 });
  assert.ok(state);
  assert.equal(state!.hp, 1000, "hp is clamped");
  assert.equal(state!.armor, 0, "armor is clamped");
  assert.equal(state!.kills, 2, "kills are integers");
  assert.equal(sanitizeLocalState("nope"), null);
  assert.equal(sanitizeLocalState({ x: Number.NaN })!.x, 0, "NaN becomes 0, never null on the wire");
});
