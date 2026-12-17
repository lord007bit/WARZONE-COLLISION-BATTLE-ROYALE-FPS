// ============================================================
// VIEWMODEL — first-person weapon models + procedural animation
// ============================================================
import * as THREE from "three";
import { WeaponInstance, Rarity, RARITY_COLORS } from "./types";
import { WEAPONS, camoDef } from "./weaponsData";
import { clamp, damp, lerp } from "./utils";

const HIP_POS = new THREE.Vector3(0.26, -0.235, -0.42);
const ADS_POS = new THREE.Vector3(0, -0.0885, -0.34);

/** Factory finish, restored whenever a weapon without a camo is equipped. */
const FACTORY_COLORS = { metal: 0x2b2f33, polymer: 0x1a1c1f, wood: 0x6b4a2c } as const;

export class ViewModel {
  root = new THREE.Group();      // attached to camera
  gun = new THREE.Group();       // weapon mesh root
  muzzle = new THREE.Object3D();
  magMesh: THREE.Mesh | null = null;
  boltMesh: THREE.Mesh | null = null;
  weapon: WeaponInstance | null = null;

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
  private metal = new THREE.MeshStandardMaterial({ color: 0x2b2f33, metalness: 0.65, roughness: 0.42 });
  private polymer = new THREE.MeshStandardMaterial({ color: 0x1a1c1f, metalness: 0.1, roughness: 0.85 });
  private wood = new THREE.MeshStandardMaterial({ color: 0x6b4a2c, metalness: 0.05, roughness: 0.8 });
  private accent = new THREE.MeshStandardMaterial({ color: 0x777777, metalness: 0.3, roughness: 0.5, emissive: 0x000000, emissiveIntensity: 0.6 });

  constructor(camera: THREE.Camera) {
    camera.add(this.root);
    this.root.position.copy(HIP_POS);
    this.root.add(this.gun);
    this.gun.add(this.muzzle);
  }

