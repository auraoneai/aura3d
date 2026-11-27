/**
 * Ramayan Audio Engine — one streaming looping Indian cinematic bed per act (HTML `<audio>`, crossfaded) plus sampled
 * SFX. Beds, the victory sting and every SFX are ElevenLabs renders (audio/elevenlabs.spec.json) served from
 * `/packs/ramayan/<id>.<opus.webm|m4a>`. SFX play through the `@aura3d/engine/audio` cue bank's buses (its unlock,
 * mute and hidden-tab suspension cover them); each procedural cue below stays as the fallback until its sample
 * decodes. Beds pause while the tab is hidden. Headless tests stay silent when `Audio` / `window` are unavailable.
 */
import { createCueBank } from "@aura3d/engine/audio";
import { createSamplePlayer, type SamplePlayer } from "./samples";
import type { SimEvent } from "./sim";
import type { ActId } from "./terrain";

export type EmberbowCue =
  | "bowLoose"
  | "arrowHit"
  | "headshot"
  | "fireBlast"
  | "windGust"
  | "ropeZip"
  | "meleeSwing"
  | "meleeHit"
  | "takedown"
  | "dodge"
  | "prayerBowl"
  | "hearthLit"
  | "bossRoar"
  | "bossSlam"
  | "wingFlap"
  | "flightBoost"
  | "ringChime"
  | "eagleCry"
  | "playerHurt"
  | "victory"
  | "birdChirp";

type MusicTrackKey = "valley" | "forest" | "flight";

const PACK = "/packs/ramayan/";
const TRACK_IDS: Readonly<Record<MusicTrackKey, string>> = { valley: "music-valley", forest: "music-forest", flight: "music-flight" };

/** HTML audio picks its own encoding: Opus in WebM where supported, else AAC in M4A (Safari). */
function packExtension(): string {
  try {
    return typeof Audio !== "undefined" && new Audio().canPlayType('audio/webm; codecs="opus"') !== "" ? "opus.webm" : "m4a";
  } catch {
    return "m4a";
  }
}

const MUSIC_BASE_VOLUME = 0.34;

/** Pack ids per cue; several ids rotate per play so repeats never use the same take twice in a row. */
const CUE_SAMPLES: Readonly<Record<EmberbowCue, readonly string[]>> = {
  bowLoose: ["bow-loose-1", "bow-loose-2", "bow-loose-3"],
  arrowHit: ["arrow-hit-1", "arrow-hit-2"],
  headshot: ["headshot"],
  fireBlast: ["fire-blast"],
  windGust: ["wind-gust"],
  ropeZip: ["rope-zip"],
  meleeSwing: ["melee-swing-1", "melee-swing-2"],
  meleeHit: ["melee-hit-1", "melee-hit-2"],
  takedown: ["takedown"],
  dodge: ["dodge"],
  prayerBowl: ["prayer-bowl"],
  hearthLit: ["hearth-lit"],
  bossRoar: ["boss-roar"],
  bossSlam: ["boss-slam"],
  wingFlap: ["wing-flap-1", "wing-flap-2"],
  flightBoost: ["flight-boost"],
  ringChime: ["ring-chime"],
  eagleCry: ["eagle-cry"],
  playerHurt: ["player-hurt-1", "player-hurt-2"],
  victory: ["victory-sting"],
  birdChirp: ["bird-chirp-1", "bird-chirp-2"]
};
/** Sample level (files are mastered to −1 dBTP; the music bed sits under them). */
const SAMPLE_GAIN = 0.5;

function trackForAct(act: ActId): MusicTrackKey {
  if (act === "forest") return "forest";
  if (act === "flight" || act === "crag") return "flight";
  return "valley";
}

export class EmberbowSound {
  private readonly bank;
  private muted = false;
  private installed = false;
  private paused = false;
  private activeAct: ActId = "valley";
  private activeTrack: MusicTrackKey | null = null;
  private readonly tracks = new Map<MusicTrackKey, HTMLAudioElement>();
  private fadeTimer: ReturnType<typeof setInterval> | null = null;
  private chirpTimer: ReturnType<typeof setInterval> | null = null;
  private readonly samples: SamplePlayer;
  private readonly turns = new Map<EmberbowCue, number>();
  private hidden = false;
  private readonly onVisibility = (): void => {
    this.hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
    this.syncMusic();
  };

