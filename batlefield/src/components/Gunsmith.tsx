"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { Check, Lock, RotateCw, Shield, Sparkles } from "lucide-react";
import { AttachSlot, CamoId, LoadoutSlot } from "@/engine/types";
import {
  ATTACHMENTS, ATTACH_LIST, ATTACH_SLOTS, CAMOS, CLASS_LABELS, WEAPONS, WEAPON_LIST,
  computeWeaponStats,
} from "@/engine/weapons";
import { buildWeaponMesh } from "@/engine/weaponMesh";
import { WeaponIcon } from "./WeaponIcon";
import { sound } from "@/engine/audio";

interface Props {
  loadouts: LoadoutSlot[];
  activeIdx: number;
  playerLevel: number;
  onSelectActive: (idx: number) => void;
  onChange: (next: LoadoutSlot[]) => void;
}

export default function Gunsmith({ loadouts, activeIdx, playerLevel, onSelectActive, onChange }: Props) {
  const [slotKind, setSlotKind] = useState<"primary" | "secondary">("primary");
  const [activeAttachSlot, setActiveAttachSlot] = useState<AttachSlot>("optic");
  const [tab, setTab] = useState<"attachments" | "weapon" | "camo">("attachments");
  const [savedFlash, setSavedFlash] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const holderRef = useRef<THREE.Group | null>(null);
  const rotRef = useRef({ yaw: 1.18, pitch: 0.14, dragging: false, lx: 0, ly: 0, auto: true });

  const loadout = loadouts[activeIdx] ?? loadouts[0];
  const cfg = loadout[slotKind];
  const def = WEAPONS[cfg.defId] ?? WEAPONS.m4a1;
  const baseStats = useMemo(() => computeWeaponStats(def, "common", {}), [def]);
  const curStats = useMemo(() => computeWeaponStats(def, "custom", cfg.attachments), [def, cfg.attachments]);

  // Live 3D rotating weapon showcase renderer
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const renderer = new THREE.WebGLRenderer({ canvas: cv, alpha: true, antialias: true });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.25;

    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(36, 16 / 9, 0.05, 20);
    cam.position.set(0, 0.04, 1.38);

    scene.add(new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 1.6));
    const key = new THREE.DirectionalLight(0xfff3d6, 3.0);
    key.position.set(2.5, 3, 2.5);
    const rim = new THREE.DirectionalLight(0xf59e0b, 1.8);
    rim.position.set(-2.5, 1.2, -2);
    const fill = new THREE.DirectionalLight(0x38bdf8, 1.1);
    fill.position.set(0, -2, 1.5);
    scene.add(key, rim, fill);

    const holder = new THREE.Group();
    scene.add(holder);
    holderRef.current = holder;

    const resize = () => {
      const w = cv.clientWidth || 640;
      const h = cv.clientHeight || 320;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      renderer.setSize(w, h, false);
      cam.aspect = w / h;
      cam.updateProjectionMatrix();
    };
    resize();
    window.addEventListener("resize", resize);

    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (rotRef.current.auto && !rotRef.current.dragging) {
        rotRef.current.yaw += dt * 0.35;
      }
      holder.rotation.order = "YXZ";
      holder.rotation.y = rotRef.current.yaw;
      holder.rotation.x = rotRef.current.pitch;
      renderer.render(scene, cam);
    };
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      holderRef.current = null;
      renderer.dispose();
    };
  }, []);

  // Rebuild 3D gun whenever weapon, attachments, or camo changes
  useEffect(() => {
    const h = holderRef.current;
    if (!h) return;
    while (h.children.length) h.remove(h.children[0]);
    const built = buildWeaponMesh(cfg.defId, cfg.attachments, cfg.camo, "custom", false);
    const box = new THREE.Box3().setFromObject(built.root);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    built.root.position.sub(center);
    const maxDim = Math.max(size.x, size.y, size.z, 0.25);
    const sc = (def.cls === "pistol" ? 0.58 : 0.92) / maxDim;
    built.root.scale.setScalar(sc);
    built.root.position.multiplyScalar(sc);
    h.add(built.root);
  }, [cfg.defId, cfg.attachments, cfg.camo, def.cls]);

  const updateCfg = (patch: Partial<typeof cfg>) => {
    sound.uiClick();
    const next = loadouts.map((lo, i) =>
      i === activeIdx ? { ...lo, [slotKind]: { ...lo[slotKind], ...patch } } : lo
    );
    onChange(next);
    setSavedFlash(true);
    setTimeout(() => setSavedFlash(false), 900);
  };

  const toggleAttachment = (slot: AttachSlot, id: string) => {
    const nextAtt = { ...cfg.attachments };
    if (nextAtt[slot] === id) delete nextAtt[slot];
    else nextAtt[slot] = id;
    updateCfg({ attachments: nextAtt });
  };

  const slotOptions = ATTACH_LIST.filter((a) => a.slot === activeAttachSlot);
  const attachCount = Object.values(cfg.attachments).filter(Boolean).length;

  const statRows: { label: string; key: keyof typeof curStats.bars }[] = [
    { label: "DAMAGE", key: "damage" },
    { label: "FIRE RATE", key: "fireRate" },
    { label: "ACCURACY", key: "accuracy" },
    { label: "RANGE", key: "range" },
    { label: "CONTROL", key: "control" },
    { label: "MOBILITY", key: "mobility" },
  ];

  return (
    <div className="flex-1 grid grid-cols-12 gap-4 min-h-0 anim-fade">
      {/* LEFT: Loadout Slots + Primary/Secondary */}
      <div className="col-span-3 flex flex-col gap-3 min-h-0 overflow-y-auto pr-1">
        <div className="text-[11px] tracking-[0.28em] text-amber-400/90 font-semibold">CUSTOM LOADOUTS</div>
        {loadouts.map((lo, i) => (
          <button
            key={lo.id}
            onClick={() => { sound.uiClick(); onSelectActive(i); }}
            className={`tac-panel tac-cut-sm p-3 text-left transition cursor-pointer ${i === activeIdx ? "!border-amber-400 !bg-amber-500/15" : "hover:border-white/30"}`}
          >
            <div className="flex items-center justify-between">
              <span className="font-display text-lg tracking-wider text-white">{lo.name}</span>
              {i === activeIdx && <span className="text-[9px] px-1.5 py-0.5 bg-amber-400 text-black font-bold tracking-widest">ACTIVE</span>}
            </div>
            <div className="text-[11px] text-slate-300/75 mt-1 font-mono-tech">
              {WEAPONS[lo.primary.defId]?.code} // {WEAPONS[lo.secondary.defId]?.code}
            </div>
          </button>
        ))}

        <div className="text-[11px] tracking-[0.28em] text-slate-400 font-semibold mt-2">WEAPON SLOT</div>
        {(["primary", "secondary"] as const).map((sk) => {
          const wc = loadout[sk];
          const wd = WEAPONS[wc.defId] ?? WEAPONS.m4a1;
          const ac = Object.values(wc.attachments).filter(Boolean).length;
          return (
            <button
              key={sk}
              onClick={() => { sound.uiClick(); setSlotKind(sk); }}
              className={`tac-panel tac-cut-sm p-3 text-left cursor-pointer ${slotKind === sk ? "!border-rose-400 !bg-rose-500/10" : "opacity-75 hover:opacity-100"}`}
            >
              <div className="flex items-center justify-between text-[10px] tracking-widest text-slate-400">
                <span>{sk.toUpperCase()}</span>
                <span className="text-rose-300 font-mono-tech">{ac}/5 ATT</span>
              </div>
              <WeaponIcon id={wd.id} className="w-full h-10 my-1 text-slate-100" />
              <div className="font-display text-base tracking-wider">{wd.name}</div>
              <div className="text-[10px] text-slate-400">{CLASS_LABELS[wd.cls]}</div>
            </button>
          );
        })}

        <div className="tac-panel p-3 text-[11px] text-slate-300/80 flex items-start gap-2 mt-auto">
          <Shield size={14} className="text-amber-400 shrink-0 mt-0.5" />
          <span>Claim your custom loadout in-match from the free <b className="text-white">Loadout Drop</b> (Zone 1) or any <b className="text-cyan-300">Buy Station</b> ($6,500).</span>
        </div>
      </div>

      {/* CENTER: Live 3D Gunsmith Viewport + Customization Picker */}
      <div className="col-span-6 flex flex-col gap-3 min-h-0">
        <div className="tac-panel-strong tac-cut relative h-[290px] lg:h-[330px] overflow-hidden shrink-0">
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(245,158,11,0.14)_0%,rgba(15,23,42,0.2)_55%,rgba(5,8,12,0.75)_100%)] pointer-events-none" />
          <div className="absolute inset-0 opacity-15 pointer-events-none" style={{ backgroundImage: "linear-gradient(rgba(255,255,255,0.12) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.12) 1px, transparent 1px)", backgroundSize: "36px 36px" }} />
          <canvas
            ref={canvasRef}
            className="w-full h-full block cursor-grab active:cursor-grabbing"
            onMouseDown={(e) => { rotRef.current.dragging = true; rotRef.current.auto = false; rotRef.current.lx = e.clientX; rotRef.current.ly = e.clientY; }}
            onMouseMove={(e) => {
              if (!rotRef.current.dragging) return;
              rotRef.current.yaw += (e.clientX - rotRef.current.lx) * 0.01;
              rotRef.current.pitch = Math.max(-0.6, Math.min(0.6, rotRef.current.pitch + (e.clientY - rotRef.current.ly) * 0.008));
              rotRef.current.lx = e.clientX; rotRef.current.ly = e.clientY;
            }}
            onMouseUp={() => { rotRef.current.dragging = false; }}
            onMouseLeave={() => { rotRef.current.dragging = false; }}
          />
          <div className="absolute left-4 top-3 pointer-events-none">
            <div className="text-[10px] tracking-[0.3em] text-rose-400 font-semibold">{CLASS_LABELS[def.cls]} // 3D GUNSMITH</div>
            <div className="font-display text-3xl font-extrabold tracking-wide leading-tight">{def.name}</div>
            <div className="flex items-center gap-1.5 mt-1">
              {[0, 1, 2, 3, 4].map((i) => (
                <span key={i} className={`w-2.5 h-2.5 rounded-full border ${i < attachCount ? "bg-amber-400 border-amber-300 shadow-[0_0_8px_#f59e0b]" : "border-white/30"}`} />
              ))}
              <span className="text-[10px] font-mono-tech text-slate-300 ml-1">{attachCount}/5 EQUIPPED</span>
            </div>
          </div>
          <div className="absolute right-3 top-3 flex items-center gap-2">
            {savedFlash && (
              <span className="text-[10px] tracking-widest text-emerald-400 flex items-center gap-1 bg-black/50 px-2 py-1">
                <Check size={12} /> SAVED
              </span>
            )}
            <button
              onClick={() => { rotRef.current.auto = !rotRef.current.auto; }}
              className="tac-btn px-2.5 py-1 text-[10px] tracking-widest flex items-center gap-1"
              title="Toggle rotation"
            >
              <RotateCw size={12} /> DRAG TO ORBIT
            </button>
          </div>
          <div className="absolute left-4 bottom-3 right-4 text-xs text-slate-300/80 pointer-events-none">{def.desc}</div>
        </div>

        {/* Sub-tabs */}
        <div className="flex gap-2 shrink-0">
          {([
            ["attachments", "ATTACHMENTS"],
            ["weapon", "CHANGE WEAPON (10)"],
            ["camo", "CAMO FINISH (6)"],
          ] as const).map(([id, lbl]) => (
            <button
              key={id}
              onClick={() => { sound.uiClick(); setTab(id); }}
              className={`tac-btn tac-cut-sm px-4 py-2 text-xs font-semibold tracking-widest ${tab === id ? "active" : ""}`}
            >
              {lbl}
            </button>
          ))}
        </div>

        {/* Picker Body */}
        <div className="tac-panel tac-cut-sm p-3 flex-1 min-h-0 overflow-y-auto">
          {tab === "attachments" && (
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-5 gap-1.5">
                {ATTACH_SLOTS.map((s) => {
                  const eqId = cfg.attachments[s.id];
                  return (
                    <button
                      key={s.id}
                      onClick={() => { sound.uiClick(); setActiveAttachSlot(s.id); }}
                      className={`tac-btn p-2 text-left ${activeAttachSlot === s.id ? "active" : ""}`}
                    >
                      <div className="text-[9px] tracking-widest text-slate-400">{s.label}</div>
                      <div className="text-[11px] font-bold truncate mt-0.5 text-white">
                        {eqId ? ATTACHMENTS[eqId]?.short : "NONE"}
                      </div>
                    </button>
                  );
                })}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {slotOptions.map((a) => {
                  const equipped = cfg.attachments[a.slot] === a.id;
                  return (
                    <button
                      key={a.id}
                      onClick={() => toggleAttachment(a.slot, a.id)}
                      className={`tac-btn p-3 text-left flex flex-col gap-1 ${equipped ? "active" : ""}`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-display text-base tracking-wider">{a.name}</span>
                        {equipped && <Check size={14} className="text-amber-400" />}
                      </div>
                      <div className="text-[11px] text-slate-400 leading-snug">{a.desc}</div>
                      <div className="flex flex-wrap gap-1.5 mt-1 text-[10px] font-mono-tech">
                        {a.pros.map((p) => <span key={p} className="text-emerald-400">{p}</span>)}
                        {a.cons.map((c) => <span key={c} className="text-rose-400">{c}</span>)}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {tab === "weapon" && (
            <div className="grid grid-cols-2 gap-2">
              {WEAPON_LIST.map((w) => {
                const sel = w.id === cfg.defId;
                return (
                  <button
                    key={w.id}
                    onClick={() => updateCfg({ defId: w.id, attachments: {} })}
                    className={`tac-btn p-2.5 text-left flex items-center gap-3 ${sel ? "active" : ""}`}
                  >
                    <WeaponIcon id={w.id} className="w-20 h-8 shrink-0" />
                    <div className="min-w-0">
                      <div className="font-display text-base leading-tight truncate">{w.name}</div>
                      <div className="text-[10px] text-slate-400">{CLASS_LABELS[w.cls]} • {w.rpm} RPM</div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {tab === "camo" && (
            <div className="grid grid-cols-3 gap-2.5">
              {CAMOS.map((c) => {
                const locked = playerLevel < c.unlockLevel;
                const sel = cfg.camo === c.id;
                return (
                  <button
                    key={c.id}
                    disabled={locked}
                    onClick={() => updateCfg({ camo: c.id as CamoId })}
                    className={`tac-btn p-2.5 text-left relative ${sel ? "active" : ""} ${locked ? "opacity-45 cursor-not-allowed" : ""}`}
                  >
                    <div className="h-10 w-full flex overflow-hidden mb-2 border border-white/15">
                      {c.swatch.map((hex, i) => <div key={i} className="flex-1" style={{ background: hex }} />)}
                    </div>
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span>{c.name}</span>
                      {locked ? <Lock size={12} className="text-slate-400" /> : sel ? <Sparkles size={12} className="text-amber-400" /> : null}
                    </div>
                    <div className="text-[10px] text-slate-400 font-mono-tech">
                      {locked ? `UNLOCK LVL ${c.unlockLevel}` : "UNLOCKED"}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* RIGHT: Live Ballistics & Delta Stat Bars */}
      <div className="col-span-3 flex flex-col gap-3">
        <div className="tac-panel-strong tac-cut p-4">
          <div className="text-[11px] tracking-[0.28em] text-amber-400 font-semibold mb-3">BALLISTIC PROFILE</div>
          <div className="flex flex-col gap-3">
            {statRows.map((r) => {
              const base = baseStats.bars[r.key];
              const cur = curStats.bars[r.key];
              const diff = cur - base;
              return (
                <div key={r.key}>
                  <div className="flex justify-between text-[11px] mb-1">
                    <span className="text-slate-300 tracking-wider">{r.label}</span>
                    <span className="font-mono-tech">
                      {cur}
                      {diff !== 0 && (
                        <span className={diff > 0 ? "text-emerald-400 ml-1" : "text-rose-400 ml-1"}>
                          {diff > 0 ? `+${diff}` : diff}
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="h-1.5 bg-white/10 relative overflow-hidden">
                    <div className="absolute inset-y-0 left-0 bg-slate-200 transition-all" style={{ width: `${Math.min(base, cur)}%` }} />
                    {diff > 0 && (
                      <div className="absolute inset-y-0 bg-emerald-400 transition-all" style={{ left: `${base}%`, width: `${diff}%` }} />
                    )}
                    {diff < 0 && (
                      <div className="absolute inset-y-0 bg-rose-500 transition-all" style={{ left: `${cur}%`, width: `${-diff}%` }} />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="tac-panel tac-cut-sm p-4 grid grid-cols-2 gap-3 text-xs font-mono-tech">
          <div>
            <div className="text-[10px] text-slate-400">DAMAGE</div>
            <div className="text-lg font-bold">{Math.round(curStats.damage)}{def.pellets > 1 ? `×${def.pellets}` : ""}</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-400">HEADSHOT</div>
            <div className="text-lg font-bold text-amber-300">{Math.round(curStats.damage * curStats.headMult)}</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-400">MAGAZINE</div>
            <div className="text-lg font-bold">{curStats.magSize} RDS</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-400">RELOAD</div>
            <div className="text-lg font-bold">{curStats.reloadTime.toFixed(2)}s</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-400">OPTIC ZOOM</div>
            <div className="text-lg font-bold">{curStats.zoom.toFixed(1)}×</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-400">EFF. RANGE</div>
            <div className="text-lg font-bold">{Math.round(curStats.rangeEnd)}m</div>
          </div>
        </div>
      </div>
    </div>
  );
}
