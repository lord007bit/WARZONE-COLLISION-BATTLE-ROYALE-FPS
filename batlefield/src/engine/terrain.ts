// ============================================================
// KESTREL ISLAND — Heightfield, POIs, Roads, Vertex-Colored
// Micro-Detail Terrain Mesh & Shaded-Relief Tactical Map
// ============================================================
import * as THREE from "three";
import { clamp, fbm2, lerp, ridged2, smooth01, smoothstep } from "./math";
import { MaterialLibrary } from "./textures";

export const MAP_SIZE = 1400;
export const HALF_MAP = MAP_SIZE / 2;
export const ISLAND_R = 600;
export const WATER_Y = 0;

export interface POI {
  id: string;
  name: string;
  tag: string;
  x: number;
  z: number;
  radius: number;
  tier: 1 | 2 | 3;
}

export const POIS: POI[] = [
  { id: "downtown", name: "APEX DOWNTOWN", tag: "URBAN", x: -165, z: -85, radius: 120, tier: 3 },
  { id: "industrial", name: "IRONWORKS PORT", tag: "INDUSTRIAL", x: 245, z: -55, radius: 115, tier: 2 },
  { id: "military", name: "FORT VANGUARD", tag: "MILITARY", x: -245, z: 235, radius: 115, tier: 3 },
  { id: "bunker07", name: "BUNKER 07", tag: "UNDERGROUND", x: -245, z: 120, radius: 42, tier: 3 },
  { id: "silo04", name: "SILO 04", tag: "UNDERGROUND", x: 35, z: -135, radius: 38, tier: 3 },
  { id: "residential", name: "OAKRIDGE ESTATES", tag: "RESIDENTIAL", x: 15, z: 245, radius: 105, tier: 2 },
  { id: "airport", name: "KESTREL AIRFIELD", tag: "AIRPORT", x: 295, z: 225, radius: 140, tier: 3 },
  { id: "forest", name: "BLACKPINE FOREST", tag: "FOREST", x: -20, z: -315, radius: 130, tier: 1 },
  { id: "peak", name: "OVERWATCH PEAK", tag: "HIGH GROUND", x: 255, z: -295, radius: 85, tier: 3 },
  { id: "radar", name: "AEGIS RADAR", tag: "HIGH GROUND", x: -340, z: -265, radius: 75, tier: 2 },
  { id: "lighthouse", name: "LIGHTHOUSE POINT", tag: "COASTAL", x: -455, z: 35, radius: 65, tier: 2 },
  { id: "cove", name: "SUNSET COVE", tag: "COASTAL", x: 20, z: 430, radius: 70, tier: 1 },
  { id: "citadel", name: "CENTRAL RIDGE", tag: "HIGH GROUND", x: 30, z: 35, radius: 60, tier: 2 },
];

export interface FlatPad {
  id: string;
  cx: number;
  cz: number;
  hw: number;
  hd: number;
  h: number;
  feather: number;
  paved: boolean;
}

export const FLAT_PADS: FlatPad[] = [
  { id: "downtown", cx: -165, cz: -85, hw: 108, hd: 100, h: 6.5, feather: 42, paved: true },
  { id: "industrial", cx: 245, cz: -55, hw: 112, hd: 88, h: 4.2, feather: 40, paved: true },
  { id: "military", cx: -245, cz: 235, hw: 106, hd: 90, h: 7.5, feather: 42, paved: true },
  { id: "bunker07", cx: -245, cz: 120, hw: 34, hd: 28, h: 7.5, feather: 24, paved: false },
  { id: "silo04", cx: 35, cz: -135, hw: 32, hd: 24, h: 8.5, feather: 26, paved: false },
  { id: "residential", cx: 15, cz: 245, hw: 98, hd: 78, h: 6.0, feather: 38, paved: false },
  { id: "airport", cx: 295, cz: 225, hw: 152, hd: 92, h: 5.0, feather: 42, paved: true },
  { id: "radar", cx: -340, cz: -265, hw: 44, hd: 40, h: 28.0, feather: 58, paved: true },
  { id: "peak", cx: 255, cz: -295, hw: 32, hd: 28, h: 44.0, feather: 68, paved: false },
  { id: "lighthouse", cx: -455, cz: 35, hw: 32, hd: 30, h: 8.5, feather: 30, paved: false },
  { id: "citadel", cx: 30, cz: 35, hw: 28, hd: 24, h: 17.0, feather: 44, paved: false },
];

