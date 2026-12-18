/**
 * Polarity Orbs audio: ElevenLabs samples and a 126 BPM music bed from `/packs/polarity-orbs/`
 * (apps/showcase-polarity-orbs/audio/elevenlabs.spec.json), with the synth cues and step sequencer below as the
 * fallback until a sample decodes. One cue per game event, derived from sim-state diffs (never fired from
 * the sim; the sim never reads the music clock). Silent until the first user gesture unlocks it; mute persists in main.ts.
 */
import { audio } from "@aura3d/engine";
import { noteFrom } from "@aura3d/engine/audio";
import { createGameSound, type GameSound, type GameSoundOptions, type GameSoundSamples, type SoundEvent } from "../../../examples/shared/runner-kit/audio-kit";
import { packBase } from "../../../examples/shared/runner-kit/sample-bank";
import type { GameState } from "./sim";

export const BPM = 126;

export type PolaritySound = "flip" | "collect" | "wrong" | "powerup" | "milestone" | "gameover" | "start" | "block" | "burst";

/** The slice of sim state the diff reads (plain data; unit tested). */
export interface FrameState {
  phase: string;
  lives: number;
  combo: number;
  mult: number;
  score: number;
  flips: number;
  orbsCollected: number;
  wrongs: number;
  shieldBlocks: number;
  powerupsTaken: number;
  milestones: number;
}

export function frameStateOf(o: GameState): FrameState {
  return {
    phase: o.phase, lives: o.lives, combo: o.combo, mult: o.mult, score: o.score,
    flips: o.flips, orbsCollected: o.orbsCollected, wrongs: o.wrongs,
    shieldBlocks: o.shieldBlocks, powerupsTaken: o.powerupsTaken, milestones: o.milestones
  };
}

/** Pure state diff: every sim event maps to exactly one cue. */
export function diffSounds(prev: FrameState | null, next: FrameState): SoundEvent<PolaritySound>[] {
  const out: SoundEvent<PolaritySound>[] = [];
  if (!prev) return out;
  if (prev.phase === "splash" && next.phase === "playing") out.push({ sound: "start", level: 0 });
  if (next.phase === "bursting" && prev.phase !== "bursting") out.push({ sound: "burst", level: 0 });
  if (next.phase === "gameOver" && prev.phase !== "gameOver") out.push({ sound: "gameover", level: 0 });
  if (next.phase !== "playing" && next.phase !== "bursting") return out;
  if (next.milestones > prev.milestones) out.push({ sound: "milestone", level: 0 });
  if (next.flips > prev.flips) out.push({ sound: "flip", level: 0 });
  if (next.orbsCollected > prev.orbsCollected) out.push({ sound: "collect", level: next.combo });
  if (next.wrongs > prev.wrongs) out.push({ sound: "wrong", level: 0 });
  if (next.shieldBlocks > prev.shieldBlocks) out.push({ sound: "block", level: 0 });
  if (next.powerupsTaken > prev.powerupsTaken) out.push({ sound: "powerup", level: 0 });
  return out;
}

const note = noteFrom(523.25); // C5
/** Minor-pentatonic ladder: the collect pitch climbs with the combo. */
const LADDER = [0, 3, 5, 7, 10, 12, 15, 17, 19, 22, 24];
const ARP = [0, 7, 3, 10, 7, 12, 10, 5, 3, 10, 7, 14, 10, 7, 5, 0];
const BASS = [-12, -5, -8, -10];

const ladder = (level: number): number => note(LADDER[Math.min(LADDER.length - 1, Math.max(0, level))] as number);

