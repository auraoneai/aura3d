/**
 * Duneglide (Silt & Signal port) audio: ElevenLabs samples from `/packs/duneglide/` (spec and provenance:
 * apps/showcase-silt-and-signal-port/audio/): an ambient desert title loop, an oud-and-pad flight bed, an end-of-journey
 * sting, ring/attach/objective/scene chimes, board impacts, thunder, and a hoverboard hum and desert wind loop whose
 * pitch and level follow speed and boost through the same gains as before. Until a file decodes (or if it fails to),
 * the original synth plays in its place (a drifting chapter pad, a saw hum, filtered noise, sine chimes). Browsers need
 * a user gesture before audio starts, so `resume()` is called from the title screen's start button, the first key press,
 * a canvas or touch-button press and the mute buttons; QA and autopilot URLs never create a context unless the tester
 * presses something.
 */
import { AudioContextManager } from "@aura3d/engine/audio";
import type { Sim, SimEvent } from "./sim";
import { createSampleBank, type SampleBank, type SampleLoop } from "../../apps/showcase-port-shared/sample-bank";

const PACK = "duneglide";
const MUSIC = ["music-main", "music-title", "sting-done"] as const;
const SAMPLE_IDS = [...MUSIC, "ring", "attach", "complete", "scene", "impact-1", "impact-2", "thunder-1", "thunder-2", "hum-loop", "wind-loop"] as const;
/** Chime kind -> sample id and level under the -1 dBTP masters. */
const SAMPLE_FOR: Record<SimEvent["type"] | "scene", readonly [string, number]> = {
  point: ["ring", 0.55], attach: ["attach", 0.55], complete: ["complete", 0.6], impact: ["impact", 0.7], scene: ["scene", 0.45]
};
/** Loop trims over the hum and wind gains (the loops are mastered to -20 LUFS; the old voices were a saw and noise). */
const HUM_TRIM = 2.6;
const WIND_TRIM = 1.4;

export type SiltScreen = "title" | "play" | "done";

export interface SiltAudio {
  resume(): void;
  update(sim: Sim, dt: number): void;
  chime(kind: SimEvent["type"] | "scene"): void;
  /** GU47 DG-S5: a thunder roll `delaySeconds` after a lightning flash, `strength` 0..1 */
  thunder(delaySeconds: number, strength: number): void;
  setMuted(muted: boolean): void;
  setHidden(hidden: boolean): void;
  dispose(): void;
  /** Music bed: title loop, flight bed (play, pause and scene cards), or the end sting then the title loop. */
  setScreen(screen: SiltScreen): void;
  /** QA: sample ids decoded and failed so far and the current music bed (null before the first gesture). */
  readonly samples: { loaded: readonly string[]; failed: readonly string[]; music: string | null } | null;
  readonly muted: boolean;
  readonly running: boolean;
}

const PADS: readonly (readonly number[])[] = [
  [110, 164.81, 220],
  [98, 146.83, 196],
  [92.5, 138.59, 185],
  [103.83, 155.56, 207.65],
  [116.54, 174.61, 233.08],
  [87.31, 130.81, 174.61],
  [110, 165, 247.5]
];

