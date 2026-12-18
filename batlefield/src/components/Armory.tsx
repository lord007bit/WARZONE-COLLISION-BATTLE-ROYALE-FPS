"use client";

// ============================================================
// ARMORY — loadout selection, mods, finishes and a live 3D preview
// ============================================================
//
// The armory edits a `Loadouts` value; it never talks to the API itself. The
// lobby hands it `onChange`, GameApp persists the result (localStorage + POST)
// with the same precedence rules as settings, and `startMatch` deploys with the
// active kit.
//
// The preview reuses the first-person `ViewModel` through `WeaponPreview`, so
// what is shown here is exactly what the player will see in hand. Its renderer
// and every geometry it owns are released when this component unmounts.

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Crosshair, Lock, Sparkles } from "lucide-react";
import type { AttachSlot, WeaponInstance } from "@/game/types";
import {
  CAMOS,
  CLASS_LABELS,
  WEAPONS,
  camoDef,
  compatibleAttachments,
} from "@/game/weaponsData";
import {
  ATTACHMENT_SLOTS,
  STAT_ROWS,
  camoUnlocked,
  cloneLoadouts,
  toggleAttachment,
  weaponBars,
  LOADOUT_RARITY,
  weaponStats,
  weaponsByClass,
  withWeapon,
  type LoadoutWeapon,
  type Loadouts,
} from "@/lib/loadouts";
import { WeaponPreview } from "@/game/weaponPreview";
import { audio } from "@/game/audio";
import ArmoryRange from "./ArmoryRange";
import { perkStatRows } from "@/lib/perks";

interface Props {
  loadouts: Loadouts;
  /** Career level; drives which finishes are unlocked. */
  level: number;
  onChange: (next: Loadouts) => void;
  /** Equipped tactical perks (5L); the read-out shows what they move. */
  perks?: readonly string[];
}

