/**
 * Runner-game audio: a thin wrapper over the `@aura3d/engine/audio` synth kit. One cue per game event, an optional
 * step-sequenced music bed, silent until the first user gesture calls `unlock()`. Effects are triggered from state
 * diffs the renderer observes (`SoundDiff`), never from the simulation; the noise buffer is seeded, never Math.random.
 */
import { createCueBank, createStepSequencer, type CueSpec, type StepSequencer, type StepSequencerOptions, type SynthContext, type SynthCueBank } from "@aura3d/engine/audio";
import { createSampleBank, type SampleBank } from "./sample-bank";

/** One sampled cue: a pack id (or 2-3 variants picked at random, seeded), its level and optional pitch by `level`. */
export interface SampleCue {
  /** One id, variants picked at random (seeded), or a function of the event level (e.g. shield up vs break). */
  readonly ids: string | readonly string[] | ((level: number) => string | readonly string[]);
  /** Ids to preload on unlock when `ids` is a function. Default: none (each loads on first use, synth covers it). */
  readonly preload?: readonly string[];
  /** Linear gain into the SFX bus. Default 1. */
  readonly gain?: number;
  /** Playback rate from the event level (e.g. a combo pitch ladder). Default 1. */
  readonly rate?: (level: number) => number;
}

/** The candidate ids a cue resolves to for one event level. */
export const sampleIds = (cue: SampleCue, level = 0): readonly string[] => {
  const ids = typeof cue.ids === "function" ? cue.ids(level) : cue.ids;
  return typeof ids === "string" ? [ids] : ids;
};

/** Every id a cue may play (for preloading). */
export const allSampleIds = (cue: SampleCue): readonly string[] => (typeof cue.ids === "function" ? cue.preload ?? [] : sampleIds(cue));

/**
 * Packed sample audio (ElevenLabs files under `/packs/<game>/`). Cues listed here play the sample once it is decoded;
 * until then (or if it fails to load) the synth cue of the same name plays. With `music`, the looping bed replaces the
 * step sequencer; the sequencer only starts if the bed fails to load.
 */
export interface GameSoundSamples<S extends string> {
  /** URL prefix ending in "/", e.g. `packBase("number-surge")`. */
  readonly base: string;
  readonly cues: Partial<Record<S, SampleCue>>;
  readonly music?: { readonly id: string; readonly gain?: number };
  readonly fetchBytes?: (url: string) => Promise<ArrayBuffer>;
  readonly seed?: number;
}

/** One sound event derived from a sim-state diff; `level` carries combo/phrase context to the cue layers. */
export interface SoundEvent<S extends string> {
  sound: S;
  level: number;
}

/** The state-diff contract every game's `audio.ts` implements (pure, unit-tested). */
export type SoundDiff<F, S extends string> = (prev: F | null, next: F) => SoundEvent<S>[];

export interface GameSoundOptions<S extends string> {
  readonly cues: Record<S, CueSpec>;
  readonly bpm?: number;
  /** Music bed; omit for games that schedule their own notes (e.g. from sim beat diffs). */
  readonly sequence?: StepSequencerOptions["step"];
  readonly stepsPerBeat?: number;
  readonly noiseSeed?: number;
  /** For tests and offline rendering; the game lets the shared AudioContextManager create the real one. */
  readonly context?: SynthContext;
  /** Optional sampled cues + music bed; omit for the pure-synth path. */
  readonly samples?: GameSoundSamples<S>;
}

export class GameSound<S extends string> {
  private readonly bank: SynthCueBank<S>;
  private music: StepSequencer | null = null;
  private readonly sampleBank: SampleBank | null;
  private bed: ReturnType<SampleBank["loop"]> | null = null;

  constructor(private readonly options: GameSoundOptions<S>) {
    this.bank = createCueBank<S>({ cues: options.cues, noiseSeed: options.noiseSeed ?? 0x2f6e2b1, muteKey: false, ...(options.context ? { context: options.context } : {}) });
    const samples = options.samples;
    this.sampleBank = samples
      ? createSampleBank({ base: samples.base, ...(samples.fetchBytes ? { fetchBytes: samples.fetchBytes } : {}), ...(samples.seed !== undefined ? { seed: samples.seed } : {}) })
      : null;
  }

