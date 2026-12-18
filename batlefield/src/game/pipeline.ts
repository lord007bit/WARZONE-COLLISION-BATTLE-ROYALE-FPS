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
import { exposureFor } from "./lighting";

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
 * Bloom calibration (Phase 4B.0, re-tightened by 5G.0).
 *
 * The threshold is the whole point: at `1.0` the pass also picks up sunlit
 * sand, concrete and the sky, which is what turned the picture into a glowing
 * haze. Phase 4B set 1.15; Wave II then added two bright screen-space effects
 * (an additive gas wall and a 52 %-white cloud deck) whose edges sat right on
 * that threshold, so bloom re-introduced the haze around them. 5G.0 raises the
 * threshold to 1.35 — safely above a sunlit sand highlight but still under a
 * muzzle flash (26), a lamp (2.2 emissive) or an explosion (90) — and drops the
 * strength to 0.20 so the effect is a highlight, not a filter.
 */
export const BLOOM_THRESHOLD = 1.35;
export const BLOOM_RADIUS = 0.62;
export const BLOOM_MIN_STRENGTH = 0.14;
export const BLOOM_MAX_STRENGTH = 0.22;

/**
 * The composer chain, as data.
 *
 * Exported (and used by `applyQuality`) so `lighting.test.ts` can assert the
 * structural invariants the playtest depends on — `OutputPass` is always the
 * final pass, bloom always precedes the grade, and `low` has no composer at all —
 * without constructing a `WebGLRenderer`, which needs a real GPU.
 */
export type ComposerPass = "render" | "bloom" | "vignette" | "output";

export function composerPlan(quality: QualitySetting): readonly ComposerPass[] {
  const budget = postBudget(quality);
  if (!budget.composer) return [];
  const plan: ComposerPass[] = ["render"];
  if (budget.bloom) plan.push("bloom");
  if (budget.vignette) plan.push("vignette");
  plan.push("output");
  return plan;
}

export function postBudget(quality: QualitySetting): PostBudget {
  switch (quality) {
    case "low":
      return { composer: false, bloom: false, vignette: false, bloomStrength: 0, vignetteStrength: 0 };
    case "medium":
      return { composer: true, bloom: false, vignette: true, bloomStrength: 0, vignetteStrength: 0.24 };
    default:
      return { composer: true, bloom: true, vignette: true, bloomStrength: 0.20, vignetteStrength: 0.30 };
  }
}

// ------------------------------------------------------------
// auto quality (task 5N)
// ------------------------------------------------------------
//
// The stepper is a *pure function of frame time*: no timers, no `Date.now()`, no
// reading the GPU. That is what makes it testable and what keeps it honest — a
// frame either took longer than 19 ms or it did not.
//
// Rules, in order:
//   * 19 ms (≈52 fps) sustained for 3 s → step one tier down;
//   * 12 ms (≈83 fps) sustained for 12 s → step one tier up;
//   * every step starts a cooldown, so a machine that sits exactly on a
//     boundary cannot oscillate (hysteresis);
//   * a locked stepper (the player chose a quality in Settings) never moves.
//
// The asymmetry is intentional: drop fast, climb slowly.

export interface QualityStepState {
  quality: QualitySetting;
  /** Slow time accumulated towards a step down, in ms. */
  slowMs: number;
  /** Fast time accumulated towards a step up, in ms. */
  fastMs: number;
  /** Post-step cooldown, in ms; nothing accumulates while it is positive. */
  cooldownMs: number;
  /** True when the player pinned the quality in Settings. */
  locked: boolean;
  /** How many automatic steps have happened (telemetry). */
  steps: number;
}

export const AUTO_QUALITY = {
  /** A frame above this is "slow". */
  slowFrameMs: 19,
  /** …and this much slow time steps down one tier. */
  slowForMs: 3_000,
  /** A frame below this is "fast". */
  fastFrameMs: 12,
  /** …and this much fast time steps back up. */
  fastForMs: 12_000,
  /** Quiet period after any step, so the two thresholds cannot ping-pong. */
  cooldownMs: 5_000,
} as const;

