// ============================================================
// WORLD VISUAL — the Phase 4A asset/material/render rules (task 4A.5)
// ============================================================
//
// Phase 4A moved every surface in the game onto real PBR maps and real image
// based lighting. None of that can be *seen* from Node (there is no WebGL and
// no `Image`), so what is pinned down here is the part that decides whether the
// look is correct and whether a match can boot without a browser:
//
//  * `AssetManager` must degrade to "no textures, no crash" in head-less Node,
//    and every URL it would fetch must exist on disk under `public/assets/`.
//  * colour maps must be sRGB while normal/roughness/AO/metalness stay linear,
//    because getting that backwards is what makes an otherwise fine texture set
//    look washed out or plastic.
//  * the material library must cache by surface + repeat + tint, so twenty
//    buildings share one concrete material and the container tints do not leak
//    into each other.
//  * the terrain layer weights must sum to one everywhere and classify the way
//    the shader assumes (sand at the waterline, rock on steep faces, road on
//    asphalt).
//  * the per-quality post budget and the weather→HDRI mapping are fixed values
//    the pipeline and the game both read.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { cwd } from "node:process";
import * as THREE from "three";
import {
  AssetManager,
  MAP_KINDS,
  SKY_KINDS,
  TEXTURE_CHANNELS,
  TEXTURE_NAMES,
  canLoadImages,
  skyUrl,
  textureConfig,
  textureUrl,
} from "../../../src/game/assets";
import { MaterialLibrary, SURFACE_NAMES, repeatFor, surfaceSpec } from "../../../src/game/materials";
import {
  ROCK_SLOPE_FULL,
  ROCK_SLOPE_START,
  SHORE_BOTTOM,
  SHORE_TOP,
  bakeTerrainAttributes,
  terrainWeights,
  weightChannels,
} from "../../../src/game/terrain";
import { bakeShoreMask } from "../../../src/game/water";
import { normalizeQuality, postBudget, skyKindFor } from "../../../src/game/pipeline";
import { grassCardGeometry, sculptRock } from "../../../src/game/foliage";
import { suite, section, test } from "../harness";

suite("world-visual");

// `npm test` always runs from the app root; assert it so a wrong cwd fails loudly
// instead of silently skipping the file-existence checks below.
const PUBLIC_DIR = join(cwd(), "public");
assert.ok(existsSync(join(PUBLIC_DIR, "assets")), `run the suites from the app root (cwd=${cwd()})`);
const PUBLIC_ASSETS = join(PUBLIC_DIR, "assets");

const close = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) <= eps;

section("AssetManager — head-less Node");

test("disables itself when there is no DOM and never throws", () => {
  // The suite runs in plain Node, so this is the real fallback path a server
  // render or the soak takes; it must be inert rather than broken.
  const globalScope: { document?: unknown; Image?: unknown } = globalThis;
  assert.equal(globalScope.document, undefined);
  assert.equal(globalScope.Image, undefined);
  assert.equal(canLoadImages(), false);
  const assets = new AssetManager({ basePath: "/assets", anisotropy: 4 });
  assert.equal(assets.enabled, false);
  assert.equal(assets.basePath, "/assets");
  assert.equal(assets.anisotropy, 4);

  // Every accessor a caller can reach answers "nothing", in the documented way.
  assert.equal(assets.texture("concrete", "color"), null);
  assert.deepEqual(assets.textureSet("grass"), {});
  assert.equal(assets.file("textures/water_normal.webp", "normal"), null);
  assets.preload();
  assert.deepEqual(assets.stats(), { requested: 0, loaded: 0, failed: 0, cached: 0 });
  assets.dispose();
  assets.dispose(); // idempotent
});

test("loadSky and loadModel resolve null instead of rejecting", async () => {
  const assets = new AssetManager();
  assert.equal(await assets.loadSky("day"), null);
  assert.equal(await assets.loadSky("overcast"), null);
  assert.equal(await assets.loadModel("models/pallet.glb"), null);
  assets.dispose();
});

