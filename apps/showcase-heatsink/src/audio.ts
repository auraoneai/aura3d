/**
 * Thermal Drift sound (audit C22): one cue bank on the page's AudioContextManager, a throttle-driven engine loop and
 * a boost whoosh on the bank's sfx bus, hit and pickup cues, M to mute, and unlock on the first gesture.
 * Presentation only: it never touches the simulation. The engine bed sits at 90-300 Hz under a low-pass and fades
 * out whenever the race is not running, so no fixed-level drone plays under a menu (lessons: game-audio buzz).
 */
import { audio } from "@aura3d/engine";
import { AudioContextManager, createCueBank, createToneLoop, type CueSpec, type ToneLayer } from "@aura3d/engine/audio";
import { createPackAudio, type PackVoice } from "../../showcase-port-shared/pack-audio";
import type { SimEvent } from "./sim";

const tone = (freq: number, dur: number, type: OscillatorType, gain: number, slideTo?: number, delay = 0): ToneLayer =>
  ({ freq, dur, type, gain, attack: 0.008, delay, ...(slideTo !== undefined ? { slideTo } : {}) });

export const CUES = {
  laser: { layers: [tone(620, 0.09, "sawtooth", 0.05, 145)], cooldownMs: 60, maxConcurrent: 3 },
  shock: { layers: [tone(220, 0.38, "triangle", 0.12, 42), { kind: "noise", dur: 0.3, gain: 0.08, freq: 600, slideTo: 120 }], priority: 1 },
  chime: { layers: ({ level }) => [tone(level || 540, 0.18, "sine", 0.07, (level || 540) * 1.45)] },
  tick: { layers: [tone(440, 0.16, "square", 0.05)] },
  go: { layers: [tone(880, 0.45, "square", 0.06), tone(1320, 0.5, "triangle", 0.05, undefined, 0.02)], priority: 1 },
  lap: { layers: [523, 659, 784].map((f, i) => tone(f, 0.35, "triangle", 0.08, undefined, i * 0.09)) },
  finish: { layers: [523, 659, 784, 1047].map((f, i) => tone(f, 0.5, "triangle", 0.09, undefined, i * 0.11)), priority: 1 },
  takedown: { layers: [tone(820, 0.2, "triangle", 0.08, 1200), { kind: "noise", dur: 0.25, gain: 0.07, freq: 900, slideTo: 200 }], priority: 1 },
  hit: { layers: [tone(330, 0.08, "square", 0.04, 220)], cooldownMs: 80 },
  damage: { layers: [tone(160, 0.28, "sawtooth", 0.09, 60), { kind: "noise", dur: 0.22, gain: 0.1, freq: 500, slideTo: 90 }], priority: 1, cooldownMs: 120 },
  scrape: { layers: [{ kind: "noise", dur: 0.35, gain: 0.07, freq: 2400, q: 1.4, slideTo: 1200 }], cooldownMs: 250 },
  warning: { layers: [tone(980, 0.12, "square", 0.05), tone(980, 0.12, "square", 0.05, undefined, 0.18)], priority: 1, cooldownMs: 400 },
  pickup: { layers: [tone(660, 0.12, "triangle", 0.07), tone(990, 0.16, "triangle", 0.06, undefined, 0.07)] },
  whoosh: { layers: [{ kind: "noise", dur: 0.45, gain: 0.06, freq: 700, q: 0.8, slideTo: 2600, attack: 0.08 }], cooldownMs: 300 },
  lose: { layers: [tone(392, 0.3, "triangle", 0.08), tone(311, 0.45, "triangle", 0.08, undefined, 0.22)], priority: 1 }
} satisfies Record<string, CueSpec>;
export type CueName = keyof typeof CUES;

/** Which cue a simulation event plays (null: silent). */
export function cueForEvent(event: SimEvent): { cue: CueName; level?: number } | null {
  switch (event.type) {
    case "countdown": return { cue: "tick" };
    case "go": return { cue: "go" };
    case "lap": return { cue: "lap" };
    case "finish": return { cue: event.result.outcome === "eliminated" ? "lose" : "finish" };
    case "takedown": return { cue: "takedown" };
    case "hit": return { cue: "hit" };
    case "incoming": return { cue: "warning" };
    case "evaded": return { cue: "chime", level: 720 };
    case "damage": return { cue: "damage" };
    case "scrape": return { cue: "scrape" };
    case "bump": return { cue: "damage" };
    case "pickup": return { cue: "pickup" };
    case "barrel": return { cue: "damage" };
    case "destroyed": return { cue: "lose" };
    case "respawn": return { cue: "chime", level: 440 };
    case "eliminated": return event.player ? null : { cue: "chime", level: 300 };
    case "overheat": return { cue: "warning" };
    case "shock": return { cue: "shock" };
    case "roll": return { cue: "whoosh" };
    case "mine": return { cue: "chime", level: 440 };
    case "missile": return { cue: "chime", level: 660 };
    case "item": return { cue: "chime", level: 780 };
    case "laser": return { cue: "laser" };
    default: return null;
  }
}