export function createSiltAudio(chapter: number): SiltAudio {
  const manager = new AudioContextManager();
  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  let hum: OscillatorNode | null = null;
  let humGain: GainNode | null = null;
  let windGain: GainNode | null = null;
  let windFilter: BiquadFilterNode | null = null;
  let muted = false;
  let pageHidden = false;
  let resumeWhenVisible = false;
  let samples: SampleBank | null = null;
  let pad: GainNode | null = null;
  let humLoop: SampleLoop | null = null;
  let windLoop: SampleLoop | null = null;
  let humFilterNode: BiquadFilterNode | null = null;
  let windSource: AudioBufferSourceNode | null = null;
  let screen: SiltScreen = "title";
  let shown: SiltScreen | null = null;

  const applyScreen = (): void => {
    if (!samples || !samples.has("music-main") || shown === screen) return;
    const prev = shown;
    shown = screen;
    // the chapter pad gives way to the music bed
    if (pad && ctx) pad.gain.setTargetAtTime(0.0001, ctx.currentTime, 1.5);
    if (screen === "play") samples.setMusic("music-main", 2);
    else if (screen === "title") samples.setMusic("music-title", 2);
    else if (prev === "play" && samples.sting("sting-done", { duck: 0 })) samples.setMusic("music-title", 2, Math.max(0, samples.duration("sting-done") - 1));
    else samples.setMusic("music-title", 2);
  };

  const adoptLoops = (): void => {
    if (!samples || !humGain || !windFilter) return;
    if (!humLoop) {
      humLoop = samples.loop("hum-loop", humGain, HUM_TRIM);
      if (humLoop) { humFilterNode?.disconnect(); hum?.stop(); }
    }
    if (!windLoop) {
      // the sample replaces the noise source; the band-pass that follows speed stays, opened up for a recorded wind
      windLoop = samples.loop("wind-loop", windFilter, WIND_TRIM);
      if (windLoop) { windSource?.stop(); windFilter.type = "lowpass"; windFilter.Q.value = 0.5; }
    }
  };

  const start = (): void => {
    if (ctx) return;
    if (typeof AudioContext === "undefined") return;
    ctx = manager.context as unknown as AudioContext;
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.5;
    master.connect(ctx.destination);

    pad = ctx.createGain();
    pad.gain.value = 0.06;
    pad.connect(master);
    for (const f of PADS[chapter % PADS.length]!) {
      for (const detune of [-6, 7]) {
        const o = ctx.createOscillator();
        o.type = "sine";
        o.frequency.value = f;
        o.detune.value = detune;
        const g = ctx.createGain();
        g.gain.value = 0.33;
        const lfo = ctx.createOscillator();
        lfo.frequency.value = 0.05 + Math.random() * 0.07;
        const lfoGain = ctx.createGain();
        lfoGain.gain.value = 0.16;
        lfo.connect(lfoGain).connect(g.gain);
        o.connect(g).connect(pad!);
        o.start();
        lfo.start();
      }
    }

    hum = ctx.createOscillator();
    hum.type = "sawtooth";
    hum.frequency.value = 62;
    const humFilter = ctx.createBiquadFilter();
    humFilter.type = "lowpass";
    humFilter.frequency.value = 340;
    humGain = ctx.createGain();
    humGain.gain.value = 0;
    hum.connect(humFilter).connect(humGain).connect(master);
    hum.start();
    humFilterNode = humFilter;

    const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    windFilter = ctx.createBiquadFilter();
    windFilter.type = "bandpass";
    windFilter.frequency.value = 500;
    windFilter.Q.value = 0.6;
    windGain = ctx.createGain();
    windGain.gain.value = 0;
    src.connect(windFilter).connect(windGain).connect(master);
    src.start();
    windSource = src;
    if (typeof fetch === "function" && typeof ctx.decodeAudioData === "function") {
      samples = createSampleBank({ ctx, out: master, game: PACK, ids: SAMPLE_IDS, music: MUSIC, sfxGain: 1, musicGain: 0.5 });
      void samples.ready.then(() => { adoptLoops(); applyScreen(); });
    }
  };

  const tone = (freq: number, at: number, length: number, gain: number, type: OscillatorType = "sine"): void => {
    if (!ctx || !master) return;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, ctx.currentTime + at);
    g.gain.linearRampToValueAtTime(gain, ctx.currentTime + at + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + length);
    o.connect(g).connect(master);
    o.start(ctx.currentTime + at);
    o.stop(ctx.currentTime + at + length + 0.05);
  };

  return {
    resume() {
      start();
      if (pageHidden) {
        resumeWhenVisible = true;
        return;
      }
      void ctx?.resume();
    },
    dispose() {
      samples?.dispose();
      samples = null;
      ctx = null;
      void manager.dispose().catch(() => undefined);
    },
    setHidden(hidden) {
      pageHidden = hidden;
      if (!ctx) return;
      if (hidden) {
        if (ctx.state === "running") {
          resumeWhenVisible = true;
          void ctx.suspend?.();
        }
      } else if (resumeWhenVisible) {
        resumeWhenVisible = false;
        void ctx.resume?.();
      }
    },
    update(sim, dt) {
      if (!ctx || !humGain || !windGain || !windFilter || !hum) return;
      const speed = Math.abs(sim.flight.speed);
      const t = ctx.currentTime;
      const k = Math.min(1, dt * 6);
      adoptLoops();
      applyScreen();
      const humHz = 58 + speed * 1.4 + (sim.flight.boosting ? 22 : 0);
      // hum sample at 1.0 near the cruise pitch (about 100 Hz), rising with speed and boost like the saw did
      if (humLoop) humLoop.source.playbackRate.setTargetAtTime(Math.max(0.6, Math.min(1.8, humHz / 100)), t, 0.1);
      if (windLoop) windFilter.frequency.setTargetAtTime(900 + speed * 60, t, 0.15);
      hum.frequency.setTargetAtTime(humHz, t, 0.1);
      humGain.gain.setTargetAtTime(0.025 + Math.min(0.1, speed * 0.0012) + (sim.flight.boosting ? 0.04 : 0), t, 0.1 + k * 0);
      windGain.gain.setTargetAtTime(Math.min(0.2, speed * 0.003), t, 0.15);
      if (!windLoop) windFilter.frequency.setTargetAtTime(380 + speed * 14, t, 0.15);
    },
    chime(kind) {
      if (!ctx) return;
      if (!muted && samples) {
        const [id, gain] = SAMPLE_FOR[kind];
        if (samples.play(id, { gain })) return;
      }
      if (kind === "point") { tone(659.25, 0, 0.5, 0.12); tone(987.77, 0.08, 0.6, 0.09); }
      else if (kind === "attach") { tone(392, 0, 0.35, 0.12, "triangle"); tone(523.25, 0.1, 0.45, 0.1, "triangle"); }
      else if (kind === "complete") { for (const [i, f] of [523.25, 659.25, 783.99, 1046.5].entries()) tone(f, i * 0.12, 0.9, 0.1); }
      else if (kind === "impact") { tone(72, 0, 0.28, 0.22); tone(118, 0, 0.16, 0.12, "triangle"); }
      else tone(440, 0, 0.4, 0.06, "triangle");
    },
    thunder(delaySeconds, strength) {
      if (!ctx || !master) return;
      const level = Math.max(0, Math.min(1, strength));
      // a near strike (short delay) gets the sharp crack, a far one the distant roll
      if (!muted && samples?.play(delaySeconds < 1.5 ? "thunder-1" : "thunder-2", { gain: 0.25 + 0.5 * level, delay: Math.max(0, delaySeconds) })) return;
      // low-passed noise: a sharp crack that rolls off over about 2.5 s
      const at = ctx.currentTime + Math.max(0, delaySeconds);
      const length = 2.6;
      const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * length), ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let last = 0;
      for (let i = 0; i < data.length; i++) { last = last * 0.96 + (Math.random() * 2 - 1) * 0.04; data[i] = last * 6; }
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(900, at);
      filter.frequency.exponentialRampToValueAtTime(120, at + length);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(0.32 * Math.max(0, Math.min(1, strength)), at + 0.04);
      g.gain.exponentialRampToValueAtTime(0.0001, at + length);
      src.connect(filter).connect(g).connect(master);
      src.start(at);
      src.stop(at + length + 0.05);
    },
    setMuted(value) {
      muted = value;
      if (master && ctx) master.gain.setTargetAtTime(muted ? 0 : 0.5, ctx.currentTime, 0.05);
    },
    setScreen(value) {
      screen = value;
      applyScreen();
    },
    get samples() { return samples ? { loaded: samples.loaded, failed: samples.failed, music: samples.currentMusic } : null; },
    get muted() { return muted; },
    get running() { return !!ctx && ctx.state === "running"; }
  };
}
