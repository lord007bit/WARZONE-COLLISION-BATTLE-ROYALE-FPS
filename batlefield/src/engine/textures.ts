// ============================================================
// Procedural PBR Texture Library & Safe World-UV Mesh Batcher
// ============================================================
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { CamoDef } from "./types";
import { mulberry32 } from "./math";

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  return [cv, cv.getContext("2d")!];
}

function toTex(
  cv: HTMLCanvasElement,
  srgb: boolean,
  repeat = true,
  aniso = 8
): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
}

function addGrain(ctx: CanvasRenderingContext2D, w: number, h: number, amt: number, seed: number) {
  const rng = mulberry32(seed);
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rng() - 0.5) * amt;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
  }
  ctx.putImageData(img, 0, 0);
}

export interface MaterialLibrary {
  terrainDetail: THREE.CanvasTexture;
  terrainBump: THREE.CanvasTexture;
  glassTowerBlue: THREE.MeshStandardMaterial;
  glassTowerDark: THREE.MeshStandardMaterial;
  glassTowerTeal: THREE.MeshStandardMaterial;
  officeConcrete: THREE.MeshStandardMaterial;
  officeTan: THREE.MeshStandardMaterial;
  brickFacade: THREE.MeshStandardMaterial;
  brickWall: THREE.MeshStandardMaterial;
  concrete: THREE.MeshStandardMaterial;
  concreteDark: THREE.MeshStandardMaterial;
  concreteFloor: THREE.MeshStandardMaterial;
  bunkerWall: THREE.MeshStandardMaterial;
  hazard: THREE.MeshStandardMaterial;
  diamondPlate: THREE.MeshStandardMaterial;
  asphalt: THREE.MeshStandardMaterial;
  road: THREE.MeshStandardMaterial;
  dirtRoad: THREE.MeshStandardMaterial;
  sidewalk: THREE.MeshStandardMaterial;
  runway: THREE.MeshStandardMaterial;
  helipad: THREE.MeshStandardMaterial;
  roofTar: THREE.MeshStandardMaterial;
  shingle: THREE.MeshStandardMaterial;
  shingleBrown: THREE.MeshStandardMaterial;
  sidingCream: THREE.MeshStandardMaterial;
  sidingSlate: THREE.MeshStandardMaterial;
  sidingSage: THREE.MeshStandardMaterial;
  sidingTerracotta: THREE.MeshStandardMaterial;
  interiorWall: THREE.MeshStandardMaterial;
  woodPlank: THREE.MeshStandardMaterial;
  woodDark: THREE.MeshStandardMaterial;
  armyWall: THREE.MeshStandardMaterial;
  camoTent: THREE.MeshStandardMaterial;
  sandbag: THREE.MeshStandardMaterial;
  hangarMetal: THREE.MeshStandardMaterial;
  rustMetal: THREE.MeshStandardMaterial;
  metalDark: THREE.MeshStandardMaterial;
  metalLight: THREE.MeshStandardMaterial;
  craneYellow: THREE.MeshStandardMaterial;
  redPaint: THREE.MeshStandardMaterial;
  whitePaint: THREE.MeshStandardMaterial;
  grassBerm: THREE.MeshStandardMaterial;
  containers: THREE.MeshStandardMaterial[];
  glassPane: THREE.MeshStandardMaterial;
  serverRack: THREE.MeshStandardMaterial;
  emissiveWarm: THREE.MeshStandardMaterial;
  emissiveRed: THREE.MeshStandardMaterial;
  emissiveGreen: THREE.MeshStandardMaterial;
  emissiveCyan: THREE.MeshStandardMaterial;
  emissiveAmber: THREE.MeshStandardMaterial;
  windowMaterials: THREE.MeshStandardMaterial[];
  wettableMaterials: { mat: THREE.MeshStandardMaterial; baseRough: number }[];
  setNightGlow: (amount: number) => void;
  setWetness: (amount: number) => void;
}

