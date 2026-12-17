// ============================================================
// GRENADE ARC — the throw preview (Phase 5C)
// ============================================================
//
// The predicted arc is the difference between "I threw a grenade" and "I placed
// a grenade". It is one `Line` (the path) and one ring (the landing), both
// preallocated to their maximum size and rewritten in place: a preview that
// allocates or rebuilds geometry every frame is a preview that stutters exactly
// while the player is aiming.
//
// The path comes from `grenades.solveThrowArc()`, which is the same integrator
// the grenade itself runs, so the ring cannot drift away from where it lands.

import * as THREE from "three";
import type { ArcPoint } from "./grenades";

/** Points the line can hold. The solver is asked for `MAX_POINTS - 1` steps. */
const MAX_POINTS = 64;
const RING_SEGMENTS = 40;

export class GrenadeArc {
  private readonly scene: THREE.Scene;
  private readonly line: THREE.Line;
  private readonly linePositions: Float32Array;
  private readonly lineGeo: THREE.BufferGeometry;
  private readonly lineMat: THREE.LineBasicMaterial;
  private readonly ring: THREE.Mesh;
  private readonly ringGeo: THREE.RingGeometry;
  private readonly ringMat: THREE.MeshBasicMaterial;
  private readonly marker: THREE.Mesh;
  private readonly markerGeo: THREE.SphereGeometry;
  private readonly markerMat: THREE.MeshBasicMaterial;
  private visible = false;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.linePositions = new Float32Array(MAX_POINTS * 3);
    this.lineGeo = new THREE.BufferGeometry();
    this.lineGeo.setAttribute("position", new THREE.BufferAttribute(this.linePositions, 3));
    this.lineGeo.setDrawRange(0, 0);
    this.lineMat = new THREE.LineBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.75, depthWrite: false });
    this.line = new THREE.Line(this.lineGeo, this.lineMat);
    this.line.frustumCulled = false;
    this.line.visible = false;

    this.ringGeo = new THREE.RingGeometry(0.42, 0.55, RING_SEGMENTS);
    this.ringMat = new THREE.MeshBasicMaterial({
      color: 0xffd27a,
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.ring = new THREE.Mesh(this.ringGeo, this.ringMat);
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.visible = false;

    this.markerGeo = new THREE.SphereGeometry(0.09, 8, 6);
    this.markerMat = new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.9 });
    this.marker = new THREE.Mesh(this.markerGeo, this.markerMat);
    this.marker.visible = false;

    scene.add(this.line);
    scene.add(this.ring);
    scene.add(this.marker);
  }

  /**
   * Rewrites the preview for this frame.
   *
   * `points` may be longer than the line can hold; the extra samples are dropped
   * rather than resizing, because the solver only needs enough points to show
   * the shape.
   */
  update(points: readonly ArcPoint[], landing: ArcPoint | null, kindColor: number): void {
    const n = Math.min(points.length, MAX_POINTS);
    if (n < 2) {
      this.hide();
      return;
    }
    for (let i = 0; i < n; i += 1) {
      const p = points[i];
      this.linePositions[i * 3] = p.x;
      this.linePositions[i * 3 + 1] = p.y;
      this.linePositions[i * 3 + 2] = p.z;
    }
    this.lineGeo.setDrawRange(0, n);
    this.lineGeo.attributes.position.needsUpdate = true;
    this.lineGeo.computeBoundingSphere();

    this.lineMat.color.setHex(kindColor);
    this.ringMat.color.setHex(kindColor);
    this.markerMat.color.setHex(kindColor);

    this.line.visible = true;
    if (landing) {
      this.ring.position.set(landing.x, landing.y + 0.03, landing.z);
      this.ring.visible = true;
      this.marker.position.set(landing.x, landing.y + 0.12, landing.z);
      this.marker.visible = true;
    } else {
      this.ring.visible = false;
      this.marker.visible = false;
    }
    this.visible = true;
  }

  /** Hides everything without moving it. */
  hide(): void {
    if (!this.visible) return;
    this.line.visible = false;
    this.ring.visible = false;
    this.marker.visible = false;
    this.lineGeo.setDrawRange(0, 0);
    this.visible = false;
  }

  get isVisible(): boolean {
    return this.visible;
  }

  /** Releases every geometry and material this view owns. */
  dispose(): void {
    this.scene.remove(this.line);
    this.scene.remove(this.ring);
    this.scene.remove(this.marker);
    this.lineGeo.dispose();
    this.lineMat.dispose();
    this.ringGeo.dispose();
    this.ringMat.dispose();
    this.markerGeo.dispose();
    this.markerMat.dispose();
  }
}

/** Ring colour per throwable, so the preview says which one is in hand. */
export const ARC_COLORS: Record<string, number> = {
  frag: 0xff8a4a,
  smoke: 0xb9c4cc,
  flash: 0xf4e58a,
  incendiary: 0xff5a2a,
};