  private box(mat: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number): THREE.Mesh {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = false;
    this.gun.add(m);
    return m;
  }
  private cylZ(mat: THREE.Material, r: number, len: number, x: number, y: number, z: number, rSeg = 10): THREE.Mesh {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, rSeg), mat);
    m.rotation.x = Math.PI / 2;
    m.position.set(x, y, z);
    this.gun.add(m);
    return m;
  }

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
    this.accent.emissiveIntensity = 0.25;
    this.applyCamo(w);

    const M = this.metal, P = this.polymer, W = this.wood, A = this.accent;
    switch (def.cls) {
      case "pistol": {
        this.box(P, 0.045, 0.13, 0.05, 0, -0.055, 0.06);            // grip
        this.box(M, 0.05, 0.055, 0.24, 0, 0.045, -0.03);            // slide
        this.box(P, 0.046, 0.04, 0.16, 0, 0.005, -0.01);            // frame
        this.cylZ(M, 0.012, 0.05, 0, 0.045, -0.16);                 // barrel
        this.box(M, 0.012, 0.025, 0.015, 0, 0.085, -0.135);         // front sight
        this.box(A, 0.052, 0.012, 0.06, 0, 0.078, 0.02);            // accent slide plate
        this.muzzle.position.set(0, 0.045, -0.2);
        break;
      }
      case "smg": {
        this.box(P, 0.05, 0.06, 0.34, 0, 0.02, -0.06);              // receiver
        this.box(M, 0.045, 0.045, 0.22, 0, 0.035, -0.32);           // handguard
        this.cylZ(M, 0.014, 0.12, 0, 0.035, -0.46);                 // barrel
        this.box(P, 0.04, 0.12, 0.05, 0, -0.06, 0.05);              // grip
        this.magMesh = this.box(M, 0.035, 0.16, 0.05, 0, -0.1, -0.08);
        this.box(P, 0.04, 0.05, 0.14, 0, 0.01, 0.14);               // stock
        this.box(M, 0.014, 0.03, 0.02, 0, 0.075, -0.4);             // sight front
        this.box(A, 0.052, 0.01, 0.1, 0, 0.055, -0.05);             // accent top rail
        this.muzzle.position.set(0, 0.035, -0.53);
        break;
      }
      case "ar": {
        const isAK = w.defId === "ak";
        const isProto = w.defId === "acrx";
        const furn = isAK ? W : P;
        this.box(P, 0.052, 0.07, 0.34, 0, 0.015, -0.02);            // receiver
        this.box(furn, 0.05, 0.055, 0.26, 0, 0.03, -0.3);           // handguard
        this.cylZ(M, 0.013, 0.24, 0, 0.035, -0.55);                 // barrel
        this.box(M, 0.016, 0.05, 0.03, 0, 0.02, -0.62);             // muzzle brake
        this.box(P, 0.042, 0.115, 0.05, 0, -0.065, 0.06);           // grip
        this.magMesh = this.box(M, 0.04, 0.15, 0.07, 0, -0.105, -0.09);
        if (isAK) this.magMesh.rotation.x = 0.25;
        this.box(furn, 0.045, 0.075, 0.18, 0, -0.005, 0.19);        // stock
        this.box(M, 0.012, 0.032, 0.018, 0, 0.078, -0.42);          // front post
        this.box(M, 0.03, 0.035, 0.02, 0, 0.072, 0.06);             // rear sight
        if (isProto) {
          this.box(A, 0.054, 0.014, 0.3, 0, 0.062, -0.15);          // proto top rail glowing
          this.box(A, 0.056, 0.02, 0.06, 0, 0.03, -0.44);
        } else {
          this.box(A, 0.054, 0.01, 0.12, 0, 0.055, -0.1);
        }
        this.boltMesh = this.box(M, 0.02, 0.02, 0.05, 0.035, 0.03, -0.05);
        this.muzzle.position.set(0, 0.035, -0.68);
        break;
      }
      case "shotgun": {
        this.box(M, 0.05, 0.06, 0.3, 0, 0.01, -0.02);
        this.cylZ(M, 0.02, 0.5, 0, 0.03, -0.4);                     // barrel
        this.cylZ(M, 0.018, 0.42, 0, -0.015, -0.35);                // tube mag
        this.box(W, 0.045, 0.05, 0.16, 0, -0.02, -0.32);            // pump
        this.box(W, 0.05, 0.1, 0.14, 0, -0.045, 0.16);              // stock
        this.box(M, 0.012, 0.025, 0.015, 0, 0.075, -0.62);
        this.box(A, 0.052, 0.012, 0.08, 0, 0.045, -0.05);
        this.muzzle.position.set(0, 0.03, -0.66);
        break;
      }
      case "dmr": {
        this.box(W, 0.05, 0.065, 0.42, 0, 0.0, -0.05);
        this.cylZ(M, 0.014, 0.5, 0, 0.03, -0.5);
        this.box(P, 0.042, 0.11, 0.05, 0, -0.06, 0.06);
        this.magMesh = this.box(M, 0.04, 0.13, 0.06, 0, -0.09, -0.08);
        this.box(W, 0.045, 0.08, 0.16, 0, -0.01, 0.2);
        this.box(M, 0.012, 0.03, 0.018, 0, 0.078, -0.68);
        this.box(A, 0.052, 0.01, 0.1, 0, 0.045, -0.12);
        this.muzzle.position.set(0, 0.03, -0.76);
        break;
      }
      case "sniper": {
        this.box(P, 0.052, 0.07, 0.4, 0, 0.0, -0.02);
        this.cylZ(M, 0.016, 0.62, 0, 0.03, -0.55);
        this.box(M, 0.02, 0.045, 0.05, 0, 0.03, -0.85);             // muzzle brake
        this.box(P, 0.045, 0.12, 0.05, 0, -0.065, 0.06);
        this.magMesh = this.box(M, 0.04, 0.1, 0.06, 0, -0.08, -0.06);
        this.box(P, 0.05, 0.085, 0.2, 0, -0.015, 0.22);             // stock w/ cheekrest
        this.cylZ(M, 0.028, 0.22, 0, 0.085, -0.05, 12);             // scope tube
        this.box(M, 0.02, 0.03, 0.02, 0, 0.055, -0.14);
        this.box(M, 0.02, 0.03, 0.02, 0, 0.055, 0.04);
        this.box(A, 0.054, 0.012, 0.12, 0, 0.048, -0.3);
        this.boltMesh = this.box(M, 0.05, 0.018, 0.018, 0.04, 0.02, 0.0);
        this.muzzle.position.set(0, 0.03, -0.88);
        break;
      }
      case "lmg": {
        this.box(M, 0.06, 0.085, 0.4, 0, 0.0, -0.02);
        this.cylZ(M, 0.018, 0.4, 0, 0.035, -0.48);
        this.box(P, 0.05, 0.06, 0.2, 0, 0.02, -0.32);
        this.box(P, 0.045, 0.115, 0.05, 0, -0.065, 0.07);
        this.magMesh = this.box(A, 0.07, 0.11, 0.12, 0, -0.095, -0.06); // ammo box
        this.box(P, 0.05, 0.08, 0.16, 0, -0.02, 0.2);
        this.box(M, 0.014, 0.03, 0.02, 0, 0.082, -0.6);
        this.muzzle.position.set(0, 0.035, -0.7);
        break;
      }
    }

    // ---- attachments ----
    const att = w.attachments;
    if (att.muzzle === "suppressor") {
      this.cylZ(this.polymer, 0.024, 0.16, 0, this.muzzle.position.y, this.muzzle.position.z - 0.1);
      this.muzzle.position.z -= 0.18;
    }
    if (att.optic === "reflex") {
      this.box(this.polymer, 0.035, 0.03, 0.05, 0, 0.075, -0.02);
      const glass = new THREE.Mesh(
        new THREE.PlaneGeometry(0.026, 0.026),
        new THREE.MeshBasicMaterial({ color: 0x7dff9a, transparent: true, opacity: 0.35, side: THREE.DoubleSide })
      );
      glass.position.set(0, 0.095, -0.02);
      this.gun.add(glass);
    } else if (att.optic === "holo2x" || att.optic === "scope4x") {
      const len = att.optic === "scope4x" ? 0.14 : 0.09;
      this.cylZ(this.polymer, 0.022, len, 0, 0.085, -0.03, 12);
      this.box(this.metal, 0.02, 0.025, 0.02, 0, 0.06, -0.03);
    }
    if (att.under === "grip") {
      this.box(this.polymer, 0.03, 0.07, 0.035, 0, -0.045, -0.28);
    } else if (att.under === "laser") {
      this.box(this.accent, 0.025, 0.025, 0.04, 0, -0.035, -0.3);
    }
    this.equipT = 0;
  }

  /**
   * Removes the current weapon's meshes, releasing their geometries.
   *
   * The four body materials are owned by this instance and reused by every
   * weapon, so they survive a swap; anything created per weapon (scope glass)
   * is disposed here instead of being leaked on every equip.
   */
  private clearGun(): void {
    const shared = new Set<THREE.Material>([this.metal, this.polymer, this.wood, this.accent]);
    for (let i = this.gun.children.length - 1; i >= 0; i--) {
      const child = this.gun.children[i];
      if (child === this.muzzle) continue;
      child.traverse((node) => {
        const mesh = node as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const material = mesh.material;
        if (Array.isArray(material)) {
          for (const m of material) if (!shared.has(m)) m.dispose();
        } else if (material && !shared.has(material)) {
          material.dispose();
        }
      });
      this.gun.remove(child);
    }
  }

  /** Releases every GPU resource this view model owns. */
  dispose(): void {
    this.clearGun();
    this.gun.remove(this.muzzle);
    this.root.removeFromParent();
    this.metal.dispose();
    this.polymer.dispose();
    this.wood.dispose();
    this.accent.dispose();
    this.weapon = null;
  }

  /**
   * Tints the view-model's shared materials with the weapon's finish.
   *
   * The three body materials are reused across every weapon (one material set,
   * one shader compile), so the camo is applied to colours rather than swapped
   * for new materials — equipping a weapon stays allocation-free.
   */
  private applyCamo(w: WeaponInstance): void {
    const camo = w.camo ? camoDef(w.camo) : null;
    if (!camo) {
      this.metal.color.setHex(FACTORY_COLORS.metal);
      this.metal.metalness = 0.65;
      this.metal.roughness = 0.42;
      this.polymer.color.setHex(FACTORY_COLORS.polymer);
      this.polymer.metalness = 0.1;
      this.polymer.roughness = 0.85;
      this.wood.color.setHex(FACTORY_COLORS.wood);
      return;
    }
    this.metal.color.set(camo.primary);
    this.metal.metalness = camo.metallic;
    this.metal.roughness = camo.roughness;
    this.polymer.color.set(camo.secondary);
    this.polymer.metalness = camo.metallic * 0.4;
    this.polymer.roughness = Math.min(1, camo.roughness + 0.2);
    this.wood.color.set(camo.secondary);
    // The trim is the camo's own highlight colour, so a finished weapon reads as
    // one object instead of a rarity glow stuck to a painted body.
    this.accent.color.set(camo.accent);
    this.accent.emissive.set(camo.accent);
    this.accent.emissiveIntensity = 0.18;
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
    }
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
    const pos = new THREE.Vector3().lerpVectors(HIP_POS, ADS_POS, this.ads);
    // sprint tilt
    const sprintK = opts.sprinting && this.ads < 0.3 ? 1 : 0;
    let rotX = this.swayY + this.recoilRot * 0.8;
    let rotY = this.swayX;
    let rotZ = 0;
    pos.x += Math.cos(this.bobPhase) * 0.011 * this.bobAmp + this.swayX * 0.4;
    pos.y += Math.abs(Math.sin(this.bobPhase)) * 0.013 * this.bobAmp + this.swayY * 0.3;
    pos.z += this.recoil * 0.16;
    if (sprintK) {
      rotX += 0.35;
      rotY += 0.5;
      pos.y -= 0.03;
    }
    // reload animation
    if (this.reloadT >= 0) {
      this.reloadT += dt / this.reloadDur;
      const t = this.reloadT;
      if (t >= 1) {
        this.reloadT = -1;
        if (this.magMesh) this.magMesh.position.y = this.magMesh.userData.baseY ?? this.magMesh.position.y;
      } else {
        const down = Math.sin(Math.min(t * 1.35, 1) * Math.PI);
        rotX += down * 0.5;
        rotZ += down * 0.35;
        pos.y -= down * 0.06;
        if (this.magMesh) {
          if (this.magMesh.userData.baseY === undefined) this.magMesh.userData.baseY = this.magMesh.position.y;
          const phase = t < 0.45 ? t / 0.45 : t < 0.6 ? 1 : 1 - (t - 0.6) / 0.35;
          this.magMesh.position.y = this.magMesh.userData.baseY - phase * 0.09;
        }
      }
    }
    // equip
    const eq = 1 - this.equipT;
    pos.y -= eq * 0.25;
    rotX += eq * 0.9;

    this.root.position.copy(pos);
    this.root.rotation.set(rotX, rotY, rotZ);
  }
}
