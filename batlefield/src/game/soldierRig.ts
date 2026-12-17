// ============================================================
// SOLDIER RIG — articulated tactical soldier for bots and peers (4B.2)
// ============================================================
//
// Phase 3 drew a bot as eleven boxes: a torso cube, a head cube, two leg boxes,
// two arm boxes and a gun box. This module replaces that with a shared-geometry,
// human-proportioned tactical rig:
//
//   • helmet with side rails, an NVG mount and a goggle/visor face
//   • balaclava head and neck
//   • plate carrier with magazine pouches, shoulder pads, belt kit and backpack
//   • upper arms, forearms and gloved hands on real elbow joints
//   • thighs, shin guards and combat boots on knee joints
//   • a 3-D weapon in the hands that matches the bot's weapon class
//
// Everything is instanced geometry-wise: `SoldierLibrary` builds each part and
// material **once**, and all 59 bots (plus every online peer) reference those
// buffers, so adding a soldier costs meshes but no new geometry or materials.
//
// Motion is procedural and driven by one `SoldierAnimation` struct: stride,
// crouch, aim, recoil, airborne (parachute harness), downed bleed-out and the
// elimination collapse. No skinning, no per-frame allocation — every joint is a
// `Group` whose rotation is written in place.

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { MaterialLibrary } from "./materials";

/** Everything the animation needs to know about a soldier this frame. */
export interface SoldierAnimation {
  /** Horizontal speed in m/s (0 = standing). */
  speed: number;
  grounded: boolean;
  /** 0..1 crouch blend. */
  crouch: number;
  /** 0..1 aim-down-sights blend (raises the weapon to the shoulder). */
  aim: number;
  /** 0..1 recoil impulse; decays on its own. */
  firing: number;
  /** Parachute deployed (freefall/fly-in pose + visible canopy). */
  airborne: boolean;
  downed: boolean;
  dead: boolean;
}

export function idleAnimation(): SoldierAnimation {
  return { speed: 0, grounded: true, crouch: 0, aim: 0, firing: 0, airborne: false, downed: false, dead: false };
}

/** Team styling: uniform tint plus the armband accent. */
export interface SoldierStyle {
  /** Index into the library's uniform palette. */
  uniform: number;
  friendly: boolean;
}

const UNIFORM_TINTS = [0x4a5340, 0x5b5a48, 0x3e4438, 0x55504a, 0x46503e, 0x6b6250] as const;

/** Palette index for a bot, deterministic from the spawn RNG. */
export function uniformIndex(rng: () => number): number {
  return Math.floor(rng() * UNIFORM_TINTS.length) % UNIFORM_TINTS.length;
}

/* --------------------------------------------------------------- geometry */

type PartName =
  | "pelvis" | "torso" | "vest" | "head" | "helmet" | "visor"
  | "upperArm" | "foreArm" | "thigh" | "shin" | "armband";

/**
 * Shared soldier geometry + materials.
 *
 * Owned by a module-level singleton (`soldierLibrary()`), because a match spawns
 * dozens of soldiers across two managers and rebuilding this per manager would
 * double every buffer for no reason.
 */
export class SoldierLibrary {
  readonly geometries = new Map<PartName, THREE.BufferGeometry>();
  readonly uniforms: THREE.MeshStandardMaterial[] = [];
  readonly gear: THREE.MeshStandardMaterial;
  readonly helmetMat: THREE.MeshStandardMaterial;
  readonly visorMat: THREE.MeshStandardMaterial;
  readonly accentFriendly: THREE.MeshStandardMaterial;
  readonly accentHostile: THREE.MeshStandardMaterial;
  readonly chuteFriendly: THREE.MeshStandardMaterial;
  readonly chuteHostile: THREE.MeshStandardMaterial;
  readonly weaponMetal: THREE.MeshStandardMaterial;
  readonly weaponPolymer: THREE.MeshStandardMaterial;
  readonly weaponAccent: THREE.MeshStandardMaterial;
  /** Per-class weapon geometry (metal, polymer, accent) — shared by every bot. */
  private readonly weapons = new Map<string, { metal: THREE.BufferGeometry; polymer: THREE.BufferGeometry; accent: THREE.BufferGeometry }>();
  private disposed = false;

