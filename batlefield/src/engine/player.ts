// ============================================================
// PLAYER — Responsive FPS Controller (Sprint, Slide, Mantle,
// Crouch, Parachute, Recoil Patterns, Fire Modes, Inventory)
// ============================================================
import * as THREE from "three";
import {
  AttachSlot,
  Caliber,
  FireMode,
  LoadoutConfig,
  LootSpec,
  WeaponInstance,
} from "./types";
import {
  AMMO_CAP,
  ATTACHMENTS,
  CALIBER_NAMES,
  ComputedWeaponStats,
  WEAPONS,
  computeWeaponStats,
  createWeaponInstance,
} from "./weapons";
import { World } from "./world";
import { surfaceAt, terrainHeight } from "./terrain";
import { clamp, damp, lerp } from "./math";

export interface InputState {
  keys: Set<string>;
  justPressed: Set<string>;
  lmb: boolean;
  rmb: boolean;
  lookDX: number;
  lookDY: number;
  wheel: number;
}

export interface PlayerCallbacks {
  onFire: (origin: THREE.Vector3, dir: THREE.Vector3, w: WeaponInstance, stats: ComputedWeaponStats) => void;
  onDryFire: () => void;
  onReloadStage: (stage: 0 | 1 | 2) => void;
  onActionCycle: (kind: "pump" | "bolt") => void;
  onEquip: () => void;
  onThrow: (kind: "frag" | "smoke", origin: THREE.Vector3, dir: THREE.Vector3) => void;
  onFootstep: (surf: "grass" | "hard" | "sand" | "water" | "metal" | "wood", vol: number) => void;
  onSlide: () => void;
  onHealDone: (kind: "plate" | "bandage" | "medkit") => void;
  onFallDamage: (dmg: number) => void;
  onInspect: () => void;
  onRedeployChute: () => void;
}

const EYE_STAND = 1.65;
const EYE_CROUCH = 1.06;
const EYE_SLIDE = 0.82;
const EYE_DOWN = 0.58;

export class Player {
  pos = new THREE.Vector3(0, 240, 0);
  vel = new THREE.Vector3();
  yaw = 0;
  pitch = 0;
  recoilP = 0;
  recoilY = 0;
  private shotIndex = 0;
  private burstLeft = 0;
  private burstTimer = 0;

  grounded = false;
  crouched = false;
  sprinting = false;
  sliding = false;
  private slideT = 0;
  private slideCooldown = 0;
  private slideDir = new THREE.Vector2();
  eyeH = EYE_STAND;
  landDip = 0;
  private stepAcc = 0;
  private regenDelay = 0;

  hp = 100;
  maxHp = 100;
  armor = 100;
  maxArmor = 150;
  plates = 2;
  maxPlates = 6;
  bandages = 1;
  medkits = 0;
  frags = 1;
  smokes = 1;
  gasMask = 0; // 0..100
  hasSelfRevive = false;
  hasUav = false;
  hasAirstrike = false;
  cash = 500;
  perk = "tempered";

  weapons: (WeaponInstance | null)[] = [null, null, null];
  slot = 2;
  backpackAttachments: string[] = [];
  reserve: Record<Caliber, number> = { "9mm": 60, "556": 0, "762": 0, "12g": 0, "338": 0 };

  fireCooldown = 0;
  reloadTimer = 0;
  reloadTotal = 1;
  private reloadMidPlayed = false;
  switchTimer = 0;
  healKind: "" | "plate" | "bandage" | "medkit" = "";
  healTimer = 0;
  healTotal = 1;
  adsAmt = 0;
  holdingBreath = false;
  spreadBloom = 0;
  private swayPhase = 0;

  chute: "off" | "freefall" | "chute" = "off";
  inVehicle = false;
  downed = false;
  bleedout = 0;
  selfReviveT = 0;
  dead = false;

  // Match telemetry
  kills = 0;
  headshots = 0;
  downs = 0;
  damageDealt = 0;
  shotsFired = 0;
  shotsHit = 0;
  contractsDone = 0;
  revives = 0;
  distanceM = 0;
  private lastDistPos = new THREE.Vector3();