export const CUES: GameSoundOptions<PolaritySound>["cues"] = {
  flip: {
    layers: [
      { freq: 300, type: "square", dur: 0.12, gain: 0.1, slideTo: 620 },
      { freq: 450, type: "sine", dur: 0.18, gain: 0.12, delay: 0.04, slideTo: 940 }
    ]
  },
  collect: { layers: ({ level }) => [{ freq: ladder(level), type: "triangle", dur: 0.15, gain: 0.2, slideTo: ladder(level) * 1.5 }] },
  wrong: {
    layers: [
      { freq: 190, type: "sawtooth", dur: 0.32, gain: 0.2, slideTo: 55 },
      { kind: "noise", dur: 0.26, gain: 0.11, freq: 430, q: 0.7, slideTo: 110 }
    ],
    duckMusic: 0.5
  },
  block: {
    layers: [
      { freq: 420, type: "square", dur: 0.16, gain: 0.12, slideTo: 760 },
      { kind: "noise", dur: 0.2, gain: 0.08, freq: 2300, q: 3 }
    ]
  },
  powerup: {
    layers: [
      { freq: 620, type: "sine", dur: 0.22, gain: 0.17, slideTo: 1320 },
      { freq: 930, type: "triangle", dur: 0.25, gain: 0.11, delay: 0.05, slideTo: 1850 }
    ]
  },
  milestone: {
    layers: [0, 4, 7, 12].map((semis, i) => ({ freq: note(semis), type: "triangle" as const, dur: 0.3, gain: 0.18, delay: 0.06 * i, slideTo: 1.5 * note(semis) }))
  },
  burst: {
    layers: [
      { freq: 250, type: "sawtooth", dur: 0.5, gain: 0.24, slideTo: 40 },
      { kind: "noise", dur: 0.55, gain: 0.2, freq: 900, q: 0.6, slideTo: 80 },
      { freq: 120, type: "sine", dur: 0.6, gain: 0.18, slideTo: 30, delay: 0.02 }
    ],
    priority: 1,
    duckMusic: { amount: 0.8, ms: 900 }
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

/** ElevenLabs samples; `collect` keeps its combo pitch ladder through playback rate (capped at an octave). */
export const SAMPLES: GameSoundSamples<PolaritySound> = {
  base: packBase("polarity-orbs"),
  music: { id: "music-main", gain: 3 },
  cues: {
    flip: { ids: ["flip-1", "flip-2"], gain: 0.45 },
    collect: { ids: "collect", gain: 0.55, rate: (level) => Math.pow(2, Math.min(12, LADDER[Math.min(LADDER.length - 1, Math.max(0, level))] as number) / 24) },
    wrong: { ids: "wrong", gain: 0.75 },
    block: { ids: "block", gain: 0.65 },
    powerup: { ids: "powerup", gain: 0.7 },
    milestone: { ids: "milestone", gain: 0.7 },
    burst: { ids: "burst", gain: 0.85 },
    gameover: { ids: "gameover", gain: 0.75 },
    start: { ids: "start", gain: 0.65 }
  }
};

/** Aura3D 6.4.1 MetaSounds procedural magnetic-pulse DSP graph triggered on polarity flip & orb pickup. */
export const magneticPulseGraph = audio.graph({
  preset: "pluck",
  frequency: 330,
  rt60: 0.95,
  gain: 0.62
});

export function triggerMagneticPulseGraph(cue: PolaritySound, level = 0): number {
  const freq =
    cue === "collect" ? ladder(level) :
    cue === "flip" ? 440 :
    cue === "powerup" ? note(12) :
    cue === "milestone" ? note(15) :
    cue === "wrong" || cue === "burst" ? 185 :
    note(7);
  const cutoff = cue === "flip" ? 3400 : cue === "collect" ? 3000 : 2200;
  const gain = cue === "wrong" ? 0.45 : 0.68;
  magneticPulseGraph.setParam("osc", "frequency", freq);
  magneticPulseGraph.setParam("flt", "frequency", cutoff);
  magneticPulseGraph.setParam("out", "gain", gain);
  magneticPulseGraph.triggerGate("env", true);
  const block = magneticPulseGraph.renderBlock();
  magneticPulseGraph.triggerGate("env", false);
  let sumSq = 0;
  for (let i = 0; i < block.length; i++) sumSq += block[i]! * block[i]!;
  return Math.sqrt(sumSq / Math.max(1, block.length));
}

export function createPolaritySound(options: { context?: Parameters<typeof createGameSound>[0]["context"]; samples?: GameSoundSamples<PolaritySound> | false } = {}): GameSound<PolaritySound> {
  const base = createGameSound<PolaritySound>({
    cues: CUES,
    bpm: BPM,
    noiseSeed: 0x504f4c52,
    ...(options.context ? { context: options.context } : {}),
    ...(options.samples === false ? {} : { samples: options.samples ?? SAMPLES }),
    sequence: (n, at, eighth, voice) => {
      voice({ type: "triangle", freq: note(ARP[n % ARP.length] as number), at, dur: 0.9 * eighth, gain: 0.06 });
      if (n % 2 === 0) voice({ type: "sine", freq: note(BASS[(n / 2) % BASS.length] as number), at, dur: 1.8 * eighth, gain: 0.09 });
    }
  });
  const origPlay = base.play.bind(base);
  base.play = (cue: PolaritySound, level = 0): void => {
    triggerMagneticPulseGraph(cue, level);
    origPlay(cue, level);
  };
  return base;
}