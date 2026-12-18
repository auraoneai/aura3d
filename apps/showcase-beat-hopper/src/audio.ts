/**
 * Beat Hopper audio: a 132 BPM synth built directly on `@aura3d/engine/audio`'s `createCueBank`.
 *
 * Kit gap (reported to the parent): runner-kit `createGameSound` starts a wall-clock `createStepSequencer` on unlock;
 * §3.6 requires music scheduled from sim `beatIndex` diffs, never wall-clock. So this file uses the cue bank directly
 * and schedules the 8-step bass + arp voices on `bank.voice` whenever the sim's beat advances. The context clock is
 * only the anchor for "now"; note spacing and step order come exclusively from the sim.
 *
 * Cues are derived from state diffs (`diffSounds`, pure and unit tested), never fired from the sim. Silent until the
 * first user gesture calls `unlock()`. Intensity follows the multiplier through `setMusicLevel`.
 *
 * ElevenLabs audio (apps/showcase-beat-hopper/audio/elevenlabs.spec.json, `/packs/beat-hopper/`): every cue plays its
 * sample once decoded (synth layers until then). Beat sync: the gameplay music stays this sim-beat sequencer, because a
 * generated bed runs on the audio clock, cannot be phase-locked to the fixed-step sim (pause, hidden tab, hit-stop),
 * and its downbeat offset and tempo are not guaranteed. The ElevenLabs bed (`music-title`) plays only on the splash and
 * game-over cards, where no sim beat exists, and fades out the moment a run starts.
 */
import { audio } from "@aura3d/engine";
import { createCueBank, noteFrom, type CueSpec, type SynthContext, type SynthCueBank } from "@aura3d/engine/audio";
import { allSampleIds, createSampleBank, packBase, sampleIds, type SampleBank, type SampleCue, type SampleLoopHandle, type SoundEvent } from "../../../examples/shared/runner-kit/index";
import { CONFIG, type Phase, type Pose } from "./sim";

const note = noteFrom(523.25); // C5
const bassNote = noteFrom(130.81); // C3

/** 8-step patterns, one step per sim beat. */
export const BASS_STEPS = [0, 0, 3, 0, 5, 5, 7, 3] as const;
export const ARP_STEPS = [0, 3, 7, 12, 7, 3, 10, 7] as const;
const LADDER = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];

export interface FrameState {
  phase: Phase;
  beatIndex: number;
  pose: Pose;
  combo: number;
  mult: number;
  perfect: number;
  good: number;
  miss: number;
  milestones: number;
}

export type BeatSound = "hop" | "duck" | "perfect" | "good" | "miss" | "milestone" | "gameover" | "start";

/** Derives sound events from consecutive simulation states (pure: unit tested). */
export function diffSounds(prev: FrameState | null, next: FrameState): SoundEvent<BeatSound>[] {
  const out: SoundEvent<BeatSound>[] = [];
  if (!prev) return out;
  if (prev.phase !== "playing" && next.phase === "playing") out.push({ sound: "start", level: 0 });
  if (prev.phase !== "gameOver" && next.phase === "gameOver") out.push({ sound: "gameover", level: 0 });
  if (next.phase !== "playing" && next.phase !== "bursting") return out;
  if (next.miss > prev.miss) out.push({ sound: "miss", level: 0 });
  if (next.perfect > prev.perfect) out.push({ sound: "perfect", level: next.combo });
  if (next.good > prev.good) out.push({ sound: "good", level: next.combo });
  if (next.milestones > prev.milestones) out.push({ sound: "milestone", level: 0 });
  if (prev.pose !== "air" && next.pose === "air") out.push({ sound: "hop", level: 0 });
  if (prev.pose !== "duck" && next.pose === "duck") out.push({ sound: "duck", level: 0 });
  return out;
}

const ladder = (level: number): number => note(LADDER[Math.min(LADDER.length - 1, Math.max(0, level))] as number);

