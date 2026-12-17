// ============================================================
// VIEWMODEL — first-person weapon, hands and procedural animation
// ============================================================
//
// The geometry itself now comes from `weaponModels.ts` (hero firearms) and
// `firstPersonArms.ts` (gloved hands + sleeves); this class owns the *motion*:
// sway, bob, sprint tilt, ADS alignment, recoil, equip raise and a three-stage
// reload (magazine out → magazine in → bolt rack) that moves the magazine, the
// charging handle and the support hand together.
//
// Ownership rules:
//   - the six body materials are created once and reused, so equipping a weapon
//     recompiles no shaders and allocates no textures. When a `MaterialLibrary`
//     is supplied the materials are *clones* of the library's PBR surfaces: the
//     maps are shared (one GPU upload) while the colour/metalness stay private to
//     the view model, which is what lets camo tinting work without mutating the
//     world's materials;
//   - everything a weapon or a pair of arms allocates is disposed on swap, on
//     `dispose()` and when the Armory preview unmounts.

import * as THREE from "three";
import { WeaponInstance, RARITY_COLORS } from "./types";
import { WEAPONS, camoDef } from "./weaponsData";
import { clamp, damp, lerp } from "./utils";
import type { MaterialLibrary } from "./materials";
import {
  buildHeroWeapon,
  type HeroWeapon,
  type HeroWeaponOptions,
  type OpticId,
  type UnderId,
  type WeaponMaterials,
} from "./weaponModels";
import { buildFirstPersonArms, type FirstPersonArms } from "./firstPersonArms";

/**
 * Inspect key poses, one per beat.
 *
 * The gun is rolled out to the shooter's left so the receiver and the optic's
 * adjustment turrets face the camera, then returned. Offsets are metres and
 * radians in view-model space; the animation blends between them.
 */
const INSPECT_POSES = [
  { x: -0.05, y: 0.05, z: 0.03, rx: 0.16, rz: 0.5 },
  { x: -0.02, y: 0.08, z: 0.02, rx: 0.42, rz: 0.18 },
  { x: 0.04, y: 0.06, z: 0.02, rx: 0.3, rz: -0.42 },
  { x: 0.01, y: 0.03, z: 0.01, rx: 0.12, rz: -0.14 },
] as const;

const HIP_POS = new THREE.Vector3(0.26, -0.235, -0.42);
const ADS_POS = new THREE.Vector3(0, -0.0885, -0.34);

/** Factory finish, restored whenever a weapon without a camo is equipped. */
const FACTORY_COLORS = { metal: 0x2b2f33, polymer: 0x1a1c1f, wood: 0x6b4a2c } as const;

export class ViewModel {
  root = new THREE.Group();      // attached to camera
  gun = new THREE.Group();       // weapon mesh root
  muzzle = new THREE.Object3D();
  magMesh: THREE.Object3D | null = null;
  boltMesh: THREE.Object3D | null = null;
  weapon: WeaponInstance | null = null;
  /** Gloved hands, kept out of `gun` so the Armory preview shows the gun alone. */
  arms: FirstPersonArms;

  // anim state
  recoil = 0;
  recoilRot = 0;
  swayX = 0;
  swayY = 0;
  bobPhase = 0;
  bobAmp = 0;
  ads = 0;
  reloadT = -1;
  reloadDur = 1;
  equipT = 1;
  kickPitch = 0;
  /** 0..1 slide/charging-handle throw, damped toward the player's shot cadence. */
  bolt = 0;
  /** Where the bolt assembly sits when it is closed, per weapon. */
  private boltRest: { x: number; z: number } | null = null;

  private readonly materials: WeaponMaterials;
  private readonly metal: THREE.MeshStandardMaterial;
  private readonly polymer: THREE.MeshStandardMaterial;
  private readonly wood: THREE.MeshStandardMaterial;
  private readonly accent: THREE.MeshStandardMaterial;
  private readonly rubber: THREE.MeshStandardMaterial;
  private readonly glass: THREE.MeshStandardMaterial;
  private readonly sleeve: THREE.MeshStandardMaterial;
  private readonly glove: THREE.MeshStandardMaterial;
  private readonly watch: THREE.MeshStandardMaterial;
  private readonly watchGlass: THREE.MeshStandardMaterial;

  private hero: HeroWeapon | null = null;
  private armsPistol: boolean | null = null;
  /** Reused temporaries (the update path runs every frame). */
  private readonly posScratch = new THREE.Vector3();

