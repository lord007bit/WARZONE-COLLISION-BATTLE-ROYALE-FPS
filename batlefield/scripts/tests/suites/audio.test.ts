// ============================================================
// AUDIO — the master bus, weapon signatures, foley and loop hygiene (task 3.1)
// ============================================================
//
// The engine is driven through a fake `AudioContext` (see `../fakes`) so the
// mixing claims are *measured* rather than asserted in prose: buses really do
// reach the limiter, the limiter really does sit before the destination, level
// changes really are ramped, and `stopAllLoops()` really stops every source.

import assert from "node:assert/strict";
import * as THREE from "three";
import {
  AudioEngine,
  BUS_LEVELS,
  FOOTSTEP_PROFILES,
  LIMITER_CONFIG,
  RELOAD_FOLEY,
  WEAPON_AUDIO_PROFILES,
  type FootstepSurface,
} from "../../../src/game/audio";
import {
  AUDIO_CUES,
  EMPTY_AUDIO_MANIFEST,
  cueForFootstep,
  cueForReload,
  cueForShotClass,
  isSafeCuePath,
  manifestCueCount,
  parseAudioManifest,
} from "../../../src/game/audioAssets";
import { FakeAudioContext, type FakeGain } from "../fakes";
import { suite, section, test } from "../harness";

suite("audio");

const SURFACES: FootstepSurface[] = ["grass", "hard", "sand", "water"];

function engineWithFakeCtx(): { audio: AudioEngine; ctx: FakeAudioContext } {
  const ctx = new FakeAudioContext();
  const audio = new AudioEngine();
  audio.attach(ctx);
  return { audio, ctx };
}

/** The gains one call created, in creation order (first one is the voice gain). */
function gainsCreatedBy(ctx: FakeAudioContext, fn: () => void): FakeGain[] {
  const before = ctx.gains.length;
  fn();
  return ctx.gains.slice(before);
}

section("data tables");

test("the limiter is a real limiter and the bus levels leave headroom", () => {
  assert.ok(LIMITER_CONFIG.thresholdDb < 0, "gain reduction must start below 0 dBFS");
  assert.ok(LIMITER_CONFIG.kneeDb >= 0);
  assert.ok(LIMITER_CONFIG.ratio > 1, "a limiter needs a ratio above 1");
  assert.ok(LIMITER_CONFIG.attackSec > 0 && LIMITER_CONFIG.attackSec < 0.02, "attack must catch a transient");
  assert.ok(LIMITER_CONFIG.releaseSec > 0.05 && LIMITER_CONFIG.releaseSec < 1, "release must not pump");
  for (const [name, level] of Object.entries(BUS_LEVELS)) {
    assert.ok(level > 0 && level <= 1, `${name} level ${level} is out of range`);
  }
  // Pre-limiter sum of all four buses at full volume must exceed 1 (that is
  // exactly why the limiter exists) and still be bounded.
  const sum = BUS_LEVELS.master * (BUS_LEVELS.sfx + BUS_LEVELS.ambience + BUS_LEVELS.music + BUS_LEVELS.ui);
  assert.ok(sum > 1, `the mix must actually need the limiter (sum ${sum.toFixed(2)})`);
  assert.ok(sum < 4, `the mix must not be absurdly hot (sum ${sum.toFixed(2)})`);
});

