"use client";

import { X } from "lucide-react";
import { SettingsData } from "@/game/types";
import { audio } from "@/game/audio";

interface Props {
  settings: SettingsData;
  onChange: (s: SettingsData) => void;
  onClose: () => void;
}

export default function SettingsModal({ settings, onChange, onClose }: Props) {
  const set = <K extends keyof SettingsData>(k: K, v: SettingsData[K]) => {
    onChange({ ...settings, [k]: v });
  };

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/70 fade-in">
      <div className="panel clip-corner w-[440px] max-w-[92vw] p-6 max-h-[86vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-5">
          <div className="font-display text-xl tracking-[0.2em]">SETTINGS</div>
          <button onClick={onClose} className="btn-ghost p-2" aria-label="Close settings"><X size={16} /></button>
        </div>

        <div className="flex flex-col gap-5">
          <div>
            <div className="flex justify-between text-xs mb-1.5">
              <span className="text-white/60 tracking-wider">MOUSE SENSITIVITY</span>
              <span className="text-[var(--hazard)] font-bold">{settings.sensitivity.toFixed(2)}</span>
            </div>
            <input type="range" min={0.2} max={2.5} step={0.05} value={settings.sensitivity}
              onChange={(e) => set("sensitivity", parseFloat(e.target.value))} className="w-full" />
          </div>

          <div>
            <div className="flex justify-between text-xs mb-1.5">
              <span className="text-white/60 tracking-wider">FIELD OF VIEW</span>
              <span className="text-[var(--hazard)] font-bold">{settings.fov}</span>
            </div>
            <input type="range" min={60} max={110} step={1} value={settings.fov}
              onChange={(e) => set("fov", parseInt(e.target.value))} className="w-full" />
          </div>

          <div>
            <div className="flex justify-between text-xs mb-1.5">
              <span className="text-white/60 tracking-wider">MASTER VOLUME</span>
              <span className="text-[var(--hazard)] font-bold">{Math.round(settings.volumeMaster * 100)}%</span>
            </div>
            <input type="range" min={0} max={1} step={0.05} value={settings.volumeMaster}
              onChange={(e) => { set("volumeMaster", parseFloat(e.target.value)); }} className="w-full" />
          </div>

          <div>
            <div className="flex justify-between text-xs mb-1.5">
              <span className="text-white/60 tracking-wider">EFFECTS VOLUME</span>
              <span className="text-[var(--hazard)] font-bold">{Math.round(settings.volumeSfx * 100)}%</span>
            </div>
            <input type="range" min={0} max={1} step={0.05} value={settings.volumeSfx}
              onChange={(e) => { set("volumeSfx", parseFloat(e.target.value)); audio.uiClick(); }} className="w-full" />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="text-xs text-white/60 tracking-wider mb-1.5">QUALITY</div>
              <div className="grid grid-cols-3 gap-1">
                {(["low", "medium", "high"] as const).map((q) => (
                  <button key={q} onClick={() => set("quality", q)}
                    className={`py-1.5 text-[11px] tracking-wider font-semibold btn-ghost ${settings.quality === q ? "!border-[var(--hazard)] text-[var(--hazard)]" : ""}`}>
                    {q.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div className="text-xs text-white/60 tracking-wider mb-1.5">WEATHER</div>
              <div className="grid grid-cols-3 gap-1">
                {(["random", "clear", "rain", "dusk", "fog"] as const).map((w) => (
                  <button key={w} onClick={() => set("weather", w)}
                    className={`py-1.5 text-[10px] tracking-wider font-semibold btn-ghost ${settings.weather === w ? "!border-[var(--hazard)] text-[var(--hazard)]" : ""}`}>
                    {w.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <label className="flex items-center justify-between text-xs text-white/60 tracking-wider cursor-pointer">
            INVERT Y AXIS
            <button
              onClick={() => set("invertY", !settings.invertY)}
              className={`w-11 h-6 relative transition-colors ${settings.invertY ? "bg-[var(--hazard)]" : "bg-white/15"}`}
            >
              <span className={`absolute top-0.5 w-5 h-5 bg-white transition-all ${settings.invertY ? "left-[22px]" : "left-0.5"}`} />
            </button>
          </label>

          <div className="text-[10px] text-white/30 leading-relaxed border-t border-white/10 pt-3">
            Settings auto-save to your operator profile. Quality changes apply immediately;
            weather applies on next deployment when set to a specific condition.
          </div>
        </div>
      </div>
    </div>
  );
}