export const CUES: Record<BeatSound, CueSpec> = {
  hop: { layers: [{ freq: 340, type: "triangle", dur: 0.14, gain: 0.14, slideTo: 620 }] },
  duck: { layers: [{ freq: 300, type: "sine", dur: 0.14, gain: 0.13, slideTo: 170 }] },
  perfect: {
    layers: ({ level }) => [
      { freq: ladder(level), type: "triangle", dur: 0.18, gain: 0.2, slideTo: ladder(level) * 1.5 },
      { freq: ladder(level) * 2, type: "sine", dur: 0.24, gain: 0.14, delay: 0.02, slideTo: ladder(level) * 3 },
      { kind: "noise", dur: 0.16, gain: 0.05, freq: 4600, type: "highpass", slideTo: 9000 }
    ]
  },
  good: { layers: ({ level }) => [{ freq: ladder(level), type: "triangle", dur: 0.15, gain: 0.16, slideTo: ladder(level) * 1.25 }] },
  miss: {
    layers: [
      { freq: 180, type: "sawtooth", dur: 0.3, gain: 0.2, slideTo: 55 },
      { kind: "noise", dur: 0.24, gain: 0.1, freq: 420, q: 0.7, slideTo: 110 }
    ],
    duckMusic: 0.5
  },
  milestone: {
    layers: [0, 4, 7, 12].map((semis, i) => ({ freq: note(semis), type: "triangle" as const, dur: 0.3, gain: 0.18, delay: 0.06 * i, slideTo: 1.5 * note(semis) }))
  },
  gameover: {
    layers: [
      { freq: note(0), type: "triangle", dur: 0.28, gain: 0.14, slideTo: note(-3) },
      { freq: note(-5), type: "triangle", dur: 0.5, gain: 0.14, delay: 0.22, slideTo: note(-12) }
    ],
    priority: 1
  },
  start: {
    layers: [
      { freq: note(0), type: "triangle", dur: 0.12, gain: 0.14 },
      { freq: note(7), type: "triangle", dur: 0.12, gain: 0.14, delay: 0.09 },
      { freq: note(12), type: "sine", dur: 0.28, gain: 0.16, delay: 0.18, slideTo: note(19) }
    ]
  }
};

/** ElevenLabs samples per cue; perfect/good keep their combo pitch ladder through playback rate (capped at an octave). */
const comboRate = (level: number): number => Math.pow(2, Math.min(12, LADDER[Math.min(LADDER.length - 1, Math.max(0, level))] as number) / 24);
export const SAMPLE_CUES: Record<BeatSound, SampleCue> = {
  hop: { ids: ["hop-1", "hop-2"], gain: 0.45 },
  duck: { ids: "duck", gain: 0.45 },
  perfect: { ids: "perfect", gain: 0.6, rate: comboRate },
  good: { ids: "good", gain: 0.5, rate: comboRate },
  miss: { ids: "miss", gain: 0.7 },
  milestone: { ids: "milestone", gain: 0.7 },
  gameover: { ids: "gameover", gain: 0.75 },
  start: { ids: "start", gain: 0.65 }
};
export const TITLE_BED = "music-title";
/** Title bed level into the SFX bus (~-30 LUFS under -1 dBTP cues). */
const TITLE_BED_GAIN = 0.28;

/** Music bus level for a multiplier: intensity = multiplier (§3.6). */
export const musicLevel = (mult: number): number => 0.035 * Math.max(1, Math.min(CONFIG.MAX_MULT, mult));

/** 4-band normalized 132 BPM dance-track FFT spectrum: [subBass, lowMid, hiMid, sparkle] in 0..1. */
export type SpectrumBands = readonly [number, number, number, number];

/** Deterministic 132 BPM dance-track spectrum fallback (kick on beat, syncopated bass, arp mid, 8th-note hi-hat sparkle). */
export function synthDanceSpectrum(beatTime: number, playing: boolean, mult: number): SpectrumBands {
  const beatPos = beatTime / CONFIG.BEAT;
  const f = ((beatPos % 1) + 1) % 1;
  const f8 = (((beatPos * 2) % 1) + 1) % 1;
  const step = ((Math.floor(beatPos) % 8) + 8) % 8;
  const energy = playing ? Math.min(1.2, 0.68 + 0.1 * Math.max(1, mult)) : 0.36;
  const kick = Math.exp(-f * 5.8);
  const bassAmp = 0.35 + 0.65 * Math.exp(-(((beatPos * 1 + 0.5) % 1 + 1) % 1) * 4.2) * (0.65 + 0.06 * (BASS_STEPS[step] ?? 0));
  const arpAmp = 0.3 + 0.7 * Math.exp(-f * 3.4) * (0.55 + 0.035 * (ARP_STEPS[step] ?? 0));
  const hatAmp = 0.25 + 0.75 * Math.exp(-f8 * 8.5);
  return [
    Math.min(1, kick * energy),
    Math.min(1, bassAmp * energy),
    Math.min(1, arpAmp * energy),
    Math.min(1, hatAmp * energy)
  ];
}

