// ============================================================
// PERF — the frame budget, measured instead of assumed (Phase 5A)
// ============================================================
//
// There is no GPU in the environment this game is built in, so "60 FPS" has
// always been an argument rather than a measurement. This module makes the
// frame budget observable in two places at once:
//
//   • the **F1 overlay** in the running game — FPS, frame time, a rolling graph,
//     draw calls, triangles, geometries/textures and JS heap;
//   • the **test suite**, head-lessly, via `PerfMonitor` plus `assertBudget`,
//     which the geometry-heavy phases use to prove their draw-call accounting
//     before anyone looks at a screen.
//
// It deliberately does not touch `three`, the DOM or `performance` at import
// time, so it is safe to import from a Node test.

/** Everything the overlay draws, all of it optional except the frame timing. */
export interface PerfSnapshot {
  /** Frames per second, smoothed. */
  fps: number;
  /** Mean frame time over the sample window, milliseconds. */
  frameMs: number;
  /** Worst frame in the window, milliseconds. */
  peakMs: number;
  /** Engine-side CPU time (the game's own update+render call), milliseconds. */
  cpuMs: number;
  /** `renderer.info.render.calls`. */
  draws: number;
  /** `renderer.info.render.triangles`. */
  triangles: number;
  /** Live GPU buffers/objects owned by three. */
  geometries: number;
  textures: number;
  programs: number;
  /** `performance.memory.usedJSHeapSize` in MB when the browser exposes it. */
  heapMb: number;
  /** Rolling frame times, oldest first, for the graph. */
  history: readonly number[];
}

/** Budget the build is held to. Enforced by tests and shown red in the overlay. */
export interface PerfBudget {
  frameMs: number;
  draws: number;
  triangles: number;
}

/**
 * Budget per quality preset.
 *
 * These are the tightened Phase 5A numbers for integrated/laptop GPUs: a
 * mid-range laptop has to hold 60 FPS at "high" with these ceilings, and every
 * later phase spends its draw-call increase out of the same envelope.
 */
export const PERF_BUDGETS: Record<"low" | "medium" | "high", PerfBudget> = {
  low: { frameMs: 16.7, draws: 320, triangles: 900_000 },
  medium: { frameMs: 16.7, draws: 550, triangles: 1_500_000 },
  high: { frameMs: 16.7, draws: 900, triangles: 2_200_000 },
};

/** Hard caps used by tests: above these the build is rejected regardless. */
export const PERF_CEILING: PerfBudget = { frameMs: 20, draws: 1_100, triangles: 2_800_000 };

/**
 * Delivery caps (task 5N): what the *download* may weigh, not what a frame may
 * cost. `budget.test.ts` measures the real tree against these, so a stray 20 MB
 * texture or a reintroduced audio file fails the gate instead of shipping.
 *
 * `audioFiles: 0` is the 5K promise stated as a number: the whole soundscape is
 * synthesized, and `public/audio/manifest.json` is the only file allowed there.
 */
export const BUNDLE_BUDGET = {
  /** First-load JS for the game shell, uncompressed KB (the chunks Next emits). */
  firstLoadJsKb: 1_600,
  /** Every JS chunk in the static output, uncompressed KB. */
  totalChunksKb: 4_800,
  /** Everything under `public/` in MB. */
  publicAssetsMb: 16,
  /** Fonts specifically, in KB — five woff2 faces ship today. */
  fontsKb: 240,
  /** Audio files under `public/`. Only the optional manifest is permitted. */
  audioFiles: 0,
  /** WebGL contexts the whole app may hold at once (armory + match = 1). */
  webglContexts: 1,
} as const;

const HISTORY = 120;

export class PerfMonitor {
  private readonly frames: number[] = [];
  private frameCount = 0;
  private fps = 0;
  private lastCpu = 0;
  private counters: { draws: number; triangles: number; geometries: number; textures: number; programs: number } = {
    draws: 0,
    triangles: 0,
    geometries: 0,
    textures: 0,
    programs: 0,
  };

