// ============================================================
// FIRST-PERSON ARMS — gloved hands and sleeves on the view model (4B.1)
// ============================================================
//
// A first-person weapon with nothing holding it reads as a floating prop. These
// are the two forearms: a fabric sleeve with a cuff, a watch on the support
// wrist, and a gloved hand whose four fingers and thumb actually wrap around the
// grip or the handguard instead of hovering beside it.
//
// The hands are built in their own local space (+Z back towards the elbow, −Z
// towards the fingers) and then posed by the caller, so the reload animation can
// move the support hand down to the magwell and back, and the trigger hand up to
// the charging handle, without rebuilding any geometry.
//
// Both arms are merged per material (sleeve, glove, watch metal, watch glass),
// so a full pair of arms is four draw calls.

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export interface ArmMaterials {
  /** Camo/ripstop sleeve fabric. */
  sleeve: THREE.Material;
  /** Dark leather/nomex glove. */
  glove: THREE.Material;
  /** Watch case + bezel. */
  watch: THREE.Material;
  /** Watch crystal. */
  watchGlass: THREE.Material;
}

export interface ArmPose {
  /** Rest position in weapon space. */
  x: number;
  y: number;
  z: number;
  /** Rest rotation (radians). */
  rx: number;
  ry: number;
  rz: number;
}

export interface FirstPersonArms {
  group: THREE.Group;
  /** Support hand (left) — animates onto the magazine during a reload. */
  handL: THREE.Group;
  /** Trigger hand (right) — racks the charging handle at the end of a reload. */
  handR: THREE.Group;
  restL: ArmPose;
  restR: ArmPose;
  geometries: THREE.BufferGeometry[];
}

type Bucket = "sleeve" | "glove" | "watch" | "watchGlass";

/** Small accumulating kit, same pattern as `weaponModels.ts`. */
class ArmKit {
  private readonly buckets = new Map<Bucket, THREE.BufferGeometry[]>();

  /** Flattens indexed primitives so the per-material merge always succeeds. */
  private push(name: Bucket, geo: THREE.BufferGeometry): void {
    if (geo.index === null) {
      this.bucket(name).push(geo);
      return;
    }
    const flat = geo.toNonIndexed();
    geo.dispose();
    this.bucket(name).push(flat);
  }

  private bucket(name: Bucket): THREE.BufferGeometry[] {
    const found = this.buckets.get(name);
    if (found !== undefined) return found;
    const created: THREE.BufferGeometry[] = [];
    this.buckets.set(name, created);
    return created;
  }

  box(name: Bucket, w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): void {
    const geo = new THREE.BoxGeometry(w, h, d);
    if (rx !== 0) geo.rotateX(rx);
    if (ry !== 0) geo.rotateY(ry);
    if (rz !== 0) geo.rotateZ(rz);
    geo.translate(x, y, z);
    this.push(name, geo);
  }

  cylinder(name: Bucket, rTop: number, rBottom: number, length: number, x: number, y: number, z: number, rx = 0, rz = 0, segments = 10): void {
    const geo = new THREE.CylinderGeometry(rTop, rBottom, length, segments, 1, false);
    if (rx !== 0) geo.rotateX(rx);
    if (rz !== 0) geo.rotateZ(rz);
    geo.translate(x, y, z);
    this.push(name, geo);
  }

  /** Tapered tube between two points (fingers, forearms). */
  strut(name: Bucket, rTop: number, rBottom: number, from: THREE.Vector3, to: THREE.Vector3, segments = 8): void {
    const length = from.distanceTo(to);
    if (length < 1e-4) return;
    const geo = new THREE.CylinderGeometry(rTop, rBottom, length, segments, 1, false);
    const mid = new THREE.Vector3().addVectors(from, to).multiplyScalar(0.5);
    const dir = new THREE.Vector3().subVectors(to, from).normalize();
    geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
    geo.translate(mid.x, mid.y, mid.z);
    this.push(name, geo);
  }

  /** Lathe ring (watch bezel) around the Y axis. */
  ring(name: Bucket, radius: number, thickness: number, height: number, x: number, y: number, z: number, segments = 16): void {
    const geo = new THREE.CylinderGeometry(radius, radius, height, segments, 1, true);
    void thickness;
    geo.translate(x, y, z);
    this.push(name, geo);
  }

  finish(materials: ArmMaterials, name: string): { group: THREE.Group; geometries: THREE.BufferGeometry[] } {
    const group = new THREE.Group();
    group.name = name;
    const geometries: THREE.BufferGeometry[] = [];
    for (const [slot, list] of this.buckets) {
      if (list.length === 0) continue;
      const merged = mergeGeometries(list, false);
      for (const part of list) part.dispose();
      if (merged === null) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, materials[slot]);
      mesh.castShadow = false;
      mesh.name = `${name}:${slot}`;
      group.add(mesh);
      geometries.push(merged);
    }
    this.buckets.clear();
    return { group, geometries };
  }
}