  constructor(library?: MaterialLibrary) {
    const surface = (
      name: Parameters<MaterialLibrary["get"]>[0],
      fallback: number,
      roughness: number,
      metalness: number,
      tint?: number,
    ): THREE.MeshStandardMaterial => {
      if (library === undefined) {
        return new THREE.MeshStandardMaterial({ color: tint ?? fallback, roughness, metalness });
      }
      const material = library.get(name).clone();
      material.color.setHex(tint ?? fallback);
      material.roughness = roughness;
      material.metalness = metalness;
      return material;
    };

    for (const tint of UNIFORM_TINTS) {
      const material = surface("camo", tint, 0.94, 0.0, tint);
      this.uniforms.push(material);
    }
    this.gear = surface("camo", 0x2b2f2a, 0.86, 0.06, 0x2b2f2a);
    this.helmetMat = surface("metalPainted", 0x333a35, 0.74, 0.18, 0x333a35);
    this.visorMat = surface("glass", 0x0b1014, 0.16, 0.55, 0x0b1014);
    this.visorMat.opacity = 0.85;
    this.accentFriendly = new THREE.MeshStandardMaterial({
      color: 0x35e05a,
      emissive: 0x1cff55,
      emissiveIntensity: 0.85,
      roughness: 0.6,
    });
    this.accentHostile = new THREE.MeshStandardMaterial({ color: 0xd8d8d8, roughness: 0.7 });
    this.chuteFriendly = surface("camo", 0x2f8a44, 0.95, 0.0, 0x2f8a44);
    this.chuteHostile = surface("camo", 0x9c3b30, 0.95, 0.0, 0x9c3b30);
    this.weaponMetal = surface("metalDark", 0x23262a, 0.42, 0.72, 0x23262a);
    this.weaponPolymer = surface("metalPainted", 0x15181b, 0.8, 0.12, 0x15181b);
    this.weaponAccent = surface("steel", 0x6a7076, 0.45, 0.55, 0x6a7076);

    this.buildParts();
  }

  private addPart(name: PartName, geometries: THREE.BufferGeometry[]): void {
    const merged = mergeGeometries(geometries, false);
    for (const geo of geometries) geo.dispose();
    if (merged === null) return;
    merged.computeBoundingSphere();
    this.geometries.set(name, merged);
  }

  /** Flattens an indexed primitive so it can merge with the extruded slabs. */
  private static flat(geo: THREE.BufferGeometry): THREE.BufferGeometry {
    if (geo.index === null) return geo;
    const flat = geo.toNonIndexed();
    geo.dispose();
    return flat;
  }

