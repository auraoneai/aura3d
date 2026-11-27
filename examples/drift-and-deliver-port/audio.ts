/**
 * Gridlock Courier (Drift & Deliver port) audio. Music, effects and the engine, squeal and nitro loops are ElevenLabs
 * samples from `/packs/gridlock-courier/` (spec and provenance: apps/showcase-drift-and-deliver-port/audio/). The engine
 * loop's playback rate follows speed (`engineRate`) and every loop plays through the same bed gains as before, driven by
 * `engineGain`, `squealGain` and `rushGain`. Until a file decodes (or if it fails to), the original synth recipe plays
 * in its place. The context is only created from a user gesture (`resume`) so autoplay policies and headless runs stay quiet.
 */
import { AudioContextManager, createCueBank, type CueSpec } from "@aura3d/engine/audio";
import { createSampleBank, type SampleBank, type SampleLoop } from "../../apps/showcase-port-shared/sample-bank";

const PACK = "gridlock-courier";
const MUSIC = ["music-main", "music-title", "sting-results"] as const;
const SAMPLE_IDS = [
  ...MUSIC, "pickup-coin-1", "pickup-coin-2", "pickup-coin-3", "pickup-star", "pickup-heart", "delivered", "thud-1", "thud-2",
  "engine-loop", "squeal-loop", "rush-loop"
] as const;
/** Sample trims over the bed gains: the loops are mastered to -20 LUFS, the old beds were raw oscillators and noise. */
const LOOP_TRIM = { engine: 4.5, squeal: 3.5, rush: 3.5 } as const;
const CUE_GAIN = { coin: 0.42, star: 0.5, heart: 0.45, delivered: 0.55, thud: 0.6 } as const;

export type Screen = "title" | "play" | "results";

export interface AudioCar {
  speed: number;
  drifting: boolean;
  boosting: boolean;
  /** nitro tank 0..1 */
  boost: number;
}

/** Fundamental of the engine note, Hz: idle burble at rest, rising with speed, higher again under nitro. */
export function engineFreq(speed: number, boosting: boolean): number {
  const v = Math.min(60, Math.abs(speed));
  return 46 + 2.6 * v + (boosting ? 18 : 0);
}

/** Engine loop playback rate: 0.62 at idle up to about 1.6 at top speed under nitro (the sample is recorded at mid revs). */
export function engineRate(speed: number, boosting: boolean): number {
  return 0.62 + ((engineFreq(speed, boosting) - 46) / (2.6 * 60 + 18)) * 0.98;
}

/** Pickup chime pitch, rising a semitone per combo step up to seven, like the synth chime notes. */
export function chimeRate(combo: number): number {
  return Math.pow(2, Math.min(7, Math.max(0, combo - 1)) / 12);
}

export function engineGain(speed: number, throttle: boolean): number {
  const v = Math.min(60, Math.abs(speed)) / 60;
  return 0.05 + 0.07 * v + (throttle ? 0.03 : 0);
}

/** Tyre squeal level: only while drifting, louder with speed. */
export function squealGain(drifting: boolean, speed: number): number {
  return drifting ? Math.min(0.11, 0.015 + 0.0032 * Math.abs(speed)) : 0;
}

export function rushGain(boosting: boolean, speed: number): number {
  return boosting ? Math.min(0.1, 0.03 + 0.0012 * Math.abs(speed)) : 0;
}

/** Pickup chime notes (Hz), rising with the combo. */
export function chimeNotes(kind: "coin" | "star" | "heart", combo: number): number[] {
  const base = 660 * Math.pow(2, Math.min(7, Math.max(0, combo - 1)) / 12);
  if (kind === "star") return [base, base * 1.25, base * 1.5, base * 2];
  if (kind === "heart") return [base * 0.75, base * 1.125];
  return [base, base * 1.5];
}

const chimeCue = (kind: "coin" | "star" | "heart"): CueSpec => ({
  layers: ({ level }) =>
    chimeNotes(kind, level).map((freq, i) => ({ freq, type: kind === "heart" ? ("triangle" as const) : ("sine" as const), dur: 0.28, gain: 0.16, attack: 0.012, delay: i * 0.065 }))
});

/** Synth fallbacks for the one-shots (played until the samples decode); the continuous beds below ramp live parameters. */
export const CUES = {
  chimeCoin: chimeCue("coin"),
  chimeStar: chimeCue("star"),
  chimeHeart: chimeCue("heart"),
  thud: { layers: [{ kind: "noise" as const, type: "lowpass" as const, freq: 260, q: 1, gain: 0.6, dur: 0.35 }] } satisfies CueSpec
};

