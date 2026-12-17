// ============================================================
// CAPABILITIES — pre-flight checks and typed initialisation errors
// ============================================================
//
// `new THREE.WebGLRenderer()` throws deep inside three.js when the context
// cannot be created (blocklisted GPU, hardware acceleration off, WebGL 2
// disabled, remote desktop). Uncaught, that leaves the user staring at a black
// screen with no explanation. The probe below runs *before* the renderer is
// constructed so the UI can show a real message instead.

export type GameInitErrorCode = "webgl2-unavailable" | "renderer-failed";

/** Thrown by `Game` when the renderer cannot be created. */
export class GameInitError extends Error {
  readonly code: GameInitErrorCode;

  constructor(code: GameInitErrorCode, message: string) {
    super(message);
    this.name = "GameInitError";
    this.code = code;
  }
}

export type WebGL2ProbeDetail = "ok" | "webgl1-only" | "no-context" | "exception" | "no-dom";

export interface WebGL2Probe {
  ok: boolean;
  detail: WebGL2ProbeDetail;
}

/**
 * Probes for a WebGL 2 context on a throw-away canvas and releases it again, so
 * nothing leaks into the real renderer's context budget.
 */
export function probeWebGL2(): WebGL2Probe {
  if (typeof document === "undefined") return { ok: false, detail: "no-dom" };
  try {
    const canvas = document.createElement("canvas");
    const gl2 = canvas.getContext("webgl2");
    if (gl2) {
      gl2.getExtension("WEBGL_lose_context")?.loseContext();
      return { ok: true, detail: "ok" };
    }
    const gl1 = canvas.getContext("webgl") ?? canvas.getContext("experimental-webgl");
    return { ok: false, detail: gl1 ? "webgl1-only" : "no-context" };
  } catch {
    return { ok: false, detail: "exception" };
  }
}

/** Operator-facing explanation for a failed probe. */
export function describeProbe(detail: WebGL2ProbeDetail): { title: string; detail: string } {
  switch (detail) {
    case "webgl1-only":
      return {
        title: "GRAPHICS CONTEXT INSUFFICIENT",
        detail:
          "This browser offers WebGL 1 but WARZONE COLLISION requires WebGL 2. Update the browser or enable hardware acceleration and reload.",
      };
    case "no-context":
      return {
        title: "NO GRAPHICS CONTEXT",
        detail:
          "The browser could not create a WebGL context. Hardware acceleration is probably disabled, or the GPU is blocklisted. Enable it in the browser settings and reload.",
      };
    case "exception":
      return {
        title: "GRAPHICS INITIALISATION FAILED",
        detail:
          "Creating a WebGL context threw an exception. This usually means the GPU driver crashed or the browser sandbox blocks GPU access.",
      };
    case "no-dom":
      return {
        title: "UNSUPPORTED ENVIRONMENT",
        detail: "The rendering canvas could not be created in this environment.",
      };
    default:
      return { title: "GRAPHICS READY", detail: "WebGL 2 is available." };
  }
}