function makeGlassTower(
  frameHex: string,
  glassA: string,
  glassB: string,
  spandrel: string,
  seed: number,
  aniso: number
): THREE.MeshStandardMaterial {
  const S = 512;
  const [cv, ctx] = makeCanvas(S, S);
  const [ev, ectx] = makeCanvas(S, S);
  const [rv, rctx] = makeCanvas(S, S);
  const rng = mulberry32(seed);

  ctx.fillStyle = frameHex;
  ctx.fillRect(0, 0, S, S);
  ectx.fillStyle = "#000";
  ectx.fillRect(0, 0, S, S);
  rctx.fillStyle = "#909090";
  rctx.fillRect(0, 0, S, S);

  const cols = 8;
  const rows = 8;
  const cw = S / cols;
  const rh = S / rows;

  for (let r = 0; r < rows; r++) {
    // Spandrel horizontal band
    ctx.fillStyle = spandrel;
    ctx.fillRect(0, r * rh, S, 10);
    for (let c = 0; c < cols; c++) {
      const x = c * cw + 4;
      const y = r * rh + 12;
      const w = cw - 8;
      const h = rh - 16;
      const grad = ctx.createLinearGradient(x, y, x, y + h);
      grad.addColorStop(0, glassA);
      grad.addColorStop(1, glassB);
      ctx.fillStyle = grad;
      ctx.fillRect(x, y, w, h);

      // Subtle diagonal reflection sheen
      ctx.fillStyle = `rgba(210,235,255,${(0.05 + rng() * 0.12).toFixed(2)})`;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + w * 0.65, y);
      ctx.lineTo(x + w * 0.2, y + h);
      ctx.lineTo(x, y + h);
      ctx.closePath();
      ctx.fill();

      // Interior blinds hint
      if (rng() < 0.45) {
        const bh = h * (0.25 + rng() * 0.45);
        ctx.fillStyle = "rgba(180,190,200,0.14)";
        ctx.fillRect(x + 2, y + 2, w - 4, bh);
      }

      // Glossy glass roughness
      rctx.fillStyle = "#222222";
      rctx.fillRect(x, y, w, h);

      // Lit offices in emissive map
      if (rng() < 0.34) {
        const warm = rng() < 0.72;
        const bright = 0.45 + rng() * 0.55;
        ectx.fillStyle = warm
          ? `rgba(255, 206, 130, ${bright.toFixed(2)})`
          : `rgba(175, 220, 255, ${(bright * 0.85).toFixed(2)})`;
        ectx.fillRect(x + 3, y + 3, w - 6, h - 6);
        // Subtle desk/ceiling silhouette
        ectx.fillStyle = "rgba(0,0,0,0.35)";
        ectx.fillRect(x + 3, y + h * 0.68, w - 6, h * 0.28);
      }
    }
  }
  return new THREE.MeshStandardMaterial({
    map: toTex(cv, true, true, aniso),
    roughnessMap: toTex(rv, false, true, aniso),
    emissive: new THREE.Color(0xffffff),
    emissiveMap: toTex(ev, true, true, aniso),
    emissiveIntensity: 0.2,
    metalness: 0.58,
    roughness: 0.55,
  });
}

function makeOfficeFacade(
  wallHex: string,
  trimHex: string,
  isBrick: boolean,
  seed: number,
  aniso: number
): THREE.MeshStandardMaterial {
  const S = 512;
  const [cv, ctx] = makeCanvas(S, S);
  const [bv, bctx] = makeCanvas(S, S);
  const [ev, ectx] = makeCanvas(S, S);
  const rng = mulberry32(seed);

  ctx.fillStyle = wallHex;
  ctx.fillRect(0, 0, S, S);
  bctx.fillStyle = "#c8c8c8";
  bctx.fillRect(0, 0, S, S);
  ectx.fillStyle = "#000";
  ectx.fillRect(0, 0, S, S);

  if (isBrick) {
    for (let y = 0; y < S; y += 8) {
      const off = (y / 8) % 2 === 0 ? 0 : 8;
      for (let x = -8; x < S; x += 16) {
        const v = Math.floor((rng() - 0.5) * 28);
        ctx.fillStyle = `rgb(${132 + v},${76 + Math.floor(v * 0.6)},${62 + Math.floor(v * 0.5)})`;
        ctx.fillRect(x + off + 1, y + 1, 14, 6);
      }
    }
  } else {
    // Precast concrete panel seams + vertical weathering
    ctx.strokeStyle = "rgba(0,0,0,0.18)";
    ctx.lineWidth = 2;
    for (let i = 0; i <= S; i += 64) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, S); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(S, i); ctx.stroke();
    }
    for (let i = 0; i < 40; i++) {
      const x = rng() * S;
      ctx.fillStyle = `rgba(30,30,30,${(0.03 + rng() * 0.05).toFixed(3)})`;
      ctx.fillRect(x, 0, 2 + rng() * 6, S);
    }
  }
  addGrain(ctx, S, S, 18, seed + 11);

  const cols = 4;
  const rows = 4;
  const cw = S / cols;
  const rh = S / rows;
  for (let r = 0; r < rows; r++) {
    // Floor cornice ledge
    ctx.fillStyle = trimHex;
    ctx.fillRect(0, r * rh, S, 7);
    bctx.fillStyle = "#ffffff";
    bctx.fillRect(0, r * rh, S, 7);
    for (let c = 0; c < cols; c++) {
      const x = c * cw + 22;
      const y = r * rh + 24;
      const w = cw - 44;
      const h = rh - 44;
      // Frame & sill
      ctx.fillStyle = trimHex;
      ctx.fillRect(x - 4, y - 5, w + 8, h + 10);
      bctx.fillStyle = "#353535";
      bctx.fillRect(x, y, w, h);
      // Recessed glass
      const g = ctx.createLinearGradient(x, y, x, y + h);
      g.addColorStop(0, "#1c2a38");
      g.addColorStop(1, "#2f4458");
      ctx.fillStyle = g;
      ctx.fillRect(x, y, w, h);
      // Mullion cross
      ctx.fillStyle = "#202428";
      ctx.fillRect(x + w / 2 - 2, y, 4, h);
      ctx.fillRect(x, y + h * 0.45, w, 3);
      // Highlight
      ctx.fillStyle = "rgba(210,235,255,0.12)";
      ctx.fillRect(x + 3, y + 3, w * 0.35, h * 0.35);

      if (rng() < 0.28) {
        ectx.fillStyle = `rgba(255, 200, 120, ${(0.45 + rng() * 0.45).toFixed(2)})`;
        ectx.fillRect(x + 3, y + 3, w - 6, h - 6);
        ectx.fillStyle = "#000";
        ectx.fillRect(x + w / 2 - 2, y, 4, h);
      }
    }
  }
  return new THREE.MeshStandardMaterial({
    map: toTex(cv, true, true, aniso),
    bumpMap: toTex(bv, false, true, aniso),
    bumpScale: 0.14,
    emissive: new THREE.Color(0xffffff),
    emissiveMap: toTex(ev, true, true, aniso),
    emissiveIntensity: 0.15,
    roughness: 0.78,
    metalness: 0.12,
  });
}