  private buildParts(): void {
    const flat = SoldierLibrary.flat;

    // ---- pelvis + torso (fabric) ----
    this.addPart("pelvis", [
      flat(new THREE.CapsuleGeometry(0.135, 0.1, 4, 10).rotateZ(Math.PI / 2)),
    ]);
    this.addPart("torso", [
      flat(new THREE.CapsuleGeometry(0.155, 0.2, 6, 12)),
      flat(new THREE.CapsuleGeometry(0.06, 0.18, 4, 8).translate(-0.19, 0.2, 0)),
      flat(new THREE.CapsuleGeometry(0.06, 0.18, 4, 8).translate(0.19, 0.2, 0)),
    ]);

    // ---- plate carrier, pouches, belt, backpack (gear) ----
    const vest = new THREE.Shape();
    vest.moveTo(-0.19, 0.16);
    vest.lineTo(0.19, 0.16);
    vest.lineTo(0.21, -0.14);
    vest.lineTo(-0.21, -0.14);
    vest.closePath();
    const vestGeo = new THREE.ExtrudeGeometry(vest, {
      depth: 0.16,
      bevelEnabled: true,
      bevelThickness: 0.015,
      bevelSize: 0.015,
      bevelSegments: 2,
      steps: 1,
      curveSegments: 4,
    });
    vestGeo.translate(0, 0, -0.08);
    const pouches: THREE.BufferGeometry[] = [flat(vestGeo)];
    for (let i = 0; i < 3; i += 1) {
      pouches.push(flat(new THREE.BoxGeometry(0.085, 0.13, 0.05).translate(-0.1 + i * 0.1, 0.0, -0.13)));
    }
    // Shoulder straps + admin pouch + belt + backpack.
    pouches.push(flat(new THREE.BoxGeometry(0.07, 0.2, 0.05).translate(-0.13, 0.24, -0.06)));
    pouches.push(flat(new THREE.BoxGeometry(0.07, 0.2, 0.05).translate(0.13, 0.24, -0.06)));
    pouches.push(flat(new THREE.BoxGeometry(0.16, 0.1, 0.05).translate(0, 0.1, -0.14)));
    pouches.push(flat(new THREE.CapsuleGeometry(0.1, 0.16, 4, 10).rotateZ(Math.PI / 2).translate(0, -0.14, 0)));
    const pack = new THREE.ExtrudeGeometry(
      (() => {
        const shape = new THREE.Shape();
        shape.moveTo(-0.15, 0.2);
        shape.lineTo(0.15, 0.2);
        shape.lineTo(0.17, -0.2);
        shape.lineTo(-0.17, -0.2);
        shape.closePath();
        return shape;
      })(),
      { depth: 0.16, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.02, bevelSegments: 2, steps: 1 },
    );
    pack.translate(0, 0.02, 0.08);
    pouches.push(flat(pack));
    // Radio + antenna on the back.
    pouches.push(flat(new THREE.BoxGeometry(0.05, 0.1, 0.04).translate(0.1, 0.16, 0.17)));
    pouches.push(flat(new THREE.CylinderGeometry(0.006, 0.006, 0.24, 6).translate(0.1, 0.32, 0.17)));
    this.addPart("vest", pouches);

    // ---- head (balaclava) + neck ----
    this.addPart("head", [
      flat(new THREE.SphereGeometry(0.105, 16, 12).scale(0.92, 1.05, 1).translate(0, 0.05, 0)),
      flat(new THREE.CylinderGeometry(0.055, 0.07, 0.12, 10).translate(0, -0.06, 0)),
    ]);

    // ---- helmet with rails, NVG mount ----
    const helmet: THREE.BufferGeometry[] = [
      flat(new THREE.SphereGeometry(0.125, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.62).translate(0, 0.075, 0)),
      // Rim.
      flat(new THREE.CylinderGeometry(0.128, 0.128, 0.014, 18).translate(0, 0.055, 0)),
      // Side rails.
      flat(new THREE.BoxGeometry(0.012, 0.03, 0.12).translate(-0.12, 0.1, 0)),
      flat(new THREE.BoxGeometry(0.012, 0.03, 0.12).translate(0.12, 0.1, 0)),
      // Front NVG shroud + mount arm.
      flat(new THREE.BoxGeometry(0.05, 0.03, 0.02).translate(0, 0.09, -0.115)),
      flat(new THREE.BoxGeometry(0.026, 0.026, 0.05).translate(0, 0.115, -0.13)),
      // Rear counterweight pouch.
      flat(new THREE.BoxGeometry(0.07, 0.05, 0.03).translate(0, 0.09, 0.12)),
    ];
    this.addPart("helmet", helmet);

    // ---- goggle/visor face ----
    this.addPart("visor", [
      flat(new THREE.BoxGeometry(0.15, 0.055, 0.03).translate(0, 0.055, -0.085)),
      flat(new THREE.BoxGeometry(0.03, 0.035, 0.03).translate(-0.075, 0.06, -0.07)),
      flat(new THREE.BoxGeometry(0.03, 0.035, 0.03).translate(0.075, 0.06, -0.07)),
    ]);

    // ---- limbs: pivots at the joint, geometry hanging downwards ----
    this.addPart("upperArm", [
      flat(new THREE.CapsuleGeometry(0.052, 0.2, 4, 10).translate(0, -0.13, 0)),
      flat(new THREE.SphereGeometry(0.058, 10, 8).translate(0, -0.24, 0)),
    ]);
    this.addPart("foreArm", [
      flat(new THREE.CapsuleGeometry(0.045, 0.18, 4, 10).translate(0, -0.11, 0)),
      // Glove: palm plus curled fingers.
      flat(new THREE.BoxGeometry(0.055, 0.075, 0.085).translate(0, -0.235, -0.01)),
      flat(new THREE.CapsuleGeometry(0.02, 0.045, 3, 8).rotateX(Math.PI / 2).translate(-0.02, -0.26, -0.055)),
      flat(new THREE.CapsuleGeometry(0.02, 0.045, 3, 8).rotateX(Math.PI / 2).translate(0.02, -0.26, -0.055)),
    ]);
    this.addPart("thigh", [
      flat(new THREE.CapsuleGeometry(0.075, 0.28, 4, 10).translate(0, -0.19, 0)),
      // Knee pad.
      flat(new THREE.SphereGeometry(0.072, 10, 8).scale(1, 0.8, 1).translate(0, -0.38, -0.02)),
    ]);
    // The knee joint sits 0.40 m above the boot, so the boot's own geometry has
    // to reach exactly 0.49 m below the knee for the soles to land on y = 0
    // (hips 0.94 − hip offset 0.05 − knee 0.40 − 0.49 = 0).
    this.addPart("shin", [
      flat(new THREE.CapsuleGeometry(0.06, 0.3, 4, 10).translate(0, -0.17, 0)),
      // Combat boot: shaft, toe box, sole.
      flat(new THREE.CylinderGeometry(0.062, 0.07, 0.14, 10).translate(0, -0.33, 0)),
      flat(new THREE.BoxGeometry(0.11, 0.1, 0.24).translate(0, -0.43, -0.04)),
      flat(new THREE.BoxGeometry(0.115, 0.03, 0.26).translate(0, -0.475, -0.05)),
    ]);

    // ---- armband (team accent) ----
    this.addPart("armband", [
      flat(new THREE.CylinderGeometry(0.056, 0.056, 0.05, 10).translate(0, -0.06, 0)),
    ]);
  }

