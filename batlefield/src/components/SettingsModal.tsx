"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, RotateCcw, Volume2, X } from "lucide-react";
import { SettingsData } from "@/game/types";
import { audio } from "@/game/audio";
import { isDynamicWeather } from "@/game/weather";
import { WEATHER_CHOICES } from "@/lib/settings";
import {
  ADS_MODES,
  COLORBLIND_LABELS,
  COLORBLIND_MODES,
  HUD_PALETTES,
  type AdsMode,
  type ColorblindMode,
} from "@/lib/accessibility";
import {
  KEY_GROUPS,
  KEY_ACTION_LABELS,
  defaultKeybinds,
  describeKey,
  findConflicts,
  isBindableCode,
  withBinding,
  type KeyAction,
} from "@/lib/keybinds";

interface Props {
  settings: SettingsData;
  onChange: (s: SettingsData) => void;
  onClose: () => void;
}

/** A labelled slider row with the current value on the right. */
function Slider(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
}) {
  const { label, value, min, max, step, format, onChange } = props;
  return (
    <div>
      <div className="flex justify-between text-xs mb-1.5">
        <span className="text-white/60 tracking-wider">{label}</span>
        <span className="text-[var(--hazard)] font-bold">{format(value)}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="w-full"
      />
    </div>
  );
}

/** An on/off switch rendered as a button (keyboard accessible). */
function Toggle(props: { label: string; on: boolean; onToggle: () => void }) {
  const { label, on, onToggle } = props;
  return (
    <label className="flex items-center justify-between text-xs text-white/60 tracking-wider cursor-pointer">
      {label}
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={label}
        onClick={onToggle}
        className={`w-11 h-6 relative transition-colors ${on ? "bg-[var(--hazard)]" : "bg-white/15"}`}
      >
        <span className={`absolute top-0.5 w-5 h-5 bg-white transition-all ${on ? "left-[22px]" : "left-0.5"}`} />
      </button>
    </label>
  );
}

/** Section heading, so the panel reads as groups rather than one long list. */
function Section(props: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="border-t border-white/10 pt-4">
      <div className="text-[10px] tracking-[0.3em] text-white/45 font-semibold mb-2">{props.title}</div>
      <div className="flex flex-col gap-3">{props.children}</div>
      {props.hint && <div className="text-[9px] text-white/30 mt-2 leading-snug">{props.hint}</div>}
    </div>
  );
}

