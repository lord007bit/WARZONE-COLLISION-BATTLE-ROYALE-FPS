"use client";

// ============================================================
// INVENTORY OVERLAY — the mid-match backpack
// ============================================================
//
// A read-only projection of the engine's `inventory` snapshot plus buttons that
// call typed engine actions. Nothing here holds gear state: every click mutates
// the live `Player` and the engine re-emits, so the panel can never drift from
// what the player actually carries.
//
// Toggled with `I` or `Tab`; the engine hands the pointer over while it is open
// and takes it back on close (see `Game.setInventoryOpen`).

import { X, Shield, Plus, Zap, Crosshair, ArrowLeftRight, Trash2, PackagePlus, Boxes } from "lucide-react";
import { InventorySnapshot, RARITY_COLORS } from "@/game/types";
import { canMount } from "@/game/inventory";
import { ATTACHMENTS } from "@/game/weaponsData";
import type { Game } from "@/game/game";

interface Props {
  snapshot: InventorySnapshot;
  gameRef: React.RefObject<Game | null>;
  onClose: () => void;
}

const SLOT_LABELS = ["PRIMARY", "SECONDARY", "SIDEARM"];

export default function InventoryOverlay({ snapshot, gameRef, onClose }: Props) {
  const game = gameRef.current;
  const { weapons, loose, carry, limits, ammo } = snapshot;

  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/60 fade-in pointer-events-auto">
      <div className="panel clip-corner w-[920px] max-w-[95vw] max-h-[86vh] overflow-hidden flex flex-col rise-in">
        {/* header */}
        <div className="flex items-center justify-between px-5 py-3 border-b border-white/10">
          <div className="flex items-center gap-3">
            <Boxes size={18} className="text-[var(--hazard)]" />
            <div>
              <div className="font-display text-xl tracking-[0.18em]">BACKPACK</div>
              <div className="text-[10px] tracking-[0.25em] text-white/40">
                I / TAB — CLOSE · GEAR KEEPS RUNNING WHILE YOU LOOT
              </div>
            </div>
          </div>
          <button onClick={onClose} className="btn-ghost p-2" aria-label="Close backpack">
            <X size={16} />
          </button>
        </div>

        <div className="grid grid-cols-12 gap-4 p-5 overflow-y-auto">
          {/* ---------------- carried weapons ---------------- */}
          <div className="col-span-7 flex flex-col gap-3">
            <div className="text-[10px] tracking-[0.3em] text-white/40 font-semibold">CARRIED WEAPONS</div>

            {weapons.length === 0 && (
              <div className="panel px-4 py-6 text-center text-white/40 text-xs">
                No weapons carried. Find one on the ground.
              </div>
            )}

            {weapons.map((w) => (
              <div
                key={w.slotIndex}
                className={`panel clip-corner p-3 ${w.active ? "border-l-2" : ""}`}
                style={w.active ? { borderLeftColor: RARITY_COLORS[w.rarity] } : {}}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[9px] tracking-widest text-white/35">
                        [{w.slotIndex + 1}] {SLOT_LABELS[w.slotIndex] ?? "SLOT"}
                      </span>
                      <span
                        className="text-[9px] font-bold tracking-widest px-1.5 py-0.5"
                        style={{ color: "#0b0f0c", background: RARITY_COLORS[w.rarity] }}
                      >
                        {w.rarity.toUpperCase()}
                      </span>
                      {w.camo && (
                        <span className="text-[9px] tracking-widest text-white/40">
                          {w.camo.toUpperCase()}
                        </span>
                      )}
                      {w.active && (
                        <span className="text-[9px] tracking-widest text-[var(--hazard)]">EQUIPPED</span>
                      )}
                    </div>
                    <div className="font-display text-lg tracking-wider truncate" style={{ color: RARITY_COLORS[w.rarity] }}>
                      {w.name}
                    </div>
                    <div className="text-[11px] text-white/50 mt-0.5">
                      {w.magAmmo} / {w.magSize} · RESERVE {w.reserve} · {w.caliberLabel}
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5 shrink-0">
                    {!w.active && (
                      <button
                        onClick={() => game?.equipSlot(w.slotIndex)}
                        className="btn-ghost px-2 py-1 text-[10px] tracking-wider font-semibold"
                      >
                        EQUIP
                      </button>
                    )}
                    <button
                      onClick={() => game?.dropWeapon(w.slotIndex)}
                      className="btn-ghost px-2 py-1 text-[10px] tracking-wider font-semibold text-red-400 hover:text-red-300 flex items-center gap-1"
                    >
                      <Trash2 size={10} /> DROP
                    </button>
                  </div>
                </div>

                {/* mounted mods + free slots */}
                <div className="mt-2.5 grid grid-cols-4 gap-1.5">
                  {(["optic", "muzzle", "mag", "under"] as const).map((slot) => {
                    const mounted = w.attachments.find((a) => a.slot === slot);
                    return (
                      <div key={slot} className="bg-white/[0.03] px-2 py-1.5">
                        <div className="text-[8px] tracking-widest text-white/35">{slot.toUpperCase()}</div>
                        {mounted ? (
                          <div>
                            <div className="text-[10px] text-white/85 truncate">{mounted.name}</div>
                            <div className="flex items-center gap-1 mt-1">
                              <button
                                onClick={() => game?.unmountAttachment(w.slotIndex, slot)}
                                className="text-[9px] tracking-wider text-white/45 hover:text-white/80"
                              >
                                REMOVE
                              </button>
                              {weapons
                                .filter((other) => other.slotIndex !== w.slotIndex)
                                .map((other) => {
                                  const fits = canMount(other.defId, mounted.id);
                                  if (!fits) return null;
                                  return (
                                    <button
                                      key={other.slotIndex}
                                      onClick={() => game?.transferAttachment(w.slotIndex, slot, other.slotIndex)}
                                      className="text-[9px] tracking-wider text-[var(--info)] hover:text-white flex items-center gap-0.5"
                                      title={`Move to ${other.name}`}
                                    >
                                      <ArrowLeftRight size={7} />[{other.slotIndex + 1}]
                                    </button>
                                  );
                                })}
                            </div>
                          </div>
                        ) : (
                          <div className="text-[10px] text-white/25">EMPTY</div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* compatible loose mods */}
                {loose.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {loose
                      .filter((l) => canMount(w.defId, l.id))
                      .map((l) => (
                        <button
                          key={`${w.slotIndex}-${l.index}`}
                          onClick={() => game?.mountLoose(l.index, w.slotIndex)}
                          className="flex items-center gap-1 px-2 py-1 bg-white/[0.05] hover:bg-white/[0.12] text-[10px] tracking-wider text-[var(--good)]"
                        >
                          <PackagePlus size={10} /> {l.name}
                        </button>
                      ))}
                  </div>
                )}
              </div>
            ))}

            {/* loose mods */}
            <div className="text-[10px] tracking-[0.3em] text-white/40 font-semibold mt-1">
              LOOSE MODS · {loose.length}/{limits.loose}
            </div>
            {loose.length === 0 ? (
              <div className="text-white/25 text-[11px] px-1">Nothing stowed. Pick up a mod you cannot mount yet.</div>
            ) : (
              <div className="grid grid-cols-2 gap-1.5">
                {loose.map((l) => (
                  <div key={l.index} className="panel px-2.5 py-1.5 flex items-center gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] text-white/85 truncate">{l.name}</div>
                      <div className="text-[9px] tracking-widest text-white/35">
                        {l.slot.toUpperCase()} · {ATTACHMENTS[l.id]?.desc ?? ""}
                      </div>
                    </div>
                    <button
                      onClick={() => game?.dropLoose(l.index)}
                      className="ml-auto text-white/35 hover:text-red-300 shrink-0"
                      aria-label={`Drop ${l.name}`}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* ---------------- consumables + ammo ---------------- */}
          <div className="col-span-5 flex flex-col gap-3">
            <div className="text-[10px] tracking-[0.3em] text-white/40 font-semibold">CONSUMABLES</div>
            <div className="flex flex-col gap-1.5">
              {[
                { kind: "plate" as const, label: "ARMOR PLATE", n: carry.plates, max: limits.plates, icon: Shield, color: "text-[#6fa8ff]", key: "4" },
                { kind: "bandage" as const, label: "BANDAGE", n: carry.bandages, max: limits.bandages, icon: Plus, color: "text-[var(--good)]", key: "5" },
                { kind: "medkit" as const, label: "MEDKIT", n: carry.medkits, max: limits.medkits, icon: Plus, color: "text-[var(--good)]", key: "6" },
                { kind: "grenade" as const, label: "FRAG GRENADE", n: carry.grenades, max: limits.grenades, icon: Zap, color: "text-[var(--hazard)]", key: "G" },
              ].map((row) => (
                <div key={row.kind} className="panel px-3 py-2 flex items-center gap-2.5">
                  <row.icon size={14} className={row.color} />
                  <div className="min-w-0">
                    <div className="text-[11px] tracking-wider text-white/85">{row.label}</div>
                    <div className="text-[9px] tracking-widest text-white/35">
                      {row.n} / {row.max} · HOTKEY [{row.key}]
                    </div>
                  </div>
                  <div className="ml-auto flex items-center gap-1">
                    {row.kind !== "grenade" && (
                      <button
                        disabled={row.n <= 0 || (row.kind === "plate" ? !snapshot.canPlate : !snapshot.canHeal)}
                        onClick={() => game?.useItem(row.kind)}
                        className="btn-ghost px-2 py-1 text-[10px] tracking-wider font-semibold disabled:opacity-30"
                      >
                        USE
                      </button>
                    )}
                    <button
                      disabled={row.n <= 0}
                      onClick={() => game?.dropCarry(row.kind)}
                      className="btn-ghost px-2 py-1 text-[10px] tracking-wider font-semibold text-red-400 hover:text-red-300 disabled:opacity-30"
                    >
                      DROP
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="text-[10px] tracking-[0.3em] text-white/40 font-semibold mt-1 flex items-center gap-1.5">
              <Crosshair size={10} /> AMMUNITION
            </div>
            <div className="panel px-3 py-2">
              {ammo.length === 0 ? (
                <div className="text-white/25 text-[11px]">No reserve rounds.</div>
              ) : (
                <div className="grid grid-cols-2 gap-y-1">
                  {ammo.map((a) => (
                    <div key={a.caliber} className="flex justify-between text-[11px] pr-3">
                      <span className="text-white/45 tracking-wider">{a.label}</span>
                      <span className="text-white/85 font-semibold">{a.count}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="text-[9px] leading-relaxed tracking-wider text-white/30 mt-auto pt-2">
              Mods mount on compatible weapons only. Dropped gear lands at your feet as a
              real pickup and can be collected again.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