function makeConcrete(base: string, dark: boolean, seed: number, aniso: number, withHazard = false) {
  const S = 256;
  const [cv, ctx] = makeCanvas(S, S);
  const [bv, bctx] = makeCanvas(S, S);
  const rng = mulberry32(seed);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, S, S);
  bctx.fillStyle = "#888";
  bctx.fillRect(0, 0, S, S);

  // Subtle blotches
  for (let i = 0; i < 65; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const r = 10 + rng() * 36;
    ctx.fillStyle = rng() < 0.5 ? "rgba(0,0,0,0.06)" : "rgba(255,255,255,0.05)";
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  // Formwork seams & tie holes
  ctx.strokeStyle = dark ? "rgba(0,0,0,0.35)" : "rgba(0,0,0,0.2)";
  ctx.lineWidth = 2;
  bctx.strokeStyle = "#333";
  bctx.lineWidth = 2;
  for (let i = 0; i < S; i += 128) {
    ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, S); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(S, i); ctx.stroke();
    bctx.beginPath(); bctx.moveTo(i, 0); bctx.lineTo(i, S); bctx.stroke();
    bctx.beginPath(); bctx.moveTo(0, i); bctx.lineTo(S, i); bctx.stroke();
  }
  ctx.fillStyle = "rgba(0,0,0,0.28)";
  for (const x of [16, 112, 144, 240]) {
    for (const y of [16, 112, 144, 240]) {
      ctx.fillRect(x - 2, y - 2, 4, 4);
    }
  }
  if (withHazard) {
    // Lower industrial stripe for bunker walls
    ctx.fillStyle = "#1c2024";
    ctx.fillRect(0, S - 46, S, 46);
    ctx.save();
    ctx.beginPath(); ctx.rect(0, S - 36, S, 18); ctx.clip();
    ctx.fillStyle = "#d99b1e";
    ctx.fillRect(0, S - 36, S, 18);
    ctx.fillStyle = "#1a1c1e";
    for (let x = -32; x < S + 32; x += 28) {
      ctx.beginPath();
      ctx.moveTo(x, S - 18); ctx.lineTo(x + 14, S - 18);
      ctx.lineTo(x + 26, S - 36); ctx.lineTo(x + 12, S - 36);
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }
  addGrain(ctx, S, S, 24, seed + 5);
  addGrain(bctx, S, S, 36, seed + 7);
  return new THREE.MeshStandardMaterial({
    map: toTex(cv, true, true, aniso),
    bumpMap: toTex(bv, false, true, aniso),
    bumpScale: 0.08,
    roughness: 0.88,
    metalness: 0.06,
  });
}

function makeCorrugated(hex: string, seed: number, aniso: number, rough = 0.62, metal = 0.42) {
  const S = 256;
  const [cv, ctx] = makeCanvas(S, S);
  const [bv, bctx] = makeCanvas(S, S);
  const rng = mulberry32(seed);
  ctx.fillStyle = hex;
  ctx.fillRect(0, 0, S, S);
  for (let x = 0; x < S; x += 16) {
    ctx.fillStyle = "rgba(255,255,255,0.1)";
    ctx.fillRect(x, 0, 5, S);
    ctx.fillStyle = "rgba(0,0,0,0.22)";
    ctx.fillRect(x + 8, 0, 5, S);
    bctx.fillStyle = "#e0e0e0";
    bctx.fillRect(x, 0, 8, S);
    bctx.fillStyle = "#303030";
    bctx.fillRect(x + 8, 0, 8, S);
  }
  // Top/bottom frame rail & rust streaks
  ctx.fillStyle = "rgba(0,0,0,0.25)";
  ctx.fillRect(0, 0, S, 10);
  ctx.fillRect(0, S - 10, S, 10);
  for (let i = 0; i < 18; i++) {
    ctx.fillStyle = `rgba(92,48,22,${(0.08 + rng() * 0.14).toFixed(2)})`;
    ctx.fillRect(rng() * S, rng() * S * 0.6, 3 + rng() * 6, 20 + rng() * 60);
  }
  addGrain(ctx, S, S, 16, seed);
  return new THREE.MeshStandardMaterial({
    map: toTex(cv, true, true, aniso),
    bumpMap: toTex(bv, false, true, aniso),
    bumpScale: 0.12,
    roughness: rough,
    metalness: metal,
  });
}

function makeSiding(hex: string, seed: number, aniso: number) {
  const S = 256;
  const [cv, ctx] = makeCanvas(S, S);
  const [bv, bctx] = makeCanvas(S, S);
  ctx.fillStyle = hex;
  ctx.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y += 16) {
    ctx.fillStyle = "rgba(255,255,255,0.08)";
    ctx.fillRect(0, y, S, 3);
    ctx.fillStyle = "rgba(0,0,0,0.2)";
    ctx.fillRect(0, y + 13, S, 3);
    const g = bctx.createLinearGradient(0, y, 0, y + 16);
    g.addColorStop(0, "#606060");
    g.addColorStop(1, "#e5e5e5");
    bctx.fillStyle = g;
    bctx.fillRect(0, y, S, 16);
  }
  addGrain(ctx, S, S, 12, seed);
  return new THREE.MeshStandardMaterial({
    map: toTex(cv, true, true, aniso),
    bumpMap: toTex(bv, false, true, aniso),
    bumpScale: 0.07,
    roughness: 0.84,
    metalness: 0.03,
  });
}