test("every weapon class has a distinct acoustic signature", () => {
  const classes = ["pistol", "smg", "ar", "lmg", "shotgun", "dmr", "sniper"];
  const signatures = new Set<string>();
  for (const cls of classes) {
    const profile = WEAPON_AUDIO_PROFILES[cls];
    assert.ok(profile, `${cls} has no audio profile`);
    for (const key of ["crackPeak", "crackDecay", "crackFreq", "bodyPeak", "bodyDecay", "bodyFreq", "thumpPeak"] as const) {
      const value = profile[key];
      assert.ok(Number.isFinite(value) && value > 0, `${cls}.${key} is not a positive number`);
    }
    assert.ok(profile.crackPeak <= 1 && profile.bodyPeak <= 1 && profile.thumpPeak <= 1, `${cls} peaks must be <= 1`);
    assert.ok(profile.tailSend >= 0 && profile.tailSend <= 1, `${cls} tailSend out of range`);
    // `level` is a *relative* scale (rifles 1.0, sniper 1.15), not a peak: the
    // limiter is what keeps the sum below 0 dBFS.
    assert.ok(profile.level > 0 && profile.level <= 1.5, `${cls} level out of range`);
    signatures.add(`${profile.crackFreq}:${profile.bodyFreq}:${profile.thumpFreq}`);
  }
  assert.equal(signatures.size, classes.length, "two classes share one signature");
  // A sniper must carry its tail further than a pistol.
  assert.ok(
    WEAPON_AUDIO_PROFILES.sniper.tailSend > WEAPON_AUDIO_PROFILES.pistol.tailSend,
    "the sniper tail should be longer than the pistol's",
  );
});

test("footsteps cover grass, hard, sand and water, each audibly different", () => {
  const profiles = new Set<string>();
  for (const surface of SURFACES) {
    const profile = FOOTSTEP_PROFILES[surface];
    assert.ok(profile, `${surface} has no footstep profile`);
    assert.ok(profile.peak > 0 && profile.peak <= 1, `${surface} peak out of range`);
    assert.ok(profile.freq > 0 && profile.decay > 0, `${surface} must have a real filter and decay`);
    assert.ok(Number.isFinite(profile.q) && profile.q > 0, `${surface} Q`);
    profiles.add(`${profile.freq}:${profile.filter}:${profile.decay}`);
  }
  assert.equal(profiles.size, SURFACES.length, "two surfaces sound identical");
  // Sand is the surface the original build was missing: it must be a soft,
  // low-passed crunch, and it must exist at all.
  assert.equal(FOOTSTEP_PROFILES.sand.filter, "lowpass");
  assert.ok(FOOTSTEP_PROFILES.sand.freq < FOOTSTEP_PROFILES.hard.freq, "sand is duller than concrete");
});

test("the three reload stages are separate mechanical events", () => {
  const keys = [0, 1, 2] as const;
  const spans = new Set<number>();
  for (const stage of keys) {
    const foley = RELOAD_FOLEY[stage];
    assert.ok(foley, `stage ${stage} has no foley`);
    assert.ok(foley.span > 0, `stage ${stage} has no duration`);
    for (const key of ["releasePeak", "seatPeak", "scrapePeak", "snapPeak"] as const) {
      assert.ok(foley[key] > 0 && foley[key] <= 1, `stage ${stage}.${key} out of range`);
    }
    spans.add(foley.span);
  }
  assert.equal(spans.size, 3, "every stage must take a different amount of time");
});

section("the graph");

test("buses feed the master, the master feeds the limiter, the limiter feeds the speakers", () => {
  const { audio, ctx } = engineWithFakeCtx();
  assert.equal(ctx.compressors.length, 1, "exactly one limiter");
  const limiter = ctx.compressors[0];
  assert.ok(limiter.targets.includes(ctx.destination), "the limiter must be the last node before the destination");
  assert.ok(audio.limiter === limiter);

  assert.ok(audio.master && audio.sfx && audio.ambience && audio.music && audio.ui);
  assert.ok((audio.master as FakeGain).targets.includes(limiter), "master must feed the limiter");
  for (const bus of [audio.sfx, audio.ambience, audio.music, audio.ui] as FakeGain[]) {
    assert.ok(bus.targets.includes(audio.master as FakeGain), "every bus must feed the master");
    assert.ok(!bus.targets.includes(limiter), "nothing may bypass the master");
    assert.ok(!bus.targets.includes(ctx.destination), "no bus may reach the speakers directly");
  }
});