/**
 * ElevenLabs pack (apps/showcase-heatsink/audio/elevenlabs.spec.json). Each cue plays its sample on the bank's SFX bus
 * once decoded; the synth cue above stays as the fallback. `chime` maps by its `level`: menu selects (520-640),
 * respawn and mine (440), missile (660), evade (720), item (780) and a rival elimination (300).
 */
const CUE_SAMPLES: Readonly<Partial<Record<CueName, { readonly id: string; readonly gain: number }>>> = {
  laser: { id: "laser", gain: 0.35 },
  shock: { id: "shock", gain: 0.7 },
  tick: { id: "tick", gain: 0.5 },
  go: { id: "go", gain: 0.6 },
  lap: { id: "lap", gain: 0.55 },
  finish: { id: "finish", gain: 0.7 },
  takedown: { id: "takedown", gain: 0.7 },
  hit: { id: "hit", gain: 0.35 },
  damage: { id: "damage", gain: 0.6 },
  scrape: { id: "scrape", gain: 0.5 },
  warning: { id: "warning", gain: 0.45 },
  pickup: { id: "pickup", gain: 0.5 },
  whoosh: { id: "whoosh", gain: 0.55 },
  lose: { id: "lose", gain: 0.6 }
};
export function chimeSample(level: number | undefined): string {
  const l = level ?? 540;
  if (l <= 320) return "rival-out";
  if (l === 440) return "respawn";
  if (l >= 770) return "item";
  if (l >= 700) return "evaded";
  if (l === 660) return "item";
  return "ui-select";
}
const PACK_IDS: readonly string[] = [
  ...Object.values(CUE_SAMPLES).map((c) => c!.id), "rival-out", "respawn", "item", "evaded", "ui-select", "engine-loop", "music-bed"
];
const MUSIC_LEVEL = 0.3;

export interface EngineFrame {
  readonly racing: boolean;
  readonly speedKmh: number;
  readonly boosting: boolean;
  readonly heat01?: number;
  readonly dronePos?: readonly [number, number, number];
  readonly cameraPos?: readonly [number, number, number];
}

export interface ThermalDriftAudio {
  install(): void;
  unlock(): void;
  toggleMute(): boolean;
  readonly muted: boolean;
  events(events: readonly SimEvent[]): void;
  play(cue: CueName, level?: number): void;
  update(frame: EngineFrame): void;
}

