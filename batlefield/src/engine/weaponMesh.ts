// ============================================================
// High-Detail Procedural 3D Weapon & Attachment Mesh Builder
// Shared by the FPS ViewModel AND the interactive 3D Gunsmith!
// ============================================================
import * as THREE from "three";
import { Attachments, CamoId, RARITY_COLORS, Rarity } from "./types";
import { WEAPONS } from "./weapons";
import { getCamoTexture } from "./textures";

export interface BuiltWeapon {
  root: THREE.Group;
  muzzle: THREE.Object3D;
  eject: THREE.Object3D;
  mag: THREE.Group;
  bolt: THREE.Object3D | null;
  pump: THREE.Object3D | null;
  laserBeam: THREE.Mesh | null;
  adsOffsetY: number; // height of sight line above weapon origin
  adsOffsetZ: number;
  leftHandAnchor: THREE.Vector3;
  rightHandAnchor: THREE.Vector3;
  isPistol: boolean;
}

export function buildWeaponMesh(
  defId: string,
  attachments: Attachments = {},
  camo: CamoId = "carbon",
  rarity: Rarity = "common",
  withLaserBeam = false
): BuiltWeapon {
  const def = WEAPONS[defId] ?? WEAPONS.m4a1;
  const root = new THREE.Group();
  const mag = new THREE.Group();
  const muzzle = new THREE.Object3D();
  const eject = new THREE.Object3D();
  root.add(mag, muzzle, eject);

  const camoTex = getCamoTexture(camo);
  const isGold = camo === "gold";
  const bodyMat = new THREE.MeshStandardMaterial({
    map: camoTex,
    roughness: isGold ? 0.22 : 0.48,
    metalness: isGold ? 0.88 : 0.48,
  });
  const gunmetal = new THREE.MeshStandardMaterial({
    color: 0x2a2f36,
    roughness: 0.34,
    metalness: 0.82,
  });
  const steel = new THREE.MeshStandardMaterial({
    color: 0x4b535e,
    roughness: 0.28,
    metalness: 0.88,
  });
  const polymer = new THREE.MeshStandardMaterial({
    color: 0x191c20,
    roughness: 0.78,
    metalness: 0.12,
  });
  const wood = new THREE.MeshStandardMaterial({
    color: 0x6b3f22,
    roughness: 0.65,
    metalness: 0.05,
  });
  const brass = new THREE.MeshStandardMaterial({
    color: 0xd4a64a,
    roughness: 0.28,
    metalness: 0.85,
  });
  const accentCol = new THREE.Color(RARITY_COLORS[rarity]);
  const accent = new THREE.MeshStandardMaterial({
    color: accentCol,
    emissive: accentCol,
    emissiveIntensity: rarity === "common" ? 0.0 : 0.45,
    roughness: 0.35,
    metalness: 0.6,
  });
  const lensMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0ea5e9,
    emissiveIntensity: 0.25,
    roughness: 0.08,
    metalness: 0.9,
    transparent: true,
    opacity: 0.42,
  });
  const dotMat = new THREE.MeshBasicMaterial({ color: 0xff2e2e });

  const addBox = (
    parent: THREE.Object3D,
    mat: THREE.Material,
    w: number, h: number, d: number,
    x: number, y: number, z: number,
    rx = 0, ry = 0, rz = 0
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    if (rx || ry || rz) m.rotation.set(rx, ry, rz);
    parent.add(m);
    return m;
  };
  const addCylZ = (
    parent: THREE.Object3D,
    mat: THREE.Material,
    r1: number, r2: number, len: number,
    x: number, y: number, z: number, segs = 12
  ) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, len, segs), mat);
    m.rotation.x = Math.PI / 2;
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  };
  const addRail = (zStart: number, zEnd: number, y: number) => {
    const len = Math.abs(zEnd - zStart);
    const zMid = (zStart + zEnd) * 0.5;
    addBox(root, gunmetal, 0.024, 0.008, len, 0, y, zMid);
    const teeth = Math.min(18, Math.floor(len / 0.022));
    for (let i = 0; i < teeth; i++) {
      const tz = Math.min(zStart, zEnd) + (i + 0.5) * (len / teeth);
      addBox(root, steel, 0.026, 0.005, 0.01, 0, y + 0.005, tz);
    }
  };

  const barrelScale = attachments.barrel === "longbarrel" ? 1.32 : attachments.barrel === "shortbarrel" ? 0.76 : 1.0;
  const magScale = attachments.mag === "extmag" ? 1.42 : attachments.mag === "fastmag" ? 1.12 : 1.0;

  let bolt: THREE.Object3D | null = null;
  let pump: THREE.Object3D | null = null;
  let railY = 0.055;
  let opticZ = -0.02;
  let underZ = -0.28;
  let underY = -0.008;
  let barrelY = 0.028;
  let muzzleZ = -0.62;
  let adsOffsetY = 0.078;
  let adsOffsetZ = -0.32;
  const rightHandAnchor = new THREE.Vector3(0.012, -0.072, 0.075);
  const leftHandAnchor = new THREE.Vector3(-0.018, -0.025, -0.26);
  const isPistol = def.cls === "pistol";

  // Helper: angled ergonomic pistol grip + trigger guard
  const addGrip = (z = 0.07, y = -0.058) => {
    addBox(root, polymer, 0.034, 0.11, 0.046, 0, y, z, 0.3, 0, 0);
    addBox(root, gunmetal, 0.014, 0.006, 0.06, 0, y + 0.022, z - 0.048);
    addBox(root, gunmetal, 0.014, 0.032, 0.006, 0, y + 0.036, z - 0.076);
    addBox(root, steel, 0.006, 0.024, 0.008, 0, y + 0.04, z - 0.042, -0.25);
  };

  if (def.cls === "pistol") {
    // X16 Tactical
    addBox(root, polymer, 0.034, 0.125, 0.05, 0, -0.055, 0.045, 0.24);
    addBox(root, polymer, 0.036, 0.026, 0.19, 0, 0.008, -0.025);
    addBox(root, gunmetal, 0.012, 0.006, 0.05, 0, -0.018, -0.02);
    bolt = new THREE.Group();
    addBox(bolt, bodyMat, 0.038, 0.038, 0.21 * barrelScale, 0, 0.038, -0.03 * barrelScale);
    addBox(bolt, steel, 0.039, 0.016, 0.042, 0.002, 0.044, -0.01); // ejection port
    addBox(bolt, accent, 0.04, 0.006, 0.04, 0, 0.058, 0.04);
    // front & rear tritium sights
    addBox(bolt, polymer, 0.008, 0.012, 0.01, 0, 0.063, -0.12 * barrelScale);
    addBox(bolt, polymer, 0.028, 0.012, 0.01, 0, 0.063, 0.06);
    root.add(bolt);
    barrelY = 0.038;
    muzzleZ = -0.145 * barrelScale;
    addCylZ(root, steel, 0.009, 0.009, 0.05, 0, barrelY, muzzleZ + 0.01);
    mag.position.set(0, -0.11, 0.06);
    addBox(mag, gunmetal, 0.026, 0.045 * magScale, 0.038, 0, -0.01 * magScale, 0, 0.24);
    railY = 0.058; opticZ = 0.02; underZ = -0.09; underY = -0.008;
    adsOffsetY = 0.068; adsOffsetZ = -0.34;
    eject.position.set(0.03, 0.05, -0.01);
    rightHandAnchor.set(0.008, -0.065, 0.055);
    leftHandAnchor.set(-0.018, -0.072, 0.035);
  } else if (def.cls === "smg") {
    const isVec = def.id === "vector";
    addBox(root, bodyMat, 0.048, 0.062, 0.28, 0, 0.022, -0.04);
    addBox(root, polymer, 0.044, 0.042, 0.22, 0, -0.012, -0.03);
    if (isVec) {
      // Iconic Vector angled recoil housing
      addBox(root, bodyMat, 0.046, 0.095, 0.085, 0, -0.04, -0.14, -0.32);
    }
    const hgLen = 0.17 * barrelScale;
    addBox(root, gunmetal, 0.042, 0.044, hgLen, 0, 0.026, -0.18 - hgLen * 0.5);
    barrelY = 0.028;
    muzzleZ = -0.18 - hgLen - 0.08 * barrelScale;
    addCylZ(root, steel, 0.011, 0.011, 0.1 * barrelScale, 0, barrelY, muzzleZ + 0.045);
    addGrip(0.07, -0.06);
    // Collapsible/folding tactical stock
    addBox(root, steel, 0.01, 0.012, 0.16, -0.018, 0.022, 0.17);
    addBox(root, steel, 0.01, 0.012, 0.16, 0.018, 0.022, 0.17);
    addBox(root, polymer, 0.042, 0.09, 0.024, 0, 0.005, 0.25);
    mag.position.set(0, -0.04, isVec ? -0.14 : -0.11);
    addBox(mag, polymer, 0.028, 0.16 * magScale, 0.042, 0, -0.075 * magScale, 0, isVec ? -0.25 : 0.18);
    bolt = addBox(root, steel, 0.012, 0.016, 0.045, 0.024, 0.03, -0.03);
    addRail(0.08, -0.18 - hgLen + 0.02, 0.055);
    addBox(root, accent, 0.05, 0.007, 0.09, 0, 0.044, -0.04);
    railY = 0.06; opticZ = -0.03; underZ = -0.23; underY = 0.002;
    eject.position.set(0.035, 0.035, -0.03);
    leftHandAnchor.set(-0.02, -0.018, -0.22);
  } else if (def.cls === "shotgun") {
    addBox(root, bodyMat, 0.048, 0.064, 0.25, 0, 0.018, 0.0);
    addBox(root, steel, 0.05, 0.022, 0.065, 0.002, 0.026, -0.01);
    const bLen = 0.46 * barrelScale;
    barrelY = 0.032;
    addCylZ(root, gunmetal, 0.015, 0.016, bLen, 0, barrelY, -0.12 - bLen * 0.5);
    addCylZ(root, steel, 0.013, 0.013, bLen * 0.85, 0, 0.002, -0.12 - bLen * 0.42); // tube mag
    addBox(root, gunmetal, 0.032, 0.01, bLen * 0.8, 0, 0.048, -0.12 - bLen * 0.4); // heat shield
    pump = addBox(root, camo === "carbon" ? wood : polymer, 0.044, 0.044, 0.17, 0, -0.002, -0.3);
    addGrip(0.11, -0.05);
    addBox(root, camo === "carbon" ? wood : polymer, 0.042, 0.082, 0.2, 0, -0.012, 0.22, -0.08);
    addBox(root, polymer, 0.044, 0.092, 0.022, 0, -0.018, 0.32);
    addRail(0.08, -0.1, 0.052);
    addBox(root, accent, 0.05, 0.007, 0.08, 0, 0.044, 0.0);
    muzzleZ = -0.12 - bLen - 0.02;
    railY = 0.056; opticZ = -0.01; underZ = -0.3; underY = -0.024;
    eject.position.set(0.035, 0.03, -0.01);
    leftHandAnchor.set(-0.015, -0.028, -0.3);
  } else if (def.cls === "sniper" || def.cls === "dmr") {
    const isSniper = def.cls === "sniper";
    addBox(root, bodyMat, 0.05, 0.064, 0.34, 0, 0.016, 0.0);
    const hgLen = (isSniper ? 0.34 : 0.28) * barrelScale;
    addBox(root, bodyMat, 0.044, 0.046, hgLen, 0, 0.018, -0.17 - hgLen * 0.5);
    const bLen = (isSniper ? 0.44 : 0.3) * barrelScale;
    barrelY = 0.028;
    addCylZ(root, steel, 0.012, 0.015, bLen, 0, barrelY, -0.17 - hgLen - bLen * 0.45);
    muzzleZ = -0.17 - hgLen - bLen * 0.92;
    // Heavy anti-materiel muzzle brake
    addBox(root, gunmetal, 0.038, 0.032, 0.065, 0, barrelY, muzzleZ + 0.02);
    addGrip(0.08, -0.06);
    // Precision sniper stock with cheek riser
    addBox(root, polymer, 0.044, 0.072, 0.24, 0, 0.0, 0.26);
    addBox(root, bodyMat, 0.046, 0.026, 0.14, 0, 0.046, 0.25);
    addBox(root, polymer, 0.046, 0.105, 0.024, 0, -0.01, 0.38);
    mag.position.set(0, -0.03, -0.06);
    addBox(mag, gunmetal, 0.036, (isSniper ? 0.095 : 0.13) * magScale, 0.078, 0, -0.05 * magScale, 0);
    // Bolt handle
    bolt = new THREE.Group();
    addBox(bolt, steel, 0.045, 0.01, 0.012, 0.036, 0.026, 0.04, 0, 0, -0.35);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.011, 8, 8), gunmetal);
    knob.position.set(0.058, 0.016, 0.04);
    bolt.add(knob);
    root.add(bolt);
    addRail(0.12, -0.17 - hgLen + 0.03, 0.05);
    addBox(root, accent, 0.052, 0.008, 0.12, 0, 0.038, -0.02);
    railY = 0.056; opticZ = -0.02; underZ = -0.34; underY = -0.006;
    eject.position.set(0.038, 0.03, 0.0);
    leftHandAnchor.set(-0.018, -0.018, -0.3);
  } else if (def.cls === "lmg") {
    addBox(root, bodyMat, 0.06, 0.078, 0.36, 0, 0.02, -0.02);
    addBox(root, gunmetal, 0.056, 0.02, 0.24, 0, 0.064, -0.02); // feed cover
    const hgLen = 0.26 * barrelScale;
    addBox(root, polymer, 0.054, 0.056, hgLen, 0, 0.018, -0.2 - hgLen * 0.5);
    barrelY = 0.03;
    const bLen = 0.28 * barrelScale;
    addCylZ(root, steel, 0.014, 0.016, bLen, 0, barrelY, -0.2 - hgLen - bLen * 0.45);
    addCylZ(root, gunmetal, 0.011, 0.011, bLen * 0.7, 0, 0.002, -0.2 - hgLen - bLen * 0.3);
    muzzleZ = -0.2 - hgLen - bLen * 0.92;
    addGrip(0.09, -0.065);
    addBox(root, polymer, 0.048, 0.085, 0.22, 0, 0.0, 0.26);
    // Chunky ammo box + visible brass bullet belt!
    mag.position.set(-0.015, -0.03, -0.05);
    addBox(mag, bodyMat, 0.088, 0.125 * Math.min(1.25, magScale), 0.12, -0.01, -0.06, 0);
    for (let i = 0; i < 4; i++) {
      addCylZ(mag, brass, 0.005, 0.005, 0.042, -0.042 + i * 0.005, 0.02 + i * 0.014, 0, 6);
    }
    bolt = addBox(root, steel, 0.016, 0.018, 0.05, 0.032, 0.03, -0.02);
    addRail(0.08, -0.14, 0.075);
    addBox(root, accent, 0.062, 0.008, 0.14, 0, 0.048, -0.02);
    railY = 0.08; opticZ = -0.02; underZ = -0.32; underY = -0.01;
    eject.position.set(0.042, 0.032, -0.02);
    leftHandAnchor.set(-0.02, -0.022, -0.3);
  } else {
    // Assault Rifles: M4A1, AK-103, ACR-X
    const isAK = def.id === "ak103";
    const isACR = def.id === "acrx";
    const furn = isAK && camo === "carbon" ? wood : bodyMat;
    // Upper & lower receiver
    addBox(root, bodyMat, 0.048, 0.044, 0.28, 0, 0.032, -0.01);
    addBox(root, gunmetal, 0.044, 0.038, 0.22, 0, -0.004, 0.0);
    // Magwell
    addBox(root, gunmetal, 0.046, 0.036, 0.078, 0, -0.028, -0.075);
    // Handguard (M-LOK style with side vents)
    const hgLen = (isACR ? 0.3 : 0.26) * barrelScale;
    addBox(root, furn, 0.044, 0.048, hgLen, 0, 0.028, -0.15 - hgLen * 0.5);
    for (let i = 0; i < 4; i++) {
      const vz = -0.19 - i * (hgLen * 0.2);
      addBox(root, polymer, 0.047, 0.012, 0.028, 0, 0.028, vz);
    }
    // Barrel + gas block
    barrelY = 0.03;
    const bLen = 0.22 * barrelScale;
    addCylZ(root, steel, 0.011, 0.012, bLen, 0, barrelY, -0.15 - hgLen - bLen * 0.45);
    if (isAK) addCylZ(root, gunmetal, 0.01, 0.01, hgLen * 0.9, 0, 0.052, -0.15 - hgLen * 0.45);
    addBox(root, gunmetal, 0.022, 0.028, 0.028, 0, 0.042, -0.15 - hgLen - 0.02);
    muzzleZ = -0.15 - hgLen - bLen * 0.92;
    addCylZ(root, gunmetal, 0.015, 0.015, 0.045, 0, barrelY, muzzleZ + 0.018); // birdcage
    addGrip(0.075, -0.062);
    // Buffer tube + adjustable tactical stock
    addCylZ(root, gunmetal, 0.017, 0.017, 0.19, 0, 0.026, 0.22);
    addBox(root, isAK && camo === "carbon" ? wood : polymer, 0.044, 0.088, 0.16, 0, 0.0, 0.27, -0.06);
    addBox(root, polymer, 0.046, 0.098, 0.02, 0, -0.004, 0.35);
    // Magazine (curved for AK, sleek PMAG for M4/ACR)
    mag.position.set(0, -0.035, -0.075);
    addBox(mag, isAK ? gunmetal : polymer, 0.032, 0.12 * magScale, 0.066, 0, -0.055 * magScale, -0.01, isAK ? 0.34 : 0.16);
    if (isAK) {
      addBox(mag, gunmetal, 0.032, 0.07 * magScale, 0.062, 0, -0.12 * magScale, -0.045, 0.62);
    }
    if (attachments.mag === "fastmag") {
      addBox(mag, accent, 0.038, 0.02, 0.07, 0, -0.09, -0.015, 0.16);
    }
    // Bolt carrier + charging handle
    bolt = addBox(root, steel, 0.014, 0.018, 0.065, 0.022, 0.032, -0.02);
    addBox(root, gunmetal, 0.032, 0.01, 0.02, 0, 0.048, 0.13);
    addRail(0.11, -0.15 - hgLen + 0.02, 0.056);
    addBox(root, accent, 0.05, 0.008, isACR ? 0.22 : 0.11, 0, 0.045, -0.04);
    railY = 0.062; opticZ = -0.02; underZ = -0.26; underY = 0.003;
    eject.position.set(0.036, 0.035, -0.02);
    leftHandAnchor.set(-0.018, -0.018, -0.26);
  }

  // ---------- Visible Attachments ----------
  const optic = attachments.optic ?? (def.defaultOptic === "sniper6x" ? "sniper6x" : def.defaultOptic === "acog4x" ? "acog4x" : undefined);
  if (!optic && !isPistol) {
    // Flip-up iron sights (open U-notch rear + front post)
    addBox(root, gunmetal, 0.007, 0.024, 0.012, -0.01, railY + 0.014, 0.08);
    addBox(root, gunmetal, 0.007, 0.024, 0.012, 0.01, railY + 0.014, 0.08);
    addBox(root, gunmetal, 0.005, 0.024, 0.01, 0, railY + 0.014, muzzleZ + 0.14);
    addBox(root, dotMat, 0.003, 0.004, 0.004, 0, railY + 0.026, muzzleZ + 0.14);
    adsOffsetY = railY + 0.025;
  } else if (optic === "reddot") {
    addBox(root, gunmetal, 0.034, 0.012, 0.055, 0, railY + 0.008, opticZ);
    addBox(root, polymer, 0.004, 0.032, 0.012, -0.016, railY + 0.028, opticZ - 0.01);
    addBox(root, polymer, 0.004, 0.032, 0.012, 0.016, railY + 0.028, opticZ - 0.01);
    addBox(root, polymer, 0.036, 0.004, 0.012, 0, railY + 0.044, opticZ - 0.01);
    const gl = new THREE.Mesh(new THREE.PlaneGeometry(0.028, 0.026), lensMat);
    gl.position.set(0, railY + 0.028, opticZ - 0.01);
    root.add(gl);
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.0018, 6, 6), dotMat);
    dot.position.set(0, railY + 0.028, opticZ - 0.008);
    root.add(dot);
    adsOffsetY = railY + 0.028;
  } else if (optic === "holo2x") {
    addBox(root, gunmetal, 0.04, 0.014, 0.095, 0, railY + 0.009, opticZ);
    addBox(root, polymer, 0.005, 0.038, 0.068, -0.019, railY + 0.032, opticZ + 0.005);
    addBox(root, polymer, 0.005, 0.038, 0.068, 0.019, railY + 0.032, opticZ + 0.005);
    addBox(root, polymer, 0.043, 0.005, 0.068, 0, railY + 0.051, opticZ + 0.005);
    const gl = new THREE.Mesh(new THREE.PlaneGeometry(0.033, 0.03), lensMat);
    gl.position.set(0, railY + 0.032, opticZ);
    root.add(gl);
    adsOffsetY = railY + 0.032;
  } else if (optic === "acog4x") {
    addBox(root, gunmetal, 0.026, 0.018, 0.08, 0, railY + 0.012, opticZ);
    addCylZ(root, polymer, 0.021, 0.017, 0.145, 0, railY + 0.036, opticZ, 14);
    addCylZ(root, lensMat, 0.018, 0.018, 0.006, 0, railY + 0.036, opticZ - 0.072, 12);
    addBox(root, dotMat, 0.005, 0.005, 0.06, 0, railY + 0.057, opticZ - 0.01); // fiber optic tube
    adsOffsetY = railY + 0.036;
  } else if (optic === "sniper6x") {
    addBox(root, gunmetal, 0.024, 0.022, 0.02, 0, railY + 0.014, opticZ - 0.055);
    addBox(root, gunmetal, 0.024, 0.022, 0.02, 0, railY + 0.014, opticZ + 0.055);
    addCylZ(root, polymer, 0.019, 0.019, 0.24, 0, railY + 0.04, opticZ, 14);
    addCylZ(root, gunmetal, 0.029, 0.02, 0.07, 0, railY + 0.04, opticZ - 0.13, 14); // objective bell
    addCylZ(root, gunmetal, 0.02, 0.024, 0.055, 0, railY + 0.04, opticZ + 0.12, 14); // eyepiece
    addCylZ(root, lensMat, 0.026, 0.026, 0.006, 0, railY + 0.04, opticZ - 0.165, 12);
    addBox(root, steel, 0.014, 0.018, 0.014, 0, railY + 0.062, opticZ); // elevation turret
    adsOffsetY = railY + 0.04;
  }

  // Muzzle
  if (attachments.muzzle === "suppressor") {
    addCylZ(root, polymer, 0.021, 0.021, 0.17, 0, barrelY, muzzleZ - 0.08, 14);
    addCylZ(root, gunmetal, 0.0225, 0.0225, 0.02, 0, barrelY, muzzleZ - 0.01, 14);
    muzzleZ -= 0.17;
  } else if (attachments.muzzle === "compensator") {
    addBox(root, gunmetal, 0.028, 0.028, 0.06, 0, barrelY, muzzleZ - 0.025);
    muzzleZ -= 0.055;
  } else if (attachments.muzzle === "flashhider") {
    addCylZ(root, steel, 0.018, 0.015, 0.055, 0, barrelY, muzzleZ - 0.02, 8);
    muzzleZ -= 0.05;
  }

  // Underbarrel
  let laserBeam: THREE.Mesh | null = null;
  if (attachments.under === "grip" && !isPistol) {
    addBox(root, polymer, 0.028, 0.072, 0.036, 0, underY - 0.036, underZ, -0.22);
    leftHandAnchor.set(-0.01, underY - 0.048, underZ);
  } else if (attachments.under === "bipod" && !isPistol) {
    addBox(root, gunmetal, 0.012, 0.11, 0.012, -0.026, underY - 0.045, underZ - 0.08, 0.3, 0, -0.28);
    addBox(root, gunmetal, 0.012, 0.11, 0.012, 0.026, underY - 0.045, underZ - 0.08, 0.3, 0, 0.28);
  } else if (attachments.under === "laser") {
    const lx = isPistol ? 0 : 0.03;
    const ly = isPistol ? underY - 0.01 : barrelY;
    addBox(root, polymer, 0.022, 0.02, 0.065, lx, ly, underZ);
    const gMat = new THREE.MeshBasicMaterial({ color: 0x22ff66 });
    addBox(root, gMat, 0.005, 0.005, 0.005, lx, ly, underZ - 0.034);
    if (withLaserBeam) {
      const bGeo = new THREE.CylinderGeometry(0.0014, 0.0022, 3.8, 6);
      bGeo.rotateX(Math.PI / 2);
      bGeo.translate(0, 0, -1.9);
      laserBeam = new THREE.Mesh(
        bGeo,
        new THREE.MeshBasicMaterial({
          color: 0x22ff66, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false,
        })
      );
      laserBeam.position.set(lx, ly, underZ - 0.035);
      root.add(laserBeam);
    }
  }

  muzzle.position.set(0, barrelY, muzzleZ - 0.01);

  return {
    root,
    muzzle,
    eject,
    mag,
    bolt,
    pump,
    laserBeam,
    adsOffsetY,
    adsOffsetZ,
    leftHandAnchor,
    rightHandAnchor,
    isPistol,
  };
}
