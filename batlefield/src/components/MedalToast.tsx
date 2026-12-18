"use client";

// ============================================================
// MEDAL TOAST — the in-match moment a medal lands (task 5L)
// ============================================================
//
// A toast is *not* a modal: the player is still in the fight, so this sits in
// the top-right, never takes focus and never swallows a click. Up to three
// medals stack and expire on their own; the end screen shows the same list in
// full, so a missed toast costs nothing.
//
// Dismissal is modelled as "which batch have I already hidden" rather than a
// copy of the props in state: the render is then a pure function of props plus
// one key, and a new batch re-arms without an effect that sets state on mount.

import { useEffect, useMemo, useState } from "react";
import { Award, Medal } from "lucide-react";
import type { MedalDef } from "@/lib/medals";

const TOAST_MS = 4_600;
const MAX_VISIBLE = 3;

interface Props {
  /** Newly earned medals; a new batch identity re-arms the toast. */
  medals: readonly MedalDef[];
  /** Called once the batch has expired, so the host can clear its list. */
  onExpire?: () => void;
}

const RARITY_STYLE: Record<MedalDef["rarity"], { colour: string; label: string }> = {
  common: { colour: "var(--info)", label: "COMMON" },
  rare: { colour: "var(--good)", label: "RARE" },
  epic: { colour: "var(--hazard)", label: "EPIC" },
  legendary: { colour: "var(--danger)", label: "LEGENDARY" },
};

export default function MedalToast({ medals, onExpire }: Props) {
  const key = useMemo(() => medals.map((m) => m.id).join("|"), [medals]);
  const [hidden, setHidden] = useState<string | null>(null);

  useEffect(() => {
    if (key === "") return;
    // The state change happens in the timer callback, not in the effect body.
    const id = window.setTimeout(() => {
      setHidden(key);
      onExpire?.();
    }, TOAST_MS);
    return () => window.clearTimeout(id);
  }, [key, onExpire]);

  if (key === "" || key === hidden) return null;
  const visible = medals.slice(0, MAX_VISIBLE);

  return (
    <div className="absolute top-24 right-4 z-30 flex flex-col gap-2 pointer-events-none" aria-live="polite">
      {visible.map((medal) => {
        const style = RARITY_STYLE[medal.rarity];
        return (
          <div
            key={medal.id}
            className="rise-in flex items-center gap-3 rounded border bg-black/70 px-3 py-2 backdrop-blur-sm"
            style={{ borderColor: style.colour }}
          >
            {medal.rarity === "legendary" ? (
              <Award size={20} style={{ color: style.colour }} />
            ) : (
              <Medal size={20} style={{ color: style.colour }} />
            )}
            <div>
              <div className="text-[9px] tracking-[0.3em]" style={{ color: style.colour }}>
                {style.label} · +{medal.xp} XP
              </div>
              <div className="font-display text-sm text-white leading-tight">{medal.name}</div>
              <div className="text-[10px] text-white/50">{medal.desc}</div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