export interface PortAudio {
  resume(): void;
  /**
   * Pause, blur or a hidden tab: ramp the engine, squeal and nitro beds to silence and suspend the context (rAF stops
   * in a hidden tab, so the last ramp targets would otherwise hold). `resume()` brings it back.
   */
  suspend(): void;
  /** Current gain targets of the continuous beds (tests and QA). */
  beds(): { engine: number; squeal: number; rush: number } | null;
  update(car: AudioCar, throttle: boolean, dt: number): void;
  chime(kind: "coin" | "star" | "heart", combo: number): void;
  /** A parcel delivered (the star chime until the sample decodes). */
  delivered(): void;
  thud(): void;
  /** Music for the screen: title bed on the splash, gameplay bed while driving, a sting and then the title bed on results. */
  setScreen(screen: Screen): void;
  /** Sample ids decoded and failed so far (QA). */
  samples(): { loaded: readonly string[]; failed: readonly string[]; music: string | null } | null;
  setMuted(muted: boolean): boolean;
  readonly muted: boolean;
}

function noiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
  const buffer = ctx.createBuffer(1, Math.max(1, Math.floor(ctx.sampleRate * seconds)), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let a = 0x2f6e2b1;
  for (let i = 0; i < data.length; i++) {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    data[i] = (a / 4294967296) * 2 - 1;
  }
  return buffer;
}