export class BeatHopperSound {
  private readonly bank: SynthCueBank<BeatSound>;
  private lastBeat = -1;
  private lastMult = 0;
  private lastCombo = 0;
  private readonly samples: SampleBank | null;
  private titleBed: SampleLoopHandle | null = null;
  private titleOn = true;
  private analyser: AnalyserNode | null = null;
  private fftBins: Uint8Array<ArrayBuffer> | null = null;
  private smoothedBands: [number, number, number, number] = [0.25, 0.25, 0.25, 0.25];
  // Aura3D 6.4.1 `audio.graph` — procedural MetaSounds rhythm synth DSP node triggered on beats & hops
  private readonly rhythmSynthGraph = audio.graph({
    preset: "pluck",
    frequency: 261.63,
    rt60: 1.4,
    gain: 0.62
  });
  private readonly dspBlock = new Float32Array(128);
  private dspPulseEnergy = 0;

  private triggerRhythmGraph(frequencyHz: number, drive = 2.1): void {
    this.rhythmSynthGraph.setParam("osc", "frequency", frequencyHz);
    this.rhythmSynthGraph.setParam("fold", "drive", drive);
    this.rhythmSynthGraph.triggerGate("env", true);
    this.rhythmSynthGraph.renderBlock(this.dspBlock);
    let peak = 0;
    for (let i = 0; i < this.dspBlock.length; i++) {
      const a = Math.abs(this.dspBlock[i]!);
      if (a > peak) peak = a;
    }
    this.dspPulseEnergy = Math.min(1, Math.max(this.dspPulseEnergy * 0.65, peak));
    this.rhythmSynthGraph.triggerGate("env", false);
  }

  constructor(options: { context?: SynthContext; fetchBytes?: (url: string) => Promise<ArrayBuffer>; samples?: boolean } = {}) {
    this.bank = createCueBank<BeatSound>({ cues: CUES, noiseSeed: 0x51a7b3, muteKey: false, ...(options.context ? { context: options.context } : {}) });
    this.samples = options.samples === false ? null : createSampleBank({ base: packBase("beat-hopper"), seed: 0x51a7b3, ...(options.fetchBytes ? { fetchBytes: options.fetchBytes } : {}) });
  }

  /** Sample bank (QA: decoded / failed ids). */
  get sampleBank(): SampleBank | null {
    return this.samples;
  }

  /** True while the ElevenLabs title bed is audible (splash / game-over only). */
  get titleBedOn(): boolean {
    return this.titleBed !== null && this.titleOn;
  }

  get muted(): boolean {
    return this.bank.muted;
  }
  setMuted(value: boolean): void {
    this.bank.setMuted(value);
  }
  /** Must be called from a user gesture. Safe to call repeatedly. */
  async unlock(): Promise<void> {
    if (!(await this.bank.unlock())) return;
    this.attachAnalyser();
    const samples = this.samples;
    if (!samples || samples.attached) return;
    samples.attach(this.bank.context);
    const ids = new Set<string>();
    for (const cue of Object.values(SAMPLE_CUES)) for (const id of allSampleIds(cue)) ids.add(id);
    void samples.preload(ids);
    this.titleBed = samples.loop(TITLE_BED, this.bank.sfxDestination, this.titleOn ? TITLE_BED_GAIN : 0);
  }

