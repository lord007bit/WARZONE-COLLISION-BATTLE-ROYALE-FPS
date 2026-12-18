// ============================================================
// ACOUSTICS — zones, occlusion, air absorption and tension (task 5K)
// ============================================================
//
// The mix's decisions are pure, so they are measured here rather than listened
// to: the zone table is the plan's numbers, the crossfade is an identity
// (out² + in² === 1), occlusion is exactly -6 dB and 2.2 kHz, and the
// heartbeat is monotonic in the number of players left.

import assert from "node:assert/strict";
import {
  ACOUSTICS,
  ACOUSTIC_ZONES,
  acousticZoneLabels,
  airAbsorb,
  audible,
  crackGain,
  crossfade,
  heartbeatBpm,
  heartbeatInterval,
  heartbeatLevel,
  isCrack,
  occlusion,
  reverbSendFor,
  segmentHitsBox,
  volumeAt,
  volumeNameAt,
  zoneAt,
  zoneOf,
  zoneProfile,
} from "../../../src/game/acoustics";
import { suite, section, test } from "../harness";

suite("acoustics");

section("zones");

test("the three zones carry the plan's reverb times", () => {
  assert.deepEqual([...ACOUSTIC_ZONES], ["open", "interior", "bunker"]);
  assert.equal(ACOUSTICS.zones.open.rt60, 1.1);
  assert.equal(ACOUSTICS.zones.interior.rt60, 0.55);
  assert.equal(ACOUSTICS.zones.bunker.rt60, 2.4);
  // A bunker is not just longer than a field, it is wetter and darker.
  assert.ok(ACOUSTICS.zones.bunker.send > ACOUSTICS.zones.interior.send);
  assert.ok(ACOUSTICS.zones.bunker.dampingHz < ACOUSTICS.zones.interior.dampingHz);
  assert.ok(ACOUSTICS.zones.interior.dampingHz < ACOUSTICS.zones.open.dampingHz);
});

test("a zone lookup is total: unknown values are open air", () => {
  assert.equal(zoneOf("bunker"), "bunker");
  assert.equal(zoneOf("interior"), "interior");
  for (const bad of [undefined, null, 7, {}, "cave", ""]) {
    assert.equal(zoneOf(bad), "open", `${String(bad)} must fall back to open`);
  }
  assert.equal(zoneProfile("open").rt60, ACOUSTICS.zones.open.rt60);
});

test("the crossfade is click-free by construction", () => {
  assert.equal(ACOUSTICS.crossfadeSeconds, 0.35);
  for (let i = 0; i <= 20; i++) {
    const t = (ACOUSTICS.crossfadeSeconds * i) / 20;
    const env = crossfade(t);
    assert.ok(env.out >= 0 && env.out <= 1, `out out of bounds at ${t}`);
    assert.ok(env.in >= 0 && env.in <= 1, `in out of bounds at ${t}`);
    // Equal power: the sum of squares never dips and never exceeds one.
    assert.ok(Math.abs(env.out * env.out + env.in * env.in - 1) < 1e-9, `envelope is not equal-power at ${t}`);
  }
  // Ends exactly where they should, and a fade "past the end" is finished.
  assert.deepEqual(crossfade(0), { out: 1, in: 0 });
  assert.ok(Math.abs(crossfade(ACOUSTICS.crossfadeSeconds).in - 1) < 1e-9);
  assert.equal(crossfade(999).in, 1);
  assert.equal(crossfade(-5).out, 1, "a negative time is the start of the fade");
});

test("the reverb send grows from open air to a bunker", () => {
  assert.equal(reverbSendFor("open"), ACOUSTICS.zones.open.send);
  assert.ok(reverbSendFor("bunker") > reverbSendFor("open"));
});

section("volumes");

const volume = (kind: "interior" | "bunker", name: string, x: number, z: number, half = 6, height = 4) =>
  volumeAt(name, kind, x, z, half, half, 0, height);

