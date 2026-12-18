"use client";

// ============================================================
// PERF OVERLAY — the frame budget on screen (Phase 5A)
// ============================================================
//
// Press F1 in a match. The overlay is deliberately not pretty: it is a
// development instrument that happens to ship, and its job is to answer three
// questions in one glance — am I at 60, am I inside my draw-call budget, and is
// the frame time coming from the CPU or the GPU.
//
// The numbers come from `game/perf.ts`, which is also what the tests assert
// against, so the overlay can never flatter the build.

import { useEffect, useState } from "react";
import {
  PERF_BUDGETS,
  budgetState,
  type PerfBudget,
  type PerfSnapshot,
} from "@/game/perf";
import type { Game } from "@/game/game";

export interface PerfOverlayProps {
  visible: boolean;
  gameRef: React.RefObject<Game | null>;
  /** Which budget row to compare against; follows the quality setting. */
  preset?: keyof typeof PERF_BUDGETS;
  onClose?: () => void;
}

function rowClass(bad: boolean): string {
  return bad ? "text-[var(--danger)]" : "text-[var(--good)]";
}

function fmtK(value: number): string {
  return value >= 10_000 ? `${(value / 1000).toFixed(1)}k` : value.toFixed(0);
}

/** A 120-frame sparkline, drawn in one polyline. */
function Graph({ history, budget }: { history: readonly number[]; budget: PerfBudget }) {
  if (history.length === 0) return <div className="h-[34px] w-[190px] bg-black/40" />;
  const peak = Math.max(budget.frameMs * 2, ...history);
  const step = 190 / Math.max(1, history.length - 1);
  const points = history
    .map((ms, i) => `${(i * step).toFixed(1)},${(34 - (ms / peak) * 34).toFixed(1)}`)
    .join(" ");
  const budgetY = (34 - (budget.frameMs / peak) * 34).toFixed(1);
  return (
    <svg width={190} height={34} className="block" aria-hidden>
      <line x1={0} y1={budgetY} x2={190} y2={budgetY} stroke="rgba(255,255,255,0.35)" strokeDasharray="3 3" />
      <polyline points={points} fill="none" stroke="var(--info, #6bd3ff)" strokeWidth={1.2} />
    </svg>
  );
}

/** Audio-thread rows (5N): the four things the 5K budget promises. */
interface AudioTelemetry {
  loops: number;
  timers: number;
  convolvers: number;
  zone: string;
  masked: boolean;
  peak: number;
}

export function PerfOverlay({ visible, gameRef, preset = "high", onClose }: PerfOverlayProps) {
  const [snap, setSnap] = useState<PerfSnapshot | null>(null);
  const [audioTel, setAudioTel] = useState<AudioTelemetry | null>(null);
  const budget = PERF_BUDGETS[preset];

  useEffect(() => {
    // Hidden: nothing to sample. The last snapshot is simply not rendered, so
    // this effect never has to set state during render teardown.
    if (!visible) return;
    // 5 Hz is plenty for a human reading numbers, and it keeps the overlay from
    // contributing to the thing it measures.
    const id = window.setInterval(() => {
      const game = gameRef.current;
      if (!game) return;
      const heap = (performance as Performance & { memory?: { usedJSHeapSize?: number } }).memory?.usedJSHeapSize ?? 0;
      setSnap(game.perf.snapshot(heap));
      // Audio lives outside the renderer, so it is sampled alongside: loops and
      // timers must return to zero after every cue, and the convolver count is
      // the shared-reverb budget (≤ 4, never one per sound).
      setAudioTel(game.audioTelemetry);
    }, 200);
    return () => window.clearInterval(id);
  }, [visible, gameRef]);

  if (!visible) return null;
  const state = snap ? budgetState(snap, budget) : { draws: false, tris: false, frame: false };

  return (
    <div className="absolute left-3 top-3 z-40 pointer-events-auto select-none font-mono text-[11px] leading-[1.45] text-white/85">
      <div className="rounded-sm border border-white/15 bg-black/72 px-3 py-2 backdrop-blur-sm">
        <div className="mb-1 flex items-center gap-2 text-[10px] tracking-[0.24em] text-white/45">
          <span>FRAME BUDGET</span>
          <span className="text-white/25">·</span>
          <span>{preset.toUpperCase()}</span>
          {onClose && (
            <button type="button" onClick={onClose} className="ml-auto text-white/45 hover:text-white" aria-label="Close performance overlay">
              ✕
            </button>
          )}
        </div>

        <div className="grid grid-cols-[auto_auto] gap-x-3">
          <span className="text-white/45">FPS</span>
          <span className="text-right">{snap ? snap.fps.toFixed(0) : "—"}</span>
          <span className="text-white/45">FRAME</span>
          <span className={`text-right ${rowClass(state.frame)}`}>
            {snap ? `${snap.frameMs.toFixed(2)} ms` : "—"}
          </span>
          <span className="text-white/45">PEAK</span>
          <span className={`text-right ${snap && snap.peakMs > budget.frameMs * 2 ? "text-[var(--warn,#ffae3d)]" : ""}`}>
            {snap ? `${snap.peakMs.toFixed(1)} ms` : "—"}
          </span>
          <span className="text-white/45">CPU</span>
          <span className="text-right">{snap ? `${snap.cpuMs.toFixed(2)} ms` : "—"}</span>
          <span className="text-white/45">DRAWS</span>
          <span className={`text-right ${rowClass(state.draws)}`}>
            {snap ? `${snap.draws} / ${budget.draws}` : "—"}
          </span>
          <span className="text-white/45">TRIS</span>
          <span className={`text-right ${rowClass(state.tris)}`}>
            {snap ? `${fmtK(snap.triangles)} / ${fmtK(budget.triangles)}` : "—"}
          </span>
          <span className="text-white/45">GEO/TEX</span>
          <span className="text-right">{snap ? `${snap.geometries} / ${snap.textures}` : "—"}</span>
          {snap && snap.heapMb > 0 && (
            <>
              <span className="text-white/45">HEAP</span>
              <span className="text-right">{snap.heapMb.toFixed(1)} MB</span>
            </>
          )}
          {audioTel && (
            <>
              <span className="text-white/45">AUDIO</span>
              <span className={`text-right ${audioTel.loops === 0 && audioTel.timers === 0 ? "text-white/80" : "text-[var(--warn,#ffae3d)]"}`}>
                {audioTel.loops} LOOPS · {audioTel.timers} TIMERS
              </span>
              <span className="text-white/45">REVERB</span>
              <span className="text-right">{audioTel.convolvers} CONV · {audioTel.zone.toUpperCase()}</span>
              <span className="text-white/45">MIX</span>
              <span className={`text-right ${audioTel.peak > 1 ? "text-[var(--danger)]" : "text-[var(--good)]"}`}>
                PEAK {audioTel.peak.toFixed(2)}{audioTel.masked ? " · MASKED" : ""}
              </span>
            </>
          )}
        </div>

        <div className="mt-2 border-t border-white/10 pt-2">
          <Graph history={snap?.history ?? []} budget={budget} />
        </div>
        <div className="mt-1 text-[9px] tracking-[0.18em] text-white/30">
          F1 TO CLOSE · BUDGET {budget.frameMs.toFixed(1)} MS / {budget.draws} DRAWS
        </div>
      </div>
    </div>
  );
}