  /** The sample bank when `samples` is configured (QA: which ids decoded or failed). */
  get samples(): SampleBank | null {
    return this.sampleBank;
  }

  /** True while the step sequencer is the music. */
  get sequencerRunning(): boolean {
    return this.music !== null;
  }

  /** True while the ElevenLabs bed (not the sequencer) is the music. */
  get bedPlaying(): boolean {
    return this.bed !== null;
  }

  get muted(): boolean {
    return this.bank.muted;
  }

  setMuted(value: boolean): void {
    this.bank.setMuted(value);
  }

  /** Must be called from a user gesture (first pointer/key). Safe to call repeatedly. */
  async unlock(): Promise<void> {
    if (!(await this.bank.unlock())) return;
    if (this.sampleBank) this.startSamples(this.sampleBank, this.options.samples as GameSoundSamples<S>);
    else this.startMusic();
  }

  play(sound: S, level = 0): void {
    if (this.sampleBank && this.playSample(this.sampleBank, sound, level)) return;
    this.bank.play(sound, { level });
  }

  /** Music is loudest while playing and dips on the splash and game-over cards. */
  setIntensity(level: "title" | "play" | "over"): void {
    this.setMusicLevel(level === "play" ? 0.1 : level === "title" ? 0.045 : 0.02);
  }

  setMusicLevel(level: number): void {
    this.bank.setMusicLevel(level);
  }

  setBpm(bpm: number): void {
    this.music?.setBpm(bpm);
  }

  /** Pause the whole audio graph (hidden tab / pause). The context clock stands still while suspended, so no notes pile up. */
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
    this.bed?.stop(0);
    this.bed = null;
    this.music?.stop();
    this.music = null;
    this.bank.dispose();
  }

  private playSample(bank: SampleBank, sound: S, level: number): boolean {
    const cue = this.options.samples?.cues[sound];
    const ctx = this.bank.context as (SynthContext & { state?: string }) | null;
    if (!cue || !ctx) return false;
    const id = bank.pick(sampleIds(cue, level));
    if (!bank.isReady(id)) {
      void bank.load(id);
      return false; // the synth cue covers the moment until the sample is decoded
    }
    if (this.bank.muted || ctx.state !== "running") return true;
    const played = bank.play(id, this.bank.sfxDestination, { gain: cue.gain ?? 1, rate: cue.rate ? cue.rate(level) : 1 });
    const duck = this.options.cues[sound]?.duckMusic;
    if (played && duck !== undefined) {
      if (typeof duck === "number") this.bank.duck(duck, 300);
      else this.bank.duck(duck.amount, duck.ms);
    }
    return true;
  }

  private startSamples(bank: SampleBank, samples: GameSoundSamples<S>): void {
    if (bank.attached) return;
    bank.attach(this.bank.context);
    const ids = new Set<string>();
    for (const cue of Object.values(samples.cues) as (SampleCue | undefined)[]) {
      if (cue) for (const id of allSampleIds(cue)) ids.add(id);
    }
    void bank.preload(ids);
    if (!samples.music) {
      this.startMusic();
      return;
    }
    this.setIntensity("title");
    const bed = bank.loop(samples.music.id, this.bank.musicDestination, samples.music.gain ?? 1);
    this.bed = bed;
    void bed.started.then((ok) => {
      if (ok || this.bed !== bed) return;
      this.bed = null;
      this.startMusic(); // the bed failed to load: fall back to the step sequencer
    });
  }

  private startMusic(): void {
    if (this.music || !this.options.sequence) return;
    this.setIntensity("title");
    this.music = createStepSequencer(this.bank as unknown as SynthCueBank<string>, {
      bpm: this.options.bpm ?? 120,
      ...(this.options.stepsPerBeat !== undefined ? { stepsPerBeat: this.options.stepsPerBeat } : {}),
      step: this.options.sequence
    });
    this.music.start();
  }
}

export function createGameSound<S extends string>(options: GameSoundOptions<S>): GameSound<S> {
  return new GameSound(options);
}