test("the limiter is configured from LIMITER_CONFIG", () => {
  const { ctx } = engineWithFakeCtx();
  const limiter = ctx.compressors[0];
  assert.equal(limiter.threshold.value, LIMITER_CONFIG.thresholdDb);
  assert.equal(limiter.knee.value, LIMITER_CONFIG.kneeDb);
  assert.equal(limiter.ratio.value, LIMITER_CONFIG.ratio);
  assert.equal(limiter.attack.value, LIMITER_CONFIG.attackSec);
  assert.equal(limiter.release.value, LIMITER_CONFIG.releaseSec);
});

test("the outdoor tail is a convolver fed by a send bus into the master", () => {
  const { audio, ctx } = engineWithFakeCtx();
  assert.equal(ctx.convolvers.length, 1);
  const convolver = ctx.convolvers[0];
  assert.ok(convolver.buffer, "the impulse response must be generated");
  assert.ok(convolver.normalize, "the IR must be normalised so it cannot run hot");
  assert.ok(convolver.buffer && convolver.buffer.duration > 0.5, "the tail must be long enough to hear");
  assert.ok(convolver.reaches(ctx.destination), "the tail must reach the speakers through the limiter");
  assert.ok(audio.master && convolver.reaches(audio.master), "the tail returns through the master");
});

test("volume changes are ramped, not switched", () => {
  const { audio, ctx } = engineWithFakeCtx();
  audio.volumes.master = 0.2;
  audio.volumes.sfx = 0.5;
  const masterGain = (audio.master as FakeGain).gain;
  const before = masterGain.events.length;
  audio.applyVolumes();
  const rampEvents = masterGain.events.slice(before);
  assert.ok(rampEvents.length > 0, "applyVolumes must schedule something");
  assert.ok(
    rampEvents.every((e) => e.kind === "target"),
    "levels must move with setTargetAtTime so a live gunfight does not click",
  );
  const last = rampEvents[rampEvents.length - 1];
  assert.ok(Math.abs(last.value - BUS_LEVELS.master * 0.2) < 1e-9, `master ramp target ${last.value}`);
  assert.equal(ctx.gains.length > 0, true);
});

test("the shared noise bed is two seconds of audio", () => {
  const { audio, ctx } = engineWithFakeCtx();
  assert.ok(audio.noiseBuf, "the noise bed must exist");
  assert.equal(audio.noiseBuf.numberOfChannels, 1);
  assert.ok(Math.abs(audio.noiseBuf.duration - 2) < 0.01, `noise bed is ${audio.noiseBuf.duration}s`);
  const data = audio.noiseBuf.getChannelData(0);
  assert.ok(data.some((v) => v !== 0), "the noise bed must not be silent");
  assert.ok(ctx.buffers.length >= 1);
});

section("voices");

test("a shot builds a crack/body/thump chain that is scheduled and stopped", () => {
  const { audio, ctx } = engineWithFakeCtx();
  audio.gunshot("ar");
  assert.ok(ctx.sources.length >= 2, "crack + body are noise bursts");
  assert.ok(ctx.oscillators.length >= 1, "the low thump is a tone");
  for (const source of [...ctx.sources, ...ctx.oscillators]) {
    assert.equal(source.started.length, 1, "every voice is started exactly once");
    assert.equal(source.stopped.length, 1, "every voice is scheduled to stop (no dangling node)");
    assert.ok(source.stopped[0] > source.started[0], "a voice must stop after it starts");
  }
  assert.equal(ctx.runningVoices.length, 0, "one-shots must not still be running");
});

