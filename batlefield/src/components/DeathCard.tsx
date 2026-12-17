"use client";

// ============================================================
// DEATH CARD — the K.I.A. recap shown before spectating
// ============================================================
//
// The engine emits one structured `DeathInfo` per elimination and holds the
// match in the `dead` phase until the player dismisses this card, so the card is
// never skipped and the world keeps simulating behind it.

import { Crosshair, Eye, Skull, Users } from "lucide-react";
import type { DeathInfo } from "@/game/types";
import { RARITY_COLORS } from "@/game/types";

interface Props {
  info: DeathInfo;
  callsign?: string;
  onDismiss: () => void;
}

export default function DeathCard({ info, callsign, onDismiss }: Props) {
  const worst = info.recap.reduce((max, r) => Math.max(max, r.amount), 1);
  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/72 fade-in pointer-events-auto">
      <div className="w-[520px] max-w-[92vw] rise-in">
        <div className="text-center mb-5">
          <Skull size={38} className="mx-auto text-[var(--danger)] mb-2" />
          <div className="font-display text-5xl tracking-[0.14em] text-white">K.I.A.</div>
          <div className="text-[11px] tracking-[0.4em] text-[var(--danger)] mt-2">
            {callsign ? `${callsign} — SIGNAL LOST` : "SIGNAL LOST"}
          </div>
        </div>

        <div className="panel clip-corner p-5">
          {/* killer line */}
          <div className="flex items-start justify-between gap-3 pb-3 border-b border-white/10">
            <div className="min-w-0">
              <div className="text-[9px] tracking-[0.3em] text-white/35">ELIMINATED BY</div>
              <div className="font-display text-2xl tracking-wider text-white/95 truncate">
                {info.killer}
              </div>
              <div className="flex items-center gap-2 mt-1">
                {info.killerIsAi && (
                  <span className="text-[8px] tracking-widest px-1.5 py-0.5 bg-white/10 text-white/55">
                    AI COMBATANT
                  </span>
                )}
                {info.headshot && (
                  <span className="text-[8px] tracking-widest px-1.5 py-0.5 bg-[var(--danger)] text-black font-bold">
                    HEADSHOT
                  </span>
                )}
              </div>
            </div>
            <div className="text-right shrink-0">
              <div className="text-[9px] tracking-[0.3em] text-white/35">WEAPON</div>
              <div
                className="text-sm font-semibold tracking-wider"
                style={{ color: RARITY_COLORS[info.weaponRarity] }}
              >
                {info.weapon}
              </div>
              <div className="text-[9px] tracking-widest text-white/40 uppercase">
                {info.weaponRarity}
              </div>
            </div>
          </div>

          {/* distance / recap */}
          <div className="grid grid-cols-3 gap-2 py-3">
            <div className="bg-white/[0.04] px-2.5 py-2">
              <div className="flex items-center gap-1 text-[8px] tracking-widest text-white/35">
                <Crosshair size={9} /> DISTANCE
              </div>
              <div className="font-display text-lg leading-tight">
                {info.distance > 0 ? `${info.distance} m` : "—"}
              </div>
            </div>
            <div className="bg-white/[0.04] px-2.5 py-2">
              <div className="flex items-center gap-1 text-[8px] tracking-widest text-white/35">
                <Users size={9} /> SQUAD ALIVE
              </div>
              <div className="font-display text-lg leading-tight">{info.squadmatesAlive}</div>
            </div>
            <div className="bg-white/[0.04] px-2.5 py-2">
              <div className="flex items-center gap-1 text-[8px] tracking-widest text-white/35">
                <Eye size={9} /> NOTE
              </div>
              <div className="text-[10px] leading-tight text-white/60 pt-1">
                {info.canSpectate ? "Squad still fighting" : "No squadmates left"}
              </div>
            </div>
          </div>

          <div className="text-[9px] tracking-[0.3em] text-white/35 mb-1.5">DAMAGE RECAP</div>
          {info.recap.length === 0 ? (
            <div className="text-white/35 text-[11px] pb-1">No damage recorded.</div>
          ) : (
            <div className="flex flex-col gap-1">
              {info.recap.map((hit, i) => (
                <div key={`${hit.source}-${i}`} className="flex items-center gap-2">
                  <span className="text-[10px] tracking-wider text-white/70 w-32 truncate">{hit.source}</span>
                  <div className="flex-1 h-1.5 bg-white/10">
                    <div
                      className="h-full bg-[var(--danger)]"
                      style={{ width: `${Math.max(6, (hit.amount / worst) * 100)}%` }}
                    />
                  </div>
                  <span className="text-[10px] text-white/60 tabular-nums w-10 text-right">{hit.amount}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <button
          onClick={onDismiss}
          className="btn-deploy clip-corner w-full mt-4 py-3.5 px-6 text-sm tracking-widest flex items-center justify-center gap-2"
        >
          {info.canSpectate ? (
            <>
              <Eye size={16} /> SPECTATE SQUAD
            </>
          ) : (
            <>VIEW RESULTS</>
          )}
        </button>
        <div className="text-center text-[9px] tracking-[0.25em] text-white/30 mt-2">
          {info.canSpectate ? "THE MATCH CONTINUES WITHOUT YOU" : "YOUR OPERATION HAS ENDED"}
        </div>
      </div>
    </div>
  );
}