/**
 * One gloved hand.
 *
 * Local space: wrist at the origin, fingers curling towards −Z, palm facing −Y
 * (down) so the same hand can wrap a vertical grip or press onto a handguard
 * once the group is rotated by the caller.
 */
function buildHand(materials: ArmMaterials, mirrored: boolean, withWatch: boolean) {
  const kit = new ArmKit();
  const side = mirrored ? -1 : 1;
  // Palm: a chamfered slab, not a cube.
  kit.box("glove", 0.052, 0.028, 0.085, 0, 0, -0.03);
  kit.box("glove", 0.044, 0.014, 0.05, 0, -0.014, -0.06);
  // Knuckle pad.
  kit.box("glove", 0.05, 0.016, 0.03, 0, 0.012, -0.066);
  // Four fingers, each two phalanges curling around the grip axis.
  for (let i = 0; i < 4; i += 1) {
    const fx = (i - 1.5) * 0.0135;
    const start = new THREE.Vector3(fx, -0.004, -0.078);
    const mid = new THREE.Vector3(fx, -0.028, -0.098 - Math.abs(i - 1.5) * 0.002);
    const tip = new THREE.Vector3(fx, -0.05, -0.088);
    kit.strut("glove", 0.0062, 0.0068, start, mid, 6);
    kit.strut("glove", 0.0056, 0.0062, mid, tip, 6);
  }
  // Thumb: across the top of the grip, opposing the fingers.
  kit.strut(
    "glove",
    0.0072,
    0.008,
    new THREE.Vector3(side * 0.026, 0.004, -0.05),
    new THREE.Vector3(side * 0.03, -0.016, -0.085),
    6,
  );
  // Cuff: a fabric gauntlet over the wrist, then the sleeve itself.
  kit.cylinder("sleeve", 0.032, 0.036, 0.05, 0, 0, 0.028, Math.PI / 2, 0, 12);
  kit.cylinder("sleeve", 0.036, 0.046, 0.26, side * 0.012, 0.012, 0.19, Math.PI / 2 - 0.12, side * 0.06, 12);
  // Cuff strap.
  kit.box("glove", 0.058, 0.008, 0.026, 0, 0, 0.05);

  if (withWatch) {
    // Watch on the inner wrist: case, bezel, crystal, strap.
    kit.cylinder("watch", 0.019, 0.019, 0.012, side * 0.012, -0.03, 0.12, 0, 0, 14);
    kit.ring("watch", 0.02, 0.003, 0.014, side * 0.012, -0.03, 0.12, 14);
    kit.cylinder("watchGlass", 0.016, 0.016, 0.004, side * 0.012, -0.038, 0.12, 0, 0, 14);
    kit.box("sleeve", 0.042, 0.008, 0.05, side * 0.012, -0.002, 0.12);
  }
  return kit.finish(materials, mirrored ? "arm:left" : "arm:right");
}

/**
 * Builds both arms.
 *
 * `pistol` pulls the support hand back to the pistol's own dust cover, because a
 * 1911-length slide has no handguard to hold.
 */
export function buildFirstPersonArms(materials: ArmMaterials, pistol: boolean): FirstPersonArms {
  const group = new THREE.Group();
  group.name = "arms";
  const geometries: THREE.BufferGeometry[] = [];

  const left = buildHand(materials, true, true);
  const right = buildHand(materials, false, false);
  geometries.push(...left.geometries, ...right.geometries);

  const restL: ArmPose = pistol
    ? { x: -0.012, y: -0.075, z: 0.012, rx: 0.35, ry: -0.22, rz: 0.08 }
    : { x: -0.008, y: -0.045, z: -0.215, rx: 0.15, ry: -0.12, rz: 0.06 };
  const restR: ArmPose = { x: 0.004, y: -0.062, z: 0.062, rx: 0.28, ry: 0.12, rz: -0.06 };

  left.group.position.set(restL.x, restL.y, restL.z);
  left.group.rotation.set(restL.rx, restL.ry, restL.rz);
  right.group.position.set(restR.x, restR.y, restR.z);
  right.group.rotation.set(restR.rx, restR.ry, restR.rz);

  // The support arm comes in from the left of the frame, the trigger arm from the
  // lower right: mirroring the wrist roll is what sells it without a rig.
  left.group.scale.set(-1, 1, 1);
  group.add(left.group, right.group);

  return {
    group,
    handL: left.group,
    handR: right.group,
    restL,
    restR,
    geometries,
  };
}
