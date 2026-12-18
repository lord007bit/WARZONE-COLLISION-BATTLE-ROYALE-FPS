// ============================================================
// WEAPON PREVIEW — the armory's live 3D model
// ============================================================
//
// A self-contained turntable renderer for one weapon. It deliberately reuses
// `ViewModel`, so the armory shows *exactly* the geometry and finish the player
// will see in first person rather than a second, drifting representation.
//
// Ownership rules (this is the only WebGL context the UI creates):
//   - the component calls `dispose()` on unmount, which stops the loop, frees
//     the renderer, every geometry and every material it owns, and detaches the
//     view model — launching a match therefore cannot leak a context;
//   - `setWeapon` disposes the previous model's geometries through the view
//     model before building the next one;
//   - the loop runs only while a weapon is set and the document is visible.

import * as THREE from "three";
import type { AttachSlot, WeaponInstance } from "./types";
import { WEAPONS } from "./weaponsData";
import { ViewModel } from "./viewmodel";
import { damp } from "./utils";

/**
 * Where the 5L focal zoom points for each mount: a small sideways nudge plus a
 * zoom factor applied to the framed distance. Tuned against the view model's
 * proportions (optic rides the top rail, the mag sits under the receiver).
 */
const SLOT_FOCUS: Record<AttachSlot, { x: number; y: number; zoom: number }> = {
  optic: { x: 0, y: 0.06, zoom: 1.75 },
  muzzle: { x: 0.05, y: 0.02, zoom: 1.55 },
  mag: { x: 0, y: -0.07, zoom: 1.7 },
  under: { x: -0.04, y: -0.03, zoom: 1.6 },
};

export class WeaponPreview {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  /** Turntable pivot: the weapon is centred inside it. */
  private readonly holder = new THREE.Group();
  private readonly vm: ViewModel;
  private raf = 0;
  private last = 0;
  private disposed = false;
  /** Turntable angles, driven by auto-rotate and by drag. */
  private yaw = 0.85;
  private pitch = 0.16;
  private autoRotate = true;
  private dragging = false;
  /**
   * Camera "dolly" state for the 5L focal zoom. `baseZ` is the framing distance
   * `setWeapon` picks for the model; a slot focus divides it and nudges the
   * camera sideways, then `tick` eases towards it so the transition never cuts.
   */
  private baseZ = 1.75;
  private focus: AttachSlot | null = null;
  private camTarget = { x: 0, y: 0, z: 1.75 };

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    // Matches the daylight presets in `weather.ts` (0.72–0.92). The armory used
    // to run at 1.2 with a 1.5 hemisphere, which is exactly the over-brightened
    // look the playtest flagged: metal highlights clipped to white and the black
    // polymer washed out to grey.
    this.renderer.toneMappingExposure = 0.9;
    this.renderer.setClearColor(0x000000, 0);

    this.camera = new THREE.PerspectiveCamera(32, 16 / 9, 0.01, 20);
    this.camera.position.set(0, 0, 1.75);
    this.scene.add(this.camera);

