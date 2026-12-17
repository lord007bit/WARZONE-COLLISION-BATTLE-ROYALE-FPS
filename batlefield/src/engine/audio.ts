// ============================================================
// Layered Procedural Web Audio Engine (Zero External Assets)
// Spatial panning, distance low-pass, bunker/outdoor reverb,
// punchy multi-layer gunshots, foley, vehicles, jets & ambience
// ============================================================
import * as THREE from "three";
import { clamp } from "./math";
import { WeaponClass } from "./types";

export interface LoopHandle {
  stop: () => void;
  set: (key: string, val: number) => void;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfx: GainNode | null = null;
  private music: GainNode | null = null;
  private reverbSend: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private pinkBuf: AudioBuffer | null = null;
  private listener = { x: 0, y: 0, z: 0, yaw: 0 };
  private indoor = false;
  private loops = new Set<LoopHandle>();
  private lastShotTime = 0;
  volumes = { master: 0.8, sfx: 0.9, music: 0.35 };

  ensure() {
    if (typeof window === "undefined") return;
    if (this.ctx) {
      if (this.ctx.state === "suspended") this.ctx.resume().catch(() => undefined);
      return;
    }
    const AC =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    try {
      const c = new AC();
      this.ctx = c;
      const comp = c.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.knee.value = 18;
      comp.ratio.value = 4;
      comp.attack.value = 0.003;
      comp.release.value = 0.14;
      comp.connect(c.destination);

      this.master = c.createGain();
      this.master.connect(comp);
      this.sfx = c.createGain();
      this.sfx.connect(this.master);
      this.music = c.createGain();
      this.music.connect(this.master);

      // Noise buffers (white + warm pink-ish)
      const len = c.sampleRate * 2;
      this.noiseBuf = c.createBuffer(1, len, c.sampleRate);
      const w = this.noiseBuf.getChannelData(0);
      this.pinkBuf = c.createBuffer(1, len, c.sampleRate);
      const p = this.pinkBuf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < len; i++) {
        const r = Math.random() * 2 - 1;
        w[i] = r;
        b0 = 0.997 * b0 + r * 0.029;
        b1 = 0.985 * b1 + r * 0.032;
        b2 = 0.950 * b2 + r * 0.048;
        p[i] = clamp((b0 + b1 + b2 + r * 0.18) * 1.9, -1, 1);
      }

      // Lightweight algorithmic impulse response for tactical echo/tail
      const irLen = Math.floor(c.sampleRate * 0.9);
      const ir = c.createBuffer(2, irLen, c.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = ir.getChannelData(ch);
        for (let i = 0; i < irLen; i++) {
          const t = i / irLen;
          d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 2.8) * 0.5;
        }
      }
      const conv = c.createConvolver();
      conv.buffer = ir;
      const revFilter = c.createBiquadFilter();
      revFilter.type = "lowpass";
      revFilter.frequency.value = 2600;
      this.reverbSend = c.createGain();
      this.reverbSend.gain.value = 0.16;
      this.reverbSend.connect(conv);
      conv.connect(revFilter);
      revFilter.connect(this.sfx);

