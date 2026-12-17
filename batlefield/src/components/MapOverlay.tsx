"use client";

import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { Game } from "@/game/game";
import { HudState } from "@/game/types";
import { fmtTime } from "@/game/utils";

interface Props {
  gameRef: React.RefObject<Game | null>;
  onClose: () => void;
  hud: HudState | null;
}

export default function MapOverlay({ gameRef, onClose, hud }: Props) {
  const cvRef = useRef<HTMLCanvasElement>(null);
  // The drop point is only choosable before the jump: afterwards the marker is a
  // record of what was chosen, not a control.
  const canPick = hud?.phase === "infil" || hud?.phase === "drop";

  /**
   * Turns a click on the map into a world position.
   *
   * `Game.drawMap` maps x/z ∈ [−600, 600] linearly onto the canvas, so the
   * inverse is exact and stays exact if the canvas is ever resized.
   */
  const pick = (ev: React.MouseEvent<HTMLCanvasElement>) => {
    const g = gameRef.current;
    const cv = cvRef.current;
    if (!g || !cv || !canPick) return;
    const rect = cv.getBoundingClientRect();
    const px = ((ev.clientX - rect.left) / rect.width) * 1200 - 600;
    const pz = ((ev.clientY - rect.top) / rect.height) * 1200 - 600;
    g.setDropPoint(px, pz);
  };

  useEffect(() => {
    let raf = 0;
    let last = 0;
    const draw = (t: number) => {
      raf = requestAnimationFrame(draw);
      if (t - last < 300) return;
      last = t;
      const g = gameRef.current;
      const cv = cvRef.current;
      if (!g || !cv) return;
      const ctx = cv.getContext("2d");
      if (ctx) g.drawMap(ctx, cv.width, cv.height, true);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [gameRef]);

  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/60 backdrop-blur-sm fade-in">
      <div className="panel clip-corner p-4 relative">
        <div className="flex items-center justify-between mb-3 px-1">
          <div>
            <div className="font-display text-xl tracking-[0.2em]">TACTICAL MAP</div>
            <div className="text-[11px] text-white/50 tracking-wider">
              {hud && (
                <>
                  ZONE {hud.zonePhase} — {hud.zoneState === "shrinking" ? "COLLAPSING" : "NEXT IN"} {fmtTime(hud.zoneTime)}
                  {"  //  "}{hud.aliveCount} ALIVE
                </>
              )}
            </div>
          </div>
          <button onClick={onClose} className="btn-ghost p-2 pointer-events-auto" aria-label="Close map">
            <X size={18} />
          </button>
        </div>
        <canvas
          ref={cvRef}
          width={640}
          height={640}
          onClick={pick}
          className={`block max-w-[78vw] max-h-[72vh] ${canPick ? "cursor-crosshair" : ""}`}
        />
        {canPick && (
          <div className="mt-2 px-1 flex items-center justify-between text-[10px] tracking-wider">
            <span className="text-white/50">
              {hud?.dropPoint
                ? `DROP POINT ${Math.round(hud.dropPoint.x)}, ${Math.round(hud.dropPoint.z)}${
                    hud.insertion?.targetDist != null ? ` · ${hud.insertion.targetDist} M` : ""
                  }`
                : "CLICK THE MAP TO MARK YOUR DROP"}
            </span>
            <button
              onClick={() => gameRef.current?.clearDropPoint()}
              className="btn-ghost px-2 py-1 text-[10px] pointer-events-auto"
            >
              CLEAR
            </button>
          </div>
        )}
        <div className="flex items-center gap-5 mt-3 px-1 text-[10px] tracking-wider text-white/50">
          <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-[#ffe14a] inline-block" /> YOU</span>
          <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-[#3aff72] inline-block" /> SQUAD</span>
          <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 border-2 border-white inline-block rounded-full" /> SAFE ZONE</span>
          <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 border-2 border-[#50aaff] inline-block rounded-full" /> NEXT ZONE</span>
          <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 bg-[#ff7a2e] inline-block" /> SUPPLY DROP</span>
          <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 bg-[#c8d8e8] rounded-full inline-block" /> VEHICLE</span>
          <span className="flex items-center gap-1.5"><span className="w-2.5 h-1.5 border-t border-[#d2e1eb] inline-block" /> CONTOURS 20 M</span>
          <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 border border-white/40 inline-block" /> BUILDING</span>
          <span className="ml-auto text-white/35">[M] CLOSE · [X] PING</span>
        </div>
      </div>
    </div>
  );
}
