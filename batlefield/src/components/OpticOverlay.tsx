"use client";

// ============================================================
// OPTIC OVERLAY — the sight picture, as glass and light (Phase 5A)
// ============================================================
//
// The pre-5A HUD drew one crosshair for every weapon and a pair of thin white
// lines for "a scope". That is the single biggest reason aiming felt flat: at
// 1×, at 2× and at 6× the player saw exactly the same reticle.
//
// This component draws the optic that is actually fitted:
//
//   • `iron`     — nothing but the player's crosshair, so irons stay honest;
//   • `reflex`   — a small tinted window with an illuminated dot;
//   • `holo2x`   — a wider glass with a circle-dot and a faint housing;
//   • `scope4x`  — a full aperture: black periphery, mil-dot reticle, yardage
//                  ticks and a shadowed tube, because that is what a scope is.
//
// Everything is driven by `lib/optics.ts`, so the reticle the HUD draws and the
// magnification the camera uses cannot disagree. Sizes are in CSS pixels and are
// scaled by the player's `reticleScale` setting.
//
// Accessibility: the vignette is a radial mask, never a full-frame fade, and the
// illuminated dot keeps a minimum contrast against the glass so the sight picture
// survives a colour-blind palette.

import { opticFor, scopeAperture, type OpticSpec, type ReticleKind } from "@/lib/optics";
import type { HudPalette } from "@/lib/accessibility";
import type { OpticView } from "@/game/types";

export interface OpticOverlayProps {
  /** Sight picture from the engine; `null` when nothing is aimed. */
  optic: OpticView | null;
  palette: HudPalette;
  /** 0..1 remaining breath, for the steady-aim meter. */
  breath: number;
  /** True while the breath is being held. */
  holdingBreath: boolean;
  /** 0..1 sprint-to-fire penalty, shown as a "settling" pip. */
  sprintLock: number;
}

/** Smoothstep, so the glass fades in instead of popping. */
function smooth(x: number): number {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
}

/** One reticle glyph, in a 100×100 viewBox centred on (50,50). */
function Reticle({ kind, spec, scale }: { kind: ReticleKind; spec: OpticSpec; scale: number }) {
  const size = spec.size * scale;
  const glow = spec.illumination;
  const stroke = glow > 0.5 ? "#ff4d3d" : "#e9eef2";
  const dot = 1.6 * scale;
  return (
    <svg
      width={size * 2}
      height={size * 2}
      viewBox="0 0 100 100"
      style={{ overflow: "visible", filter: glow > 0 ? "drop-shadow(0 0 2px rgba(255,80,60,0.85))" : undefined }}
      aria-hidden
    >
      {kind === "post" && (
        <g stroke={stroke} strokeWidth={1.2} opacity={0.85}>
          <line x1="50" y1="38" x2="50" y2="62" />
          <line x1="34" y1="50" x2="46" y2="50" />
          <line x1="54" y1="50" x2="66" y2="50" />
        </g>
      )}

      {kind === "dot" && (
        <g>
          <circle cx="50" cy="50" r={dot} fill={stroke} />
          <circle cx="50" cy="50" r={dot + 1.2} fill="none" stroke="#0b0d0f" strokeWidth={0.8} opacity={0.55} />
        </g>
      )}

      {kind === "circle-dot" && (
        <g stroke={stroke} fill="none">
          <circle cx="50" cy="50" r={dot} fill={stroke} stroke="none" />
          <circle cx="50" cy="50" r={11 * scale} strokeWidth={1} opacity={0.9} />
          <circle cx="50" cy="50" r={17 * scale} strokeWidth={0.6} opacity={0.4} />
        </g>
      )}

      {kind === "chevron" && (
        <g fill="none" stroke={stroke} strokeWidth={1.3} strokeLinejoin="round">
          <path d="M 44 52 L 50 45 L 56 52" />
          <line x1="50" y1="54" x2="50" y2="60" strokeWidth={1} opacity={0.8} />
        </g>
      )}

      {kind === "mil-dot" && (
        <g stroke={stroke} fill={stroke}>
          {/* Crosshair with a 1 mrad gap at the centre. */}
          <line x1="50" y1="18" x2="50" y2="46" strokeWidth={0.9} />
          <line x1="50" y1="54" x2="50" y2="82" strokeWidth={0.9} />
          <line x1="18" y1="50" x2="46" y2="50" strokeWidth={0.9} />
          <line x1="54" y1="50" x2="82" y2="50" strokeWidth={0.9} />
          <circle cx="50" cy="50" r={dot * 0.9} />
          {/* Mil dots: holdover references, four below and two either side. */}
          {[8, 16, 24, 32].map((d) => (
            <circle key={`v${d}`} cx="50" cy={54 + d} r={dot * 0.55} opacity={0.85} />
          ))}
          {[10, 20].map((d) => (
            <g key={`h${d}`}>
              <circle cx={50 - d} cy="50" r={dot * 0.55} opacity={0.7} />
              <circle cx={50 + d} cy="50" r={dot * 0.55} opacity={0.7} />
            </g>
          ))}
          {/* Thick outer tapers, the way a duplex reticle reads at speed. */}
          <line x1="50" y1="6" x2="50" y2="18" strokeWidth={2.4} />
          <line x1="50" y1="82" x2="50" y2="94" strokeWidth={2.4} />
        </g>
      )}
    </svg>
  );
}