  constructor(camera: THREE.Camera, library?: MaterialLibrary) {
    camera.add(this.root);
    this.root.position.copy(HIP_POS);
    this.root.add(this.gun);
    this.root.add(this.muzzle);

    this.metal = ViewModel.weaponSurface(library, "metalDark", {
      color: FACTORY_COLORS.metal,
      metalness: 0.7,
      roughness: 0.38,
    });
    this.polymer = ViewModel.weaponSurface(library, "metalPainted", {
      color: FACTORY_COLORS.polymer,
      metalness: 0.12,
      roughness: 0.82,
    });
    this.wood = ViewModel.weaponSurface(library, "wood", {
      color: FACTORY_COLORS.wood,
      metalness: 0.05,
      roughness: 0.78,
    });
    this.accent = ViewModel.weaponSurface(library, "steel", {
      color: 0x777777,
      metalness: 0.4,
      roughness: 0.45,
    });
    this.accent.emissive = new THREE.Color(0x000000);
    this.accent.emissiveIntensity = 0.6;
    this.rubber = ViewModel.weaponSurface(library, "metalPainted", {
      color: 0x101215,
      metalness: 0.05,
      roughness: 0.95,
    });
    this.glass = ViewModel.weaponSurface(library, "glass", {
      color: 0x1b2630,
      metalness: 0.6,
      roughness: 0.08,
    });
    // Optic lenses must stay readable in the Armory preview (which has no
    // environment map), so the glass is only lightly transparent.
    this.glass.transparent = true;
    this.glass.opacity = 0.55;
    this.sleeve = ViewModel.weaponSurface(library, "camo", {
      color: 0x5c6047,
      metalness: 0.0,
      roughness: 0.95,
    });
    this.glove = ViewModel.weaponSurface(library, "camo", {
      color: 0x22252a,
      metalness: 0.05,
      roughness: 0.9,
    });
    this.watch = ViewModel.weaponSurface(library, "metalDark", {
      color: 0x3a3f44,
      metalness: 0.8,
      roughness: 0.35,
    });
    this.watchGlass = ViewModel.weaponSurface(library, "glass", {
      color: 0x0d1318,
      metalness: 0.4,
      roughness: 0.05,
    });

    this.materials = {
      metal: this.metal,
      polymer: this.polymer,
      wood: this.wood,
      accent: this.accent,
      rubber: this.rubber,
      glass: this.glass,
    };

    this.arms = buildFirstPersonArms(
      { sleeve: this.sleeve, glove: this.glove, watch: this.watch, watchGlass: this.watchGlass },
      false,
    );
    this.root.add(this.arms.group);
  }

  /**
   * A weapon surface: a private clone of a library material (shared maps) or a
   * plain material when the world has no asset library (tests, head-less).
   */
  private static weaponSurface(
    library: MaterialLibrary | undefined,
    surface: Parameters<MaterialLibrary["get"]>[0],
    fallback: { color: number; metalness: number; roughness: number },
  ): THREE.MeshStandardMaterial {
    if (library === undefined) return new THREE.MeshStandardMaterial(fallback);
    const cloned = library.get(surface).clone();
    cloned.color.setHex(fallback.color);
    cloned.metalness = fallback.metalness;
    cloned.roughness = fallback.roughness;
    cloned.name = `viewmodel:${surface}`;
    return cloned;
  }

  /** Sets the weapon, rebuilding the hero model and (if needed) the hands. */
  setWeapon(w: WeaponInstance | null) {
    this.weapon = w;
    this.clearGun();
    this.gun.add(this.muzzle);
    this.magMesh = null;
    this.boltMesh = null;
    if (!w) return;
    const def = WEAPONS[w.defId];
    this.accent.color.set(RARITY_COLORS[w.rarity]);
    this.accent.emissive.set(RARITY_COLORS[w.rarity]);
    this.accent.emissiveIntensity = 0.22;
    this.applyCamo(w);

    const att = w.attachments;
    const options: HeroWeaponOptions = {};
    const optic = att.optic;
    if (optic === "reflex" || optic === "holo2x" || optic === "scope4x") {
      options.optic = optic satisfies OpticId;
    }
    if (att.muzzle === "suppressor") options.suppressor = true;
    const under = att.under;
    if (under === "grip" || under === "laser") options.under = under satisfies UnderId;

    const hero = buildHeroWeapon(w.defId, def.cls, this.materials, options);
    this.hero = hero;
    this.gun.add(hero.group);
    this.muzzle = hero.muzzle;
    this.magMesh = hero.mag;
    this.boltMesh = hero.bolt;
    // The rest pose is captured once per equip: the reload and the shot both
    // animate the same assembly, so it must return to exactly this offset.
    this.boltRest = hero.bolt ? { x: hero.bolt.position.x, z: hero.bolt.position.z } : null;
    this.bolt = 0;
    hero.group.add(this.muzzle);

    // Hands: a pistol grip is held differently from a rifle handguard, so the
    // pair is rebuilt (and disposed) only when that class changes.
    const pistol = def.cls === "pistol";
    if (this.armsPistol !== pistol) {
      this.root.remove(this.arms.group);
      for (const geo of this.arms.geometries) geo.dispose();
      this.arms = buildFirstPersonArms(
        { sleeve: this.sleeve, glove: this.glove, watch: this.watch, watchGlass: this.watchGlass },
        pistol,
      );
      this.root.add(this.arms.group);
      this.armsPistol = pistol;
    }

    this.equipT = 0;
    this.reloadT = -1;
  }

