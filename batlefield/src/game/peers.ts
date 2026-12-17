// ============================================================
// PEERS — remote human operators in the 3-D world
// ============================================================
//
// The polling client hands over a list of peers several times a second; this
// renderer owns everything visual about them:
//
//   • one small procedural figure per peer (shared geometry, per-peer material),
//   • a `[HUMAN] CALLSIGN` nameplate so a real player can never be mistaken for
//     the AI backfill,
//   • frame-rate independent position/yaw interpolation (pure maths in
//     `lib/netcode.ts`, so it is unit-tested),
//   • complete disposal: geometries once, materials/textures per peer, and a
//     full teardown on match end.
//
// Nothing here decides damage — `game.ts` owns combat. This class only reports
// collider positions so the local shooter can ray-test peers.

import * as THREE from "three";
import {
  callsignTag,
  interpolatePosition,
  lerpYaw,
  peerAlpha,
  peerTeleported,
  type PeerWire,
  type Vec3Wire,
} from "@/lib/netcode";
import { SoldierRig, idleAnimation, soldierLibrary } from "./soldierRig";

/** Live peer collider, consumed by the local hit test. */
export interface PeerCollider {
  id: string;
  x: number;
  y: number;
  z: number;
  callsign: string;
  alive: boolean;
  downed: boolean;
}

interface PeerVisual {
  id: string;
  group: THREE.Group;
  /** Articulated tactical soldier, geometry and materials shared process-wide. */
  rig: SoldierRig;
  /** Nameplate sprite; `null` in a head-less environment (no canvas). */
  plate: THREE.Sprite | null;
  plateTexture: THREE.CanvasTexture | null;
  plateMaterial: THREE.SpriteMaterial | null;
  callsign: string;
  team: number;
  /** Interpolation target (the latest network sample). */
  target: Vec3Wire;
  targetYaw: number;
  targetPitch: number;
  downed: boolean;
  alive: boolean;
}

/**
 * Team tint. Peers used to be one flat-coloured box each; the tint now selects a
 * uniform variant from the shared soldier library, so `[HUMAN]` silhouettes read
 * consistent with the AI soldiers standing next to them.
 */
/**
 * Canvas factory for the `[HUMAN]` nameplates.
 *
 * Returns `null` when the environment has no DOM (the soak test and the
 * benchmark run in Node), in which case peers are rendered without a nameplate
 * instead of crashing. The shipping default creates a real canvas.
 */
export type NameplateCanvasFactory = (width: number, height: number) => HTMLCanvasElement | null;