export const QUALITY_ORDER: readonly QualitySetting[] = ["low", "medium", "high"];

export function createQualityState(quality: string, locked = false): QualityStepState {
  return { quality: normalizeQuality(quality), slowMs: 0, fastMs: 0, cooldownMs: 0, locked, steps: 0 };
}

/**
 * Feeds one frame to the stepper.
 *
 * `frameMs` is the wall-clock frame time and `dtMs` the same frame in ms; both
 * are needed because a *stutter* must count for its real duration while a
 * paused tab (a 4-second frame) must not instantly drop a tier — frames longer
 * than `AUTO_QUALITY.slowFrameMs * 8` are treated as a hitch and ignored.
 */
export function stepQuality(
  state: QualityStepState,
  frameMs: number,
  dtMs: number = frameMs,
): { state: QualityStepState; changed: boolean } {
  if (state.locked) return { state, changed: false };
  if (!Number.isFinite(frameMs) || !Number.isFinite(dtMs) || frameMs <= 0 || dtMs <= 0) {
    return { state, changed: false };
  }
  // Ignore tab-switch hitches: they say nothing about the machine.
  if (frameMs > AUTO_QUALITY.slowFrameMs * 8) return { state, changed: false };

  const cool = Math.max(0, state.cooldownMs - dtMs);
  if (cool > 0) {
    return { state: { ...state, cooldownMs: cool }, changed: false };
  }

  if (frameMs > AUTO_QUALITY.slowFrameMs) {
    const slowMs = state.slowMs + dtMs;
    if (slowMs < AUTO_QUALITY.slowForMs) {
      return { state: { ...state, slowMs, fastMs: 0, cooldownMs: 0 }, changed: false };
    }
    const next = downOne(state.quality);
    return {
      state: { quality: next, slowMs: 0, fastMs: 0, cooldownMs: AUTO_QUALITY.cooldownMs, locked: false, steps: state.steps + 1 },
      changed: next !== state.quality,
    };
  }

  if (frameMs < AUTO_QUALITY.fastFrameMs) {
    const fastMs = state.fastMs + dtMs;
    if (fastMs < AUTO_QUALITY.fastForMs) {
      return { state: { ...state, fastMs, slowMs: 0, cooldownMs: 0 }, changed: false };
    }
    const next = upOne(state.quality);
    return {
      state: { quality: next, slowMs: 0, fastMs: 0, cooldownMs: AUTO_QUALITY.cooldownMs, locked: false, steps: state.steps + 1 },
      changed: next !== state.quality,
    };
  }

  // Inside the comfortable band: decay both counters rather than resetting, so
  // an alternating pattern still trends somewhere instead of freezing.
  return {
    state: {
      ...state,
      slowMs: Math.max(0, state.slowMs - dtMs * 0.5),
      fastMs: Math.max(0, state.fastMs - dtMs * 0.5),
      cooldownMs: 0,
    },
    changed: false,
  };
}

function downOne(quality: QualitySetting): QualitySetting {
  const index = QUALITY_ORDER.indexOf(quality);
  return QUALITY_ORDER[Math.max(0, index - 1)];
}