      this.applyVolumes();
    } catch {
      this.ctx = null;
    }
  }

  applyVolumes() {
    if (!this.master || !this.sfx || !this.music) return;
    this.master.gain.value = clamp(this.volumes.master, 0, 1);
    this.sfx.gain.value = clamp(this.volumes.sfx, 0, 1);
    this.music.gain.value = clamp(this.volumes.music, 0, 1);
  }

  setListener(pos: THREE.Vector3, yaw: number, indoor = false) {
    this.listener.x = pos.x;
    this.listener.y = pos.y;
    this.listener.z = pos.z;
    this.listener.yaw = yaw;
    if (this.indoor !== indoor) {
      this.indoor = indoor;
      if (this.reverbSend && this.ctx) {
        this.reverbSend.gain.setTargetAtTime(indoor ? 0.42 : 0.14, this.ctx.currentTime, 0.2);
      }
    }
  }

  private spatial(pos?: { x: number; y: number; z: number }, ref = 28, max = 380) {
    if (!pos) return { gain: 1, pan: 0, cutoff: 19000, dist: 0 };
    const dx = pos.x - this.listener.x;
    const dy = pos.y - this.listener.y;
    const dz = pos.z - this.listener.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist > max) return null;
    const gain = clamp((ref / (ref + dist)) * (1 - dist / (max * 1.15)), 0.015, 1);
    // Listener forward is (-sin(yaw), -cos(yaw)), right is (cos(yaw), -sin(yaw))
    const rx = Math.cos(this.listener.yaw);
    const rz = -Math.sin(this.listener.yaw);
    const horiz = Math.hypot(dx, dz) || 1;
    const pan = clamp(((dx * rx + dz * rz) / horiz) * 0.85, -0.9, 0.9);
    const cutoff = clamp(18000 * Math.exp(-dist / 170), 650, 18000);
    return { gain, pan, cutoff, dist };
  }

  private bus(vol: number, pan: number, cutoff: number, wet = 0, dest?: AudioNode): GainNode {
    const c = this.ctx!;
    const g = c.createGain();
    g.gain.value = vol;
    const f = c.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = cutoff;
    const p = c.createStereoPanner();
    p.pan.value = pan;
    g.connect(f);
    f.connect(p);
    p.connect(dest ?? this.sfx!);
    if (wet > 0 && this.reverbSend) {
      const wg = c.createGain();
      wg.gain.value = wet;
      f.connect(wg);
      wg.connect(this.reverbSend);
    }
    return g;
  }

  private noise(
    dur: number,
    freq: number,
    type: BiquadFilterType,
    peak: number,
    dest: AudioNode,
    opts?: { q?: number; sweep?: number; pink?: boolean; delay?: number }
  ) {
    const c = this.ctx!;
    const t0 = c.currentTime + (opts?.delay ?? 0);
    const src = c.createBufferSource();
    src.buffer = opts?.pink ? this.pinkBuf! : this.noiseBuf!;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(Math.max(30, freq), t0);
    if (opts?.sweep) f.frequency.exponentialRampToValueAtTime(Math.max(30, opts.sweep), t0 + dur);
    f.Q.value = opts?.q ?? 0.8;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(peak, t0 + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
    src.connect(f);
    f.connect(g);
    g.connect(dest);
    src.start(t0, Math.random() * 0.8, dur + 0.03);
  }

  private tone(
    freq: number,
    dur: number,
    peak: number,
    dest: AudioNode,
    type: OscillatorType = "sine",
    sweep?: number,
    delay = 0
  ) {
    const c = this.ctx!;
    const t0 = c.currentTime + delay;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(Math.max(20, freq), t0);
    if (sweep) o.frequency.exponentialRampToValueAtTime(Math.max(20, sweep), t0 + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(peak, t0);
    g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
    o.connect(g);
    g.connect(dest);
    o.start(t0);
    o.stop(t0 + dur + 0.02);
  }

  // ---------------- Weapons ----------------
  gunshot(cls: WeaponClass, pos?: THREE.Vector3, suppressed = false) {
    if (!this.ctx || !this.noiseBuf) return;
    const now = this.ctx.currentTime;
    if (pos && now - this.lastShotTime < 0.028) return; // throttle distant spam
    if (pos) this.lastShotTime = now;

    const sp = this.spatial(pos, suppressed ? 14 : 52, suppressed ? 120 : 680);
    if (!sp) return;
    const pitchJit = 0.94 + Math.random() * 0.12;
    const out = this.bus(sp.gain * (pos ? 0.85 : 0.92), sp.pan, sp.cutoff, suppressed ? 0.12 : 0.55);

    if (suppressed) {
      this.noise(0.075, 1900 * pitchJit, "bandpass", 0.42, out, { q: 1.1, sweep: 620 });
      this.tone(190 * pitchJit, 0.055, 0.25, out, "triangle", 55);
      this.noise(0.025, 4200, "highpass", 0.18, out); // bolt click
      return;
    }

    switch (cls) {
      case "pistol":
        this.noise(0.09, 2800 * pitchJit, "bandpass", 0.65, out, { q: 0.65, sweep: 900 });
        this.tone(175 * pitchJit, 0.08, 0.45, out, "triangle", 48);
        this.noise(0.22, 700, "lowpass", 0.22, out, { pink: true });
        break;
      case "smg":
        this.noise(0.075, 3100 * pitchJit, "bandpass", 0.55, out, { q: 0.7, sweep: 1100 });
        this.tone(155 * pitchJit, 0.065, 0.36, out, "triangle", 52);
        this.noise(0.18, 850, "lowpass", 0.18, out, { pink: true });
        break;
      case "ar":
        this.noise(0.04, 4200 * pitchJit, "highpass", 0.42, out); // supersonic snap
        this.noise(0.13, 1950 * pitchJit, "bandpass", 0.72, out, { q: 0.5, sweep: 520 });
        this.tone(128 * pitchJit, 0.11, 0.58, out, "triangle", 38);
        this.noise(0.34, 620, "lowpass", 0.32, out, { pink: true, sweep: 180 });
        break;
      case "lmg":
        this.noise(0.045, 3400 * pitchJit, "highpass", 0.45, out);
        this.noise(0.15, 1600 * pitchJit, "bandpass", 0.78, out, { q: 0.45, sweep: 420 });
        this.tone(105 * pitchJit, 0.13, 0.65, out, "sawtooth", 34);
        this.noise(0.38, 520, "lowpass", 0.35, out, { pink: true });
        break;
      case "shotgun":
        this.noise(0.24, 1250 * pitchJit, "bandpass", 0.95, out, { q: 0.38, sweep: 260 });
        this.noise(0.06, 3600, "highpass", 0.45, out);
        this.tone(95, 0.2, 0.82, out, "triangle", 30);
        this.noise(0.5, 420, "lowpass", 0.42, out, { pink: true });
        break;
      case "dmr":
        this.noise(0.05, 4500 * pitchJit, "highpass", 0.52, out);
        this.noise(0.18, 1750 * pitchJit, "bandpass", 0.8, out, { q: 0.48, sweep: 380 });
        this.tone(112, 0.16, 0.68, out, "triangle", 34);
        this.noise(0.48, 500, "lowpass", 0.35, out, { pink: true });
        break;
      case "sniper":
        this.noise(0.06, 4800, "highpass", 0.68, out);
        this.noise(0.28, 1450 * pitchJit, "bandpass", 1.0, out, { q: 0.4, sweep: 220 });
        this.tone(86, 0.28, 0.9, out, "triangle", 25);
        this.noise(0.85, 420, "lowpass", 0.5, out, { pink: true, sweep: 110 });
        break;
    }
    if (!pos) {
      // Subtle metallic bolt clink
      this.tone(2400 * pitchJit, 0.025, 0.06, out, "square", 1400, 0.015);
    }
  }

  whizBy() {
    if (!this.ctx) return;
    const out = this.bus(0.4, (Math.random() - 0.5) * 1.4, 9000);
    this.noise(0.11, 3800, "bandpass", 0.45, out, { q: 3.5, sweep: 900 });
    this.tone(1600, 0.08, 0.1, out, "sine", 420);
  }

  dryFire() {
    if (!this.ctx) return;
    const out = this.bus(0.45, 0, 8000);
    this.tone(1200, 0.02, 0.25, out, "square", 500);
  }

  pumpOrBolt(kind: "pump" | "bolt") {
    if (!this.ctx) return;
    const out = this.bus(0.42, 0.1, 7000);
    if (kind === "pump") {
      this.noise(0.07, 1700, "bandpass", 0.45, out, { q: 1.8, sweep: 900 });
      this.noise(0.07, 1200, "bandpass", 0.5, out, { q: 1.6, sweep: 2200, delay: 0.13 });
    } else {
      this.tone(680, 0.04, 0.18, out, "square", 920);
      this.noise(0.08, 2400, "bandpass", 0.35, out, { q: 2, delay: 0.08 });
      this.tone(860, 0.04, 0.18, out, "square", 520, 0.2);
    }
  }

  reload(stage: 0 | 1 | 2) {
    if (!this.ctx) return;
    const out = this.bus(0.48, 0.05, 8000);
    if (stage === 0) {
      this.noise(0.06, 1900, "bandpass", 0.38, out, { q: 1.4, sweep: 1100 });
      this.tone(420, 0.04, 0.15, out, "triangle", 220);
    } else if (stage === 1) {
      this.noise(0.07, 1400, "bandpass", 0.45, out, { q: 1.2, sweep: 2600 });
      this.tone(280, 0.05, 0.22, out, "square", 520, 0.03);
    } else {
      this.noise(0.06, 2800, "highpass", 0.4, out);
      this.tone(620, 0.04, 0.2, out, "square", 380, 0.04);
    }
  }

  hitmarker(kind: "body" | "armor" | "crack" | "head" | "down" | "kill") {
    if (!this.ctx) return;
    const out = this.bus(0.55, 0, 14000);
    if (kind === "body") {
      this.noise(0.035, 2200, "bandpass", 0.45, out, { q: 2 });
      this.tone(760, 0.04, 0.2, out, "triangle", 480);
    } else if (kind === "armor") {
      this.tone(1100, 0.045, 0.26, out, "triangle", 880);
      this.noise(0.04, 3800, "bandpass", 0.35, out, { q: 2.5 });
    } else if (kind === "crack") {
      this.noise(0.18, 4200, "highpass", 0.65, out);
      this.tone(1450, 0.09, 0.3, out, "sawtooth", 520);
      this.tone(2100, 0.07, 0.22, out, "triangle", 900, 0.04);
    } else if (kind === "head") {
      this.tone(1480, 0.08, 0.38, out, "triangle", 1950);
      this.noise(0.05, 3600, "highpass", 0.4, out);
    } else if (kind === "down") {
      this.tone(540, 0.12, 0.35, out, "triangle", 360);
      this.tone(920, 0.14, 0.3, out, "sine", 1180, 0.05);
    } else {
      this.tone(660, 0.1, 0.34, out, "triangle", 880);
      this.tone(1320, 0.18, 0.34, out, "sine", 1560, 0.05);
      this.noise(0.06, 3000, "bandpass", 0.3, out);
    }
  }

  hurt(armorHit = false) {
    if (!this.ctx) return;
    const out = this.bus(0.55, 0, 4500);
    this.noise(0.14, armorHit ? 1400 : 380, "lowpass", 0.65, out, { pink: true });
    this.tone(armorHit ? 220 : 95, 0.14, 0.45, out, "triangle", 48);
  }

  footstep(surface: "grass" | "hard" | "sand" | "water" | "metal" | "wood", vol = 1, pos?: THREE.Vector3) {
    if (!this.ctx) return;
    const sp = this.spatial(pos, 7, 44);
    if (!sp) return;
    const out = this.bus(0.24 * vol * sp.gain, sp.pan, Math.min(sp.cutoff, 5000));
    const j = 0.88 + Math.random() * 0.24;
    if (surface === "grass") this.noise(0.075, 620 * j, "bandpass", 0.42, out, { q: 0.7, pink: true });
    else if (surface === "sand") this.noise(0.09, 1200 * j, "bandpass", 0.36, out, { q: 0.9 });
    else if (surface === "water") this.noise(0.15, 1050 * j, "bandpass", 0.5, out, { q: 0.7, sweep: 520 });
    else if (surface === "metal") {
      this.tone(360 * j, 0.06, 0.24, out, "triangle", 190);
      this.noise(0.045, 2400 * j, "bandpass", 0.35, out, { q: 2 });
    } else if (surface === "wood") {
      this.tone(160 * j, 0.055, 0.3, out, "triangle", 80);
    } else {
      this.noise(0.05, 1550 * j, "bandpass", 0.4, out, { q: 1.0 });
      this.tone(115 * j, 0.04, 0.18, out, "sine", 60);
    }
  }

  slide() {
    if (!this.ctx) return;
    const out = this.bus(0.32, 0, 3200);
    this.noise(0.34, 900, "bandpass", 0.45, out, { q: 0.6, sweep: 320, pink: true });
  }

  pickup(cash = false) {
    if (!this.ctx) return;
    const out = this.bus(0.38, 0, 11000);
    if (cash) {
      this.tone(980, 0.07, 0.22, out, "sine", 1320);
      this.tone(1480, 0.11, 0.2, out, "sine", 1760, 0.05);
    } else {
      this.tone(520, 0.06, 0.22, out, "triangle", 760);
    }
  }

  crateOpen(legendary = false) {
    if (!this.ctx) return;
    const out = this.bus(0.5, 0, 10000);
    this.noise(0.08, 1800, "bandpass", 0.45, out, { q: 1.2 });
    this.tone(legendary ? 523 : 392, 0.18, 0.25, out, "triangle", legendary ? 784 : 523, 0.05);
    if (legendary) this.tone(1046, 0.32, 0.26, out, "sine", 1046, 0.14);
  }

  equip() {
    if (!this.ctx) return;
    const out = this.bus(0.34, 0, 6500);
    this.noise(0.07, 1500, "bandpass", 0.38, out, { q: 1.2, sweep: 2200 });
  }

  plate() {
    if (!this.ctx) return;
    const out = this.bus(0.45, 0, 8000);
    this.noise(0.14, 1800, "bandpass", 0.4, out, { q: 1.2, sweep: 900 });
    this.tone(320, 0.07, 0.24, out, "triangle", 480, 0.1);
  }

  heal() {
    if (!this.ctx) return;
    const out = this.bus(0.4, 0, 7000);
    this.noise(0.18, 2800, "highpass", 0.2, out);
    this.tone(440, 0.25, 0.2, out, "sine", 660, 0.05);
  }

  explosion(pos?: THREE.Vector3, scale = 1) {
    if (!this.ctx) return;
    const sp = this.spatial(pos, 75 * scale, 800);
    if (!sp) return;
    const out = this.bus(sp.gain * clamp(scale, 0.5, 1.3), sp.pan, Math.min(sp.cutoff, 3800), 0.7);
    this.noise(0.85, 1100, "lowpass", 1.0, out, { sweep: 90, pink: true });
    this.noise(0.18, 3200, "bandpass", 0.55, out, { q: 0.5, sweep: 400 });
    this.tone(68, 0.65, 0.9, out, "triangle", 24);
  }

  smokeHiss(pos: THREE.Vector3) {
    if (!this.ctx) return;
    const sp = this.spatial(pos, 18, 120);
    if (!sp) return;
    const out = this.bus(sp.gain * 0.45, sp.pan, sp.cutoff);
    this.noise(1.4, 2800, "bandpass", 0.45, out, { q: 0.8, sweep: 1200 });
  }

  jetFlyover() {
    if (!this.ctx) return;
    const out = this.bus(0.65, 0, 4000);
    this.noise(1.9, 320, "bandpass", 0.75, out, { q: 0.9, sweep: 1600, pink: true });
    this.noise(1.4, 1500, "bandpass", 0.55, out, { q: 0.9, sweep: 240, pink: true, delay: 0.7 });
  }

  chuteOpen() {
    if (!this.ctx) return;
    const out = this.bus(0.55, 0, 5000);
    this.noise(0.42, 1100, "bandpass", 0.75, out, { q: 0.5, sweep: 280, pink: true });
  }

  horn(pos?: THREE.Vector3) {
    if (!this.ctx) return;
    const sp = this.spatial(pos, 25, 220);
    if (!sp) return;
    const out = this.bus(sp.gain * 0.35, sp.pan, 2800);
    this.tone(370, 0.28, 0.3, out, "sawtooth");
    this.tone(466, 0.28, 0.26, out, "sawtooth");
  }

  ping() {
    if (!this.ctx) return;
    const out = this.bus(0.32, 0, 12000);
    this.tone(1180, 0.08, 0.22, out, "sine", 1480);
  }

  uavSweep() {
    if (!this.ctx) return;
    const out = this.bus(0.35, 0, 10000);
    this.tone(880, 0.35, 0.18, out, "sine", 1320);
  }

  zoneWarn() {
    if (!this.ctx) return;
    const out = this.bus(0.42, 0, 8000);
    this.tone(520, 0.14, 0.24, out, "triangle", 480);
    this.tone(520, 0.18, 0.24, out, "triangle", 460, 0.22);
  }

  contract(done: boolean) {
    if (!this.ctx) return;
    const out = this.bus(0.45, 0, 10000);
    const notes = done ? [523, 659, 784, 1046] : [440, 587];
    notes.forEach((f, i) => this.tone(f, 0.18, 0.24, out, "triangle", f, i * 0.09));
  }

  thunder() {
    if (!this.ctx) return;
    const out = this.bus(0.55, (Math.random() - 0.5) * 1.3, 700, 0.5);
    this.noise(2.4, 240, "lowpass", 0.9, out, { pink: true, sweep: 60 });
    this.tone(48, 1.5, 0.45, out, "triangle", 24);
  }

  uiClick(pitch = 1) {
    if (!this.ctx) return;
    const out = this.bus(0.25, 0, 11000);
    this.tone(920 * pitch, 0.032, 0.2, out, "triangle", 640 * pitch);
  }

  stinger(win: boolean) {
    if (!this.ctx || !this.music) return;
    const out = this.bus(0.7, 0, 10000, 0.4, this.music);
    const seq = win ? [261.6, 329.6, 392, 523.2, 659.2] : [220, 196, 164.8, 130.8];
    seq.forEach((f, i) => this.tone(f, 0.7, 0.28, out, "triangle", f, i * 0.16));
  }

  // ---------------- Continuous Loops ----------------
  startWind(): LoopHandle | null {
    if (!this.ctx || !this.pinkBuf) return null;
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.pinkBuf;
    src.loop = true;
    const f = c.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = 340;
    f.Q.value = 0.7;
    const g = c.createGain();
    g.gain.value = 0.04;
    src.connect(f); f.connect(g); g.connect(this.sfx!);
    src.start();
    const h: LoopHandle = {
      stop: () => {
        this.loops.delete(h);
        try { g.gain.setTargetAtTime(0, c.currentTime, 0.15); src.stop(c.currentTime + 0.6); } catch { /* noop */ }
      },
      set: (k, v) => {
        if (k === "gain") g.gain.setTargetAtTime(clamp(v, 0, 0.55), c.currentTime, 0.08);
        if (k === "freq") f.frequency.setTargetAtTime(clamp(v, 150, 2200), c.currentTime, 0.08);
      },
    };
    this.loops.add(h);
    return h;
  }

  startRain(): LoopHandle | null {
    if (!this.ctx || !this.noiseBuf) return null;
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = c.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = 2200;
    f.Q.value = 0.4;
    const g = c.createGain();
    g.gain.value = 0.0;
    g.gain.setTargetAtTime(0.08, c.currentTime, 0.8);
    src.connect(f); f.connect(g); g.connect(this.sfx!);
    src.start();
    const h: LoopHandle = {
      stop: () => {
        this.loops.delete(h);
        try { g.gain.setTargetAtTime(0, c.currentTime, 0.3); src.stop(c.currentTime + 1.0); } catch { /* noop */ }
      },
      set: (k, v) => {
        if (k === "gain") g.gain.setTargetAtTime(clamp(v, 0, 0.2), c.currentTime, 0.2);
      },
    };
    this.loops.add(h);
    return h;
  }

  startEngine(): LoopHandle | null {
    if (!this.ctx) return null;
    const c = this.ctx;
    const o1 = c.createOscillator();
    const o2 = c.createOscillator();
    o1.type = "sawtooth";
    o2.type = "triangle";
    o1.frequency.value = 48;
    o2.frequency.value = 96;
    const f = c.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = 280;
    const g = c.createGain();
    g.gain.value = 0.001;
    g.gain.setTargetAtTime(0.14, c.currentTime, 0.15);
    o1.connect(f); o2.connect(f); f.connect(g); g.connect(this.sfx!);
    o1.start(); o2.start();
    const h: LoopHandle = {
      stop: () => {
        this.loops.delete(h);
        try {
          g.gain.setTargetAtTime(0, c.currentTime, 0.1);
          o1.stop(c.currentTime + 0.35);
          o2.stop(c.currentTime + 0.35);
        } catch { /* noop */ }
      },
      set: (k, v) => {
        if (k === "rpm") {
          const r = clamp(v, 0, 1.5);
          o1.frequency.setTargetAtTime(46 + r * 92, c.currentTime, 0.06);
          o2.frequency.setTargetAtTime(92 + r * 184, c.currentTime, 0.06);
          f.frequency.setTargetAtTime(240 + r * 520, c.currentTime, 0.06);
          g.gain.setTargetAtTime(0.1 + r * 0.09, c.currentTime, 0.06);
        }
      },
    };
    this.loops.add(h);
    return h;
  }

  startPlane(): LoopHandle | null {
    if (!this.ctx || !this.pinkBuf) return null;
    const c = this.ctx;
    const o = c.createOscillator();
    o.type = "sawtooth";
    o.frequency.value = 62;
    const lfo = c.createOscillator();
    lfo.frequency.value = 9;
    const lg = c.createGain();
    lg.gain.value = 5;
    lfo.connect(lg); lg.connect(o.frequency);
    const f = c.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = 210;
    const g = c.createGain();
    g.gain.value = 0.001;
    g.gain.setTargetAtTime(0.13, c.currentTime, 0.4);
    o.connect(f); f.connect(g); g.connect(this.sfx!);
    o.start(); lfo.start();
    const h: LoopHandle = {
      stop: () => {
        this.loops.delete(h);
        try {
          g.gain.setTargetAtTime(0, c.currentTime, 0.25);
          o.stop(c.currentTime + 0.9);
          lfo.stop(c.currentTime + 0.9);
        } catch { /* noop */ }
      },
      set: () => undefined,
    };
    this.loops.add(h);
    return h;
  }

  stopAllLoops() {
    for (const h of Array.from(this.loops)) h.stop();
    this.loops.clear();
  }
}

export const audio = new AudioEngine();