function makeWood(base: string, seed: number, aniso: number) {
  const S = 256;
  const [cv, ctx] = makeCanvas(S, S);
  const [bv, bctx] = makeCanvas(S, S);
  const rng = mulberry32(seed);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, S, S);
  bctx.fillStyle = "#909090";
  bctx.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y += 32) {
    ctx.fillStyle = rng() < 0.5 ? "rgba(0,0,0,0.09)" : "rgba(255,230,190,0.07)";
    ctx.fillRect(0, y, S, 30);
    ctx.fillStyle = "rgba(0,0,0,0.42)";
    ctx.fillRect(0, y + 30, S, 2);
    bctx.fillStyle = "#202020";
    bctx.fillRect(0, y + 30, S, 2);
    for (let s = 0; s < 10; s++) {
      ctx.fillStyle = "rgba(30,18,8,0.1)";
      ctx.fillRect(0, y + rng() * 28, S, 1);
    }
  }
  addGrain(ctx, S, S, 14, seed + 3);
  return new THREE.MeshStandardMaterial({
    map: toTex(cv, true, true, aniso),
    bumpMap: toTex(bv, false, true, aniso),
    bumpScale: 0.07,
    roughness: 0.88,
    metalness: 0.02,
  });
}

function makeShingle(base: string, seed: number, aniso: number) {
  const S = 256;
  const [cv, ctx] = makeCanvas(S, S);
  const rng = mulberry32(seed);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y += 16) {
    const off = (y / 16) % 2 ? 16 : 0;
    for (let x = -16; x < S; x += 32) {
      ctx.fillStyle = rng() < 0.5 ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.12)";
      ctx.fillRect(x + off + 1, y + 1, 30, 14);
    }
    ctx.fillStyle = "rgba(0,0,0,0.32)";
    ctx.fillRect(0, y + 14, S, 2);
  }
  addGrain(ctx, S, S, 22, seed);
  return new THREE.MeshStandardMaterial({
    map: toTex(cv, true, true, aniso),
    roughness: 0.92,
    metalness: 0.04,
  });
}

function makeBrickWall(aniso: number) {
  const S = 256;
  const [cv, ctx] = makeCanvas(S, S);
  const [bv, bctx] = makeCanvas(S, S);
  const rng = mulberry32(901);
  ctx.fillStyle = "#9c9489";
  ctx.fillRect(0, 0, S, S);
  bctx.fillStyle = "#353535";
  bctx.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y += 16) {
    const off = (y / 16) % 2 ? 16 : 0;
    for (let x = -16; x < S; x += 32) {
      const v = Math.floor((rng() - 0.5) * 32);
      ctx.fillStyle = `rgb(${138 + v},${74 + Math.floor(v * 0.55)},${58 + Math.floor(v * 0.45)})`;
      ctx.fillRect(x + off + 2, y + 2, 28, 12);
      bctx.fillStyle = "#d8d8d8";
      bctx.fillRect(x + off + 2, y + 2, 28, 12);
    }
  }
  addGrain(ctx, S, S, 18, 902);
  return new THREE.MeshStandardMaterial({
    map: toTex(cv, true, true, aniso),
    bumpMap: toTex(bv, false, true, aniso),
    bumpScale: 0.09,
    roughness: 0.88,
  });
}

