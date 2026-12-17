"use client";

// ============================================================
// WORLD MARKERS — the pooled 3D→screen ping layer (task 5H)
// ============================================================
//
// The engine projects the pings and hands the HUD a flat list; this component
// is a dumb, cheap renderer for it. Three rules keep it from being a per-frame
// React cost:
//
//   * it renders at most `PING.maxProjected` chips (the engine already pools);
//   * each chip is keyed by the ping id, so a fading marker updates in place;
//   * an off-screen marker is clamped to the edge of the viewport with a
//     pointer, instead of disappearing — the squaddie's ping is still useful
//     when it is behind you.

import { useMemo } from "react";
import type { MarkerReadout } from "@/game/types";
import { formatPingDistance, pingColor, pingLabel } from "@/lib/pings";

interface Props {
  markers: readonly MarkerReadout[];
  /** Viewport the engine projected into (CSS pixels). */
  width: number;
  height: number;
  /** True while the tactical map is open: markers would double up. */
  hidden?: boolean;
}

const EDGE = 34;

export default function WorldMarkers({ markers, width, height, hidden = false }: Props) {
  const chips = useMemo(() => {
    if (hidden || width <= 0 || height <= 0) return [];
    return markers.map((marker) => {
      // Off-screen markers are pinned to the edge in the direction they lie.
      const clampedX = Math.min(width - EDGE, Math.max(EDGE, marker.x));
      const clampedY = Math.min(height - EDGE, Math.max(EDGE, marker.y));
      const offscreen = !marker.onscreen;
      return {
        ...marker,
        screenX: offscreen ? clampedX : marker.x,
        screenY: offscreen ? clampedY : marker.y,
        offscreen,
        color: pingColor(marker.kind),
        title: pingLabel(marker.kind),
      };
    });
  }, [markers, width, height, hidden]);

  if (chips.length === 0) return null;

  return (
    <div className="absolute inset-0 z-20 pointer-events-none" aria-live="polite" aria-label="Squad markers">
      {chips.map((chip) => (
        <div
          key={chip.id}
          className="absolute flex flex-col items-center"
          style={{
            left: chip.screenX,
            top: chip.screenY,
            transform: "translate(-50%, -50%)",
            opacity: chip.alpha,
          }}
        >
          <span
            className="block rotate-45 border-2"
            style={{
              width: Math.round(chip.scale * 0.55),
              height: Math.round(chip.scale * 0.55),
              borderColor: chip.color,
              background: chip.offscreen ? "transparent" : "rgba(0,0,0,0.45)",
              boxShadow: chip.offscreen ? "none" : `0 0 10px ${chip.color}55`,
            }}
            aria-hidden
          />
          <span
            className="mt-1 whitespace-nowrap text-[9px] font-semibold tracking-[0.14em] px-1"
            style={{ color: chip.color, background: "rgba(4,6,8,0.62)", textShadow: "0 1px 2px #000" }}
          >
            {chip.title} · {formatPingDistance(chip.distance)}
            {chip.label ? ` · ${chip.label}` : ""}
          </span>
        </div>
      ))}
    </div>
  );
}
