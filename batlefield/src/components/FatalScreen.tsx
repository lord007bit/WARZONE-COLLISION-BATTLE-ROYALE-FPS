"use client";

import { AlertTriangle, RotateCcw } from "lucide-react";

interface Props {
  title: string;
  detail: string;
  /** Shown when the failure came from a caught exception. */
  error?: string;
  onReload?: () => void;
}

/**
 * Last-resort screen for failures that cannot be recovered in place: no WebGL 2
 * context, a renderer that refused to construct, or an exception thrown while
 * rendering. Styled like the rest of the military UI so a hard failure still
 * looks like the product instead of a blank canvas.
 */
export default function FatalScreen({ title, detail, error, onReload }: Props) {
  const reload = onReload ?? (() => window.location.reload());
  return (
    <div className="absolute inset-0 z-[60] flex items-center justify-center bg-black/90 scanlines vignette px-4">
      <div className="panel clip-corner w-[520px] max-w-[94vw] p-8 text-center rise-in">
        <AlertTriangle size={38} className="mx-auto text-[var(--hazard)] mb-4" />
        <div className="text-[10px] tracking-[0.35em] text-[var(--danger)] mb-2">SYSTEM FAULT</div>
        <div className="font-display text-2xl tracking-[0.15em] text-white mb-3">{title}</div>
        <p className="text-sm text-white/65 leading-relaxed mb-4">{detail}</p>
        {error && (
          <pre className="text-[11px] text-left text-[var(--danger)]/90 bg-black/50 border border-white/10 p-3 mb-4 overflow-x-auto whitespace-pre-wrap break-words">
            {error}
          </pre>
        )}
        <button
          onClick={reload}
          className="btn-deploy w-full py-3 px-6 text-sm clip-corner flex items-center justify-center gap-2"
        >
          <RotateCcw size={15} strokeWidth={2.5} /> RELOAD OPERATION
        </button>
        <div className="text-[10px] text-white/30 mt-4 leading-relaxed">
          If this persists, enable hardware acceleration in your browser and confirm WebGL 2 is
          available at <span className="text-white/50">get.webgl.org/webgl2</span>.
        </div>
      </div>
    </div>
  );
}