/**
 * The sight picture.
 *
 * Returns `null` below a 2 % ADS blend so hip-fire costs no DOM at all, and
 * keeps the whole thing `pointer-events-none` so it can never eat a click.
 */
export function OpticOverlay({ optic, palette, breath, holdingBreath, sprintLock }: OpticOverlayProps) {
  // A table lookup, not a computation: `opticFor` is O(1) and returns a frozen
  // spec, so memoising it would only add a dependency array to get wrong.
  const spec = optic ? opticFor(optic.cls, optic.id) : null;

  if (!optic || spec === null || optic.ads < 0.02) return null;
  // Irons are the player's own crosshair, drawn by the HUD.
  if (spec.id === "iron") return null;

  const blend = smooth(optic.ads);
  const scale = optic.scale;
  const aperture = scopeAperture(spec);
  const isScope = spec.vignette >= 0.4;
  const size = spec.size * scale;
  // Parallax: the reticle drifts a couple of pixels against the glass.
  const px = (optic.px ?? 0) * spec.parallax * 2.4;
  const py = (optic.py ?? 0) * spec.parallax * 2.4;
  const tint = isScope ? "rgba(8,10,12,0.97)" : `rgba(10,14,18,${0.16 * blend})`;
  const breathLow = breath < 0.25;

  return (
    <div className="absolute inset-0 pointer-events-none" aria-hidden data-optic={spec.id}>
      {/* Peripheral mask. The scope closes the world down to a circle; the
          holographic sight only darkens the corners. */}
      <div
        className="absolute inset-0"
        style={{
          opacity: blend,
          background: isScope
            ? `radial-gradient(circle at 50% 50%, transparent ${(aperture * 46).toFixed(1)}%, ${tint} ${(aperture * 52).toFixed(1)}%)`
            : `radial-gradient(circle at 50% 50%, transparent 46%, ${tint} 100%)`,
        }}
      />

      {/* Scope tube: a soft shadow ring and a hard rim, which is what sells
          "you are looking through a tube" more than the mask does. */}
      {isScope && (
        <div
          className="absolute left-1/2 top-1/2 rounded-full"
          style={{
            width: `${aperture * 100}vmin`,
            height: `${aperture * 100}vmin`,
            transform: "translate(-50%,-50%)",
            opacity: blend,
            boxShadow: `inset 0 0 ${Math.round(10 * aperture)}vmin rgba(0,0,0,0.85), 0 0 0 2px rgba(0,0,0,0.6)`,
          }}
        />
      )}

      {/* Glass tint, so an optic reads as glass and not as a decal. */}
      {!isScope && (
        <div
          className="absolute left-1/2 top-1/2 rounded-[14px]"
          style={{
            width: size * 1.9,
            height: size * 1.55,
            transform: "translate(-50%,-50%)",
            opacity: blend * (spec.id === "holo2x" ? 0.5 : 0.34),
            border: `1px solid ${palette.crosshair}44`,
            background: "linear-gradient(160deg, rgba(120,190,255,0.14), rgba(120,190,255,0.02) 55%, rgba(0,0,0,0.18))",
            boxShadow: "inset 0 0 18px rgba(0,0,0,0.55)",
          }}
        />
      )}

      {/* The reticle itself. */}
      <div
        className="absolute left-1/2 top-1/2"
        style={{
          transform: `translate(calc(-50% + ${px.toFixed(2)}px), calc(-50% + ${py.toFixed(2)}px))`,
          opacity: blend,
        }}
      >
        <Reticle kind={spec.reticle} spec={spec} scale={scale} />
      </div>

      {/* Steady-aim meter: appears only once the breath is being spent, so it
          never competes with the sight picture during a fresh hold. */}
      {breath < 0.999 && (
        <div
          className="absolute left-1/2"
          style={{ top: `calc(50% + ${Math.max(52, size * 1.5)}px)`, transform: "translateX(-50%)", opacity: blend }}
        >
          <div className="h-[3px] w-[86px] rounded-full bg-black/55 overflow-hidden">
            <div
              className={`h-full ${breathLow ? "bg-[var(--danger)]" : holdingBreath ? "bg-[var(--info)]" : "bg-white/55"}`}
              style={{ width: `${Math.round(breath * 100)}%`, transition: "width 80ms linear" }}
            />
          </div>
          {breathLow && (
            <div className="mt-1 text-center text-[9px] tracking-[0.28em] text-[var(--danger)]">BREATH</div>
          )}
        </div>
      )}

      {/* Sprint-to-fire pip: a thin arc that closes as the weapon settles. */}
      {sprintLock > 0.02 && (
        <div
          className="absolute left-1/2 top-1/2 rounded-full border-2 border-transparent"
          style={{
            width: size * 2.4,
            height: size * 2.4,
            transform: `translate(-50%,-50%) rotate(${-90 + (1 - sprintLock) * 360}deg)`,
            borderTopColor: palette.crosshair,
            opacity: blend * 0.8,
          }}
        />
      )}
    </div>
  );
}