  /** Weapon geometry for a class, built once and shared. */
  weaponFor(cls: string): { metal: THREE.BufferGeometry; polymer: THREE.BufferGeometry; accent: THREE.BufferGeometry } {
    const cached = this.weapons.get(cls);
    if (cached !== undefined) return cached;
    const metal: THREE.BufferGeometry[] = [];
    const polymer: THREE.BufferGeometry[] = [];
    const accent: THREE.BufferGeometry[] = [];
    const flat = SoldierLibrary.flat;
    const long = cls === "sniper" ? 1.05 : cls === "dmr" ? 0.92 : cls === "lmg" ? 0.86 : cls === "smg" ? 0.5 : cls === "pistol" ? 0.26 : cls === "shotgun" ? 0.82 : 0.78;
    // Receiver + barrel + stock: three boxes would look like Phase 3 again, so
    // the receiver is a tapered extrusion and the barrel a lathe with a brake.
    const receiver = new THREE.Shape();
    receiver.moveTo(-0.1, 0.045);
    receiver.lineTo(0.1, 0.05);
    receiver.lineTo(0.1, -0.045);
    receiver.lineTo(-0.1, -0.05);
    receiver.closePath();
    const body = new THREE.ExtrudeGeometry(receiver, {
      depth: 0.055,
      bevelEnabled: true,
      bevelThickness: 0.006,
      bevelSize: 0.006,
      bevelSegments: 1,
      steps: 1,
    });
    body.translate(0, 0, -0.0275);
    metal.push(flat(body));
    metal.push(flat(new THREE.CylinderGeometry(0.012, 0.012, long * 0.5, 10).rotateX(Math.PI / 2).translate(0, 0.012, -long * 0.42)));
    metal.push(flat(new THREE.CylinderGeometry(0.019, 0.016, 0.06, 10).rotateX(Math.PI / 2).translate(0, 0.012, -long * 0.68)));
    // Magazine.
    metal.push(flat(new THREE.BoxGeometry(0.032, cls === "lmg" ? 0.16 : 0.13, 0.05).translate(0, -0.1, -0.02)));
    // Stock / grip / handguard (polymer).
    polymer.push(flat(new THREE.BoxGeometry(0.045, 0.09, 0.2).translate(0, -0.005, 0.16)));
    polymer.push(flat(new THREE.BoxGeometry(0.042, 0.11, 0.05).translate(0, -0.08, 0.075)));
    polymer.push(flat(new THREE.BoxGeometry(0.05, 0.05, long * 0.28).translate(0, 0.012, -long * 0.3)));
    // Rail + optic as the accent read.
    accent.push(flat(new THREE.BoxGeometry(0.022, 0.008, long * 0.3).translate(0, 0.058, -long * 0.15)));
    accent.push(flat(new THREE.BoxGeometry(0.03, 0.03, 0.06).translate(0, 0.078, 0.0)));
    const built = {
      metal: mergeGeometries(metal, false) ?? new THREE.BoxGeometry(0.05, 0.1, long),
      polymer: mergeGeometries(polymer, false) ?? new THREE.BoxGeometry(0.045, 0.09, 0.2),
      accent: mergeGeometries(accent, false) ?? new THREE.BoxGeometry(0.022, 0.01, 0.1),
    };
    for (const geo of [...metal, ...polymer, ...accent]) geo.dispose();
    this.weapons.set(cls, built);
    return built;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const geo of this.geometries.values()) geo.dispose();
    this.geometries.clear();
    for (const weapon of this.weapons.values()) {
      weapon.metal.dispose();
      weapon.polymer.dispose();
      weapon.accent.dispose();
    }
    this.weapons.clear();
    for (const material of [...this.uniforms, this.gear, this.helmetMat, this.visorMat,
      this.accentFriendly, this.accentHostile, this.chuteFriendly, this.chuteHostile,
      this.weaponMetal, this.weaponPolymer, this.weaponAccent]) {
      material.dispose();
    }
    this.uniforms.length = 0;
  }
}