export interface BunkerCutout {
  id: string;
  cx: number;
  cz: number;
  hw: number;
  hd: number;
  surfaceY: number;
  floorY: number;
  rampLen: number;
  rampHalfW: number;
}

// Both bunkers sit safely above WATER_Y (0) so ocean never clips inside!
export const BUNKERS: BunkerCutout[] = [
  { id: "bunker07", cx: -245, cz: 120, hw: 18, hd: 12, surfaceY: 7.5, floorY: 1.8, rampLen: 16, rampHalfW: 3.4 },
  { id: "silo04", cx: 35, cz: -135, hw: 15, hd: 10, surfaceY: 8.5, floorY: 2.6, rampLen: 15, rampHalfW: 3.2 },
];

export interface RoadSeg {
  pts: [number, number][];
  width: number;
  dirt?: boolean;
}

export const ROADS: RoadSeg[] = [
  // Main east-west highway: Lighthouse -> Downtown -> Central -> Industrial
  { pts: [[-425, 35], [-330, -25], [-265, -85], [-60, -85], [40, -65], [140, -55], [245, -55]], width: 11 },
  // West spine: Radar -> Downtown -> Bunker -> Military
  { pts: [[-340, -230], [-255, -175], [-165, -175], [-165, 10], [-185, 120], [-185, 225]], width: 10 },
  // South highway: Military -> Residential -> Airport
  { pts: [[-145, 240], [-75, 245], [110, 245], [160, 225], [200, 165]], width: 11 },
  // East spine: Industrial -> Airport
  { pts: [[245, 25], [260, 95], [265, 145]], width: 10 },
  // North ring: Radar -> Forest -> Overwatch Peak -> Industrial
  { pts: [[-305, -265], [-170, -295], [-20, -275], [125, -250], [200, -175], [230, -135]], width: 9 },
  // Central connector: Residential -> Central Ridge -> Silo 04 -> Forest
  { pts: [[15, 168], [10, 105], [-30, 35], [-20, -65], [-15, -155], [-20, -275]], width: 9 },
  // Coastal road: Military -> Lighthouse
  { pts: [[-340, 200], [-405, 130], [-435, 60]], width: 8.5, dirt: true },
  // South beach spur: Residential -> Sunset Cove
  { pts: [[20, 320], [20, 415]], width: 8.5 },
  // Overwatch Peak switchback trail
  { pts: [[125, -250], [175, -310], [230, -295]], width: 7.5, dirt: true },
  // Central Ridge access trail
  { pts: [[-30, 35], [10, 35]], width: 7, dirt: true },
];

function gauss(x: number, z: number, cx: number, cz: number, sx: number, sz = sx): number {
  const dx = (x - cx) / sx;
  const dz = (z - cz) / sz;
  return Math.exp(-0.5 * (dx * dx + dz * dz));
}

export function isInsideBunker(x: number, y: number, z: number): boolean {
  for (const b of BUNKERS) {
    if (
      Math.abs(x - b.cx) < b.hw + 1 &&
      Math.abs(z - b.cz) < b.hd + 1 &&
      y < b.surfaceY - 0.6
    ) {
      return true;
    }
  }
  return false;
}

