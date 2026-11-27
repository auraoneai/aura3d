/**
 * Sample player for packed game audio (`/packs/<game>/<id>.opus.webm` + `.m4a`, written by
 * tools/audio/elevenlabs-game-audio.mts). It owns no AudioContext: the caller attaches the page's existing context
 * after the first-gesture unlock and passes the destination node (an SFX or music bus under the game's master gain),
 * so mute, hidden-tab suspension and the unlock keep working exactly as before.
 *
 * Opus/WebM is tried first and AAC/M4A is the fallback when the browser cannot play or decode Opus (older Safari).
 * Variant choice uses a seeded LCG, never `Math.random` (several sims share that stream with recorded references).
 */

export interface SampleBankOptions {
  /** URL prefix ending in "/", e.g. "/packs/number-surge/". */
  readonly base: string;
  /** Inject the byte loader (tests). Default: `fetch` that rejects on a non-2xx status. */
  readonly fetchBytes?: (url: string) => Promise<ArrayBuffer>;
  /** Encodings to try in order. Default: opus.webm (when the browser reports it can play it), then m4a. */
  readonly formats?: readonly ("opus.webm" | "m4a")[];
  /** Seed for variant selection. */
  readonly seed?: number;
  /** Sample voices that may sound at once. Default 16. */
  readonly maxVoices?: number;
}

export interface SamplePlayOptions {
  readonly gain?: number;
  readonly rate?: number;
  /** Seconds from now. */
  readonly delay?: number;
}

export interface SampleLoopHandle {
  /** Linear gain on the loop's own node (0..n). */
  setGain(gain: number, timeConstant?: number): void;
  setRate(rate: number, timeConstant?: number): void;
  stop(fadeSeconds?: number): void;
  readonly started: Promise<boolean>;
}

interface DecodeContext {
  readonly currentTime: number;
  decodeAudioData(data: ArrayBuffer): Promise<AudioBuffer>;
  createBufferSource(): AudioBufferSourceNode;
  createGain(): GainNode;
}

const defaultFormats = (): ("opus.webm" | "m4a")[] => {
  try {
    const probe = typeof Audio !== "undefined" ? new Audio() : null;
    if (probe && probe.canPlayType('audio/webm; codecs="opus"') === "") return ["m4a"];
  } catch { /* no media element (worker, node) */ }
  return ["opus.webm", "m4a"];
};

const defaultFetch = async (url: string): Promise<ArrayBuffer> => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return response.arrayBuffer();
};

export class SampleBank {
  private ctx: DecodeContext | null = null;
  private readonly buffers = new Map<string, Promise<AudioBuffer | null>>();
  private readonly ready = new Map<string, AudioBuffer>();
  private readonly fetchBytes: (url: string) => Promise<ArrayBuffer>;
  private readonly formats: readonly ("opus.webm" | "m4a")[];
  private readonly maxVoices: number;
  private readonly voiceEnds: number[] = [];
  private seed: number;
  /** Ids that failed to load in every format (QA). */
  readonly failed = new Set<string>();

  constructor(private readonly options: SampleBankOptions) {
    this.fetchBytes = options.fetchBytes ?? defaultFetch;
    this.formats = options.formats ?? defaultFormats();
    this.maxVoices = options.maxVoices ?? 16;
    this.seed = (options.seed ?? 0x9e3779b9) >>> 0;
  }

  /** Attach the game's context (after its unlock created it). Safe to call repeatedly. */
  attach(ctx: unknown): void {
    if (ctx && !this.ctx) this.ctx = ctx as DecodeContext;
  }

  get attached(): boolean {
    return this.ctx !== null;
  }

  /** Start fetching + decoding ids; resolves when all settled. */
  preload(ids: Iterable<string>): Promise<void> {
    return Promise.all([...ids].map((id) => this.load(id))).then(() => undefined);
  }

  isReady(id: string): boolean {
    return this.ready.has(id);
  }

  load(id: string): Promise<AudioBuffer | null> {
    const ctx = this.ctx;
    if (!ctx) return Promise.resolve(null);
    let pending = this.buffers.get(id);
    if (!pending) {
      pending = (async () => {
        for (const format of this.formats) {
          try {
            const bytes = await this.fetchBytes(`${this.options.base}${id}.${format}`);
            const buffer = await ctx.decodeAudioData(bytes);
            this.ready.set(id, buffer);
            return buffer;
          } catch { /* try the next encoding */ }
        }
        this.failed.add(id);
        return null;
      })();
      this.buffers.set(id, pending);
    }
    return pending;
  }

  /** Seeded pick from a variant list. */
  pick(ids: readonly string[]): string {
    if (ids.length <= 1) return ids[0] as string;
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return ids[this.seed % ids.length] as string;
  }

  /** Play a loaded one-shot into `destination`. Returns false when not loaded yet or over the voice budget. */
  play(id: string, destination: AudioNode | null | undefined, opts: SamplePlayOptions = {}): boolean {
    const ctx = this.ctx;
    const buffer = this.ready.get(id);
    if (!ctx || !destination) return false;
    if (!buffer) {
      void this.load(id);
      return false;
    }
    const now = ctx.currentTime;
    for (let i = this.voiceEnds.length - 1; i >= 0; i--) if ((this.voiceEnds[i] as number) <= now) this.voiceEnds.splice(i, 1);
    if (this.voiceEnds.length >= this.maxVoices) return false;
    const at = now + Math.max(0, opts.delay ?? 0);
    const rate = opts.rate ?? 1;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = opts.gain ?? 1;
    src.connect(g);
    g.connect(destination);
    src.onended = () => { src.disconnect(); g.disconnect(); };
    src.start(at);
    this.voiceEnds.push(at + (buffer.duration ?? 1) / Math.max(0.05, rate));
    return true;
  }

  /** Start a seamless loop into `destination` as soon as it is decoded. */
  loop(id: string, destination: AudioNode | null | undefined, gain = 1): SampleLoopHandle {
    let src: AudioBufferSourceNode | null = null;
    let g: GainNode | null = null;
    let stopped = false;
    let level = gain;
    let rate = 1;
    const started = (async () => {
      const ctx = this.ctx;
      if (!ctx || !destination) return false;
      const buffer = await this.load(id);
      if (!buffer || stopped) return false;
      src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      src.playbackRate.value = rate;
      g = ctx.createGain();
      g.gain.value = level;
      src.connect(g);
      g.connect(destination);
      src.start(ctx.currentTime);
      return true;
    })();
    return {
      started,
      setGain: (value, tc = 0.3) => {
        level = value;
        if (g && this.ctx) g.gain.setTargetAtTime(value, this.ctx.currentTime, tc);
      },
      setRate: (value, tc = 0.3) => {
        rate = value;
        if (src && this.ctx) src.playbackRate.setTargetAtTime(value, this.ctx.currentTime, tc);
      },
      stop: (fade = 0.2) => {
        stopped = true;
        const ctx = this.ctx;
        if (!src || !g || !ctx) return;
        g.gain.setTargetAtTime(0, ctx.currentTime, Math.max(0.01, fade / 3));
        src.stop(ctx.currentTime + fade);
        src = null;
      }
    };
  }
}

export function createSampleBank(options: SampleBankOptions): SampleBank {
  return new SampleBank(options);
}

/** `/packs/<game>/` (site root; every showcase route builds with base "/"). */
export const packBase = (game: string): string => `/packs/${game}/`;