  /** Records one rendered frame. `dt` is in seconds. */
  frame(dt: number, cpuSeconds = 0): void {
    if (!Number.isFinite(dt) || dt <= 0) return;
    const ms = dt * 1000;
    this.frames.push(ms);
    if (this.frames.length > HISTORY) this.frames.shift();
    this.lastCpu = Number.isFinite(cpuSeconds) ? Math.max(0, cpuSeconds) * 1000 : 0;
    this.frameCount += 1;
    // Smoothed FPS from the window mean: stable enough to read, live enough to
    // notice a stall.
    const mean = this.meanFrameMs();
    this.fps = mean > 0 ? 1000 / mean : 0;
  }

  /** Copies `renderer.info` in. Kept structural so tests can pass a plain object. */
  countersFrom(info: {
    render?: { calls?: number; triangles?: number };
    memory?: { geometries?: number; textures?: number };
    programs?: readonly unknown[] | null;
  }): void {
    const render = info.render;
    const memory = info.memory;
    this.counters = {
      draws: Number(render?.calls ?? 0),
      triangles: Number(render?.triangles ?? 0),
      geometries: Number(memory?.geometries ?? 0),
      textures: Number(memory?.textures ?? 0),
      programs: Array.isArray(info.programs) ? info.programs.length : 0,
    };
  }

  meanFrameMs(): number {
    if (this.frames.length === 0) return 0;
    let sum = 0;
    for (const value of this.frames) sum += value;
    return sum / this.frames.length;
  }

  peakFrameMs(): number {
    let peak = 0;
    for (const value of this.frames) if (value > peak) peak = value;
    return peak;
  }

  /** Frames recorded since construction (the overlay shows it as a sanity check). */
  get framesRendered(): number {
    return this.frameCount;
  }

  snapshot(heapBytes = 0): PerfSnapshot {
    return {
      fps: this.fps,
      frameMs: this.meanFrameMs(),
      peakMs: this.peakFrameMs(),
      cpuMs: this.lastCpu,
      draws: this.counters.draws,
      triangles: this.counters.triangles,
      geometries: this.counters.geometries,
      textures: this.counters.textures,
      programs: this.counters.programs,
      heapMb: heapBytes > 0 ? heapBytes / (1024 * 1024) : 0,
      history: this.frames.slice(),
    };
  }

  reset(): void {
    this.frames.length = 0;
    this.frameCount = 0;
    this.fps = 0;
    this.lastCpu = 0;
    this.counters = { draws: 0, triangles: 0, geometries: 0, textures: 0, programs: 0 };
  }
}

export interface BudgetVerdict {
  ok: boolean;
  /** Human-readable failures, empty when `ok`. */
  failures: string[];
}

/**
 * Compares a snapshot against a budget.
 *
 * `toleranceMs` exists because CI-less test machines are noisy: the frame-time
 * check is advisory in tests and strict in the overlay.
 */
export function checkBudget(snapshot: PerfSnapshot, budget: PerfBudget, toleranceMs = 0): BudgetVerdict {
  const failures: string[] = [];
  if (snapshot.draws > budget.draws) failures.push(`draw calls ${snapshot.draws} > ${budget.draws}`);
  if (snapshot.triangles > budget.triangles) failures.push(`triangles ${snapshot.triangles} > ${budget.triangles}`);
  if (snapshot.frameMs > budget.frameMs + toleranceMs) {
    failures.push(`frame ${snapshot.frameMs.toFixed(2)} ms > ${(budget.frameMs + toleranceMs).toFixed(2)} ms`);
  }
  return { ok: failures.length === 0, failures };
}

/** The three numbers the overlay colours red when exceeded. */
export function budgetState(snapshot: PerfSnapshot, budget: PerfBudget): { draws: boolean; tris: boolean; frame: boolean } {
  return {
    draws: snapshot.draws > budget.draws,
    tris: snapshot.triangles > budget.triangles,
    frame: snapshot.frameMs > budget.frameMs,
  };
}
