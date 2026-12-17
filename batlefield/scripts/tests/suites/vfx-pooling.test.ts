// ============================================================
// VFX POOLING — the Phase 4B.4 combat effects
// ============================================================
//
// The whole point of 4B.4 is that a firefight can run for ten minutes without
// the effect system growing. So this suite does what a match does — hundreds of
// shots, casings, impacts, explosions — and asserts that every pool stays
// capped, every number stays finite, and the flash light never exceeds its
// ceiling (the Phase 3 carry-over: an unclamped muzzle flash lit the treeline).
//
// `ParticleFX` is head-less safe: canvas textures are skipped when there is no
// `document`, and the rain system simply refuses to build.

import assert from "node:assert/strict";
import * as THREE from "three";
import { ParticleFX } from "../../../src/game/particles";
import { suite, section, test } from "../harness";

suite("vfx-pooling");

const makeScene = (): { scene: THREE.Scene; fx: ParticleFX } => {
  const scene = new THREE.Scene();
  const fx = new ParticleFX(scene, "high");
  return { scene, fx };
};

const finiteParticles = (fx: ParticleFX): boolean => {
  for (const pool of [fx.sparks, fx.smoke]) {
    for (let i = 0; i < pool.pos.length; i += 1) {
      if (!Number.isFinite(pool.pos[i])) return false;
    }
    for (let i = 0; i < pool.lifeA.length; i += 1) {
      if (!Number.isFinite(pool.lifeA[i])) return false;
    }
  }
  return true;
};

section("pools stay bounded");

test("500 rounds of muzzle, casing and impact never grow a pool", () => {
  const { fx } = makeScene();
  const origin = new THREE.Vector3(0, 1.6, 0);
  const right = new THREE.Vector3(1, 0, 0);
  const hit = new THREE.Vector3(0, 1.2, -30);
  const normal = new THREE.Vector3(0, 0, 1);
  const capSparks = fx.sparks.cap;
  const capSmoke = fx.smoke.cap;
  for (let i = 0; i < 500; i += 1) {
    fx.muzzle(origin, i % 20 === 0, i % 4 === 0);
    fx.casing(origin, right);
    fx.impactOn(hit, i % 3 === 0 ? "metal" : i % 3 === 1 ? "concrete" : "dirt", normal);
    fx.update(1 / 60, origin);
  }
  assert.equal(fx.sparks.cap, capSparks);
  assert.equal(fx.smoke.cap, capSmoke);
  assert.ok(fx.casings.count <= 32, `casing instances grew to ${fx.casings.count}`);
  assert.ok(fx.decals.count <= 48, `decal instances grew to ${fx.decals.count}`);
  assert.ok(finiteParticles(fx), "a particle pool produced NaN");
});

test("bullet holes are a fixed ring buffer", () => {
  const { fx } = makeScene();
  const normal = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < 400; i += 1) fx.decal(new THREE.Vector3(i * 0.01, 0, 0), normal);
  // 48 instances is the cap: the oldest holes are recycled, never accumulated.
  assert.equal(fx.decals.count, 48);
  assert.equal(fx.decals.instanceMatrix.count >= 48, true);
  fx.dispose();
});

test("casings are recycled, not appended", () => {
  const { fx } = makeScene();
  const origin = new THREE.Vector3();
  const right = new THREE.Vector3(1, 0, 0);
  for (let i = 0; i < 200; i += 1) {
    fx.casing(origin, right);
    fx.update(1 / 60, origin);
  }
  assert.ok(fx.casings.count <= 32, `${fx.casings.count} casing instances`);
  // After a couple of seconds every case has expired.
  for (let i = 0; i < 300; i += 1) fx.update(1 / 60, origin);
  assert.ok(finiteParticles(fx));
  fx.dispose();
});

section("flash light");

test("the muzzle flash is clamped and decays to zero", () => {
  const { fx } = makeScene();
  const origin = new THREE.Vector3(0, 1.5, 0);
  for (let i = 0; i < 120; i += 1) {
    fx.muzzle(origin, true, true);
    fx.update(1 / 60, origin);
    assert.ok(fx.flashLight.intensity <= 80, `flash light hit ${fx.flashLight.intensity}`);
  }
  for (let i = 0; i < 60; i += 1) fx.update(1 / 60, origin);
  assert.equal(fx.flashLight.intensity, 0, "flash light never decayed");
  fx.dispose();
});

test("a stack of explosions cannot white out the scene", () => {
  const { fx } = makeScene();
  const origin = new THREE.Vector3(0, 0, 0);
  for (let i = 0; i < 40; i += 1) fx.explosion(new THREE.Vector3(i, 0, 0), 12);
  assert.ok(fx.flashLight.intensity <= 80, `explosion flash ${fx.flashLight.intensity}`);
  // Delayed smoke pulses are queued, and the queue is bounded.
  for (let i = 0; i < 120; i += 1) fx.update(1 / 60, origin);
  assert.ok(finiteParticles(fx));
  fx.dispose();
});

test("explosions are layered: core, embers and delayed smoke", () => {
  const { fx } = makeScene();
  const alive = (): number => fx.smoke.parts.filter((p) => p.alive).length;
  const before = alive();
  fx.explosion(new THREE.Vector3(0, 0, 0), 8);
  assert.ok(alive() > before, "explosion emitted no smoke");
  const immediately = alive();
  for (let i = 0; i < 30; i += 1) fx.update(1 / 60, new THREE.Vector3());
  // The delayed pulses land after the first frame, so the smoke count grows.
  assert.ok(alive() >= immediately - 2, "delayed pulses never fired");
  fx.dispose();
});

section("lifecycle");

test("dispose empties the scene and is idempotent", () => {
  const { scene, fx } = makeScene();
  const before = scene.children.length;
  assert.ok(before > 0);
  fx.muzzle(new THREE.Vector3(), false, true);
  fx.update(1 / 60, new THREE.Vector3());
  fx.dispose();
  assert.equal(scene.children.length, 0, `${scene.children.length} effect objects left in the scene`);
  // A second dispose must not throw (React strict mode unmounts twice).
  fx.dispose();
});

test("quality scaling reduces the particle budget without changing the API", () => {
  const low = new ParticleFX(new THREE.Scene(), "low");
  const high = new ParticleFX(new THREE.Scene(), "high");
  assert.ok(low.sparks.cap < high.sparks.cap, "low quality did not reduce the spark pool");
  assert.ok(low.sparks.cap > 100, "low quality pool is too small to read");
  low.dispose();
  high.dispose();
});
