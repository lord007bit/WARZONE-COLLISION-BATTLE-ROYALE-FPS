// ============================================================
// AUDIO ASSETS — optional recorded cues that override the synth (task 3.1)
// ============================================================
//
// The game ships with **no audio files**, and that is a supported state: the
// loader reads `/audio/manifest.json` once, sees an empty cue list and stops.
// Nothing is fetched per cue, so an installation without audio produces **zero
// 404s** and no console noise (this module never logs).
//
// An operator who wants recorded gunshots/drops the files into
// `public/audio/` and lists them:
//
//   { "version": 1,
//     "cues": { "shot.ar": "ar.wav", "footstep.hard": "boot-hard.ogg" } }
//
// Every failure mode is silent and falls back to the synthesiser:
//   • manifest missing / invalid / not JSON        → synth for everything;
//   • a cue path that escapes `/audio/` or is not
//     `.wav`/`.ogg`/`.mp3`/`.m4a`                  → that cue is ignored;
//   • fetch fails or the browser cannot decode it  → that cue is ignored.
//
// Pure helpers (`parseAudioManifest`, `cueFor*`) are unit-tested head-lessly;
// `AudioAssetLibrary` is the only part that touches the network/decoder.

import type { AudioBufferLike, AudioContextLike } from "./audio";

/** Every cue the engine can substitute. Ids double as manifest keys. */
export const AUDIO_CUES = [
  "shot.pistol",
  "shot.smg",
  "shot.ar",
  "shot.lmg",
  "shot.shotgun",
  "shot.dmr",
  "shot.sniper",
  "reload.0",
  "reload.1",
  "reload.2",
  "footstep.grass",
  "footstep.hard",
  "footstep.sand",
  "footstep.water",
  "footstep.wood",
  "footstep.metal",
] as const;

export type AudioCue = (typeof AUDIO_CUES)[number];

export interface AudioManifest {
  version: number;
  /** Cue → file path relative to `/audio/`, validated by `parseAudioManifest`. */
  cues: Partial<Record<AudioCue, string>>;
}

export const EMPTY_AUDIO_MANIFEST: AudioManifest = { version: 1, cues: {} };

/** Extensions the browser can decode without extra libraries. */
const ALLOWED_EXTENSIONS = [".wav", ".ogg", ".mp3", ".m4a"] as const;

/** Longest file name accepted from the manifest (defensive). */
const MAX_PATH_LENGTH = 120;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * True when `path` is a plain relative file inside `/audio/`.
 *
 * Rejects absolute URLs, `..` traversal, query strings and unknown extensions:
 * a manifest is data, and data is not allowed to point the loader anywhere.
 */
