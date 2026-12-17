// ============================================================
// Synthesized audio engine (Web Audio) — no external assets
// ============================================================
import * as THREE from "three";
import { clamp } from "./utils";

interface LoopHandle {
  stop: () => void;
  setParam?: (k: string, v: number) => void;
  /**
   * Sets the loop's 0..1 level with a short equal-power-ish ramp. Used by the
   * dynamic weather scheduler so rain/wind fade instead of clicking.
   */
  setLevel?: (level: number) => void;
}

export class AudioEngine {
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  sfx: GainNode | null = null;
  music: GainNode | null = null;
  noiseBuf: AudioBuffer | null = null;
  private listener = { x: 0, y: 0, z: 0, yaw: 0 };
  volumes = { master: 0.8, sfx: 0.9, music: 0.5 };
  private startedLoops: LoopHandle[] = [];

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.connect(this.ctx.destination);
    this.sfx = this.ctx.createGain();
    this.sfx.connect(this.master);
    this.music = this.ctx.createGain();
    this.music.connect(this.master);
    // white noise buffer (2s)
    const len = this.ctx.sampleRate * 2;
    this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.applyVolumes();
  }

  applyVolumes() {
    if (!this.ctx || !this.master || !this.sfx || !this.music) return;
    this.master.gain.value = this.volumes.master;
    this.sfx.gain.value = this.volumes.sfx;
    this.music.gain.value = this.volumes.music;
  }

  setListener(pos: THREE.Vector3, yaw: number) {
    this.listener.x = pos.x;
    this.listener.y = pos.y;
    this.listener.z = pos.z;
    this.listener.yaw = yaw;
  }

  // returns {gain, pan, cutoff} for a world position
  private spatial(pos?: THREE.Vector3 | { x: number; y: number; z: number }, refDist = 30, maxDist = 320) {
    if (!pos) return { gain: 1, pan: 0, cutoff: 18000 };
    const dx = pos.x - this.listener.x;
    const dy = pos.y - this.listener.y;
    const dz = pos.z - this.listener.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d > maxDist) return null;
    const gain = clamp(refDist / (refDist + d), 0.02, 1);
    // pan by angle relative to listener yaw
    const ang = Math.atan2(dx, dz) - this.listener.yaw;
    const pan = clamp(Math.sin(ang), -1, 1) * 0.75;
    const cutoff = clamp(18000 - d * 45, 900, 18000);
    return { gain, pan, cutoff };
  }

  private chain(vol: number, pan: number, cutoff: number, dest?: AudioNode) {
    const c = this.ctx!;
    const g = c.createGain();
    g.gain.value = vol;
    const p = c.createStereoPanner();
    p.pan.value = pan;
    const f = c.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = cutoff;
    g.connect(f);
    f.connect(p);
    p.connect(dest ?? this.sfx!);
    return g;
  }

  private noise(duration: number, filterFreq: number, filterType: BiquadFilterType, peak: number, decay: number, dest: AudioNode, opts?: { q?: number; sweepTo?: number }) {
    const c = this.ctx!;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf!;
    src.loop = true;
    const f = c.createBiquadFilter();
    f.type = filterType;
    f.frequency.setValueAtTime(filterFreq, c.currentTime);
    if (opts?.sweepTo) f.frequency.exponentialRampToValueAtTime(Math.max(40, opts.sweepTo), c.currentTime + duration);
    f.Q.value = opts?.q ?? 1;
    const g = c.createGain();
    g.gain.setValueAtTime(peak, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + decay);
    src.connect(f);
    f.connect(g);
    g.connect(dest);
    src.start();
    src.stop(c.currentTime + duration + 0.05);
  }

  private tone(freq: number, duration: number, peak: number, dest: AudioNode, type: OscillatorType = "sine", sweepTo?: number) {
    const c = this.ctx!;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, c.currentTime);
    if (sweepTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, sweepTo), c.currentTime + duration);
    const g = c.createGain();
    g.gain.setValueAtTime(peak, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + duration);
    o.connect(g);
    g.connect(dest);
    o.start();
    o.stop(c.currentTime + duration + 0.05);
  }

  // ---------------- SFX ----------------
  gunshot(cls: string, pos?: THREE.Vector3, suppressed = false) {
    if (!this.ctx) return;
    const sp = this.spatial(pos, suppressed ? 14 : 60, suppressed ? 130 : 900);
    if (!sp) return;
    const out = this.chain(sp.gain, sp.pan, sp.cutoff);
    const v = suppressed ? 0.4 : 1;
    switch (cls) {
      case "pistol":
        this.noise(0.09, 2600, "bandpass", 0.5 * v, 0.08, out, { q: 0.7 });
        this.tone(160, 0.07, 0.3 * v, out, "triangle", 60);
        break;
      case "smg":
        this.noise(0.08, 3000, "bandpass", 0.45 * v, 0.07, out, { q: 0.6 });
        this.tone(140, 0.06, 0.28 * v, out, "triangle", 55);
        break;
      case "ar":
      case "lmg":
        this.noise(0.13, 2200, "bandpass", 0.62 * v, 0.11, out, { q: 0.5 });
        this.tone(110, 0.1, 0.42 * v, out, "triangle", 45);
        this.noise(0.3, 500, "lowpass", 0.2 * v, 0.25, out);
        break;
      case "shotgun":
        this.noise(0.22, 1300, "bandpass", 0.8 * v, 0.2, out, { q: 0.4 });
        this.tone(90, 0.16, 0.55 * v, out, "triangle", 38);
        break;
      case "dmr":
        this.noise(0.18, 1800, "bandpass", 0.7 * v, 0.16, out, { q: 0.5 });
        this.tone(100, 0.14, 0.5 * v, out, "triangle", 40);
        this.noise(0.45, 400, "lowpass", 0.25 * v, 0.4, out);
        break;
      case "sniper":
        this.noise(0.3, 1500, "bandpass", 0.85 * v, 0.28, out, { q: 0.4 });
        this.tone(80, 0.24, 0.6 * v, out, "triangle", 32);
        this.noise(0.8, 350, "lowpass", 0.32 * v, 0.7, out);
        break;
      default:
        this.noise(0.1, 2000, "bandpass", 0.5 * v, 0.1, out);
    }
  }

  distantShot(pos: THREE.Vector3) {
    if (!this.ctx) return;
    const sp = this.spatial(pos, 120, 1200);
    if (!sp) return;
    const out = this.chain(sp.gain * 0.6, sp.pan, Math.min(sp.cutoff, 700));
    this.noise(0.35, 300, "lowpass", 0.5, 0.35, out);
    this.tone(70, 0.25, 0.25, out, "triangle", 40);
  }

  reload(stage: 0 | 1 | 2) {
    if (!this.ctx) return;
    const out = this.chain(0.5, 0, 6000);
    if (stage === 0) this.noise(0.06, 1800, "highpass", 0.3, 0.05, out);
    if (stage === 1) this.tone(320, 0.05, 0.22, out, "square", 200);
    if (stage === 2) {
      this.noise(0.05, 2400, "highpass", 0.35, 0.04, out);
      this.tone(440, 0.05, 0.18, out, "square", 300);
    }
  }

  footstep(surface: "grass" | "hard" | "water", vol = 1) {
    if (!this.ctx) return;
    const out = this.chain(0.22 * vol, 0, 4000);
    if (surface === "grass") this.noise(0.07, 500, "lowpass", 0.4, 0.07, out);
    else if (surface === "water") this.noise(0.12, 900, "bandpass", 0.4, 0.11, out, { q: 0.6 });
    else this.noise(0.05, 1400, "bandpass", 0.35, 0.05, out, { q: 0.8 });
  }

  botFootstep(pos: THREE.Vector3) {
    if (!this.ctx) return;
    const sp = this.spatial(pos, 6, 40);
    if (!sp) return;
    const out = this.chain(sp.gain * 0.5, sp.pan, 2500);
    this.noise(0.06, 700, "lowpass", 0.4, 0.06, out);
  }

  hitmarker(headshot: boolean, kill: boolean) {
    if (!this.ctx) return;
    const out = this.chain(0.55, 0, 12000);
    if (kill) {
      this.tone(880, 0.09, 0.35, out, "square", 660);
      this.tone(1320, 0.14, 0.3, out, "sine", 990);
    } else if (headshot) this.tone(1150, 0.07, 0.4, out, "square", 900);
    else this.tone(700, 0.05, 0.3, out, "square", 550);
  }

  hurt() {
    if (!this.ctx) return;
    const out = this.chain(0.5, 0, 3000);
    this.noise(0.12, 350, "lowpass", 0.6, 0.12, out);
    this.tone(90, 0.15, 0.4, out, "sawtooth", 55);
  }

  armorCrack() {
    if (!this.ctx) return;
    const out = this.chain(0.55, 0, 8000);
    this.noise(0.1, 3200, "highpass", 0.5, 0.1, out);
    this.tone(520, 0.08, 0.25, out, "square", 300);
  }

  pickup() {
    if (!this.ctx) return;
    const out = this.chain(0.4, 0, 9000);
    this.tone(520, 0.07, 0.25, out, "sine", 780);
  }

  equip() {
    if (!this.ctx) return;
    const out = this.chain(0.45, 0, 7000);
    this.noise(0.07, 1500, "bandpass", 0.4, 0.07, out, { q: 1 });
  }

  heal() {
    if (!this.ctx) return;
    const out = this.chain(0.4, 0, 6000);
    this.tone(440, 0.3, 0.18, out, "sine", 660);
  }

  plate() {
    if (!this.ctx) return;
    const out = this.chain(0.45, 0, 8000);
    this.noise(0.09, 2200, "bandpass", 0.45, 0.09, out, { q: 1.5 });
  }

  zoneWarn() {
    if (!this.ctx) return;
    const out = this.chain(0.5, 0, 9000);
    this.tone(620, 0.16, 0.3, out, "square");
    setTimeout(() => this.ctx && this.tone(620, 0.16, 0.3, out, "square"), 260);
  }

  contractDone() {
    if (!this.ctx) return;
    const out = this.chain(0.5, 0, 9000);
    this.tone(523, 0.1, 0.28, out, "sine");
    setTimeout(() => this.ctx && this.tone(784, 0.14, 0.28, out, "sine"), 110);
    setTimeout(() => this.ctx && this.tone(1046, 0.2, 0.28, out, "sine"), 240);
  }

  explosion(pos?: THREE.Vector3) {
    if (!this.ctx) return;
    const sp = this.spatial(pos, 90, 700);
    if (!sp) return;
    const out = this.chain(sp.gain, sp.pan, Math.min(sp.cutoff, 2500));
    this.noise(0.6, 900, "lowpass", 1.0, 0.55, out, { sweepTo: 120 });
    this.tone(60, 0.5, 0.8, out, "triangle", 28);
    this.noise(0.15, 3000, "highpass", 0.4, 0.12, out);
  }

  chuteOpen() {
    if (!this.ctx) return;
    const out = this.chain(0.6, 0, 5000);
    this.noise(0.4, 900, "bandpass", 0.7, 0.4, out, { q: 0.5, sweepTo: 300 });
  }

  jumpPlane() {
    if (!this.ctx) return;
    const out = this.chain(0.6, 0, 5000);
    this.noise(0.8, 2000, "bandpass", 0.5, 0.8, out, { q: 0.4, sweepTo: 600 });
  }

  uiClick() {
    if (!this.ctx) return;
    const out = this.chain(0.35, 0, 10000);
    this.tone(900, 0.04, 0.22, out, "square", 700);
  }

  stinger(win: boolean) {
    if (!this.ctx) return;
    const out = this.chain(0.6, 0, 12000, this.music!);
    if (win) {
      [392, 523, 659, 784].forEach((f, i) =>
        setTimeout(() => this.ctx && this.tone(f, 0.5, 0.3, out, "triangle"), i * 160)
      );
    } else {
      [330, 262, 196].forEach((f, i) =>
        setTimeout(() => this.ctx && this.tone(f, 0.6, 0.3, out, "triangle"), i * 220)
      );
    }
  }

  // ---------------- loops ----------------
  startWind(intensity = 0.5): LoopHandle | null {
    if (!this.ctx) return null;
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf!;
    src.loop = true;
    const f = c.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = 300 + intensity * 250;
    const g = c.createGain();
    const base = 0.06 + intensity * 0.08;
    g.gain.value = 0;
    g.gain.linearRampToValueAtTime(base, c.currentTime + 2);
    src.connect(f); f.connect(g); g.connect(this.sfx!);
    src.start();
    const h: LoopHandle = {
      stop: () => { try { g.gain.linearRampToValueAtTime(0, c.currentTime + 1); src.stop(c.currentTime + 1.2); } catch { /* noop */ } },
      // `setTargetAtTime` is exponential and click-free; a direct `.value`
      // assignment is what produces the classic audio pop.
      setParam: (k, v) => { if (k === "gain") g.gain.setTargetAtTime(Math.max(0, v), c.currentTime, 0.25); },
      setLevel: (level) => {
        const l = clamp(Number.isFinite(level) ? level : 0, 0, 1);
        g.gain.setTargetAtTime(base * (0.25 + 0.75 * l), c.currentTime, 0.25);
      },
    };
    this.startedLoops.push(h);
    return h;
  }

  startRain(): LoopHandle | null {
    if (!this.ctx) return null;
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf!;
    src.loop = true;
    const f = c.createBiquadFilter();
    f.type = "highpass";
    f.frequency.value = 1400;
    const g = c.createGain();
    g.gain.value = 0;
    g.gain.linearRampToValueAtTime(0.05, c.currentTime + 3);
    src.connect(f); f.connect(g); g.connect(this.sfx!);
    src.start();
    const h: LoopHandle = {
      stop: () => {
        try { g.gain.linearRampToValueAtTime(0, c.currentTime + 1); src.stop(c.currentTime + 1.2); } catch { /* noop */ }
      },
      setParam: (k, v) => { if (k === "gain") g.gain.setTargetAtTime(Math.max(0, v), c.currentTime, 0.3); },
      setLevel: (level) => {
        const l = clamp(Number.isFinite(level) ? level : 0, 0, 1);
        g.gain.setTargetAtTime(0.055 * l, c.currentTime, 0.3);
      },
    };
    this.startedLoops.push(h);
    return h;
  }

  startEngine(): LoopHandle | null {
    if (!this.ctx) return null;
    const c = this.ctx;
    const o = c.createOscillator();
    o.type = "sawtooth";
    o.frequency.value = 55;
    const o2 = c.createOscillator();
    o2.type = "square";
    o2.frequency.value = 28;
    const f = c.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = 300;
    const g = c.createGain();
    g.gain.value = 0;
    g.gain.linearRampToValueAtTime(0.12, c.currentTime + 0.4);
    o.connect(f); o2.connect(f); f.connect(g); g.connect(this.sfx!);
    o.start(); o2.start();
    const h: LoopHandle = {
      stop: () => {
        try {
          g.gain.linearRampToValueAtTime(0, c.currentTime + 0.3);
          o.stop(c.currentTime + 0.4); o2.stop(c.currentTime + 0.4);
        } catch { /* noop */ }
      },
      setParam: (k, v) => { if (k === "rpm") { o.frequency.value = 55 + v * 90; o2.frequency.value = 28 + v * 45; } },
    };
    this.startedLoops.push(h);
    return h;
  }

  startPlaneLoop(): LoopHandle | null {
    if (!this.ctx) return null;
    const c = this.ctx;
    const o = c.createOscillator();
    o.type = "sawtooth";
    o.frequency.value = 70;
    const f = c.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = 220;
    const g = c.createGain();
    g.gain.value = 0;
    g.gain.linearRampToValueAtTime(0.1, c.currentTime + 1.5);
    const lfo = c.createOscillator();
    lfo.frequency.value = 11;
    const lg = c.createGain();
    lg.gain.value = 8;
    lfo.connect(lg); lg.connect(o.frequency);
    o.connect(f); f.connect(g); g.connect(this.sfx!);
    o.start(); lfo.start();
    const h: LoopHandle = {
      stop: () => {
        try {
          g.gain.linearRampToValueAtTime(0, c.currentTime + 1);
          o.stop(c.currentTime + 1.2); lfo.stop(c.currentTime + 1.2);
        } catch { /* noop */ }
      },
    };
    this.startedLoops.push(h);
    return h;
  }

  thunder() {
    if (!this.ctx) return;
    const out = this.chain(0.5, (Math.random() - 0.5) * 1.2, 500);
    this.noise(2.2, 180, "lowpass", 0.9, 2.0, out);
    this.tone(48, 1.6, 0.5, out, "triangle", 26);
  }

  stopAllLoops() {
    for (const h of this.startedLoops) h.stop();
    this.startedLoops = [];
  }
}

export const audio = new AudioEngine();