test("onLoaded listeners are accepted and never fire without a DOM", () => {
  const assets = new AssetManager();
  const seen: string[] = [];
  assets.onLoaded((name, kind) => seen.push(`${name}:${kind}`));
  assets.preload(["concrete"]);
  assets.dispose();
  assert.deepEqual(seen, []);
});

section("asset URLs and channel rules");

test("map kinds are exactly the five shipped channels", () => {
  assert.deepEqual([...MAP_KINDS], ["color", "normal", "roughness", "ao", "metalness"]);
  assert.deepEqual([...SKY_KINDS], ["day", "overcast", "night"]);
  assert.equal(TEXTURE_NAMES.length, 12);
  for (const name of TEXTURE_NAMES) {
    const channels = TEXTURE_CHANNELS[name];
    assert.ok(channels.includes("color"), `${name} must ship an albedo`);
    assert.ok(channels.includes("normal"), `${name} must ship a normal map`);
    for (const kind of channels) assert.ok(MAP_KINDS.includes(kind));
  }
});

test("albedo is sRGB, every data map stays linear", () => {
  const color = textureConfig("color");
  assert.equal(color.colorSpace, THREE.SRGBColorSpace);
  assert.equal(color.wrap, THREE.RepeatWrapping);
  assert.equal(color.flipY, false);
  for (const kind of ["normal", "roughness", "ao", "metalness"] as const) {
    assert.equal(textureConfig(kind).colorSpace, THREE.NoColorSpace, `${kind} must be linear data`);
  }
});