  get weapon(): WeaponInstance | null {
    return this.weapons[this.slot];
  }

  get weaponDef() {
    return this.weapon ? WEAPONS[this.weapon.defId] : null;
  }

  get weaponStats(): ComputedWeaponStats | null {
    const w = this.weapon;
    return w ? computeWeaponStats(w.defId, w.attachments, w.rarity) : null;
  }

  get eyePos(): THREE.Vector3 {
    return new THREE.Vector3(this.pos.x, this.pos.y + this.eyeH - this.landDip, this.pos.z);
  }

  reset(loadout: LoadoutConfig | null, dropWithLoadout: boolean) {
    this.vel.set(0, 0, 0);
    this.recoilP = 0;
    this.recoilY = 0;
    this.shotIndex = 0;
    this.burstLeft = 0;
    this.hp = 100;
    this.armor = 100;
    this.plates = 2;
    this.bandages = 1;
    this.medkits = 0;
    this.frags = 1;
    this.smokes = 1;
    this.gasMask = 0;
    this.hasSelfRevive = false;
    this.hasUav = false;
    this.hasAirstrike = false;
    this.cash = 500;
    this.perk = loadout?.perk ?? "tempered";
    this.backpackAttachments = [];
    this.reserve = { "9mm": 75, "556": 0, "762": 0, "12g": 0, "338": 0 };
    this.weapons = [null, null, createWeaponInstance("x16", "common", {}, "carbon")];
    this.slot = 2;

    if (dropWithLoadout && loadout) {
      this.applyLoadout(loadout);
    }

    this.fireCooldown = 0;
    this.reloadTimer = 0;
    this.switchTimer = 0;
    this.healKind = "";
    this.healTimer = 0;
    this.adsAmt = 0;
    this.spreadBloom = 0;
    this.crouched = false;
    this.sprinting = false;
    this.sliding = false;
    this.inVehicle = false;
    this.downed = false;
    this.bleedout = 0;
    this.selfReviveT = 0;
    this.dead = false;
    this.chute = "off";
    this.kills = 0;
    this.headshots = 0;
    this.downs = 0;
    this.damageDealt = 0;
    this.shotsFired = 0;
    this.shotsHit = 0;
    this.contractsDone = 0;
    this.revives = 0;
    this.distanceM = 0;
    this.regenDelay = 0;
  }

  applyLoadout(lo: LoadoutConfig) {
    const p = createWeaponInstance(lo.primary.defId, "epic", lo.primary.attachments, lo.primary.camo);
    const s = createWeaponInstance(lo.secondary.defId, "rare", lo.secondary.attachments, lo.secondary.camo);
    this.weapons[0] = p;
    this.weapons[1] = s;
    this.slot = 0;
    this.perk = lo.perk;
    const pDef = WEAPONS[p.defId];
    const sDef = WEAPONS[s.defId];
    this.reserve[pDef.caliber] = Math.min(AMMO_CAP[pDef.caliber], Math.max(this.reserve[pDef.caliber], pDef.magSize * 4));
    this.reserve[sDef.caliber] = Math.min(AMMO_CAP[sDef.caliber], Math.max(this.reserve[sDef.caliber], sDef.magSize * 4));
    this.frags = Math.max(this.frags, 2);
    this.smokes = Math.max(this.smokes, 2);
    this.reloadTimer = 0;
    this.switchTimer = 0.25;
  }

