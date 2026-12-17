// ============================================================
// PIPELINE — renderer, image-based lighting and post-processing
// ============================================================
//
// Everything that turns three.js from "coloured polygons" into a modern-looking
// frame lives here:
//
//  * a WebGLRenderer configured for physically plausible output (ACES filmic
//    tone mapping, sRGB output, soft PCF shadows),
//  * image-based lighting generated with `PMREMGenerator` from the three
//    shipped HDRIs (day, overcast, night) — the weather system picks one, so
//    concrete, wet asphalt and gunmetal pick up real sky reflections,
//  * a quality-gated post chain: render pass → bloom (high only) → vignette →
//    output pass. `low` bypasses the composer entirely and renders straight to
//    the canvas, so the cheapest preset really is the cheapest preset.
//
// The composer, the PMREM render targets and every environment texture are
// disposed with the match; the soak asserts the scene returns to its baseline
// after `dispose()`.

import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import type { AssetManager, SkyKind } from "./assets";
import { gasGrade } from "./gasmask";

export type QualitySetting = "low" | "medium" | "high";

export function normalizeQuality(quality: string): QualitySetting {
  return quality === "low" ? "low" : quality === "high" ? "high" : "medium";
}

/** Which HDRI a weather condition resolves to. */
export function skyKindFor(weather: string): SkyKind {
  if (weather === "dusk" || weather === "night") return "night";
  if (weather === "fog" || weather === "rain") return "overcast";
  return "day";
}

/** Per-quality post-processing budget. */
export interface PostBudget {
  composer: boolean;
  bloom: boolean;
  vignette: boolean;
  bloomStrength: number;
  vignetteStrength: number;
}

/**
 * Bloom calibration (Phase 4B.0).
 *
 * The threshold is the whole point: at `1.0` the pass also picks up sunlit
 * sand, concrete and the sky, which is what turned the picture into a glowing
 * haze. At `1.15` only true HDR emissives — muzzle flashes (26), street lamps
 * (2.2 emissive), bunker lights, explosions (up to 90) and the sun disc — cross
 * it, so the ground never blooms. Strength stays under 0.30 to keep the effect
 * a highlight, not a filter.
 */
export const BLOOM_THRESHOLD = 1.15;
export const BLOOM_RADIUS = 0.62;
export const BLOOM_MIN_STRENGTH = 0.18;
export const BLOOM_MAX_STRENGTH = 0.30;

export function postBudget(quality: QualitySetting): PostBudget {
  switch (quality) {
    case "low":
      return { composer: false, bloom: false, vignette: false, bloomStrength: 0, vignetteStrength: 0 };
    case "medium":
      return { composer: true, bloom: false, vignette: true, bloomStrength: 0, vignetteStrength: 0.24 };
    default:
      return { composer: true, bloom: true, vignette: true, bloomStrength: 0.24, vignetteStrength: 0.30 };
  }
}

