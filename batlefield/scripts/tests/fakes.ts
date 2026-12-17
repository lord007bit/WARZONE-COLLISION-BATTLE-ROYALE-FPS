// ============================================================
// FAKES — head-less stand-ins for the browser surfaces the engine touches
// ============================================================
//
// The audio engine talks to the Web Audio API through the narrow structural
// interfaces declared in `src/game/audio.ts`, so a test can hand it a context
// that records what happened instead of making sound. That is what makes the
// mixing claims (buses → master → limiter → destination, click-free ramps, no
// surviving loops) testable in Node.
//
// Nothing here is shipped: it only exists for `npm test` / `npm run test:soak`.

import type {
  AudioBufferLike,
  AudioContextLike,
  AudioNodeLike,
  AudioParamLike,
  BiquadNodeLike,
  BufferSourceLike,
  CompressorNodeLike,
  ConvolverNodeLike,
  GainNodeLike,
  OscillatorNodeLike,
  PannerNodeLike,
} from "../../src/game/audio";

export type ParamEventKind = "set" | "linear" | "exponential" | "target" | "cancel";

export interface ParamEvent {
  kind: ParamEventKind;
  value: number;
  time: number;
}

/** Records every automation call so the suite can prove ramps were used. */
export class FakeParam implements AudioParamLike {
  value = 0;
  readonly events: ParamEvent[] = [];

  private record(kind: ParamEventKind, value: number, time: number): void {
    this.value = value;
    this.events.push({ kind, value, time });
  }

  setValueAtTime(value: number, startTime: number): void {
    this.record("set", value, startTime);
  }

  linearRampToValueAtTime(value: number, endTime: number): void {
    this.record("linear", value, endTime);
  }

  exponentialRampToValueAtTime(value: number, endTime: number): void {
    this.record("exponential", value, endTime);
  }

  setTargetAtTime(value: number, startTime: number): void {
    this.record("target", value, startTime);
  }

  cancelScheduledValues(startTime: number): void {
    this.events.push({ kind: "cancel", value: this.value, time: startTime });
  }

  /** Events of one kind (helper for assertions). */
  ofKind(kind: ParamEventKind): ParamEvent[] {
    return this.events.filter((e) => e.kind === kind);
  }
}

/** A node that remembers what it was connected to. */
export class FakeNode implements AudioNodeLike {
  readonly kind: string;
  readonly targets: (AudioNodeLike | AudioParamLike)[] = [];
  disconnects = 0;

  constructor(kind: string) {
    this.kind = kind;
  }

  connect(destination: AudioNodeLike | AudioParamLike): void {
    this.targets.push(destination);
  }

  disconnect(): void {
    this.disconnects += 1;
    this.targets.length = 0;
  }

  /** Broadest helper: did this node reach `node` through any chain? */
  reaches(node: object, seen = new Set<object>()): boolean {
    if (this.targets.includes(node as AudioNodeLike)) return true;
    if (seen.has(this)) return false;
    seen.add(this);
    for (const target of this.targets) {
      if (target instanceof FakeNode && target.reaches(node, seen)) return true;
    }
    return false;
  }
}

export class FakeGain extends FakeNode implements GainNodeLike {
  gain = new FakeParam();
  constructor() {
    super("gain");
  }
}

export class FakeBiquad extends FakeNode implements BiquadNodeLike {
  type: BiquadFilterType = "lowpass";
  frequency = new FakeParam();
  Q = new FakeParam();
  gain = new FakeParam();
  constructor() {
    super("biquad");
  }
}

export class FakePanner extends FakeNode implements PannerNodeLike {
  pan = new FakeParam();
  constructor() {
    super("panner");
  }
}

export class FakeSource extends FakeNode implements BufferSourceLike {
  buffer: AudioBufferLike | null = null;
  loop = false;
  started: number[] = [];
  stopped: number[] = [];
  constructor() {
    super("buffer-source");
  }

  start(when = 0): void {
    this.started.push(when);
  }

  stop(when = 0): void {
    this.stopped.push(when);
  }