  giveLoot(spec: LootSpec): { ok: boolean; msg: string; dropped?: LootSpec } {
    switch (spec.kind) {
      case "cash": {
        const mult = this.perk === "scavenger" ? 1.4 : 1;
        const amt = Math.round((spec.amount ?? 400) * mult);
        this.cash += amt;
        return { ok: true, msg: `+$${amt.toLocaleString()}` };
      }
      case "ammo": {
        const cal = spec.caliber!;
        if (this.reserve[cal] >= AMMO_CAP[cal]) return { ok: false, msg: "AMMO FULL" };
        const add = Math.min(AMMO_CAP[cal] - this.reserve[cal], spec.amount ?? 30);
        this.reserve[cal] += add;
        return { ok: true, msg: `+${add} ${CALIBER_NAMES[cal]}` };
      }
      case "plate":
        if (this.plates >= this.maxPlates) return { ok: false, msg: "PLATES FULL" };
        this.plates++;
        return { ok: true, msg: "+1 ARMOR PLATE" };
      case "bandage":
        if (this.bandages >= 6) return { ok: false, msg: "STIMS FULL" };
        this.bandages++;
        return { ok: true, msg: "+1 TACTICAL STIM" };
      case "medkit":
        if (this.medkits >= 3) return { ok: false, msg: "MEDKITS FULL" };
        this.medkits++;
        return { ok: true, msg: "+1 TRAUMA MEDKIT" };
      case "frag":
        if (this.frags >= 4) return { ok: false, msg: "FRAGS FULL" };
        this.frags++;
        return { ok: true, msg: "+1 FRAG GRENADE" };
      case "smoke":
        if (this.smokes >= 4) return { ok: false, msg: "SMOKES FULL" };
        this.smokes++;
        return { ok: true, msg: "+1 SMOKE GRENADE" };
      case "gasmask":
        if (this.gasMask >= 95) return { ok: false, msg: "GAS MASK FULL" };
        this.gasMask = 100;
        return { ok: true, msg: "EQUIPPED GAS MASK" };
      case "selfrevive":
        if (this.hasSelfRevive) return { ok: false, msg: "ALREADY CARRYING SELF-REVIVE" };
        this.hasSelfRevive = true;
        return { ok: true, msg: "EQUIPPED SELF-REVIVE" };
      case "attachment": {
        const id = spec.attachmentId!;
        const att = ATTACHMENTS[id];
        if (!att) return { ok: false, msg: "" };
        const w = this.weapon;
        if (w && !w.attachments[att.slot]) {
          w.attachments[att.slot] = id;
          return { ok: true, msg: `ATTACHED ${att.shortName}` };
        }
        if (this.backpackAttachments.length < 6) {
          this.backpackAttachments.push(id);
          return { ok: true, msg: `STOWED ${att.shortName} [TAB]` };
        }
        return { ok: false, msg: "BACKPACK FULL" };
      }
      case "weapon": {
        const w = spec.weapon!;
        const def = WEAPONS[w.defId];
        const target =
          def.cls === "pistol" ? 2 :
          !this.weapons[0] ? 0 :
          !this.weapons[1] ? 1 :
          this.slot === 2 ? 0 : this.slot;
        const prev = this.weapons[target];
        this.weapons[target] = w;
        this.slot = target;
        this.reloadTimer = 0;
        this.burstLeft = 0;
        this.switchTimer = 0.22;
        this.reserve[def.caliber] = Math.min(AMMO_CAP[def.caliber], this.reserve[def.caliber] + def.magSize);
        return {
          ok: true,
          msg: prev ? `SWAPPED FOR ${def.name}` : `EQUIPPED ${def.name}`,
          dropped: prev ? { kind: "weapon", weapon: prev } : undefined,
        };
      }
    }
  }

  attachFromBackpack(bpIndex: number, slotIdx = this.slot): boolean {
    const id = this.backpackAttachments[bpIndex];
    const w = this.weapons[slotIdx];
    if (!id || !w) return false;
    const att = ATTACHMENTS[id];
    if (!att) return false;
    const prev = w.attachments[att.slot];
    w.attachments[att.slot] = id;
    this.backpackAttachments.splice(bpIndex, 1);
    if (prev) this.backpackAttachments.push(prev);
    const st = computeWeaponStats(w.defId, w.attachments, w.rarity);
    if (w.magAmmo > st.magSize) {
      const extra = w.magAmmo - st.magSize;
      w.magAmmo = st.magSize;
      const cal = WEAPONS[w.defId].caliber;
      this.reserve[cal] = Math.min(AMMO_CAP[cal], this.reserve[cal] + extra);
    }
    return true;
  }

