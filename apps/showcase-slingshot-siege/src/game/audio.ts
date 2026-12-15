/**
 * Slingshot Siege audio — typed siege cues over `createGameAudio` (@aura3d/engine). Every cue and the music bed are
 * ElevenLabs renders from audio/elevenlabs.spec.json, served from `/packs/slingshot-siege/<id>.{format}` (the sound
 * engine's format probe picks Opus or AAC). Frequent cues have 2-3 takes that `cue()` rotates through so repeats never
 * play the same file twice in a row. Playback only starts after a user gesture (pointer or key) unlocks the
 * AudioContext; the shared context suspends while the tab is hidden. The mute toggle silences the master bus and is
 * remembered across visits.
 */
import { createGameAudio, type GameAudio } from "@aura3d/engine";

export type SiegeCue =
  | "launch"
  | "wood-crack"
  | "stone-thud"
  | "glass-shatter"
  | "gull-squash"
  | "gull-scare"
  | "ability"
  | "windmill-snap"
  | "star-chime"
  | "level-clear"
  | "level-fail"
  | "ui-confirm"
  | "wind";

/** Pack file ids per cue (first entry is the primary take). */
const CUE_TAKES: Record<SiegeCue, readonly string[]> = {
  launch: ["launch-1", "launch-2"],
  "wood-crack": ["wood-crack-1", "wood-crack-2", "wood-crack-3"],
  "stone-thud": ["stone-thud-1", "stone-thud-2"],
  "glass-shatter": ["glass-shatter-1", "glass-shatter-2"],
  "gull-squash": ["gull-squash"],
  "gull-scare": ["gull-scare"],
  ability: ["ability"],
  "windmill-snap": ["windmill-snap"],
  "star-chime": ["star-chime"],
  "level-clear": ["level-clear"],
  "level-fail": ["level-fail"],
  "ui-confirm": ["ui-confirm"],
  wind: ["wind"]
};

const CUE_BUS: Record<SiegeCue, "sfx" | "ui" | "ambience"> = {
  launch: "sfx",
  "wood-crack": "sfx",
  "stone-thud": "sfx",
  "glass-shatter": "sfx",
  "gull-squash": "sfx",
  "gull-scare": "sfx",
  ability: "sfx",
  "windmill-snap": "sfx",
  "star-chime": "ui",
  "level-clear": "ui",
  "level-fail": "ui",
  "ui-confirm": "ui",
  wind: "ambience"
};

/** Engine cue ids: one per pack file, plus the music bed. */
type EngineCue = string;
const packUrl = (id: string): string => `/packs/slingshot-siege/${id}.{format}`;
const MUSIC_CUE = "music-bed";

export const MUTE_STORE_KEY = "slingshot-siege-audio";

export interface SiegeAudio {
  cue(name: SiegeCue): void;
  /** Unlock the context from a user gesture and start the wind ambience once. */
  unlock(): Promise<void>;
  setMuted(muted: boolean): void;
  readonly muted: boolean;
  /** Small evidence snapshot for capture tooling. */
  state(): { readonly muted: boolean; readonly unlocked: boolean; readonly windStarted: boolean; readonly engineMuted: boolean | null; readonly sfxLevel: number | null };
}

export function readStoredMute(): boolean {
  try { return localStorage.getItem(MUTE_STORE_KEY) === "muted"; } catch { return false; }
}

let cached: GameAudio<EngineCue> | null = null;
let api: SiegeAudio | null = null;

export function siegeAudio(): SiegeAudio {
  if (api) return api;
  if (!cached) {
    const cues: Record<EngineCue, Parameters<typeof createGameAudio<EngineCue>>[0]["cues"][EngineCue]> = {};
    for (const cue of Object.keys(CUE_TAKES) as SiegeCue[]) {
      for (const id of CUE_TAKES[cue]) {
        cues[id] = {
          id,
          bus: CUE_BUS[cue],
          volume: cue === "wind" ? 0.22 : CUE_BUS[cue] === "ui" ? 0.6 : 0.68,
          loop: cue === "wind",
          asset: { url: packUrl(id), license: "LicenseRef-elevenlabs-paid-output" }
        };
      }
    }
    cues[MUSIC_CUE] = { id: MUSIC_CUE, bus: "music", volume: 0.3, loop: true, asset: { url: packUrl(MUSIC_CUE), license: "LicenseRef-elevenlabs-paid-output" } };
    cached = createGameAudio<EngineCue>({
      browserContext: true,
      request: { credentials: "omit" },
      buses: [
        { id: "sfx", volume: 0.85 },
        { id: "ui", volume: 0.6 },
        { id: "ambience", volume: 0.4 },
        { id: "music", volume: 0.8 }
      ],
      cues
    });
  }
  const audio = cached;
  let muted = readStoredMute();
  let unlocked = false;
  let windStarted = false;
  let musicStarted = false;
  const turns = new Map<SiegeCue, number>();
  audio.setMuted(muted);
  api = {
    cue(name) {
      const takes = CUE_TAKES[name];
      const n = turns.get(name) ?? 0;
      turns.set(name, n + 1);
      void audio.cue(takes[n % takes.length]!).catch(() => undefined);
    },
    async unlock() {
      if (unlocked) return;
      unlocked = true;
      await audio.unlock().catch(() => undefined);
      if (!windStarted) {
        windStarted = true;
        void audio.cue("wind").catch(() => { windStarted = false; });
      }
      if (!musicStarted) {
        musicStarted = true;
        void audio.cue(MUSIC_CUE).catch(() => { musicStarted = false; });
      }
    },
    setMuted(next) {
      muted = next;
      audio.setMuted(next);
      // A loop cued while muted was suppressed; re-cue both loops on unmute (a playing loop keeps its one voice).
      if (!next && unlocked) {
        void audio.cue("wind").catch(() => undefined);
        void audio.cue(MUSIC_CUE).catch(() => undefined);
      }
      try { localStorage.setItem(MUTE_STORE_KEY, next ? "muted" : "on"); } catch { /* private mode */ }
    },
    get muted() { return muted; },
    state() {
      let engineMuted: boolean | null = null;
      let sfxLevel: number | null = null;
      try {
        const ev = audio.evidence;
        engineMuted = ev.muted;
        sfxLevel = ev.busLevels.find((b) => b.id === "sfx")?.level ?? null;
      } catch { /* evidence optional */ }
      return { muted, unlocked, windStarted, engineMuted, sfxLevel };
    }
  };
  return api;
}