export function terrainHeight(x: number, z: number): number {
  // Organic irregular coastline
  const coastWarp = fbm2(x * 0.0032 + 4.2, z * 0.0032 - 2.7, 3) * 68;
  // Slight east harbor bay indentation & south sandy cove
  const bayEast = gauss(x, z, 520, -45, 135, 110) * 115;
  const coveSouth = gauss(x, z, 20, 525, 110, 85) * 60;
  // Keep airport & lighthouse solidly on land
  const d = Math.hypot(x * 0.94, z * 1.0) + coastWarp + bayEast + coveSouth;
  const edge = 1 - smoothstep(ISLAND_R * 0.8, ISLAND_R * 1.03, d);
  if (edge <= 0.0005) return -7.5;

  // Base rolling island hills
  let h = 5.2;
  h += fbm2(x * 0.0042 + 11, z * 0.0042 + 7, 4) * 9.5;
  h += fbm2(x * 0.016 - 3, z * 0.016 + 5, 2) * 1.35;

  // Strategic mountain ridges & high ground
  const ridge = ridged2(x * 0.0055 + 2, z * 0.0055 - 1, 3);
  h += gauss(x, z, 255, -295, 145, 125) * (36 + ridge * 14);
  h += gauss(x, z, -340, -265, 120, 110) * (22 + ridge * 8);
  h += gauss(x, z, -20, -340, 170, 100) * 10;
  h += gauss(x, z, 30, 35, 72, 62) * 11;
  h += gauss(x, z, -455, 35, 65, 65) * 5.5;

  // Flatten POI pads smoothly
  for (let i = 0; i < FLAT_PADS.length; i++) {
    const f = FLAT_PADS[i];
    const dx = Math.abs(x - f.cx) - f.hw;
    const dz = Math.abs(z - f.cz) - f.hd;
    const out = Math.max(dx, dz);
    if (out < f.feather) {
      const t = out <= 0 ? 1 : 1 - out / f.feather;
      h = lerp(h, f.h, smooth01(t));
    }
  }

  // Blend smoothly to ocean floor at coast (keep airport & lighthouse protected)
  const airportKeep = gauss(x, z, 320, 225, 140, 85);
  const effEdge = clamp(Math.max(edge, airportKeep * 0.98), 0, 1);
  h = lerp(-7.5, h, effEdge);

  // Carve subterranean bunker basins + east/west entry ramp trenches below concrete floor
  for (let i = 0; i < BUNKERS.length; i++) {
    const b = BUNKERS[i];
    const ax = Math.abs(x - b.cx);
    const az = Math.abs(z - b.cz);
    if (ax < b.hw + b.rampLen + 4 && az < b.hd + 4) {
      // Main chamber pit
      const fx = 1 - smoothstep(b.hw - 0.5, b.hw + 2.5, ax);
      const fz = 1 - smoothstep(b.hd - 0.5, b.hd + 2.5, az);
      const kMain = fx * fz;
      if (kMain > 0) h = lerp(h, b.floorY - 0.7, kMain);
      // East & West ramp trenches
      if (ax >= b.hw - 1 && ax <= b.hw + b.rampLen + 2 && az < b.rampHalfW + 2.5) {
        const rz = 1 - smoothstep(b.rampHalfW - 0.2, b.rampHalfW + 2.0, az);
        const rt = clamp((ax - b.hw) / b.rampLen, 0, 1);
        const rampY = lerp(b.floorY - 0.7, b.surfaceY, rt);
        h = Math.min(h, lerp(h, rampY, rz));
      }
    }
  }

  return h;
}

export function distToRoad(x: number, z: number): { dist: number; dirt: boolean } {
  let best = Infinity;
  let dirt = false;
  for (let r = 0; r < ROADS.length; r++) {
    const seg = ROADS[r];
    const pts = seg.pts;
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, z1] = pts[i];
      const [x2, z2] = pts[i + 1];
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len2 = dx * dx + dz * dz || 1;
      const t = clamp(((x - x1) * dx + (z - z1) * dz) / len2, 0, 1);
      const d = Math.hypot(x - (x1 + dx * t), z - (z1 + dz * t)) - seg.width * 0.5;
      if (d < best) {
        best = d;
        dirt = !!seg.dirt;
      }
    }
  }
  return { dist: best, dirt };
}

export function surfaceAt(x: number, z: number): "grass" | "hard" | "sand" | "water" {
  const h = terrainHeight(x, z);
  if (h < WATER_Y + 0.08) return "water";
  if (h < 2.35) return "sand";
  for (const f of FLAT_PADS) {
    if (f.paved && Math.abs(x - f.cx) < f.hw && Math.abs(z - f.cz) < f.hd) return "hard";
  }
  const rd = distToRoad(x, z);
  if (rd.dist < 0.5 && !rd.dirt) return "hard";
  return "grass";
}

export function poiNameAt(x: number, z: number): string {
  let best: POI | null = null;
  let bestD = Infinity;
  for (const p of POIS) {
    const d = Math.hypot(x - p.x, z - p.z);
    if (d < p.radius && d < bestD) {
      best = p;
      bestD = d;
    }
  }
  if (best) return best.name;
  return terrainHeight(x, z) < 2.2 ? "COASTLINE" : "KESTREL VALLEY";
}