  detachToBackpack(slotIdx: number, attSlot: AttachSlot): string | null {
    const w = this.weapons[slotIdx];
    if (!w || !w.attachments[attSlot]) return null;
    const id = w.attachments[attSlot]!;
    delete w.attachments[attSlot];
    if (this.backpackAttachments.length < 6) {
      this.backpackAttachments.push(id);
      return null; // stowed
    }
    return id; // caller drops on ground
  }

  startHeal(kind: "plate" | "bandage" | "medkit"): boolean {
    if (this.healKind || this.downed || this.dead || this.inVehicle || this.chute !== "off") return false;
    if (kind === "plate" && (this.plates <= 0 || this.armor >= this.maxArmor)) return false;
    if (kind === "bandage" && (this.bandages <= 0 || this.hp >= this.maxHp)) return false;
    if (kind === "medkit" && (this.medkits <= 0 || this.hp >= this.maxHp)) return false;
    this.reloadTimer = 0;
    this.healKind = kind;
    const plateMult = this.perk === "tempered" ? 0.75 : 1;
    const medMult = this.perk === "quickfix" ? 0.72 : 1;
    this.healTotal = kind === "plate" ? 1.45 * plateMult : kind === "bandage" ? 1.8 * medMult : 3.2 * medMult;
    this.healTimer = this.healTotal;
    return true;
  }

  applyDamage(dmg: number, bypassArmor = false): { armorHit: boolean; broke: boolean; died: boolean } {
    if (this.dead) return { armorHit: false, broke: false, died: false };
    this.regenDelay = 5.5;
    let rem = dmg;
    let armorHit = false;
    let broke = false;
    if (!bypassArmor && this.armor > 0 && !this.downed) {
      armorHit = true;
      const abs = Math.min(this.armor, rem);
      this.armor -= abs;
      rem -= abs;
      if (this.armor <= 0.05) {
        this.armor = 0;
        broke = true;
      }
    }
    this.hp -= rem;
    if (this.healKind && !bypassArmor) {
      // Only interrupt medkit on heavy hit, let plating stay snappy
      if (this.healKind === "medkit") { this.healKind = ""; this.healTimer = 0; }
    }
    return { armorHit, broke, died: this.hp <= 0 };
  }

  selectSlot(idx: number, onEquip?: () => void) {
    if (idx < 0 || idx > 2 || !this.weapons[idx] || idx === this.slot) return;
    this.slot = idx;
    this.reloadTimer = 0;
    this.burstLeft = 0;
    this.healKind = "";
    this.switchTimer = 0.22;
    onEquip?.();
  }

  cycleFireMode(): FireMode | null {
    const w = this.weapon;
    const def = this.weaponDef;
    if (!w || !def || def.fireModes.length < 2) return null;
    const cur = w.fireMode ?? def.fireModes[0];
    const next = def.fireModes[(def.fireModes.indexOf(cur) + 1) % def.fireModes.length];
    w.fireMode = next;
    return next;
  }