/* ---------------------------------------------------------------- singleton */

let sharedLibrary: SoldierLibrary | null = null;

/** The process-wide soldier library (created on first use). */
export function soldierLibrary(library?: MaterialLibrary): SoldierLibrary {
  if (sharedLibrary === null) sharedLibrary = new SoldierLibrary(library);
  return sharedLibrary;
}

/** Releases the shared library (called from `Game.dispose`). */
export function disposeSoldierLibrary(): void {
  sharedLibrary?.dispose();
  sharedLibrary = null;
}

/* ---------------------------------------------------------------- the rig */

/**
 * One soldier.
 *
 * `group` is the root the caller moves (feet on the ground, +Z forward). The
 * internal `body` group owns the pose so the caller's transform stays clean.
 */
export class SoldierRig {
  readonly group = new THREE.Group();
  readonly chute: THREE.Mesh;

  private readonly body = new THREE.Group();
  private readonly hips = new THREE.Group();
  private readonly spine = new THREE.Group();
  private readonly shoulderL = new THREE.Group();
  private readonly shoulderR = new THREE.Group();
  private readonly elbowL = new THREE.Group();
  private readonly elbowR = new THREE.Group();
  private readonly hipL = new THREE.Group();
  private readonly hipR = new THREE.Group();
  private readonly kneeL = new THREE.Group();
  private readonly kneeR = new THREE.Group();
  private readonly head = new THREE.Group();
  private readonly weaponGroup = new THREE.Group();
  private readonly weaponMeshes: THREE.Mesh[] = [];
  private readonly detailed: THREE.Group;
  private readonly simple: THREE.Group;