/** High-resolution vertex-colored terrain + crisp tiled micro-detail PBR map & bump */
export function buildTerrainMesh(mats: MaterialLibrary, segs = 230): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(MAP_SIZE, MAP_SIZE, segs, segs);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, terrainHeight(pos.getX(i), pos.getZ(i)));
  }
  geo.computeVertexNormals();
  const nrm = geo.attributes.normal;
  const colors = new Float32Array(pos.count * 3);

  const c = new THREE.Color();
  const cWetSand = new THREE.Color(0x8e7c58);
  const cSand = new THREE.Color(0xd2be8e);
  const cGrassA = new THREE.Color(0x5a723d);
  const cGrassB = new THREE.Color(0x7c844a); // sun-bleached olive
  const cForest = new THREE.Color(0x3a522e);
  const cDirt = new THREE.Color(0x7c6a50);
  const cRock = new THREE.Color(0x6e706e);
  const cAlpine = new THREE.Color(0x8d9192);
  const cSeabed = new THREE.Color(0x34525a);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ny = nrm.getY(i);
    const slope = 1 - clamp(ny, 0, 1);
    const n1 = fbm2(x * 0.012 + 3, z * 0.012 - 5, 3) * 0.5 + 0.5;
    const n2 = fbm2(x * 0.045, z * 0.045, 2) * 0.5 + 0.5;

    if (y < -0.6) {
      c.copy(cSeabed);
    } else if (y < 0.75) {
      c.copy(cWetSand).lerp(cSand, smoothstep(0.0, 0.75, y));
    } else if (y < 3.1) {
      c.copy(cSand).lerp(cGrassA, smoothstep(1.8, 3.1, y));
    } else {
      c.copy(cGrassA).lerp(cGrassB, smoothstep(0.25, 0.78, n1));
      // Deeper pine-needle floor in northern forest
      const forestW = gauss(x, z, -20, -315, 200, 130);
      c.lerp(cForest, clamp(forestW * 0.85, 0, 0.85));
      // Occasional dry dirt patches
      if (n2 > 0.72) c.lerp(cDirt, (n2 - 0.72) * 1.6);
      // High-altitude alpine rock
      if (y > 24) c.lerp(cRock, smoothstep(24, 36, y) * 0.75);
      if (y > 38) c.lerp(cAlpine, smoothstep(38, 48, y) * 0.55);
    }

    // Steep cliff faces turn to stratified rock
    if (slope > 0.08 && y > 1.2) {
      c.lerp(cRock, smoothstep(0.08, 0.24, slope));
    }

    // Subtle macro tonal variation
    const shade = 0.86 + n2 * 0.26;
    colors[i * 3] = clamp(c.r * shade, 0, 1);
    colors[i * 3 + 1] = clamp(c.g * shade, 0, 1);
    colors[i * 3 + 2] = clamp(c.b * shade, 0, 1);
  }
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: mats.terrainDetail,
    bumpMap: mats.terrainBump,
    bumpScale: 0.14,
    roughness: 0.94,
    metalness: 0.0,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

/** Smooth 3D terrain-hugging road ribbons with crisp asphalt/lane markings */
export function buildRoadMeshes(mats: MaterialLibrary): THREE.Group {
  const grp = new THREE.Group();
  for (const seg of ROADS) {
    const curvePts = seg.pts.map(([x, z]) => new THREE.Vector3(x, 0, z));
    const curve = new THREE.CatmullRomCurve3(curvePts, false, "catmullrom", 0.35);
    const len = curve.getLength();
    const steps = Math.max(12, Math.ceil(len / 5.5));
    const hw = seg.width * 0.5;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const p = curve.getPoint(t);
      const tan = curve.getTangent(t);
      const rx = -tan.z;
      const rz = tan.x;
      const lx = p.x - rx * hw;
      const lz = p.z - rz * hw;
      const rrx = p.x + rx * hw;
      const rrz = p.z + rz * hw;
      const ly = Math.max(WATER_Y + 0.18, terrainHeight(lx, lz) + 0.16);
      const ry = Math.max(WATER_Y + 0.18, terrainHeight(rrx, rrz) + 0.16);
      const my = Math.max(ly, ry, terrainHeight(p.x, p.z) + 0.16);
      positions.push(lx, (ly + my) * 0.5, lz, rrx, (ry + my) * 0.5, rrz);
      const v = (t * len) / 14;
      uvs.push(0, v, 1, v);
      if (i < steps) {
        const a = i * 2;
        indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, seg.dirt ? mats.dirtRoad : mats.road);
    mesh.receiveShadow = true;
    grp.add(mesh);
  }
  return grp;
}

export interface MapFootprint {
  x: number;
  z: number;
  w: number;
  d: number;
  color: string;
}