  update(dt: number, input: InputState, world: World, cb: PlayerCallbacks, canControl: boolean, autoSprint: boolean) {
    if (this.dead) return;
    this.swayPhase += dt;

    // Look (mouse + optional arrow keys fallback)
    if (canControl) {
      const sens = 0.0022;
      this.yaw -= input.lookDX * sens;
      this.pitch -= input.lookDY * sens;
      const keyTurn = 2.1 * dt * (this.adsAmt > 0.5 ? 0.45 : 1);
      if (input.keys.has("ArrowLeft")) this.yaw += keyTurn;
      if (input.keys.has("ArrowRight")) this.yaw -= keyTurn;
      if (input.keys.has("ArrowUp")) this.pitch += keyTurn * 0.7;
      if (input.keys.has("ArrowDown")) this.pitch -= keyTurn * 0.7;
      this.pitch = clamp(this.pitch, -1.48, 1.48);
    }

    // Smooth recoil recovery
    this.recoilP = damp(this.recoilP, 0, 9.5, dt);
    this.recoilY = damp(this.recoilY, 0, 9.5, dt);
    this.spreadBloom = damp(this.spreadBloom, 0, 4.5, dt);
    if (this.landDip > 0) this.landDip = damp(this.landDip, 0, 11, dt);
    if (this.switchTimer > 0) this.switchTimer = Math.max(0, this.switchTimer - dt);
    if (this.fireCooldown > 0) this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    if (this.slideCooldown > 0) this.slideCooldown = Math.max(0, this.slideCooldown - dt);

    // Subtle out-of-combat health regeneration (Warzone-style, stops at 100)
    if (!this.downed && this.hp < this.maxHp) {
      this.regenDelay -= dt;
      if (this.regenDelay <= 0) {
        this.hp = Math.min(this.maxHp, this.hp + dt * 9);
      }
    }

    if (this.chute !== "off" || this.inVehicle) {
      this.adsAmt = damp(this.adsAmt, 0, 14, dt);
      return;
    }

    // Downed self-revive & bleedout
    if (this.downed) {
      this.adsAmt = 0;
      this.sprinting = false;
      this.sliding = false;
      if (canControl && this.hasSelfRevive && input.keys.has("KeyF")) {
        this.selfReviveT += dt;
        if (this.selfReviveT >= 4.0) {
          this.hasSelfRevive = false;
          this.downed = false;
          this.selfReviveT = 0;
          this.hp = 60;
          cb.onHealDone("medkit");
        }
      } else {
        this.selfReviveT = Math.max(0, this.selfReviveT - dt * 2);
        this.bleedout -= dt;
      }
    }

    const w = this.weapon;
    const def = this.weaponDef;
    const stats = this.weaponStats;

    // Weapon switching
    if (canControl && !this.downed) {
      if (input.justPressed.has("Digit1")) this.selectSlot(0, cb.onEquip);
      if (input.justPressed.has("Digit2")) this.selectSlot(1, cb.onEquip);
      if (input.justPressed.has("Digit3")) this.selectSlot(2, cb.onEquip);
      if (input.wheel !== 0) {
        const avail = [0, 1, 2].filter((i) => this.weapons[i]);
        if (avail.length > 1) {
          const cur = avail.indexOf(this.slot);
          const next = avail[(cur + (input.wheel > 0 ? 1 : avail.length - 1)) % avail.length];
          this.selectSlot(next, cb.onEquip);
        }
      }
      if (input.justPressed.has("KeyB")) {
        if (this.cycleFireMode()) cb.onEquip();
      }
      if (input.justPressed.has("KeyJ")) cb.onInspect();
    }

    // ADS
    const wantAds = canControl && input.rmb && !!stats && !this.downed && this.reloadTimer <= 0 && !this.healKind;
    const adsRate = stats ? 2.6 / stats.adsTime : 12;
    this.adsAmt = damp(this.adsAmt, wantAds ? 1 : 0, adsRate, dt);
    this.holdingBreath = wantAds && this.adsAmt > 0.7 && (input.keys.has("ShiftLeft") || input.keys.has("ShiftRight"));

    // Reload
    if (this.reloadTimer > 0 && w && def && stats) {
      this.reloadTimer -= dt;
      if (!this.reloadMidPlayed && this.reloadTimer < this.reloadTotal * 0.5) {
        this.reloadMidPlayed = true;
        cb.onReloadStage(1);
      }
      if (this.reloadTimer <= 0) {
        const need = stats.magSize - w.magAmmo;
        const take = Math.min(need, this.reserve[def.caliber]);
        w.magAmmo += take;
        this.reserve[def.caliber] -= take;
        cb.onReloadStage(2);
      }
    }
    if (canControl && !this.downed && input.justPressed.has("KeyR") && w && def && stats && this.reloadTimer <= 0) {
      if (w.magAmmo < stats.magSize && this.reserve[def.caliber] > 0) {
        this.healKind = "";
        this.reloadTotal = stats.reloadTime;
        this.reloadTimer = this.reloadTotal;
        this.reloadMidPlayed = false;
        cb.onReloadStage(0);
      }
    }

    // Heals & plating
    if (canControl && !this.downed) {
      if (input.justPressed.has("Digit4")) this.startHeal("plate");
      if (input.justPressed.has("Digit5")) this.startHeal("bandage");
      if (input.justPressed.has("Digit6")) this.startHeal("medkit");
    }
    if (this.healKind) {
      this.healTimer -= dt;
      if (this.healTimer <= 0) {
        const done = this.healKind;
        if (done === "plate" && this.plates > 0) {
          this.plates--;
          this.armor = Math.min(this.maxArmor, this.armor + (this.perk === "tempered" ? 75 : 50));
        } else if (done === "bandage" && this.bandages > 0) {
          this.bandages--;
          this.hp = Math.min(this.maxHp, this.hp + 38);
        } else if (done === "medkit" && this.medkits > 0) {
          this.medkits--;
          this.hp = this.maxHp;
        }
        this.healKind = "";
        cb.onHealDone(done);
      }
    }

    // Throwables
    if (canControl && !this.downed) {
      if (input.justPressed.has("KeyG") && this.frags > 0) {
        this.frags--;
        const dir = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(this.pitch, this.yaw, 0, "YXZ"));
        cb.onThrow("frag", this.eyePos, dir);
      }
      if (input.justPressed.has("KeyQ") && this.smokes > 0) {
        this.smokes--;
        const dir = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(this.pitch, this.yaw, 0, "YXZ"));
        cb.onThrow("smoke", this.eyePos, dir);
      }
    }

    // Firing (auto / 3-round burst / semi)
    if (canControl && !this.downed && w && def && stats && this.reloadTimer <= 0 && this.switchTimer <= 0) {
      const mode = w.fireMode ?? def.fireModes[0];
      if (mode === "burst" && input.justPressed.has("__lmb") && this.burstLeft <= 0 && this.fireCooldown <= 0) {
        this.burstLeft = 3;
        this.burstTimer = 0;
      }
      let trigger = false;
      if (mode === "auto") trigger = input.lmb && this.fireCooldown <= 0;
      else if (mode === "semi") trigger = input.justPressed.has("__lmb") && this.fireCooldown <= 0;
      else if (this.burstLeft > 0) {
        this.burstTimer -= dt;
        if (this.burstTimer <= 0) {
          trigger = true;
          this.burstLeft--;
          this.burstTimer = 60 / (stats.rpm * 1.15);
          if (this.burstLeft === 0) this.fireCooldown = 0.2;
        }
      }

      if (!input.lmb && this.burstLeft === 0) this.shotIndex = 0;

      if (trigger) {
        if (this.healKind) this.healKind = ""; // firing cancels heal
        if (w.magAmmo <= 0) {
          this.burstLeft = 0;
          if (this.reserve[def.caliber] > 0) {
            this.reloadTotal = stats.reloadTime;
            this.reloadTimer = this.reloadTotal;
            this.reloadMidPlayed = false;
            cb.onReloadStage(0);
          } else if (input.justPressed.has("__lmb")) {
            cb.onDryFire();
          }
        } else {
          w.magAmmo--;
          this.shotsFired++;
          if (mode !== "burst") this.fireCooldown = 60 / stats.rpm;
          this.sprinting = false;

          // Aim direction + spread
          const moveSpd = Math.hypot(this.vel.x, this.vel.z);
          const moveSpread = clamp(moveSpd / 6.5, 0, 1) * (1 - this.adsAmt * 0.7) * 1.1;
          const airSpread = this.grounded ? 0 : 2.2 * (1 - this.adsAmt * 0.5);
          const spreadDeg =
            lerp(stats.spreadHip, stats.spreadAds, this.adsAmt) * (1 + this.spreadBloom * 0.9) +
            moveSpread + airSpread;
          const sr = (spreadDeg * Math.PI) / 180;
          const dir = new THREE.Vector3(0, 0, -1).applyEuler(
            new THREE.Euler(this.pitch + this.recoilP, this.yaw + this.recoilY, 0, "YXZ")
          );
          if (def.pellets === 1 && sr > 0.0001) {
            const a = Math.random() * Math.PI * 2;
            const r = Math.sqrt(Math.random()) * sr;
            dir.x += Math.cos(a) * r;
            dir.y += Math.sin(a) * r;
            dir.normalize();
          }
          cb.onFire(this.eyePos, dir, w, stats);

          // Recoil pattern kick
          const crouchM = this.crouched ? stats.crouchRecoilMult : 1;
          const adsM = 1 - this.adsAmt * 0.25;
          const pat = def.recoilPattern[this.shotIndex % def.recoilPattern.length];
          this.shotIndex++;
          const kickV = ((stats.recoilV * Math.PI) / 180) * crouchM * adsM;
          const kickH = ((stats.recoilH * Math.PI) / 180) * crouchM * adsM * (pat + (Math.random() - 0.5) * 0.85);
          this.recoilP += kickV * 0.65;
          this.pitch = clamp(this.pitch + kickV * 0.35, -1.48, 1.48);
          this.recoilY += kickH * 0.7;
          this.yaw += kickH * 0.3;
          this.spreadBloom = Math.min(1.2, this.spreadBloom + 0.14);

          if (def.action && w.magAmmo > 0) {
            const act = def.action;
            setTimeout(() => cb.onActionCycle(act), act === "pump" ? 180 : 240);
          }
        }
      }
    }

    // ---------------- Movement ----------------
    const fwd = canControl ? (input.keys.has("KeyW") ? 1 : 0) - (input.keys.has("KeyS") ? 1 : 0) : 0;
    const str = canControl ? (input.keys.has("KeyD") ? 1 : 0) - (input.keys.has("KeyA") ? 1 : 0) : 0;
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    const wishX = -sin * fwd + cos * str;
    const wishZ = -cos * fwd - sin * str;
    const wishLen = Math.hypot(wishX, wishZ);

    const shiftHeld = input.keys.has("ShiftLeft") || input.keys.has("ShiftRight") || autoSprint;
    const wantCrouch = canControl && (input.keys.has("KeyC") || input.keys.has("ControlLeft"));

    // Trigger tactical slide when pressing C while sprinting!
    if (
      canControl && this.grounded && this.sprinting && !this.sliding &&
      this.slideCooldown <= 0 && (input.justPressed.has("KeyC") || input.justPressed.has("ControlLeft"))
    ) {
      this.sliding = true;
      this.slideT = 0.52;
      this.slideCooldown = this.perk === "doubletime" ? 0.65 : 1.05;
      this.slideDir.set(wishLen > 0 ? wishX / wishLen : -sin, wishLen > 0 ? wishZ / wishLen : -cos);
      cb.onSlide();
    }

    if (this.sliding) {
      this.slideT -= dt;
      const sp = lerp(4.2, 10.6, clamp(this.slideT / 0.52, 0, 1));
      this.vel.x = this.slideDir.x * sp;
      this.vel.z = this.slideDir.y * sp;
      this.crouched = true;
      this.sprinting = false;
      if (this.slideT <= 0 || (canControl && input.justPressed.has("Space"))) {
        this.sliding = false; // slide-cancel!
      }
    } else {
      this.crouched = this.downed || wantCrouch;
      this.sprinting =
        canControl && !this.downed && !this.crouched && fwd > 0 && shiftHeld &&
        this.adsAmt < 0.25 && !input.lmb && this.healKind !== "medkit";

      const sprintBonus = this.perk === "doubletime" ? 1.1 : 1.0;
      let speed = this.downed ? 1.4 : this.crouched ? 2.9 : this.sprinting ? 7.6 * sprintBonus : 5.0;
      if (stats) speed *= stats.moveMult;
      if (this.adsAmt > 0.35) speed *= lerp(1, 0.56, this.adsAmt);
      if (this.healKind) speed *= this.healKind === "plate" ? 0.78 : 0.55;
      const surf = surfaceAt(this.pos.x, this.pos.z);
      if (surf === "water") speed *= 0.6;

      const tx = wishLen > 0 ? (wishX / wishLen) * speed : 0;
      const tz = wishLen > 0 ? (wishZ / wishLen) * speed : 0;
      const rate = this.grounded ? 13 : 3.2;
      this.vel.x = damp(this.vel.x, tx, rate, dt);
      this.vel.z = damp(this.vel.z, tz, rate, dt);
    }

    // Jump + Mantle/Vault + Mid-air parachute re-deploy!
    const jumpPressed = canControl && input.justPressed.has("Space") && !this.downed;
    if (jumpPressed && this.grounded) {
      this.vel.y = 7.1;
      this.grounded = false;
    } else if (jumpPressed && !this.grounded) {
      const agl = this.pos.y - terrainHeight(this.pos.x, this.pos.z);
      if (agl > 15 && this.vel.y < -2) {
        cb.onRedeployChute();
        return;
      }
    }

    this.vel.y -= 20.5 * dt;

    const targetEye = this.downed ? EYE_DOWN : this.sliding ? EYE_SLIDE : this.crouched ? EYE_CROUCH : EYE_STAND;
    this.eyeH = damp(this.eyeH, targetEye, 14, dt);
    const bodyH = this.crouched ? 1.2 : 1.76;

    this.lastDistPos.copy(this.pos);
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    const bumped = world.resolveHorizontal(this.pos, 0.38, bodyH, 0.65);

    // Mantle over waist-high cover (sandbags, fences, crates, barriers up to 1.45m)
    if (bumped && jumpPressed && fwd > 0) {
      const ahead = world.groundHeight(this.pos.x - sin * 0.9, this.pos.z - cos * 0.9, this.pos.y, 1.55);
      if (ahead.y > this.pos.y + 0.5 && ahead.y <= this.pos.y + 1.5) {
        this.pos.y = ahead.y + 0.08;
        this.pos.x -= sin * 0.55;
        this.pos.z -= cos * 0.55;
        this.vel.y = 2.2;
      }
    }

    const wasGrounded = this.grounded;
    this.pos.y += this.vel.y * dt;
    const gh = world.groundHeight(this.pos.x, this.pos.z, this.pos.y + 0.15, 0.72);
    // Stick smoothly to downward ramps/stairs
    const snapDown = wasGrounded && this.vel.y <= 0 ? 0.55 : 0.04;
    if (this.pos.y <= gh.y + snapDown && this.vel.y <= 0) {
      if (!wasGrounded && this.vel.y < -15.5) {
        cb.onFallDamage(Math.round((-this.vel.y - 15) * 6.5));
        this.landDip = 0.28;
      } else if (!wasGrounded && this.vel.y < -5.5) {
        this.landDip = 0.12;
      }
      this.pos.y = gh.y;
      this.vel.y = 0;
      this.grounded = true;
    } else {
      this.grounded = false;
    }

    // Ceiling bump
    if (this.vel.y > 0) {
      const ceil = world.ceilingHeight(this.pos.x, this.pos.z, this.pos.y, bodyH);
      if (this.pos.y + bodyH > ceil) {
        this.pos.y = ceil - bodyH;
        this.vel.y = 0;
      }
    }

    // Track distance & footsteps
    this.distanceM += Math.hypot(this.pos.x - this.lastDistPos.x, this.pos.z - this.lastDistPos.z);
    const hSpd = Math.hypot(this.vel.x, this.vel.z);
    if (this.grounded && !this.sliding && hSpd > 1.2) {
      this.stepAcc += hSpd * dt;
      const stride = this.sprinting ? 2.55 : this.crouched ? 1.85 : 2.15;
      if (this.stepAcc >= stride) {
        this.stepAcc = 0;
        const s =
          gh.surface === "metal" ? "metal" :
          gh.surface === "wood" ? "wood" :
          gh.surface === "concrete" ? "hard" :
          surfaceAt(this.pos.x, this.pos.z);
        cb.onFootstep(s, this.sprinting ? 1.15 : this.crouched ? 0.45 : 0.8);
      }
    }
  }
}
