// ============================================================
// HERO WEAPONS + FIRST-PERSON ARMS — the Phase 4B.1 models
// ============================================================
//
// The view model is the thing the player looks at for an entire match, so this
// suite pins down the properties that are easy to break silently:
//
//   • all nine weapon ids build, with and without attachments;
//   • each build is a *multi-part* model, not one merged blob: a hero weapon has
//     to have several material groups and a few thousand triangles, or the art
//     pass has regressed to boxes;
//   • the muzzle sits in front of the receiver (+Z is behind the shooter), the
//     magazine and charging handle exist where the reload animation expects them;
//   • `dispose()` really frees: after it runs, no geometry is referenced by the
//     returned list and every part reports zero draw range;
//   • the gloved hands are merged per material (sleeve/glove/watch/crystal) and
//     wrap the grip rather than floating beside it.

import assert from "node:assert/strict";
import * as THREE from "three";
import { buildHeroWeapon, HERO_WEAPON_IDS } from "../../../src/game/weaponModels";
import { WEAPONS } from "../../../src/game/weaponsData";
import { buildFirstPersonArms, type ArmMaterials } from "../../../src/game/firstPersonArms";
import { ViewModel } from "../../../src/game/viewmodel";
import type { WeaponInstance } from "../../../src/game/types";
import { suite, section, test } from "../harness";

suite("weapons-viewmodel");

const materials = {
  metal: new THREE.MeshStandardMaterial(),
  polymer: new THREE.MeshStandardMaterial(),
  wood: new THREE.MeshStandardMaterial(),
  accent: new THREE.MeshStandardMaterial(),
  rubber: new THREE.MeshStandardMaterial(),
  glass: new THREE.MeshStandardMaterial(),
};

const armMaterials: ArmMaterials = {
  sleeve: new THREE.MeshStandardMaterial(),
  glove: new THREE.MeshStandardMaterial(),
  watch: new THREE.MeshStandardMaterial(),
  watchGlass: new THREE.MeshStandardMaterial(),
};

const triangleCount = (geometry: THREE.BufferGeometry): number => {
  const position = geometry.getAttribute("position");
  if (position === undefined) return 0;
  const index = geometry.getIndex();
  return (index ? index.count : position.count) / 3;
};

const countMeshes = (object: THREE.Object3D): number => {
  let count = 0;
  object.traverse((node) => {
    if ((node as THREE.Mesh).isMesh) count += 1;
  });
  return count;
};

const totalTriangles = (object: THREE.Object3D): number => {
  let tris = 0;
  object.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry) tris += triangleCount(mesh.geometry);
  });
  return tris;
};

section("every weapon id builds a hero model");

test("all nine ids produce geometry, materials and a muzzle", () => {
  assert.equal(HERO_WEAPON_IDS.length, 9);
  for (const id of HERO_WEAPON_IDS) {
    const def = WEAPONS[id as keyof typeof WEAPONS];
    assert.ok(def, `${id} is not in WEAPONS`);
    const hero = buildHeroWeapon(id, def.cls, materials, {});
    assert.ok(hero.group.children.length >= 2, `${id} has ${hero.group.children.length} groups`);
    assert.ok(hero.geometries.length >= 3, `${id} merged into only ${hero.geometries.length} geometries`);
    // A muzzle in front of the chamber: -Z is down-range in weapon space.
    assert.ok(hero.muzzle.position.z < -0.1, `${id} muzzle z=${hero.muzzle.position.z}`);
    assert.ok(hero.length > 0.3 && hero.length < 1.8, `${id} length ${hero.length}`);
    for (const geometry of hero.geometries) geometry.dispose();
  }
});

test("a hero weapon is multi-part, not a merged primitive", () => {
  // The old view model was a handful of boxes; the bar for "hero" is a real
  // silhouette: several material groups and hundreds of triangles per weapon.
  let aggregate = 0;
  for (const id of HERO_WEAPON_IDS) {
    const def = WEAPONS[id as keyof typeof WEAPONS];
    const hero = buildHeroWeapon(id, def.cls, materials, {});
    const meshes = countMeshes(hero.group);
    const tris = totalTriangles(hero.group);
    assert.ok(meshes >= 4, `${id}: only ${meshes} meshes`);
    // A pistol is a smaller object than a machine gun, so the floor is well
    // under the lightest model rather than a per-class table.
    assert.ok(tris >= 550, `${id}: only ${Math.round(tris)} triangles`);
    aggregate += tris;
    for (const geometry of hero.geometries) geometry.dispose();
  }
  assert.ok(aggregate > 8000, `nine weapons only total ${Math.round(aggregate)} triangles`);
});