export default function SettingsModal({ settings, onChange, onClose }: Props) {
  const [listening, setListening] = useState<KeyAction | null>(null);

  const set = <K extends keyof SettingsData>(k: K, v: SettingsData[K]) => {
    onChange({ ...settings, [k]: v });
  };

  /**
   * Click-to-rebind capture.
   *
   * The listener runs in the capture phase so the game's own keydown handler
   * (which is on `window` and would otherwise swallow the key) never sees the
   * binding keystroke. Escape always cancels.
   */
  useEffect(() => {
    if (!listening) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === "Escape") {
        setListening(null);
        return;
      }
      if (!isBindableCode(e.code)) return;
      onChange({ ...settings, keybinds: withBinding(settings.keybinds, listening, e.code) });
      setListening(null);
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [listening, onChange, settings]);

  /** Plays the balance cue through the buses at the current levels. */
  const testAudio = useCallback(() => {
    audio.ensure();
    audio.volumes.master = settings.volumeMaster;
    audio.volumes.sfx = settings.volumeSfx;
    audio.volumes.music = settings.volumeMusic;
    audio.volumes.ambience = settings.volumeAmbience;
    audio.applyVolumes();
    audio.testCue();
  }, [settings]);

  const conflicts = findConflicts(settings.keybinds);
  const conflictedActions = new Set(conflicts.flatMap((c) => c.actions));

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/70 fade-in">
      <div className="panel clip-corner w-[520px] max-w-[94vw] p-6 max-h-[88vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-5">
          <div className="font-display text-xl tracking-[0.2em]">SETTINGS</div>
          <button onClick={onClose} className="btn-ghost p-2" aria-label="Close settings">
            <X size={16} />
          </button>
        </div>

        <div className="flex flex-col gap-5">
          <Slider
            label="MOUSE SENSITIVITY"
            value={settings.sensitivity}
            min={0.2}
            max={2.5}
            step={0.05}
            format={(v) => v.toFixed(2)}
            onChange={(v) => set("sensitivity", v)}
          />

          <Slider
            label="FIELD OF VIEW"
            value={settings.fov}
            min={60}
            max={110}
            step={1}
            format={(v) => `${Math.round(v)}`}
            onChange={(v) => set("fov", v)}
          />

          {/* Phase 5A feel: shake, reticle size and recoil are all presentation
              knobs. None of them changes hit registration. */}
          <div className="grid grid-cols-3 gap-3">
            <Slider
              label="CAMERA SHAKE"
              value={settings.cameraShake}
              min={0}
              max={1.5}
              step={0.05}
              format={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => set("cameraShake", v)}
            />
            <Slider
              label="RETICLE SIZE"
              value={settings.reticleScale}
              min={0.6}
              max={1.4}
              step={0.05}
              format={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => set("reticleScale", v)}
            />
            <Slider
              label="RECOIL"
              value={settings.recoilScale}
              min={0.5}
              max={1.5}
              step={0.05}
              format={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => set("recoilScale", v)}
            />
            <Slider
              label="BRIGHTNESS / EXPOSURE"
              value={settings.exposure}
              min={0.7}
              max={1.2}
              step={0.01}
              format={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => set("exposure", v)}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="text-xs text-white/60 tracking-wider mb-1.5">QUALITY</div>
              <div className="grid grid-cols-3 gap-1">
                {(["low", "medium", "high"] as const).map((q) => (
                  <button
                    key={q}
                    onClick={() => set("quality", q)}
                    className={`py-1.5 text-[11px] tracking-wider font-semibold btn-ghost ${
                      settings.quality === q ? "!border-[var(--hazard)] text-[var(--hazard)]" : ""
                    }`}
                  >
                    {q.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div className="text-xs text-white/60 tracking-wider mb-1.5">WEATHER</div>
              <div className="grid grid-cols-3 gap-1">
                {WEATHER_CHOICES.map((w) => {
                  // A profile saved by an older build holds "random"; show it as
                  // the DYNAMIC choice it now means instead of a dead button.
                  const active = w === "dynamic" ? isDynamicWeather(settings.weather) : settings.weather === w;
                  return (
                    <button
                      key={w}
                      onClick={() => set("weather", w)}
                      className={`py-1.5 text-[10px] tracking-wider font-semibold btn-ghost ${
                        active ? "!border-[var(--hazard)] text-[var(--hazard)]" : ""
                      }`}
                    >
                      {w.toUpperCase()}
                    </button>
                  );
                })}
              </div>
              <div className="text-[9px] text-white/30 mt-1 leading-snug">
                DYNAMIC rotates conditions mid-match · a fixed preset locks the whole match
              </div>
            </div>
          </div>

          {/* ------------------------------------------------ audio */}
          <Section
            title="AUDIO"
            hint="Master feeds a limiter, so raising SFX or ambience can never clip. Test plays one cue through the buses at the levels set here."
          >
            <div className="flex items-end gap-3">
              <div className="flex-1">
                <Slider
                  label="MASTER VOLUME"
                  value={settings.volumeMaster}
                  min={0}
                  max={1}
                  step={0.05}
                  format={(v) => `${Math.round(v * 100)}%`}
                  onChange={(v) => set("volumeMaster", v)}
                />
              </div>
              <button
                onClick={testAudio}
                className="btn-ghost px-3 py-1.5 text-[10px] tracking-wider font-semibold flex items-center gap-1.5 shrink-0"
                aria-label="Play a test cue"
              >
                <Volume2 size={12} /> TEST
              </button>
            </div>
            <Slider
              label="EFFECTS VOLUME"
              value={settings.volumeSfx}
              min={0}
              max={1}
              step={0.05}
              format={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => set("volumeSfx", v)}
            />
            <Slider
              label="AMBIENCE VOLUME"
              value={settings.volumeAmbience}
              min={0}
              max={1}
              step={0.05}
              format={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => set("volumeAmbience", v)}
            />
            {/* 5L: the synthesized UI kit is five sounds, and a player should be
                able to hear all five through the same buses the menus use. */}
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[10px] tracking-[0.2em] text-white/40">UI CUE KIT</span>
              <div className="flex gap-1">
                {(["hover", "click", "confirm", "back", "error"] as const).map((cue) => (
                  <button
                    key={cue}
                    onClick={() => audio.uiCue(cue)}
                    className="btn-ghost px-2 py-1 text-[9px] tracking-wider font-semibold uppercase"
                    aria-label={`Play the ${cue} cue`}
                  >
                    {cue}
                  </button>
                ))}
              </div>
            </div>
          </Section>

          {/* ------------------------------------------------ accessibility */}
          <Section
            title="ACCESSIBILITY"
            hint="Saved with your operator profile; older profiles fall back to the defaults."
          >
            <div>
              <div className="text-xs text-white/60 tracking-wider mb-1.5">AIM DOWN SIGHTS</div>
              <div className="grid grid-cols-2 gap-1">
                {ADS_MODES.map((mode: AdsMode) => (
                  <button
                    key={mode}
                    onClick={() => set("adsMode", mode)}
                    className={`py-1.5 text-[10px] tracking-wider font-semibold btn-ghost ${
                      settings.adsMode === mode ? "!border-[var(--hazard)] text-[var(--hazard)]" : ""
                    }`}
                  >
                    {mode === "hold" ? "HOLD RIGHT MOUSE" : "TOGGLE"}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-xs text-white/60 tracking-wider mb-1.5">COLOUR-BLIND PALETTE</div>
              <div className="grid grid-cols-2 gap-1">
                {COLORBLIND_MODES.map((mode: ColorblindMode) => {
                  const pal = HUD_PALETTES[mode];
                  const active = settings.colorblind === mode;
                  return (
                    <button
                      key={mode}
                      onClick={() => set("colorblind", mode)}
                      className={`py-1.5 px-2 text-[10px] tracking-wider font-semibold btn-ghost flex items-center gap-2 ${
                        active ? "!border-[var(--hazard)] text-[var(--hazard)]" : ""
                      }`}
                    >
                      <span className="flex gap-0.5 shrink-0" aria-hidden>
                        <span className="w-1.5 h-1.5" style={{ background: pal.danger }} />
                        <span className="w-1.5 h-1.5" style={{ background: pal.good }} />
                        <span className="w-1.5 h-1.5" style={{ background: pal.hazard }} />
                        <span className="w-1.5 h-1.5" style={{ background: pal.info }} />
                      </span>
                      {COLORBLIND_LABELS[mode]}
                    </button>
                  );
                })}
              </div>
            </div>

            <Toggle
              label="VISUAL CALLOUT SUBTITLES"
              on={settings.subtitles}
              onToggle={() => set("subtitles", !settings.subtitles)}
            />
            <Toggle label="INVERT Y AXIS" on={settings.invertY} onToggle={() => set("invertY", !settings.invertY)} />
            <Toggle
              label="AUTO-SKIP INSERTION CINEMATIC"
              on={settings.autoSkipInsertion}
              onToggle={() => set("autoSkipInsertion", !settings.autoSkipInsertion)}
            />
            {/* 5N: the stepper only ever moves the tier while this is on, so a
                player who wants a fixed preset has one switch, not a fight. */}
            <Toggle
              label="AUTO-ADJUST QUALITY"
              on={settings.autoQuality}
              onToggle={() => set("autoQuality", !settings.autoQuality)}
            />
          </Section>

          {/* ------------------------------------------------ keybinds */}
          <Section
            title="KEY BINDINGS"
            hint="Click a key, then press the new one. Escape cancels. Conflicts are highlighted but allowed."
          >
            {conflicts.length > 0 && (
              <div className="flex items-start gap-2 text-[10px] text-[var(--danger)]">
                <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                <span>
                  {conflicts
                    .map((c) => `${describeKey(c.code)} → ${c.actions.map((a) => KEY_ACTION_LABELS[a]).join(" + ")}`)
                    .join(" · ")}
                </span>
              </div>
            )}
            {KEY_GROUPS.map((group) => (
              <div key={group.title}>
                <div className="text-[9px] tracking-[0.25em] text-white/35 mb-1">{group.title}</div>
                <div className="grid grid-cols-2 gap-1">
                  {group.actions.map((action) => {
                    const isListening = listening === action;
                    const conflict = conflictedActions.has(action);
                    return (
                      <button
                        key={action}
                        onClick={() => setListening(isListening ? null : action)}
                        className={`flex items-center justify-between px-2 py-1 text-[10px] tracking-wider btn-ghost ${
                          isListening ? "!border-[var(--hazard)] text-[var(--hazard)]" : conflict ? "!border-[var(--danger)]" : ""
                        }`}
                        aria-label={`Rebind ${KEY_ACTION_LABELS[action]}`}
                      >
                        <span className="text-white/55 truncate">{KEY_ACTION_LABELS[action]}</span>
                        <span className={`font-bold shrink-0 ml-2 ${conflict ? "text-[var(--danger)]" : "text-white/85"}`}>
                          {isListening ? "PRESS…" : describeKey(settings.keybinds[action])}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            <button
              onClick={() => set("keybinds", defaultKeybinds())}
              className="btn-ghost px-3 py-1.5 text-[10px] tracking-wider font-semibold flex items-center gap-1.5 self-start"
            >
              <RotateCcw size={11} /> RESET TO DEFAULTS
            </button>
          </Section>

          <div className="text-[10px] text-white/30 leading-relaxed border-t border-white/10 pt-3">
            Settings auto-save to your operator profile. Quality changes apply immediately; weather and
            bindings are resolved at deployment — a rebind takes effect on the next frame.
          </div>
        </div>
      </div>
    </div>
  );
}
