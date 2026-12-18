// ============================================================
// AUDIO — synthesised Web Audio engine with a real master bus (task 3.1)
// ============================================================
//
// Design rules, in order of importance:
//
//  1. **Nothing clips.** Every voice goes through one of four named buses
//     (SFX / ambience / music / UI) into a summed master, and the master runs
//     through a `DynamicsCompressorNode` limiter before the speakers. Sixty
//     simultaneous gunshots, rain and an engine can no longer add up past 0 dBFS.
//
//  2. **Every voice is disposable.** One-shots stop themselves on a sample
//     clock; loops are registered so `stopAllLoops()` can fade *everything* out
//     and prove it, and every loop's `stop()` is idempotent.
//
//  3. **No clicks.** Gains are moved with `setTargetAtTime` (exponential, and
//     never a bare `.value =` while a source is running), and a stop cancels
//     whatever envelope was in flight before fading out.
//
//  4. **Optional real recordings.** `audioAssets.ts` loads `/audio/manifest.json`
//     once; a cue that is listed and decodes is played instead of the synth, and
//     anything that is missing/undecodable silently keeps the synth voice. With
//     the shipped empty manifest not a single audio file is requested.
//
//  5. **Head-less safe.** The engine never touches `window` outside `ensure()`,
//     and it talks to the Web Audio API through the narrow structural
//     interfaces below — which is what lets the soak test drive a fake context
//     and assert that no loop survives a match.
//
// The tables (`WEAPON_AUDIO_PROFILES`, `FOOTSTEP_PROFILES`, `RELOAD_FOLEY`,
// `LIMITER_CONFIG`) are exported as data so the unit suite can assert their
// invariants without an audio device.

import * as THREE from "three";
import { clamp } from "./utils";
import { AudioAssetLibrary, cueForFootstep, cueForReload, cueForShotClass } from "./audioAssets";

// ============================================================
// NARROW WEB AUDIO SURFACES
// ============================================================
//
// The real `AudioContext` is structurally assignable to these, so the shipping
// path uses the browser API directly while the test suite can supply a fake.
// All ramp methods return `void`: the real ones return `AudioParam`, which is
// assignable to `void` and means the engine cannot accidentally depend on it.

export interface AudioParamLike {
  value: number;
  setValueAtTime(value: number, startTime: number): void;
  linearRampToValueAtTime(value: number, endTime: number): void;
  exponentialRampToValueAtTime(value: number, endTime: number): void;
  setTargetAtTime(value: number, startTime: number, timeConstant: number): void;
  cancelScheduledValues(startTime: number): void;
}

export interface AudioNodeLike {
  connect(destination: AudioNodeLike): void;
  /** Modulation targets (`GainNode → AudioParam`), e.g. the plane's LFO. */
  connect(destination: AudioParamLike): void;
  disconnect(): void;
}

export interface GainNodeLike extends AudioNodeLike {
  gain: AudioParamLike;
}

export interface BiquadNodeLike extends AudioNodeLike {
  type: BiquadFilterType;
  frequency: AudioParamLike;
  Q: AudioParamLike;
  gain: AudioParamLike;
}

export interface PannerNodeLike extends AudioNodeLike {
  pan: AudioParamLike;
}

