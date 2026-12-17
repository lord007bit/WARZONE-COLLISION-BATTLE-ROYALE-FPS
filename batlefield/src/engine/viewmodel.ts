// ============================================================
// VIEWMODEL & 3D GUNSMITH WEAPON BUILDER
// Dedicated-pass FPS arms + 10 detailed PBR weapons + 14
// visible attachments + camos + shell ejection + animations
// ============================================================
import * as THREE from "three";
import { Attachments, Rarity, RARITY_COLORS, WeaponInstance } from "./types";
import { WEAPONS, getCamo, getOperator } from "./weapons";
import { getCamoTexture } from "./textures";
import { clamp, damp, lerp } from "./math";

export interface BuiltWeapon {
  group: THREE.Group;
  muzzle: THREE.Object3D;
  eject: THREE.Object3D;
  mag: THREE.Object3D | null;
  bolt: THREE.Object3D | null;
  pump: THREE.Object3D | null;
  laserBeam: THREE.Mesh | null;
  leftGripPos: THREE.Vector3;
  rightGripPos: THREE.Vector3;
  adsOffset: THREE.Vector3;
  hipOffset: THREE.Vector3;
  dispose: () => void;
}

export function buildWeaponMesh(
  defId: string,
  attachments: Attachments = {},
  rarity: Rarity = "common",
  camoId = "carbon",
  showLaser = true
): BuiltWeapon {
  const def = WEAPONS[defId] ?? WEAPONS.m4a1;
  const camo = getCamo(camoId);
  const group = new THREE.Group();
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];

  const trackM = <T extends THREE.Material>(m: T): T => { mats.push(m); return m; };
  const trackG = <T extends THREE.BufferGeometry>(g: T): T => { geos.push(g); return g; };

  const bodyMat = trackM(new THREE.MeshStandardMaterial({
    map: getCamoTexture(camo),
    metalness: camo.metallic,
    roughness: camo.roughness,
  }));
  const steel = trackM(new THREE.MeshStandardMaterial({ color: 0x353b42, metalness: 0.82, roughness: 0.3 }));
  const darkMetal = trackM(new THREE.MeshStandardMaterial({ color: 0x1e2227, metalness: 0.72, roughness: 0.38 }));
  const poly = trackM(new THREE.MeshStandardMaterial({ color: 0x1b1d20, metalness: 0.12, roughness: 0.78 }));
  const wood = trackM(new THREE.MeshStandardMaterial({ color: 0x6e4425, metalness: 0.05, roughness: 0.68 }));
  const chrome = trackM(new THREE.MeshStandardMaterial({ color: 0x9aa3ad, metalness: 0.9, roughness: 0.22 }));
  const brass = trackM(new THREE.MeshStandardMaterial({ color: 0xd4a23c, metalness: 0.85, roughness: 0.28 }));
  const rCol = new THREE.Color(RARITY_COLORS[rarity]);
  const accent = trackM(new THREE.MeshStandardMaterial({
    color: rCol,
    emissive: rCol,
    emissiveIntensity: rarity === "common" ? 0.0 : 0.35,
    metalness: 0.5,
    roughness: 0.35,
  }));

  const box = (
    m: THREE.Material, w: number, h: number, d: number,
    x: number, y: number, z: number,
    parent: THREE.Object3D = group, rx = 0, ry = 0, rz = 0
  ) => {
    const mesh = new THREE.Mesh(trackG(new THREE.BoxGeometry(w, h, d)), m);
    mesh.position.set(x, y, z);
    if (rx || ry || rz) mesh.rotation.set(rx, ry, rz);
    parent.add(mesh);
    return mesh;
  };
  const cylZ = (
    m: THREE.Material, r1: number, r2: number, len: number,
    x: number, y: number, z: number, segs = 12, parent: THREE.Object3D = group
  ) => {
    const mesh = new THREE.Mesh(trackG(new THREE.CylinderGeometry(r1, r2, len, segs)), m);
    mesh.rotation.x = Math.PI / 2;
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  };
  const addRail = (zStart: number, zEnd: number, y: number, w = 0.028) => {
    const len = Math.abs(zEnd - zStart);
    const zMid = (zStart + zEnd) * 0.5;
    box(darkMetal, w, 0.009, len, 0, y, zMid);
    const teeth = Math.min(18, Math.max(4, Math.floor(len / 0.024)));
    for (let i = 0; i < teeth; i++) {
      const tz = zStart + ((zEnd - zStart) * (i + 0.5)) / teeth;
      box(steel, w + 0.003, 0.005, 0.01, 0, y + 0.006, tz);
    }
  };

  const muzzle = new THREE.Object3D();
  const eject = new THREE.Object3D();
  group.add(muzzle, eject);
  let mag: THREE.Object3D | null = null;
  let bolt: THREE.Object3D | null = null;
  let pump: THREE.Object3D | null = null;
  let laserBeam: THREE.Mesh | null = null;

  const barrelScale = attachments.barrel === "longbarrel" ? 1.28 : attachments.barrel === "shortbarrel" ? 0.76 : 1.0;
  const magScale = attachments.mag === "extmag" ? 1.38 : attachments.mag === "fastmag" ? 1.12 : 1.0;

  let railY = 0.062;
  let opticZ = -0.02;
  let underZ = -0.28;
  let underY = -0.008;
  let leftGripPos = new THREE.Vector3(-0.015, -0.015, -0.27);
  let rightGripPos = new THREE.Vector3(0.0, -0.07, 0.08);
  let adsY = -0.088;
  let adsZ = -0.27;
  let hipOffset = new THREE.Vector3(0.21, -0.20, -0.38);

  if (def.cls === "pistol") {
    // X16 TAC
    box(poly, 0.036, 0.125, 0.048, 0, -0.055, 0.055, group, 0.24);
    box(poly, 0.038, 0.03, 0.19, 0, 0.01, -0.02);
    box(poly, 0.012, 0.038, 0.065, 0, -0.022, -0.02); // trigger guard
    bolt = box(bodyMat, 0.042, 0.044, 0.22 * barrelScale, 0, 0.045, -0.03 * barrelScale);
    // Slide serrations
    for (let i = 0; i < 4; i++) box(darkMetal, 0.045, 0.028, 0.006, 0, 0.045, 0.035 + i * 0.012);
    box(chrome, 0.028, 0.022, 0.042, 0.006, 0.052, -0.02);
    cylZ(steel, 0.01, 0.01, 0.05, 0, 0.045, -0.145 * barrelScale);
    // Iron sights (glowing tritium dots)
    box(darkMetal, 0.008, 0.014, 0.01, 0, 0.073, -0.125 * barrelScale);
    box(darkMetal, 0.008, 0.014, 0.01, -0.011, 0.073, 0.065);
    box(darkMetal, 0.008, 0.014, 0.01, 0.011, 0.073, 0.065);
    box(accent, 0.043, 0.006, 0.045, 0, 0.024, -0.06);
    mag = box(darkMetal, 0.028, 0.08 * magScale, 0.036, 0, -0.085, 0.065);
    railY = 0.068; opticZ = 0.02; underZ = -0.09; underY = -0.008;
    muzzle.position.set(0, 0.045, -0.175 * barrelScale);
    eject.position.set(0.03, 0.055, -0.02);
    rightGripPos.set(0, -0.06, 0.055);
    leftGripPos.set(-0.015, -0.065, 0.045);
    adsY = -0.078; adsZ = -0.32;
    hipOffset.set(0.19, -0.19, -0.36);
  } else if (def.cls === "smg") {
    const isFennec = def.id === "fennec";
    box(bodyMat, 0.05, 0.068, 0.3, 0, 0.02, -0.03);
    box(poly, 0.044, 0.038, 0.24, 0, -0.018, -0.01);
    if (isFennec) {
      // Iconic angled Vector/Fennec magwell block
      box(bodyMat, 0.052, 0.095, 0.11, 0, -0.055, -0.12, group, -0.25);
    }
    const hgLen = 0.19 * barrelScale;
    box(darkMetal, 0.048, 0.05, hgLen, 0, 0.025, -0.18 - hgLen * 0.5);
    cylZ(steel, 0.012, 0.013, 0.11 * barrelScale, 0, 0.026, -0.18 - hgLen - 0.045);
    addRail(0.09, -0.18 - hgLen + 0.01, 0.058);
    // Grip & folding stock
    box(poly, 0.036, 0.115, 0.046, 0, -0.065, 0.075, group, 0.26);
    box(poly, 0.034, 0.045, 0.18, 0, 0.015, 0.2);
    box(darkMetal, 0.038, 0.095, 0.025, 0, -0.005, 0.29);
    // Mag
    mag = new THREE.Group();
    mag.position.set(0, -0.04, isFennec ? -0.13 : -0.09);
    box(darkMetal, 0.028, 0.16 * magScale, 0.04, 0, -0.08 * magScale, 0, mag, isFennec ? -0.28 : 0.18);
    group.add(mag);
    bolt = box(chrome, 0.014, 0.016, 0.045, 0.024, 0.028, -0.03);
    box(accent, 0.052, 0.008, 0.09, 0, 0.048, -0.03);
    // Iron sights
    if (!attachments.optic) {
      cylZ(darkMetal, 0.013, 0.013, 0.016, 0, 0.074, -0.18 - hgLen + 0.02, 10);
      box(darkMetal, 0.026, 0.022, 0.016, 0, 0.071, 0.07);
    }
    railY = 0.064; opticZ = -0.02; underZ = -0.24; underY = -0.002;
    muzzle.position.set(0, 0.026, -0.18 - hgLen - 0.1);
    eject.position.set(0.035, 0.03, -0.03);
    leftGripPos.set(-0.015, -0.015, -0.24);
    adsY = -0.084; adsZ = -0.26;
    hipOffset.set(0.2, -0.195, -0.36);
  } else if (def.cls === "shotgun") {
    const bLen = 0.46 * barrelScale;
    box(bodyMat, 0.05, 0.064, 0.26, 0, 0.018, 0.0);
    cylZ(steel, 0.016, 0.017, bLen, 0, 0.036, -0.13 - bLen * 0.5);
    cylZ(darkMetal, 0.015, 0.015, bLen * 0.88, 0, 0.002, -0.13 - bLen * 0.44);
    // Heat shield
    cylZ(darkMetal, 0.02, 0.02, bLen * 0.55, 0, 0.038, -0.28, 10);
    // Pump forend (animated!)
    const pumpM = camoId === "carbon" ? wood : poly;
    pump = box(pumpM, 0.048, 0.048, 0.17, 0, -0.004, -0.3);
    // Stock & grip
    box(pumpM, 0.042, 0.065, 0.24, 0, -0.02, 0.22, group, -0.14);
    box(poly, 0.036, 0.1, 0.044, 0, -0.055, 0.1, group, 0.35);
    box(chrome, 0.016, 0.022, 0.075, 0.022, 0.024, -0.01);
    box(accent, 0.053, 0.008, 0.08, 0, 0.044, 0.0);
    addRail(0.08, -0.1, 0.054);
    box(accent, 0.008, 0.014, 0.014, 0, 0.058, -0.13 - bLen + 0.02);
    railY = 0.06; opticZ = -0.01; underZ = -0.32; underY = -0.028;
    muzzle.position.set(0, 0.036, -0.13 - bLen - 0.02);
    eject.position.set(0.035, 0.025, -0.01);
    leftGripPos.set(-0.012, -0.025, -0.3);
    rightGripPos.set(0, -0.06, 0.1);
    adsY = -0.075; adsZ = -0.28;
  } else if (def.cls === "sniper" || def.cls === "dmr") {
    const isSniper = def.cls === "sniper";
    const bLen = (isSniper ? 0.56 : 0.44) * barrelScale;
    box(bodyMat, 0.054, 0.068, 0.36, 0, 0.016, 0.0);
    box(darkMetal, 0.05, 0.052, 0.28, 0, 0.02, -0.3);
    cylZ(steel, isSniper ? 0.015 : 0.013, isSniper ? 0.019 : 0.015, bLen, 0, 0.034, -0.32 - bLen * 0.5);
    // Heavy slotted muzzle brake default on AX-50
    if (isSniper && !attachments.muzzle) {
      box(darkMetal, 0.046, 0.034, 0.07, 0, 0.034, -0.32 - bLen - 0.02);
    }
    addRail(0.14, -0.4, 0.054);
    box(poly, 0.038, 0.12, 0.048, 0, -0.068, 0.09, group, 0.25);
    // Precision stock with cheek riser
    box(bodyMat, 0.044, 0.07, 0.24, 0, -0.004, 0.26);
    box(poly, 0.046, 0.026, 0.13, 0, 0.042, 0.24);
    box(poly, 0.046, 0.11, 0.028, 0, -0.015, 0.38);
    mag = new THREE.Group();
    mag.position.set(0, -0.02, -0.07);
    box(darkMetal, 0.038, (isSniper ? 0.1 : 0.135) * magScale, 0.082, 0, -0.055 * magScale, 0, mag);
    group.add(mag);
    // Bolt handle
    bolt = new THREE.Group();
    bolt.position.set(0.028, 0.03, 0.03);
    box(chrome, 0.042, 0.012, 0.012, 0.018, 0, 0, bolt);
    box(darkMetal, 0.02, 0.02, 0.02, 0.04, -0.006, 0, bolt);
    group.add(bolt);
    box(accent, 0.056, 0.008, 0.14, 0, 0.042, -0.14);
    // Built-in sniper scope if no custom optic chosen
    if (isSniper && !attachments.optic) {
      cylZ(darkMetal, 0.022, 0.022, 0.24, 0, 0.098, -0.02, 14);
      cylZ(darkMetal, 0.032, 0.022, 0.07, 0, 0.098, -0.16, 14);
      cylZ(darkMetal, 0.022, 0.026, 0.05, 0, 0.098, 0.11, 14);
      box(steel, 0.028, 0.036, 0.022, 0, 0.074, -0.08);
      box(steel, 0.028, 0.036, 0.022, 0, 0.074, 0.05);
    }
    railY = 0.06; opticZ = -0.02; underZ = -0.34; underY = -0.008;
    muzzle.position.set(0, 0.034, -0.32 - bLen - 0.05);
    eject.position.set(0.036, 0.032, 0.01);
    leftGripPos.set(-0.015, -0.015, -0.3);
    rightGripPos.set(0, -0.07, 0.09);
    adsY = -0.096; adsZ = -0.24;
    hipOffset.set(0.22, -0.205, -0.38);
  } else if (def.cls === "lmg") {
    const bLen = 0.36 * barrelScale;
    box(bodyMat, 0.066, 0.088, 0.38, 0, 0.018, -0.02);
    box(darkMetal, 0.06, 0.064, 0.24, 0, 0.024, -0.31);
    cylZ(steel, 0.016, 0.018, bLen, 0, 0.036, -0.4 - bLen * 0.5);
    cylZ(darkMetal, 0.012, 0.012, bLen * 0.7, 0, 0.002, -0.38 - bLen * 0.35);
    addRail(0.12, -0.38, 0.066, 0.034);
    box(poly, 0.04, 0.12, 0.05, 0, -0.07, 0.09, group, 0.24);
    box(poly, 0.052, 0.085, 0.22, 0, 0.0, 0.26);
    // Ammo box + brass bullet belt!
    mag = new THREE.Group();
    mag.position.set(-0.02, -0.04, -0.08);
    box(darkMetal, 0.095, 0.115 * Math.min(1.25, magScale), 0.13, 0, -0.055, 0, mag);
    for (let i = 0; i < 4; i++) {
      cylZ(brass, 0.005, 0.005, 0.045, -0.038, 0.015 + i * 0.012, 0, 6, mag);
    }
    group.add(mag);
    box(accent, 0.068, 0.009, 0.14, 0, 0.052, -0.06);
    bolt = box(chrome, 0.018, 0.02, 0.06, 0.032, 0.03, -0.04);
    railY = 0.072; opticZ = -0.02; underZ = -0.32; underY = -0.01;
    muzzle.position.set(0, 0.036, -0.4 - bLen - 0.02);
    eject.position.set(0.042, 0.03, -0.04);
    leftGripPos.set(-0.018, -0.02, -0.3);
    adsY = -0.094; adsZ = -0.26;
    hipOffset.set(0.225, -0.215, -0.38);
  } else {
    // Assault Rifles: M4A1, AK-103, ACR-X
    const isAK = def.id === "ak103";
    const isACR = def.id === "acrx";
    const furn = isAK && camoId === "carbon" ? wood : isACR ? bodyMat : poly;
    const hgLen = 0.27 * barrelScale;
    const bLen = 0.2 * barrelScale;
    // Upper & lower receiver
    box(bodyMat, 0.052, 0.054, 0.3, 0, 0.03, -0.01);
    box(darkMetal, 0.048, 0.042, 0.24, 0, -0.012, -0.01);
    // Magwell & trigger guard
    box(darkMetal, 0.05, 0.042, 0.085, 0, -0.035, -0.075);
    box(poly, 0.012, 0.035, 0.065, 0, -0.045, 0.015);
    // Handguard with ventilation slots
    box(furn, 0.05, 0.052, hgLen, 0, 0.028, -0.16 - hgLen * 0.5);
    for (let i = 0; i < 4; i++) {
      box(darkMetal, 0.053, 0.012, 0.028, 0, 0.028, -0.2 - i * 0.052 * barrelScale);
    }
    // Barrel + gas tube
    cylZ(steel, 0.012, 0.013, bLen, 0, 0.032, -0.16 - hgLen - bLen * 0.45);
    if (isAK) cylZ(darkMetal, 0.01, 0.01, hgLen * 0.9, 0, 0.056, -0.16 - hgLen * 0.5);
    // Flash hider
    if (!attachments.muzzle) {
      cylZ(darkMetal, 0.016, 0.015, 0.048, 0, 0.032, -0.16 - hgLen - bLen * 0.95);
    }
    addRail(0.11, -0.16 - hgLen + 0.01, 0.06);
    // Pistol grip & adjustable stock
    box(poly, 0.036, 0.118, 0.046, 0, -0.068, 0.075, group, 0.28);
    cylZ(darkMetal, 0.018, 0.018, 0.16, 0, 0.024, 0.2);
    box(furn, 0.044, 0.088, 0.19, 0, 0.002, 0.25);
    box(poly, 0.046, 0.1, 0.022, 0, -0.004, 0.345);
    // Ejection port & charging handle
    bolt = box(chrome, 0.014, 0.02, 0.068, 0.024, 0.032, -0.02);
    box(darkMetal, 0.034, 0.012, 0.025, 0, 0.05, 0.13);
    // Curved / tactical magazine
    mag = new THREE.Group();
    mag.position.set(0, -0.04, -0.075);
    const mh = 0.145 * magScale;
    box(isAK && camoId === "carbon" ? wood : darkMetal, 0.034, mh, 0.068, 0, -mh * 0.5, isAK ? -0.015 : -0.006, mag, isAK ? 0.28 : 0.12);
    if (attachments.mag === "fastmag") {
      box(accent, 0.038, 0.02, 0.072, 0, -mh * 0.65, -0.01, mag);
    }
    group.add(mag);
    // Rarity stripe
    box(accent, 0.054, 0.008, isACR ? 0.22 : 0.11, 0, 0.048, -0.04);
    // Flip-up iron sights when no optic
    if (!attachments.optic) {
      box(darkMetal, 0.009, 0.028, 0.014, 0, 0.076, -0.16 - hgLen + 0.02);
      box(darkMetal, 0.007, 0.024, 0.014, -0.012, 0.074, 0.09);
      box(darkMetal, 0.007, 0.024, 0.014, 0.012, 0.074, 0.09);
    }
    railY = 0.066; opticZ = -0.01; underZ = -0.26 * Math.max(0.85, barrelScale); underY = 0.0;
    muzzle.position.set(0, 0.032, -0.16 - hgLen - bLen - 0.02);
    eject.position.set(0.036, 0.035, -0.02);
    leftGripPos.set(-0.014, -0.014, underZ);
    adsY = -0.086; adsZ = -0.25;
  }

  // ---------------- Visible 3D Attachments ----------------
  const lensMat = trackM(new THREE.MeshBasicMaterial({
    color: 0x5eead4, transparent: true, opacity: 0.22, side: THREE.DoubleSide,
  }));
  const dotMat = trackM(new THREE.MeshBasicMaterial({ color: 0xff2a2a }));

  if (attachments.optic === "reflex") {
    box(darkMetal, 0.034, 0.012, 0.048, 0, railY + 0.006, opticZ);
    box(darkMetal, 0.004, 0.03, 0.008, -0.016, railY + 0.025, opticZ);
    box(darkMetal, 0.004, 0.03, 0.008, 0.016, railY + 0.025, opticZ);
    box(darkMetal, 0.036, 0.004, 0.008, 0, railY + 0.04, opticZ);
    const lens = new THREE.Mesh(trackG(new THREE.PlaneGeometry(0.028, 0.026)), lensMat);
    lens.position.set(0, railY + 0.025, opticZ);
    group.add(lens);
    box(dotMat, 0.003, 0.003, 0.002, 0, railY + 0.025, opticZ);
    adsY = -(railY + 0.025);
  } else if (attachments.optic === "holo") {
    box(darkMetal, 0.042, 0.016, 0.082, 0, railY + 0.008, opticZ);
    box(steel, 0.005, 0.036, 0.056, -0.02, railY + 0.032, opticZ + 0.005);
    box(steel, 0.005, 0.036, 0.056, 0.02, railY + 0.032, opticZ + 0.005);
    box(steel, 0.044, 0.005, 0.056, 0, railY + 0.05, opticZ + 0.005);
    const lens = new THREE.Mesh(trackG(new THREE.PlaneGeometry(0.034, 0.03)), lensMat);
    lens.position.set(0, railY + 0.032, opticZ + 0.005);
    group.add(lens);
    adsY = -(railY + 0.032);
  } else if (attachments.optic === "acog") {
    box(darkMetal, 0.03, 0.018, 0.09, 0, railY + 0.009, opticZ);
    cylZ(darkMetal, 0.022, 0.019, 0.125, 0, railY + 0.036, opticZ, 12);
    box(dotMat, 0.005, 0.005, 0.06, 0, railY + 0.06, opticZ - 0.01); // red fiber strip
    adsY = -(railY + 0.036);
  } else if (attachments.optic === "sniper6x") {
    cylZ(darkMetal, 0.022, 0.022, 0.24, 0, railY + 0.04, opticZ, 14);
    cylZ(darkMetal, 0.032, 0.022, 0.065, 0, railY + 0.04, opticZ - 0.14, 14);
    cylZ(darkMetal, 0.022, 0.026, 0.045, 0, railY + 0.04, opticZ + 0.12, 14);
    box(steel, 0.026, 0.03, 0.02, 0, railY + 0.016, opticZ - 0.06);
    box(steel, 0.026, 0.03, 0.02, 0, railY + 0.016, opticZ + 0.06);
    adsY = -(railY + 0.04);
  }

  if (attachments.muzzle === "suppressor") {
    cylZ(darkMetal, 0.022, 0.022, 0.17, 0, muzzle.position.y, muzzle.position.z - 0.08, 12);
    muzzle.position.z -= 0.17;
  } else if (attachments.muzzle === "compensator" || attachments.muzzle === "brake") {
    box(steel, 0.032, 0.028, 0.06, 0, muzzle.position.y, muzzle.position.z - 0.025);
    muzzle.position.z -= 0.055;
  }

  if (attachments.under === "foregrip" && def.cls !== "pistol") {
    box(poly, 0.026, 0.072, 0.034, 0, underY - 0.036, underZ, group, -0.22);
    leftGripPos.set(-0.008, underY - 0.048, underZ);
  } else if (attachments.under === "bipod" && def.cls !== "pistol") {
    for (const sx of [-0.024, 0.024]) {
      box(darkMetal, 0.012, 0.012, 0.15, sx, underY - 0.018, underZ - 0.06, group, 0.12);
    }
  } else if (attachments.under === "laser") {
    box(darkMetal, 0.026, 0.022, 0.055, 0.028, underY + 0.022, underZ);
    if (showLaser) {
      const lm = trackM(new THREE.MeshBasicMaterial({
        color: 0x22ff66, transparent: true, opacity: 0.42,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      laserBeam = new THREE.Mesh(trackG(new THREE.CylinderGeometry(0.0018, 0.0018, 6.0, 6)), lm);
      laserBeam.rotation.x = Math.PI / 2;
      laserBeam.position.set(0.028, underY + 0.022, underZ - 3.03);
      group.add(laserBeam);
    }
  }

  return {
    group,
    muzzle,
    eject,
    mag,
    bolt,
    pump,
    laserBeam,
    leftGripPos,
    rightGripPos,
    adsOffset: new THREE.Vector3(0, adsY, adsZ),
    hipOffset,
    dispose: () => {
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
    },
  };
}

interface Shell {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  rotV: THREE.Vector3;
  life: number;
}

export class ViewModel {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(56, 16 / 9, 0.02, 16);
  private root = new THREE.Group();
  private built: BuiltWeapon | null = null;
  private leftArm: THREE.Group;
  private rightArm: THREE.Group;
  private sleeveMat: THREE.MeshStandardMaterial;
  private plateProp: THREE.Mesh;
  private flashGroup: THREE.Group;
  private flashLight: THREE.PointLight;
  private flashLife = 0;
  private keyLight: THREE.DirectionalLight;
  private hemi: THREE.HemisphereLight;
  private shells: Shell[] = [];
  private shellGeo = new THREE.CylinderGeometry(0.0045, 0.0045, 0.022, 6);
  private shellMat = new THREE.MeshStandardMaterial({ color: 0xe5b84b, metalness: 0.9, roughness: 0.22 });

  // Procedural animation state
  private recoilZ = 0;
  private recoilPitch = 0;
  private recoilRoll = 0;
  private swayX = 0;
  private swayY = 0;
  private bobPhase = 0;
  private bobAmp = 0;
  private ads = 0;
  private sprintAmt = 0;
  private slideAmt = 0;
  private equipT = 1;
  private actionT = -1; // pump / bolt cycle
  private actionKind: "pump" | "bolt" | null = null;
  private inspectT = -1;
  private breathT = 0;
  private magBaseY = 0;
  private pumpBaseZ = 0;
  visible = false;

  constructor() {
    this.scene.add(this.camera);
    this.camera.add(this.root);

    this.hemi = new THREE.HemisphereLight(0xdcebff, 0x4b5244, 1.35);
    this.scene.add(this.hemi);
    this.keyLight = new THREE.DirectionalLight(0xfff2dc, 2.2);
    this.keyLight.position.set(1.5, 2.5, 1.8);
    this.scene.add(this.keyLight);
    const rim = new THREE.DirectionalLight(0x8ec5ff, 0.65);
    rim.position.set(-2, 0.8, -1.5);
    this.scene.add(rim);

    // Tactical gloved hands + sleeved forearms
    this.sleeveMat = new THREE.MeshStandardMaterial({ color: 0x4b5442, roughness: 0.9 });
    const gloveMat = new THREE.MeshStandardMaterial({ color: 0x202328, roughness: 0.72 });
    const knuckleMat = new THREE.MeshStandardMaterial({ color: 0x111316, roughness: 0.5, metalness: 0.3 });

    const makeArm = (isLeft: boolean) => {
      const g = new THREE.Group();
      const hand = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.052, 0.078), gloveMat);
      g.add(hand);
      const knuck = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.02, 0.024), knuckleMat);
      knuck.position.set(0, 0.018, -0.02);
      g.add(knuck);
      const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.048, 0.34, 10), this.sleeveMat);
      forearm.rotation.x = Math.PI / 2 - 0.18;
      forearm.rotation.z = isLeft ? -0.34 : 0.18;
      forearm.position.set(isLeft ? -0.065 : 0.038, -0.038, 0.19);
      g.add(forearm);
      return g;
    };
    this.leftArm = makeArm(true);
    this.rightArm = makeArm(false);
    this.root.add(this.leftArm, this.rightArm);

    // Ceramic armor plate prop (shown during plating animation)
    this.plateProp = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.22, 0.022),
      new THREE.MeshStandardMaterial({ color: 0x3b6fa8, roughness: 0.42, metalness: 0.55 })
    );
    this.plateProp.visible = false;
    this.camera.add(this.plateProp);

    // Crisp 3D cross-star muzzle flash
    this.flashGroup = new THREE.Group();
    const fm = new THREE.MeshBasicMaterial({
      color: 0xffe29a, transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    const p1 = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.045), fm);
    const p2 = new THREE.Mesh(new THREE.PlaneGeometry(0.045, 0.14), fm);
    const p3 = new THREE.Mesh(new THREE.PlaneGeometry(0.09, 0.09), fm);
    p3.rotation.z = Math.PI / 4;
    this.flashGroup.add(p1, p2, p3);
    this.flashGroup.visible = false;
    this.root.add(this.flashGroup);

    this.flashLight = new THREE.PointLight(0xffbe6b, 0, 3.5, 2);
    this.camera.add(this.flashLight);
  }

  setOperator(operatorId: string) {
    this.sleeveMat.color.setHex(getOperator(operatorId).suitColor);
  }

  setEnvironment(env: THREE.Texture | null, sunColor: THREE.Color, inBunker: boolean) {
    if (env && this.scene.environment !== env) {
      this.scene.environment = env;
      this.scene.environmentIntensity = 0.7;
    }
    this.keyLight.color.copy(sunColor);
    this.keyLight.intensity = inBunker ? 1.1 : 2.1;
    this.hemi.intensity = inBunker ? 0.8 : 1.3;
  }

  setWeapon(w: WeaponInstance | null) {
    if (this.built) {
      this.root.remove(this.built.group);
      this.built.dispose();
      this.built = null;
    }
    if (!w) {
      this.leftArm.visible = false;
      this.rightArm.visible = false;
      return;
    }
    this.built = buildWeaponMesh(w.defId, w.attachments, w.rarity, w.camo ?? "carbon", true);
    this.root.add(this.built.group);
    this.leftArm.visible = true;
    this.rightArm.visible = true;
    this.leftArm.position.copy(this.built.leftGripPos);
    this.rightArm.position.copy(this.built.rightGripPos);
    this.magBaseY = this.built.mag?.position.y ?? 0;
    this.pumpBaseZ = this.built.pump?.position.z ?? 0;
    this.equipT = 0;
    this.inspectT = -1;
    this.actionT = -1;
  }

  onFire(recoilStrength: number, suppressed: boolean, action?: "pump" | "bolt") {
    this.recoilZ = Math.min(0.11, this.recoilZ + 0.028 + recoilStrength * 0.015);
    this.recoilPitch = Math.min(0.24, this.recoilPitch + 0.032 + recoilStrength * 0.025);
    this.recoilRoll += (Math.random() - 0.5) * 0.04;
    this.inspectT = -1;
    if (this.built && !suppressed) {
      this.flashGroup.position.copy(this.built.muzzle.position);
      this.flashGroup.rotation.z = Math.random() * Math.PI;
      const sc = 0.75 + Math.random() * 0.65 + recoilStrength * 0.15;
      this.flashGroup.scale.setScalar(sc);
      this.flashGroup.visible = true;
      this.flashLife = 0.042;
      this.flashLight.position.set(0.15, -0.05, -0.7);
      this.flashLight.intensity = 6;
    }
    // Eject spinning brass casing
    if (this.built && this.shells.length < 14) {
      const m = new THREE.Mesh(this.shellGeo, this.shellMat);
      m.position.copy(this.root.position).add(this.built.eject.position);
      this.camera.add(m);
      this.shells.push({
        mesh: m,
        vel: new THREE.Vector3(1.1 + Math.random() * 0.6, 0.9 + Math.random() * 0.45, 0.35 + Math.random() * 0.3),
        rotV: new THREE.Vector3(Math.random() * 18, Math.random() * 18, Math.random() * 18),
        life: 0.55,
      });
    }
    if (action) {
      this.actionKind = action;
      this.actionT = 0;
    }
  }

  triggerInspect() {
    if (this.inspectT < 0 && this.ads < 0.2) this.inspectT = 0;
  }

  resize(aspect: number) {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  update(
    dt: number,
    opts: {
      adsAmt: number;
      hideForScope: boolean;
      moveSpeed: number;
      grounded: boolean;
      sprinting: boolean;
      sliding: boolean;
      lookDX: number;
      lookDY: number;
      reloadProgress: number; // -1 if not reloading, else 0..1
      healKind: "" | "plate" | "bandage" | "medkit";
      healProgress: number;
      holdingBreath: boolean;
    }
  ) {
    this.breathT += dt;
    this.ads = opts.adsAmt;
    this.recoilZ = damp(this.recoilZ, 0, 14, dt);
    this.recoilPitch = damp(this.recoilPitch, 0, 13, dt);
    this.recoilRoll = damp(this.recoilRoll, 0, 12, dt);
    this.swayX = damp(this.swayX, clamp(-opts.lookDX * 0.0009, -0.045, 0.045), 11, dt);
    this.swayY = damp(this.swayY, clamp(-opts.lookDY * 0.0009, -0.038, 0.038), 11, dt);
    this.sprintAmt = damp(this.sprintAmt, opts.sprinting && this.ads < 0.2 && opts.reloadProgress < 0 ? 1 : 0, 10, dt);
    this.slideAmt = damp(this.slideAmt, opts.sliding ? 1 : 0, 12, dt);
    this.equipT = Math.min(1, this.equipT + dt * 3.6);

    const targetBob = opts.grounded && !opts.sliding ? clamp(opts.moveSpeed / 6.5, 0, 1.15) : 0;
    this.bobAmp = damp(this.bobAmp, targetBob * (1 - this.ads * 0.85), 9, dt);
    this.bobPhase += dt * (4.2 + opts.moveSpeed * 1.45);

    if (this.flashLife > 0) {
      this.flashLife -= dt;
      if (this.flashLife <= 0) {
        this.flashGroup.visible = false;
        this.flashLight.intensity = 0;
      } else {
        this.flashLight.intensity *= 0.72;
      }
    }

    // Update brass shells
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const s = this.shells[i];
      s.life -= dt;
      s.vel.y -= 7.5 * dt;
      s.mesh.position.addScaledVector(s.vel, dt);
      s.mesh.rotation.x += s.rotV.x * dt;
      s.mesh.rotation.y += s.rotV.y * dt;
      s.mesh.rotation.z += s.rotV.z * dt;
      if (s.life <= 0) {
        this.camera.remove(s.mesh);
        this.shells.splice(i, 1);
      }
    }

    // Armor plate slide-in animation
    if (opts.healKind === "plate") {
      this.plateProp.visible = true;
      const p = opts.healProgress;
      const y = p < 0.5 ? lerp(-0.42, -0.1, p * 2) : lerp(-0.1, -0.34, (p - 0.5) * 2);
      this.plateProp.position.set(-0.04, y, -0.34);
      this.plateProp.rotation.set(0.35, 0.25, -0.12);
    } else {
      this.plateProp.visible = false;
    }

    if (!this.built) return;
    this.root.visible = !opts.hideForScope;
    if (this.built.laserBeam) this.built.laserBeam.visible = !opts.sprinting && opts.reloadProgress < 0;

    const pos = new THREE.Vector3().lerpVectors(this.built.hipOffset, this.built.adsOffset, this.ads);
    const breathScale = (1 - this.ads * (opts.holdingBreath ? 0.96 : 0.65));
    pos.x += Math.cos(this.bobPhase) * 0.01 * this.bobAmp + this.swayX * 0.35 + Math.sin(this.breathT * 1.6) * 0.002 * breathScale;
    pos.y += -Math.abs(Math.sin(this.bobPhase)) * 0.011 * this.bobAmp + this.swayY * 0.3 + Math.cos(this.breathT * 2.1) * 0.002 * breathScale;
    pos.z += this.recoilZ * (1 - this.ads * 0.3);

    let rx = this.recoilPitch * (1 - this.ads * 0.45) + this.swayY * 0.6;
    let ry = this.swayX * 0.7;
    let rz = this.recoilRoll;

    // Tactical sprint (angled briskly across chest/up)
    rx += this.sprintAmt * 0.42;
    ry += this.sprintAmt * 0.36;
    rz += this.sprintAmt * 0.22;
    pos.x -= this.sprintAmt * 0.04;
    pos.y += this.sprintAmt * 0.015;

    // Slide cant
    rz -= this.slideAmt * 0.42;
    pos.y -= this.slideAmt * 0.04;

    // Lower gun while plating/healing
    if (opts.healKind) {
      pos.y -= 0.16;
      rx -= 0.45;
    }

    // Reset articulated parts
    this.leftArm.position.copy(this.built.leftGripPos);
    this.rightArm.position.copy(this.built.rightGripPos);
    if (this.built.mag) this.built.mag.position.y = this.magBaseY;
    if (this.built.pump) this.built.pump.position.z = this.pumpBaseZ;

    // Reload 3-stage animation (tilt, pull mag out, slam new mag in, rack)
    if (opts.reloadProgress >= 0) {
      const t = opts.reloadProgress;
      const tilt = Math.sin(Math.min(1, t * 1.08) * Math.PI);
      rx += tilt * 0.36;
      rz += tilt * 0.52;
      pos.y -= tilt * 0.03;
      const magDrop = t < 0.35 ? t / 0.35 : t < 0.55 ? 1 : t < 0.78 ? 1 - (t - 0.55) / 0.23 : 0;
      if (this.built.mag) {
        this.built.mag.position.y = this.magBaseY - magDrop * 0.22;
        this.leftArm.position.set(
          lerp(this.built.leftGripPos.x, 0, Math.min(1, magDrop * 1.4)),
          this.magBaseY - 0.08 - magDrop * 0.2,
          lerp(this.built.leftGripPos.z, this.built.mag.position.z, Math.min(1, magDrop * 1.4))
        );
      }
      if (t > 0.78 && t < 0.96) {
        const rack = Math.sin(((t - 0.78) / 0.18) * Math.PI);
        pos.z += rack * 0.025;
        this.leftArm.position.set(-0.02, 0.04, -0.02 + rack * 0.07);
      }
    } else if (this.actionT >= 0) {
      // Shotgun pump or sniper bolt cycle
      this.actionT += dt * (this.actionKind === "pump" ? 2.6 : 1.7);
      if (this.actionT >= 1) {
        this.actionT = -1;
      } else {
        const s = Math.sin(this.actionT * Math.PI);
        if (this.actionKind === "pump" && this.built.pump) {
          this.built.pump.position.z = this.pumpBaseZ + s * 0.09;
          this.leftArm.position.z = this.built.leftGripPos.z + s * 0.09;
          rx += s * 0.12;
        } else if (this.actionKind === "bolt") {
          rz += s * 0.28;
          this.rightArm.position.set(0.06, 0.03, 0.03 + s * 0.06);
        }
      }
    } else if (this.inspectT >= 0) {
      this.inspectT += dt * 0.45;
      if (this.inspectT >= 1 || this.ads > 0.1) {
        this.inspectT = -1;
      } else {
        const s = Math.sin(this.inspectT * Math.PI);
        ry += s * 0.85;
        rz += Math.sin(this.inspectT * Math.PI * 2) * 0.35;
        pos.x -= s * 0.1;
        pos.y += s * 0.03;
      }
    }

    // Equip draw
    const eq = 1 - this.equipT;
    pos.y -= eq * eq * 0.22;
    rx -= eq * eq * 0.65;

    this.root.position.copy(pos);
    this.root.rotation.set(rx, ry, rz, "YXZ");
  }

  render(renderer: THREE.WebGLRenderer) {
    if (!this.visible) return;
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
  }
}