export function createAudio(options: { context?: AudioContext } = {}): PortAudio {
  const manager = new AudioContextManager(options.context ? { context: options.context as never } : {});
  const bank = createCueBank({ cues: CUES, manager, masterGain: 0.8, sfxGain: 1, noiseSeed: 0x2f6e2b1, muteKey: false });
  let suspended = false;
  const targets = { engine: 0, squeal: 0, rush: 0 };
  let ctx: AudioContext | undefined;
  let master: GainNode | undefined;
  let muted = false;
  let engineA: OscillatorNode | undefined;
  let engineB: OscillatorNode | undefined;
  let engineGainNode: GainNode | undefined;
  let squeal: GainNode | undefined;
  let rush: GainNode | undefined;
  let noise: AudioBuffer | undefined;
  let samples: SampleBank | undefined;
  let screen: Screen = "title";
  let engineLoop: SampleLoop | null = null;
  let synthBeds: { engine: AudioNode; squeal: AudioNode; rush: AudioNode } | undefined;
  const adopted = new Set<"squeal" | "rush">();

  /** Swap each synth bed for its sample loop once decoded; the bed gains (and their targets) stay the same nodes. */
  const adoptLoops = (): void => {
    if (!samples || !synthBeds || !engineGainNode || !squeal || !rush) return;
    if (!engineLoop) {
      engineLoop = samples.loop("engine-loop", engineGainNode, LOOP_TRIM.engine);
      if (engineLoop) synthBeds.engine.disconnect();
    }
    for (const [id, gain, key] of [["squeal-loop", squeal, "squeal"], ["rush-loop", rush, "rush"]] as const) {
      if (adopted.has(key)) continue;
      if (samples.loop(id, gain, LOOP_TRIM[key])) { synthBeds[key].disconnect(); adopted.add(key); }
    }
  };

  const applyScreen = (): void => {
    if (!samples) return;
    if (screen === "play") samples.setMusic("music-main", 1.2);
    else if (screen === "title") samples.setMusic("music-title", 1.5);
    else if (samples.sting("sting-results", { duck: 0 })) samples.setMusic("music-title", 2, Math.max(0, samples.duration("sting-results") - 1));
    else samples.setMusic("music-title", 2);
  };

  const start = (): void => {
    if (ctx) return;
    if (!options.context && typeof AudioContext === "undefined") return;
    ctx = manager.context as unknown as AudioContext;
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.8;
    master.connect(ctx.destination);
    noise = noiseBuffer(ctx, 2);

    engineGainNode = ctx.createGain();
    engineGainNode.gain.value = 0;
    const lowpass = ctx.createBiquadFilter();
    lowpass.type = "lowpass";
    lowpass.frequency.value = 520;
    engineA = ctx.createOscillator();
    engineA.type = "sawtooth";
    engineB = ctx.createOscillator();
    engineB.type = "square";
    engineA.connect(lowpass);
    engineB.connect(lowpass);
    lowpass.connect(engineGainNode).connect(master);
    engineA.start();
    engineB.start();

    const loopNoise = (type: BiquadFilterType, freq: number, q: number): readonly [GainNode, BiquadFilterNode] => {
      const src = ctx!.createBufferSource();
      src.buffer = noise!;
      src.loop = true;
      const f = ctx!.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = ctx!.createGain();
      g.gain.value = 0;
      src.connect(f).connect(g).connect(master!);
      src.start();
      return [g, f] as const;
    };
    const [squealGainNode, squealFilter] = loopNoise("bandpass", 2300, 6);
    const [rushGainNode, rushFilter] = loopNoise("highpass", 1400, 0.7);
    squeal = squealGainNode;
    rush = rushGainNode;
    synthBeds = { engine: lowpass, squeal: squealFilter, rush: rushFilter };
    if (typeof fetch === "function" && typeof ctx.decodeAudioData === "function") {
      samples = createSampleBank({ ctx, out: master, game: PACK, ids: SAMPLE_IDS, music: MUSIC, sfxGain: 1, musicGain: 0.32 });
      void samples.ready.then(() => { adoptLoops(); applyScreen(); });
    }
  };

  const ramp = (param: AudioParam, value: number, dt: number): void => {
    if (!ctx) return;
    param.setTargetAtTime(value, ctx.currentTime, Math.max(0.02, dt * 2));
  };

  return {
    get muted() {
      return muted;
    },
    resume() {
      suspended = false;
      start();
      applyScreen();
      void bank.unlock();
      if (ctx && ctx.state === "suspended") void ctx.resume();
    },
    suspend() {
      suspended = true;
      if (!ctx || !engineGainNode || !squeal || !rush) return;
      for (const g of [engineGainNode, squeal, rush]) {
        g.gain.cancelScheduledValues?.(ctx.currentTime);
        g.gain.setTargetAtTime(0, ctx.currentTime, 0.03);
      }
      targets.engine = targets.squeal = targets.rush = 0;
      const c = ctx;
      // let the 30 ms ramp land before the clock stops
      setTimeout(() => { if (suspended && c.state === "running") void c.suspend(); }, 150);
    },
    beds() {
      return ctx ? { ...targets } : null;
    },
    update(car, throttle, dt) {
      if (suspended || !ctx || !engineA || !engineB || !engineGainNode || !squeal || !rush) return;
      const f = engineFreq(car.speed, car.boosting);
      ramp(engineA.frequency, f, dt);
      ramp(engineB.frequency, f * 1.503, dt);
      if (engineLoop) ramp(engineLoop.source.playbackRate, engineRate(car.speed, car.boosting), dt);
      else if (samples) adoptLoops();
      const results = screen === "results";
      targets.engine = results ? 0 : engineGain(car.speed, throttle);
      targets.squeal = results ? 0 : squealGain(car.drifting, car.speed);
      targets.rush = results ? 0 : rushGain(car.boosting, car.speed);
      ramp(engineGainNode.gain, targets.engine, dt);
      ramp(squeal.gain, targets.squeal, dt);
      ramp(rush.gain, targets.rush, dt);
    },
    chime(kind, combo) {
      if (muted) return;
      const id = kind === "star" ? "pickup-star" : kind === "heart" ? "pickup-heart" : "pickup-coin";
      if (samples?.play(id, { gain: CUE_GAIN[kind], rate: chimeRate(combo) })) return;
      bank.play(kind === "star" ? "chimeStar" : kind === "heart" ? "chimeHeart" : "chimeCoin", { level: combo });
    },
    delivered() {
      if (muted) return;
      if (samples?.play("delivered", { gain: CUE_GAIN.delivered })) return;
      bank.play("chimeStar", { level: 4 });
    },
    thud() {
      if (muted) return;
      if (samples?.play("thud", { gain: CUE_GAIN.thud, rate: 0.94 + Math.random() * 0.12 })) return;
      bank.play("thud");
    },
    setScreen(next) {
      if (next === screen) return;
      screen = next;
      // The results card follows a `suspend()` (pause/end silence); keep the clock running for its sting while the beds stay at 0.
      if (next === "results" && samples && ctx) {
        suspended = false;
        if (ctx.state === "suspended" && !(typeof document !== "undefined" && document.hidden)) void ctx.resume();
      }
      applyScreen();
    },
    samples() {
      return samples ? { loaded: samples.loaded, failed: samples.failed, music: samples.currentMusic } : null;
    },
    setMuted(value) {
      muted = value;
      bank.setMuted(value);
      if (master && ctx) master.gain.setTargetAtTime(muted ? 0 : 0.8, ctx.currentTime, 0.03);
      return muted;
    }
  };
}