export function isSafeCuePath(path: unknown): path is string {
  if (typeof path !== "string") return false;
  const value = path.trim();
  if (value.length === 0 || value.length > MAX_PATH_LENGTH) return false;
  if (value.includes("..") || value.includes("://") || value.startsWith("/")) return false;
  if (value.includes("?") || value.includes("#") || value.includes("\\")) return false;
  if (!/^[A-Za-z0-9 _\-./]+$/.test(value)) return false;
  const lower = value.toLowerCase();
  return ALLOWED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/**
 * Lenient manifest reader: never throws, always returns a usable manifest.
 *
 * Unknown cue names, unsafe paths and a junk `version` are dropped rather than
 * failing the whole file — one bad line must not cost the operator every other
 * recording.
 */
export function parseAudioManifest(input: unknown): AudioManifest {
  if (!isRecord(input)) return { ...EMPTY_AUDIO_MANIFEST, cues: {} };
  const version =
    typeof input.version === "number" && Number.isFinite(input.version) && input.version > 0
      ? Math.trunc(input.version)
      : 1;
  const cues: Partial<Record<AudioCue, string>> = {};
  const rawCues = input.cues;
  if (isRecord(rawCues)) {
    for (const cue of AUDIO_CUES) {
      const path = rawCues[cue];
      if (isSafeCuePath(path)) cues[cue] = path.trim();
    }
  }
  return { version, cues };
}

/** Number of cues a manifest actually installs (used by the docs/test). */
export function manifestCueCount(manifest: AudioManifest): number {
  return Object.keys(manifest.cues).length;
}

/** Cue id for a weapon class; unknown classes fall back to the rifle cue. */
export function cueForShotClass(cls: string): AudioCue {
  switch (cls) {
    case "pistol":
      return "shot.pistol";
    case "smg":
      return "shot.smg";
    case "lmg":
      return "shot.lmg";
    case "shotgun":
      return "shot.shotgun";
    case "dmr":
      return "shot.dmr";
    case "sniper":
      return "shot.sniper";
    default:
      return "shot.ar";
  }
}

export function cueForFootstep(surface: string): AudioCue {
  switch (surface) {
    case "hard":
      return "footstep.hard";
    case "sand":
      return "footstep.sand";
    case "water":
      return "footstep.water";
    case "wood":
      return "footstep.wood";
    case "metal":
      return "footstep.metal";
    default:
      return "footstep.grass";
  }
}

export function cueForReload(stage: 0 | 1 | 2): AudioCue {
  return stage === 0 ? "reload.0" : stage === 1 ? "reload.1" : "reload.2";
}

export interface AssetLoadReport {
  /** Cues decoded and ready to play. */
  loaded: number;
  /** Cues listed but rejected (bad path, network, decode). */
  failed: number;
  /** True when a manifest was read at all. */
  manifest: boolean;
}

/**
 * Decoded-buffer cache for the manifest's cues.
 *
 * `load()` is idempotent and re-entrancy safe: a second call while the first is
 * in flight returns the same promise, so a match restart never re-downloads.
 */
export class AudioAssetLibrary {
  private buffers = new Map<AudioCue, AudioBufferLike>();
  private errors = new Set<AudioCue>();
  private manifest: AudioManifest = { ...EMPTY_AUDIO_MANIFEST, cues: {} };
  private inFlight: Promise<AssetLoadReport> | null = null;
  /** Set after a successful load so `buffer()` can be a pure map lookup. */
  private ready = false;

  /** Cues currently available as recordings. */
  get available(): readonly AudioCue[] {
    return [...this.buffers.keys()];
  }

  get isReady(): boolean {
    return this.ready;
  }

  /** The manifest in use (empty until `load()` resolves). */
  get installed(): AudioManifest {
    return this.manifest;
  }

  /** Decoded buffer for a cue, or `null` to fall back to the synth. */
  buffer(cue: string): AudioBufferLike | null {
    if (!this.ready) return null;
    return this.buffers.get(cue as AudioCue) ?? null;
  }

  /**
   * Reads the manifest and decodes every cue it lists.
   *
   * `baseUrl` is overridable so the test suite can point at a data URL or a
   * local fixture without touching the network. All failures are counted.
   */
  load(
    ctx: AudioContextLike,
    baseUrl = "/audio/",
    fetchImpl: typeof fetch | null = typeof fetch === "function" ? fetch : null,
  ): Promise<AssetLoadReport> {
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.run(ctx, baseUrl, fetchImpl);
    return this.inFlight;
  }

  private async run(
    ctx: AudioContextLike,
    baseUrl: string,
    fetchImpl: typeof fetch | null,
  ): Promise<AssetLoadReport> {
    const report: AssetLoadReport = { loaded: 0, failed: 0, manifest: false };
    try {
      if (!fetchImpl) return report;
      const response = await fetchImpl(`${baseUrl}manifest.json`, { cache: "no-store" });
      if (!response.ok) return report;
      this.manifest = parseAudioManifest(await response.json());
      report.manifest = true;
    } catch {
      // No manifest, invalid JSON, offline: stay on the synthesiser.
      return report;
    }

    const entries = Object.entries(this.manifest.cues) as [AudioCue, string][];
    for (const [cue, path] of entries) {
      try {
        const response = await fetchImpl(`${baseUrl}${path}`, { cache: "force-cache" });
        if (!response.ok) {
          this.errors.add(cue);
          report.failed += 1;
          continue;
        }
        const bytes = await response.arrayBuffer();
        const decoded = await decodeAudioData(ctx, bytes);
        if (!decoded) {
          this.errors.add(cue);
          report.failed += 1;
          continue;
        }
        this.buffers.set(cue, decoded);
        report.loaded += 1;
      } catch {
        this.errors.add(cue);
        report.failed += 1;
      }
    }
    this.ready = true;
    return report;
  }

  /** True when a cue was listed but could not be loaded. */
  failed(cue: AudioCue): boolean {
    return this.errors.has(cue);
  }
}

/**
 * `AudioContext.decodeAudioData` is callback based in old browsers and
 * promise based everywhere current. This handles both without `any`, and
 * resolves `null` when the context cannot decode in this environment.
 */
function decodeAudioData(ctx: AudioContextLike, bytes: ArrayBuffer): Promise<AudioBufferLike | null> {
  const candidate = ctx as Partial<{
    decodeAudioData(data: ArrayBuffer): Promise<AudioBufferLike>;
  }>;
  if (typeof candidate.decodeAudioData !== "function") return Promise.resolve(null);
  return candidate.decodeAudioData(bytes).then(
    (buffer) => buffer,
    () => null,
  );
}
