"use client";

// ============================================================
// BUY STATION — the terminal overlay (Phase 5E)
// ============================================================
//
// A shop in the middle of a firefight has to be readable in one glance and
// impossible to misclick. The rules that follow from that:
//
//   • **price and balance sit on the same line.** No arithmetic for the player;
//   • **refused rows are dimmed with the reason spelled out** ("plates full"),
//     not silently swallowed — the engine already decided `ok`, this only renders
//     it, so the button state cannot disagree with the transaction;
//   • **no confirmation dialog.** A purchase is one click and its result is
//     announced by the HUD; the overlay refreshes with the new balance.
//
// The overlay is a thin shell: `Game` owns the ledger, the stock and the effects.

import { X, CreditCard, ShieldCheck, Wind, CircleDollarSign } from "lucide-react";
import type { BuyStationView } from "@/game/types";
import { formatCash } from "@/lib/economy";
import type { HudPalette } from "@/lib/accessibility";

export interface BuyStationOverlayProps {
  station: BuyStationView;
  palette: HudPalette;
  onBuy: (id: string) => void;
  onClose: () => void;
}

const ICONS: Record<string, typeof CreditCard> = {
  armorBundle: ShieldCheck,
  gasMask: ShieldCheck,
  selfRevive: CircleDollarSign,
  munitions: CreditCard,
  uav: Wind,
  airstrike: Wind,
  loadoutDrop: CreditCard,
  buyback: CircleDollarSign,
};

export default function BuyStationOverlay({ station, palette, onBuy, onClose }: BuyStationOverlayProps) {
  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/70 backdrop-blur-sm fade-in">
      <div className="panel clip-corner w-[520px] max-w-[92vw] p-4 pointer-events-auto">
        <div className="flex items-start justify-between gap-3 mb-3">
          <div>
            <div className="text-[9px] tracking-[0.3em] text-white/40">BUY STATION · {station.site}</div>
            <div className="font-display text-2xl tracking-[0.18em] text-white/95">REQUISITION</div>
          </div>
          <div className="text-right">
            <div className="text-[9px] tracking-[0.3em] text-white/40">BALANCE</div>
            <div className="font-display text-2xl tabular-nums" style={{ color: palette.hazard }}>
              {formatCash(station.cash)}
            </div>
          </div>
          <button onClick={onClose} className="btn-ghost p-2" aria-label="Close buy station">
            <X size={16} />
          </button>
        </div>

        <div className="flex flex-col gap-1">
          {station.items.map((item) => {
            const Icon = ICONS[item.id] ?? CreditCard;
            return (
              <button
                key={item.id}
                onClick={() => item.ok && onBuy(item.id)}
                disabled={!item.ok}
                className={`flex items-center gap-3 text-left px-2.5 py-2 border transition-colors ${
                  item.ok
                    ? "border-white/12 hover:border-[var(--hazard)] hover:bg-white/5"
                    : "border-white/5 opacity-45 cursor-not-allowed"
                }`}
              >
                <Icon size={15} className="shrink-0" style={{ color: item.ok ? palette.info : "#8a8f93" }} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[12px] tracking-wider font-semibold text-white/90">{item.label}</span>
                  <span className="block text-[10px] text-white/45 truncate">
                    {item.ok ? item.blurb : item.reason.toUpperCase()}
                  </span>
                </span>
                <span
                  className="font-display text-sm tabular-nums shrink-0"
                  style={{ color: item.ok ? palette.hazard : "#7a7f83" }}
                >
                  {formatCash(item.price)}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between mt-3 text-[9px] tracking-[0.25em] text-white/35">
          <span>PURCHASES ARE FINAL</span>
          <span>[ESC] CLOSE</span>
        </div>
      </div>
    </div>
  );
}
