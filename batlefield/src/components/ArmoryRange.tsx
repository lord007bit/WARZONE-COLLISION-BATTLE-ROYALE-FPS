"use client";

// ============================================================
// ARMORY RANGE — the test dummy tab (task 5L)
// ============================================================
//
// Deliberately *not* a second scene. The armory already owns exactly one
// `WeaponPreview` renderer (one WebGL context, disposed on unmount); the range
// is the same canvas with a different readout beside it. Firing is a state
// change over `src/lib/range.ts`, which calls the shipped ballistics, so the
// numbers here cannot drift from the ones a bullet does.
//
// Nothing in this file touches WebGL: it only computes and renders.

import { useMemo, useState } from "react";
import { Crosshair, Target } from "lucide-react";
import type { Attachments, Rarity } from "@/game/types";
import { WEAPONS } from "@/game/weaponsData";
import { audio } from "@/game/audio";
import { RANGE_MAX_METERS, RANGE_MIN_METERS, rangeShot, ttkCurve } from "@/lib/range";

interface Props {
  defId: string;
  attachments: Attachments;
  rarity: Rarity;
}

const DISTANCE_STEPS = [10, 25, 50, 75, 100, 150, 200];

export default function ArmoryRange({ defId, attachments, rarity }: Props) {
  const def = WEAPONS[defId];
  const [distance, setDistance] = useState(50);
  const [headshot, setHeadshot] = useState(false);
  const [plated, setPlated] = useState(false);
  const [shots, setShots] = useState(0);

  const shot = useMemo(
    () => rangeShot({ defId, attachments, rarity, distance, headshot, plated }),
    [defId, attachments, rarity, distance, headshot, plated],
  );
  const curve = useMemo(() => ttkCurve(defId, headshot), [defId, headshot]);
  const worstTtk = Math.max(0.001, ...curve.map((p) => p.ttk));

  const fire = () => {
    audio.gunshot(def.cls);
    audio.hitmarker(headshot, shot.shotsToKill === 1);
    setShots((n) => n + 1);
  };

  return (
    <div className="flex flex-col gap-2 min-h-0 overflow-y-auto pr-1">
      <div className="flex items-center justify-between">
        <div className="text-[10px] tracking-[0.3em] text-white/40 font-semibold">FIRING RANGE · {def.name}</div>
        <div className="text-[10px] text-white/30">{WEAPONS[defId]?.caliber ?? ""}</div>
      </div>

      {/* ---- the dummy ---- */}
      <div className="relative rounded border border-white/10 bg-black/30 h-28 overflow-hidden">
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="relative">
            <Target size={64} style={{ color: headshot ? "var(--danger)" : "var(--hud-info, #6ea8ff)" }} />
            <div className="absolute inset-0 flex items-center justify-center">
              <Crosshair size={22} className="text-white/80" />
            </div>
          </div>
        </div>
        <div className="absolute left-2 top-1.5 text-[9px] tracking-[0.25em] text-white/45">TEST DUMMY</div>
        <div className="absolute right-2 top-1.5 text-[9px] text-white/45">{distance} m</div>
        <div className="absolute left-2 bottom-1.5 text-[9px] text-white/35">
          {plated ? "PLATED · 150 HP" : "BARE · 100 HP"} · PULLS TO KILL {shot.shotsToKill}
        </div>
        <div className="absolute right-2 bottom-1.5 text-[9px] text-white/35">FIRED {shots}</div>
      </div>

      {/* ---- live readout: exactly the engine's numbers ---- */}
      <div className="grid grid-cols-4 gap-2">
        {[
          { label: headshot ? "HEAD DMG" : "BODY DMG", value: shot.damage.toFixed(1) },
          { label: "BURST", value: shot.pellets > 1 ? `${shot.burst.toFixed(0)} ×${shot.pellets}` : shot.burst.toFixed(0) },
          { label: "SHOTS", value: String(shot.shotsToKill) },
          { label: "TTK", value: `${Math.round(shot.ttk * 1000)} ms` },
        ].map((cell) => (
          <div key={cell.label} className="rounded border border-white/10 bg-black/20 px-2 py-1.5">
            <div className="text-[9px] tracking-[0.22em] text-white/35">{cell.label}</div>
            <div className="font-display text-lg text-white/90 leading-tight">{cell.value}</div>
          </div>
        ))}
      </div>

      {/* ---- controls ---- */}
      <div className="rounded border border-white/10 bg-black/20 p-2.5 flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[9px] tracking-[0.25em] text-white/40 w-14">RANGE</span>
          <input
            type="range"
            min={RANGE_MIN_METERS}
            max={RANGE_MAX_METERS}
            step={1}
            value={distance}
            onChange={(e) => setDistance(Number(e.target.value))}
            className="flex-1 accent-[var(--hazard)]"
            aria-label="Target distance in metres"
          />
          <span className="text-[10px] text-white/60 w-10 text-right">{distance} m</span>
        </div>
        <div className="flex flex-wrap gap-1">
          {DISTANCE_STEPS.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => {
                audio.uiCue("click");
                setDistance(d);
              }}
              className={[
                "px-2 py-0.5 rounded border text-[10px]",
                d === distance ? "border-[var(--hazard)] text-[var(--hazard)]" : "border-white/10 text-white/50",
              ].join(" ")}
            >
              {d} m
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              audio.uiCue("hover");
              setHeadshot((v) => !v);
            }}
            className={[
              "px-2 py-0.5 rounded border text-[10px]",
              headshot ? "border-[var(--danger)] text-[var(--danger)]" : "border-white/10 text-white/50",
            ].join(" ")}
          >
            HEADSHOT
          </button>
          <button
            type="button"
            onClick={() => {
              audio.uiCue("hover");
              setPlated((v) => !v);
            }}
            className={[
              "px-2 py-0.5 rounded border text-[10px]",
              plated ? "border-[var(--info)] text-[var(--info)]" : "border-white/10 text-white/50",
            ].join(" ")}
          >
            PLATE
          </button>
          <button
            type="button"
            onClick={fire}
            className="ml-auto px-3 py-0.5 rounded border border-[var(--hazard)]/70 text-[10px] text-[var(--hazard)] hover:bg-[var(--hazard)]/10"
          >
            FIRE
          </button>
        </div>
      </div>

      {/* ---- TTK across the whole range ---- */}
      <div className="rounded border border-white/10 bg-black/20 p-2.5">
        <div className="flex items-baseline justify-between mb-1">
          <span className="text-[9px] tracking-[0.25em] text-white/40">TTK ACROSS THE RANGE</span>
          <span className="text-[9px] text-white/30">BARS = TIME TO KILL · SHORTER IS BETTER</span>
        </div>
        <div className="flex items-end gap-1 h-12">
          {curve.map((point) => (
            <div key={point.distance} className="flex-1 flex flex-col items-center justify-end gap-0.5">
              <div
                className="w-full rounded-t"
                style={{
                  height: `${Math.max(3, (point.ttk / worstTtk) * 40)}px`,
                  background: point.distance === distance ? "var(--hazard)" : "rgba(255,255,255,0.28)",
                }}
                title={`${point.distance} m — ${Math.round(point.ttk * 1000)} ms`}
              />
              <span className="text-[8px] text-white/25">{point.distance}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="text-[10px] text-white/30 leading-snug">
        Values come from the shipped ballistics: `weaponStats` for the class mods, then the engine&apos;s own
        falloff curve from `def.range` to `def.minDmgMult`. A dummy at {distance} m takes exactly what a bot at{" "}
        {distance} m takes.
      </div>
    </div>
  );
}
