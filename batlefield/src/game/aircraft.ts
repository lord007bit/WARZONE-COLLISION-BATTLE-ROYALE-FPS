// ============================================================
// AIRCRAFT — the hero C-130 and its escorts (Phase 5D)
// ============================================================
//
// The insertion used to be a stub: a fuselage cylinder with two boxes for wings,
// built inline in `game.ts`. This module replaces it with a real aircraft and,
// more importantly, with a **draw-call budget**:
//
//   • every hull part is merged per material, so the whole airframe is 3 draws;
//   • the four propellers are ONE instanced mesh (16 blades), spun in the vertex
//     pipeline by an instance matrix update rather than 16 scene nodes;
//   • the two escorts are two merged groups sharing the hero's materials, so they
//     cost 2 draws each and not a second copy of the airframe;
//   • nav lights are a single emissive mesh with vertex colours.
//
// Total: 9 draws for the formation, which is what §5D's budget allows. The
// insertion runs before combat, so the rest of the frame is nearly empty.
//
// The geometry is procedural and deterministic — no glTF, no network — because
// the ship has to look right offline and in the soak test.

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** Materials the airframe is built from, in merge order. */
type HullMaterial = "skin" | "dark" | "glass";

export interface AircraftDispose {
  (): void;
}

const PROP_BLADES = 4;
const ENGINES: readonly [number, number, number][] = [
  [-8.6, -1.1, 2.4],
  [-4.4, -1.1, 2.4],
  [4.4, -1.1, 2.4],
  [8.6, -1.1, 2.4],
];

/** Builds a merged hull from a list of parts, one draw per material. */
function mergeParts(parts: { geo: THREE.BufferGeometry; mat: HullMaterial }[]): {
  skin?: THREE.BufferGeometry;
  dark?: THREE.BufferGeometry;
  glass?: THREE.BufferGeometry;
} {
  const byMat: Record<HullMaterial, THREE.BufferGeometry[]> = { skin: [], dark: [], glass: [] };
  for (const part of parts) byMat[part.mat].push(part.geo);
  const out: { skin?: THREE.BufferGeometry; dark?: THREE.BufferGeometry; glass?: THREE.BufferGeometry } = {};
  for (const key of ["skin", "dark", "glass"] as const) {
    const list = byMat[key];
    if (list.length === 0) continue;
    const merged = mergeGeometries(list, false);
    out[key] = merged ?? list[0];
    // The sources are no longer needed once merged.
    for (const geo of list) {
      if (geo !== out[key]) geo.dispose();
    }
  }
  return out;
}

function box(w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) {
  const geo = new THREE.BoxGeometry(w, h, d);
  if (rx || ry || rz) geo.rotateX(rx), geo.rotateY(ry), geo.rotateZ(rz);
  geo.translate(x, y, z);
  return geo;
}

function cyl(rt: number, rb: number, h: number, seg: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) {
  const geo = new THREE.CylinderGeometry(rt, rb, h, seg);
  if (rx || ry || rz) geo.rotateX(rx), geo.rotateY(ry), geo.rotateZ(rz);
  geo.translate(x, y, z);
  return geo;
}

/**
 * A C-130-shaped airframe, nose toward +Z.
 *
 * Proportions are deliberately chunky: the player watches this thing from thirty
 * metres and from inside its tail, and a slender airliner reads as a grey tube
 * at both distances.
 */
export class Aircraft {
  readonly group = new THREE.Group();
  /** Two wingmen, already parented into `group` so they move with the flight. */
  readonly escorts: THREE.Group[] = [];
  private props: THREE.InstancedMesh;
  private propAngle = 0;
  private readonly blades: THREE.Matrix4[] = [];
  private readonly disposables: (THREE.BufferGeometry | THREE.Material | THREE.Texture)[] = [];