  private phase = 0;
  private crouchK = 0;
  private aimK = 0;
  private fireK = 0;
  private downK = 0;
  private deadK = 0;
  private airK = 0;
  private readonly library: SoldierLibrary;
  private readonly hostile: boolean;
  private weaponCls: string | null = null;

  constructor(library: SoldierLibrary, style: SoldierStyle) {
    this.library = library;
    this.hostile = !style.friendly;
    const uniform = library.uniforms[style.uniform % library.uniforms.length] ?? library.uniforms[0];

    this.detailed = new THREE.Group();
    this.detailed.name = "soldier:detailed";
    this.simple = new THREE.Group();
    this.simple.name = "soldier:far";
    this.body.name = "soldier:body";
    this.simple.visible = false;
    this.group.add(this.body);
    this.body.add(this.detailed, this.simple);

    const mesh = (geo: THREE.BufferGeometry | undefined, material: THREE.Material): THREE.Mesh => {
      const created = new THREE.Mesh(geo ?? new THREE.BufferGeometry(), material);
      created.castShadow = true;
      return created;
    };

    // ---- torso chain: hips → spine → head ----
    this.hips.position.y = 0.94;
    this.body.add(this.hips);
    const pelvisMesh = mesh(library.geometries.get("pelvis"), uniform);
    this.hips.add(pelvisMesh);

    this.spine.position.y = 0.12;
    this.hips.add(this.spine);
    this.spine.add(mesh(library.geometries.get("torso"), uniform));
    this.spine.add(mesh(library.geometries.get("vest"), library.gear));
    const armband = mesh(library.geometries.get("armband"), style.friendly ? library.accentFriendly : library.accentHostile);
    armband.position.set(-0.2, 0.3, 0);
    this.spine.add(armband);

    this.head.position.y = 0.4;
    this.spine.add(this.head);
    this.head.add(mesh(library.geometries.get("head"), library.gear));
    this.head.add(mesh(library.geometries.get("helmet"), library.helmetMat));
    this.head.add(mesh(library.geometries.get("visor"), library.visorMat));

    // ---- arms ----
    this.shoulderL.position.set(-0.2, 0.3, 0);
    this.shoulderR.position.set(0.2, 0.3, 0);
    this.spine.add(this.shoulderL, this.shoulderR);
    for (const [shoulder, elbow, side] of [
      [this.shoulderL, this.elbowL, -1] as const,
      [this.shoulderR, this.elbowR, 1] as const,
    ]) {
      shoulder.add(mesh(library.geometries.get("upperArm"), uniform));
      elbow.position.y = -0.26;
      shoulder.add(elbow);
      elbow.add(mesh(library.geometries.get("foreArm"), library.weaponPolymer));
      elbow.rotation.x = -0.35;
      shoulder.rotation.z = side * 0.08;
    }
    // Weapon lives between the hands, parented to the chest.
    this.weaponGroup.position.set(0.06, 0.16, -0.24);
    this.weaponGroup.rotation.set(0.06, -0.08, 0.04);
    this.spine.add(this.weaponGroup);

    // ---- legs ----
    this.hipL.position.set(-0.11, -0.05, 0);
    this.hipR.position.set(0.11, -0.05, 0);
    this.hips.add(this.hipL, this.hipR);
    for (const [hip, knee] of [[this.hipL, this.kneeL] as const, [this.hipR, this.kneeR] as const]) {
      hip.add(mesh(library.geometries.get("thigh"), uniform));
      knee.position.y = -0.4;
      hip.add(knee);
      knee.add(mesh(library.geometries.get("shin"), library.weaponPolymer));
    }

    // ---- parachute canopy ----
    this.chute = new THREE.Mesh(
      new THREE.ConeGeometry(1.9, 1.6, 10, 1, true),
      style.friendly ? library.chuteFriendly : library.chuteHostile,
    );
    this.chute.position.y = 3.4;
    this.chute.visible = false;
    this.chute.castShadow = false;
    this.group.add(this.chute);

    this.buildSimple(uniform);
    this.group.name = "soldier";
  }