    // Key/rim/fill scale with the exposure so the weapon still reads as sculpted
    // metal instead of flattening into a silhouette.
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.6);
    const key = new THREE.DirectionalLight(0xfff3d6, 1.9);
    key.position.set(2.4, 3, 2.6);
    const rim = new THREE.DirectionalLight(0xffd23f, 0.9);
    rim.position.set(-2.6, 1.1, -2.2);
    const fill = new THREE.DirectionalLight(0x4aa8ff, 0.55);
    fill.position.set(0, -2.2, 1.6);
    this.scene.add(hemi, key, rim, fill);

    this.scene.add(this.holder);

    // The view model builds into `gun`; taking that group out of the camera rig
    // lets the arms-off model be framed freely. Its own root stays hidden.
    this.vm = new ViewModel(this.camera);
    this.vm.root.visible = false;
    this.holder.add(this.vm.gun);

    this.resize();
    window.addEventListener("resize", this.resize);
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  private resize = () => {
    if (this.disposed) return;
    const w = this.canvas.clientWidth || 480;
    const h = this.canvas.clientHeight || 260;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  };

  /**
   * Shows a weapon. Re-centres and scales the model so a pistol and a sniper
   * both fill the frame, and re-applies the finish on every call.
   */
  setWeapon(weapon: WeaponInstance | null): void {
    if (this.disposed) return;
    this.vm.setWeapon(weapon);
    if (!weapon) return;
    const def = WEAPONS[weapon.defId];
    this.vm.gun.position.set(0, 0, 0);
    this.vm.gun.scale.setScalar(1);
    this.vm.gun.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.vm.gun);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 0.05);
    // Frame from the model's own length: the camera pulls back with the barrel,
    // so the 1.45 m AWM and the 0.4 m P9 both fill the viewport.
    const length = this.vm.weaponLength || maxDim;
    this.baseZ = 0.85 + length * 0.55;
    this.camera.position.z = this.baseZ;
    this.camera.updateProjectionMatrix();
    // A new weapon re-frames at the same distance, so the dolly target has to
    // be recomputed or the camera would ease back to the old gun's framing.
    this.focusSlot(this.focus);
    const target = def?.cls === "pistol" ? 0.55 : 1.15;
    const scale = target / maxDim;
    // Scale to fill the frame, then move the scaled centre onto the pivot:
    // a child's position lives in parent space, so it scales with the model.
    this.vm.gun.scale.setScalar(scale);
    this.vm.gun.position.copy(center).multiplyScalar(-scale);
  }

  /**
   * Pushes the camera in on one attachment mount, or back out with `null`.
   *
   * The offsets are deliberately small: the point is to *see* the optic or the
   * magazine, not to lose the weapon. Everything eases in `tick`, so nudging a
   * slot twice does not snap.
   */
  focusSlot(slot: AttachSlot | null): void {
    if (this.disposed) return;
    this.focus = slot;
    const rig = slot ? SLOT_FOCUS[slot] : { x: 0, y: 0, zoom: 1 };
    this.camTarget = { x: rig.x, y: rig.y, z: this.baseZ / rig.zoom };
  }

  setAutoRotate(on: boolean): void {
    this.autoRotate = on;
  }

  /** Pointer drag on the canvas: `dx`/`dy` in CSS pixels. */
  beginDrag(): void {
    this.dragging = true;
  }

  dragBy(dx: number, dy: number): void {
    this.yaw += dx * 0.01;
    this.pitch = Math.max(-0.5, Math.min(0.7, this.pitch + dy * 0.006));
  }

  endDrag(): void {
    this.dragging = false;
  }

  private tick = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.tick);
    const dt = Math.min(0.06, (now - this.last) / 1000);
    this.last = now;
    if (this.autoRotate && !this.dragging) this.yaw += dt * 0.45;
    this.holder.rotation.order = "YXZ";
    this.holder.rotation.y = this.yaw;
    this.holder.rotation.x = this.pitch;
    // Frame-rate independent ease towards the dolly target (5L focal zoom).
    this.camera.position.x = damp(this.camera.position.x, this.camTarget.x, 9, dt);
    this.camera.position.y = damp(this.camera.position.y, this.camTarget.y, 9, dt);
    this.camera.position.z = damp(this.camera.position.z, this.camTarget.z, 9, dt);
    this.camera.lookAt(0, 0, 0);
    this.renderer.render(this.scene, this.camera);
  };

  /** Frees the context and every resource it owns. Idempotent. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener("resize", this.resize);
    this.holder.remove(this.vm.gun);
    // `vm.dispose()` releases the weapon geometries, the per-weapon materials
    // (scope glass) and the four shared body materials.
    this.vm.dispose();
    this.holder.clear();
    this.scene.clear();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