/** Renders a crisp shaded-relief topographic tactical map canvas */
export function renderTacticalMap(footprints: MapFootprint[], res = 768): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.width = res;
  cv.height = res;
  const ctx = cv.getContext("2d")!;
  const img = ctx.createImageData(res, res);
  const data = img.data;

  const step = MAP_SIZE / res;
  for (let py = 0; py < res; py++) {
    const z = (py / res - 0.5) * MAP_SIZE;
    for (let px = 0; px < res; px++) {
      const x = (px / res - 0.5) * MAP_SIZE;
      const h = terrainHeight(x, z);
      const hx = terrainHeight(x + step * 2, z);
      const hz = terrainHeight(x, z + step * 2);
      // NW hillshade
      const shade = clamp(1 + ((h - hx) + (h - hz)) * 0.14, 0.58, 1.32);

      let r = 76, g = 96, b = 60;
      if (h < WATER_Y) {
        const dt = clamp(-h / 7.5, 0, 1);
        r = lerp(32, 14, dt);
        g = lerp(84, 38, dt);
        b = lerp(102, 58, dt);
      } else if (h < 2.3) {
        r = 178; g = 164; b = 126;
      } else if (h > 34) {
        r = 124; g = 126; b = 124;
      } else if (h > 22) {
        r = 102; g = 108; b = 92;
      } else {
        const fw = gauss(x, z, -20, -315, 190, 120);
        r = lerp(84, 48, fw);
        g = lerp(104, 72, fw);
        b = lerp(64, 44, fw);
      }

      // Subtle topographic contour lines every 8m
      if (h > 2.5 && Math.abs(((h % 8) + 8) % 8) < 0.38) {
        r *= 0.84; g *= 0.84; b *= 0.84;
      }

      const sh = h < WATER_Y ? 1 : shade;
      const idx = (py * res + px) * 4;
      data[idx] = clamp(r * sh, 0, 255);
      data[idx + 1] = clamp(g * sh, 0, 255);
      data[idx + 2] = clamp(b * sh, 0, 255);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const toPx = (x: number, z: number): [number, number] => [
    (x / MAP_SIZE + 0.5) * res,
    (z / MAP_SIZE + 0.5) * res,
  ];
  const sc = res / MAP_SIZE;

  // Paved district pads
  for (const f of FLAT_PADS) {
    if (!f.paved) continue;
    const [px, py] = toPx(f.cx - f.hw, f.cz - f.hd);
    ctx.fillStyle = "rgba(74, 78, 84, 0.72)";
    ctx.fillRect(px, py, f.hw * 2 * sc, f.hd * 2 * sc);
  }

  // Roads
  for (const seg of ROADS) {
    ctx.strokeStyle = seg.dirt ? "rgba(145,126,96,0.85)" : "rgba(42,46,52,0.95)";
    ctx.lineWidth = Math.max(2, seg.width * sc * 0.9);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    seg.pts.forEach(([x, z], i) => {
      const [px, py] = toPx(x, z);
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    });
    ctx.stroke();
    if (!seg.dirt) {
      ctx.strokeStyle = "rgba(220,185,80,0.45)";
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  // Airport runway
  const [rx, ry] = toPx(295 - 140, 255 - 16);
  ctx.fillStyle = "#1f2328";
  ctx.fillRect(rx, ry, 280 * sc, 32 * sc);
  ctx.strokeStyle = "rgba(255,255,255,0.7)";
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  ctx.moveTo(rx + 8, ry + 16 * sc);
  ctx.lineTo(rx + 280 * sc - 8, ry + 16 * sc);
  ctx.stroke();
  ctx.setLineDash([]);

  // Building footprints
  for (const fp of footprints) {
    const [bx, by] = toPx(fp.x - fp.w / 2, fp.z - fp.d / 2);
    ctx.fillStyle = fp.color;
    ctx.fillRect(bx, by, Math.max(2, fp.w * sc), Math.max(2, fp.d * sc));
    ctx.strokeStyle = "rgba(0,0,0,0.45)";
    ctx.lineWidth = 0.7;
    ctx.strokeRect(bx, by, Math.max(2, fp.w * sc), Math.max(2, fp.d * sc));
  }

  // Bunker hatched markers
  for (const b of BUNKERS) {
    const [bx, by] = toPx(b.cx - b.hw, b.cz - b.hd);
    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(bx, by, b.hw * 2 * sc, b.hd * 2 * sc);
  }

  // Tactical coordinate grid (A-H, 1-8)
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = 1;
  for (let i = 1; i < 8; i++) {
    const p = (i / 8) * res;
    ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, res); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(res, p); ctx.stroke();
  }
  return cv;
}
