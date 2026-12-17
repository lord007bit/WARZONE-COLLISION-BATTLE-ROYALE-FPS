// ============================================================
// CONTROLS — pointer capture with a graceful drag-to-look fallback
// ============================================================
//
// Native pointer lock is the primary path and is left completely untouched:
// when the browser grants it, nothing below changes how the game feels.
//
// The problem this solves: inside a sandboxed iframe (an embedded preview, for
// example) `requestPointerLock()` is refused — either by rejecting the promise,
// by firing `pointerlockerror`, or by simply never delivering
// `pointerlockchange`. The old code only looked at
// `document.pointerLockElement`, so in that situation the player could not look
// around at all and the match silently dead-stopped.
//
// Detection is therefore triple:
//   1. feature probe — no `requestPointerLock` on the element → fallback;
//   2. rejection / `pointerlockerror` — the browser said no → fallback;
//   3. watchdog — no lock 1.5 s after asking → fallback.
//
// The fallback captures the pointer on press (`setPointerCapture`) and turns
// drag deltas into look deltas. It is deliberately stateless about firing or
// aiming: those stay on the normal mouse buttons so the rest of the input code
// is identical in both modes.

import type { LookMode } from "./types";

/** Why the native path was abandoned. */
export type FallbackReason = "unsupported" | "denied" | "timeout" | "error";

export interface PointerControlCallbacks {
  /** Look delta in CSS pixels; the caller applies sensitivity. */
  onLook: (dx: number, dy: number) => void;
  /** Fired whenever the active mode changes. */
  onModeChange: (mode: LookMode) => void;
  /** Fired once when the drag fallback takes over, with the cause. */
  onFallback: (reason: FallbackReason) => void;
}

/** The subset of the Pointer Lock API this module uses. */
interface PointerLockApi {
  requestPointerLock(options?: { unadjustedMovement?: boolean }): void | Promise<void>;
}

/** How long to wait for `pointerlockchange` before assuming a silent refusal. */
const LOCK_WATCHDOG_MS = 1500;

/** Movement below this many pixels is treated as a click, not a drag. */
const DRAG_THRESHOLD_PX = 2;

function supportsPointerLock(element: HTMLElement): boolean {
  if (typeof document === "undefined") return false;
  if (!("pointerLockElement" in document)) return false;
  const api = element as unknown as Partial<PointerLockApi>;
  return typeof api.requestPointerLock === "function";
}

export class PointerControl {
  readonly element: HTMLCanvasElement;
  /** Active look mode. Starts optimistic; a failed request downgrades it. */
  mode: LookMode = "pointer";

  private readonly callbacks: PointerControlCallbacks;
  private locked = false;
  private dragging = false;
  private moved = 0;
  private lastX = 0;
  private lastY = 0;
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  private hardDenied = false;
  private disposed = false;

  constructor(element: HTMLCanvasElement, callbacks: PointerControlCallbacks) {
    this.element = element;
    this.callbacks = callbacks;

    // Pointer capture needs the browser to route touch drags to us.
    if (this.element.style.touchAction !== "none") this.element.style.touchAction = "none";

    if (!supportsPointerLock(element)) {
      this.hardDenied = true;
      this.setMode("drag", "unsupported");
    }

    document.addEventListener("pointerlockchange", this.onPointerLockChange);
    document.addEventListener("pointerlockerror", this.onPointerLockError);
    document.addEventListener("mousemove", this.onLockedMouseMove);
    this.element.addEventListener("pointerdown", this.onPointerDown);
    this.element.addEventListener("pointermove", this.onPointerMove);
    this.element.addEventListener("pointerup", this.onPointerUp);
    this.element.addEventListener("pointercancel", this.onPointerUp);
    this.element.addEventListener("lostpointercapture", this.onPointerUp);
  }

  /** True while native pointer lock is held by the canvas. */
  get isLocked(): boolean {
    return this.locked;
  }

  /** True while a drag look gesture is in progress (fallback mode). */
  get isDragging(): boolean {
    return this.dragging;
  }

  /**
   * Whether the simulation should accept player input this frame.
   *
   * Native mode requires the lock (so losing focus pauses). The drag fallback
   * has no lock to lose, so it is always active and pausing is explicit.
   */
  get active(): boolean {
    return this.mode === "drag" ? true : this.locked;
  }