  /**
   * Removes the current weapon's meshes, releasing their geometries.
   *
   * The ten materials are owned by this instance and reused by every weapon, so
   * they survive a swap; the merged weapon/optic/magazine geometries do not and
   * are disposed here instead of being leaked on every equip.
   */
  private clearGun(): void {
    if (this.hero !== null) {
      for (const geo of this.hero.geometries) geo.dispose();
      this.hero.group.removeFromParent();
      this.hero.group.clear();
      this.hero = null;
    }
    // Anything else parented to `gun` (a stray muzzle anchor) is detached too.
    for (let i = this.gun.children.length - 1; i >= 0; i -= 1) {
      const child = this.gun.children[i];
      if (child === this.muzzle) continue;
      this.gun.remove(child);
    }
    this.magMesh = null;
    this.boltMesh = null;
  }

  /** Releases every GPU resource this view model owns. */
  dispose(): void {
    this.clearGun();
    // The muzzle anchor is re-parented into the hero group on every equip, so it
    // leaves with that group; the gun group itself still has to be detached.
    this.muzzle.removeFromParent();
    this.gun.removeFromParent();
    for (const geo of this.arms.geometries) geo.dispose();
    this.arms.group.clear();
    this.root.remove(this.arms.group);
    this.root.removeFromParent();
    for (const material of [
      this.metal, this.polymer, this.wood, this.accent, this.rubber, this.glass,
      this.sleeve, this.glove, this.watch, this.watchGlass,
    ]) {
      material.dispose();
    }
    this.weapon = null;
    this.armsPistol = null;
  }

  /**
   * Tints the view-model's shared materials with the weapon's finish.
   *
   * The body materials are reused across every weapon (one material set, one
   * shader compile), so a camo is applied to colours rather than swapped for new
   * materials — equipping a weapon stays allocation-free.
   */
  private applyCamo(w: WeaponInstance): void {
    const camo = w.camo ? camoDef(w.camo) : null;
    if (!camo) {
      this.metal.color.setHex(FACTORY_COLORS.metal);
      this.metal.metalness = 0.7;
      this.metal.roughness = 0.38;
      this.polymer.color.setHex(FACTORY_COLORS.polymer);
      this.polymer.metalness = 0.12;
      this.polymer.roughness = 0.82;
      this.wood.color.setHex(FACTORY_COLORS.wood);
      this.wood.roughness = 0.78;
      return;
    }
    this.metal.color.set(camo.primary);
    this.metal.metalness = camo.metallic;
    this.metal.roughness = camo.roughness;
    this.polymer.color.set(camo.secondary);
    this.polymer.metalness = camo.metallic * 0.4;
    this.polymer.roughness = Math.min(1, camo.roughness + 0.2);
    this.wood.color.set(camo.secondary);
    this.wood.roughness = Math.min(1, camo.roughness + 0.1);
    // The trim is the camo's own highlight colour, so a finished weapon reads as
    // one object instead of a rarity glow stuck to a painted body.
    this.accent.color.set(camo.accent);
    this.accent.emissive.set(camo.accent);
    this.accent.emissiveIntensity = 0.16;
  }

  /** Overall model length in metres (0 when no weapon is equipped). */
  get weaponLength(): number {
    return this.hero?.length ?? 0;
  }

  getMuzzleWorld(out: THREE.Vector3): THREE.Vector3 {
    return this.muzzle.getWorldPosition(out);
  }

  kick(v: number) {
    this.recoil = Math.min(this.recoil + v, 0.6);
    this.recoilRot = Math.min(this.recoilRot + v * 0.55, 0.35);
  }

