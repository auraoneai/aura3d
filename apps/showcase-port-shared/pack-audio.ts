/**
 * Small sample player for the raw Web Audio games (ElevenLabs packs in `assets/packs/<game>/`, served at
 * `/packs/<game>/<id>.{opus.webm|m4a}`). It owns no AudioContext and no gain stage of its own: the game hands it the
 * context and destination node it already uses (its master or SFX bus), so the game's mute, first-gesture unlock and
 * hidden-tab suspension keep governing every sample. The encoding is picked once with the engine's 20 ms format probe.
 *
 * Nothing sounds until a file is decoded: callers check `has(id)` and keep their synth cue as the fallback.
 */
import { formatExtension, probeFormat } from "@aura3d/engine/audio";

type Fetcher = (url: string) => Promise<{ readonly ok: boolean; arrayBuffer(): Promise<ArrayBuffer> }>;

export interface PackAudioOptions {
  /** Pack slug: files live at `${base}${game}/<id>.<ext>`. */
  readonly game: string;
  /** Root of the packs tree. Default `/packs/`. */
  readonly base?: string;
  /** Root of the format probes. Default `/probes/`. */
  readonly probeBase?: string;
  readonly fetch?: Fetcher;
}

export interface PackPlayParams {
  readonly gain?: number;
  readonly rate?: number;
  readonly pan?: number;
  readonly lowpass?: number;
  readonly loop?: boolean;
  /** Seconds to fade in from silence (loops and beds). */
  readonly fadeIn?: number;
}

export interface PackVoice {
  readonly id: string;
  /** Smoothly move the playback rate (pitch tracks speed for engine loops). */
  setRate(rate: number, timeConstant?: number): void;
  setGain(gain: number, timeConstant?: number): void;
  setLowpass(freq: number, timeConstant?: number): void;
  /** Fade out over `fade` seconds, then stop and disconnect. */
  stop(fade?: number): void;
  readonly playing: boolean;
}

export interface PackAudio {
  /** Probe the encoding and decode `ids` on `ctx` (safe before the context runs; decoded ids stay cached). */
  load(ctx: BaseAudioContext, ids: readonly string[]): Promise<void>;
  has(id: string): boolean;
  /** One of the decoded ids, chosen at random without repeating the previous pick for the same group. */
  pick(group: string, ids: readonly string[]): string | null;
  /** Play a decoded id into `destination`; null when it is not decoded yet. */
  play(ctx: BaseAudioContext, destination: AudioNode, id: string, params?: PackPlayParams): PackVoice | null;
  stopAll(): void;
  /** Resolved file URL for an id once the format is known (evidence and tests). */
  url(id: string): string | null;
}

export function createPackAudio(options: PackAudioOptions): PackAudio {
  const base = options.base ?? "/packs/";
  const probeBase = options.probeBase ?? "/probes/";
  const fetchImpl: Fetcher | undefined = options.fetch ?? (typeof fetch === "function" ? (url) => fetch(url) : undefined);
  const buffers = new Map<string, AudioBuffer>();
  const pending = new Map<string, Promise<void>>();
  const lastPick = new Map<string, string>();
  const voices = new Set<PackVoice>();
  let ext: string | null = null;
  let extPromise: Promise<string> | null = null;

  const resolveExt = (ctx: BaseAudioContext): Promise<string> => {
    extPromise ??= probeFormat({
      decodeAudioData: (data) => ctx.decodeAudioData(data),
      fetchProbe: async (url) => {
        if (!fetchImpl) throw new Error("no fetch");
        const res = await fetchImpl(url);
        if (!res.ok) throw new Error("probe fetch failed");
        return res.arrayBuffer();
      },
      probeBase
    }).then((format) => (ext = formatExtension(format))).catch(() => (ext = "m4a"));
    return extPromise;
  };

  const urlOf = (id: string, e: string): string => `${base}${options.game}/${id}.${e}`;

  const loadOne = (ctx: BaseAudioContext, id: string): Promise<void> => {
    if (buffers.has(id)) return Promise.resolve();
    let job = pending.get(id);
    if (!job) {
      job = resolveExt(ctx).then(async (e) => {
        if (!fetchImpl) return;
        const res = await fetchImpl(urlOf(id, e));
        if (!res.ok) return;
        const buffer = await ctx.decodeAudioData(await res.arrayBuffer());
        buffers.set(id, buffer);
      }).catch(() => { /* the caller keeps its synth fallback */ }).finally(() => { pending.delete(id); });
      pending.set(id, job);
    }
    return job;
  };

  return {
    async load(ctx, ids) {
      await Promise.all(ids.map((id) => loadOne(ctx, id)));
    },
    has: (id) => buffers.has(id),
    pick(group, ids) {
      const ready = ids.filter((id) => buffers.has(id));
      if (ready.length === 0) return null;
      const prev = lastPick.get(group);
      const choices = ready.length > 1 ? ready.filter((id) => id !== prev) : ready;
      const id = choices[Math.floor(Math.random() * choices.length)] ?? ready[0]!;
      lastPick.set(group, id);
      return id;
    },
    play(ctx, destination, id, params = {}) {
      const buffer = buffers.get(id);
      if (!buffer) return null;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = params.loop === true;
      source.playbackRate.value = params.rate ?? 1;
      const nodes: AudioNode[] = [];
      let tail: AudioNode = source;
      let filter: BiquadFilterNode | null = null;
      if (params.lowpass !== undefined) {
        filter = ctx.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.value = params.lowpass;
        tail = tail.connect(filter);
        nodes.push(filter);
      }
      const gain = ctx.createGain();
      const level = params.gain ?? 1;
      const t0 = ctx.currentTime;
      if (params.fadeIn && params.fadeIn > 0) {
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.linearRampToValueAtTime(level, t0 + params.fadeIn);
      } else gain.gain.value = level;
      tail = tail.connect(gain);
      nodes.push(gain);
      if (params.pan !== undefined && typeof ctx.createStereoPanner === "function") {
        const pan = ctx.createStereoPanner();
        pan.pan.value = params.pan;
        tail = tail.connect(pan);
        nodes.push(pan);
      }
      tail.connect(destination);
      let playing = true;
      const release = (): void => {
        if (!playing) return;
        playing = false;
        voices.delete(voice);
        try { source.disconnect(); } catch { /* already gone */ }
        for (const node of nodes) { try { node.disconnect(); } catch { /* already gone */ } }
      };
      source.onended = release;
      const voice: PackVoice = {
        id,
        get playing() { return playing; },
        setRate(rate, tc = 0.08) { if (playing) source.playbackRate.setTargetAtTime(rate, ctx.currentTime, tc); },
        setGain(value, tc = 0.1) { if (playing) gain.gain.setTargetAtTime(value, ctx.currentTime, tc); },
        setLowpass(freq, tc = 0.08) { if (playing && filter) filter.frequency.setTargetAtTime(freq, ctx.currentTime, tc); },
        stop(fade = 0) {
          if (!playing) return;
          const t = ctx.currentTime;
          try {
            if (fade > 0) {
              gain.gain.cancelScheduledValues(t);
              gain.gain.setValueAtTime(gain.gain.value, t);
              gain.gain.linearRampToValueAtTime(0.0001, t + fade);
              source.stop(t + fade + 0.02);
            } else source.stop();
          } catch { release(); }
        }
      };
      voices.add(voice);
      source.start(t0);
      return voice;
    },
    stopAll() { for (const voice of [...voices]) voice.stop(); },
    url: (id) => (ext ? urlOf(id, ext) : null)
  };
}