test("a point is in the zone it is inside, and open air otherwise", () => {
  const volumes = [volume("interior", "DOWNTOWN LOBBY", 0, 0), volume("bunker", "BUNKER 07", 100, 100)];
  assert.equal(zoneAt(0, 1, 0, volumes), "interior");
  assert.equal(zoneAt(100, 1, 100, volumes), "bunker");
  assert.equal(zoneAt(50, 1, 50, volumes), "open", "the gap between them is outside");
  assert.equal(zoneAt(0, 999, 0, volumes), "open", "the roof is the limit");
  assert.equal(zoneAt(0, 1, 0, []), "open", "no volumes at all is legal");
  assert.equal(volumeNameAt(0, 1, 0, volumes), "DOWNTOWN LOBBY");
  assert.equal(volumeNameAt(50, 1, 50, volumes), null);
});

test("a bunker inside a room wins, and the smallest room wins among equals", () => {
  const big = volume("interior", "HANGAR", 0, 0, 30, 8);
  const small = volume("interior", "OFFICE", 0, 0, 4, 4);
  const bunker = volume("bunker", "SHELTER", 0, 0, 2, 3);
  assert.equal(zoneAt(0, 1, 0, [big, small]), "interior");
  assert.equal(volumeNameAt(0, 1, 0, [big, small]), "HANGAR", "the first match wins by name");
  assert.equal(zoneAt(0, 1, 0, [big, bunker]), "bunker", "a bunker beats a room");
  // A point only inside the big one resolves to the big one.
  assert.equal(zoneAt(20, 1, 0, [big, small]), "interior");
});

test("the slab test agrees with intuition", () => {
  const box = { minX: -1, maxX: 1, minY: 0, maxY: 3, minZ: -1, maxZ: 1 };
  assert.equal(segmentHitsBox(-5, 1.5, 0, 5, 1.5, 0, box), true, "straight through the middle");
  assert.equal(segmentHitsBox(-5, 9, 0, 5, 9, 0, box), false, "over the top");
  assert.equal(segmentHitsBox(-5, 1, 5, -5, 1, -5, box), false, "parallel and outside");
  assert.equal(segmentHitsBox(0, 1, 0, 0, 1, 0, box), true, "a point inside counts");
});

section("occlusion and air");

test("one wall is -6 dB and 2.2 kHz; two are -12 dB and 1.2 kHz", () => {
  const wall = { minX: -1, maxX: 1, minY: 0, maxY: 4, minZ: -1, maxZ: 1 };
  const clean = occlusion(-10, 1.5, 0, 10, 1.5, 0, []);
  assert.equal(clean.gain, 1);
  assert.equal(clean.walls, 0);
  assert.equal(clean.lowpassHz, ACOUSTICS.air.maxCutoffHz);

  const one = occlusion(-10, 1.5, 0, 10, 1.5, 0, [wall]);
  assert.equal(one.walls, 1);
  assert.equal(one.gain, 0.5);
  assert.ok(Math.abs(20 * Math.log10(one.gain) + 6) < 0.05, "one wall must cost about 6 dB");
  assert.equal(one.lowpassHz, 2200);

  const second = { minX: 3, maxX: 5, minY: 0, maxY: 4, minZ: -1, maxZ: 1 };
  const two = occlusion(-10, 1.5, 0, 10, 1.5, 0, [wall, second]);
  assert.equal(two.walls, 2);
  assert.equal(two.gain, 0.25);
  assert.equal(two.lowpassHz, 1200);
});

test("occlusion is capped at two walls", () => {
  const walls = [0, 2, 4, 6, 8].map((x) => ({ minX: x, maxX: x + 0.5, minY: 0, maxY: 4, minZ: -1, maxZ: 1 }));
  const result = occlusion(-5, 1, 0, 12, 1, 0, walls);
  assert.equal(result.walls, ACOUSTICS.occlusion.maxWalls);
  assert.equal(result.gain, ACOUSTICS.occlusion.deepGain);
});