  constructor() {
    this.bank = createCueBank<EmberbowCue>({
      masterGain: 0.72,
      muteKey: false,
      cues: {
        bowLoose: {
          cooldownMs: 70,
          layers: [
            { kind: "tone", type: "triangle", freq: 290, slideTo: 125, dur: 0.14, gain: 0.34, attack: 0.005 },
            { kind: "noise", dur: 0.1, gain: 0.16, type: "bandpass", freq: 1800, q: 2.2 }
          ]
        },
        arrowHit: {
          cooldownMs: 50,
          layers: [
            { kind: "tone", type: "sine", freq: 190, slideTo: 80, dur: 0.11, gain: 0.38 },
            { kind: "noise", dur: 0.08, gain: 0.22, type: "lowpass", freq: 950 }
          ]
        },
        headshot: {
          cooldownMs: 60,
          layers: [
            { kind: "tone", type: "triangle", freq: 760, slideTo: 1140, dur: 0.18, gain: 0.32 },
            { kind: "tone", type: "sine", freq: 260, slideTo: 95, dur: 0.14, gain: 0.34 }
          ]
        },
        fireBlast: {
          cooldownMs: 120,
          priority: 1,
          layers: [
            { kind: "noise", dur: 0.55, gain: 0.45, type: "lowpass", freq: 720 },
            { kind: "tone", type: "sawtooth", freq: 140, slideTo: 42, dur: 0.48, gain: 0.35 }
          ]
        },
        windGust: {
          cooldownMs: 140,
          layers: [
            { kind: "noise", dur: 0.62, gain: 0.34, type: "bandpass", freq: 620, q: 1.4 },
            { kind: "tone", type: "sine", freq: 240, slideTo: 520, dur: 0.44, gain: 0.18 }
          ]
        },
        ropeZip: {
          cooldownMs: 120,
          layers: [
            { kind: "tone", type: "sawtooth", freq: 310, slideTo: 680, dur: 0.28, gain: 0.2 },
            { kind: "noise", dur: 0.26, gain: 0.22, type: "highpass", freq: 1400 }
          ]
        },
        meleeSwing: {
          cooldownMs: 80,
          layers: [
            { kind: "noise", dur: 0.14, gain: 0.22, type: "bandpass", freq: 920, q: 1.8 }
          ]
        },
        meleeHit: {
          cooldownMs: 70,
          layers: [
            { kind: "tone", type: "square", freq: 165, slideTo: 58, dur: 0.16, gain: 0.32 },
            { kind: "noise", dur: 0.11, gain: 0.28, type: "lowpass", freq: 850 }
          ]
        },
        takedown: {
          cooldownMs: 150,
          priority: 1,
          layers: [
            { kind: "tone", type: "sine", freq: 520, slideTo: 260, dur: 0.24, gain: 0.32 },
            { kind: "noise", dur: 0.15, gain: 0.28, type: "lowpass", freq: 1100 }
          ]
        },
        dodge: {
          cooldownMs: 120,
          layers: [
            { kind: "noise", dur: 0.18, gain: 0.22, type: "bandpass", freq: 520, q: 1.2 }
          ]
        },
        prayerBowl: {
          cooldownMs: 250,
          priority: 1,
          layers: [
            { kind: "tone", type: "sine", freq: 396, dur: 1.35, gain: 0.32, attack: 0.04 },
            { kind: "tone", type: "sine", freq: 594, dur: 1.1, gain: 0.18, attack: 0.06 },
            { kind: "tone", type: "triangle", freq: 792, dur: 0.9, gain: 0.12, attack: 0.08 }
          ]
        },
        hearthLit: {
          cooldownMs: 250,
          priority: 1,
          layers: [
            { kind: "noise", dur: 0.65, gain: 0.32, type: "lowpass", freq: 900 },
            { kind: "tone", type: "triangle", freq: 330, slideTo: 660, dur: 0.72, gain: 0.28, attack: 0.03 }
          ]
        },
        bossRoar: {
          cooldownMs: 400,
          priority: 1,
          layers: [
            { kind: "tone", type: "sawtooth", freq: 115, slideTo: 52, dur: 0.85, gain: 0.42 },
            { kind: "noise", dur: 0.75, gain: 0.34, type: "lowpass", freq: 480 }
          ]
        },
        bossSlam: {
          cooldownMs: 180,
          priority: 1,
          layers: [
            { kind: "tone", type: "sine", freq: 120, slideTo: 32, dur: 0.45, gain: 0.55 },
            { kind: "noise", dur: 0.35, gain: 0.42, type: "lowpass", freq: 520 }
          ]
        },
        wingFlap: {
          cooldownMs: 180,
          layers: [
            { kind: "noise", dur: 0.28, gain: 0.26, type: "lowpass", freq: 440 },
            { kind: "tone", type: "sine", freq: 130, slideTo: 75, dur: 0.22, gain: 0.18 }
          ]
        },
        flightBoost: {
          cooldownMs: 250,
          layers: [
            { kind: "noise", dur: 0.45, gain: 0.28, type: "bandpass", freq: 980, q: 1.5 },
            { kind: "tone", type: "triangle", freq: 260, slideTo: 520, dur: 0.35, gain: 0.22 }
          ]
        },
        ringChime: {
          cooldownMs: 90,
          layers: [
            { kind: "tone", type: "sine", freq: 587, slideTo: 880, dur: 0.45, gain: 0.3, attack: 0.01 },
            { kind: "tone", type: "triangle", freq: 1174, dur: 0.35, gain: 0.16, attack: 0.02 }
          ]
        },
        eagleCry: {
          cooldownMs: 300,
          priority: 1,
          layers: [
            { kind: "tone", type: "sawtooth", freq: 1520, slideTo: 920, dur: 0.58, gain: 0.25, attack: 0.02 },
            { kind: "tone", type: "triangle", freq: 760, slideTo: 480, dur: 0.62, gain: 0.24, attack: 0.03 }
          ]
        },
        playerHurt: {
          cooldownMs: 140,
          layers: [
            { kind: "tone", type: "sawtooth", freq: 175, slideTo: 72, dur: 0.22, gain: 0.36 },
            { kind: "noise", dur: 0.16, gain: 0.24, type: "lowpass", freq: 650 }
          ]
        },
        victory: {
          cooldownMs: 400,
          priority: 1,
          layers: [
            { kind: "tone", type: "triangle", freq: 392, dur: 0.9, gain: 0.26, attack: 0.02 },
            { kind: "tone", type: "triangle", freq: 494, dur: 1.0, gain: 0.24, attack: 0.08, delay: 0.12 },
            { kind: "tone", type: "sine", freq: 587, dur: 1.3, gain: 0.28, attack: 0.16, delay: 0.24 }
          ]
        },
        birdChirp: {
          cooldownMs: 2200,
          layers: [
            { kind: "tone", type: "sine", freq: 2450, slideTo: 3180, dur: 0.09, gain: 0.055, attack: 0.015 },
            { kind: "tone", type: "sine", freq: 3100, slideTo: 2350, dur: 0.11, gain: 0.045, attack: 0.01, delay: 0.12 }
          ]
        }
      }
    });
    this.samples = createSamplePlayer(this.bank as never, { base: PACK, ids: [...new Set(Object.values(CUE_SAMPLES).flat())] });
  }