function upOne(quality: QualitySetting): QualitySetting {
  const index = QUALITY_ORDER.indexOf(quality);
  return QUALITY_ORDER[Math.min(QUALITY_ORDER.length - 1, index + 1)];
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
  /** Weather exposure (`weather.ts`) before the player's multiplier. */
  private weatherExposure = 0.82;
  /** The Brightness/Exposure setting (task 5G.0), 0.70 – 1.20. */
  private exposureScale = 1;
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
    renderer.toneMappingExposure = 0.82; // overwritten by `applyQuality` → `applyExposure`
    renderer.shadowMap.enabled = this.quality !== "low";
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.pmrem.compileEquirectangularShader();

    this.applyQuality(this.quality);
  }

  /**
   * Rebuilds the composer for a quality preset (only on a settings change).
   *
   * The pass order comes from {@link composerPlan}, which the calibration suite
   * asserts, so the shipped chain and the tested chain are the same data.
   */
  applyQuality(quality: string): void {
    this.quality = normalizeQuality(quality);
    const budget = postBudget(this.quality);
    this.disposeComposer();

    this.renderer.shadowMap.enabled = this.quality !== "low";
    const plan = composerPlan(this.quality);
    if (plan.length === 0) {
      this.applyExposure();
      return;
    }

    const target = new THREE.WebGLRenderTarget(this.width, this.height, {
      type: THREE.HalfFloatType,
      samples: this.quality === "high" ? 4 : 0,
    });
    const composer = new EffectComposer(this.renderer, target);
    composer.setPixelRatio(this.pixelRatio);
    composer.setSize(this.width, this.height);

    for (const pass of plan) {
      if (pass === "render") {
        this.renderPass = new RenderPass(this.scene, this.camera);
        composer.addPass(this.renderPass);
      } else if (pass === "bloom") {
        const bloom = new UnrealBloomPass(
          new THREE.Vector2(this.width, this.height),
          budget.bloomStrength,
          BLOOM_RADIUS,
          BLOOM_THRESHOLD,
        );
        composer.addPass(bloom);
        this.bloomPass = bloom;
      } else if (pass === "vignette") {
        const vignette = new ShaderPass(VIGNETTE_SHADER);
        vignette.uniforms.uStrength.value = budget.vignetteStrength;
        composer.addPass(vignette);
        this.vignettePass = vignette;
      } else {
        const output = new OutputPass();
        composer.addPass(output);
        this.outputPass = output;
      }
    }

    this.composer = composer;
    this.applyExposure();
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
    // sRGB in, linear out: the same conversion `new THREE.Color(0x05070a)` does,
    // which is what makes `gasGrade(0)` an *exact* identity (task 5G.0).
    const tint = pass.uniforms.uTint.value as THREE.Color;
    tint.setRGB(grade.tint.r, grade.tint.g, grade.tint.b, THREE.SRGBColorSpace);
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

  /**
   * Weather exposure. The player's Brightness slider is applied on top, so a
   * weather transition can never clobber the setting and the slider can never
   * clobber the weather (task 5G.0).
   */
  setExposure(value: number): void {
    this.weatherExposure = Number.isFinite(value) ? value : 0.82;
    this.applyExposure();
  }

  /** The player's Brightness/Exposure multiplier (0.70 – 1.20, default 1). */
  setExposureScale(scale: number): void {
    const next = Number.isFinite(scale) ? Math.max(0.7, Math.min(1.2, scale)) : 1;
    if (Math.abs(next - this.exposureScale) < 1e-9) return;
    this.exposureScale = next;
    this.applyExposure();
  }

  /**
   * The single writer for `renderer.toneMappingExposure`. It is *tier-blind*:
   * `low`, `medium` and `high` differ in post passes, never in exposure, which
   * is what keeps the three presets matched in brightness.
   */
  private applyExposure(): void {
    this.renderer.toneMappingExposure = exposureFor(this.weatherExposure, this.exposureScale);
  }

  /** The composer chain currently in use (`[]` for `low`). */
  get passOrder(): readonly ComposerPass[] {
    return this.composer === null ? [] : composerPlan(this.quality);
  }

  /** Current post uniforms, for the calibration suite / the perf overlay. */
  get grade(): { vignette: number; tint: number; bloom: number } {
    return {
      vignette: (this.vignettePass?.uniforms.uStrength.value as number | undefined) ?? 0,
      tint: this.gasAmount,
      bloom: this.bloomPass?.strength ?? 0,
    };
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