export function createMaterialLibrary(maxAniso = 8): MaterialLibrary {
  const aniso = Math.min(8, Math.max(1, maxAniso));

  // Terrain micro-detail (neutral bright luminance so vertex colors dictate biome hue)
  const [td, tdCtx] = makeCanvas(512, 512);
  const [tb, tbCtx] = makeCanvas(512, 512);
  const rngT = mulberry32(42);
  tdCtx.fillStyle = "#dcdcdc";
  tdCtx.fillRect(0, 0, 512, 512);
  tbCtx.fillStyle = "#808080";
  tbCtx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 420; i++) {
    const x = rngT() * 512;
    const y = rngT() * 512;
    const r = 4 + rngT() * 20;
    const v = rngT() < 0.5 ? 195 : 242;
    tdCtx.fillStyle = `rgba(${v},${v},${v},0.22)`;
    tdCtx.beginPath(); tdCtx.arc(x, y, r, 0, Math.PI * 2); tdCtx.fill();
    tbCtx.fillStyle = v < 210 ? "rgba(60,60,60,0.22)" : "rgba(210,210,210,0.22)";
    tbCtx.beginPath(); tbCtx.arc(x, y, r * 0.7, 0, Math.PI * 2); tbCtx.fill();
  }
  // Fine grass-blade / grit strokes
  for (let i = 0; i < 2800; i++) {
    const x = rngT() * 512;
    const y = rngT() * 512;
    const bright = rngT() < 0.5;
    tdCtx.fillStyle = bright ? "rgba(255,255,255,0.16)" : "rgba(110,110,110,0.18)";
    tdCtx.fillRect(x, y, 1.5, 4 + rngT() * 4);
    tbCtx.fillStyle = bright ? "rgba(230,230,230,0.25)" : "rgba(40,40,40,0.25)";
    tbCtx.fillRect(x, y, 2, 3);
  }
  addGrain(tdCtx, 512, 512, 34, 43);
  const terrainDetail = toTex(td, true, true, aniso);
  terrainDetail.repeat.set(145, 145);
  const terrainBump = toTex(tb, false, true, aniso);
  terrainBump.repeat.set(145, 145);

  // Asphalt & Road
  const [ac, aCtx] = makeCanvas(256, 256);
  aCtx.fillStyle = "#34383d";
  aCtx.fillRect(0, 0, 256, 256);
  addGrain(aCtx, 256, 256, 34, 101);
  const rngA = mulberry32(102);
  aCtx.strokeStyle = "rgba(16,18,20,0.45)";
  aCtx.lineWidth = 1.5;
  for (let i = 0; i < 6; i++) {
    let x = rngA() * 256, y = rngA() * 256;
    aCtx.beginPath(); aCtx.moveTo(x, y);
    for (let s = 0; s < 5; s++) { x += (rngA() - 0.5) * 35; y += (rngA() - 0.5) * 35; aCtx.lineTo(x, y); }
    aCtx.stroke();
  }
  const asphalt = new THREE.MeshStandardMaterial({
    map: toTex(ac, true, true, aniso),
    roughness: 0.86,
    metalness: 0.05,
  });

  const [rc, rCtx] = makeCanvas(256, 256);
  rCtx.drawImage(ac, 0, 0);
  // Subtle tire wear tracks
  rCtx.fillStyle = "rgba(18,20,22,0.22)";
  rCtx.fillRect(46, 0, 32, 256);
  rCtx.fillRect(178, 0, 32, 256);
  // White shoulder stripes
  rCtx.fillStyle = "rgba(225,228,230,0.78)";
  rCtx.fillRect(10, 0, 7, 256);
  rCtx.fillRect(239, 0, 7, 256);
  // Dashed yellow center line
  rCtx.fillStyle = "rgba(232,185,58,0.9)";
  rCtx.fillRect(123, 24, 10, 104);
  const road = new THREE.MeshStandardMaterial({
    map: toTex(rc, true, true, aniso),
    roughness: 0.82,
    metalness: 0.06,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const [dc, dCtx] = makeCanvas(256, 256);
  dCtx.fillStyle = "#7b6a52";
  dCtx.fillRect(0, 0, 256, 256);
  dCtx.fillStyle = "rgba(60,48,34,0.25)";
  dCtx.fillRect(44, 0, 40, 256);
  dCtx.fillRect(172, 0, 40, 256);
  addGrain(dCtx, 256, 256, 36, 109);
  const dirtRoad = new THREE.MeshStandardMaterial({
    map: toTex(dc, true, true, aniso),
    roughness: 0.96,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  // Sidewalk tiles
  const [sc, sCtx] = makeCanvas(256, 256);
  sCtx.fillStyle = "#9da1a4";
  sCtx.fillRect(0, 0, 256, 256);
  sCtx.strokeStyle = "rgba(40,42,45,0.35)";
  sCtx.lineWidth = 2;
  for (let i = 0; i <= 256; i += 64) {
    sCtx.beginPath(); sCtx.moveTo(i, 0); sCtx.lineTo(i, 256); sCtx.stroke();
    sCtx.beginPath(); sCtx.moveTo(0, i); sCtx.lineTo(256, i); sCtx.stroke();
  }
  addGrain(sCtx, 256, 256, 20, 112);
  const sidewalk = new THREE.MeshStandardMaterial({
    map: toTex(sc, true, true, aniso),
    roughness: 0.88,
  });

  // Full dedicated Airport Runway texture (1024x256, clamped)
  const [rw, rwCtx] = makeCanvas(1024, 256);
  rwCtx.fillStyle = "#292c30";
  rwCtx.fillRect(0, 0, 1024, 256);
  addGrain(rwCtx, 1024, 256, 28, 303);
  // Rubber skid marks near touchdown zones
  rwCtx.fillStyle = "rgba(10,10,12,0.4)";
  rwCtx.fillRect(140, 82, 180, 92);
  rwCtx.fillRect(704, 82, 180, 92);
  // Edge lines
  rwCtx.fillStyle = "#e5e7eb";
  rwCtx.fillRect(0, 12, 1024, 7);
  rwCtx.fillRect(0, 237, 1024, 7);
  // Threshold piano keys
  for (let i = 0; i < 8; i++) {
    if (i === 3 || i === 4) continue;
    const y = 30 + i * 25;
    rwCtx.fillRect(24, y, 56, 15);
    rwCtx.fillRect(944, y, 56, 15);
  }
  // Touchdown bars
  for (const tx of [185, 250, 725, 790]) {
    rwCtx.fillRect(tx, 54, 36, 16);
    rwCtx.fillRect(tx, 186, 36, 16);
  }
  // Centerline dashes
  for (let x = 160; x < 860; x += 64) rwCtx.fillRect(x, 124, 36, 8);
  // Runway numbers 09 / 27
  rwCtx.save();
  rwCtx.fillStyle = "#e5e7eb";
  rwCtx.font = "bold 56px sans-serif";
  rwCtx.textAlign = "center";
  rwCtx.textBaseline = "middle";
  rwCtx.translate(122, 128); rwCtx.rotate(Math.PI / 2); rwCtx.fillText("09", 0, 0);
  rwCtx.restore();
  rwCtx.save();
  rwCtx.fillStyle = "#e5e7eb";
  rwCtx.font = "bold 56px sans-serif";
  rwCtx.textAlign = "center";
  rwCtx.textBaseline = "middle";
  rwCtx.translate(902, 128); rwCtx.rotate(-Math.PI / 2); rwCtx.fillText("27", 0, 0);
  rwCtx.restore();
  const runway = new THREE.MeshStandardMaterial({
    map: toTex(rw, true, false, aniso),
    roughness: 0.84,
    metalness: 0.05,
  });

  // Helipad
  const [hp, hpCtx] = makeCanvas(256, 256);
  hpCtx.fillStyle = "#3f4348";
  hpCtx.fillRect(0, 0, 256, 256);
  addGrain(hpCtx, 256, 256, 22, 404);
  hpCtx.strokeStyle = "#eab308";
  hpCtx.lineWidth = 10;
  hpCtx.beginPath(); hpCtx.arc(128, 128, 96, 0, Math.PI * 2); hpCtx.stroke();
  hpCtx.fillStyle = "#f3f4f6";
  hpCtx.fillRect(82, 68, 22, 120);
  hpCtx.fillRect(152, 68, 22, 120);
  hpCtx.fillRect(82, 117, 92, 22);
  const helipad = new THREE.MeshStandardMaterial({
    map: toTex(hp, true, false, aniso),
    roughness: 0.82,
  });

  // Hazard stripe
  const [hz, hzCtx] = makeCanvas(128, 128);
  hzCtx.fillStyle = "#e5a61a";
  hzCtx.fillRect(0, 0, 128, 128);
  hzCtx.fillStyle = "#191b1e";
  for (let i = -128; i < 256; i += 32) {
    hzCtx.beginPath();
    hzCtx.moveTo(i, 0); hzCtx.lineTo(i + 16, 0);
    hzCtx.lineTo(i - 112, 128); hzCtx.lineTo(i - 128, 128);
    hzCtx.closePath(); hzCtx.fill();
  }
  addGrain(hzCtx, 128, 128, 20, 505);
  const hazard = new THREE.MeshStandardMaterial({ map: toTex(hz, true, true, aniso), roughness: 0.65, metalness: 0.2 });

  // Diamond plate (bunker/catwalk floor)
  const [dp, dpCtx] = makeCanvas(128, 128);
  dpCtx.fillStyle = "#3a4046";
  dpCtx.fillRect(0, 0, 128, 128);
  dpCtx.fillStyle = "#565e66";
  for (let y = 0; y < 128; y += 16) {
    for (let x = 0; x < 128; x += 16) {
      dpCtx.fillRect(x + 3, y + 6, 10, 3);
      dpCtx.fillRect(x + 10, y + 1, 3, 6);
    }
  }
  addGrain(dpCtx, 128, 128, 18, 506);
  const diamondPlate = new THREE.MeshStandardMaterial({
    map: toTex(dp, true, true, aniso),
    roughness: 0.48,
    metalness: 0.65,
  });

  // Server rack (for underground bunkers & radar)
  const [sr, srCtx] = makeCanvas(128, 256);
  const [sre, sreCtx] = makeCanvas(128, 256);
  const rngS = mulberry32(606);
  srCtx.fillStyle = "#181c22";
  srCtx.fillRect(0, 0, 128, 256);
  sreCtx.fillStyle = "#000";
  sreCtx.fillRect(0, 0, 128, 256);
  for (let y = 8; y < 248; y += 16) {
    srCtx.fillStyle = "#262c35";
    srCtx.fillRect(8, y, 112, 12);
    for (let x = 14; x < 110; x += 10) {
      if (rngS() < 0.45) {
        const col = rngS() < 0.65 ? "#22c55e" : rngS() < 0.85 ? "#38bdf8" : "#f59e0b";
        sreCtx.fillStyle = col;
        sreCtx.fillRect(x, y + 4, 4, 4);
      }
    }
  }
  const serverRack = new THREE.MeshStandardMaterial({
    map: toTex(sr, true, true, aniso),
    emissive: new THREE.Color(0xffffff),
    emissiveMap: toTex(sre, true, true, aniso),
    emissiveIntensity: 1.2,
    roughness: 0.45,
    metalness: 0.6,
  });

  // Camo tent
  const [ct, ctCtx] = makeCanvas(256, 256);
  const rngC = mulberry32(707);
  ctCtx.fillStyle = "#4d563f";
  ctCtx.fillRect(0, 0, 256, 256);
  const cCols = ["#363d2c", "#666a4d", "#5b513d", "#2c3124"];
  for (let i = 0; i < 60; i++) {
    ctCtx.fillStyle = cCols[Math.floor(rngC() * cCols.length)];
    ctCtx.beginPath();
    ctCtx.ellipse(rngC() * 256, rngC() * 256, 14 + rngC() * 28, 8 + rngC() * 18, rngC() * Math.PI, 0, Math.PI * 2);
    ctCtx.fill();
  }
  addGrain(ctCtx, 256, 256, 18, 708);
  const camoTent = new THREE.MeshStandardMaterial({ map: toTex(ct, true, true, aniso), roughness: 0.96 });

  // Sandbag
  const [sb, sbCtx] = makeCanvas(128, 128);
  sbCtx.fillStyle = "#9d8c68";
  sbCtx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 24) {
    const off = (y / 24) % 2 ? 24 : 0;
    for (let x = -24; x < 128; x += 48) {
      sbCtx.strokeStyle = "rgba(45,35,20,0.45)";
      sbCtx.lineWidth = 3;
      sbCtx.strokeRect(x + off + 1, y + 1, 46, 22);
    }
  }
  addGrain(sbCtx, 128, 128, 28, 709);
  const sandbag = new THREE.MeshStandardMaterial({ map: toTex(sb, true, true, aniso), roughness: 0.98 });

  const glassTowerBlue = makeGlassTower("#2a323d", "#1d3852", "#355d80", "#3a4452", 11, aniso);
  const glassTowerDark = makeGlassTower("#1c2026", "#141b24", "#273342", "#262b33", 22, aniso);
  const glassTowerTeal = makeGlassTower("#3d484d", "#1d424a", "#376973", "#4b575c", 33, aniso);
  const officeConcrete = makeOfficeFacade("#94989c", "#666b70", false, 44, aniso);
  const officeTan = makeOfficeFacade("#b4a48a", "#7c705d", false, 55, aniso);
  const brickFacade = makeOfficeFacade("#844c3e", "#a8a299", true, 66, aniso);

  const concrete = makeConcrete("#9a9d9f", false, 71, aniso);
  const concreteDark = makeConcrete("#5b6066", true, 72, aniso);
  const concreteFloor = makeConcrete("#74787c", false, 73, aniso);
  const bunkerWall = makeConcrete("#52585e", true, 74, aniso, true);
  const armyWall = makeConcrete("#535c47", true, 75, aniso);
  const interiorWall = makeConcrete("#c8c3b8", false, 76, aniso);
  const roofTar = makeConcrete("#33373b", true, 77, aniso);

  const emissiveWarm = new THREE.MeshStandardMaterial({ color: 0xfff3d1, emissive: 0xffd27d, emissiveIntensity: 1.4, roughness: 0.3 });
  const emissiveRed = new THREE.MeshStandardMaterial({ color: 0xff4438, emissive: 0xff2a1f, emissiveIntensity: 2.0, roughness: 0.3 });
  const emissiveGreen = new THREE.MeshStandardMaterial({ color: 0x4ade80, emissive: 0x22c55e, emissiveIntensity: 1.8, roughness: 0.3 });
  const emissiveCyan = new THREE.MeshStandardMaterial({ color: 0x7dd3fc, emissive: 0x38bdf8, emissiveIntensity: 1.6, roughness: 0.2 });
  const emissiveAmber = new THREE.MeshStandardMaterial({ color: 0xfcd34d, emissive: 0xf59e0b, emissiveIntensity: 1.8, roughness: 0.3 });

  const windowMaterials = [glassTowerBlue, glassTowerDark, glassTowerTeal, officeConcrete, officeTan, brickFacade];
  const wettableMaterials = [
    { mat: asphalt, baseRough: 0.86 },
    { mat: road, baseRough: 0.82 },
    { mat: sidewalk, baseRough: 0.88 },
    { mat: runway, baseRough: 0.84 },
    { mat: concrete, baseRough: 0.88 },
    { mat: concreteDark, baseRough: 0.88 },
    { mat: roofTar, baseRough: 0.88 },
  ];

  return {
    terrainDetail,
    terrainBump,
    glassTowerBlue,
    glassTowerDark,
    glassTowerTeal,
    officeConcrete,
    officeTan,
    brickFacade,
    brickWall: makeBrickWall(aniso),
    concrete,
    concreteDark,
    concreteFloor,
    bunkerWall,
    hazard,
    diamondPlate,
    asphalt,
    road,
    dirtRoad,
    sidewalk,
    runway,
    helipad,
    roofTar,
    shingle: makeShingle("#383d44", 81, aniso),
    shingleBrown: makeShingle("#574134", 82, aniso),
    sidingCream: makeSiding("#d2cab9", 83, aniso),
    sidingSlate: makeSiding("#62788c", 84, aniso),
    sidingSage: makeSiding("#788a72", 85, aniso),
    sidingTerracotta: makeSiding("#b3745b", 86, aniso),
    interiorWall,
    woodPlank: makeWood("#7d5f3f", 87, aniso),
    woodDark: makeWood("#4d3926", 88, aniso),
    armyWall,
    camoTent,
    sandbag,
    hangarMetal: makeCorrugated("#767e85", 91, aniso, 0.55, 0.52),
    rustMetal: makeCorrugated("#7b4f39", 92, aniso, 0.78, 0.35),
    metalDark: new THREE.MeshStandardMaterial({ color: 0x2f353c, roughness: 0.45, metalness: 0.72 }),
    metalLight: new THREE.MeshStandardMaterial({ color: 0xb6bec6, roughness: 0.38, metalness: 0.62 }),
    craneYellow: new THREE.MeshStandardMaterial({ color: 0xd99b1e, roughness: 0.48, metalness: 0.35 }),
    redPaint: new THREE.MeshStandardMaterial({ color: 0xb83227, roughness: 0.48, metalness: 0.25 }),
    whitePaint: new THREE.MeshStandardMaterial({ color: 0xdce0e3, roughness: 0.55, metalness: 0.1 }),
    grassBerm: new THREE.MeshStandardMaterial({ color: 0x56693c, map: terrainDetail, roughness: 0.96 }),
    containers: [
      makeCorrugated("#9e352b", 121, aniso),
      makeCorrugated("#28557f", 122, aniso),
      makeCorrugated("#356946", 123, aniso),
      makeCorrugated("#bd8b28", 124, aniso),
      makeCorrugated("#5d646d", 125, aniso),
      makeCorrugated("#8a4b2a", 126, aniso),
    ],
    glassPane: new THREE.MeshStandardMaterial({
      color: 0x7fb3d5,
      roughness: 0.12,
      metalness: 0.4,
      transparent: true,
      opacity: 0.38,
    }),
    serverRack,
    emissiveWarm,
    emissiveRed,
    emissiveGreen,
    emissiveCyan,
    emissiveAmber,
    windowMaterials,
    wettableMaterials,
    setNightGlow: (amt: number) => {
      for (const m of windowMaterials) m.emissiveIntensity = 0.08 + amt * 1.45;
      emissiveWarm.emissiveIntensity = 0.5 + amt * 2.2;
    },
    setWetness: (amt: number) => {
      for (const w of wettableMaterials) {
        w.mat.roughness = w.baseRough * (1 - amt * 0.58);
      }
    },
  };
}

// Weapon camo texture generator (cached)
const camoTexCache = new Map<string, THREE.CanvasTexture>();
export function getCamoTexture(camo: CamoDef): THREE.CanvasTexture {
  const hit = camoTexCache.get(camo.id);
  if (hit) return hit;
  const [cv, ctx] = makeCanvas(256, 256);
  const rng = mulberry32(camo.id.split("").reduce((a, c) => a * 31 + c.charCodeAt(0), 7));
  ctx.fillStyle = camo.primary;
  ctx.fillRect(0, 0, 256, 256);

  if (camo.id === "carbon") {
    for (let y = 0; y < 256; y += 4) {
      ctx.fillStyle = y % 8 === 0 ? "rgba(255,255,255,0.03)" : "rgba(0,0,0,0.08)";
      ctx.fillRect(0, y, 256, 2);
    }
  } else if (camo.id === "arctic") {
    for (let i = 0; i < 90; i++) {
      ctx.fillStyle = rng() < 0.5 ? camo.secondary : camo.accent;
      ctx.fillRect(Math.floor(rng() * 16) * 16, Math.floor(rng() * 16) * 16, 16 + Math.floor(rng() * 2) * 16, 16);
    }
  } else if (camo.id === "crimson" || camo.id === "gold") {
    for (let i = 0; i < 28; i++) {
      ctx.fillStyle = rng() < 0.6 ? camo.secondary : camo.accent;
      ctx.beginPath();
      const x = rng() * 256, y = rng() * 256;
      ctx.moveTo(x, y);
      ctx.lineTo(x + 25 + rng() * 55, y - 15 + rng() * 30);
      ctx.lineTo(x + 10 + rng() * 30, y + 20 + rng() * 45);
      ctx.closePath();
      ctx.fill();
    }
  } else {
    for (let i = 0; i < 55; i++) {
      ctx.fillStyle = rng() < 0.55 ? camo.secondary : camo.accent;
      ctx.beginPath();
      ctx.ellipse(rng() * 256, rng() * 256, 14 + rng() * 28, 8 + rng() * 18, rng() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  addGrain(ctx, 256, 256, 14, 777);
  const tex = toTex(cv, true, true, 4);
  camoTexCache.set(camo.id, tex);
  return tex;
}

// ============================================================
// Safe Geometry Normalizer & World-Scale Box-UV Batcher
// ============================================================
export function normalizeForMerge(raw: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (!g.attributes.normal) g.computeVertexNormals();
  const count = g.attributes.position.count;
  if (!g.attributes.uv) {
    g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  // Strip any extra attributes so every merged geometry has identical keys
  for (const key of Object.keys(g.attributes)) {
    if (key !== "position" && key !== "normal" && key !== "uv") {
      g.deleteAttribute(key);
    }
  }
  g.clearGroups();
  return g;
}

/** Creates a box whose UVs are scaled to world meters (tileU, tileV = meters per texture repeat) */
export function makeTiledBox(w: number, h: number, d: number, tileU = 4, tileV = 4): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const nrm = g.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(nrm.getX(i));
    const ny = Math.abs(nrm.getY(i));
    let su = w;
    let sv = h;
    if (nx > 0.5) { su = d; sv = h; }
    else if (ny > 0.5) { su = w; sv = d; }
    uv.setXY(i, (uv.getX(i) * su) / tileU, (uv.getY(i) * sv) / tileV);
  }
  return g;
}

export class MeshBatcher {
  private buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
  private noShadowBuckets = new Map<THREE.Material, THREE.BufferGeometry[]>();

  add(mat: THREE.Material, geo: THREE.BufferGeometry, castShadow = true) {
    const target = castShadow ? this.buckets : this.noShadowBuckets;
    let list = target.get(mat);
    if (!list) {
      list = [];
      target.set(mat, list);
    }
    list.push(normalizeForMerge(geo));
    geo.dispose();
  }

  flush(parent: THREE.Group, enableShadows: boolean) {
    const emit = (map: Map<THREE.Material, THREE.BufferGeometry[]>, cast: boolean) => {
      for (const [mat, geos] of map) {
        if (geos.length === 0) continue;
        // Chunk huge batches so each mesh stays cache-friendly
        const CHUNK = 900;
        for (let i = 0; i < geos.length; i += CHUNK) {
          const slice = geos.slice(i, i + CHUNK);
          const merged = mergeGeometries(slice, false);
          for (const g of slice) g.dispose();
          if (!merged) continue;
          merged.computeBoundingSphere();
          const mesh = new THREE.Mesh(merged, mat);
          mesh.castShadow = enableShadows && cast;
          mesh.receiveShadow = true;
          parent.add(mesh);
        }
      }
      map.clear();
    };
    emit(this.buckets, true);
    emit(this.noShadowBuckets, false);
  }
}