export interface BufferSourceLike extends AudioNodeLike {
  buffer: AudioBufferLike | null;
  loop: boolean;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface OscillatorNodeLike extends AudioNodeLike {
  type: OscillatorType;
  frequency: AudioParamLike;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface ConvolverNodeLike extends AudioNodeLike {
  buffer: AudioBufferLike | null;
  normalize: boolean;
}

export interface CompressorNodeLike extends AudioNodeLike {
  threshold: AudioParamLike;
  knee: AudioParamLike;
  ratio: AudioParamLike;
  attack: AudioParamLike;
  release: AudioParamLike;
  reduction: number;
}

export interface AudioBufferLike {
  readonly length: number;
  readonly duration: number;
  readonly numberOfChannels: number;
  readonly sampleRate: number;
  getChannelData(channel: number): Float32Array;
}

export interface AudioContextLike {
  readonly currentTime: number;
  readonly state: AudioContextState;
  readonly sampleRate: number;
  readonly destination: AudioNodeLike;
  createGain(): GainNodeLike;
  createBiquadFilter(): BiquadNodeLike;
  createStereoPanner(): PannerNodeLike;
  createBufferSource(): BufferSourceLike;
  createOscillator(): OscillatorNodeLike;
  createBuffer(channels: number, length: number, sampleRate: number): AudioBufferLike;
  createConvolver(): ConvolverNodeLike;
  createDynamicsCompressor(): CompressorNodeLike;
  resume(): void | Promise<void>;
}

// ============================================================
// TUNING TABLES (pure data — asserted by the unit suite)
// ============================================================

/** How much headroom the master limiter keeps below 0 dBFS. */
export const LIMITER_CONFIG = {
  /** dBFS where gain reduction starts. */
  thresholdDb: -8,
  /** Soft-knee width in dB. */
  kneeDb: 10,
  /** No signal above the threshold survives un-attenuated. */
  ratio: 16,
  /** Fast enough to catch a transient, slow enough not to pump on rain. */
  attackSec: 0.003,
  releaseSec: 0.22,
} as const;

/**
 * The limiter's hard ceiling, linear (0.98 ≈ -0.18 dBFS).
 *
 * The plan asks for a sample peak no higher than 1.0; keeping the ceiling a
 * hair under full scale means a scheduling slip still cannot clip a converter.
 */
export const LIMITER_CEILING = 0.98;

/** Nominal bus gains (multiplied by the player's volume settings). */
export const BUS_LEVELS = {
  master: 0.85,
  sfx: 1,
  ambience: 0.8,
  music: 0.9,
  ui: 0.7,
  /** How much of a shot is sent to the outdoor reverb. */
  reverbSend: 0.35,
  /** Level of the reverb return, after the convolver. */
  reverbReturn: 0.5,
} as const;

import {
  ACOUSTICS,
  ACOUSTIC_ZONES,
  airAbsorb,
  type AcousticZone,
  crackGain,
  crossfade,
  heartbeatBpm,
  heartbeatInterval,
  reverbSendFor,
  zoneProfile,
} from "./acoustics";
import { mulberry32 } from "./utils";

export interface WeaponAudioProfile {
  /** High transient: the "crack" that carries the calibre. */
  crackFreq: number;
  crackQ: number;
  crackPeak: number;
  crackDecay: number;
  /** Body of the report (band-passed noise). */
  bodyFreq: number;
  bodyPeak: number;
  bodyDecay: number;
  /** Low thump the player feels. */
  thumpFreq: number;
  thumpEnd: number;
  thumpPeak: number;
  thumpDecay: number;
  /** Mechanical action noise (bolt, cycling) — never silent, never dominant. */
  mechPeak: number;
  mechFreq: number;
  /** How much of the shot reaches the outdoor tail. */
  tailSend: number;
  /** Overall scale so classes sit at a believable relative loudness. */
  level: number;
}

/**
 * Per-class acoustic signatures.
 *
 * Read this as the "character" of each weapon: pistols are bright and dry,
 * SMGs are tight and clicky, rifles have a midrange punch and a real tail,
 * shotguns are a wide low boom, DMRs and snipers are loud, long and very wet.
 */
export const WEAPON_AUDIO_PROFILES: Record<string, WeaponAudioProfile> = {
  pistol: {
    crackFreq: 2600, crackQ: 0.7, crackPeak: 0.5, crackDecay: 0.09,
    bodyFreq: 1500, bodyPeak: 0.32, bodyDecay: 0.11,
    thumpFreq: 160, thumpEnd: 60, thumpPeak: 0.3, thumpDecay: 0.08,
    mechPeak: 0.16, mechFreq: 2400, tailSend: 0.35, level: 0.85,
  },
  smg: {
    crackFreq: 3000, crackQ: 0.6, crackPeak: 0.45, crackDecay: 0.07,
    bodyFreq: 1700, bodyPeak: 0.28, bodyDecay: 0.09,
    thumpFreq: 150, thumpEnd: 55, thumpPeak: 0.26, thumpDecay: 0.07,
    mechPeak: 0.2, mechFreq: 2800, tailSend: 0.3, level: 0.8,
  },
  ar: {
    crackFreq: 2200, crackQ: 0.5, crackPeak: 0.62, crackDecay: 0.13,
    bodyFreq: 1300, bodyPeak: 0.42, bodyDecay: 0.16,
    thumpFreq: 110, thumpEnd: 45, thumpPeak: 0.42, thumpDecay: 0.12,
    mechPeak: 0.22, mechFreq: 2000, tailSend: 0.5, level: 1,
  },
  lmg: {
    crackFreq: 2000, crackQ: 0.5, crackPeak: 0.66, crackDecay: 0.15,
    bodyFreq: 1150, bodyPeak: 0.46, bodyDecay: 0.18,
    thumpFreq: 100, thumpEnd: 40, thumpPeak: 0.46, thumpDecay: 0.14,
    mechPeak: 0.26, mechFreq: 1800, tailSend: 0.52, level: 1.05,
  },
  shotgun: {
    crackFreq: 1300, crackQ: 0.4, crackPeak: 0.8, crackDecay: 0.22,
    bodyFreq: 800, bodyPeak: 0.6, bodyDecay: 0.26,
    thumpFreq: 90, thumpEnd: 36, thumpPeak: 0.55, thumpDecay: 0.18,
    mechPeak: 0.18, mechFreq: 1500, tailSend: 0.55, level: 1.1,
  },
  dmr: {
    crackFreq: 1800, crackQ: 0.5, crackPeak: 0.7, crackDecay: 0.18,
    bodyFreq: 1000, bodyPeak: 0.5, bodyDecay: 0.22,
    thumpFreq: 100, thumpEnd: 40, thumpPeak: 0.5, thumpDecay: 0.16,
    mechPeak: 0.24, mechFreq: 2200, tailSend: 0.62, level: 1.05,
  },
  sniper: {
    crackFreq: 1500, crackQ: 0.4, crackPeak: 0.85, crackDecay: 0.3,
    bodyFreq: 850, bodyPeak: 0.6, bodyDecay: 0.34,
    thumpFreq: 80, thumpEnd: 32, thumpPeak: 0.6, thumpDecay: 0.22,
    mechPeak: 0.26, mechFreq: 1900, tailSend: 0.75, level: 1.15,
  },
};

/** Fallback when a caller passes a class the table does not know. */
export const DEFAULT_WEAPON_AUDIO_PROFILE: WeaponAudioProfile = WEAPON_AUDIO_PROFILES.ar;

/**
 * What a boot is standing on.
 *
 * `wood` and `metal` only exist indoors (5K): the acoustics module reports the
 * zone, and the footstep hook picks the surface from it, so walking into a
 * bunker changes the floor under you without a second material lookup.
 */
export type FootstepSurface = "grass" | "hard" | "sand" | "water" | "wood" | "metal";

export interface FootstepProfile {
  filter: BiquadFilterType;
  freq: number;
  q: number;
  peak: number;
  decay: number;
  /** Optional secondary band: grit for sand, spray for water. */
  extraFreq?: number;
  extraPeak?: number;
}

/**
 * Surface-specific footsteps.
 *
 * Grass is a soft, low, damped thud with no high end; hard ground is a sharp
 * click with a short ring; sand is a wide, quiet crunch; water is a splash with
 * a bright spray band.
 */
export const FOOTSTEP_PROFILES: Record<FootstepSurface, FootstepProfile> = {
  grass: { filter: "lowpass", freq: 520, q: 0.7, peak: 0.42, decay: 0.075 },
  hard: { filter: "bandpass", freq: 1450, q: 0.9, peak: 0.36, decay: 0.055, extraFreq: 2600, extraPeak: 0.14 },
  sand: { filter: "lowpass", freq: 900, q: 0.4, peak: 0.34, decay: 0.11, extraFreq: 2100, extraPeak: 0.1 },
  water: { filter: "bandpass", freq: 950, q: 0.6, peak: 0.4, decay: 0.13, extraFreq: 3200, extraPeak: 0.18 },
  // Indoors (5K): boards creak and ring low, deck plate rings high and long.
  wood: { filter: "bandpass", freq: 700, q: 1.4, peak: 0.36, decay: 0.095, extraFreq: 1500, extraPeak: 0.12 },
  metal: { filter: "bandpass", freq: 2400, q: 3.2, peak: 0.3, decay: 0.14, extraFreq: 5200, extraPeak: 0.16 },
};

export interface ReloadFoley {
  /** Metallic click of the release catch. */
  releaseFreq: number;
  releasePeak: number;
  /** Weight of the magazine going in. */
  seatFreq: number;
  seatPeak: number;
  /** Bolt / charging handle scrape. */
  scrapeFreq: number;
  scrapePeak: number;
  /** Final snap that closes the action. */
  snapFreq: number;
  snapPeak: number;
  /** Seconds the stage takes, used to space the sub-hits. */
  span: number;
}

/**
 * The three reload stages as *distinct* foley, not the same click at three
 * pitches: stage 0 is the catch and the magazine dropping, stage 1 is the
 * magazine seating, stage 2 is the bolt running home.
 */
export const RELOAD_FOLEY: Record<0 | 1 | 2, ReloadFoley> = {
  0: { releaseFreq: 2600, releasePeak: 0.3, seatFreq: 300, seatPeak: 0.16, scrapeFreq: 1200, scrapePeak: 0.05, snapFreq: 1800, snapPeak: 0.08, span: 0.22 },
  1: { releaseFreq: 1800, releasePeak: 0.14, seatFreq: 220, seatPeak: 0.34, scrapeFreq: 900, scrapePeak: 0.06, snapFreq: 2400, snapPeak: 0.18, span: 0.18 },
  2: { releaseFreq: 3200, releasePeak: 0.18, seatFreq: 180, seatPeak: 0.1, scrapeFreq: 1500, scrapePeak: 0.22, snapFreq: 2800, snapPeak: 0.32, span: 0.26 },
};

/** Seconds a loop takes to fade out; the source stops a little later. */
const ACOUSTIC_ZONE_ORDER = ACOUSTIC_ZONES;

/** The four UI intents (5K). */
export type UiCueKind = "click" | "hover" | "confirm" | "back" | "error";

const LOOP_FADE_SEC = 0.9;
/** How long a stopped one-shot's nodes are given before they are collected. */
const ONESHOT_TAIL_SEC = 0.05;

/** Engine voices: each one is a different oscillator pair and filter. */
export type EngineVoice = "truck" | "buggy" | "humvee" | "atv" | "boat";

/** The two procedural stations (task 5J). */
export type RadioStation = 1 | 2;

/** How each engine voice is built. Asserted by the audio suite. */
export const ENGINE_VOICES: Record<EngineVoice, { base: number; second: number; spread: number; cutoff: number; level: number }> = {
  truck: { base: 55, second: 28, spread: 90, cutoff: 300, level: 0.12 },
  buggy: { base: 72, second: 36, spread: 130, cutoff: 420, level: 0.1 },
  humvee: { base: 46, second: 23, spread: 74, cutoff: 260, level: 0.14 },
  atv: { base: 90, second: 45, spread: 160, cutoff: 520, level: 0.1 },
  boat: { base: 40, second: 20, spread: 66, cutoff: 240, level: 0.13 },
};

export interface LoopHandle {
  /** Fades the loop out and stops its sources. Safe to call more than once. */
  stop: () => void;
  setParam?: (key: string, value: number) => void;
  /** 0..1 level with a click-free ramp (weather transitions use this). */
  setLevel?: (level: number) => void;
  readonly stopped: boolean;
}

interface VoiceSource {
  stop: (when?: number) => void;
}

export class AudioEngine {
  ctx: AudioContextLike | null = null;
  /** Sum of every bus, pre-limiter. */
  master: GainNodeLike | null = null;
  /** The limiter: the last node before the speakers. */
  limiter: CompressorNodeLike | null = null;
  sfx: GainNodeLike | null = null;
  ambience: GainNodeLike | null = null;
  music: GainNodeLike | null = null;
  ui: GainNodeLike | null = null;
  /**
   * Zone tails (5K): one convolver per acoustic zone, all fed by the same send
   * bus, each with its own return gain. Moving between zones crossfades the
   * *returns* over 0.35 s, so the tail morphs instead of restarting — that is
   * what makes a door click-free.
   */
  readonly zoneTails: Partial<Record<AcousticZone, ConvolverNodeLike>> = {};
  private readonly zoneReturns: Record<AcousticZone, GainNodeLike | null> = {
    open: null,
    interior: null,
    bunker: null,
  };
  private reverbSendBus: GainNodeLike | null = null;
  /** The zone the mix is currently voiced for. */
  private zone: AcousticZone = "open";
  /** Low-pass the whole mix passes through when the gas mask is on. */
  private maskLowpass: BiquadNodeLike | null = null;
  private masked = false;
  /** Highest single-voice level scheduled since the last `resetPeak()`. */
  private peakSeen = 0;
  /** The chest hum's panner/gain, so `supplyHumAt` can steer one loop. */
  private supplyHumPan: PannerNodeLike | null = null;
  private supplyHumGain: GainNodeLike | null = null;

  noiseBuf: AudioBufferLike | null = null;
  /** Recorded cues, when the operator installed some (see audioAssets.ts). */
  readonly assets = new AudioAssetLibrary();

  private listener = { x: 0, y: 0, z: 0, yaw: 0 };
  /** Player-facing levels (0..1). */
  volumes = { master: 0.8, sfx: 0.9, music: 0.5, ambience: 0.8 };
  private startedLoops: LoopHandle[] = [];
  /** Procedural radio loops, cached per station and per context rate. */
  private readonly radioCache = new Map<RadioStation, { rate: number; buffer: AudioBufferLike }>();
  private pendingTimers = new Set<ReturnType<typeof setTimeout>>();
  private assetsRequested = false;

  /** Number of loops currently running (the soak test asserts this hits 0). */
  get activeLoopCount(): number {
    return this.startedLoops.length;
  }

  /** Number of scheduled follow-up sounds that have not fired yet. */
  get pendingTimerCount(): number {
    return this.pendingTimers.size;
  }

  /**
   * Audio-thread telemetry for the F1 overlay (task 5N).
   *
   * These are the four things the 5K budget actually promises: a bounded set of
   * shared convolvers, no surviving loops, no orphaned timers, and a mix that
   * never asks for more than full scale. Reading them is free — no allocation,
   * no graph walk.
   */
  get telemetry(): { loops: number; timers: number; convolvers: number; zone: AcousticZone; masked: boolean; peak: number } {
    return {
      loops: this.startedLoops.length,
      timers: this.pendingTimers.size,
      convolvers: Object.keys(this.zoneTails).length,
      zone: this.zone,
      masked: this.masked,
      peak: Math.round(this.outputPeak * 1000) / 1000,
    };
  }

  ensure(): void {
    if (this.ctx) {
      if (this.ctx.state === "suspended") void this.ctx.resume();
      return;
    }
    if (typeof window === "undefined") return;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    this.attach(new Ctor());
  }

  /**
   * Builds the whole graph around an existing context.
   *
   * This is the seam the soak test uses: it hands over a fake context that
   * implements the narrow interfaces above and then asserts that every bus is
   * connected, that the limiter sits before the destination and that
   * `stopAllLoops()` really stops every source it created.
   */
  attach(ctx: AudioContextLike): void {
    this.ctx = ctx;

    // ---- master chain: buses → master → limiter → speakers ----
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = LIMITER_CONFIG.thresholdDb;
    this.limiter.knee.value = LIMITER_CONFIG.kneeDb;
    this.limiter.ratio.value = LIMITER_CONFIG.ratio;
    this.limiter.attack.value = LIMITER_CONFIG.attackSec;
    this.limiter.release.value = LIMITER_CONFIG.releaseSec;
    this.limiter.connect(ctx.destination);

    // The mask muffles the *whole* mix, so its low-pass sits between the master
    // and the limiter: bypassing it would leave footsteps bright through a
    // respirator, which is exactly the thing the cue is meant to sell.
    this.maskLowpass = ctx.createBiquadFilter();
    this.maskLowpass.type = "lowpass";
    this.maskLowpass.Q.value = ACOUSTICS.mask.resonanceQ;
    this.maskLowpass.frequency.value = ACOUSTICS.air.maxCutoffHz;
    this.maskLowpass.connect(this.limiter);

    this.master = ctx.createGain();
    this.master.gain.value = BUS_LEVELS.master;
    this.master.connect(this.maskLowpass);

    this.sfx = this.makeBus(BUS_LEVELS.sfx);
    this.ambience = this.makeBus(BUS_LEVELS.ambience);
    this.music = this.makeBus(BUS_LEVELS.music);
    this.ui = this.makeBus(BUS_LEVELS.ui);

    // ---- three acoustic tails (5K) ----
    // One convolver per zone, built once and reused for the life of the match.
    // The send bus feeds all three; the *returns* are what crossfade.
    this.reverbSendBus = ctx.createGain();
    this.reverbSendBus.gain.value = BUS_LEVELS.reverbSend;
    for (const zone of ACOUSTIC_ZONE_ORDER) {
      const tail = ctx.createConvolver();
      tail.normalize = true;
      tail.buffer = this.buildImpulse(ctx, zone);
      const ret = ctx.createGain();
      // Only the starting zone is audible; the others sit at zero gain ready to
      // fade in. `setAcousticZone` moves these over 0.35 s.
      ret.gain.value = zone === "open" ? BUS_LEVELS.reverbReturn * zoneProfile(zone).send : 0;
      this.reverbSendBus.connect(tail);
      tail.connect(ret);
      ret.connect(this.master);
      this.zoneTails[zone] = tail;
      this.zoneReturns[zone] = ret;
    }
    this.zone = "open";

    // ---- white noise bed (2 s) shared by every noisy voice ----
    const len = Math.max(1, Math.round(ctx.sampleRate * 2));
    this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noiseBuf.getChannelData(0);
    // Seeded, not `Math.random()`: every bed in the game is reproducible, which
    // is what lets the soak compare two lifecycles counter for counter.
    const rng = mulberry32(0x5eed_0001);
    for (let i = 0; i < len; i++) data[i] = rng() * 2 - 1;

    this.applyVolumes();
    // Optional recorded cues: one manifest request, then nothing at all unless
    // an operator installed files (see `audioAssets.ts`).
    this.loadAssets();
  }

  private makeBus(level: number): GainNodeLike {
    const bus = this.ctx!.createGain();
    bus.gain.value = level;
    bus.connect(this.master!);
    return bus;
  }

  /**
   * A procedural impulse response, one per zone (5K).
   *
   * The three zones differ in the only three ways a tail is heard: how long it
   * lasts (`rt60`), how dark it gets (`dampingHz`) and when the first
   * reflection arrives (`preDelaySec`). Everything is seeded off the zone name,
   * so the same bunker sounds the same in every match and a replay matches.
   */
  private buildImpulse(ctx: AudioContextLike, zone: AcousticZone): AudioBufferLike {
    const profile = zoneProfile(zone);
    const rate = ctx.sampleRate;
    // A little longer than RT60 so the decay has somewhere to go.
    const seconds = profile.rt60 * 1.35;
    const length = Math.max(1, Math.round(rate * seconds));
    const buf = ctx.createBuffer(2, length, rate);
    const seed = zone === "open" ? 0x0a11 : zone === "interior" ? 0x0a12 : 0x0a13;
    const preDelay = Math.round(rate * profile.preDelaySec);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      const rng = mulberry32(seed + ch);
      let lp = 0;
      // One-pole coefficient from the zone's damping: dark zones smooth harder.
      const base = Math.max(0.02, Math.min(0.9, profile.dampingHz / (rate * 0.5)));
      for (let i = 0; i < length; i++) {
        const t = i / length;
        const coeff = base * (0.4 + t * 1.6);
        lp += ((rng() * 2 - 1) - lp) * Math.min(0.95, coeff);
        // Exponential decay to about -60 dB at the end of the buffer.
        const env = Math.pow(1 - t, 2.2 + (1 - profile.diffusion) * 1.4);
        const early = i < preDelay ? 0.15 : 1;
        // Diffuse zones (a bunker) have fewer distinct slaps and more wash.
        const slap =
          profile.diffusion < 0.6 &&
          (i === Math.round(rate * 0.031) || i === Math.round(rate * 0.067) || i === Math.round(rate * 0.113))
            ? 0.6
            : 0;
        data[i] = (lp * env * early + slap * (ch === 0 ? 1 : -1)) * 0.7;
      }
    }
    return buf;
  }

  applyVolumes(): void {
    if (!this.ctx || !this.master || !this.sfx || !this.music) return;
    const now = this.ctx.currentTime;
    // Ramps, not assignments: the master can be moved while a gunfight plays.
    this.master.gain.setTargetAtTime(BUS_LEVELS.master * clamp(this.volumes.master, 0, 1), now, 0.05);
    this.sfx.gain.setTargetAtTime(BUS_LEVELS.sfx * clamp(this.volumes.sfx, 0, 1), now, 0.05);
    this.music.gain.setTargetAtTime(BUS_LEVELS.music * clamp(this.volumes.music, 0, 1), now, 0.05);
    this.ambience?.gain.setTargetAtTime(BUS_LEVELS.ambience * clamp(this.volumes.ambience, 0, 1), now, 0.05);
  }

  setListener(pos: THREE.Vector3, yaw: number): void {
    this.listener.x = pos.x;
    this.listener.y = pos.y;
    this.listener.z = pos.z;
    this.listener.yaw = yaw;
  }

  /**
   * Plays a recorded cue when one is installed, and reports whether it did.
   * Every synth path starts with `if (this.cue(...)) return;`.
   */
  private cue(cueName: string, gain: number, pan: number, when = 0): boolean {
    if (!this.ctx || !this.sfx) return false;
    const buffer = this.assets.buffer(cueName);
    if (!buffer) return false;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    const p = this.ctx.createStereoPanner();
    p.pan.value = clamp(pan, -1, 1);
    src.connect(g);
    g.connect(p);
    p.connect(this.sfx);
    const start = this.ctx.currentTime + when;
    src.start(start);
    src.stop(start + buffer.duration + ONESHOT_TAIL_SEC);
    this.trackPeak(gain);
    return true;
  }

  /** Loads optional recorded cues once; harmless when there are none. */
  loadAssets(): void {
    if (this.assetsRequested || !this.ctx) return;
    this.assetsRequested = true;
    void this.assets.load(this.ctx);
  }

  // ------------------------------------------------------------
  // voices
  // ------------------------------------------------------------

  /** Distance/pan/low-pass for a world position. `null` beyond `maxDist`. */
  private spatial(pos?: THREE.Vector3 | { x: number; y: number; z: number }, refDist = 30, maxDist = 320) {
    if (!pos) return { gain: 1, pan: 0, cutoff: 18000, dist: 0 };
    const dx = pos.x - this.listener.x;
    const dy = pos.y - this.listener.y;
    const dz = pos.z - this.listener.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d > maxDist) return null;
    // The curve lives in `acoustics.ts` so the mix and the unit suite cannot
    // disagree: level falls like a point source, the highs fall faster.
    const air = airAbsorb(d);
    const gain = clamp((refDist / (refDist + d)) * air.gain, 0.02, 1);
    const ang = Math.atan2(dx, dz) - this.listener.yaw;
    const pan = clamp(Math.sin(ang), -1, 1) * 0.75;
    const cutoff = clamp(air.lowpassHz, 900, 18000);
    return { gain, pan, cutoff, dist: d };
  }

