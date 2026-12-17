"use client";

// ============================================================
// THROW HUD — cook ring, throwable ring, smoke and flash state (Phase 5C)
// ============================================================
//
// Cooking is invisible unless the HUD shows it: the player needs to know how much
// fuse is left, whether they are past the safe window, and what they are about to
// throw. This component is that read-out, plus the two ambient states a throwable
// fight creates (smoke obscuring your own aim, and the tail of a flashbang).
//
// Everything is driven by `grenades.ts` numbers, so the ring and the fuse cannot
// disagree about when it goes off.

import { GRENADES, isGrenadeKind, type GrenadeKind } from "@/game/grenades";
import type { HudPalette } from "@/lib/accessibility";

export interface ThrowHudProps {
  kind: string;
  /** Seconds cooked so far (0 when not cooking). */
  cook: number;
  /** Safe cook window for this throwable. */
  cookMax: number;
  /** Throwables carried. */
  count: number;
  /** 0..1 smoke between the eye and the aim point. */
  smoke: number;
  /** Seconds of flash blindness left. */
  flash: number;
  palette: HudPalette;
  /** Key hint for the cycle action, e.g. "B". */
  cycleHint: string;
}

const RING_R = 17;
const RING_LEN = 2 * Math.PI * RING_R;

export function ThrowHud({ kind, cook, cookMax, count, smoke, flash, palette, cycleHint }: ThrowHudProps) {
  const safe: GrenadeKind = isGrenadeKind(kind) ? kind : "frag";
  const spec = GRENADES[safe];
  const cooking = cook > 0.01;
  const progress = cookMax > 0 ? Math.min(1, cook / cookMax) : 0;
  const overCooked = cooking && cookMax > 0 && cook >= cookMax;

  return (
    <>
      {/* ---- throwable selector, bottom-centre above the quickbar ---- */}
      <div className="absolute left-1/2 bottom-[150px] -translate-x-1/2 flex items-center gap-2 pointer-events-none">
        <div
          className={`panel clip-corner px-3 py-1.5 flex items-center gap-2 ${count === 0 ? "opacity-40" : ""}`}
          style={{ borderColor: overCooked ? "var(--danger)" : undefined }}
        >
          <span
            className="inline-block h-2 w-2 rounded-full"
            style={{ background: overCooked ? "var(--danger)" : palette.crosshair }}
          />
          <span className="font-display text-xs tracking-[0.24em]">{spec.label}</span>
          <span className="text-[10px] text-white/45 tracking-widest">×{count}</span>
          <span className="text-[9px] text-white/30 tracking-widest">[{cycleHint}]</span>
        </div>
        {cooking && (
          <svg width="44" height="44" viewBox="0 0 44 44" aria-hidden>
            <circle cx="22" cy="22" r={RING_R} fill="none" stroke="rgba(255,255,255,0.16)" strokeWidth="3" />
            <circle
              cx="22"
              cy="22"
              r={RING_R}
              fill="none"
              stroke={overCooked ? "var(--danger)" : progress > 0.75 ? "var(--warn, #ffae3d)" : "var(--info)"}
              strokeWidth="3"
              strokeLinecap="round"
              strokeDasharray={`${(RING_LEN * progress).toFixed(1)} ${RING_LEN.toFixed(1)}`}
              transform="rotate(-90 22 22)"
            />
            <text
              x="22"
              y="26"
              textAnchor="middle"
              className="fill-white/80"
              style={{ fontSize: 10, fontFamily: "monospace" }}
            >
              {overCooked ? "!!" : (spec.fuse - cook).toFixed(1)}
            </text>
          </svg>
        )}
      </div>

      {/* ---- smoke on your own sight line ---- */}
      {smoke > 0.35 && (
        <div className="absolute left-1/2 top-[calc(50%+96px)] -translate-x-1/2 text-[9px] tracking-[0.3em] text-white/45">
          SIGHT OBSCURED
        </div>
      )}

      {/* ---- flashbang aftermath: a bright rim that fades with the blind ---- */}
      {flash > 0.02 && (
        <div
          className="absolute inset-0 pointer-events-none flash-overlay"
          style={{
            background: "radial-gradient(circle at 50% 45%, rgba(255,255,255,0.92), rgba(255,255,255,0.55) 45%, rgba(255,255,255,0.12) 80%)",
            // The peak is a CSS variable so `prefers-reduced-motion` can dim the
            // whole-screen flash without any JavaScript: a full-brightness white
            // frame is a photosensitivity hazard, and dimming it keeps the blind
            // (you still see the wheel above) while removing the strobe.
            opacity: `calc(var(--flash-peak, 1) * ${Math.min(1, flash / 2.2).toFixed(3)})`,
            transition: "opacity 120ms linear",
          }}
        />
      )}
    </>
  );
}