  constructor(quality: "low" | "medium" | "high" = "high") {
    const skin = new THREE.MeshStandardMaterial({ color: 0x6b7263, roughness: 0.62, metalness: 0.28 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x2c3034, roughness: 0.72, metalness: 0.42 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x1b2a33, roughness: 0.18, metalness: 0.7 });
    this.disposables.push(skin, dark, glass);

    const parts: { geo: THREE.BufferGeometry; mat: HullMaterial }[] = [];
    // ---- fuselage: a lathe-ish stub with a tapering tail section ----
    parts.push({ geo: cyl(2.4, 2.1, 19, 12, 0, 0, -1.5, Math.PI / 2), mat: "skin" });
    parts.push({ geo: cyl(2.1, 1.1, 5.5, 12, 0, 0.35, -13.5, Math.PI / 2), mat: "skin" });
    // Nose fairing, flattened so it is a C-130 and not a dart.
    parts.push({ geo: cyl(1.9, 2.4, 2.6, 12, 0, -0.05, 9.0, Math.PI / 2), mat: "skin" });
    parts.push({ geo: box(2.6, 1.0, 2.0, 0, 1.1, 8.6), mat: "skin" });
    // Cockpit glass, split so the merge keeps it as one strip.
    parts.push({ geo: box(2.2, 0.7, 0.35, 0, 0.75, 10.05, -0.22), mat: "glass" });
    // ---- wing box and wings ----
    parts.push({ geo: box(8.4, 1.2, 3.2, 0, 0.55, 1.0), mat: "skin" });
    parts.push({ geo: box(30, 0.5, 4.6, 0, 1.05, 0.6), mat: "skin" });
    parts.push({ geo: box(30, 0.18, 0.9, 0, 1.3, 2.6), mat: "dark" });
    // ---- tail: fin, horizontal stab, ramp ----
    parts.push({ geo: box(0.7, 5.4, 3.4, 0, 3.6, -15.2, -0.18), mat: "skin" });
    parts.push({ geo: box(9.6, 0.45, 2.6, 0, 2.0, -15.4), mat: "skin" });
    // The ramp is down: a slab angled past the tail, which is the shot the whole
    // sequence is built around.
    parts.push({ geo: box(3.6, 0.32, 6.4, 0, -1.5, -19.6, 0.24), mat: "dark" });
    // Cargo bay floor so the ramp reads as an opening rather than a flap.
    parts.push({ geo: box(3.4, 0.2, 6.0, 0, -1.2, -9.5), mat: "dark" });
    // ---- nacelles ----
    for (const [x, y, z] of ENGINES) {
      parts.push({ geo: cyl(0.95, 0.8, 3.6, 10, x, y, z, Math.PI / 2), mat: "dark" });
      parts.push({ geo: cyl(0.55, 0.55, 0.5, 8, x, y, z + 2.1, Math.PI / 2), mat: "dark" });
    }
    // ---- gear pods (the wheels are up; the sponsons are what you see) ----
    parts.push({ geo: box(1.4, 0.9, 4.2, -3.6, -2.1, -1.0), mat: "dark" });
    parts.push({ geo: box(1.4, 0.9, 4.2, 3.6, -2.1, -1.0), mat: "dark" });

    const merged = mergeParts(parts);
    const mats: Record<HullMaterial, THREE.Material> = { skin, dark, glass };
    for (const key of ["skin", "dark", "glass"] as const) {
      const geo = merged[key];
      if (!geo) continue;
      const mesh = new THREE.Mesh(geo, mats[key]);
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.disposables.push(geo);
    }

    // ---- propellers: one instanced mesh, 4 blades × 4 engines ----
    const bladeGeo = new THREE.BoxGeometry(0.16, 2.1, 0.1);
    // Blades radiate from the hub: translate then rotate, once, into the base
    // geometry. The instance matrices then only spin the whole disc.
    bladeGeo.translate(0, 1.05, 0);
    this.disposables.push(bladeGeo);
    const propMat = new THREE.MeshStandardMaterial({
      color: 0x1d2124,
      roughness: 0.5,
      metalness: 0.6,
      transparent: true,
      opacity: 0.92,
    });
    this.disposables.push(propMat);
    const count = ENGINES.length * PROP_BLADES;
    this.props = new THREE.InstancedMesh(bladeGeo, propMat, count);
    this.props.frustumCulled = false;
    this.props.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.props);

    // ---- nav lights: one emissive mesh, distinct part so it can blink ----
    const lightGeo = mergeGeometries([
      new THREE.SphereGeometry(0.16, 6, 5).translate(-15.1, 0.9, 0.4),
      new THREE.SphereGeometry(0.16, 6, 5).translate(15.1, 0.9, 0.4),
      new THREE.SphereGeometry(0.14, 6, 5).translate(0, 4.9, -16.4),
    ], false);
    if (lightGeo) {
      this.disposables.push(lightGeo);
      const lightMat = new THREE.MeshBasicMaterial({ color: 0xff5a4a });
      this.disposables.push(lightMat);
      const lights = new THREE.Mesh(lightGeo, lightMat);
      lights.frustumCulled = false;
      this.group.add(lights);
    }

