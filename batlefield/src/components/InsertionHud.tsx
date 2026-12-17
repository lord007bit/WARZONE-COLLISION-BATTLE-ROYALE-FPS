"use client";

// ============================================================
// INSERTION HUD — ALT / SPD / HDG, the jump prompt and the cabin frame (5D)
// ============================================================
//
// The insertion is the one phase where the player has nothing to shoot and
// everything to read, so the HUD gets out of the way and shows three numbers and
// one instruction:
//
//   • **flight strip** — altitude, airspeed, heading, in the corner an aircraft
//     would put them, with a window bar underneath so the jump is a *when*, not a
//     guess;
//   • **the prompt** — one line, centred low, naming the key and the distance to
//     the marked drop point;
//   • **the cabin frame** — a soft vignette + scanline while the camera is inside
//     the fuselage, so the cut to the ramp lands as a cut.
//
// Everything displayed comes from `insertion.ts` through `hud.insertion`; this
// component does no arithmetic beyond formatting.

import type { DropPoint, InsertionReadout } from "@/game/types";
import type { HudPalette } from "@/lib/accessibility";

export interface InsertionHudProps {
  insertion: InsertionReadout;
  dropPoint: DropPoint | null;
  /** `SPACE`-style hint for the jump action. */
  jumpHint: string;
  /** `BACKSPACE`-style hint for the skip action. */
  skipHint: string;
  palette: HudPalette;
  /** True while the player is under canopy rather than in the aircraft. */
  inDrop: boolean;
}

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}

function pad3(n: number): string {
  const v = Math.max(0, Math.round(n));
  return String(v).padStart(3, "0");
}

export function InsertionHud({ insertion, dropPoint, jumpHint, skipHint, palette, inDrop }: InsertionHudProps) {
  const progress = clamp01(insertion.windowProgress);
  const cabin = insertion.view === "cabin" && !inDrop;

  return (
    <>
      {/* ---- cabin frame: only while the camera is inside the aircraft ---- */}
      {cabin && (
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              "radial-gradient(ellipse at 50% 46%, rgba(0,0,0,0) 42%, rgba(0,0,0,0.52) 100%)",
          }}
          aria-hidden
        />
      )}

      {/* ---- flight strip, top centre ---- */}
      <div className="absolute left-1/2 top-4 -translate-x-1/2 flex items-stretch gap-1.5">
        {[
          { label: "ALT", value: `${pad3(insertion.alt)}`, unit: "M" },
          { label: "SPD", value: `${pad3(insertion.spd)}`, unit: "M/S" },
          { label: "HDG", value: `${pad3(insertion.hdg)}`, unit: "" },
        ].map((row) => (
          <div key={row.label} className="panel clip-corner px-3 py-1.5 text-center min-w-[74px]">
            <div className="text-[8px] tracking-[0.3em] text-white/40">{row.label}</div>
            <div className="font-display text-lg leading-none tabular-nums text-white/90">
              {row.value}
              <span className="text-[9px] text-white/40 ml-0.5">{row.unit}</span>
            </div>
          </div>
        ))}
        <div className="panel clip-corner px-3 py-1.5 min-w-[120px]">
          <div className="text-[8px] tracking-[0.3em] text-white/40">JUMP WINDOW</div>
          <div className="h-1.5 bg-white/10 mt-1.5 overflow-hidden">
            <div
              className="h-full"
              style={{
                width: `${progress * 100}%`,
                background: insertion.canJump ? palette.good : palette.info,
                transition: "width 120ms linear",
              }}
            />
          </div>
          <div className="text-[9px] text-white/45 mt-1 tabular-nums">
            {insertion.canJump ? `${insertion.secondsLeft.toFixed(1)}s LEFT` : "STAND BY"}
          </div>
        </div>
      </div>

      {/* ---- the prompt ---- */}
      <div className="absolute left-1/2 bottom-[24%] -translate-x-1/2 text-center w-[480px]">
        {!inDrop && insertion.canJump && (
          <div className="announce-in">
            <div
              className={`font-display text-2xl tracking-[0.28em] ${insertion.closing ? "pulse-warn" : ""}`}
              style={{ color: insertion.closing ? palette.arc : palette.good }}
            >
              {jumpHint} — JUMP
            </div>
            <div className="text-white/60 text-[11px] tracking-widest mt-1">
              {dropPoint && insertion.targetDist !== null
                ? `${insertion.targetDist} M TO DROP POINT · ${insertion.targetEta?.toFixed(1)}S TO GROUND`
                : "NO DROP POINT MARKED — [M] TO PLAN YOUR DROP"}
            </div>
          </div>
        )}
        {!inDrop && !insertion.canJump && (
          <div className="text-white/55 tracking-[0.3em] text-xs font-semibold">
            {insertion.windowProgress > 0 ? "JUMP WINDOW CLOSING" : "STAND BY FOR JUMP POINT…"}
          </div>
        )}
        {inDrop && (
          <div className="text-white/70 text-[11px] tracking-[0.2em]">
            {dropPoint && insertion.targetDist !== null
              ? `${insertion.targetDist} M TO DROP POINT · ALT ${insertion.alt.toFixed(0)} M`
              : `FREEFALL · ALT ${insertion.alt.toFixed(0)} M`}
          </div>
        )}
        {!inDrop && (
          <div className="text-[9px] tracking-[0.25em] text-white/30 mt-2">
            {skipHint} SKIP CINEMATIC
          </div>
        )}
      </div>
    </>
  );
}
