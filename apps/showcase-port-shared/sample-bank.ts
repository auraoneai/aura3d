/**
 * Sample player for the port games' ElevenLabs packs (`/packs/<game>/<id>.{opus.webm|m4a}`, see
 * docs/workflows/elevenlabs-game-audio.md). It shares the game's own AudioContext and output node, so the game's mute,
 * hidden-tab suspension and first-gesture unlock keep working unchanged: nothing here creates or resumes a context.
 *
 * Files are fetched and decoded once (`load`); until a file has decoded, `has` is false and the game keeps its synth
 * recipe for that cue, so a failed fetch or decode leaves the old sound instead of silence.
 *
 * - `play(id)` plays a one-shot. An id with variants (`step-1`, `step-2`, ...) is played by its base name (`step`), and a
 *   variant is chosen at random, never the same one twice in a row.
 * - `loop(id, dest)` starts a looping source into `dest` (the game's existing bed gain), for layers that track state.
 * - `setMusic(id)` crossfades the music bus to a looping bed (or to silence with `null`); `sting(id)` plays a one-shot
 *   on the music bus and ducks the bed under it.
 */

export interface SampleBankOptions {
  readonly ctx: AudioContext;
  /** Where the bank's sfx and music buses connect (the game's master gain). */
  readonly out: AudioNode;
  /** Where the music bus connects when it differs from `out` (a game's own music bus, so its ducking applies). */
  readonly musicOut?: AudioNode;
  /** Pack slug: files load from `/packs/<game>/`. */
  readonly game: string;
  readonly ids: readonly string[];
  readonly sfxGain?: number;
  readonly musicGain?: number;
  /** Ids that are looped music beds (loaded first, decoded on demand by `setMusic`). */
  readonly music?: readonly string[];
  readonly base?: string;
}

export interface PlayOptions {
  readonly gain?: number;
  readonly rate?: number;
  /** Seconds from now. */
  readonly delay?: number;
  /** -1..1 stereo pan. */
  readonly pan?: number;
  /** Output node; defaults to the bank's sfx bus. */
  readonly dest?: AudioNode;
}

export interface SampleLoop {
  readonly source: AudioBufferSourceNode;
  /** Trim gain between the source and the destination. */
  readonly trim: GainNode;
  stop(): void;
}

export interface SampleBank {
  readonly sfx: GainNode;
  readonly music: GainNode;
  /** Ids decoded so far. */
  readonly loaded: readonly string[];
  /** Ids whose fetch or decode failed (QA). */
  readonly failed: readonly string[];
  /** Resolves when every file has been tried. */
  readonly ready: Promise<void>;
  /** True when `id` (or, for a base name, one of its variants) has decoded. */
  has(id: string): boolean;
  play(id: string, options?: PlayOptions): boolean;
  loop(id: string, dest: AudioNode, trim?: number): SampleLoop | null;
  /**
   * Crossfade the music bus to `id` (looped), or fade it out with `null`, starting `delay` seconds from now. An id that has
   * not decoded yet is remembered and starts when it decodes (returns false until then).
   */
  setMusic(id: string | null, fadeSeconds?: number, delay?: number): boolean;
  readonly currentMusic: string | null;
  /** One-shot on the music bus; the current bed ducks to `duck` for the sting's length. */
  sting(id: string, options?: { gain?: number; duck?: number }): boolean;
  /** Length in seconds of a decoded file (0 when not decoded). */
  duration(id: string): number;
  /** Fetch URL of a pack file in the encoding this browser decodes first (QA). */
  url(id: string): string;
  dispose(): void;
}

const variantBase = (id: string): string => id.replace(/-\d+$/, "");

/** Opus in WebM first where the browser says it plays it (Chrome, Firefox, Edge), AAC in M4A otherwise (Safari). */
function formatOrder(): readonly string[] {
  try {
    const probe = typeof document !== "undefined" ? document.createElement("audio") : null;
    if (probe && probe.canPlayType('audio/webm; codecs="opus"') === "") return ["m4a", "opus.webm"];
  } catch { /* no DOM: keep the default order */ }
  return ["opus.webm", "m4a"];
}