export default function Armory({ loadouts, level, onChange, perks = [] }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const previewRef = useRef<WeaponPreview | null>(null);
  /** Which of the two weapon slots the middle column is editing. */
  const [slotKind, setSlotKind] = useState<"primary" | "secondary">("primary");
  /**
   * INSPECT is the preview; RANGE is the same canvas with a dummy beside it.
   * One renderer either way — the range never creates a second context.
   */
  const [tab, setTab] = useState<"inspect" | "range">("inspect");
  /** Which attachment slot the camera is zoomed on (null = whole weapon). */
  const [zoomSlot, setZoomSlot] = useState<AttachSlot | null>(null);
  const dragging = useRef(false);
  const lastPointer = useRef({ x: 0, y: 0 });

  const active = loadouts.loadouts[loadouts.activeIndex] ?? loadouts.loadouts[0];
  const cfg: LoadoutWeapon = active[slotKind];
  const def = WEAPONS[cfg.defId];

  const stats = useMemo(() => weaponStats(cfg.defId, cfg.attachments), [cfg]);
  const baseStats = useMemo(() => weaponStats(cfg.defId, {}), [cfg.defId]);
  const bars = useMemo(() => weaponBars(cfg.defId, stats), [cfg.defId, stats]);
  /**
   * Only the axes the equipped perks actually move: a list of twelve rows where
   * ten say "+0%" is noise. "Better" depends on the axis — less reload is good,
   * more speed is good — so the sign is judged per label.
   */
  const perkRows = useMemo(() => {
    const lowerIsBetter = new Set(["RELOAD", "ADS", "RECOIL", "SWAY", "FOOTSTEP"]);
    return perkStatRows(perks).flatMap((row) => {
      if (row.percent === null) return [{ label: row.label, text: row.note ?? "—", better: true }];
      if (row.percent === 0) return [];
      const positive = row.percent > 0;
      return [{
        label: row.label,
        text: `${positive ? "+" : ""}${row.percent.toFixed(1)}%`,
        better: lowerIsBetter.has(row.label) ? !positive : positive,
      }];
    });
  }, [perks]);

  /** The exact instance the view model should build (same code path as in game). */
  const previewWeapon = useMemo<WeaponInstance>(
    () => ({
      defId: cfg.defId,
      rarity: "common",
      attachments: { ...cfg.attachments },
      magAmmo: stats.magSize,
      camo: camoUnlocked(cfg.camo, level) ? cfg.camo : "carbon",
    }),
    [cfg.defId, cfg.attachments, cfg.camo, stats.magSize, level],
  );

  // ---- renderer lifecycle: exactly one context, released on unmount ----------
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let preview: WeaponPreview | null = null;
    try {
      preview = new WeaponPreview(canvas);
    } catch {
      // No WebGL 2 in this browser: the armory stays usable without the preview.
      return;
    }
    previewRef.current = preview;
    return () => {
      previewRef.current = null;
      preview?.dispose();
    };
  }, []);

  useEffect(() => {
    previewRef.current?.setWeapon(previewWeapon);
  }, [previewWeapon]);

  // 5L: focusing an attachment slot pushes the preview camera in on it, and
  // leaving the tab (or clearing the slot) pulls it back out. `focusSlot` is a
  // no-op without WebGL, so an armory on a fallback renderer still works.
  useEffect(() => {
    previewRef.current?.focusSlot?.(tab === "inspect" ? zoomSlot : null);
  }, [zoomSlot, tab]);

  const updateWeapon = (patch: Partial<LoadoutWeapon>) => {
    audio.uiClick();
    const next = cloneLoadouts(loadouts);
    const target = next.loadouts[next.activeIndex] ?? next.loadouts[0];
    target[slotKind] = { ...target[slotKind], ...patch };
    onChange(next);
  };

  const pickWeapon = (defId: string) => {
    audio.uiClick();
    const next = cloneLoadouts(loadouts);
    const target = next.loadouts[next.activeIndex] ?? next.loadouts[0];
    target[slotKind] = withWeapon(target[slotKind], defId);
    onChange(next);
  };

  const onAttachment = (slot: AttachSlot, id: string) => {
    setZoomSlot(id ? slot : null);
    audio.uiClick();
    const next = cloneLoadouts(loadouts);
    const target = next.loadouts[next.activeIndex] ?? next.loadouts[0];
    target[slotKind] = toggleAttachment(target[slotKind], slot, id);
    onChange(next);
  };

  const selectLoadout = (index: number) => {
    audio.uiClick();
    const next = cloneLoadouts(loadouts);
    next.activeIndex = index;
    onChange(next);
  };

  return (
    <div className="flex-1 grid grid-cols-12 gap-4 min-h-0 w-full">
      {/* ---------------- loadout slots ---------------- */}
      <div className="col-span-3 flex flex-col gap-2 min-h-0 overflow-y-auto pr-1">
        <div className="text-[10px] tracking-[0.3em] text-white/40 font-semibold">CUSTOM LOADOUTS</div>
        {loadouts.loadouts.map((lo, i) => {
          const isActive = i === loadouts.activeIndex;
          const primary = WEAPONS[lo.primary.defId];
          const secondary = WEAPONS[lo.secondary.defId];
          return (
            <button
              key={lo.id}
              onClick={() => selectLoadout(i)}
              className={`mode-card clip-corner p-3 text-left ${isActive ? "active" : ""}`}
            >
              <div className="flex items-center justify-between">
                <span className="font-display text-base tracking-wider">{lo.name}</span>
                {isActive && (
                  <span className="text-[8px] px-1.5 py-0.5 bg-[var(--hazard)] text-black font-bold tracking-widest">
                    ACTIVE
                  </span>
                )}
              </div>
              <div className="text-[10px] text-white/45 tracking-wider mt-1 truncate">
                {primary?.name ?? "—"}
              </div>
              <div className="text-[10px] text-white/30 tracking-wider truncate">
                {secondary?.name ?? "—"}
              </div>
              <div className="flex items-center gap-1.5 mt-1.5">
                {(["primary", "secondary"] as const).map((k) => (
                  <span
                    key={k}
                    className="w-2 h-2"
                    style={{ background: camoDef(lo[k].camo).primary, border: "1px solid rgba(255,255,255,0.2)" }}
                    title={`${k}: ${camoDef(lo[k].camo).name}`}
                  />
                ))}
                <span className="text-[8px] tracking-widest text-white/30">
                  {Object.keys(lo.primary.attachments).length + Object.keys(lo.secondary.attachments).length} MODS
                </span>
              </div>
            </button>
          );
        })}

        <div className="panel clip-corner p-3 mt-1">
          <div className="text-[9px] tracking-[0.25em] text-white/40 font-semibold mb-1.5">DEPLOY KIT</div>
          <div className="text-[10px] text-white/55 leading-relaxed">
            Primary and secondary deploy with full mags and spare rounds. A common P9 sidearm is always
            carried, and every match still starts with one plate, one bandage and one frag.
          </div>
        </div>
      </div>

      {/* ---------------- weapon + attachments + camo ---------------- */}
      <div className="col-span-5 flex flex-col gap-3 min-h-0 overflow-y-auto pr-1">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            {(["primary", "secondary"] as const).map((kind) => (
              <button
                key={kind}
                onClick={() => {
                  setSlotKind(kind);
                  audio.uiClick();
                }}
                className={`px-2.5 py-1 text-[10px] tracking-[0.2em] font-semibold transition ${
                  slotKind === kind
                    ? "bg-white/15 text-white"
                    : "text-white/40 hover:text-white/75"
                }`}
              >
                {kind.toUpperCase()}
              </button>
            ))}
          </div>
          <div className="text-[10px] tracking-widest text-white/45">
            {CLASS_LABELS[def.cls]} · {def.caliber.toUpperCase()}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {weaponsByClass().map((group) => (
            <div key={group.cls} className="col-span-2 contents">
              <div className="col-span-2 text-[9px] tracking-[0.28em] text-white/30 font-semibold pt-1">
                {CLASS_LABELS[group.cls]}
              </div>
              {group.defs.map((w) => {
                const selected = w.id === cfg.defId;
                return (
                  <button
                    key={w.id}
                    onClick={() => pickWeapon(w.id)}
                    className={`panel px-2.5 py-2 text-left transition border ${
                      selected ? "border-[var(--hazard)] bg-[var(--hazard)]/10" : "border-transparent hover:border-white/25"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] tracking-wider text-white/90 truncate">{w.name}</span>
                      {selected && <Check size={11} className="text-[var(--hazard)] shrink-0" />}
                    </div>
                    <div className="text-[8px] tracking-widest text-white/35 mt-0.5">
                      {w.damage} DMG · {w.rpm} RPM · {w.magSize} MAG
                    </div>
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        <div className="text-[10px] tracking-[0.3em] text-white/40 font-semibold mt-1">ATTACHMENTS</div>
        <div className="flex flex-col gap-2">
          {ATTACHMENT_SLOTS.map(({ slot, label }) => {
            const options = compatibleAttachments(def.cls).filter((a) => a.slot === slot);
            const mounted = cfg.attachments[slot];
            return (
              <div key={slot} className="panel px-2.5 py-2">
                <div className="flex items-center justify-between mb-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      audio.uiCue("hover");
                      setTab("inspect");
                      setZoomSlot((current) => (current === slot ? null : slot));
                    }}
                    className={[
                      "text-[9px] tracking-[0.25em] transition",
                      zoomSlot === slot ? "text-[var(--hazard)]" : "text-white/40 hover:text-white/75",
                    ].join(" ")}
                    title="Zoom the preview on this mount"
                  >
                    {label} {zoomSlot === slot ? "◉" : "◎"}
                  </button>
                  {mounted ? (
                    <button
                      onClick={() => onAttachment(slot, mounted)}
                      className="text-[9px] tracking-wider text-white/45 hover:text-white/85"
                    >
                      CLEAR
                    </button>
                  ) : (
                    <span className="text-[9px] tracking-wider text-white/25">EMPTY</span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1">
                  {options.length === 0 && (
                    <span className="text-[10px] text-white/25">No compatible mods for this class.</span>
                  )}
                  {options.map((a) => {
                    const on = mounted === a.id;
                    return (
                      <button
                        key={a.id}
                        onClick={() => onAttachment(slot, a.id)}
                        title={a.desc}
                        className={`px-2 py-1 text-[10px] tracking-wider transition ${
                          on
                            ? "bg-[var(--hazard)] text-black font-bold"
                            : "bg-white/[0.05] text-white/70 hover:bg-white/[0.12]"
                        }`}
                      >
                        {a.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        <div className="text-[10px] tracking-[0.3em] text-white/40 font-semibold mt-1 flex items-center gap-1.5">
          <Sparkles size={10} className="text-[var(--hazard)]" /> FINISH
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {CAMOS.map((camo) => {
            const unlocked = camoUnlocked(camo.id, level);
            const selected = cfg.camo === camo.id;
            return (
              <button
                key={camo.id}
                disabled={!unlocked}
                onClick={() => {
                  if (!unlocked) return;
                  audio.uiClick();
                  updateWeapon({ camo: camo.id });
                }}
                className={`panel px-2 py-1.5 text-left flex items-center gap-2 transition ${
                  selected ? "border-[var(--hazard)]" : "border-transparent"
                } ${unlocked ? "hover:border-white/25" : "opacity-40 cursor-not-allowed"}`}
              >
                <span
                  className="w-4 h-4 shrink-0"
                  style={{
                    background: `linear-gradient(135deg, ${camo.primary} 0%, ${camo.secondary} 60%, ${camo.accent} 100%)`,
                    border: "1px solid rgba(255,255,255,0.18)",
                  }}
                />
                <span className="min-w-0">
                  <span className="block text-[10px] tracking-wider text-white/85 truncate">{camo.name}</span>
                  <span className="block text-[8px] tracking-widest text-white/35 flex items-center gap-1">
                    {unlocked ? "UNLOCKED" : (<><Lock size={7} /> LVL {camo.unlockLevel}</>)}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ---------------- preview + stats ---------------- */}
      <div className="col-span-4 flex flex-col gap-2 min-h-0">
        <div className="flex items-center justify-between">
          <div className="flex gap-1">
            {(["inspect", "range"] as const).map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  audio.uiCue("click");
                  setTab(id);
                }}
                className={[
                  "px-2.5 py-1 rounded-sm border text-[9px] tracking-[0.25em] transition",
                  tab === id
                    ? "border-[var(--hazard)] text-[var(--hazard)] bg-[var(--hazard)]/10"
                    : "border-white/10 text-white/45 hover:border-white/30",
                ].join(" ")}
                aria-pressed={tab === id}
              >
                {id === "inspect" ? "INSPECT" : "RANGE"}
              </button>
            ))}
          </div>
          <div className="text-[9px] tracking-[0.25em] text-white/30 flex items-center gap-1">
            <Crosshair size={9} /> {tab === "inspect" ? "LIVE PREVIEW" : "BALLISTIC TEST"}
          </div>
        </div>
        <div className="panel clip-corner relative h-[190px] shrink-0 overflow-hidden">
          <canvas
            ref={canvasRef}
            className="w-full h-full block cursor-grab active:cursor-grabbing"
            onPointerDown={(e) => {
              dragging.current = true;
              lastPointer.current = { x: e.clientX, y: e.clientY };
              e.currentTarget.setPointerCapture(e.pointerId);
              previewRef.current?.beginDrag();
            }}
            onPointerMove={(e) => {
              if (!dragging.current) return;
              const dx = e.clientX - lastPointer.current.x;
              const dy = e.clientY - lastPointer.current.y;
              lastPointer.current = { x: e.clientX, y: e.clientY };
              previewRef.current?.dragBy(dx, dy);
            }}
            onPointerUp={(e) => {
              dragging.current = false;
              e.currentTarget.releasePointerCapture(e.pointerId);
              previewRef.current?.endDrag();
            }}
          />
          <div className="absolute bottom-1.5 left-2 text-[8px] tracking-[0.25em] text-white/30 pointer-events-none">
            DRAG TO ROTATE · {camoDef(cfg.camo).name}
          </div>
          {stats.suppressed && (
            <div className="absolute top-1.5 right-2 text-[8px] tracking-widest text-[var(--good)] pointer-events-none">
              SUPPRESSED
            </div>
          )}
        </div>

        {tab === "range" && (
          <div className="panel clip-corner p-2.5 flex-1 min-h-0 overflow-y-auto">
            <ArmoryRange defId={cfg.defId} attachments={cfg.attachments} rarity={LOADOUT_RARITY} />
          </div>
        )}

        <div
          className={[
            "panel clip-corner p-2.5 flex-1 min-h-0 overflow-y-auto",
            tab === "range" ? "hidden" : "",
          ].join(" ")}
        >
          <div className="text-[9px] tracking-[0.25em] text-white/40 font-semibold mb-1.5">BALLISTICS</div>
          <div className="flex flex-col gap-1">
            {STAT_ROWS.map((row) => {
              const value = stats[row.key];
              const before = baseStats[row.key];
              const delta = Math.round((value - before) * 100) / 100;
              const better = row.higherIsBetter ? delta > 0 : delta < 0;
              return (
                <div key={row.key} className="flex items-center justify-between text-[10px]">
                  <span className="text-white/45 tracking-wider">{row.label}</span>
                  <span className="flex items-center gap-1.5">
                    {delta !== 0 && (
                      <span className={better ? "text-[var(--good)]" : "text-[var(--danger)]"}>
                        {delta > 0 ? "+" : ""}
                        {delta.toFixed(row.digits)}
                      </span>
                    )}
                    <span className="text-white/90 font-semibold tabular-nums">
                      {value.toFixed(row.digits)}
                      {row.unit}
                    </span>
                  </span>
                </div>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-1.5 mt-2.5">
            {(
              [
                { label: "DAMAGE", v: bars.damage },
                { label: "FIRE RATE", v: bars.fireRate },
                { label: "RANGE", v: bars.range },
                { label: "ACCURACY", v: bars.accuracy },
                { label: "CONTROL", v: bars.control },
                { label: "MOBILITY", v: bars.mobility },
              ] as const
            ).map((bar) => (
              <div key={bar.label}>
                <div className="flex justify-between text-[8px] tracking-widest text-white/35">
                  <span>{bar.label}</span>
                  <span>{bar.v}</span>
                </div>
                <div className="h-1 bg-white/10 mt-0.5">
                  <div className="h-full bg-[var(--hazard)]" style={{ width: `${bar.v}%` }} />
                </div>
              </div>
            ))}
          </div>

          {/* 5L: what the equipped perks actually move, so a perk choice is a
              number the player can check in the armory rather than a promise. */}
          <div className="mt-2.5 border-t border-white/10 pt-2">
            <div className="text-[9px] tracking-[0.25em] text-white/40 font-semibold mb-1">TACTICAL PERKS</div>
            {perkRows.length === 0 ? (
              <div className="text-[10px] text-white/30">No perk effects. Equip three in the career panel.</div>
            ) : (
              <div className="flex flex-col gap-0.5">
                {perkRows.map((row) => (
                  <div key={row.label} className="flex items-center justify-between text-[10px]">
                    <span className="text-white/45 tracking-wider">{row.label}</span>
                    <span className={row.better ? "text-[var(--good)] tabular-nums" : "text-[var(--danger)] tabular-nums"}>
                      {row.text}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