test("air absorbs the high end faster than the level", () => {
  const near = airAbsorb(0);
  assert.equal(near.gain, 1);
  assert.equal(near.lowpassHz, ACOUSTICS.air.maxCutoffHz);
  const mid = airAbsorb(90);
  const far = airAbsorb(360);
  assert.ok(mid.gain < near.gain && far.gain < mid.gain, "level must fall with distance");
  assert.ok(mid.lowpassHz < near.lowpassHz && far.lowpassHz < mid.lowpassHz, "the highs must fall faster");
  assert.ok(far.lowpassHz >= ACOUSTICS.air.minCutoffHz, "the low-pass must never close");
  // Level at a kilometre is small but never zero, and past the range it is culled.
  assert.ok(airAbsorb(1000).gain > 0);
  assert.equal(audible(ACOUSTICS.air.maxDistance), true);
  assert.equal(audible(ACOUSTICS.air.maxDistance + 1), false);
  assert.equal(airAbsorb(Number.NaN).gain, 1, "a NaN distance is treated as zero");
});

test("the crack only exists within 4 m of the bullet's path", () => {
  assert.equal(ACOUSTICS.crack.radius, 4);
  assert.equal(isCrack(4.01), false);
  assert.equal(isCrack(5), false);
  assert.equal(isCrack(Infinity), false);
  assert.ok(isCrack(3.9));
  // Closer is louder, and it is monotonic all the way in.
  let last = -1;
  for (let m = 4; m >= 0; m -= 0.25) {
    const gain = crackGain(m);
    assert.ok(gain >= last - 1e-9, `crack gain must not collapse at ${m} m`);
    last = gain;
  }
  assert.equal(crackGain(0), 1);
  assert.equal(crackGain(-1), 1, "a negative miss is a hit");
});

section("tension");

test("the heartbeat tightens monotonically as the lobby thins", () => {
  assert.equal(heartbeatBpm(6), 60);
  assert.equal(heartbeatBpm(20), 60, "a full lobby is calm");
  assert.equal(heartbeatBpm(1), 104);
  let previous = 0;
  for (let alive = 6; alive >= 1; alive -= 0.25) {
    const bpm = heartbeatBpm(alive);
    assert.ok(bpm >= previous - 1e-9, `BPM fell at ${alive} alive`);
    assert.ok(bpm >= 60 && bpm <= 104);
    previous = bpm;
  }
  assert.equal(heartbeatBpm(Number.NaN), 60, "a NaN lobby is calm, not silent");
});

test("the bed is louder when it is tighter, and its interval follows the BPM", () => {
  assert.equal(heartbeatLevel(1), ACOUSTICS.heartbeat.levelMax);
  assert.equal(heartbeatLevel(6), ACOUSTICS.heartbeat.levelMin);
  assert.ok(Math.abs(heartbeatInterval(60) - 1) < 1e-9);
  assert.ok(Math.abs(heartbeatInterval(104) - 60 / 104) < 1e-9);
  assert.equal(heartbeatInterval(0), 3, "an absurd tempo is clamped, not divided by zero");
  assert.ok(heartbeatInterval(1000) < heartbeatInterval(40));
});

test("the heartbeat never fatigues: the bed ducks the ambience", () => {
  assert.ok(ACOUSTICS.heartbeat.duck > 0 && ACOUSTICS.heartbeat.duck < 0.5);
  assert.ok(ACOUSTICS.heartbeat.levelMax < 0.5, "a bed this quiet cannot fatigue");
});

test("the zone labels are stable for the HUD and the subtitles", () => {
  const labels = acousticZoneLabels();
  for (const zone of ACOUSTIC_ZONES) assert.ok(labels[zone].length > 0, `${zone} has no label`);
  assert.equal(labels.open, "OPEN AIR");
});