  /**
   * Far-distance silhouette: one merged capsule body + one head, used past
   * ~90 m where the articulation cannot be seen but 60 rigs still cost draw
   * calls. Two meshes instead of nineteen.
   */
  private buildSimple(uniform: THREE.Material): void {
    const bodyGeo = new THREE.CapsuleGeometry(0.22, 0.62, 4, 10);
    bodyGeo.translate(0, 1.12, 0);
    const headGeo = new THREE.SphereGeometry(0.13, 10, 8);
    headGeo.translate(0, 1.62, 0);
    const bodyMesh = new THREE.Mesh(bodyGeo, uniform);
    bodyMesh.castShadow = true;
    const headMesh = new THREE.Mesh(headGeo, this.library.helmetMat);
    headMesh.castShadow = true;
    this.simple.add(bodyMesh, headMesh);
    this.simple.userData.ownedGeometries = [bodyGeo, headGeo];
  }

  /** Swaps the held weapon when the soldier's weapon class changes. */
  setWeaponClass(cls: string): void {
    if (this.weaponCls === cls) return;
    this.weaponCls = cls;
    for (const mesh of this.weaponMeshes) {
      mesh.removeFromParent();
      // Geometries are owned by the library and shared — never disposed here.
    }
    this.weaponMeshes.length = 0;
    const geo = this.library.weaponFor(cls);
    for (const [geometry, material] of [
      [geo.metal, this.library.weaponMetal] as const,
      [geo.polymer, this.library.weaponPolymer] as const,
      [geo.accent, this.library.weaponAccent] as const,
    ]) {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = true;
      this.weaponGroup.add(mesh);
      this.weaponMeshes.push(mesh);
    }
  }

  /** The articulated body (exposed for LOD tests and debugging). */
  get detailedGroup(): THREE.Group {
    return this.detailed;
  }

  /** The two-mesh far silhouette (exposed for LOD tests). */
  get simpleGroup(): THREE.Group {
    return this.simple;
  }

  /** Toggles the expensive articulated rig vs the far silhouette. */
  setDetailed(detailed: boolean): void {
    this.detailed.visible = detailed;
    this.simple.visible = !detailed;
  }

