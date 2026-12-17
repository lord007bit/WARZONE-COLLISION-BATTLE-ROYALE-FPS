"use client";

// ============================================================
// PING WHEEL — four intents, no new binds (task 5H)
// ============================================================
//
// Opened with the ping key (`X`), closed with Escape or a pick. The wheel is a
// radial menu of the brief's four intents; it is driven by the engine's
// `pingKind` so the keyboard (1–4) and the mouse cannot disagree about what is
// selected. Every button is a real `<button>` — the wheel is usable with a
// keyboard, and it never captures the pointer.

import type { PingKind } from "@/lib/pings";
import { PING, pingColor, pingLabel } from "@/lib/pings";
import { PING_KINDS } from "@/lib/pings";

interface Props {
  open: boolean;
  /** Highlighted intent, already owned by the engine. */
  selected: PingKind | null;
  /** Seconds of cooldown left (0 = ready). */
  cooldown: number;
  onPick: (kind: PingKind) => void;
  onClose: () => void;
}

/** Positions on the ring, clockwise from the top. */
const SLOTS: readonly { x: number; y: number }[] = [
  { x: 0, y: -1 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
];

export default function PingWheel({ open, selected, cooldown, onPick, onClose }: Props) {
  if (!open) return null;
  const ready = cooldown <= 0;

  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center pointer-events-none">
      <div className="relative w-[236px] h-[236px] pointer-events-auto">
        <div className="absolute inset-0 rounded-full border border-white/15 bg-black/45 backdrop-blur-[2px]" />
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <div className="font-display text-[13px] tracking-[0.22em] text-white/80">SQUAD PING</div>
          <div className="text-[10px] tracking-wider text-white/45 mt-1">
            {ready ? "X · CLOSE" : `COOLDOWN ${cooldown.toFixed(1)}s`}
          </div>
        </div>
        {PING_KINDS.map((kind, i) => {
          const slot = SLOTS[i] ?? SLOTS[0];
          const active = selected === kind;
          return (
            <button
              key={kind}
              type="button"
              disabled={!ready}
              onClick={() => (ready ? onPick(kind) : undefined)}
              className={`absolute -translate-x-1/2 -translate-y-1/2 px-2 py-1 text-[10px] font-semibold tracking-[0.12em] border transition-colors ${
                active ? "border-white/70" : "border-white/20"
              } ${ready ? "cursor-pointer" : "cursor-not-allowed opacity-40"}`}
              style={{
                left: `calc(50% + ${slot.x * 84}px)`,
                top: `calc(50% + ${slot.y * 84}px)`,
                color: pingColor(kind),
                background: "rgba(6,9,12,0.82)",
              }}
              aria-label={pingLabel(kind)}
              aria-pressed={active}
            >
              {i + 1} · {pingLabel(kind)}
            </button>
          );
        })}
        <button
          type="button"
          onClick={onClose}
          className="absolute left-1/2 -translate-x-1/2 bottom-3 text-[9px] tracking-[0.2em] text-white/40 hover:text-white/70"
          aria-label="Close ping wheel"
        >
          ESC
        </button>
      </div>
      <span className="sr-only">Pings live for {PING.life} seconds and stack up to {PING.maxMarkers}.</span>
    </div>
  );
}