  startReload(dur: number) {
    this.reloadT = 0;
    this.reloadDur = dur;
  }

  update(
    dt: number,
    opts: {
      ads: boolean;
      moveSpeed: number;
      grounded: boolean;
      lookDX: number;
      lookDY: number;
      reloading: boolean;
      sprinting: boolean;
      /** 0..1 slide/bolt reciprocation from `Player.bolt` (task 5A). */
      bolt?: number;
      /** 0..1 inspect animation progress (task 5A). */
      inspect?: number;
      /** True while sliding, so the weapon tucks instead of floating (task 5B). */
      sliding?: boolean;
    },
  ) {
    const targetAds = opts.ads ? 1 : 0;
    this.ads = damp(this.ads, targetAds, 14, dt);
    // recoil recovery
    this.recoil = damp(this.recoil, 0, 9, dt);
    this.recoilRot = damp(this.recoilRot, 0, 10, dt);
    // sway from look
    this.swayX = damp(this.swayX, clamp(-opts.lookDX * 0.0016, -0.05, 0.05), 10, dt);
    this.swayY = damp(this.swayY, clamp(opts.lookDY * 0.0016, -0.04, 0.04), 10, dt);
    // bob
    const speed = opts.moveSpeed;
    const targetAmp = opts.grounded ? clamp(speed / 7, 0, 1) : 0;
    this.bobAmp = damp(this.bobAmp, targetAmp * (1 - this.ads * 0.8), 8, dt);
    this.bobPhase += dt * (4 + speed * 1.35);
    // equip raise
    this.equipT = Math.min(1, this.equipT + dt * 2.4);

    // base position lerp hip<->ads
    const pos = this.posScratch.lerpVectors(HIP_POS, ADS_POS, this.ads);
    // sprint tilt
    const sprintK = opts.sprinting && this.ads < 0.3 ? 1 : 0;
    let rotX = this.swayY + this.recoilRot * 0.8;
    const rotY = this.swayX;
    let rotZ = 0;
    pos.x += Math.cos(this.bobPhase) * 0.011 * this.bobAmp + this.swayX * 0.4;
    pos.y += Math.abs(Math.sin(this.bobPhase)) * 0.013 * this.bobAmp + this.swayY * 0.3;
    pos.z += this.recoil * 0.16;
    if (sprintK) {
      rotX += 0.35;
      pos.y -= 0.03;
    }
    // Sliding: the weapon rolls across the body and drops with the eye line. The
    // arms follow because they are parented to the gun root.
    if (opts.sliding === true) {
      rotX -= 0.28;
      rotZ += 0.42;
      pos.x += 0.035;
      pos.y -= 0.045;
    }

    this.animateArms(dt);

    // reload animation: magazine out → magazine in → bolt rack
    if (this.reloadT >= 0) {
      this.reloadT += dt / this.reloadDur;
      const t = this.reloadT;
      if (t >= 1) {
        this.reloadT = -1;
        this.resetMag();
      } else {
        const down = Math.sin(Math.min(t, 1) * Math.PI);
        rotX += down * 0.42;
        rotZ += down * 0.3;
        pos.y -= down * 0.055;
        this.animateReload(t);
      }
    }
    // ---- slide/bolt reciprocation (task 5A) ----
    // The shot sets `bolt` to 1; here it dams back to 0 over the weapon's own
    // cycle time, so the slide is in battery exactly when the next round fires.
    if (this.boltMesh !== null && this.boltRest !== null && this.reloadT < 0) {
      this.bolt = damp(this.bolt, clamp(opts.bolt ?? 0, 0, 1), 30, dt);
      const k = clamp(this.bolt, 0, 1);
      this.boltMesh.position.z = this.boltRest.z + k * 0.045;
      this.boltMesh.position.x = this.boltRest.x + k * 0.012;
    }

    // ---- inspect (task 5A) ----
    // Four beats over 2.6 s: roll the receiver out, tilt the muzzle up, show the
    // far side, settle. Purely additive, so it composes with sway and recoil.
    const inspect = clamp(opts.inspect ?? 0, 0, 1);
    if (inspect > 0) {
      const pose = INSPECT_POSES[inspect < 0.25 ? 0 : inspect < 0.5 ? 1 : inspect < 0.75 ? 2 : 3];
      // Ease in and out so the gun never snaps into or out of the flourish.
      const k = Math.sin(clamp(inspect, 0, 1) * Math.PI) * 0.85 + 0.15 * Math.sin(inspect * Math.PI * 2);
      pos.x += pose.x * k;
      pos.y += pose.y * k;
      pos.z += pose.z * k;
      rotX += pose.rx * k;
      rotZ += pose.rz * k;
    }

    // equip
    const eq = 1 - this.equipT;
    pos.y -= eq * 0.25;
    rotX += eq * 0.9;

    this.root.position.copy(pos);
    this.root.rotation.set(rotX, this.swayX, rotZ);
  }

