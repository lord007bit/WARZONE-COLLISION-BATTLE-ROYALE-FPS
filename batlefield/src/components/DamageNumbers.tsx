"use client";

// ============================================================
// DAMAGE NUMBERS — pooled world-space hit read-outs (Phase 5C)
// ============================================================
//
// One DOM node per hit, recycled: the array is the pool, nodes are keyed by id,
// and nothing is created while a fight is in progress. Projection is the pure
// `lib/project.ts` helper fed by `Game.cameraFrame()`, so a number lands on the
// hit point without React ever touching `three`.
//
// Behaviour that matters:
//   • numbers rise and fade over ~0.85 s, faster for small damage;
//   • headshots are bigger, brighter and get a ring;
//   • anything behind the camera is not rendered at all (not clamped to an edge,
//     which is how a number ends up floating over your own feet);
//   • the list is capped, so a shotgun blast cannot build 500 nodes.

import { projectPoint, stackOffset, type ViewFrame } from "@/lib/project";
import type { HudPalette } from "@/lib/accessibility";

export interface DamageNumber {
  id: number;
  amount: number;
  headshot: boolean;
  x: number;
  y: number;
  z: number;
  /** `performance.now()` when it spawned. */
  at: number;
}

export interface DamageNumbersProps {
  numbers: DamageNumber[];
  /** Live camera snapshot; the component polls it while numbers exist. */
  getFrame: () => ViewFrame | null;
  palette: HudPalette;
}

export function DamageNumbers({ numbers, getFrame, palette }: DamageNumbersProps) {
  // No clock in render: the rise-and-fade is a CSS animation (see `globals.css`),
  // and the parent prunes expired nodes. That keeps this component pure and lets
  // the compositor run the motion.
  if (numbers.length === 0) return null;
  const frame = getFrame();
  if (!frame) return null;
  const viewport = {
    width: typeof window === "undefined" ? 1280 : window.innerWidth,
    height: typeof window === "undefined" ? 720 : window.innerHeight,
  };

  return (
    <div className="absolute inset-0 pointer-events-none z-30" aria-hidden>
      {numbers.map((n, i) => {
        const p = projectPoint({ x: n.x, y: n.y, z: n.z }, frame, viewport);
        if (!p.visible || !p.onScreen) return null;
        const off = stackOffset(n.id, Math.min(4, i));
        const size = Math.round((n.headshot ? 22 : 16) * Math.min(1.7, p.scale));
        return (
          <div
            key={n.id}
            className="absolute font-display tabular-nums dmg-num"
            style={{
              left: p.x + off.x,
              top: p.y + off.y,
              fontSize: size,
              lineHeight: 1,
              color: n.headshot ? palette.headshot : "#ffffff",
              textShadow: "0 1px 2px rgba(0,0,0,0.85)",
            }}
          >
            {n.amount}
            {n.headshot && <span style={{ fontSize: size * 0.5, marginLeft: 2 }}>✚</span>}
          </div>
        );
      })}
    </div>
  );
}
