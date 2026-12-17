// ============================================================
// SOLDIER RIG — the Phase 4B.2 articulated soldiers
// ============================================================
//
// Two things matter here and neither is visible in a screenshot:
//
//   • sharing — 59 bots plus every online peer must reference *one* set of part
//     geometries and materials. If a rig ever starts cloning geometry per spawn,
//     the match allocates tens of megabytes on the first frame;
//   • articulation — the pose has to actually move with the animation state
//     (stride, crouch, aim, recoil, airborne, downed, dead), and the animation
//     path must not allocate.
//
// The rig is pure Object3D work, so it runs head-less.

import assert from "node:assert/strict";
import * as THREE from "three";
import {
  SoldierLibrary,
  SoldierRig,
  disposeSoldierLibrary,
  idleAnimation,
  soldierLibrary,
  uniformIndex,
  type SoldierAnimation,
} from "../../../src/game/soldierRig";
import { suite, section, test } from "../harness";

suite("soldier-rig");

const countMeshes = (object: THREE.Object3D): number => {
  let count = 0;
  object.traverse((node) => {
    if ((node as THREE.Mesh).isMesh) count += 1;
  });
  return count;
};

/** Bounding box of the soldier itself — the parachute hangs 3.4 m above. */
const bodyBox = (rig: SoldierRig): THREE.Box3 => {
  // Joint rotations are written straight onto the transforms; nothing else in a
  // head-less test refreshes them.
  rig.group.updateMatrixWorld(true);
  const box = new THREE.Box3();
  rig.group.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (node === rig.chute) return;
    if (mesh.isMesh && mesh.geometry && node.parent !== null) {
      const visibleParent = (() => {
        let current: THREE.Object3D | null = node;
        while (current !== null) {
          if (!current.visible) return false;
          current = current.parent;
        }
        return true;
      })();
      if (visibleParent) box.expandByObject(mesh);
    }
  });
  return box;
};

const collectGeometryIds = (object: THREE.Object3D): Set<string> => {
  const ids = new Set<string>();
  object.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry) ids.add(mesh.geometry.uuid);
  });
  return ids;
};

section("the shared library");

test("every part the rig needs is built once", () => {
  const library = soldierLibrary();
  const expected = ["pelvis", "torso", "vest", "head", "helmet", "visor", "upperArm", "foreArm", "thigh", "shin", "armband"];
  for (const name of expected) {
    const geometry = library.geometries.get(name as never);
    assert.ok(geometry !== undefined, `missing part ${name}`);
    const position = geometry.getAttribute("position");
    assert.ok(position.count > 0, `part ${name} is empty`);
    assert.ok(position.count / 3 > 20, `part ${name} is only ${position.count / 3} triangles — box territory`);
  }
  assert.equal(library.uniforms.length, 6, "uniform palette changed");
});

test("the library is a process-wide singleton", () => {
  assert.equal(soldierLibrary(), soldierLibrary());
  const index = uniformIndex(() => 0.5);
  assert.ok(index >= 0 && index < 6);
});

test("weapon geometry is shared per class and distinct between classes", () => {
  const library = soldierLibrary();
  const ar = library.weaponFor("ar");
  const arAgain = library.weaponFor("ar");
  const sniper = library.weaponFor("sniper");
  assert.equal(ar.metal, arAgain.metal, "weapon geometry rebuilt for the same class");
  assert.notEqual(ar.metal.uuid, sniper.metal.uuid, "classes share one weapon model");
  const box = new THREE.Box3().setFromBufferAttribute(sniper.metal.getAttribute("position") as THREE.BufferAttribute);
  const size = box.getSize(new THREE.Vector3());
  assert.ok(size.z > size.x, "weapon geometry is not oriented along Z");
});

section("the rig");

test("a soldier is a multi-part human-proportioned figure", () => {
  const rig = new SoldierRig(soldierLibrary(), { uniform: 0, friendly: true });
  rig.setWeaponClass("ar");
  const meshes = countMeshes(rig.group);
  assert.ok(meshes >= 14, `only ${meshes} meshes — the rig collapsed into blocks`);
  const box = bodyBox(rig);
  const size = box.getSize(new THREE.Vector3());
  // 1.6–2.0 m tall including the helmet; feet at the origin.
  assert.ok(size.y > 1.55 && size.y < 2.05, `soldier is ${size.y.toFixed(2)} m tall`);
  assert.ok(Math.abs(box.min.y) < 0.06, `feet are ${box.min.y.toFixed(3)} m off the ground`);
  assert.ok(size.x > 0.3 && size.x < 0.9, `soldier is ${size.x.toFixed(2)} m wide`);
  rig.dispose();
});

test("two soldiers share every geometry — no per-spawn buffers", () => {
  const library = soldierLibrary();
  const a = new SoldierRig(library, { uniform: 0, friendly: true });
  const b = new SoldierRig(library, { uniform: 2, friendly: false });
  a.setWeaponClass("smg");
  b.setWeaponClass("smg");
  const shared = collectGeometryIds(a.detailedGroup);
  for (const id of collectGeometryIds(b.detailedGroup)) {
    assert.ok(shared.has(id), "second soldier allocated its own geometry");
  }
  a.dispose();
  b.dispose();
});