  /** Restores the magazine to its seated position. */
  private resetMag(): void {
    const mag = this.magMesh;
    if (mag === null) return;
    const base = mag.userData as { baseY?: number; baseZ?: number };
    if (base.baseY !== undefined) mag.position.y = base.baseY;
    if (base.baseZ !== undefined) mag.position.z = base.baseZ;
    mag.rotation.z = 0;
  }

  /**
   * Three-stage reload.
   *
   * 0.00–0.34 the magazine drops out of the magwell and the support hand follows
   * it down; 0.34–0.62 a fresh magazine is pushed home; 0.62–1.00 the trigger
   * hand pulls the charging handle back and releases it. Every stage is driven
   * by the same normalised clock, so a faster weapon reload simply plays the
   * same motion quicker.
   */
  private animateReload(t: number): void {
    const mag = this.magMesh;
    if (mag !== null) {
      const base = mag.userData as { baseY?: number; baseZ?: number };
      if (base.baseY === undefined) base.baseY = mag.position.y;
      if (base.baseZ === undefined) base.baseZ = mag.position.z;
      const baseY = base.baseY ?? mag.position.y;
      const baseZ = base.baseZ ?? mag.position.z;
      if (t < 0.34) {
        const k = t / 0.34;
        mag.position.y = baseY - k * 0.22;
        mag.position.z = baseZ + k * 0.04;
        mag.rotation.z = k * 0.4;
      } else if (t < 0.62) {
        const k = (t - 0.34) / 0.28;
        mag.position.y = baseY - (1 - k) * 0.22;
        mag.position.z = baseZ + (1 - k) * 0.04;
        mag.rotation.z = (1 - k) * 0.4;
      } else {
        mag.position.y = baseY;
        mag.position.z = baseZ;
        mag.rotation.z = 0;
      }
    }
    // Charging handle: back at 0.66, released by 0.86.
    const bolt = this.boltMesh;
    if (bolt !== null) {
      const k = t < 0.62 ? 0 : t < 0.7 ? (t - 0.62) / 0.08 : t < 0.86 ? 1 : Math.max(0, 1 - (t - 0.86) / 0.14);
      bolt.position.z = k * 0.045;
      bolt.position.x = k * 0.012;
    }
  }

  /**
   * Hands: the support hand drops onto the magazine during the reload and the
   * trigger hand keeps its grip. Between reloads both arms breathe with the sway
   * that the gun already has, which is enough because they are parented to it.
   */
  private animateArms(dt: number): void {
    const { handL, handR, restL, restR } = this.arms;
    const t = this.reloadT;
    let targetX = restL.x;
    let targetY = restL.y;
    let targetZ = restL.z;
    let targetRx = restL.rx;
    if (t >= 0 && t < 0.7) {
      // Move the hand to the magwell, then back up under the handguard.
      const k = t < 0.34 ? t / 0.34 : t < 0.62 ? 1 - (t - 0.34) / 0.28 : 0;
      targetX = lerp(restL.x, -0.004, k);
      targetY = lerp(restL.y, -0.16, k);
      targetZ = lerp(restL.z, 0.0, k);
      targetRx = lerp(restL.rx, 0.75, k);
    }
    handL.position.x = damp(handL.position.x, targetX, 18, dt);
    handL.position.y = damp(handL.position.y, targetY, 18, dt);
    handL.position.z = damp(handL.position.z, targetZ, 18, dt);
    handL.rotation.x = damp(handL.rotation.x, targetRx, 18, dt);

    // Trigger hand: small reactive pull when the bolt is racked.
    const rack = t > 0.62 && t < 0.9 ? Math.sin(((t - 0.62) / 0.28) * Math.PI) : 0;
    handR.position.x = damp(handR.position.x, restR.x + rack * 0.03, 16, dt);
    handR.position.y = damp(handR.position.y, restR.y + rack * 0.02, 16, dt);
    handR.rotation.x = damp(handR.rotation.x, restR.rx - rack * 0.2, 16, dt);
  }
}
