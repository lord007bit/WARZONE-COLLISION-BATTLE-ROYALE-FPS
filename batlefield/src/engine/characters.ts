// ============================================================
// CHARACTERS — Articulated 3D Tactical Operator / Soldier Rig
// Shared by AI bots, remote human players, and 3P skydiving
// ============================================================
import * as THREE from "three";
import { clamp, damp } from "./math";

// Shared cached geometries (zero per-bot geometry bloat)
const G = {
  torso: new THREE.BoxGeometry(0.44, 0.56, 0.24),
  vest: new THREE.BoxGeometry(0.48, 0.4, 0.3),
  pouch: new THREE.BoxGeometry(0.09, 0.13, 0.06),
  pack: new THREE.BoxGeometry(0.32, 0.42, 0.16),
  belt: new THREE.BoxGeometry(0.46, 0.09, 0.27),
  head: new THREE.BoxGeometry(0.22, 0.24, 0.23),
  helmet: new THREE.BoxGeometry(0.27, 0.15, 0.29),
  visor: new THREE.BoxGeometry(0.22, 0.075, 0.05),
  nvg: new THREE.BoxGeometry(0.11, 0.055, 0.07),
  leg: (() => { const g = new THREE.BoxGeometry(0.17, 0.78, 0.19); g.translate(0, -0.39, 0); return g; })(),
  knee: new THREE.BoxGeometry(0.15, 0.12, 0.05),
  arm: (() => { const g = new THREE.BoxGeometry(0.12, 0.5, 0.12); g.translate(0, -0.22, 0); return g; })(),
  gunBody: new THREE.BoxGeometry(0.065, 0.11, 0.68),
  gunBarrel: new THREE.BoxGeometry(0.03, 0.03, 0.28),
  gunMag: new THREE.BoxGeometry(0.04, 0.16, 0.07),
  band: new THREE.BoxGeometry(0.14, 0.08, 0.14),
  chuteCell: new THREE.BoxGeometry(0.95, 0.26, 1.9),
  line: new THREE.CylinderGeometry(0.012, 0.012, 3.6, 4),
};

const M_DARK = new THREE.MeshStandardMaterial({ color: 0x1e2228, roughness: 0.72, metalness: 0.25 });
const M_SKIN = new THREE.MeshStandardMaterial({ color: 0x2c2f33, roughness: 0.85 }); // tactical balaclava
const M_VISOR = new THREE.MeshStandardMaterial({ color: 0x1c3144, roughness: 0.18, metalness: 0.75 });
const M_GUN = new THREE.MeshStandardMaterial({ color: 0x23272c, roughness: 0.42, metalness: 0.72 });
const M_LINE = new THREE.MeshBasicMaterial({ color: 0x222222 });

const matCache = new Map<number, THREE.MeshStandardMaterial>();
function cachedMat(hex: number, rough = 0.88): THREE.MeshStandardMaterial {
  let m = matCache.get(hex);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color: hex, roughness: rough, metalness: 0.08 });
    matCache.set(hex, m);
  }
  return m;
}

export interface SoldierRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  headGroup: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  armL: THREE.Mesh;
  armR: THREE.Mesh;
  gun: THREE.Group;
  chute: THREE.Group;
  crouchAmt: number;
  walkPhase: number;
}