  install(): void {
    this.bank.install();
    if (!this.installed && typeof document !== "undefined") document.addEventListener("visibilitychange", this.onVisibility);
    this.installed = true;
    // install() runs from a user gesture: unlock the bank now and decode the SFX samples ahead of the first event.
    void this.bank.unlock().then((ok) => { if (ok) void this.samples.load(); });
    this.ensureMusicLoop();
    this.syncMusic();
  }

  setAct(act: ActId): void {
    this.activeAct = act;
    if (this.installed) this.syncMusic();
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.syncMusic();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.bank.setMuted(muted);
    this.syncMusic();
  }

  isMuted(): boolean {
    return this.muted;
  }

  private ensureMusicLoop(): void {
    if (typeof Audio === "undefined") return;
    if (!this.fadeTimer) {
      this.fadeTimer = setInterval(() => this.stepCrossfade(), 60);
    }
    if (!this.chirpTimer) {
      let tick = 0;
      this.chirpTimer = setInterval(() => {
        tick++;
        if (this.muted || this.paused || this.activeAct !== "valley") return;
        if (tick % 3 === 0) {
          this.cue("birdChirp", 0.55 + (tick % 2) * 0.25);
        }
      }, 2800);
    }
  }

  private getOrCreateTrack(key: MusicTrackKey): HTMLAudioElement | undefined {
    if (typeof Audio === "undefined") return undefined;
    let el = this.tracks.get(key);
    if (!el) {
      el = new Audio(`${PACK}${TRACK_IDS[key]}.${packExtension()}`);
      el.loop = true;
      el.preload = "auto";
      el.volume = 0;
      this.tracks.set(key, el);
    }
    return el;
  }