test("a suppressed shot is quieter and sends no outdoor tail", () => {
  const loud = engineWithFakeCtx();
  loud.audio.gunshot("sniper", new THREE.Vector3(0, 0, -20));
  const quiet = engineWithFakeCtx();
  quiet.audio.gunshot("sniper", new THREE.Vector3(0, 0, -20), true);

  const loudGains = gainsCreatedBy(loud.ctx, () => loud.audio.gunshot("sniper", new THREE.Vector3(0, 0, -20)));
  const quietGains = gainsCreatedBy(quiet.ctx, () => {
    quiet.audio.gunshot("sniper", new THREE.Vector3(0, 0, -20), true);
  });
  // The only structural difference is the reverb send.
  assert.equal(loudGains.length, quietGains.length + 1, "exactly one reverb send is missing when suppressed");
  const loudVoice = loudGains[0].gain.value;
  const quietVoice = quietGains[0].gain.value;
  assert.ok(quietVoice < loudVoice, `suppressed ${quietVoice} must be quieter than ${loudVoice}`);
  // A suppressor both scales the report to 0.35 and shortens the reference
  // distance (a suppressed shot is only heard nearby), so the drop is larger
  // than the raw -9 dB.
  const ratio = quietVoice / loudVoice;
  assert.ok(ratio < 0.25 && ratio > 0.1, `suppressed ratio ${ratio.toFixed(3)}`);
});

test("an out-of-range shot is culled instead of played at full volume", () => {
  const { audio, ctx } = engineWithFakeCtx();
  audio.gunshot("ar", new THREE.Vector3(0, 0, -5000));
  assert.equal(ctx.sources.length, 0, "a shot beyond the cull distance must produce no voice");
  audio.distantShot(new THREE.Vector3(0, 0, -5000));
  assert.equal(ctx.sources.length, 0, "distant shots are culled too");
});

test("reload stages and every footstep surface make sound", () => {
  const { audio, ctx } = engineWithFakeCtx();
  for (const stage of [0, 1, 2] as const) {
    const before = ctx.sources.length;
    audio.reload(stage);
    assert.ok(ctx.sources.length > before, `reload stage ${stage} produced no foley`);
  }
  for (const surface of SURFACES) {
    const before = ctx.sources.length;
    audio.footstep(surface);
    assert.ok(ctx.sources.length > before, `${surface} produced no footstep`);
  }
  // Volume 0 is still a valid call (the HUD tests the mixer with it).
  audio.footstep("grass", 0);
  assert.equal(ctx.runningVoices.length, 0);
});

test("the settings TEST button plays a real cue", () => {
  const { audio, ctx } = engineWithFakeCtx();
  audio.testCue();
  assert.ok(ctx.sources.length + ctx.oscillators.length > 0, "the test cue must make sound");
  assert.equal(ctx.runningVoices.length, 0, "and it must clean itself up");
});

test("a positional voice is panned and attenuated by distance", () => {
  const { audio, ctx } = engineWithFakeCtx();
  audio.setListener(new THREE.Vector3(0, 0, 0), 0);
  audio.botFootstep(new THREE.Vector3(10, 0, 0));
  assert.equal(ctx.panners.length, 1, "a world voice must be panned");
  const pan = ctx.panners[0].pan.value;
  assert.ok(pan > 0, `a step to the right must pan right, got ${pan}`);

  const near = engineWithFakeCtx();
  const nearGains = gainsCreatedBy(near.ctx, () => near.audio.botFootstep(new THREE.Vector3(1, 0, 0)));
  const far = engineWithFakeCtx();
  const farGains = gainsCreatedBy(far.ctx, () => far.audio.botFootstep(new THREE.Vector3(30, 0, 0)));
  assert.ok(nearGains[0].gain.value > farGains[0].gain.value, "distance must attenuate");
});

section("loops and cleanup");