  /**
   * Asks for native pointer lock. Safe to call repeatedly and from a click
   * handler (browsers require a user gesture). No-op once the fallback is active
   * because the browser already refused.
   */
  request(): void {
    if (this.disposed || this.locked) return;
    if (this.mode === "drag" || this.hardDenied) return;

    const api = this.element as unknown as PointerLockApi;
    this.clearWatchdog();
    this.watchdog = setTimeout(() => {
      this.watchdog = null;
      if (!this.locked) this.fallBack("timeout");
    }, LOCK_WATCHDOG_MS);

    try {
      const result = api.requestPointerLock();
      if (result instanceof Promise) {
        result.catch(() => this.fallBack("denied"));
      }
    } catch {
      this.fallBack("error");
    }
  }

  /** Releases native lock and cancels an in-flight drag. */
  release(): void {
    this.clearWatchdog();
    this.stopDrag();
    if (this.locked && typeof document.exitPointerLock === "function") {
      document.exitPointerLock();
    }
  }

  dispose(): void {
    this.disposed = true;
    this.clearWatchdog();
    this.stopDrag();
    document.removeEventListener("pointerlockchange", this.onPointerLockChange);
    document.removeEventListener("pointerlockerror", this.onPointerLockError);
    document.removeEventListener("mousemove", this.onLockedMouseMove);
    this.element.removeEventListener("pointerdown", this.onPointerDown);
    this.element.removeEventListener("pointermove", this.onPointerMove);
    this.element.removeEventListener("pointerup", this.onPointerUp);
    this.element.removeEventListener("pointercancel", this.onPointerUp);
    this.element.removeEventListener("lostpointercapture", this.onPointerUp);
  }

  // ------------------------------------------------------------------
  // native pointer lock
  // ------------------------------------------------------------------
  private onPointerLockChange = () => {
    const locked = document.pointerLockElement === this.element;
    this.locked = locked;
    if (locked) {
      this.clearWatchdog();
      this.hardDenied = false;
      this.stopDrag();
      if (this.mode !== "pointer") this.setMode("pointer");
    }
  };

  private onPointerLockError = () => {
    this.fallBack("denied");
  };

  /**
   * Native look: while the pointer is locked every mouse move is a delta, which
   * is exactly the behaviour the game had before this module existed.
   */
  private onLockedMouseMove = (e: MouseEvent) => {
    if (!this.locked) return;
    const dx = Number.isFinite(e.movementX) ? e.movementX : 0;
    const dy = Number.isFinite(e.movementY) ? e.movementY : 0;
    if (dx !== 0 || dy !== 0) this.callbacks.onLook(dx, dy);
  };

  // ------------------------------------------------------------------
  // drag fallback
  // ------------------------------------------------------------------
  private onPointerDown = (e: PointerEvent) => {
    if (this.mode !== "drag" || this.disposed) return;
    this.dragging = true;
    this.moved = 0;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    try {
      this.element.setPointerCapture(e.pointerId);
    } catch {
      // Some browsers refuse capture for synthetic events; drag still works
      // through the element's own pointermove events.
    }
  };

  private onPointerMove = (e: PointerEvent) => {
    if (!this.dragging || this.mode !== "drag") return;

    const rawX = Number.isFinite(e.movementX) ? e.movementX : e.clientX - this.lastX;
    const rawY = Number.isFinite(e.movementY) ? e.movementY : e.clientY - this.lastY;
    this.lastX = e.clientX;
    this.lastY = e.clientY;

    this.moved += Math.abs(rawX) + Math.abs(rawY);
    if (this.moved < DRAG_THRESHOLD_PX) return;
    this.callbacks.onLook(rawX, rawY);
  };

  private onPointerUp = (e: PointerEvent) => {
    if (!this.dragging) return;
    this.stopDrag();
    if (this.element.hasPointerCapture?.(e.pointerId)) {
      this.element.releasePointerCapture(e.pointerId);
    }
  };

  private stopDrag(): void {
    this.dragging = false;
    this.moved = 0;
  }

  // ------------------------------------------------------------------
  // mode transitions
  // ------------------------------------------------------------------
  private fallBack(reason: FallbackReason): void {
    this.clearWatchdog();
    if (reason === "denied" || reason === "unsupported") this.hardDenied = true;
    if (this.mode === "drag") return;
    this.setMode("drag", reason);
  }

  private setMode(mode: LookMode, reason?: FallbackReason): void {
    if (this.mode !== mode) {
      this.mode = mode;
      this.callbacks.onModeChange(mode);
    }
    if (mode === "drag" && reason) this.callbacks.onFallback(reason);
  }

  private clearWatchdog(): void {
    if (this.watchdog !== null) {
      clearTimeout(this.watchdog);
      this.watchdog = null;
    }
  }
}