export function createSampleBank(options: SampleBankOptions): SampleBank {
  const { ctx, game } = options;
  const base = options.base ?? "/packs/";
  const order = formatOrder();
  const buffers = new Map<string, AudioBuffer>();
  const failed: string[] = [];
  const groups = new Map<string, string[]>();
  for (const id of options.ids) {
    const b = variantBase(id);
    if (b !== id) groups.set(b, [...(groups.get(b) ?? []), id]);
  }
  const lastVariant = new Map<string, string>();

  const sfx = ctx.createGain();
  sfx.gain.value = options.sfxGain ?? 1;
  sfx.connect(options.out);
  const music = ctx.createGain();
  music.gain.value = options.musicGain ?? 0.3;
  music.connect(options.musicOut ?? options.out);
  let disposed = false;

  const fileUrl = (id: string, ext: string): string => `${base}${game}/${id}.${ext}`;

  let bed: { id: string; source: AudioBufferSourceNode; gain: GainNode } | null = null;
  let currentMusic: string | null = null;
  let wanted: string | null = null;

  const fadeOut = (node: { source: AudioBufferSourceNode; gain: GainNode }, seconds: number): void => {
    const t = ctx.currentTime;
    node.gain.gain.cancelScheduledValues(t);
    node.gain.gain.setValueAtTime(node.gain.gain.value, t);
    node.gain.gain.linearRampToValueAtTime(0.0001, t + seconds);
    try { node.source.stop(t + seconds + 0.05); } catch { /* already stopped */ }
  };

  function applyMusic(id: string | null, fadeSeconds: number, delay: number): void {
    if (bed) { fadeOut(bed, fadeSeconds); bed = null; }
    currentMusic = id;
    if (id === null) return;
    const node = start(buffers.get(id)!, music, { gain: 0.0001, delay }, true);
    const t = ctx.currentTime + Math.max(0, delay);
    node.gain.gain.setValueAtTime(0.0001, t);
    node.gain.gain.linearRampToValueAtTime(1, t + fadeSeconds);
    bed = { id, ...node };
  }

  const loadOne = async (id: string): Promise<void> => {
    for (const ext of order) {
      try {
        const res = await fetch(fileUrl(id, ext));
        if (!res.ok) continue;
        const bytes = await res.arrayBuffer();
        const buffer = await ctx.decodeAudioData(bytes);
        if (disposed) return;
        buffers.set(id, buffer);
        if (id === wanted && currentMusic !== id) applyMusic(id, 1.5, 0);
        return;
      } catch { /* try the other encoding */ }
    }
    failed.push(id);
  };

  // Music beds are large: start the short effects first so the first cues are ready quickly.
  const musicIds = new Set(options.music ?? []);
  const effects = options.ids.filter((id) => !musicIds.has(id));
  const ready = (async () => {
    try {
      await Promise.all(effects.map(loadOne));
      for (const id of options.ids) if (musicIds.has(id)) await loadOne(id);
    } catch { /* every failure is recorded per id */ }
  })();

  const resolve = (id: string): string | null => {
    if (buffers.has(id)) return id;
    const variants = (groups.get(id) ?? []).filter((v) => buffers.has(v));
    if (!variants.length) return null;
    const prev = lastVariant.get(id);
    const pool = variants.length > 1 ? variants.filter((v) => v !== prev) : variants;
    const pick = pool[Math.floor(Math.random() * pool.length)]!;
    lastVariant.set(id, pick);
    return pick;
  };

  function start(buffer: AudioBuffer, dest: AudioNode, o: PlayOptions, loop: boolean): { source: AudioBufferSourceNode; gain: GainNode } {
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;
    source.playbackRate.value = o.rate ?? 1;
    const gain = ctx.createGain();
    gain.gain.value = o.gain ?? 1;
    let tail: AudioNode = gain;
    source.connect(gain);
    if (o.pan && typeof ctx.createStereoPanner === "function") {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, o.pan));
      gain.connect(p);
      tail = p;
    }
    tail.connect(dest);
    source.start(ctx.currentTime + Math.max(0, o.delay ?? 0));
    if (!loop) source.onended = () => { try { tail.disconnect(); } catch { /* already gone */ } };
    return { source, gain };
  }

  return {
    sfx,
    music,
    get loaded() { return [...buffers.keys()]; },
    get failed() { return [...failed]; },
    ready,
    get currentMusic() { return currentMusic; },
    has: (id) => resolve(id) !== null,
    play(id, o = {}) {
      const key = resolve(id);
      if (!key || disposed) return false;
      start(buffers.get(key)!, o.dest ?? sfx, o, false);
      return true;
    },
    loop(id, dest, trim = 1) {
      const key = resolve(id);
      if (!key || disposed) return null;
      const { source, gain } = start(buffers.get(key)!, dest, { gain: trim }, true);
      return { source, trim: gain, stop: () => { try { source.stop(); } catch { /* already stopped */ } try { gain.disconnect(); } catch { /* gone */ } } };
    },
    setMusic(id, fadeSeconds = 1.5, delay = 0) {
      if (disposed) return false;
      wanted = id;
      if (id === currentMusic) return true;
      if (id !== null && !buffers.has(id)) {
        if (bed) { fadeOut(bed, fadeSeconds); bed = null; currentMusic = null; }
        return false;
      }
      applyMusic(id, fadeSeconds, delay);
      return true;
    },
    duration: (id) => buffers.get(id)?.duration ?? 0,
    sting(id, o = {}) {
      const key = resolve(id);
      if (!key || disposed) return false;
      const buffer = buffers.get(key)!;
      start(buffer, music, { gain: o.gain ?? 1 }, false);
      if (bed) {
        const t = ctx.currentTime;
        const g = bed.gain.gain;
        g.cancelScheduledValues(t);
        g.setValueAtTime(g.value, t);
        g.linearRampToValueAtTime(o.duck ?? 0.2, t + 0.15);
        g.setValueAtTime(o.duck ?? 0.2, t + buffer.duration * 0.8);
        g.linearRampToValueAtTime(1, t + buffer.duration + 1.2);
      }
      return true;
    },
    url: (id) => fileUrl(id, order[0]!),
    dispose() {
      disposed = true;
      if (bed) { try { bed.source.stop(); } catch { /* stopped */ } bed = null; }
      try { sfx.disconnect(); music.disconnect(); } catch { /* gone */ }
    }
  };
}

/** Every id in a spec file's `music` and `sfx` lists (the route's `audio/elevenlabs.spec.json`). */
export function specIds(spec: { music?: readonly { id: string }[]; sfx?: readonly { id: string }[] }): { ids: string[]; music: string[] } {
  const music = (spec.music ?? []).map((m) => m.id);
  return { ids: [...music, ...(spec.sfx ?? []).map((s) => s.id)], music };
}