test("every loop can be started, faded out and counted", () => {
  const { audio, ctx } = engineWithFakeCtx();
  const wind = audio.startWind(0.5);
  const rain = audio.startRain();
  const engine = audio.startEngine();
  const plane = audio.startPlaneLoop();
  assert.ok(wind && rain && engine && plane, "all four loops must start");
  assert.equal(audio.activeLoopCount, 4);

  const stopped = audio.stopAllLoops();
  assert.equal(stopped, 4, "stopAllLoops reports what it stopped");
  assert.equal(audio.activeLoopCount, 0);
  assert.ok(wind.stopped && rain.stopped && engine.stopped && plane.stopped);
  assert.equal(ctx.runningVoices.length, 0, "no loop source may still be running");

  // Every loop gain was faded with setTargetAtTime, never switched off.
  const fadeTargets = ctx.gains.flatMap((g) => g.gain.ofKind("target"));
  assert.ok(fadeTargets.length >= 4, "each loop must fade out");
  assert.ok(fadeTargets.some((e) => e.value <= 0.0002), "the fade must reach (near) silence");
});

test("stopping twice is harmless and cannot double-free", () => {
  const { audio, ctx } = engineWithFakeCtx();
  const rain = audio.startRain();
  assert.ok(rain);
  rain.stop();
  const stopsAfterFirst = ctx.sources[0].stopped.length;
  rain.stop();
  assert.equal(ctx.sources[0].stopped.length, stopsAfterFirst, "a second stop must not schedule another stop");
  assert.equal(audio.activeLoopCount, 0);
  assert.equal(audio.stopAllLoops(), 0, "nothing left to stop");
});

test("scheduled follow-ups are cancelled instead of firing after a match", () => {
  const { audio } = engineWithFakeCtx();
  audio.stinger(true);
  assert.ok(audio.pendingTimerCount > 0, "the stinger schedules its follow-up notes");
  const cancelled = audio.cancelPending();
  assert.ok(cancelled > 0);
  assert.equal(audio.pendingTimerCount, 0);
  assert.equal(audio.cancelPending(), 0, "cancelling twice is a no-op");
});

test("the engine never touches the DOM before it is attached", () => {
  const audio = new AudioEngine();
  assert.equal(audio.ctx, null);
  // Every entry point must be a no-op rather than a crash.
  audio.gunshot("ar");
  audio.reload(0);
  audio.footstep("sand");
  audio.hitmarker(false, false);
  assert.equal(audio.startRain(), null);
  assert.equal(audio.activeLoopCount, 0);
  assert.equal(audio.stopAllLoops(), 0);
  audio.ensure(); // no browser here: must return quietly
  assert.equal(audio.ctx, null);
});

section("optional recorded cues (audioAssets)");

test("the manifest reader is lenient and rejects unsafe paths", () => {
  assert.deepEqual(parseAudioManifest(null), { ...EMPTY_AUDIO_MANIFEST, cues: {} });
  assert.deepEqual(parseAudioManifest("nope").cues, {});
  assert.deepEqual(parseAudioManifest({ version: "x", cues: [] }).cues, {});

  const parsed = parseAudioManifest({
    version: 2,
    cues: {
      "shot.ar": "ar.wav",
      "footstep.sand": "boots/sand.ogg",
      "shot.sniper": "../../etc/passwd.wav",
      "reload.0": "https://evil.example/x.wav",
      "reload.1": "notes.txt",
      "unknown.cue": "x.wav",
    },
  });
  assert.equal(parsed.version, 2);
  assert.deepEqual(Object.keys(parsed.cues).sort(), ["footstep.sand", "shot.ar"]);
  assert.equal(manifestCueCount(parsed), 2);

  assert.equal(isSafeCuePath("ar.wav"), true);
  assert.equal(isSafeCuePath("dir/boot-hard.ogg"), true);
  assert.equal(isSafeCuePath("../ar.wav"), false);
  assert.equal(isSafeCuePath("/absolute.wav"), false);
  assert.equal(isSafeCuePath("https://x/ar.wav"), false);
  assert.equal(isSafeCuePath("ar.wav?cache=1"), false);
  assert.equal(isSafeCuePath("ar.flac"), false);
  assert.equal(isSafeCuePath(""), false);
  assert.equal(isSafeCuePath(42), false);
});

