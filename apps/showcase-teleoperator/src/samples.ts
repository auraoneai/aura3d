import { formatExtension, probeFormat, type SynthCueBank } from "@aura3d/engine/audio";

/**
 * Small sample player on a `SynthCueBank`: fetch + `decodeAudioData` + `AudioBufferSourceNode`, routed through the
 * bank's own SFX and music buses so its master mute, first-gesture unlock and hidden-tab suspension (the bank's
 * AudioContextManager) cover samples too. Files are the ElevenLabs pack at `<base><id>.<ext>`; the 20 ms probes pick
 * Opus/WebM or AAC/M4A once per page. Until a file decodes (or if it never does) `has()` is false and the caller keeps
 * its synth cue.
 */
export interface SampleLoop {
  setRate(rate: number, seconds?: number): void;
  stop(fadeSeconds?: number): void;
}

export interface SamplePlayer {
  /** Probe the format and decode every file. Call after `bank.unlock()`; safe to call repeatedly. */
  load(): Promise<void>;
  has(id: string): boolean;
  /** One-shot on the SFX bus (or `music`). False when locked, muted, suspended or not decoded. */
  play(id: string, options?: { readonly gain?: number; readonly rate?: number; readonly bus?: "sfx" | "music" }): boolean;
  /** Seamless loop; null when it cannot start yet. */
  loop(id: string, options?: { readonly gain?: number; readonly bus?: "sfx" | "music"; readonly fadeIn?: number }): SampleLoop | null;
  readonly failed: readonly string[];
}

export function createSamplePlayer(bank: SynthCueBank<string>, options: { readonly base: string; readonly ids: readonly string[]; readonly probeBase?: string }): SamplePlayer {
  const buffers = new Map<string, AudioBuffer>();
  const failed: string[] = [];
  let loading: Promise<void> | null = null;

  const load = (): Promise<void> => {
    const ctx = bank.context as unknown as BaseAudioContext | null;
    if (!ctx || typeof ctx.decodeAudioData !== "function" || typeof fetch !== "function") return Promise.resolve();
    if (loading) return loading;
    loading = (async () => {
      const ext = formatExtension(await probeFormat({ decodeAudioData: (d) => ctx.decodeAudioData(d), probeBase: options.probeBase ?? "/probes/" }));
      await Promise.all(options.ids.map(async (id) => {
        try {
          const res = await fetch(`${options.base}${id}.${ext}`);
          if (!res.ok) throw new Error(String(res.status));
          buffers.set(id, await ctx.decodeAudioData(await res.arrayBuffer()));
        } catch {
          failed.push(id);
        }
      }));
    })();
    return loading;
  };

  const start = (id: string, bus: "sfx" | "music", gain: number, rate: number, loop: boolean, fadeIn = 0): { src: AudioBufferSourceNode; g: GainNode } | null => {
    const ctx = bank.context as unknown as BaseAudioContext | null;
    const buffer = buffers.get(id);
    const dest = bus === "music" ? bank.musicDestination : bank.sfxDestination;
    if (!ctx || !buffer || !dest || bank.muted || !bank.running) return null;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = loop;
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    if (fadeIn > 0) {
      g.gain.setValueAtTime(0.0001, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0001, gain), ctx.currentTime + fadeIn);
    } else g.gain.value = gain;
    src.connect(g);
    g.connect(dest);
    src.onended = () => { src.disconnect(); g.disconnect(); };
    src.start();
    return { src, g };
  };

  return {
    load,
    has: (id) => buffers.has(id),
    play(id, o = {}) {
      return start(id, o.bus ?? "sfx", o.gain ?? 1, o.rate ?? 1, false) !== null;
    },
    loop(id, o = {}) {
      const voice = start(id, o.bus ?? "music", o.gain ?? 1, 1, true, o.fadeIn ?? 0);
      if (!voice) return null;
      const ctx = bank.context as unknown as BaseAudioContext;
      let stopped = false;
      return {
        setRate(rate, seconds = 0.1) {
          if (!stopped) voice.src.playbackRate.setTargetAtTime(rate, ctx.currentTime, seconds);
        },
        stop(fade = 0.4) {
          if (stopped) return;
          stopped = true;
          voice.g.gain.setTargetAtTime(0.0001, ctx.currentTime, fade / 3);
          voice.src.stop(ctx.currentTime + fade);
        }
      };
    },
    get failed() { return failed; }
  };
}