export function createThermalDriftAudio(onMuteChange?: (muted: boolean) => void): ThermalDriftAudio {
  if (typeof window === "undefined" || typeof AudioContext === "undefined") {
    return { install() {}, unlock() {}, toggleMute: () => true, muted: true, events() {}, play() {}, update() {} };
  }
  const bank = createCueBank({ cues: CUES, manager: new AudioContextManager(), masterGain: 0.7, sfxGain: 1, muteKey: "KeyM" });
  // Aura3D 6.4.1 `audio.acoustics` — thermal drift industrial canyon/tunnel acoustics modulating engine filter & reflection tail
  const trackAcoustics = audio.acoustics({
    walls: [
      { id: "canyon-wall-left", center: [-11.3, 4.5, -18], normal: [1, 0, 0], widthMeters: 80, heightMeters: 9, material: "concrete" },
      { id: "canyon-wall-right", center: [11.3, 4.5, -18], normal: [-1, 0, 0], widthMeters: 80, heightMeters: 9, material: "concrete" },
      { id: "track-deck", center: [0, 0, -18], normal: [0, 1, 0], widthMeters: 22.6, heightMeters: 80, material: "stone" },
      { id: "tunnel-gantry-roof", center: [0, 10.5, -24], normal: [0, -1, 0], widthMeters: 22.6, heightMeters: 24, material: "metal" }
    ],
    rayCount: 24,
    maxBounces: 3
  });
  const canyonRt60 = trackAcoustics.computeEyringRt60({
    volumeM3: 22.6 * 10.5 * 80,
    surfaces: [
      { areaM2: 1440, material: "concrete" },
      { areaM2: 1808, material: "stone" },
      { areaM2: 542, material: "metal" },
      { areaM2: 1266, material: "openAir" }
    ]
  });
  const acousticsBrightness = Math.min(1.18, Math.max(0.85, 0.92 + canyonRt60.rt60MidSeconds * 0.14));
  const engine = createToneLoop(bank, {
    voices: [{ type: "sawtooth", freq: 92, gain: 0.5 }, { type: "triangle", freq: 138, detune: 7, gain: 0.35 }, { type: "sine", freq: 184, gain: 0.25 }],
    filter: { type: "lowpass", freq: 700 },
    noise: { gain: 0, filter: { type: "bandpass", freq: 1200 } },
    gain: 0
  });
  let boostWas = false;
  const packs = createPackAudio({ game: "heatsink" });
  let packsLoading = false;
  let engineSample: PackVoice | null = null;
  let musicBed: PackVoice | null = null;
  const loadPacks = (): void => {
    const ctx = bank.context as unknown as BaseAudioContext | null;
    if (packsLoading || !ctx) return;
    packsLoading = true;
    void packs.load(ctx, PACK_IDS).then(() => {
      const dest = bank.musicDestination;
      if (!musicBed && dest && packs.has("music-bed")) {
        bank.setMusicLevel(MUSIC_LEVEL, 0.05);
        musicBed = packs.play(ctx, dest, "music-bed", { loop: true, fadeIn: 2 });
      }
    });
  };
  const playCue = (cue: CueName, level?: number): void => {
    const ctx = bank.context as unknown as BaseAudioContext | null;
    const dest = bank.sfxDestination;
    const sample = cue === "chime" ? { id: chimeSample(level), gain: 0.45 } : CUE_SAMPLES[cue];
    if (sample && ctx && dest && bank.running && !bank.muted && packs.has(sample.id)) {
      packs.play(ctx, dest, sample.id, { gain: sample.gain });
      return;
    }
    bank.play(cue, level !== undefined ? { level } : undefined);
  };
  const ensureEngine = (): void => {
    if (!engine.running && bank.context) engine.start();
    const ctx = bank.context as unknown as BaseAudioContext | null;
    const dest = bank.sfxDestination;
    if (!engineSample && ctx && dest && packs.has("engine-loop")) {
      engineSample = packs.play(ctx, dest, "engine-loop", { loop: true, gain: 0, lowpass: 1200 });
    }
  };
  return {
    install() {
      bank.install(window, { onMuteChange: (m: boolean) => onMuteChange?.(m) });
    },
    unlock() {
      void bank.unlock().then(() => { ensureEngine(); loadPacks(); });
    },
    toggleMute() {
      const m = bank.toggleMute();
      onMuteChange?.(m);
      return m;
    },
    get muted() { return bank.muted; },
    events(events) {
      for (const e of events) {
        const c = cueForEvent(e);
        if (c) playCue(c.cue, c.level);
      }
    },
    play(cue, level) {
      playCue(cue, level);
    },
    update(frame) {
      ensureEngine();
      if (!engine.running) return;
      const rev = Math.min(1.6, Math.max(0.6, frame.speedKmh / 560));
      const heat = Math.min(1, Math.max(0, frame.heat01 ?? 0));
      const directPath = trackAcoustics.traceDirectPath(
        frame.dronePos ? [frame.dronePos[0], frame.dronePos[1], frame.dronePos[2]] : [0, 1.0, -0.4],
        frame.cameraPos ? [frame.cameraPos[0], frame.cameraPos[1], frame.cameraPos[2]] : [0, 4.2, 9.5]
      );
      const acousticAtten = Math.min(1.1, Math.max(0.76, (10.5 / Math.max(6.5, directPath.directDistanceMeters)) * (1 - directPath.occlusionFactor * 0.25)));
      // Escalate turbine whine across 70-95% core heat so imminent thermal overload is audible before the redline.
      const heatWhine = heat > 0.7 ? Math.min(1, (heat - 0.7) / 0.25) : 0;
      const pitch = rev + heatWhine * 0.34;
      const cutoff = Math.min(directPath.cutoffHz, (500 + rev * 900 + (frame.boosting ? 600 : 0) + heatWhine * 950) * acousticsBrightness);
      const gain = frame.racing ? (0.05 + rev * 0.03 + heatWhine * 0.015) * acousticAtten : 0.0001;
      if (engineSample?.playing) {
        // The turbine sample follows the same speed and heat mapping: playbackRate is the synth's pitch multiplier.
        engineSample.setRate(pitch, 0.08);
        engineSample.setLowpass(cutoff * 2, 0.08);
        engineSample.setGain(frame.racing ? gain * 8 : 0.0001, 0.08);
      }
      engine.set({
        pitch,
        cutoff,
        // The synth drone stays as the fallback only; it is silent while the sample loop runs, keeping the heat-whine noise layer.
        gain: engineSample?.playing ? 0.0001 : gain,
        noiseGain: frame.racing && (frame.boosting || heatWhine > 0.2) ? 0.035 + heatWhine * 0.02 : 0
      }, 0.08);
      if (frame.racing && frame.boosting && !boostWas) playCue("whoosh");
      boostWas = frame.racing && frame.boosting;
    }
  };
}