    this.buildEscorts(skin, dark, quality);
    this.writeProps(0);
  }

  /**
   * Two wingmen, far enough back to read as a formation and cheap enough to
   * budget: a single merged mesh each, sharing the hero's materials.
   */
  private buildEscorts(skin: THREE.Material, dark: THREE.Material, quality: "low" | "medium" | "high") {
    if (quality === "low") return; // one aircraft on the low tier, by design
    const offsets: [number, number, number][] =
      quality === "high"
        ? [[-86, 26, -150], [92, 38, -210]]
        : [[-96, 30, -160]];
    for (const [ox, oy, oz] of offsets) {
      const geo = mergeGeometries([
        cyl(2.0, 1.8, 15, 9, 0, 0, 0, Math.PI / 2),
        box(24, 0.4, 3.6, 0, 0.9, 0.4),
        box(0.5, 4.2, 2.6, 0, 3.0, -8.4, -0.18),
        box(7.6, 0.35, 2.0, 0, 1.7, -8.6),
        cyl(0.8, 0.7, 2.8, 8, -6.6, -0.9, 1.2, Math.PI / 2),
        cyl(0.8, 0.7, 2.8, 8, 6.6, -0.9, 1.2, Math.PI / 2),
      ], false);
      if (!geo) continue;
      const escort = new THREE.Group();
      const hull = new THREE.Mesh(geo, skin);
      const trimMat = dark;
      const trim = new THREE.Mesh(new THREE.BoxGeometry(24, 0.16, 0.8), trimMat);
      trim.position.set(0, 1.15, 1.6);
      hull.frustumCulled = false;
      trim.frustumCulled = false;
      escort.add(hull, trim);
      escort.position.set(ox, oy, oz);
      this.group.add(escort);
      this.escorts.push(escort);
      this.disposables.push(geo, trim.geometry);
    }
  }

  /** Writes the four blade instances for every engine at the given spin angle. */
  private writeProps(angle: number) {
    const m = new THREE.Matrix4();
    let i = 0;
    for (const [x, y, z] of ENGINES) {
      for (let b = 0; b < PROP_BLADES; b += 1) {
        m.makeRotationZ(angle + (b * Math.PI * 2) / PROP_BLADES);
        m.setPosition(x, y, z + 2.35);
        this.props.setMatrixAt(i, m);
        i += 1;
      }
    }
    this.props.instanceMatrix.needsUpdate = true;
  }

  /**
   * Spins the props and pulses the formation.
   *
   * `rpm` is 0..1 so a montage or a stalled engine has somewhere to go. The props
   * are only half visible at speed — that is what makes the spin read as motion
   * rather than four sticks rotating.
   */
  update(dt: number, rpm = 1) {
    const speed = Number.isFinite(rpm) ? Math.max(0, Math.min(1, rpm)) : 0;
    this.propAngle += dt * (6 + speed * 46);
    if (this.propAngle > Math.PI * 2) this.propAngle -= Math.PI * 2;
    this.writeProps(this.propAngle);
    // Wingmen bob independently so the formation is not a rigid picture.
    for (let i = 0; i < this.escorts.length; i += 1) {
      const e = this.escorts[i];
      const base = e.userData.baseY as number | undefined;
      if (base === undefined) e.userData.baseY = e.position.y;
      const b = (e.userData.baseY as number) ?? e.position.y;
      e.position.y = b + Math.sin(this.propAngle * 0.7 + i * 1.7) * 1.6;
    }
  }

  /** Places the formation on the flight path (nose toward `heading`). */
  place(x: number, y: number, z: number, headingRad: number) {
    this.group.position.set(x, y, z);
    this.group.rotation.set(0, headingRad, 0);
  }

  setVisible(visible: boolean) {
    this.group.visible = visible;
  }

  dispose() {
    this.group.removeFromParent();
    this.props.dispose();
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
    this.escorts.length = 0;
  }
}
