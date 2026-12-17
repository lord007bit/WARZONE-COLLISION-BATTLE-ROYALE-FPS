"use client";

// ============================================================
// HIT FEEDBACK — multi-kill banners and near-miss ticks (Phase 5C)
// ============================================================
//
// Two different jobs, one small layer:
//
//   • **kill chains.** Two kills inside the window banner "DOUBLE KILL", three
//     "TRIPLE", four "QUAD", five or more "MULTI KILL". They stack, expire and
//     never overlap with the announce strip because they sit above centre.
//   • **near misses.** A thin crack indicator on the side the round came from,
//     so a player who is being shot at from behind learns it before they die.
//     It is deliberately quiet: loud near-miss feedback makes every bot with a
//     bad aim feel like a threat.

import type { HudPalette } from "@/lib/accessibility";

export interface KillChain {
  id: number;
  count: number;
  at: number;
}

export interface CrackTick {
  id: number;
  /** Bearing in radians relative to the player's facing. */
  angle: number;
  at: number;
}

export interface HitFeedbackProps {
  chains: KillChain[];
  cracks: CrackTick[];
  palette: HudPalette;
}

export function chainLabel(count: number): string {
  if (count <= 1) return "";
  if (count === 2) return "DOUBLE KILL";
  if (count === 3) return "TRIPLE KILL";
  if (count === 4) return "QUAD KILL";
  return "MULTI KILL";
}

export function HitFeedback({ chains, cracks, palette }: HitFeedbackProps) {
  // Same rule as the damage numbers: motion is CSS, expiry is the parent's job,
  // so nothing here reads a clock during render.
  if (chains.length === 0 && cracks.length === 0) return null;

  return (
    <div className="absolute inset-0 pointer-events-none z-30" aria-hidden>
      {cracks.map((c) => (
        <div
          key={`crack-${c.id}`}
          className="absolute left-1/2 top-1/2 crack-tick"
          style={{ transform: `translate(-50%,-50%) rotate(${c.angle}rad)` }}
        >
          <div
            className="absolute"
            style={{
              width: 3,
              height: 26,
              top: -170,
              left: -1,
              borderRadius: 2,
              background: palette.arc,
              boxShadow: `0 0 8px ${palette.arc}`,
            }}
          />
        </div>
      ))}

      {chains.map((c) => (
        <div
          key={`chain-${c.id}`}
          className="absolute left-1/2 top-[26%] -translate-x-1/2 text-center chain-banner"
        >
          <div
            className="font-display tracking-[0.3em]"
            style={{
              fontSize: 22 + Math.min(10, c.count * 2),
              color: c.count >= 4 ? palette.kill : palette.headshot,
              textShadow: "0 2px 12px rgba(0,0,0,0.8)",
            }}
          >
            {chainLabel(c.count)}
          </div>
          <div className="text-[10px] tracking-[0.34em] text-white/50 mt-1">{c.count} ELIMINATIONS</div>
        </div>
      ))}
    </div>
  );
}