  /** Wires a live Web Audio AnalyserNode when running in a real AudioContext (safe no-op on mock contexts). */
  private attachAnalyser(): void {
    if (this.analyser) return;
    const ctx = this.bank.context as (AudioContext & { createAnalyser?: () => AnalyserNode }) | null;
    if (!ctx || typeof ctx.createAnalyser !== "function") return;
    try {
      const node = ctx.createAnalyser();
      node.fftSize = 128;
      node.smoothingTimeConstant = 0.72;
      const dest = (this.bank as unknown as { musicDestination?: AudioNode; sfxDestination?: AudioNode }).musicDestination ?? this.bank.sfxDestination;
      if (dest && typeof (dest as AudioNode).connect === "function") {
        (dest as AudioNode).connect(node);
      }
      this.analyser = node;
      this.fftBins = new Uint8Array(new ArrayBuffer(node.frequencyBinCount));
    } catch {
      /* mock or restricted audio graph */
    }
  }

  /**
   * Live 4-band 132 BPM dance-track spectrum: reads real Web Audio FFT bins when live audio is active and blends
   * cleanly with the deterministic 132 BPM harmonic beat clock so muted/autoplay runs stay tightly beat-synced.
   */
  sampleSpectrum(beatTime: number, playing: boolean, mult: number, reduced = false): SpectrumBands {
    if (reduced) return [0.22, 0.22, 0.22, 0.22];
    const synth = synthDanceSpectrum(beatTime, playing, mult);
    let live: SpectrumBands | null = null;
    if (this.analyser && this.fftBins && this.bank.running && !this.bank.muted) {
      try {
        this.analyser.getByteFrequencyData(this.fftBins);
        const avg = (lo: number, hi: number): number => {
          let sum = 0;
          const end = Math.min(hi, this.fftBins!.length);
          for (let i = lo; i < end; i++) sum += this.fftBins![i]! / 255;
          return end > lo ? Math.min(1, (sum / (end - lo)) * 1.85) : 0;
        };
        const b0 = avg(0, 4);
        const b1 = avg(4, 12);
        const b2 = avg(12, 28);
        const b3 = avg(28, 56);
        if (b0 + b1 + b2 + b3 > 0.04) live = [b0, b1, b2, b3];
      } catch { /* analyser optional */ }
    }
    for (let i = 0; i < 4; i++) {
      const dspBoost = i >= 1 ? this.dspPulseEnergy * 0.14 : this.dspPulseEnergy * 0.08;
      const target = live ? Math.min(1, live[i]! * 0.62 + synth[i]! * 0.52 + dspBoost) : Math.min(1, synth[i]! + dspBoost);
      this.smoothedBands[i] = this.smoothedBands[i]! * 0.42 + target * 0.58;
    }
    this.dspPulseEnergy *= 0.88;
    return [this.smoothedBands[0], this.smoothedBands[1], this.smoothedBands[2], this.smoothedBands[3]];
  }
  play(sound: BeatSound, level = 0): void {
    const samples = this.samples;
    const cue = SAMPLE_CUES[sound];
    if (samples && samples.attached) {
      const id = samples.pick(sampleIds(cue, level));
      if (samples.isReady(id)) {
        if (this.bank.muted || !this.bank.running) return;
        if (samples.play(id, this.bank.sfxDestination, { gain: cue.gain ?? 1, rate: cue.rate ? cue.rate(level) : 1 }) && sound === "miss") this.bank.duck(0.5, 300);
        return;
      }
      void samples.load(id);
    }
    this.bank.play(sound, { level });
  }
  setMusicLevel(level: number): void {
    this.bank.setMusicLevel(level);
  }
  /** Beats scheduled since load (QA + tests). */
  beatsScheduled = 0;

