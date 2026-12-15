/**
 * Sound effects and music on the shared `@aura3d/engine/audio` cue bank: pickups, jump, landing, hits, surge and
 * flight whooshes, plus a looping music bed. Each effect plays its ElevenLabs sample (apps/showcase-serpentine-sky-run-port/
 * audio/elevenlabs.spec.json, `/packs/serpentine-sky-run/`) once decoded; until then (or if it fails to load) the
 * synthesised layers below play. The bed sits on the bank's music bus, so mute covers it, and the bank's
 * `AudioContextManager` suspends the context while the tab is hidden.
 * The context is created on the first key press or click so browsers allow it. The cue definitions are the
 * original hand-written tone and noise calls expressed as layers; `tests/unit/saiyan-snake-way-port/sfx-kit.test.ts`
 * replays the original implementation and this one against the same fake context and compares the automation.
 */
import { createCueBank, type CueSpec, type NoiseLayer, type SynthContext, type ToneLayer } from "@aura3d/engine/audio";
import { createSampleBank, packBase, type SampleLoopHandle } from "../shared/runner-kit/sample-bank";

export interface Sfx {
  unlock(): void;
  toggleMute(): boolean;
  pickup(chain: number): void;
  jump(): void;
  land(): void;
  hit(): void;
  surge(rung: number): void;
  whoosh(): void;
  fall(): void;
  fanfare(): void;
}

export type SfxCue = "pickup" | "jump" | "land" | "hit" | "surge" | "whoosh" | "fall" | "fanfare";

const tone = (freq: number, to: number, dur: number, type: OscillatorType, gain: number, delay = 0): ToneLayer => ({
  freq,
  slideTo: to,
  dur,
  type,
  gain,
  delay,
  attack: 0.012
});

const noise = (dur: number, from: number, to: number, gain: number, delay = 0): NoiseLayer => ({
  kind: "noise",
  dur,
  freq: from,
  slideTo: to,
  gain,
  delay,
  q: 0.9,
  type: "bandpass",
  attack: dur * 0.25,
  loop: true
});

export const SFX_CUES: Readonly<Record<SfxCue, CueSpec>> = {
  pickup: {
    layers: ({ level }) => {
      const base = 660 * Math.pow(2, Math.min(level, 12) / 12);
      return [tone(base, base * 1.5, 0.12, "triangle", 0.1), tone(base * 2, base * 2.4, 0.09, "sine", 0.05, 0.04)];
    }
  },
  jump: { layers: [tone(280, 520, 0.16, "square", 0.04), noise(0.14, 900, 2200, 0.05)] },
  land: { layers: [tone(140, 70, 0.1, "sine", 0.12), noise(0.08, 500, 200, 0.05)] },
  hit: { layers: [tone(180, 55, 0.28, "sawtooth", 0.1), noise(0.22, 1400, 180, 0.12)] },
  surge: {
    layers: ({ level }) => [noise(0.5, 300, 3200, 0.12 + level * 0.015), tone(120, 340 + level * 40, 0.45, "sawtooth", 0.05)]
  },
  whoosh: { layers: [noise(0.7, 400, 2600, 0.1)] },
  fall: { layers: [tone(520, 70, 1.2, "sine", 0.1), noise(1.1, 2400, 200, 0.07)] },
  fanfare: { layers: [523, 659, 784, 1047].map((f, i) => tone(f, f * 1.01, 0.4, "triangle", 0.09, i * 0.12)) }
};

/** ElevenLabs sample per cue and its level (linear, into the bank's SFX bus). */
export const SFX_SAMPLES: Readonly<Record<SfxCue, { id: string; gain: number }>> = {
  pickup: { id: "pickup", gain: 0.45 }, jump: { id: "jump", gain: 0.45 }, land: { id: "land", gain: 0.45 }, hit: { id: "hit", gain: 0.7 },
  surge: { id: "surge", gain: 0.6 }, whoosh: { id: "whoosh", gain: 0.5 }, fall: { id: "fall", gain: 0.6 }, fanfare: { id: "fanfare", gain: 0.75 }
};
export const MUSIC_BED = "music-main";
/** Music bus level: with the 0.5 master the -16 LUFS bed lands near -28 LUFS under the effects. */
const MUSIC_LEVEL = 0.5;

export function createSfx(options: { readonly context?: SynthContext; readonly fetchBytes?: (url: string) => Promise<ArrayBuffer>; readonly samples?: boolean } = {}): Sfx & { dispose(): void } {
  const bank = createCueBank<SfxCue>({
    cues: SFX_CUES,
    masterGain: 0.5,
    sfxGain: 1,
    muteKey: false,
    noiseSeed: 1234567,
    ...(options.context ? { context: options.context } : {})
  });
  const samples = options.samples === false ? null : createSampleBank({ base: packBase("serpentine-sky-run"), seed: 1234567, ...(options.fetchBytes ? { fetchBytes: options.fetchBytes } : {}) });
  let disposed = false;
  let music: SampleLoopHandle | undefined;
  const unlock = async (): Promise<void> => {
    if (disposed || !(await bank.unlock()) || disposed || !samples || samples.attached) return;
    samples.attach(bank.context);
    void samples.preload(Object.values(SFX_SAMPLES).map((s) => s.id));
    bank.setMusicLevel(MUSIC_LEVEL);
    music = samples.loop(MUSIC_BED, bank.musicDestination, 1);
  };
  const play = (cue: SfxCue, level = 0): void => {
    const sample = SFX_SAMPLES[cue];
    if (samples && samples.attached && samples.isReady(sample.id)) {
      if (bank.muted || !bank.running) return;
      // the pickup chain keeps its rising pitch (semitones up to an octave), the surge rung gets a little brighter
      const rate = cue === "pickup" ? Math.pow(2, Math.min(level, 12) / 24) : cue === "surge" ? 1 + Math.min(level, 6) * 0.02 : 1;
      samples.play(sample.id, bank.sfxDestination, { gain: sample.gain, rate });
      return;
    }
    if (samples?.attached) void samples.load(sample.id);
    bank.play(cue, { level });
  };
  return {
    unlock() { void unlock(); },
    dispose() {
      disposed = true;
      music?.stop(0);
      music = undefined;
      bank.dispose();
    },
    toggleMute: () => bank.toggleMute(),
    pickup(chain) { play("pickup", chain); },
    jump() { play("jump"); },
    land() { play("land"); },
    hit() { play("hit"); },
    surge(rung) { play("surge", rung); },
    whoosh() { play("whoosh"); },
    fall() { play("fall"); },
    fanfare() { play("fanfare"); }
  };
}