test("cue ids are total functions that only name real cues", () => {
  for (const cls of ["pistol", "smg", "ar", "lmg", "shotgun", "dmr", "sniper", "unknown"]) {
    assert.ok(AUDIO_CUES.includes(cueForShotClass(cls)), `${cls} → ${cueForShotClass(cls)}`);
  }
  for (const surface of [...SURFACES, "tarmac", ""]) {
    assert.ok(AUDIO_CUES.includes(cueForFootstep(surface)), `${surface} has no cue`);
  }
  for (const stage of [0, 1, 2] as const) {
    assert.ok(AUDIO_CUES.includes(cueForReload(stage)));
  }
  assert.equal(cueForShotClass("unknown"), "shot.ar", "an unknown class falls back to the rifle");
  assert.equal(cueForFootstep("tarmac"), "footstep.grass");
  assert.equal(new Set(AUDIO_CUES).size, AUDIO_CUES.length);
});

test("an empty manifest costs exactly one request and plays the synth", async () => {
  const audio = new AudioEngine();
  const requests: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    requests.push(String(input));
    return new Response(JSON.stringify(EMPTY_AUDIO_MANIFEST), { status: 200 });
  };
  const fakeBuffer = new FakeAudioContext();
  const report = await audio.assets.load(fakeBuffer, "/audio/", fetchImpl);
  assert.deepEqual(requests, ["/audio/manifest.json"], "an empty manifest must be one request only");
  assert.equal(report.manifest, true);
  assert.equal(report.loaded, 0);
  assert.equal(report.failed, 0);
  assert.equal(audio.assets.available.length, 0);
  assert.equal(audio.assets.buffer("shot.ar"), null, "no recording → the synth voice is used");
  assert.equal(audio.assets.isReady, true);
});

test("a missing manifest is silent, and a listed cue is used when it decodes", async () => {
  const offline = new AudioEngine();
  const failing: typeof fetch = async () => {
    throw new TypeError("offline");
  };
  const offlineReport = await offline.assets.load(new FakeAudioContext(), "/audio/", failing);
  assert.equal(offlineReport.manifest, false);
  assert.equal(offline.assets.buffer("shot.ar"), null);

  const withCue = new AudioEngine();
  const decoding = new FakeAudioContext();
  const decodeCtx = Object.assign(decoding, {
    decodeAudioData: async () => decoding.createBuffer(1, 1000, 48_000),
  });
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith("manifest.json")) {
      return new Response(JSON.stringify({ version: 1, cues: { "shot.ar": "ar.wav" } }), { status: 200 });
    }
    return new Response(new ArrayBuffer(8), { status: 200 });
  };
  // `AudioContextLike` has no decoder in its published surface, so the stub is
  // attached to the object itself — exactly what a browser context provides.
  const report = await withCue.assets.load(decodeCtx, "/audio/", fetchImpl);
  assert.equal(report.loaded, 1);
  assert.ok(withCue.assets.buffer("shot.ar"), "the decoded cue is available");

  // And the engine prefers it over the synthesiser.
  withCue.attach(decoding);
  const sourcesBefore = decoding.sources.length;
  withCue.gunshot("ar");
  assert.ok(decoding.sources.length > sourcesBefore, "the recorded cue was played");
  assert.equal(withCue.assets.available.length, 1);
});

test("the asset layer never logs or throws on a bad payload", async () => {
  const audio = new AudioEngine();
  const fetchImpl: typeof fetch = async () => new Response("not json", { status: 200 });
  const report = await audio.assets.load(new FakeAudioContext(), "/audio/", fetchImpl);
  assert.equal(report.manifest, false);
  assert.equal(report.loaded, 0);

  const notOk: typeof fetch = async () => new Response("", { status: 404 });
  const missing = await audio.assets.load(new FakeAudioContext(), "/audio/", notOk);
  assert.equal(missing.manifest, false);
});
