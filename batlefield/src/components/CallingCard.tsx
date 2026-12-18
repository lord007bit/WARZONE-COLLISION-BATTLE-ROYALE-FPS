"use client";

// ============================================================
// CALLING CARD — the player's identity plate (task 5L)
// ============================================================
//
// A calling card is a title with a requirement: the cards are unlocked by
// medals, so the plate in the lobby is a resume rather than a free cosmetic.
// Locked cards stay visible with the requirement spelled out — the tease is the
// point, and `pickCallingCard` refuses one that is not owned.

import { audio } from "@/game/audio";
import {
  CALLING_CARDS,
  callingCardById,
  unlockedCallingCards,
  type CallingCardDef,
} from "@/lib/medals";

interface Props {
  medals: readonly string[];
  value: string;
  onChange: (id: string) => void;
  /** Rendered small (lobby plate) instead of as a picker grid. */
  compact?: boolean;
}

export function CallingCardPlate({
  card,
  callsign,
  rank,
}: {
  card: CallingCardDef;
  callsign: string;
  rank: string;
}) {
  return (
    <div className="relative overflow-hidden rounded border border-white/15 bg-gradient-to-br from-black/70 to-black/30 px-3 py-2">
      <div className="text-[9px] tracking-[0.35em] text-[var(--hazard)]/80">CALLING CARD</div>
      <div className="font-display text-lg text-white leading-tight tracking-wide">{card.name}</div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[10px] tracking-[0.2em] text-white/60 truncate">{callsign}</span>
        <span className="text-[9px] tracking-[0.2em] text-white/35 shrink-0">{rank}</span>
      </div>
      <div className="absolute -right-3 -bottom-3 w-14 h-14 rounded-full border border-white/10" />
    </div>
  );
}

export default function CallingCard({ medals, value, onChange, compact = false }: Props) {
  const owned = unlockedCallingCards(medals);
  const ownedIds = new Set(owned.map((c) => c.id));
  const active = callingCardById(value);

  if (compact) {
    return <CallingCardPlate card={active} callsign="OPERATOR" rank={`${owned.length}/${CALLING_CARDS.length}`} />;
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between">
        <div className="text-[10px] tracking-[0.3em] text-white/40 font-semibold">CALLING CARD</div>
        <div className="text-[10px] text-white/30">
          {owned.length}/{CALLING_CARDS.length} UNLOCKED
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {CALLING_CARDS.map((card) => {
          const unlocked = ownedIds.has(card.id);
          const selected = card.id === active.id;
          return (
            <button
              key={card.id}
              type="button"
              disabled={!unlocked}
              onClick={() => {
                if (!unlocked) return;
                audio.uiCue("confirm");
                onChange(card.id);
              }}
              className={[
                "relative text-left rounded border px-2.5 py-2 transition",
                selected ? "border-[var(--hazard)] bg-[var(--hazard)]/10" : "border-white/10 bg-black/25",
                unlocked ? "hover:border-white/35" : "opacity-45 cursor-not-allowed",
              ].join(" ")}
              aria-pressed={selected}
            >
              <div className="font-display text-sm text-white/90 tracking-wide">{card.name}</div>
              <div className="text-[10px] text-white/45 leading-tight">{card.requirement}</div>
              {!unlocked && <div className="absolute top-1.5 right-2 text-[9px] tracking-[0.2em] text-white/40">LOCKED</div>}
              {selected && <div className="absolute top-1.5 right-2 text-[9px] tracking-[0.2em] text-[var(--hazard)]">EQUIPPED</div>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