  private syncMusic(): void {
    if (typeof Audio === "undefined") return;
    const want = this.muted || this.paused || this.hidden || !this.installed ? null : trackForAct(this.activeAct);
    this.activeTrack = want;
    if (want) {
      const el = this.getOrCreateTrack(want);
      if (el && el.paused) {
        el.play().catch(() => {
          /* Autoplay policy may defer until next user click/key */
        });
      }
    }
  }

  private stepCrossfade(): void {
    const step = 0.035;
    for (const [key, el] of this.tracks.entries()) {
      const level = Date.now() < this.duckUntil ? MUSIC_BASE_VOLUME * 0.3 : MUSIC_BASE_VOLUME;
      const target = key === this.activeTrack && !this.muted && !this.paused && !this.hidden ? level : 0;
      const cur = el.volume;
      if (Math.abs(target - cur) <= step) {
        el.volume = target;
        if (target === 0 && !el.paused) el.pause();
      } else {
        el.volume = cur < target ? Math.min(target, cur + step) : Math.max(target, cur - step);
      }
    }
  }

  playEvents(events: readonly SimEvent[]): void {
    if (this.muted || events.length === 0) return;
    for (const ev of events) {
      const cue = mapEventToCue(ev.kind);
      if (cue) this.cue(cue, Math.min(1.25, Math.max(0.45, ev.strength)));
    }
  }

  /** Sample when decoded, else the procedural cue. Loading starts once the bank is unlocked and running. */
  private cue(cue: EmberbowCue, gain: number): void {
    if (this.bank.running) void this.samples.load();
    const ids = CUE_SAMPLES[cue];
    const n = this.turns.get(cue) ?? 0;
    const id = ids[n % ids.length]!;
    if (this.samples.has(id)) {
      this.turns.set(cue, n + 1);
      this.samples.play(id, { gain: SAMPLE_GAIN * gain });
      if (cue === "victory") this.duckMusic(8000);
      return;
    }
    this.bank.play(cue, { gain });
  }

  /** Dip the act bed under the victory sting, then let the crossfade bring it back. */
  private duckUntil = 0;
  private duckMusic(ms: number): void {
    this.duckUntil = Date.now() + ms;
  }

  dispose(): void {
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", this.onVisibility);
    if (this.fadeTimer) {
      clearInterval(this.fadeTimer);
      this.fadeTimer = null;
    }
    if (this.chirpTimer) {
      clearInterval(this.chirpTimer);
      this.chirpTimer = null;
    }
    for (const el of this.tracks.values()) {
      el.pause();
      el.src = "";
    }
    this.tracks.clear();
    this.bank.dispose();
  }
}

export function mapEventToCue(kind: SimEvent["kind"]): EmberbowCue | null {
  switch (kind) {
    case "arrowLoose": return "bowLoose";
    case "arrowHit": return "arrowHit";
    case "headshot": return "headshot";
    case "fireBlast":
    case "thornBurn": return "fireBlast";
    case "windGust": return "windGust";
    case "ropeZip": return "ropeZip";
    case "meleeSwing": return "meleeSwing";
    case "meleeHit": return "meleeHit";
    case "stealthTakedown": return "takedown";
    case "dodge": return "dodge";
    case "pray": return "prayerBowl";
    case "hearthLit":
    case "giftUnlocked":
    case "campFreed": return "hearthLit";
    case "bossRoar": return "bossRoar";
    case "bossSlam": return "bossSlam";
    case "bossStagger": return "headshot";
    case "bossDefeated": return "victory";
    case "wingFlap": return "wingFlap";
    case "flightBoost": return "flightBoost";
    case "ringPass": return "ringChime";
    case "eagleAssault": return "eagleCry";
    case "playerHurt": return "playerHurt";
    case "victory": return "victory";
    default: return null;
  }
}