function domCanvas(width: number, height: number): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export class PeerRenderer {
  private scene: THREE.Scene;
  private readonly createCanvas: NameplateCanvasFactory;
  private visuals = new Map<string, PeerVisual>();
  private disposed = false;
  /** Last interpolation step, reused to derive a peer's walking speed. */
  private readonly lastPos: Vec3Wire = { x: 0, y: 0, z: 0 };
  /** Reused sample so `update` never allocates per peer (task 3.3). */
  private readonly sampleScratch: Vec3Wire = { x: 0, y: 0, z: 0 };
  /** Cached collider list, refreshed whenever a peer moves or leaves. */
  private colliderCache: PeerCollider[] = [];
  /** Reused animation state, so a 60 Hz update allocates nothing per peer. */
  private readonly animScratch = idleAnimation();

  constructor(scene: THREE.Scene, createCanvas: NameplateCanvasFactory = domCanvas) {
    this.scene = scene;
    this.createCanvas = createCanvas;
  }

  get count(): number {
    return this.visuals.size;
  }

  /** Reconciles the scene with the latest peer list. */
  setPeers(peers: PeerWire[], selfId: string, selfTeam = 0) {
    if (this.disposed) return;
    const seen = new Set<string>();

    for (const peer of peers) {
      if (peer.id === selfId) continue;
      seen.add(peer.id);
      const existing = this.visuals.get(peer.id);
      if (existing) {
        existing.target = { x: peer.x, y: peer.y, z: peer.z };
        existing.targetYaw = peer.yaw;
        existing.targetPitch = peer.pitch;
        existing.alive = peer.alive;
        existing.downed = peer.downed;
        if (existing.callsign !== peer.callsign) {
          existing.callsign = peer.callsign;
          this.paintNameplate(existing, peer.callsign, peer.team === selfTeam);
        }
        continue;
      }
      this.visuals.set(peer.id, this.createVisual(peer, peer.team === selfTeam));
    }

    // Peers that left the room (or died off-screen and were pruned) go away.
    for (const [id, visual] of this.visuals) {
      if (!seen.has(id)) this.removeVisual(id, visual);
    }
    this.refreshColliders();
  }

  private paintNameplate(visual: PeerVisual, callsign: string, friendly: boolean) {
    if (!visual.plateTexture) return;
    const canvas = visual.plateTexture.image as HTMLCanvasElement;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = friendly ? "rgba(24,38,16,0.82)" : "rgba(40,16,16,0.82)";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = friendly ? "#9adf4a" : "#ff6a58";
    ctx.lineWidth = 3;
    ctx.strokeRect(1.5, 1.5, canvas.width - 3, canvas.height - 3);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 26px monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(callsignTag(callsign, true), canvas.width / 2, canvas.height / 2 + 1);
    visual.plateTexture.needsUpdate = true;
  }

  private createVisual(peer: PeerWire, friendly: boolean): PeerVisual {
    // A peer is a real soldier: same rig as the bots, but always carrying the
    // `[HUMAN]` nameplate and a friendly/hostile uniform tint.
    const rig = new SoldierRig(soldierLibrary(), {
      uniform: friendly ? 0 : 1,
      friendly,
    });
    rig.setWeaponClass("ar");
    const group = rig.group;

    // Nameplate: a canvas sprite, always camera facing, `[HUMAN]` prefixed.
    const canvas = this.createCanvas(256, 56);
    let plateTexture: THREE.CanvasTexture | null = null;
    let plateMaterial: THREE.SpriteMaterial | null = null;
    let plate: THREE.Sprite | null = null;
    if (canvas) {
      plateTexture = new THREE.CanvasTexture(canvas);
      plateTexture.minFilter = THREE.LinearFilter;
      plateTexture.generateMipmaps = false;
      plateMaterial = new THREE.SpriteMaterial({
        map: plateTexture,
        transparent: true,
        depthWrite: false,
        depthTest: false,
      });
      plate = new THREE.Sprite(plateMaterial);
      plate.scale.set(2.2, 0.48, 1);
      plate.position.y = 2.25;
      group.add(plate);
    }

    group.position.set(peer.x, peer.y, peer.z);
    group.rotation.y = peer.yaw;
    this.scene.add(group);

    const visual: PeerVisual = {
      id: peer.id,
      group,
      rig,
      plate,
      plateTexture,
      plateMaterial,
      callsign: peer.callsign,
      team: peer.team,
      target: { x: peer.x, y: peer.y, z: peer.z },
      targetYaw: peer.yaw,
      targetPitch: peer.pitch,
      downed: peer.downed,
      alive: peer.alive,
    };
    this.paintNameplate(visual, peer.callsign, friendly);
    return visual;
  }

  private removeVisual(id: string, visual: PeerVisual) {
    this.scene.remove(visual.group);
    visual.rig.dispose();
    visual.plateMaterial?.dispose();
    visual.plateTexture?.dispose();
    visual.group.clear();
    this.visuals.delete(id);
  }

  /**
   * Smooths every peer toward its latest network sample.
   *
   * `alpha` comes from `peerAlpha`, so the smoothing is frame-rate independent;
   * a peer that moved further than `PEER_SNAP_DISTANCE` between samples
   * (respawn, chute deploy) is snapped instead of dragged across the map.
   */
  update(dt: number) {
    if (this.disposed) return;
    const alpha = peerAlpha(dt, 10);
    const sample = this.sampleScratch;
    for (const visual of this.visuals.values()) {
      sample.x = visual.group.position.x;
      sample.y = visual.group.position.y;
      sample.z = visual.group.position.z;
      // One teleport test per peer per frame (it used to run twice).
      const snapped = peerTeleported(sample, visual.target);
      if (snapped) {
        visual.group.position.set(visual.target.x, visual.target.y, visual.target.z);
        visual.group.rotation.y = visual.targetYaw;
      } else {
        const next = interpolatePosition(sample, visual.target, alpha);
        visual.group.position.set(next.x, next.y, next.z);
        visual.group.rotation.y = lerpYaw(visual.group.rotation.y, visual.targetYaw, alpha);
      }
      // The rig owns the pose: speed drives the stride, `downed`/`alive` drive
      // the bleed-out and the collapse, and the network pitch tilts the head.
      const speed = Math.hypot(visual.target.x - this.lastPos.x, visual.target.z - this.lastPos.z) / Math.max(dt, 1e-3);
      this.lastPos.x = visual.target.x;
      this.lastPos.y = visual.target.y;
      this.lastPos.z = visual.target.z;
      const anim = this.animScratch;
      anim.speed = Math.min(12, speed);
      anim.grounded = true;
      anim.crouch = 0;
      anim.aim = Math.max(0, Math.min(1, -visual.targetPitch * 2));
      anim.firing = 0;
      anim.airborne = false;
      anim.downed = visual.downed;
      anim.dead = !visual.alive;
      visual.rig.update(dt, anim);
      visual.group.visible = visual.alive;
    }
    this.refreshColliders();
  }

  /**
   * Colliders for the local hit test (feet position, like the bots).
   *
   * Cached: the array is rebuilt once per frame in `update` (and on peer
   * changes) instead of on every bullet the player fires.
   */
  colliders(): PeerCollider[] {
    return this.colliderCache;
  }

  private refreshColliders(): void {
    const out = this.colliderCache;
    let write = 0;
    for (const visual of this.visuals.values()) {
      if (!visual.alive) continue;
      // Reuse the previous object when the peer is still alive, so a steady
      // peer list produces no garbage at all.
      const existing = out[write];
      if (existing && existing.id === visual.id) {
        existing.x = visual.group.position.x;
        existing.y = visual.group.position.y;
        existing.z = visual.group.position.z;
        existing.callsign = visual.callsign;
        existing.alive = visual.alive;
        existing.downed = visual.downed;
      } else {
        out[write] = {
          id: visual.id,
          x: visual.group.position.x,
          y: visual.group.position.y,
          z: visual.group.position.z,
          callsign: visual.callsign,
          alive: visual.alive,
          downed: visual.downed,
        };
      }
      write += 1;
    }
    out.length = write;
  }

  /** World position of a peer, used for remote muzzle flashes and audio. */
  positionOf(id: string): THREE.Vector3 | null {
    const visual = this.visuals.get(id);
    return visual ? visual.group.position.clone() : null;
  }

  /** Fully removes every peer and releases all GPU resources. */
  dispose() {
    this.disposed = true;
    for (const [id, visual] of this.visuals) this.removeVisual(id, visual);
    this.visuals.clear();
    this.colliderCache = [];
  }
}