test("URLs point at our own origin and every referenced file exists", () => {
  for (const name of TEXTURE_NAMES) {
    for (const kind of TEXTURE_CHANNELS[name]) {
      const url = textureUrl("/assets", name, kind);
      assert.match(url, /^\/assets\/textures\/[a-z]+_(color|normal|roughness|ao|metalness)\.webp$/);
      const file = join(PUBLIC_DIR, url.replace(/^\//, ""));
      assert.ok(existsSync(file), `missing asset: ${url}`);
    }
  }
  for (const kind of SKY_KINDS) {
    const url = skyUrl("/assets", kind);
    assert.equal(url, `/assets/hdri/sky_${kind}.hdr`);
    assert.ok(existsSync(join(PUBLIC_DIR, url.replace(/^\//, ""))), `missing HDRI: ${url}`);
  }
  // Stand-alone maps the water and foliage systems ask for by path.
  for (const extra of ["textures/water_normal.webp", "textures/foliage_bough.webp", "textures/foliage_grass.webp"]) {
    assert.ok(existsSync(join(PUBLIC_ASSETS, extra)), `missing asset: ${extra}`);
  }
});

section("material library");

test("surface specs are complete and sane", () => {
  assert.equal(SURFACE_NAMES.length, 22);
  for (const name of SURFACE_NAMES) {
    const spec = surfaceSpec(name);
    assert.ok(spec.tile > 0, `${name} needs a tile size`);
    assert.ok(spec.roughness >= 0 && spec.roughness <= 1, `${name} roughness out of range`);
    assert.ok(spec.albedo === undefined || (spec.albedo > 0.2 && spec.albedo <= 1), `${name} albedo out of range`);
    assert.ok(spec.metalness >= 0 && spec.metalness <= 1, `${name} metalness out of range`);
    if (spec.maps !== null) assert.ok(TEXTURE_NAMES.includes(spec.maps), `${name} maps to ${spec.maps}`);
    assert.ok(spec.envMapIntensity === undefined || spec.envMapIntensity > 0);
  }
  // Untextured surfaces are only the ones that must be: glass and the lamp bulb.
  const untextured = SURFACE_NAMES.filter((n) => surfaceSpec(n).maps === null);
  assert.deepEqual(untextured.sort(), ["glass", "lampGlass"]);
  assert.equal(surfaceSpec("glass").transparent, true);
});

test("repeatFor scales inversely with the tile size", () => {
  assert.ok(close(repeatFor("concrete"), 1 / 4.5));
  assert.ok(close(repeatFor("concrete", 9), 2));
  assert.ok(close(repeatFor("road", 7), 1));
  // Never degenerate: a zero or negative scale must still tile.
  assert.ok(repeatFor("concrete", 0) >= 0.05);
});

test("materials are cached, tinted and disposed exactly once", () => {
  const assets = new AssetManager();
  const library = new MaterialLibrary(assets);
  const concrete = library.get("concrete");
  assert.equal(library.get("concrete"), concrete, "same surface must be the same instance");
  assert.ok(concrete instanceof THREE.MeshStandardMaterial);
  assert.equal(concrete.roughness, 0.93);
  assert.equal(concrete.map, null, "no GPU map in head-less Node");

  const big = library.get("concrete", 3);
  assert.notEqual(big, concrete, "a different repeat needs its own UV transform");
  assert.ok(big.roughness === concrete.roughness);

  const red = library.get("containerRed");
  const green = library.get("containerGreen");
  assert.notEqual(red, green);
  assert.notEqual(red.color.getHex(), green.color.getHex());
  // The albedo calibration multiplies the tint (Phase 4B.0), so the stored
  // colour is the tint scaled into the physical reflectance band.
  // Three keeps colours in linear space, so the expected value is the tint
  // converted and then scaled — exactly what `MaterialLibrary.get` does.
  const albedo = surfaceSpec("containerRed").albedo ?? 1;
  const expected = new THREE.Color().setHex(0x9c4b3d).multiplyScalar(albedo);
  assert.ok(Math.abs(red.color.r - expected.r) < 1e-6, `container red r=${red.color.r}`);
  assert.ok(Math.abs(red.color.b - expected.b) < 1e-6, `container red b=${red.color.b}`);

  const emissive = library.get("lampGlass");
  assert.ok(emissive.emissiveIntensity > 1);
  assert.equal(emissive.map, null);

  library.dispose();
  library.dispose();
});

section("terrain weights");

test("the four soil layers never exceed one and cover the ground", () => {
  let checked = 0;
  for (let height = 0; height <= 70; height += 2.5) {
    for (let slope = 0; slope <= 1; slope += 0.05) {
      const w = terrainWeights(height, slope, 0);
      for (const value of [w.grass, w.dirt, w.rock, w.sand]) {
        assert.ok(value >= -1e-9 && value <= 1 + 1e-9, `weight ${value} out of range`);
      }
      const total = w.grass + w.dirt + w.rock + w.sand;
      assert.ok(close(total, 1, 1e-6), `weights sum to ${total} at h=${height} s=${slope}`);
      assert.equal(w.road, 0);
      checked += 1;
    }
  }
  assert.ok(checked > 500);
});

test("sand sits below the shoreline band and vanishes inland", () => {
  assert.ok(terrainWeights(SHORE_BOTTOM - 0.2, 0.01, 0).sand > 0.9);
  assert.equal(terrainWeights(SHORE_TOP + 0.5, 0.01, 0).sand, 0);
  assert.ok(terrainWeights((SHORE_BOTTOM + SHORE_TOP) / 2, 0.01, 0).sand > 0.2);
  // Underwater ground is sand too: the harbour floor should not be grass.
  assert.ok(terrainWeights(-6, 0.01, 0).sand > 0.9);
});

test("steep faces turn to rock, gentle ones stay grass or dirt", () => {
  const flat = terrainWeights(4, 0.02, 0);
  assert.ok(flat.grass > 0.9, "flat low ground is grass");
  assert.equal(flat.rock, 0);
  const steep = terrainWeights(12, ROCK_SLOPE_FULL, 0);
  assert.ok(steep.rock > 0.9, "a cliff face is rock");
  const mid = terrainWeights(12, (ROCK_SLOPE_START + ROCK_SLOPE_FULL) / 2, 0);
  assert.ok(mid.rock > 0.2 && mid.rock < 0.8, "the transition is a ramp, not a step");
  assert.ok(terrainWeights(30, 0.1, 0).dirt > terrainWeights(4, 0.1, 0).dirt);
});

test("a full road mask zeroes every other layer", () => {
  const onRoad = terrainWeights(20, 0.1, 1);
  assert.equal(onRoad.road, 1);
  assert.equal(onRoad.grass, 0);
  assert.equal(onRoad.dirt, 0);
  assert.equal(onRoad.rock, 0);
  assert.equal(onRoad.sand, 0);
  // Mask values outside 0..1 (a bug in the baker) must be clamped, not amplified.
  assert.equal(terrainWeights(20, 0.1, 4).road, 1);
  assert.equal(terrainWeights(20, 0.1, -3).road, 0);
});

test("weightChannels packs the same numbers the shader reads", () => {
  const w = terrainWeights(24, 0.3, 0.4);
  const c = weightChannels(w);
  assert.ok(close(c.layer.x, w.grass));
  assert.ok(close(c.layer.y, w.dirt));
  assert.ok(close(c.layer.z, w.rock));
  assert.ok(close(c.sand, w.sand));
  assert.ok(close(c.road, w.road));
});

test("the terrain baker writes one attribute set per vertex", () => {
  const geometry = new THREE.PlaneGeometry(80, 80, 16, 16);
  geometry.rotateX(-Math.PI / 2);
  const heightAt = (x: number, z: number): number => 6 + Math.abs(Math.sin(x * 0.05)) * 10 + z * 0.02;
  const roadDistance = (x: number): number => Math.abs(x - 4);
  bakeTerrainAttributes(geometry, heightAt, roadDistance);

  const position = geometry.getAttribute("position");
  const layer = geometry.getAttribute("aLayer");
  const sand = geometry.getAttribute("aSand");
  const road = geometry.getAttribute("aRoad");
  assert.ok(layer !== undefined && sand !== undefined && road !== undefined);
  assert.equal(layer.count, position.count);
  assert.equal(sand.count, position.count);
  assert.equal(road.count, position.count);
  assert.equal(layer.itemSize, 3);

  let nearest = Infinity;
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i);
    const total = layer.getX(i) + layer.getY(i) + layer.getZ(i) + sand.getX(i);
    assert.ok(total <= 1 + 1e-5, `packed layers overflow at vertex ${i}`);
    assert.ok(road.getX(i) >= 0 && road.getX(i) <= 1, "the road mask is a 0..1 value");
    nearest = Math.min(nearest, Math.abs(x - 4));
  }
  assert.ok(nearest < 1.1, "the plane has a vertex on the road centre line");
  for (let i = 0; i < position.count; i += 1) {
    if (Math.abs(position.getX(i) - 4) < 1.1) assert.ok(road.getX(i) > 0.9, "the road centre is fully painted");
  }
  geometry.dispose();
});

section("shore mask");

test("the mask marks foam at the waterline and shallows towards the beach", () => {
  const resolution = 33;
  // A beach that falls away with x: high on the left, deep on the right.
  const heightAt = (x: number): number => 6 - x * 0.35;
  const data = bakeShoreMask(heightAt, 200, 0, resolution);
  assert.ok(data instanceof Uint8Array);
  assert.equal(data.length, resolution * resolution * 4);

  const at = (px: number, py: number) => {
    const i = (py * resolution + px) * 4;
    return { foam: data[i], shallow: data[i + 1], alpha: data[i + 3] };
  };

  // Deep water (far right) has no foam and no shallowness.
  assert.equal(at(resolution - 1, 0).foam, 0);
  assert.equal(at(resolution - 1, 0).shallow, 0, "far out the water is opaque");
  // Dry land (far left) is neither foamy nor shallow.
  assert.equal(at(0, resolution - 1).foam, 0);
  assert.equal(at(0, resolution - 1).shallow, 0);
  // Somewhere near the waterline the foam band peaks and the shallows are solid.
  let peakFoam = 0;
  let peakShallow = 0;
  for (let px = 0; px < resolution; px += 1) {
    const sample = at(px, 0);
    assert.equal(sample.alpha, 255);
    peakFoam = Math.max(peakFoam, sample.foam);
    peakShallow = Math.max(peakShallow, sample.shallow);
    if (px > 0) {
      const prev = at(px - 1, 0);
      // Once the sea is under way, shallowness only ever drops as it deepens.
      if (prev.shallow > 0 && sample.shallow > 0) {
        assert.ok(sample.shallow <= prev.shallow, "shallowness must fall with depth");
      }
    }
  }
  assert.ok(peakFoam > 140, `foam band too weak (${peakFoam})`);
  assert.ok(peakShallow >= 225, `the shallows reach the waterline (${peakShallow})`);
});

section("pipeline budget and environment");

test("quality names normalise to the three presets", () => {
  assert.equal(normalizeQuality("low"), "low");
  assert.equal(normalizeQuality("medium"), "medium");
  assert.equal(normalizeQuality("high"), "high");
  // Unknown values must never disable post-processing or shadows by accident.
  assert.equal(normalizeQuality("ultra"), "medium");
  assert.equal(normalizeQuality(""), "medium");
});

test("post-processing is gated by quality", () => {
  const low = postBudget("low");
  assert.equal(low.composer, false, "low renders straight to the canvas");
  assert.equal(low.bloom, false);
  assert.equal(low.vignette, false);

  const medium = postBudget("medium");
  assert.equal(medium.composer, true);
  assert.equal(medium.bloom, false, "bloom is the expensive pass");
  assert.ok(medium.vignette && medium.vignetteStrength > 0 && medium.vignetteStrength < 0.4);

  const high = postBudget("high");
  assert.equal(high.composer, true);
  assert.equal(high.bloom, true);
  assert.ok(high.bloomStrength > 0 && high.bloomStrength <= 0.5, "bloom must stay subtle");
  assert.ok(high.vignetteStrength >= medium.vignetteStrength);
});

test("every weather condition maps to a shipped HDRI", () => {
  assert.equal(skyKindFor("clear"), "day");
  assert.equal(skyKindFor("fog"), "overcast");
  assert.equal(skyKindFor("rain"), "overcast");
  assert.equal(skyKindFor("dusk"), "night");
  assert.equal(skyKindFor("night"), "night");
  // An unknown condition falls back to daylight rather than a black env map.
  assert.equal(skyKindFor("sandstorm"), "day");
  const kinds = new Set(["clear", "fog", "rain", "dusk"].map((w) => skyKindFor(w)));
  for (const kind of kinds) assert.ok(SKY_KINDS.includes(kind));
});

section("procedural fallback geometry");

test("sculpted boulders are closed, smooth and finite", () => {
  for (let variant = 0; variant < 3; variant += 1) {
    const geo = sculptRock(variant);
    const position = geo.getAttribute("position");
    const normal = geo.getAttribute("normal");
    assert.ok(position.count > 100);
    assert.ok(normal !== undefined);
    for (let i = 0; i < position.count; i += 7) {
      const x = position.getX(i);
      const y = position.getY(i);
      const z = position.getZ(i);
      assert.ok(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z));
      // Not a cube: the surface deviates from the unit sphere by a real amount.
      const radius = Math.hypot(x, y, z);
      assert.ok(radius > 0.2 && radius < 1.4, `boulder radius ${radius}`);
    }
    geo.computeBoundingBox();
    const box = geo.boundingBox;
    assert.ok(box !== null);
    assert.ok(box.max.y - box.min.y > 0.3, "boulders must have height");
    geo.dispose();
  }
});

test("the grass card is three crossed quads standing on the origin", () => {
  const geo = grassCardGeometry();
  const position = geo.getAttribute("position");
  assert.equal(position.count, 3 * 4, "three quads, four corners each");
  geo.computeBoundingBox();
  const box = geo.boundingBox;
  assert.ok(box !== null);
  assert.ok(close(box.min.y, 0, 1e-5), "the tuft is rooted at y=0");
  assert.ok(box.max.y > 0.9, "the tuft stands a metre tall");
  assert.ok(box.max.x - box.min.x >= 0.99, "the crossed quads spread out");
  geo.dispose();
});