  get isStopped(): boolean {
    return this.stopped.length > 0;
  }
}

export class FakeOscillator extends FakeNode implements OscillatorNodeLike {
  type: OscillatorType = "sine";
  frequency = new FakeParam();
  started: number[] = [];
  stopped: number[] = [];
  constructor() {
    super("oscillator");
  }

  start(when = 0): void {
    this.started.push(when);
  }

  stop(when = 0): void {
    this.stopped.push(when);
  }

  get isStopped(): boolean {
    return this.stopped.length > 0;
  }
}

export class FakeConvolver extends FakeNode implements ConvolverNodeLike {
  buffer: AudioBufferLike | null = null;
  normalize = false;
  constructor() {
    super("convolver");
  }
}

export class FakeCompressor extends FakeNode implements CompressorNodeLike {
  threshold = new FakeParam();
  knee = new FakeParam();
  ratio = new FakeParam();
  attack = new FakeParam();
  release = new FakeParam();
  reduction = 0;
  constructor() {
    super("compressor");
  }
}

export class FakeBuffer implements AudioBufferLike {
  private readonly channels: Float32Array[];
  constructor(
    readonly numberOfChannels: number,
    readonly length: number,
    readonly sampleRate: number,
  ) {
    this.channels = Array.from({ length: Math.max(1, numberOfChannels) }, () => new Float32Array(length));
  }

  get duration(): number {
    return this.length / this.sampleRate;
  }

  getChannelData(channel: number): Float32Array {
    return this.channels[channel % this.channels.length];
  }
}

/**
 * A recording `AudioContext`.
 *
 * `currentTime` only moves when a test calls `advance()`, so scheduling
 * assertions are deterministic.
 */
export class FakeAudioContext implements AudioContextLike {
  time = 0;
  state: AudioContextState = "running";
  readonly sampleRate = 48_000;
  readonly destination = new FakeNode("destination");
  readonly gains: FakeGain[] = [];
  readonly sources: FakeSource[] = [];
  readonly oscillators: FakeOscillator[] = [];
  readonly panners: FakePanner[] = [];
  readonly biquads: FakeBiquad[] = [];
  readonly convolvers: FakeConvolver[] = [];
  readonly compressors: FakeCompressor[] = [];
  readonly buffers: FakeBuffer[] = [];
  resumeCalls = 0;

  get currentTime(): number {
    return this.time;
  }

  advance(seconds: number): void {
    this.time += seconds;
  }

  createGain(): GainNodeLike {
    const node = new FakeGain();
    this.gains.push(node);
    return node;
  }

  createBiquadFilter(): BiquadNodeLike {
    const node = new FakeBiquad();
    this.biquads.push(node);
    return node;
  }

  createStereoPanner(): PannerNodeLike {
    const node = new FakePanner();
    this.panners.push(node);
    return node;
  }

  createBufferSource(): BufferSourceLike {
    const node = new FakeSource();
    this.sources.push(node);
    return node;
  }

  createOscillator(): OscillatorNodeLike {
    const node = new FakeOscillator();
    this.oscillators.push(node);
    return node;
  }

  createBuffer(channels: number, length: number, sampleRate: number): AudioBufferLike {
    const buffer = new FakeBuffer(channels, length, sampleRate);
    this.buffers.push(buffer);
    return buffer;
  }

  createConvolver(): ConvolverNodeLike {
    const node = new FakeConvolver();
    this.convolvers.push(node);
    return node;
  }

  createDynamicsCompressor(): CompressorNodeLike {
    const node = new FakeCompressor();
    this.compressors.push(node);
    return node;
  }

  resume(): void {
    this.resumeCalls += 1;
    this.state = "running";
  }

  /** Every source/oscillator that started but never stopped. */
  get runningVoices(): (FakeSource | FakeOscillator)[] {
    return [...this.sources.filter((s) => s.started.length > 0 && !s.isStopped),
      ...this.oscillators.filter((o) => o.started.length > 0 && !o.isStopped)];
  }
}