  /**
   * Poses the rig. Frame-rate independent (all blends are exponential), and
   * allocation-free: every value is written into an existing Transform.
   */
  update(dt: number, state: SoldierAnimation): void {
    const k = (rate: number): number => 1 - Math.exp(-rate * dt);
    const speed = Math.max(0, state.speed);
    const moving = state.grounded && speed > 0.15;

    // Blends.
    this.crouchK += (clamp01(state.crouch) - this.crouchK) * k(10);
    this.aimK += (clamp01(state.aim) - this.aimK) * k(12);
    this.fireK = Math.max(0, this.fireK - dt * 6);
    this.downK += ((state.downed ? 1 : 0) - this.downK) * k(7);
    this.deadK += ((state.dead ? 1 : 0) - this.deadK) * k(5);
    this.airK += ((state.airborne ? 1 : 0) - this.airK) * k(6);
    if (state.firing > this.fireK) this.fireK = clamp01(state.firing);

    // Stride phase: faster soldiers take quicker steps, not longer ones.
    const strideRate = 1.6 + speed * 0.95;
    this.phase += dt * strideRate * (moving ? 1 : 0.35);
    const amp = moving ? clamp01(speed / 5.5) : 0.08;
    const swing = Math.sin(this.phase) * amp;
    const counter = Math.sin(this.phase + Math.PI) * amp;

    // ---- legs ----
    const crouchBend = this.crouchK * 0.9;
    const airTuck = this.airK * 0.9;
    this.hipL.rotation.x = swing * 0.85 - crouchBend * 0.7 - airTuck * 0.6 + this.downK * 0.15;
    this.hipR.rotation.x = counter * 0.85 - crouchBend * 0.7 - airTuck * 0.6 + this.downK * 0.05;
    this.kneeL.rotation.x = Math.max(0, -swing) * 1.1 + crouchBend * 1.1 + airTuck * 1.3;
    this.kneeR.rotation.x = Math.max(0, -counter) * 1.1 + crouchBend * 1.1 + airTuck * 1.3;

    // ---- hips / spine ----
    this.hips.position.y = 0.94 - this.crouchK * 0.3 - airTuck * 0.05;
    this.hips.rotation.y = swing * 0.06;
    this.spine.rotation.x = -0.04 - this.crouchK * 0.12 - amp * 0.06 + this.downK * 0.2;
    this.spine.rotation.y = -swing * 0.05;
    // Aiming squares the shoulders to the target.
    this.spine.rotation.x += this.aimK * 0.08;
    this.spine.rotation.y -= this.aimK * 0.12;

    // ---- head ----
    this.head.rotation.x = -this.aimK * 0.06 + this.crouchK * 0.05 + this.deadK * 0.4;
    this.head.rotation.y = this.aimK * 0.1;

    // ---- arms ----
    // Idle/walk: arms hang and counter-swing. Aiming: both arms come up to the
    // weapon, the support arm crossing the body. Airborne: hands on the risers.
    const swingArmL = counter * 0.55 * (1 - this.aimK);
    const swingArmR = swing * 0.55 * (1 - this.aimK);
    const holdL = -1.05;
    const holdR = -0.95;
    this.shoulderL.rotation.x = swingArmL * (1 - this.airK) + holdL * this.aimK - this.airK * 2.5 + this.downK * 0.5;
    this.shoulderR.rotation.x = swingArmR * (1 - this.airK) + holdR * this.aimK - this.airK * 2.4 + this.downK * 0.3;
    this.shoulderL.rotation.z = -0.1 - this.aimK * 0.55;
    this.shoulderR.rotation.z = 0.1 + this.aimK * 0.3;
    this.elbowL.rotation.x = -0.35 - this.aimK * 1.15 - this.fireK * 0.1;
    this.elbowR.rotation.x = -0.35 - this.aimK * 1.0 - this.fireK * 0.25;

    // ---- weapon: carried low, shouldered when aiming, kicked by recoil ----
    const carryX = 0.06 + this.aimK * 0.02;
    this.weaponGroup.position.set(0.06, 0.16 + this.crouchK * 0.02, -0.24 - this.aimK * 0.06);
    this.weaponGroup.rotation.set(
      carryX + this.aimK * 0.02 + this.fireK * 0.12,
      -0.08 + this.aimK * 0.03,
      0.04 + this.fireK * 0.03,
    );
    this.weaponGroup.position.z -= this.fireK * 0.03;

    // ---- downed / dead / airborne root pose ----
    const fall = this.downK * 1.15 + this.deadK * 0.35;
    this.body.rotation.x = -fall;
    this.body.position.y = this.downK * 0.28 + this.deadK * 0.22;
    this.body.rotation.z = this.downK * 0.12 + this.deadK * 0.25;
    this.chute.visible = state.airborne;
    if (state.airborne) {
      this.chute.position.set(0, 3.4 + Math.sin(this.phase * 0.6) * 0.06, 0);
      this.chute.rotation.y += dt * 0.12;
    }
  }

  /** Releases per-rig resources. Shared geometry/materials are library-owned. */
  dispose(): void {
    for (const mesh of this.weaponMeshes) mesh.removeFromParent();
    this.weaponMeshes.length = 0;
    for (const geo of (this.simple.userData.ownedGeometries as THREE.BufferGeometry[]) ?? []) geo.dispose();
    this.simple.clear();
    this.group.removeFromParent();
    this.group.clear();
  }
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}