export function createSoldierRig(opts: {
  suitColor: number;
  vestColor: number;
  helmetColor: number;
  role: "enemy" | "ally" | "human" | "self";
}): SoldierRig {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const suit = cachedMat(opts.suitColor, 0.9);
  const vest = cachedMat(opts.vestColor, 0.78);
  const helm = cachedMat(opts.helmetColor, 0.65);

  const torso = new THREE.Mesh(G.torso, suit);
  torso.position.y = 1.08;
  torso.castShadow = true;
  bodyPivot.add(torso);

  const plate = new THREE.Mesh(G.vest, vest);
  plate.position.y = 1.1;
  plate.castShadow = true;
  bodyPivot.add(plate);

  for (const px of [-0.13, 0, 0.13]) {
    const pouch = new THREE.Mesh(G.pouch, M_DARK);
    pouch.position.set(px, 1.02, -0.17);
    bodyPivot.add(pouch);
  }

  const belt = new THREE.Mesh(G.belt, M_DARK);
  belt.position.y = 0.8;
  bodyPivot.add(belt);

  const pack = new THREE.Mesh(G.pack, vest);
  pack.position.set(0, 1.12, 0.2);
  bodyPivot.add(pack);

  // Head + FAST helmet + tactical goggles + NVG
  const headGroup = new THREE.Group();
  headGroup.position.y = 1.5;
  const head = new THREE.Mesh(G.head, M_SKIN);
  headGroup.add(head);
  const helmet = new THREE.Mesh(G.helmet, helm);
  helmet.position.y = 0.08;
  helmet.castShadow = true;
  headGroup.add(helmet);
  const visor = new THREE.Mesh(G.visor, M_VISOR);
  visor.position.set(0, 0.02, -0.12);
  headGroup.add(visor);
  const nvg = new THREE.Mesh(G.nvg, M_DARK);
  nvg.position.set(0, 0.11, -0.16);
  headGroup.add(nvg);
  bodyPivot.add(headGroup);

  // Legs with kneepads
  const mkLeg = (x: number) => {
    const lg = new THREE.Group();
    lg.position.set(x, 0.78, 0);
    const m = new THREE.Mesh(G.leg, suit);
    m.castShadow = true;
    lg.add(m);
    const kn = new THREE.Mesh(G.knee, M_DARK);
    kn.position.set(0, -0.38, -0.1);
    lg.add(kn);
    bodyPivot.add(lg);
    return lg;
  };
  const legL = mkLeg(-0.125);
  const legR = mkLeg(0.125);

  // Arms
  const armL = new THREE.Mesh(G.arm, suit);
  armL.position.set(-0.28, 1.28, 0);
  armL.rotation.set(1.25, 0, 0.22);
  bodyPivot.add(armL);

  const armR = new THREE.Mesh(G.arm, suit);
  armR.position.set(0.28, 1.28, 0);
  armR.rotation.set(1.32, 0, -0.15);
  bodyPivot.add(armR);

  // Subtle shoulder IFF band (emerald for squad, cyan for real human opponent, muted for AI enemy)
  if (opts.role === "ally" || opts.role === "human") {
    const col = opts.role === "ally" ? 0x22c55e : 0x38bdf8;
    const bm = new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.9 });
    const b = new THREE.Mesh(G.band, bm);
    b.position.set(0, -0.06, 0);
    armL.add(b);
  }

  // Rifle (facing -Z)
  const gun = new THREE.Group();
  gun.position.set(0.1, 1.18, -0.36);
  gun.add(new THREE.Mesh(G.gunBody, M_GUN));
  const brl = new THREE.Mesh(G.gunBarrel, M_GUN);
  brl.position.set(0, 0.02, -0.44);
  gun.add(brl);
  const mg = new THREE.Mesh(G.gunMag, M_DARK);
  mg.position.set(0, -0.11, -0.06);
  gun.add(mg);
  bodyPivot.add(gun);

  // Curved 5-cell tactical parafoil parachute canopy!
  const chute = new THREE.Group();
  const cMatA = cachedMat(opts.role === "ally" || opts.role === "self" ? 0x2e4a38 : 0x3a3f45, 0.85);
  const cMatB = cachedMat(opts.role === "self" ? 0xd99b1e : opts.role === "ally" ? 0x22c55e : 0xb83b2a, 0.85);
  for (let i = -2; i <= 2; i++) {
    const cell = new THREE.Mesh(G.chuteCell, Math.abs(i) === 1 ? cMatB : cMatA);
    const ang = i * 0.22;
    cell.position.set(Math.sin(ang) * 4.2, 4.6 - (1 - Math.cos(ang)) * 1.9, 0);
    cell.rotation.z = -ang;
    chute.add(cell);
  }
  for (const [lx, lz] of [[-1.6, -0.6], [1.6, -0.6], [-1.6, 0.6], [1.6, 0.6]] as const) {
    const ln = new THREE.Mesh(G.line, M_LINE);
    ln.position.set(lx * 0.52, 2.85, lz * 0.5);
    ln.rotation.z = lx > 0 ? -0.38 : 0.38;
    chute.add(ln);
  }
  chute.visible = false;
  root.add(chute);

  return { root, bodyPivot, headGroup, legL, legR, armL, armR, gun, chute, crouchAmt: 0, walkPhase: 0 };
}

export function animateSoldierRig(
  rig: SoldierRig,
  dt: number,
  state: {
    pos: THREE.Vector3;
    yaw: number;
    speed: number;
    crouched: boolean;
    chute: "off" | "freefall" | "chute";
    downed: boolean;
    dead: boolean;
    pitch?: number;
  }
) {
  rig.root.position.copy(state.pos);
  rig.root.rotation.set(0, state.yaw, 0);
  rig.chute.visible = state.chute === "chute" && !state.dead;

  if (state.dead) {
    rig.bodyPivot.rotation.set(-Math.PI * 0.48, 0, 0.22);
    rig.bodyPivot.position.set(0, 0.16, 0);
    rig.gun.visible = false;
    return;
  }
  if (state.downed) {
    rig.bodyPivot.rotation.set(Math.PI * 0.38, 0, 0);
    rig.bodyPivot.position.set(0, 0.28, 0);
    rig.gun.visible = false;
    return;
  }
  rig.gun.visible = state.chute === "off";

  if (state.chute === "freefall") {
    rig.bodyPivot.rotation.set(-1.32, 0, 0);
    rig.bodyPivot.position.set(0, 0.9, 0);
    rig.armL.rotation.set(0, 0, -1.2);
    rig.armR.rotation.set(0, 0, 1.2);
    rig.legL.rotation.set(-0.35, 0, -0.25);
    rig.legR.rotation.set(-0.35, 0, 0.25);
    return;
  }

  if (state.chute === "chute") {
    rig.bodyPivot.rotation.set(-0.12, 0, 0);
    rig.bodyPivot.position.set(0, 0.1, 0);
    rig.armL.rotation.set(2.7, 0, -0.25);
    rig.armR.rotation.set(2.7, 0, 0.25);
    rig.legL.rotation.set(0.2, 0, 0);
    rig.legR.rotation.set(-0.1, 0, 0);
    return;
  }

  rig.crouchAmt = damp(rig.crouchAmt, state.crouched ? 1 : 0, 10, dt);
  rig.bodyPivot.position.set(0, -rig.crouchAmt * 0.34, 0);
  rig.bodyPivot.rotation.set(-rig.crouchAmt * 0.16, 0, 0);

  if (state.speed > 0.25) {
    rig.walkPhase += dt * (3.5 + state.speed * 1.65);
  }
  const amp = clamp(state.speed / 5.8, 0, 1) * (state.crouched ? 0.35 : 0.62);
  const sw = Math.sin(rig.walkPhase) * amp;
  rig.legL.rotation.set(sw + rig.crouchAmt * 0.45, 0, 0);
  rig.legR.rotation.set(-sw + rig.crouchAmt * 0.45, 0, 0);
  rig.armL.rotation.set(1.25, 0, 0.22);
  rig.armR.rotation.set(1.32, 0, -0.15);
  rig.headGroup.rotation.x = clamp(state.pitch ?? 0, -0.5, 0.5);
}