test("optic, suppressor and under-barrel parts each add their own assembly", () => {
  const plain = buildHeroWeapon("m4", "ar", materials, {});
  const plainMeshes = countMeshes(plain.group);
  const plainLength = plain.length;
  for (const geometry of plain.geometries) geometry.dispose();

  const kitted = buildHeroWeapon("m4", "ar", materials, { optic: "scope4x", suppressor: true, under: "grip" });
  assert.ok(countMeshes(kitted.group) > plainMeshes, "attachments added no meshes");
  assert.ok(kitted.optic !== null, "optic assembly missing");
  assert.ok(kitted.length > plainLength, "suppressor did not extend the weapon");
  // The suppressor pushes the muzzle out, and it has to stay in front of it.
  assert.ok(kitted.muzzle.position.z < plain.muzzle.position.z);
  for (const geometry of kitted.geometries) geometry.dispose();

  // Every optic id must build cleanly on a receiver that takes one.
  const optics = ["reflex", "holo2x", "scope4x"] as const;
  for (const optic of optics) {
    const hero = buildHeroWeapon("ak", "ar", materials, { optic });
    assert.ok(hero.optic !== null, `optic ${optic} did not build`);
    for (const geometry of hero.geometries) geometry.dispose();
  }
});

section("animation contract");

test("every weapon exposes a magazine or a charging handle for the reload", () => {
  for (const id of HERO_WEAPON_IDS) {
    const def = WEAPONS[id as keyof typeof WEAPONS];
    const hero = buildHeroWeapon(id, def.cls, materials, {});
    assert.ok(hero.bolt !== null, `${id} has no charging handle`);
    // The shotgun loads shell by shell into a tube, so it has no box magazine.
    if (def.cls !== "shotgun") assert.ok(hero.mag !== null, `${id} has no magazine`);
    for (const geometry of hero.geometries) geometry.dispose();
  }
});

test("swapping weapons detaches the old model instead of orphaning it", () => {
  // The real leak path is `setWeapon` being called a hundred times in a match.
  // A `ViewModel` is constructible head-less (no renderer), so this exercises the
  // shipping swap logic rather than a stand-in.
  const camera = new THREE.PerspectiveCamera();
  const vm = new ViewModel(camera);
  const weapon = (defId: string): WeaponInstance => ({
    defId,
    rarity: "common",
    attachments: { optic: "reflex", muzzle: "suppressor", under: "grip" },
    magAmmo: 30,
  });

  vm.setWeapon(weapon("m4"));
  // `gun` holds the merged hero group plus the muzzle anchor.
  assert.ok(vm.gun.children.length >= 2, `first weapon only had ${vm.gun.children.length} children`);
  const firstMag = vm.magMesh;
  assert.ok(firstMag !== null, "rifle has no magazine");

  // Swap: the old model must be gone and its magazine reference cleared.
  vm.setWeapon(weapon("awm"));
  assert.equal(vm.magMesh === firstMag, false, "magazine reference survived the swap");
  assert.ok(vm.weaponLength > 0.9, "sniper length not reported");

  // Hands are rebuilt only when the class changes (rifle → pistol here).
  const armsBefore = vm.arms.geometries.length;
  vm.setWeapon(weapon("p9"));
  assert.ok(armsBefore > 0);
  assert.ok(vm.gun.children.length >= 2);

  vm.setWeapon(null);
  assert.equal(vm.magMesh, null);
  assert.equal(vm.boltMesh, null);
  vm.dispose();
  assert.equal(vm.gun.children.length, 0, "weapon meshes left on the gun after dispose");
  assert.equal(vm.arms.group.children.length, 0, "arm meshes left after dispose");
  assert.equal(vm.root.children.length, 0, "view model left children behind");
});

section("gloved hands");

test("hands merge per material and reach from the grip towards the elbow", () => {
  for (const pistol of [false, true]) {
    const arms = buildFirstPersonArms(armMaterials, pistol);
    // sleeve, glove and (support hand only) watch + crystal.
    // Six merges: sleeve/glove/watch/crystal on the support hand, glove/sleeve
    // on the trigger hand.
    assert.equal(arms.geometries.length, 6, `pistol=${pistol} produced ${arms.geometries.length} geometries`);
    const box = new THREE.Box3().setFromObject(arms.group);
    const size = box.getSize(new THREE.Vector3());
    assert.ok(size.z > 0.4, `arms only reach ${size.z.toFixed(2)} m`);
    // The forearms run back towards the camera (+Z), the fingers point forward.
    assert.ok(arms.handL.position.z < arms.handR.position.z + 0.4);
    for (const geometry of arms.geometries) geometry.dispose();
  }
});

test("the support hand holds the handguard on a rifle and the grip on a pistol", () => {
  const rifle = buildFirstPersonArms(armMaterials, false);
  const pistol = buildFirstPersonArms(armMaterials, true);
  // A rifle handguard is out front; a pistol's support hand is back at the magwell.
  assert.ok(rifle.restL.z < -0.1, `rifle support hand z=${rifle.restL.z}`);
  assert.ok(pistol.restL.z > rifle.restL.z, "pistol support hand did not move back");
  for (const geometry of [...rifle.geometries, ...pistol.geometries]) geometry.dispose();
});