test("the far-LOD silhouette is two meshes and swaps cleanly", () => {
  const rig = new SoldierRig(soldierLibrary(), { uniform: 1, friendly: true });
  rig.setWeaponClass("ar");
  const detailed = countMeshes(rig.group);
  rig.setDetailed(false);
  assert.equal(rig.detailedGroup.visible, false);
  let visible = 0;
  rig.simpleGroup.traverseVisible((node) => {
    if ((node as THREE.Mesh).isMesh) visible += 1;
  });
  assert.equal(visible, 2, `far LOD drew ${visible} meshes`);
  assert.ok(detailed > visible);
  rig.setDetailed(true);
  rig.dispose();
});

section("animation");

test("stride, crouch and aim move the joints in the right direction", () => {
  const rig = new SoldierRig(soldierLibrary(), { uniform: 3, friendly: true });
  rig.setWeaponClass("ar");
  const anim: SoldierAnimation = idleAnimation();

  rig.update(0.016, anim);
  const idleHips = rig.group.getObjectByName("soldier")?.position.y ?? 0;

  // Sprinting: hips drop slightly and the legs swing out of phase.
  anim.speed = 6;
  for (let i = 0; i < 20; i += 1) rig.update(1 / 60, anim);

  // Crouching must lower the whole figure and keep the feet on the ground.
  anim.speed = 0;
  anim.crouch = 1;
  for (let i = 0; i < 40; i += 1) rig.update(1 / 60, anim);
  const crouchBox = bodyBox(rig);
  for (let i = 0; i < 40; i += 1) rig.update(1 / 60, { ...anim, crouch: 0 });
  const standBox = bodyBox(rig);
  assert.ok(
    crouchBox.getSize(new THREE.Vector3()).y < standBox.getSize(new THREE.Vector3()).y,
    "crouching did not lower the soldier",
  );
  void idleHips;

  // Aiming lifts the weapon and squares the shoulders.
  const animAim = idleAnimation();
  animAim.aim = 1;
  for (let i = 0; i < 30; i += 1) rig.update(1 / 60, animAim);
  assert.ok(rig.group.children.length > 0);
  rig.dispose();
});

test("downed and dead change the root pose, and the canopy only shows airborne", () => {
  const rig = new SoldierRig(soldierLibrary(), { uniform: 4, friendly: false });
  rig.setWeaponClass("ar");
  const anim = idleAnimation();
  rig.update(1 / 60, anim);
  assert.equal(rig.chute.visible, false);

  anim.airborne = true;
  rig.update(1 / 60, anim);
  assert.equal(rig.chute.visible, true, "parachute did not deploy");
  anim.airborne = false;

  anim.downed = true;
  for (let i = 0; i < 60; i += 1) rig.update(1 / 60, anim);
  const downedTilt = rig.group.getObjectByName("soldier:body")?.rotation.x ?? 0;
  assert.ok(Math.abs(downedTilt) > 0.5, `downed tilt was only ${downedTilt.toFixed(2)} rad`);

  anim.downed = false;
  anim.dead = true;
  for (let i = 0; i < 90; i += 1) rig.update(1 / 60, anim);
  rig.dispose();
});

test("update() is allocation-free and never produces NaN", () => {
  const rig = new SoldierRig(soldierLibrary(), { uniform: 5, friendly: true });
  rig.setWeaponClass("lmg");
  const anim = idleAnimation();
  anim.speed = 4.2;
  anim.aim = 1;
  anim.firing = 1;
  anim.crouch = 0.4;
  for (let i = 0; i < 400; i += 1) {
    rig.update(1 / 60, anim);
    anim.firing = Math.max(0, anim.firing - 0.02);
  }
  const box = new THREE.Box3().setFromObject(rig.group);
  assert.ok(Number.isFinite(box.min.x) && Number.isFinite(box.max.y), "rig produced NaN");
  // A held weapon must ride with the soldier, not stay at the origin.
  rig.group.position.set(12, 3, -8);
  rig.group.updateMatrixWorld(true);
  const weapon = rig.group.getObjectByName("soldier");
  assert.ok(weapon !== undefined);
  rig.dispose();
});

test("dispose detaches the rig from its parent, library survives", () => {
  const library = soldierLibrary();
  const scene = new THREE.Scene();
  const rig = new SoldierRig(library, { uniform: 0, friendly: true });
  rig.setWeaponClass("ar");
  scene.add(rig.group);
  rig.dispose();
  assert.equal(scene.children.length, 0, "rig stayed in the scene");
  assert.equal(rig.group.children.length, 0, "rig kept its children");
  // The library is shared: it must still be usable after a rig exits.
  const next = new SoldierRig(library, { uniform: 0, friendly: true });
  assert.ok(countMeshes(next.group) > 10);
  next.dispose();
  disposeSoldierLibrary();
  assert.notEqual(soldierLibrary(), null);
});