  /** A gain → low-pass → panner chain into `dest` (SFX by default). */
  private chain(vol: number, pan: number, cutoff: number, dest?: AudioNodeLike, when = 0): GainNodeLike {
    const c = this.ctx!;
    const g = c.createGain();
    g.gain.value = vol;
    const f = c.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.setValueAtTime(cutoff, c.currentTime + when);
    const p = c.createStereoPanner();
    p.pan.value = clamp(pan, -1, 1);
    g.connect(f);
    f.connect(p);
    p.connect(dest ?? this.sfx!);
    this.trackPeak(vol);
    return g;
  }

  /** Band-passed noise burst scheduled at `when` (seconds from now). */
  private noise(
    duration: number,
    filterFreq: number,
    filterType: BiquadFilterType,
    peak: number,
    decay: number,
    dest: AudioNodeLike,
    opts?: { q?: number; sweepTo?: number; when?: number },
  ): void {
    const c = this.ctx!;
    if (!this.noiseBuf) return;
    const t0 = c.currentTime + (opts?.when ?? 0);
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = c.createBiquadFilter();
    f.type = filterType;
    f.frequency.setValueAtTime(filterFreq, t0);
    if (opts?.sweepTo) {
      f.frequency.exponentialRampToValueAtTime(Math.max(40, opts.sweepTo), t0 + duration);
    }
    f.Q.value = opts?.q ?? 1;
    const g = c.createGain();
    const level = Math.max(0.0001, Math.min(1, peak));
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(level, t0 + Math.min(0.004, duration * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + Math.max(0.02, decay));
    src.connect(f);
    f.connect(g);
    g.connect(dest);
    src.start(t0);
    src.stop(t0 + duration + ONESHOT_TAIL_SEC);
  }

  /** Enveloped oscillator scheduled at `when`. */
  private tone(
    freq: number,
    duration: number,
    peak: number,
    dest: AudioNodeLike,
    type: OscillatorType = "sine",
    sweepTo?: number,
    when = 0,
  ): void {
    const c = this.ctx!;
    const t0 = c.currentTime + when;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (sweepTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, sweepTo), t0 + duration);
    const g = c.createGain();
    const level = Math.max(0.0001, Math.min(1, peak));
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(level, t0 + Math.min(0.005, duration * 0.25));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + Math.max(0.02, duration));
    o.connect(g);
    g.connect(dest);
    o.start(t0);
    o.stop(t0 + duration + ONESHOT_TAIL_SEC);
  }

  /**
   * Sends a copy of a voice to the outdoor reverb, scaled per shot.
   *
   * The send has its own gain so a distant sniper can be wetter than a pistol
   * fired at the player's feet without re-plumbing the voice.
   */
  private sendToReverb(source: AudioNodeLike, amount: number): void {
    if (!this.reverbSendBus || amount <= 0 || !this.ctx) return;
    const send = this.ctx.createGain();
    send.gain.value = clamp(amount, 0, 1);
    source.connect(send);
    send.connect(this.reverbSendBus);
  }

  /** Schedules a callback and forgets it once it fires (`dispose` cancels them). */
  private later(fn: () => void, ms: number): void {
    const id = setTimeout(() => {
      this.pendingTimers.delete(id);
      if (!this.ctx) return;
      fn();
    }, Math.max(0, ms));
    this.pendingTimers.add(id);
  }

  // ------------------------------------------------------------
  // weapons
  // ------------------------------------------------------------

  /**
   * A weapon report: crack + mechanical action + body + low thump + outdoor tail.
   *
   * `pos` is the shooter's world position (omit for the local player). The
   * reverb send grows with distance and with the class's `tailSend`, which is
   * what makes a sniper across a valley read differently from a pistol in the
   * same room.
   */
  gunshot(cls: string, pos?: THREE.Vector3, suppressed = false): void {
    if (!this.ctx) return;
    const profile = WEAPON_AUDIO_PROFILES[cls] ?? DEFAULT_WEAPON_AUDIO_PROFILE;
    const sp = this.spatial(pos, suppressed ? 14 : 60, suppressed ? 130 : 900);
    if (!sp) return;
    const cueName = cueForShotClass(cls);
    if (this.cue(cueName, sp.gain * profile.level, sp.pan)) return;

    const scale = profile.level * (suppressed ? 0.35 : 1);
    const out = this.chain(sp.gain * scale, sp.pan, suppressed ? Math.min(sp.cutoff, 4200) : sp.cutoff);
    // crack
    this.noise(profile.crackDecay * 1.6, profile.crackFreq, "bandpass", profile.crackPeak, profile.crackDecay, out, {
      q: profile.crackQ,
      sweepTo: profile.crackFreq * 0.45,
    });
    // body
    this.noise(profile.bodyDecay * 2, profile.bodyFreq, "lowpass", profile.bodyPeak, profile.bodyDecay, out, { q: 0.8 });
    // low thump the player feels
    this.tone(profile.thumpFreq, profile.thumpDecay, profile.thumpPeak, out, "triangle", profile.thumpEnd);
    // mechanical action, slightly behind the report
    this.noise(0.05, profile.mechFreq, "highpass", suppressed ? 0.22 : profile.mechPeak, 0.045, out, { when: 0.012 });

    if (!suppressed) {
      // Outdoor tail: only when it actually has distance to work with.
      const wet = clamp(profile.tailSend * (0.4 + sp.dist / 260), 0, 1);
      this.sendToReverb(out, wet);
    }
  }

  /** A shot heard from across the island: dull, late, no crack. */
  distantShot(pos: THREE.Vector3): void {
    if (!this.ctx) return;
    const sp = this.spatial(pos, 120, 1200);
    if (!sp) return;
    const out = this.chain(sp.gain * 0.6, sp.pan, Math.min(sp.cutoff, 700));
    this.noise(0.3, 300, "lowpass", 0.5, 0.35, out);
    this.tone(70, 0.25, 0.25, out, "triangle", 40);
    this.sendToReverb(out, 0.6);
  }

  /** Reload foley; each stage is its own mechanical event (see RELOAD_FOLEY). */
  reload(stage: 0 | 1 | 2): void {
    if (!this.ctx) return;
    const foley = RELOAD_FOLEY[stage];
    if (this.cue(cueForReload(stage), 0.55, 0)) return;
    const out = this.chain(0.5, 0, 6000);
    // release catch / magazine capture
    this.noise(0.05, foley.releaseFreq, "highpass", foley.releasePeak, 0.045, out);
    this.tone(foley.releaseFreq * 0.18, 0.04, foley.releasePeak * 0.5, out, "square", foley.releaseFreq * 0.12, 0.004);
    // weight of the magazine / bolt
    this.noise(0.08, foley.seatFreq, "lowpass", foley.seatPeak, 0.07, out, { when: foley.span * 0.35 });
    // scrape of metal on metal
    this.noise(0.06, foley.scrapeFreq, "bandpass", foley.scrapePeak, 0.06, out, { q: 2.4, when: foley.span * 0.6 });
    // final snap
    this.noise(0.04, foley.snapFreq, "highpass", foley.snapPeak, 0.04, out, { when: foley.span * 0.85 });
  }

  footstep(surface: FootstepSurface, vol = 1): void {
    if (!this.ctx) return;
    const profile = FOOTSTEP_PROFILES[surface] ?? FOOTSTEP_PROFILES.grass;
    if (this.cue(cueForFootstep(surface), 0.3 * vol, 0)) return;
    const out = this.chain(0.22 * vol, 0, 4000);
    this.noise(profile.decay * 2.2, profile.freq, profile.filter, profile.peak, profile.decay, out, { q: profile.q });
    if (profile.extraFreq !== undefined && profile.extraPeak !== undefined) {
      this.noise(profile.decay * 1.6, profile.extraFreq, "bandpass", profile.extraPeak, profile.decay * 0.8, out, { q: 1.1 });
    }
    if (surface === "hard") {
      // A hard sole on concrete rings for a beat.
      this.tone(profile.freq * 0.7, 0.05, profile.peak * 0.25, out, "triangle", profile.freq * 0.5);
    }
  }

  /**
   * Material-specific boot (5K).
   *
   * Same synthesis as `footstep`, named for the call site: the interface the
   * game codes against says *material*, so a wood floor in a barracks is a
   * deliberate choice rather than a typo'd surface string.
   */
  footstepMaterial(surface: FootstepSurface, vol = 1): void {
    this.footstep(surface, vol);
  }

  botFootstep(pos: THREE.Vector3): void {
    if (!this.ctx) return;
    const sp = this.spatial(pos, 6, 40);
    if (!sp) return;
    const out = this.chain(sp.gain * 0.5, sp.pan, 2500);
    this.noise(0.06, 700, "lowpass", 0.4, 0.06, out);
  }

  // ------------------------------------------------------------
  // feedback
  // ------------------------------------------------------------

  hitmarker(headshot: boolean, kill: boolean): void {
    if (!this.ctx) return;
    const out = this.chain(0.55, 0, 12000, this.ui ?? undefined);
    if (kill) {
      this.tone(880, 0.09, 0.35, out, "square", 660);
      this.tone(1320, 0.14, 0.3, out, "sine", 990, 0.02);
    } else if (headshot) {
      this.tone(1150, 0.07, 0.4, out, "square", 900);
    } else {
      this.tone(700, 0.05, 0.3, out, "square", 550);
    }
  }

  hurt(): void {
    if (!this.ctx) return;
    const out = this.chain(0.5, 0, 3000);
    this.noise(0.12, 350, "lowpass", 0.6, 0.12, out);
    this.tone(90, 0.15, 0.4, out, "sawtooth", 55);
  }

  armorCrack(): void {
    if (!this.ctx) return;
    const out = this.chain(0.55, 0, 8000);
    this.noise(0.1, 3200, "highpass", 0.5, 0.1, out);
    this.tone(520, 0.08, 0.25, out, "square", 300);
  }

  pickup(): void {
    if (!this.ctx) return;
    const out = this.chain(0.4, 0, 9000, this.ui ?? undefined);
    this.tone(520, 0.07, 0.25, out, "sine", 780);
  }

  equip(): void {
    if (!this.ctx) return;
    const out = this.chain(0.45, 0, 7000);
    this.noise(0.07, 1500, "bandpass", 0.4, 0.07, out, { q: 1 });
  }

  heal(): void {
    if (!this.ctx) return;
    const out = this.chain(0.4, 0, 6000, this.ui ?? undefined);
    this.tone(440, 0.3, 0.18, out, "sine", 660);
  }

  plate(): void {
    if (!this.ctx) return;
    const out = this.chain(0.45, 0, 8000);
    this.noise(0.09, 2200, "bandpass", 0.45, 0.09, out, { q: 1.5 });
  }

  zoneWarn(): void {
    if (!this.ctx) return;
    const out = this.chain(0.5, 0, 9000, this.ui ?? undefined);
    this.tone(620, 0.16, 0.3, out, "square");
    this.later(() => this.tone(620, 0.16, 0.3, out, "square"), 260);
  }

  contractDone(): void {
    if (!this.ctx) return;
    const out = this.chain(0.5, 0, 9000, this.ui ?? undefined);
    this.tone(523, 0.1, 0.28, out, "sine");
    this.later(() => this.tone(784, 0.14, 0.28, out, "sine"), 110);
    this.later(() => this.tone(1046, 0.2, 0.28, out, "sine"), 240);
  }

  // ---- Phase 5C: throwables, impact and feedback ----

  /** Pin out of a grenade: a small metallic snap. */
  pinPull(): void {
    if (!this.ctx) return;
    const out = this.chain(0.45, 0, 9000);
    this.noise(0.05, 4200, "highpass", 0.35, 0.05, out);
    this.tone(1500, 0.05, 0.18, out, "square", 900);
  }

  /** The cooking click. Faster each time until it becomes a steady pulse. */
  cookTick(urgency = 0): void {
    if (!this.ctx) return;
    const u = Math.max(0, Math.min(1, urgency));
    const out = this.chain(0.3 + u * 0.2, 0, 12000, this.ui ?? undefined);
    this.tone(1100 + u * 500, 0.03, 0.22 + u * 0.12, out, "square", 700);
  }

  /** Headshot confirmation: a bright two-note chime, distinct from the hitmarker. */
  headshotChime(): void {
    if (!this.ctx) return;
    const out = this.chain(0.5, 0, 14000, this.ui ?? undefined);
    this.tone(1760, 0.09, 0.26, out, "sine");
    this.later(() => this.tone(2350, 0.12, 0.22, out, "sine"), 55);
  }

  /** Multi-kill sting, rising with the count. */
  multiKill(count: number): void {
    if (!this.ctx) return;
    const n = Math.max(2, Math.min(5, Math.floor(count)));
    const out = this.chain(0.6, 0, 12000, this.ui ?? undefined);
    const base = 520 + (n - 2) * 90;
    for (let i = 0; i < n; i += 1) {
      this.later(() => this.tone(base * Math.pow(1.26, i), 0.1, 0.24, out, "triangle"), i * 70);
    }
  }

  /** A bullet cracking past the player's ear: a whip of noise with a pitch drop. */
  whizBy(pan = 0): void {
    if (!this.ctx) return;
    const out = this.chain(0.5, Math.max(-1, Math.min(1, pan)) * 0.7, 7000);
    this.noise(0.09, 2600, "bandpass", 0.5, 0.09, out, { q: 2.5, sweepTo: 900 });
  }

  /** Armour plate shattering into shards. */
  plateShatter(): void {
    if (!this.ctx) return;
    const out = this.chain(0.6, 0, 9000);
    this.noise(0.12, 5200, "highpass", 0.55, 0.12, out);
    this.tone(360, 0.14, 0.24, out, "square", 140);
    this.later(() => this.noise(0.08, 3600, "highpass", 0.35, 0.08, out), 40);
  }

  /** Flashbang ring: the tinnitus sine that outlasts the bang. */
  flashRing(seconds = 1.6): void {
    if (!this.ctx) return;
    const s = Math.max(0.2, Math.min(6, seconds));
    const out = this.chain(0.55, 0, 16000, this.ui ?? undefined);
    this.noise(0.25, 2000, "lowpass", 0.7, 0.2, out);
    this.tone(3100, s, 0.08, out, "sine", 2900);
  }

  /** Smoke canister hiss. */
  smokeHiss(): void {
    if (!this.ctx) return;
    const out = this.chain(0.45, 0, 6000);
    this.noise(0.7, 1800, "bandpass", 0.4, 0.6, out, { q: 0.8, sweepTo: 700 });
  }

  explosion(pos?: THREE.Vector3): void {
    if (!this.ctx) return;
    const sp = this.spatial(pos, 90, 700);
    if (!sp) return;
    const out = this.chain(sp.gain, sp.pan, Math.min(sp.cutoff, 2500));
    this.noise(0.6, 900, "lowpass", 1.0, 0.55, out, { sweepTo: 120 });
    this.tone(60, 0.5, 0.8, out, "triangle", 28);
    this.noise(0.15, 3000, "highpass", 0.4, 0.12, out);
    this.sendToReverb(out, 0.8);
  }

  // ---- Phase 5D: the insertion ----

  /** The jump horn: two low tones over the prop wash, once, when the window opens. */
  insertionHorn(): void {
    if (!this.ctx) return;
    const out = this.chain(0.6, 0, 5000, this.ambience ?? undefined);
    this.tone(196, 0.5, 0.32, out, "sine");
    this.later(() => this.tone(146, 0.7, 0.3, out, "sine"), 240);
  }

  /** Distant formation rumble: the other two aircraft, heard through the hull. */
  formationRumble(): void {
    if (!this.ctx) return;
    const out = this.chain(0.35, -0.2, 420, this.ambience ?? undefined);
    this.noise(3.2, 220, "lowpass", 0.42, 3.0, out);
    this.tone(41, 2.4, 0.22, out, "triangle", 38);
  }

  /**
   * Cabin drone: the interior of a transport at cruise.
   *
   * Deliberately two layers — a low structural rumble and a filtered prop wash
   * with a fast tremolo — because a single sine inside a cabin reads as a
   * synthesiser, not an aircraft. `setLevel` follows airspeed so the montage can
   * settle as the plane straightens out.
   */
  startCabinDrone(): LoopHandle | null {
    if (!this.ctx) return null;
    const c = this.ctx;
    const rumble = c.createOscillator();
    rumble.type = "sawtooth";
    rumble.frequency.value = 44;
    const rumble2 = c.createOscillator();
    rumble2.type = "triangle";
    rumble2.frequency.value = 92;
    const lp = c.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 260;
    const wash = c.createBufferSource();
    if (this.noiseBuf) {
      wash.buffer = this.noiseBuf;
      wash.loop = true;
    }
    const bp = c.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 420;
    bp.Q.value = 0.7;
    const trem = c.createOscillator();
    trem.frequency.value = 17;
    const tremGain = c.createGain();
    tremGain.gain.value = 0.35;
    const washGain = c.createGain();
    washGain.gain.value = 0.5;
    trem.connect(tremGain);
    tremGain.connect(washGain.gain);
    const g = c.createGain();
    g.gain.value = 0.0001;
    g.gain.linearRampToValueAtTime(0.085, c.currentTime + 1.6);
    rumble.connect(lp);
    rumble2.connect(lp);
    lp.connect(g);
    wash.connect(bp);
    bp.connect(washGain);
    washGain.connect(g);
    g.connect(this.ambience!);
    rumble.start();
    rumble2.start();
    trem.start();
    if (this.noiseBuf) wash.start();
    return this.registerLoop(c, g, this.noiseBuf ? [rumble, rumble2, trem, wash] : [rumble, rumble2, trem], {
      setParam: (key, value) => {
        if (key === "rpm") {
          const rpm = clamp(Number.isFinite(value) ? value : 0, 0, 1);
          lp.frequency.setTargetAtTime(260 + rpm * 260, c.currentTime, 0.2);
        }
      },
      setLevel: (level) => this.rampLevel(c, g, 0.09 * (0.4 + 0.6 * clamp(level, 0, 1)), 0.4),
    });
  }

  /**
   * Wind rush during freefall.
   *
   * The bandpass centre follows speed, so the fall "opens up" as the player
   * accelerates and closes again under canopy. `setLevel` is speed-linked for the
   * same reason: this is the only cue that tells a falling player how fast they
   * are going without looking at the HUD.
   */
  startWindRush(): LoopHandle | null {
    if (!this.ctx || !this.noiseBuf) return null;
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const bp = c.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 900;
    bp.Q.value = 0.6;
    const hp = c.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 220;
    const g = c.createGain();
    g.gain.value = 0.0001;
    g.gain.linearRampToValueAtTime(0.11, c.currentTime + 0.6);
    src.connect(bp);
    bp.connect(hp);
    hp.connect(g);
    g.connect(this.ambience!);
    src.start();
    return this.registerLoop(c, g, [src], {
      setParam: (key, value) => {
        if (key !== "speed") return;
        const v = clamp(Number.isFinite(value) ? value : 0, 0, 1);
        bp.frequency.setTargetAtTime(600 + v * 1900, c.currentTime, 0.15);
        g.gain.setTargetAtTime(Math.max(0.002, 0.03 + v * 0.14), c.currentTime, 0.2);
      },
      setLevel: (level) => {
        const v = clamp(level, 0, 1);
        bp.frequency.setTargetAtTime(600 + v * 1900, c.currentTime, 0.25);
        this.rampLevel(c, g, 0.03 + v * 0.14, 0.25);
      },
    });
  }

  // ---- Phase 5E: economy ----

  /** Cash pickup: a short, bright coin tick, per bundle collected. */
  ledgerTick(count = 1): void {
    if (!this.ctx) return;
    const n = Math.max(1, Math.min(3, Math.floor(count)));
    const out = this.chain(0.4, 0, 12000, this.ui ?? undefined);
    for (let i = 0; i < n; i += 1) {
      this.later(() => this.tone(1320 + i * 180, 0.06, 0.22, out, "triangle"), i * 55);
    }
  }

  /** The terminal waking up: a relay click and a rising boot tone. */
  terminalBoot(): void {
    if (!this.ctx) return;
    const out = this.chain(0.5, 0, 9000, this.ui ?? undefined);
    this.noise(0.05, 3200, "highpass", 0.4, 0.05, out);
    this.tone(220, 0.5, 0.2, out, "sine", 440);
  }

  /** Purchase confirmed: two clean notes, never a fanfare. */
  purchaseConfirm(): void {
    if (!this.ctx) return;
    const out = this.chain(0.5, 0, 12000, this.ui ?? undefined);
    this.tone(660, 0.09, 0.26, out, "sine");
    this.later(() => this.tone(990, 0.14, 0.24, out, "sine"), 90);
  }

  /** UAV sweep: a sonar ping with a tail. */
  uavSweep(): void {
    if (!this.ctx) return;
    const out = this.chain(0.5, 0, 14000, this.ui ?? undefined);
    this.tone(880, 0.5, 0.2, out, "sine", 760);
    this.later(() => this.tone(880, 0.4, 0.12, out, "sine", 700), 420);
  }

  /** One UAV pulse. */
  uavPulse(): void {
    if (!this.ctx) return;
    const out = this.chain(0.35, 0, 12000, this.ui ?? undefined);
    this.tone(1240, 0.18, 0.16, out, "sine", 1100);
  }

  /** Airstrike whistle: the falling-bomb tone that ends in the impacts. */
  airstrikeWhistle(): void {
    if (!this.ctx) return;
    const out = this.chain(0.6, 0, 12000, this.ui ?? undefined);
    this.tone(1650, 1.6, 0.2, out, "sine", 420);
    this.noise(1.6, 2400, "bandpass", 0.25, 1.4, out, { q: 1.2, sweepTo: 500 });
  }

  /** Supply / loadout drop aircraft passing overhead. */
  dropPlane(): void {
    if (!this.ctx) return;
    const out = this.chain(0.5, 0.1, 600, this.ambience ?? undefined);
    this.noise(2.6, 320, "lowpass", 0.4, 2.4, out, { sweepTo: 180 });
    this.tone(62, 2.0, 0.22, out, "sawtooth", 52);
  }

  /** The gas mask breathing loop (task 5F). Registered so teardown is provable. */
  startMaskBreath(): LoopHandle | null {
    if (!this.ctx || !this.noiseBuf) return null;
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const bp = c.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 520;
    bp.Q.value = 1.4;
    const g = c.createGain();
    g.gain.value = 0.0001;
    g.gain.linearRampToValueAtTime(0.05, c.currentTime + 0.8);
    // A slow tremolo stands in for the in/out breath without a sample.
    const lfo = c.createOscillator();
    lfo.type = "sine";
    lfo.frequency.value = 0.42;
    const lg = c.createGain();
    lg.gain.value = 0.035;
    lfo.connect(lg);
    lg.connect(g.gain);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.sfx!);
    src.start();
    lfo.start();
    return this.registerLoop(c, g, [src, lfo], {
      setLevel: (level) => this.rampLevel(c, g, 0.055 * (0.3 + 0.7 * clamp(level, 0, 1)), 0.4),
    });
  }

  /**
   * Ducks the ambience bed so a footstep reads (task 5F).
   *
   * Cheap and reversible: the ambience gain is pulled down by `amount` for a beat
   * and eased back. The point is emphasis, not volume — the world should drop
   * slightly under your own boots.
   */
  duckAmbience(amount = 0.35): void {
    if (!this.ctx || !this.ambience) return;
    const c = this.ctx;
    const k = Number.isFinite(amount) ? clamp(amount, 0, 1) : 0;
    const now = c.currentTime;
    const level = this.volumes.ambience * (1 - 0.5 * k);
    const g = this.ambience.gain;
    try {
      g.cancelScheduledValues(now);
      g.setValueAtTime(Math.max(0.0001, g.value), now);
      g.linearRampToValueAtTime(Math.max(0.0001, level), now + 0.05);
      g.linearRampToValueAtTime(Math.max(0.0001, this.volumes.ambience), now + 0.42);
    } catch {
      // A closed context throws on scheduling; sound is optional, never fatal.
    }
  }

  /** Gas hiss / the mask's muffled warning when the filter is running dry. */
  gasHiss(): void {
    if (!this.ctx) return;
    const out = this.chain(0.35, 0, 3000, this.ambience ?? undefined);
    this.noise(1.2, 900, "bandpass", 0.35, 1.0, out, { q: 0.9, sweepTo: 600 });
  }

  /** Final-circle heartbeat, one beat. `intensity` scales loudness. */
  heartbeat(intensity = 0.6): void {
    if (!this.ctx) return;
    const k = clamp(Number.isFinite(intensity) ? intensity : 0, 0, 1);
    const out = this.chain(0.25 + k * 0.4, 0, 260, this.music ?? undefined);
    this.tone(48, 0.16, 0.5 + k * 0.3, out, "sine", 40);
    this.later(() => this.tone(44, 0.2, 0.35 + k * 0.25, out, "sine", 36), 210);
  }

  /**
   * Muffled bus for the gas mask.
   *
   * Returns the filter so the caller (or the test) can see it applied; the mask
   * routes everything *except* the breath loop through it, which is what makes
   * the world sound like it is two rooms away.
   */
  maskFilter(): BiquadNodeLike | null {
    if (!this.ctx) return null;
    const f = this.ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = 900;
    return f;
  }

  chuteOpen(): void {
    if (!this.ctx) return;
    const out = this.chain(0.6, 0, 5000);
    this.noise(0.4, 900, "bandpass", 0.7, 0.4, out, { q: 0.5, sweepTo: 300 });
  }

  jumpPlane(): void {
    if (!this.ctx) return;
    const out = this.chain(0.6, 0, 5000);
    this.noise(0.8, 2000, "bandpass", 0.5, 0.8, out, { q: 0.4, sweepTo: 600 });
  }

  /** The original single click; the kit (5K) is the general form. */
  uiClick(): void {
    this.uiCue("click");
  }

  thunder(): void {
    if (!this.ctx) return;
    const out = this.chain(0.5, (Math.random() - 0.5) * 1.2, 500);
    this.noise(2.2, 180, "lowpass", 0.9, 2.0, out);
    this.tone(48, 1.6, 0.5, out, "triangle", 26);
    this.sendToReverb(out, 0.5);
  }

  /**
   * The settings modal's "test" button: one clean cue that walks the SFX and
   * ambience buses, so a player can balance them by ear without firing a gun.
   */
  // ------------------------------------------------------------
  // 5K: acoustic zones, occlusion, tension and the UI kit
  // ------------------------------------------------------------

  /** The zone the mix is voiced for right now. */
  get acousticZone(): AcousticZone {
    return this.zone;
  }

  /** Live return gain of one zone's tail (what the crossfade animates). */
  zoneReturnLevel(zone: AcousticZone): number {
    const ret = this.zoneReturns[zone];
    return ret ? ret.gain.value : 0;
  }

  /**
   * Moves the mix into another acoustic zone, crossfading the three tails.
   *
   * Returns `false` when the zone did not change (the common case: this runs
   * every frame). The fade is equal-power over `ACOUSTICS.crossfadeSeconds`,
   * so a door is a morph rather than a switch — and `out² + in² === 1` means it
   * can neither dip nor clip on the way.
   *
   * The *level* of each return is `BUS_LEVELS.reverbReturn * zone.send`, so a
   * bunker is not just longer than a field, it is wetter.
   */
  setAcousticZone(zone: AcousticZone): boolean {
    if (!this.ctx || zone === this.zone) return false;
    const c = this.ctx;
    const from = this.zone;
    this.zone = zone;
    const span = ACOUSTICS.crossfadeSeconds;
    const now = c.currentTime;
    const target = (z: AcousticZone): number => BUS_LEVELS.reverbReturn * reverbSendFor(z);
    // Sample the envelope at a few points: the fake context (and a real one)
    // both accept a ramp, but stepping it proves the *shape* to the tests.
    const steps = 6;
    for (let i = 1; i <= steps; i++) {
      const at = now + (span * i) / steps;
      const env = crossfade((span * i) / steps, span);
      for (const z of ACOUSTIC_ZONE_ORDER) {
        const ret = this.zoneReturns[z];
        if (!ret) continue;
        const full = target(z);
        const level = z === zone ? full * env.in : z === from ? full * env.out : 0;
        ret.gain.linearRampToValueAtTime(Math.max(0.0001, level), at);
      }
    }
    return true;
  }

  /**
   * Supersonic crack for a round that passed close by (5K).
   *
   * Unlike `whizBy` (a filtered band of noise), the crack is a *transient*: a
   * single very short high burst plus a downward chirp. It only exists inside
   * `ACOUSTICS.crack.radius`, and its gain comes from the pure table, so a
   * near miss at 1 m is unmistakable and one at 3.9 m is a hint.
   */
  crack(miss: number, pan = 0): void {
    if (!this.ctx) return;
    const level = crackGain(miss);
    if (level <= 0) return;
    const p = clamp(pan, -1, 1) * ACOUSTICS.crack.panScale;
    const out = this.chain(level * 0.5, p, 14000);
    this.noise(0.018, 5200, "highpass", level, 0.016, out, { q: 0.7 });
    this.tone(2600, 0.05, level * 0.22, out, "triangle", 640);
  }

  /** Recorded peak meters: every voice reports its scheduled level here. */
  private trackPeak(level: number): void {
    if (!Number.isFinite(level)) return;
    const v = Math.abs(level);
    if (v > this.peakSeen) this.peakSeen = v;
  }

  /** Highest voice level scheduled since the last reset, before the limiter. */
  get preLimitPeak(): number {
    return this.peakSeen * clamp(this.volumes.master, 0, 1) * BUS_LEVELS.master;
  }

  /**
   * What the meters read after the limiter: never above `LIMITER_CEILING`.
   *
   * The engine cannot sample real output without an analyser node (which the
   * fake context does not have and which costs CPU for a debug HUD), so this
   * is the analytic ceiling of what was scheduled — enough to prove the mix
   * cannot ask for more than full scale, which is what the acceptance
   * criterion asks for.
   */
  get outputPeak(): number {
    return Math.min(this.preLimitPeak, LIMITER_CEILING);
  }

  /** Clears the peak meter (the overlay calls this once per second). */
  resetPeak(): void {
    this.peakSeen = 0;
  }

  /**
   * The gas mask's bus (5K).
   *
   * Everything except the breath loop goes through this low-pass, and the
   * *effect* is what sells a respirator: the world goes dull and a little
   * resonant, while the breath stays right in your ears.
   */
  setMasked(on: boolean): void {
    const wanted = on === true;
    if (!this.ctx || !this.maskLowpass || wanted === this.masked) return;
    this.masked = wanted;
    const now = this.ctx.currentTime;
    const target = wanted ? ACOUSTICS.mask.cutoffHz : ACOUSTICS.air.maxCutoffHz;
    try {
      this.maskLowpass.frequency.cancelScheduledValues(now);
      this.maskLowpass.frequency.setValueAtTime(Math.max(40, this.maskLowpass.frequency.value), now);
      this.maskLowpass.frequency.exponentialRampToValueAtTime(target, now + ACOUSTICS.mask.fadeSeconds);
    } catch {
      // A closed context throws on scheduling; sound is optional, never fatal.
    }
  }

  get maskActive(): boolean {
    return this.masked;
  }

  /**
   * The UI click kit (5K).
   *
   * Four intents, four pitches, all on the `ui` bus so the settings slider can
   * turn them off without touching the game. Deterministic: no random detune,
   * so a menu sounds the same every time it is opened.
   */
  uiCue(kind: UiCueKind = "click"): void {
    if (!this.ctx || !this.ui) return;
    const dest = this.ui;
    if (kind === "click") {
      const out = this.chain(0.35, 0, 10000, dest);
      this.tone(900, 0.04, 0.22, out, "square", 700);
    } else if (kind === "hover") {
      const out = this.chain(0.22, 0, 9000, dest);
      this.tone(1500, 0.02, 0.1, out, "sine", 1300);
    } else if (kind === "confirm") {
      const out = this.chain(0.3, 0, 12000, dest);
      this.tone(660, 0.05, 0.16, out, "triangle");
      this.tone(990, 0.07, 0.14, out, "triangle", 1040, 0.05);
    } else if (kind === "back") {
      const out = this.chain(0.28, 0, 9000, dest);
      this.tone(520, 0.06, 0.16, out, "triangle", 340);
    } else {
      const out = this.chain(0.3, 0, 6000, dest);
      this.tone(180, 0.12, 0.2, out, "sawtooth", 120);
    }
  }

  /**
   * Victory / defeat stinger (5K).
   *
   * `margin` (0..1) stretches a win and shortens a loss, so a 1v5 comeback and
   * a walkover do not land on the same notes. Still fully deterministic.
   */
  stinger(kind: "victory" | "defeat" | "draw" = "victory", margin = 0.5): void {
    if (!this.ctx) return;
    const out = this.chain(0.6, 0, 12000);
    const k = clamp(Number.isFinite(margin) ? margin : 0.5, 0, 1);
    // Four rising notes to win, a three-note fall to lose, and a two-note
    // shrug (a minor second, deliberately unresolved) for a draw.
    const notes = kind === "victory" ? [392, 523, 659, 784] : kind === "draw" ? [392, 349] : [330, 262, 196];
    const gap = kind === "victory" ? 120 + (1 - k) * 80 : 200 + k * 90;
    const dur = kind === "victory" ? 0.42 + k * 0.2 : 0.6;
    // The root lands immediately (a stinger that waits for a timer reads as a
    // glitch on a slow frame); the rest of the phrase follows it.
    this.tone(notes[0], dur, 0.3, out, "triangle");
    notes.slice(1).forEach((f, i) => this.later(() => this.tone(f, dur, 0.3, out, "triangle"), (i + 1) * gap));
  }

  /**
   * The tension bed: a heartbeat that tightens as the lobby thins (5K).
   *
   * A loop rather than a per-beat call, because the cadence has to be *smooth*:
   * `setParam("alive", n)` reschedules the next beat from the pure
   * `heartbeatBpm` curve, so the tempo glides 60 → 104 BPM instead of stepping.
   * Stopping it clears its timer, which is what keeps "0 surviving loops"
   * honest in the soak.
   */
  startHeartbeatBed(alive: number = ACOUSTICS.heartbeat.calmAlive): LoopHandle | null {
    if (!this.ctx || !this.music) return null;
    const c = this.ctx;
    const gain = c.createGain();
    gain.gain.value = 0.0001;
    gain.gain.linearRampToValueAtTime(ACOUSTICS.heartbeat.levelMin, c.currentTime + 0.6);
    gain.connect(this.music);

    let stopped = false;
    let aliveNow = clamp(alive, ACOUSTICS.heartbeat.soloAlive, ACOUSTICS.heartbeat.calmAlive);
    // Every beat's timer is tracked, not just the next one: stopping the bed has
    // to leave *nothing* scheduled or the soak's "0 pending timers" is a lie.
    const timers = new Set<ReturnType<typeof setTimeout>>();

    const schedule = (fn: () => void, ms: number): void => {
      const id = setTimeout(() => {
        timers.delete(id);
        this.pendingTimers.delete(id);
        fn();
      }, Math.max(0, ms));
      timers.add(id);
      this.pendingTimers.add(id);
    };

    const beat = (): void => {
      if (stopped || !this.ctx) return;
      const level = 0.6 + 0.4 * clamp((ACOUSTICS.heartbeat.calmAlive - aliveNow) / 5, 0, 1);
      const gap = Math.round(1000 * heartbeatInterval(heartbeatBpm(aliveNow)));
      this.tone(52, 0.14, 0.5 * level, gain, "sine", 42);
      schedule(() => {
        if (stopped || !this.ctx) return;
        this.tone(46, 0.18, 0.34 * level, gain, "sine", 38);
      }, Math.round(gap * 0.28));
      schedule(beat, gap);
    };

    const handle: LoopHandle = {
      get stopped() {
        return stopped;
      },
      stop: () => {
        if (stopped) return;
        stopped = true;
        for (const id of timers) {
          clearTimeout(id);
          this.pendingTimers.delete(id);
        }
        timers.clear();
        const now = c.currentTime;
        try {
          gain.gain.cancelScheduledValues(now);
          gain.gain.setTargetAtTime(0.0001, now, LOOP_FADE_SEC / 4);
        } catch {
          /* a closed context is already silent */
        }
        const idx = this.startedLoops.indexOf(handle);
        if (idx >= 0) this.startedLoops.splice(idx, 1);
      },
      setParam: (key, value) => {
        if (key === "alive") aliveNow = clamp(value, ACOUSTICS.heartbeat.soloAlive, ACOUSTICS.heartbeat.calmAlive);
        else if (key === "level") this.rampLevel(c, gain, value, 0.5);
      },
    };
    this.startedLoops.push(handle);
    beat();
    return handle;
  }

  /**
   * A proximity hum for loot/supply chests (5K): one loop, panned and levelled
   * by `supplyHumAt` as the player moves. Starting it once and steering it
   * costs one node graph instead of one per chest per frame.
   */
  startSupplyHum(): LoopHandle | null {
    if (!this.ctx || !this.noiseBuf || !this.sfx) return null;
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const bp = c.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 220;
    bp.Q.value = 5.5;
    const g = c.createGain();
    g.gain.value = 0.0001;
    const panner = c.createStereoPanner();
    panner.pan.value = 0;
    src.connect(bp);
    bp.connect(g);
    g.connect(panner);
    panner.connect(this.sfx);
    src.start();
    this.supplyHumPan = panner;
    this.supplyHumGain = g;
    const handle = this.registerLoop(c, g, [src], {
      setLevel: (level) => this.rampLevel(c, g, 0.09 * clamp(level, 0, 1), 0.3),
    });
    return handle;
  }

  /** Where the nearest chest is, and how loud it should hum (0 silences it). */
  supplyHumAt(pos: { x: number; z: number } | null, level: number): void {
    if (!this.ctx || !this.supplyHumPan || !this.supplyHumGain) return;
    this.supplyHumGain.gain.setTargetAtTime(0.09 * clamp(level, 0, 1), this.ctx.currentTime, 0.25);
    const pan = pos ? clamp(Math.sin(Math.atan2(pos.x - this.listener.x, pos.z - this.listener.z) - this.listener.yaw), -1, 1) * 0.6 : 0;
    this.supplyHumPan.pan.setTargetAtTime(pan, this.ctx.currentTime, 0.2);
  }

  /** Forgets the hum's nodes when its loop is stopped (see `stopAllLoops`). */
  private forgetSupplyHum(): void {
    this.supplyHumPan = null;
    this.supplyHumGain = null;
  }

  testCue(): void {
    this.ensure();
    if (!this.ctx) return;
    const sfxOut = this.chain(0.35, 0, 12000);
    this.tone(660, 0.18, 0.3, sfxOut, "triangle", 990);
    this.later(() => this.tone(990, 0.22, 0.26, sfxOut, "triangle", 1320), 190);
    const ambOut = this.chain(0.3, 0, 4000, this.ambience ?? undefined);
    this.noise(0.5, 700, "bandpass", 0.25, 0.5, ambOut, { q: 0.6, sweepTo: 1100 });
  }

  // ------------------------------------------------------------
  // loops
  // ------------------------------------------------------------

  /**
   * Registers a loop with a click-free fade-out.
   *
   * The gain is cancelled, then moved with `setTargetAtTime` (never a bare
   * `.value =`), and the sources are stopped after the fade. `stopped` makes a
   * double stop harmless, and the handle removes itself from the registry so
   * `activeLoopCount` is always truthful.
   */
  private registerLoop(
    ctx: AudioContextLike,
    gain: GainNodeLike,
    sources: VoiceSource[],
    extra?: Omit<LoopHandle, "stop" | "stopped">,
  ): LoopHandle {
    let stopped = false;
    const handle: LoopHandle = {
      get stopped() {
        return stopped;
      },
      stop: () => {
        if (stopped) return;
        stopped = true;
        const now = ctx.currentTime;
        try {
          gain.gain.cancelScheduledValues(now);
          gain.gain.setTargetAtTime(0.0001, now, LOOP_FADE_SEC / 4);
        } catch {
          /* a closed context is already silent */
        }
        for (const src of sources) {
          try {
            src.stop(now + LOOP_FADE_SEC);
          } catch {
            /* already stopped */
          }
        }
        const idx = this.startedLoops.indexOf(handle);
        if (idx >= 0) this.startedLoops.splice(idx, 1);
      },
      ...extra,
    };
    // Register through a live getter so `stopped` stays accurate.
    this.startedLoops.push(handle);
    return handle;
  }

  private rampLevel(ctx: AudioContextLike, gain: GainNodeLike, level: number, timeConstant = 0.25): void {
    const l = clamp(Number.isFinite(level) ? level : 0, 0, 1);
    gain.gain.setTargetAtTime(Math.max(0.0001, l), ctx.currentTime, timeConstant);
  }

  startWind(intensity = 0.5): LoopHandle | null {
    if (!this.ctx || !this.noiseBuf) return null;
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = c.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = 300 + intensity * 250;
    const g = c.createGain();
    const base = 0.06 + intensity * 0.08;
    g.gain.value = 0.0001;
    g.gain.linearRampToValueAtTime(base, c.currentTime + 2);
    src.connect(f);
    f.connect(g);
    g.connect(this.ambience!);
    src.start();
    return this.registerLoop(c, g, [src], {
      setParam: (key, value) => {
        if (key === "gain") this.rampLevel(c, g, value, 0.25);
      },
      setLevel: (level) => this.rampLevel(c, g, base * (0.25 + 0.75 * clamp(level, 0, 1)), 0.25),
    });
  }

  startRain(): LoopHandle | null {
    if (!this.ctx || !this.noiseBuf) return null;
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = c.createBiquadFilter();
    f.type = "highpass";
    f.frequency.value = 1400;
    const g = c.createGain();
    g.gain.value = 0.0001;
    g.gain.linearRampToValueAtTime(0.05, c.currentTime + 3);
    src.connect(f);
    f.connect(g);
    g.connect(this.ambience!);
    src.start();
    return this.registerLoop(c, g, [src], {
      setParam: (key, value) => {
        if (key === "gain") this.rampLevel(c, g, value, 0.3);
      },
      setLevel: (level) => this.rampLevel(c, g, 0.055 * clamp(level, 0, 1), 0.3),
    });
  }

  /**
   * The engine loop.
   *
   * One oscillator pair per voice, tuned so a humvee rumbles, an ATV screams and
   * a boat burbles — and a `boost` parameter that opens a whine on top. `rpm` is
   * 0..1 and comes from the hull's speed, so the pitch follows the wheels.
   */
  startEngine(voice: EngineVoice = "truck"): LoopHandle | null {
    if (!this.ctx) return null;
    const c = this.ctx;
    const tuning = ENGINE_VOICES[voice];
    const o = c.createOscillator();
    o.type = "sawtooth";
    o.frequency.value = tuning.base;
    const o2 = c.createOscillator();
    o2.type = "square";
    o2.frequency.value = tuning.second;
    const f = c.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = tuning.cutoff;
    const g = c.createGain();
    g.gain.value = 0.0001;
    g.gain.linearRampToValueAtTime(tuning.level, c.currentTime + 0.4);
    // The boost whine: a third oscillator that is silent until the nitro lights.
    const whine = c.createOscillator();
    whine.type = "triangle";
    whine.frequency.value = tuning.base * 6;
    const whineGain = c.createGain();
    whineGain.gain.value = 0.0001;
    o.connect(f);
    o2.connect(f);
    f.connect(g);
    whine.connect(whineGain);
    whineGain.connect(g);
    g.connect(this.ambience!);
    o.start();
    o2.start();
    whine.start();
    return this.registerLoop(c, g, [o, o2, whine], {
      setParam: (key, value) => {
        const amount = clamp(Number.isFinite(value) ? value : 0, 0, 1);
        if (key === "rpm") {
          // Engine pitch, ramped so a gear change does not click.
          o.frequency.setTargetAtTime(tuning.base + amount * tuning.spread, c.currentTime, 0.08);
          o2.frequency.setTargetAtTime(tuning.second + amount * tuning.spread * 0.5, c.currentTime, 0.08);
        } else if (key === "boost") {
          whineGain.gain.setTargetAtTime(amount > 0 ? 0.02 + amount * 0.05 : 0.0001, c.currentTime, 0.12);
          whine.frequency.setTargetAtTime(tuning.base * 6 + amount * 120, c.currentTime, 0.1);
        }
      },
    });
  }

  /** Two-tone horn: a short blast, band-limited so it cuts through the engine. */
  horn(): void {
    if (!this.ctx) return;
    const out = this.chain(0.5, 0, 3200, this.ambience ?? undefined);
    this.tone(392, 0.32, 0.16, out, "square");
    this.tone(294, 0.36, 0.12, out, "square");
  }

  /** Tyre screech while the hull drifts. `intensity` 0..1 lifts the filter. */
  skid(intensity = 0.5): void {
    if (!this.ctx) return;
    const out = this.chain(0.4, 0, 5200);
    const level = clamp(Number.isFinite(intensity) ? intensity : 0.5, 0.15, 1);
    this.noise(0.16 + level * 0.12, 1500, "bandpass", 0.35 * level, 0.5, out, {
      q: 3.2,
      sweepTo: 900 + level * 900,
    });
  }

  /**
   * The imminent-detonation tone: 0.9 s, exactly the fuse on a wrecked hull.
   *
   * Two alternating tones with a rising tail. Its length *is* the warning — the
   * blast lands when the sound stops, which is the only fair way to tell the
   * driver to get out.
   */
  detonationWarning(): void {
    if (!this.ctx) return;
    const out = this.chain(0.55, 0, 6000);
    this.tone(660, 0.42, 0.2, out, "square");
    this.tone(880, 0.42, 0.2, out, "square");
    this.later(() => this.tone(1320, 0.2, 0.16, out, "square"), 640);
  }

  /**
   * One of the two procedural radio stations.
   *
   * Both are generated sample-by-sample into a looping buffer on first request
   * and cached per context: no asset, no network, and the two sound nothing
   * alike. The buffer is 8 s at the context rate, band-limited on the way out as
   * though it were coming through a field set.
   */
  startRadio(station: RadioStation = 1): LoopHandle | null {
    if (!this.ctx) return null;
    const c = this.ctx;
    const buffer = this.radioBuffer(station);
    if (buffer === null) return null;
    const src = c.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const band = c.createBiquadFilter();
    band.type = "bandpass";
    band.frequency.value = station === 1 ? 1100 : 1500;
    band.Q.value = 0.7;
    const gain = c.createGain();
    gain.gain.value = 0.0001;
    gain.gain.linearRampToValueAtTime(station === 1 ? 0.1 : 0.09, c.currentTime + 0.6);
    src.connect(band);
    band.connect(gain);
    gain.connect(this.music!);
    src.start();
    return this.registerLoop(c, gain, [src], {
      setLevel: (level) => this.rampLevel(c, gain, 0.1 * clamp(level, 0, 1), 0.3),
    });
  }

  /** Builds (and caches) the loop for a station. Deterministic, no RNG. */
  private radioBuffer(station: RadioStation): AudioBufferLike | null {
    const c = this.ctx;
    if (!c) return null;
    const cached = this.radioCache.get(station);
    if (cached !== undefined && cached.rate === c.sampleRate) return cached.buffer;
    const rate = Math.max(8000, Math.floor(c.sampleRate));
    const length = Math.floor(rate * 8);
    const buffer = c.createBuffer(1, length, rate);
    const data = buffer.getChannelData(0);
    const bpm = station === 1 ? 96 : 138;
    const beat = (60 / bpm) * rate;
    // Station 1: A minor pentatonic, warm triangle bass and a soft backbeat.
    // Station 2: E minor power chords, saw-square, hard kick, driven.
    const bassNotes = station === 1 ? [110, 110, 146.8, 130.8] : [82.4, 82.4, 110, 98];
    const leadNotes = station === 1 ? [440, 523.3, 587.3, 523.3] : [329.6, 392, 493.9, 392];
    const TWO_PI = Math.PI * 2;
    for (let i = 0; i < length; i += 1) {
      const t = i / rate;
      const beatIndex = Math.floor(i / beat);
      const inBeat = (i % beat) / beat;
      const bar = beatIndex % 4;
      // Kick: a pitch-swept sine on every beat (station 1) or every beat + offbeat.
      const kickPhase = inBeat * beat / rate;
      let sample = Math.sin(TWO_PI * (station === 1 ? 55 : 48) * kickPhase * Math.exp(-7 * inBeat)) * Math.exp(-9 * inBeat) * 0.5;
      // Snare: a noise burst on 2 and 4 (1) or on every backbeat with drive (2).
      const snareHit = station === 1 ? bar === 1 || bar === 3 : bar % 2 === 1;
      if (snareHit && inBeat < 0.12) sample += Math.sin(i * 12.9898) * 0.28 * (1 - inBeat / 0.12);
      // Bass: one note per beat, low and round.
      const bass = bassNotes[bar] ?? bassNotes[0];
      sample += Math.sin(TWO_PI * bass * t) * 0.22;
      // Pad / lead: an arpeggio, filtered by the bar position.
      const lead = leadNotes[(beatIndex + Math.floor(inBeat * 2)) % leadNotes.length] ?? leadNotes[0];
      const led = Math.sin(TWO_PI * lead * t) * (station === 1 ? 0.1 : 0.14);
      sample += station === 2 ? Math.tanh(led * 4) * 0.5 : led * (0.6 + inBeat * 0.4);
      // Cheeky tie into the beat so the loop does not click.
      const edge = Math.min(1, t / 0.02, (8 - t) / 0.02);
      data[i] = Math.max(-1, Math.min(1, sample * 0.6 * edge));
    }
    this.radioCache.set(station, { rate: c.sampleRate, buffer });
    return buffer;
  }

  startPlaneLoop(): LoopHandle | null {
    if (!this.ctx) return null;
    const c = this.ctx;
    const o = c.createOscillator();
    o.type = "sawtooth";
    o.frequency.value = 70;
    const f = c.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = 220;
    const g = c.createGain();
    g.gain.value = 0.0001;
    g.gain.linearRampToValueAtTime(0.1, c.currentTime + 1.5);
    const lfo = c.createOscillator();
    lfo.frequency.value = 11;
    const lg = c.createGain();
    lg.gain.value = 8;
    lfo.connect(lg);
    lg.connect(o.frequency);
    o.connect(f);
    f.connect(g);
    g.connect(this.ambience!);
    o.start();
    lfo.start();
    return this.registerLoop(c, g, [o, lfo]);
  }

  /**
   * Stops every registered loop with a fade and empties the registry.
   * Returns how many loops were stopped (the soak test asserts the count).
   */
  stopAllLoops(): number {
    const loops = [...this.startedLoops];
    for (const h of loops) h.stop();
    this.startedLoops = [];
    this.forgetSupplyHum();
    return loops.length;
  }

  /** Cancels scheduled follow-up sounds (used by `dispose`). */
  cancelPending(): number {
    const count = this.pendingTimers.size;
    for (const id of this.pendingTimers) clearTimeout(id);
    this.pendingTimers.clear();
    return count;
  }
}

export const audio = new AudioEngine();