const VIGNETTE_SHADER = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uStrength: { value: 0.3 },
    uTint: { value: new THREE.Color(0x05070a) },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uStrength;
    uniform vec3 uTint;
    varying vec2 vUv;
    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      vec2 centred = vUv - 0.5;
      float radius = length(centred) * 1.4142;
      float vignette = smoothstep(1.05, 0.25, radius);
      vec3 graded = mix(uTint, texel.rgb, mix(1.0, vignette, uStrength));
      gl_FragColor = vec4(graded, texel.a);
    }
  `,
};

export interface PipelineOptions {
  canvas: HTMLCanvasElement;
  quality: string;
  assets: AssetManager;
  scene: THREE.Scene;
  camera: THREE.Camera;
}

export class RenderPipeline {
  readonly renderer: THREE.WebGLRenderer;
  /** Which IBL environment is currently bound (`null` until one loads). */
  environmentKind: SkyKind | null = null;

  private readonly assets: AssetManager;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.Camera;
  private readonly pmrem: THREE.PMREMGenerator;
  private readonly envTargets: THREE.WebGLRenderTarget[] = [];
  private readonly environments = new Map<SkyKind, THREE.Texture>();
  private readonly backgroundSources = new Map<SkyKind, THREE.Texture>();
  private readonly pending = new Set<SkyKind>();

  private composer: EffectComposer | null = null;
  private renderPass: RenderPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private vignettePass: ShaderPass | null = null;
  private outputPass: OutputPass | null = null;

  private quality: QualitySetting;
  private width = 1;
  private height = 1;
  private pixelRatio = 1;
  private disposed = false;
  /** 0..1 gas exposure, applied to the vignette (task 5F). */
  private gasAmount = 0;
  private environmentIntensity = 0.4;
  private backgroundIntensity = 0.55;
  private backgroundVisible = true;

  constructor(options: PipelineOptions) {
    this.assets = options.assets;
    this.scene = options.scene;
    this.camera = options.camera;
    this.quality = normalizeQuality(options.quality);

    const renderer = new THREE.WebGLRenderer({
      canvas: options.canvas,
      antialias: this.quality !== "low",
      powerPreference: "high-performance",
      stencil: false,
    });
    this.renderer = renderer;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1;
    renderer.shadowMap.enabled = this.quality !== "low";
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.pmrem.compileEquirectangularShader();

    this.applyQuality(this.quality);
  }

  /** Rebuilds the composer for a quality preset (only on a settings change). */
  applyQuality(quality: string): void {
    this.quality = normalizeQuality(quality);
    const budget = postBudget(this.quality);
    this.disposeComposer();

    this.renderer.shadowMap.enabled = this.quality !== "low";
    if (!budget.composer) return;

    const target = new THREE.WebGLRenderTarget(this.width, this.height, {
      type: THREE.HalfFloatType,
      samples: this.quality === "high" ? 4 : 0,
    });
    const composer = new EffectComposer(this.renderer, target);
    composer.setPixelRatio(this.pixelRatio);
    composer.setSize(this.width, this.height);
    composer.addPass(new RenderPass(this.scene, this.camera));

    if (budget.bloom) {
      const bloom = new UnrealBloomPass(
        new THREE.Vector2(this.width, this.height),
        budget.bloomStrength,
        BLOOM_RADIUS,
        BLOOM_THRESHOLD,
      );
      composer.addPass(bloom);
      this.bloomPass = bloom;
    }

    if (budget.vignette) {
      const vignette = new ShaderPass(VIGNETTE_SHADER);
      vignette.uniforms.uStrength.value = budget.vignetteStrength;
      composer.addPass(vignette);
      this.vignettePass = vignette;
    }

    const output = new OutputPass();
    composer.addPass(output);
    this.outputPass = output;
    this.composer = composer;
  }

  private disposeComposer(): void {
    this.composer?.dispose();
    this.renderPass?.dispose();
    this.bloomPass?.dispose();
    this.vignettePass?.dispose();
    this.outputPass?.dispose();
    this.composer = null;
    this.renderPass = null;
    this.bloomPass = null;
    this.vignettePass = null;
    this.outputPass = null;
  }

  /**
   * Grades the screen for gas exposure (task 5F).
   *
   * 0 is the match's normal vignette, 1 is "you are standing in the cloud": the
   * tint goes red and the vignette tightens. Called every frame from the zone
   * damage path, so it only writes two uniforms.
   */
  setGasGrade(amount: number): void {
    const k = Number.isFinite(amount) ? Math.max(0, Math.min(1, amount)) : 0;
    if (Math.abs(k - this.gasAmount) < 0.002) return;
    this.gasAmount = k;
    const grade = gasGrade(k, postBudget(this.quality).vignetteStrength);
    const pass = this.vignettePass;
    if (!pass) return;
    pass.uniforms.uTint.value.setRGB(grade.tint.r, grade.tint.g, grade.tint.b);
    pass.uniforms.uStrength.value = grade.strength;
  }

  setSize(width: number, height: number, pixelRatio?: number): void {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    if (pixelRatio !== undefined) this.pixelRatio = pixelRatio;
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(this.width, this.height, false);
    if (this.composer !== null) {
      this.composer.setPixelRatio(this.pixelRatio);
      this.composer.setSize(this.width, this.height);
    }
    this.bloomPass?.setSize(this.width, this.height);
  }

  /**
   * Selects the IBL environment for a weather condition. The HDRI is decoded
   * once, pre-filtered once (PMREM) and cached per kind; a swap is a pointer
   * assignment, never a reload.
   */
  setEnvironment(kind: SkyKind, intensity = 0.4, background = true, bgIntensity = 0.55): void {
    this.environmentIntensity = intensity;
    this.backgroundIntensity = bgIntensity;
    this.backgroundVisible = background;
    const cached = this.environments.get(kind);
    if (cached !== undefined) {
      this.bindEnvironment(kind, cached);
      return;
    }
    if (this.pending.has(kind) || this.disposed) return;
    this.pending.add(kind);
    void this.assets.loadSky(kind).then((source) => {
      this.pending.delete(kind);
      if (this.disposed) {
        source?.dispose();
        return;
      }
      if (source === null) return;
      const target = this.pmrem.fromEquirectangular(source);
      this.envTargets.push(target);
      this.environments.set(kind, target.texture);
      this.backgroundSources.set(kind, source);
      this.bindEnvironment(kind, target.texture);
    });
  }

  private bindEnvironment(kind: SkyKind, envMap: THREE.Texture): void {
    this.environmentKind = kind;
    this.scene.environment = envMap;
    this.scene.environmentIntensity = this.environmentIntensity;
    const source = this.backgroundSources.get(kind) ?? null;
    this.scene.background = this.backgroundVisible ? source : null;
    // The sky itself is dimmer than the bounce: a full-intensity daytime HDRI
    // as a background is several stops hotter than any surface in the frame.
    this.scene.backgroundIntensity = this.backgroundIntensity;
    this.scene.backgroundBlurriness = 0.16;
  }

  /** Re-applies the current environment after a weather/exposure change. */
  refreshEnvironment(intensity: number, background: boolean, bgIntensity = 0.55): void {
    this.environmentIntensity = intensity;
    this.backgroundIntensity = bgIntensity;
    this.backgroundVisible = background;
    const kind = this.environmentKind;
    if (kind === null) return;
    const envMap = this.environments.get(kind);
    if (envMap === undefined) return;
    this.bindEnvironment(kind, envMap);
  }

  setExposure(value: number): void {
    this.renderer.toneMappingExposure = value;
  }

  render(): void {
    if (this.composer !== null) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.disposeComposer();
    for (const target of this.envTargets) target.dispose();
    this.envTargets.length = 0;
    this.environments.clear();
    this.backgroundSources.clear();
    this.scene.environment = null;
    this.scene.background = null;
    this.pmrem.dispose();
    this.renderer.dispose();
  }

  get currentQuality(): QualitySetting {
    return this.quality;
  }

  get usesComposer(): boolean {
    return this.composer !== null;
  }

  get usesBloom(): boolean {
    return this.bloomPass !== null;
  }
}