  /**
   * One call per rendered frame with the previous and current sim frame: plays diff cues and schedules one bass + arp
   * step per elapsed sim beat. Restart (beat going backwards) re-arms the scheduler without scheduling a burst.
   */
  onFrame(prev: FrameState | null, next: FrameState): void {
    for (const event of diffSounds(prev, next)) {
      this.play(event.sound, event.level);
      if (event.sound === "hop") this.triggerRhythmGraph(392, 2.0);
      else if (event.sound === "perfect") this.triggerRhythmGraph(ladder(event.level), 2.8);
      else if (event.sound === "good") this.triggerRhythmGraph(ladder(event.level) * 0.75, 2.2);
      else if (event.sound === "milestone") this.triggerRhythmGraph(note(12), 3.2);
    }
    this.lastCombo = next.combo;
    const title = next.phase === "splash" || next.phase === "gameOver";
    if (title !== this.titleOn) {
      this.titleOn = title;
      this.titleBed?.setGain(title ? TITLE_BED_GAIN : 0, title ? 0.8 : 0.12);
    }
    if (next.mult !== this.lastMult) {
      this.lastMult = next.mult;
      this.setMusicLevel(next.phase === "playing" || next.phase === "bursting" ? musicLevel(next.mult) : 0.02);
    }
    if (next.beatIndex < this.lastBeat) this.lastBeat = next.beatIndex - 1;
    if (next.phase !== "playing" && next.phase !== "bursting") {
      this.lastBeat = next.beatIndex;
      return;
    }
    if (next.beatIndex > this.lastBeat) {
      const step = ((next.beatIndex % 8) + 8) % 8;
      this.triggerRhythmGraph(note(ARP_STEPS[step] as number), 1.9 + Math.min(1.2, next.mult * 0.2));
    }
    const ctx = this.bank.context;
    if (!ctx || !this.bank.running) {
      this.lastBeat = next.beatIndex;
      return;
    }
    const from = Math.max(this.lastBeat + 1, next.beatIndex - 1);
    for (let b = from; b <= next.beatIndex; b++) this.scheduleStep(b, ctx.currentTime + 0.03 + (b - from) * CONFIG.BEAT);
    this.lastBeat = next.beatIndex;
  }

  /**
   * One 8-step 132 BPM pattern position: bass always, arp from x1, octave layer from x3, fifth from x5,
   * plus progressive combo-milestone synth stems layered at 10x / 25x / 50x combos.
   */
  private scheduleStep(beat: number, at: number): void {
    const step = ((beat % 8) + 8) % 8;
    const mult = Math.max(1, this.lastMult);
    const combo = Math.max(0, this.lastCombo);
    const arpSemi = ARP_STEPS[step] as number;
    this.bank.voice({ type: "sine", freq: bassNote(BASS_STEPS[step] as number), at, dur: CONFIG.BEAT * 0.85, gain: 0.1, bus: "music" });
    this.bank.voice({ type: "triangle", freq: note(arpSemi), at, dur: CONFIG.BEAT * 0.5, gain: 0.05, bus: "music" });
    if (mult >= 3) this.bank.voice({ type: "sine", freq: note(arpSemi + 12), at, dur: CONFIG.BEAT * 0.4, gain: 0.03, bus: "music" });
    if (mult >= 5) this.bank.voice({ type: "triangle", freq: note(arpSemi + 7), at: at + CONFIG.BEAT / 2, dur: CONFIG.BEAT * 0.3, gain: 0.025, bus: "music" });
    // Progressive 132 BPM combo stems (10x warm syncopated chord pad, 25x bright lead counter-arp, 50x high shimmer).
    if (combo >= 10) this.bank.voice({ type: "sawtooth", freq: bassNote((BASS_STEPS[step] as number) + 12), at: at + CONFIG.BEAT * 0.25, dur: CONFIG.BEAT * 0.35, gain: 0.022, bus: "music" });
    if (combo >= 25) this.bank.voice({ type: "triangle", freq: note(arpSemi + 19), at: at + CONFIG.BEAT * 0.5, dur: CONFIG.BEAT * 0.28, gain: 0.024, bus: "music" });
    if (combo >= 50) this.bank.voice({ type: "sine", freq: note(arpSemi + 24), at: at + CONFIG.BEAT * 0.75, dur: CONFIG.BEAT * 0.22, gain: 0.026, bus: "music" });
    this.beatsScheduled++;
  }

  async suspend(): Promise<void> {
    const ctx = this.bank.context as (SynthContext & { state?: string; suspend?: () => Promise<void> }) | null;
    if (!ctx) return;
    try {
      if (ctx.state === "running") await ctx.suspend?.();
    } catch { /* the context is closed */ }
  }
  async resume(): Promise<void> {
    const ctx = this.bank.context as (SynthContext & { state?: string; resume?: () => Promise<void> }) | null;
    if (!ctx) return;
    try {
      if (ctx.state === "suspended") await ctx.resume?.();
    } catch { /* the context is closed */ }
  }
  dispose(): void {
    this.titleBed?.stop(0);
    this.titleBed = null;
    this.bank.dispose();
  }
}