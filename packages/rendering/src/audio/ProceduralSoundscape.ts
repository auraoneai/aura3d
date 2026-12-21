/**
 * Aura3D 6.4.0 (WP-20) — Zero-Asset Procedural Spatial Web Audio Engine &
 * Deterministic Offline 48 kHz Stereo PCM / WAV Synthesizer.
 *
 * Features:
 *  - Soft-knee dynamics limiter (default `-14 dB`), wake-on-first-input listener,
 *    stereo delay/reverb bus, distance-attenuated wind / waterfall / footstep /
 *    impact / generative scale-chord synthesis.
 *  - Deterministic offline virtual-clock synthesis (`renderOfflinePcm` / `renderOfflineWav`)
 *    that works identically in browsers (`OfflineAudioContext` compatible) and Node.js
 *    CLI/Vitest for frame-exact 48 kHz stereo MP4 muxing with zero external audio files.
 */

export type SoundscapeScale =
  | "pentatonic-major"
  | "pentatonic-minor"
  | "dorian"
  | "lydian"
  | "aeolian"
  | "major"
  | "minor";

export const SOUNDSCAPE_SCALES: Readonly<Record<SoundscapeScale, readonly number[]>> = Object.freeze({
  "pentatonic-major": Object.freeze([0, 2, 4, 7, 9]),
  "pentatonic-minor": Object.freeze([0, 3, 5, 7, 10]),
  dorian: Object.freeze([0, 2, 3, 5, 7, 9, 10]),
  lydian: Object.freeze([0, 2, 4, 6, 7, 9, 11]),
  aeolian: Object.freeze([0, 2, 3, 5, 7, 8, 10]),
  major: Object.freeze([0, 2, 4, 5, 7, 9, 11]),
  minor: Object.freeze([0, 2, 3, 5, 7, 8, 10])
});

export type SoundscapeEventKind =
  | "wind"
  | "waterfall"
  | "footstep"
  | "chord"
  | "impact-metal"
  | "impact-wood"
  | "ambience";

export interface SoundscapeEvent {
  readonly kind: SoundscapeEventKind;
  readonly timeSeconds: number;
  readonly durationSeconds?: number;
  readonly position?: readonly [number, number, number];
  readonly gain?: number;
  readonly pitchHz?: number;
  readonly material?: "stone" | "wood" | "grass" | "water" | "metal";
  readonly chordDegree?: number;
}

export interface ProceduralSoundscapeOptions {
  /** Master output gain in `[0, 2]`. Default `0.85`. */
  readonly masterGain?: number;
  /** Dynamics limiter threshold in dBFS `[-36, 0]`. Default `-14`. */
  readonly limiterDb?: number;
  /** Enable spatial distance attenuation & stereo panning. Default `true`. */
  readonly spatialAmbience?: boolean;
  /** Musical scale for generative chord/pad synthesis. Default `"pentatonic-major"`. */
  readonly generativeScale?: SoundscapeScale | string;
  /** Deterministic virtual-clock mode for synchronized offline MP4 film renders. Default `false`. */
  readonly offlineClock?: boolean;
  /**
   * The `AudioContext` live playback runs on, or a function returning it (called on the first `wake()`).
   * The soundscape never constructs a context: browsers cap live contexts, and cues on separate contexts
   * cannot be mixed or muted together. `audio.soundscape()` supplies the engine's shared
   * `AudioContextManager` context. Without one, `wake()` resolves `false` and only the offline renderers
   * produce sound. `dispose()` disconnects the soundscape from this context and never closes it.
   */
  readonly audioContext?: AudioContext | (() => AudioContext | undefined);
  /** Stereo reverb/delay bus wet mix `[0, 1]`. Default `0.28`. */
  readonly reverbWet?: number;
  /** Stereo reverb tail decay seconds `[0.1, 8]`. Default `1.8`. */
  readonly reverbDecaySeconds?: number;
  /** Root MIDI note for generative harmony (default `48` = C3). */
  readonly rootMidi?: number;
  readonly seed?: number;
}

export interface SoundscapeListenerState {
  readonly position: readonly [number, number, number];
  readonly forward: readonly [number, number, number];
  readonly right: readonly [number, number, number];
}

export interface OfflinePcmResult {
  readonly sampleRate: number;
  readonly durationSeconds: number;
  readonly frameCount: number;
  readonly channels: readonly [Float32Array, Float32Array];
  readonly peakDb: number;
  readonly rmsDb: number;
  readonly limiterCeilingLinear: number;
}

export interface WavHeaderSummary {
  readonly sampleRate: number;
  readonly channels: number;
  readonly bitsPerSample: number;
  readonly dataBytes: number;
  readonly durationSeconds: number;
}

function assertFinite(value: number, name: string): void {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number (got ${String(value)}).`);
  }
}

function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}

function linearToDb(lin: number): number {
  return lin <= 1e-9 ? -180 : 20 * Math.log10(lin);
}

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function resolveScale(name: string | undefined): SoundscapeScale {
  const key = (name ?? "pentatonic-major") as SoundscapeScale;
  if (key in SOUNDSCAPE_SCALES) return key;
  throw new RangeError(
    `Unknown generativeScale "${String(name)}". Supported: ${Object.keys(SOUNDSCAPE_SCALES).join(", ")}.`
  );
}

function createPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Encode stereo `Float32Array` PCM channels into a standards-compliant 16-bit PCM RIFF WAVE buffer.
 */
export function encodeStereoWav(left: Float32Array, right: Float32Array, sampleRate = 48000): Uint8Array {
  if (left.length !== right.length) {
    throw new RangeError(`Stereo channels must have matching lengths (${left.length} vs ${right.length}).`);
  }
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000) {
    throw new RangeError(`sampleRate must be an integer in [8000, 192000] (got ${sampleRate}).`);
  }

  const frameCount = left.length;
  const channels = 2;
  const bitsPerSample = 16;
  const blockAlign = (channels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;
  const dataBytes = frameCount * blockAlign;
  const totalBytes = 44 + dataBytes;

  const buf = new Uint8Array(totalBytes);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

  const writeAscii = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i++) buf[offset + i] = text.charCodeAt(i);
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, "data");
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < frameCount; i++) {
    const l = Math.max(-1, Math.min(1, left[i]!));
    const r = Math.max(-1, Math.min(1, right[i]!));
    view.setInt16(offset, l < 0 ? Math.round(l * 32768) : Math.round(l * 32767), true);
    view.setInt16(offset + 2, r < 0 ? Math.round(r * 32768) : Math.round(r * 32767), true);
    offset += 4;
  }

  return buf;
}

export function decodeStereoWavHeader(wav: Uint8Array): WavHeaderSummary {
  if (wav.byteLength < 44) {
    throw new RangeError(`Truncated WAV buffer (${wav.byteLength} bytes).`);
  }
  const tag = String.fromCharCode(wav[0]!, wav[1]!, wav[2]!, wav[3]!);
  const format = String.fromCharCode(wav[8]!, wav[9]!, wav[10]!, wav[11]!);
  if (tag !== "RIFF" || format !== "WAVE") {
    throw new RangeError(`Invalid WAV header ("${tag}"/"${format}").`);
  }
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const channels = view.getUint16(22, true);
  const sampleRate = view.getUint32(24, true);
  const bitsPerSample = view.getUint16(34, true);
  const dataBytes = view.getUint32(40, true);
  const bytesPerFrame = Math.max(1, (channels * bitsPerSample) / 8);
  const durationSeconds = dataBytes / bytesPerFrame / Math.max(1, sampleRate);
  return { sampleRate, channels, bitsPerSample, dataBytes, durationSeconds };
}

/**
 * Zero-asset procedural spatial Web Audio engine with deterministic offline DSP renderer.
 */
export class ProceduralSoundscape {
  readonly masterGain: number;
  readonly limiterDb: number;
  readonly spatialAmbience: boolean;
  readonly generativeScale: SoundscapeScale;
  readonly offlineClock: boolean;
  readonly reverbWet: number;
  readonly reverbDecaySeconds: number;
  readonly rootMidi: number;
  readonly seed: number;

  private awake = false;
  private readonly audioContextSource: AudioContext | (() => AudioContext | undefined) | undefined;
  private audioCtx: AudioContext | null = null;
  private masterGainNode: GainNode | null = null;
  private limiterNode: DynamicsCompressorNode | null = null;
  private listener: SoundscapeListenerState = {
    position: [0, 1.6, 0],
    forward: [0, 0, -1],
    right: [1, 0, 0]
  };
  private readonly scheduledEvents: SoundscapeEvent[] = [];

  constructor(options: ProceduralSoundscapeOptions = {}) {
    const masterGain = options.masterGain ?? 0.85;
    const limiterDb = options.limiterDb ?? -14;
    const reverbWet = options.reverbWet ?? 0.28;
    const reverbDecaySeconds = options.reverbDecaySeconds ?? 1.8;
    const rootMidi = options.rootMidi ?? 48;

    assertFinite(masterGain, "masterGain");
    if (masterGain < 0 || masterGain > 2) {
      throw new RangeError(`masterGain must be in [0, 2] (got ${masterGain}).`);
    }
    assertFinite(limiterDb, "limiterDb");
    if (limiterDb < -36 || limiterDb > 0) {
      throw new RangeError(`limiterDb must be in [-36, 0] (got ${limiterDb}).`);
    }
    assertFinite(reverbWet, "reverbWet");
    if (reverbWet < 0 || reverbWet > 1) {
      throw new RangeError(`reverbWet must be in [0, 1] (got ${reverbWet}).`);
    }
    assertFinite(reverbDecaySeconds, "reverbDecaySeconds");
    if (reverbDecaySeconds < 0.1 || reverbDecaySeconds > 8) {
      throw new RangeError(`reverbDecaySeconds must be in [0.1, 8] (got ${reverbDecaySeconds}).`);
    }
    if (!Number.isInteger(rootMidi) || rootMidi < 24 || rootMidi > 84) {
      throw new RangeError(`rootMidi must be an integer in [24, 84] (got ${rootMidi}).`);
    }

    this.masterGain = masterGain;
    this.limiterDb = limiterDb;
    this.spatialAmbience = options.spatialAmbience ?? true;
    this.generativeScale = resolveScale(options.generativeScale);
    this.offlineClock = options.offlineClock ?? false;
    this.reverbWet = reverbWet;
    this.reverbDecaySeconds = reverbDecaySeconds;
    this.rootMidi = rootMidi;
    this.seed = (options.seed ?? 42) | 0;
    this.audioContextSource = options.audioContext;
  }

  get isAwake(): boolean {
    return this.awake || this.offlineClock;
  }

  get events(): readonly SoundscapeEvent[] {
    return this.scheduledEvents;
  }

  setListener(
    position: readonly [number, number, number],
    forward: readonly [number, number, number] = [0, 0, -1],
    up: readonly [number, number, number] = [0, 1, 0]
  ): void {
    const fLen = Math.hypot(forward[0], forward[1], forward[2]) || 1;
    const fx = forward[0] / fLen;
    const fy = forward[1] / fLen;
    const fz = forward[2] / fLen;
    const rx = fy * up[2] - fz * up[1];
    const ry = fz * up[0] - fx * up[2];
    const rz = fx * up[1] - fy * up[0];
    const rLen = Math.hypot(rx, ry, rz) || 1;
    this.listener = {
      position: [position[0], position[1], position[2]],
      forward: [fx, fy, fz],
      right: [rx / rLen, ry / rLen, rz / rLen]
    };
  }

  attachWakeOnFirstInput(target?: EventTarget): () => void {
    const host = target ?? (typeof globalThis !== "undefined" && "window" in globalThis ? (globalThis as unknown as EventTarget) : undefined);
    if (!host || typeof host.addEventListener !== "function") {
      return () => undefined;
    }
    const handler = (): void => {
      void this.wake();
    };
    const eventNames = ["pointerdown", "keydown", "touchstart"] as const;
    for (const ev of eventNames) {
      host.addEventListener(ev, handler, { once: true });
    }
    return () => {
      for (const ev of eventNames) {
        host.removeEventListener(ev, handler);
      }
    };
  }

  async wake(): Promise<boolean> {
    if (this.offlineClock) {
      this.awake = true;
      return true;
    }
    if (!this.audioCtx) {
      const source = this.audioContextSource;
      const ctx = typeof source === "function" ? source() : source;
      if (!ctx) {
        this.awake = true;
        return false;
      }
      const master = ctx.createGain();
      master.gain.value = this.masterGain;

      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = this.limiterDb;
      limiter.knee.value = 6;
      limiter.ratio.value = 18;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.12;

      // Stereo cross-fed delay reverb bus.
      const delayL = ctx.createDelay(1.0);
      const delayR = ctx.createDelay(1.0);
      delayL.delayTime.value = 0.089;
      delayR.delayTime.value = 0.127;
      const fbL = ctx.createGain();
      const fbR = ctx.createGain();
      const fbAmt = Math.min(0.72, Math.max(0.15, this.reverbDecaySeconds * 0.22));
      fbL.gain.value = fbAmt;
      fbR.gain.value = fbAmt;
      const wet = ctx.createGain();
      wet.gain.value = this.reverbWet;

      master.connect(limiter);
      master.connect(delayL);
      master.connect(delayR);
      delayL.connect(fbL);
      fbL.connect(delayR);
      delayR.connect(fbR);
      fbR.connect(delayL);
      delayL.connect(wet);
      delayR.connect(wet);
      wet.connect(limiter);
      limiter.connect(ctx.destination);

      this.audioCtx = ctx;
      this.masterGainNode = master;
      this.limiterNode = limiter;
    }
    if (this.audioCtx.state === "suspended") {
      await this.audioCtx.resume();
    }
    this.awake = true;
    return true;
  }

  scheduleEvent(event: SoundscapeEvent): void {
    assertFinite(event.timeSeconds, "event.timeSeconds");
    if (event.timeSeconds < 0) {
      throw new RangeError(`event.timeSeconds must be >= 0 (got ${event.timeSeconds}).`);
    }
    if (event.durationSeconds !== undefined) {
      assertFinite(event.durationSeconds, "event.durationSeconds");
      if (event.durationSeconds <= 0) {
        throw new RangeError(`event.durationSeconds must be > 0 (got ${event.durationSeconds}).`);
      }
    }
    if (event.gain !== undefined) {
      assertFinite(event.gain, "event.gain");
      if (event.gain < 0) {
        throw new RangeError(`event.gain must be >= 0 (got ${event.gain}).`);
      }
    }
    this.scheduledEvents.push(event);
  }

  generateChordProgression(durationSeconds: number, bpm = 72, seed = this.seed): readonly SoundscapeEvent[] {
    assertFinite(durationSeconds, "durationSeconds");
    if (durationSeconds <= 0) {
      throw new RangeError(`durationSeconds must be > 0 (got ${durationSeconds}).`);
    }
    assertFinite(bpm, "bpm");
    if (bpm < 20 || bpm > 240) {
      throw new RangeError(`bpm must be in [20, 240] (got ${bpm}).`);
    }

    const rng = createPrng(seed);
    const barSeconds = (60 / bpm) * 4;
    const scale = SOUNDSCAPE_SCALES[this.generativeScale];
    const events: SoundscapeEvent[] = [];

    for (let t = 0; t < durationSeconds; t += barSeconds) {
      const degree = Math.floor(rng() * scale.length);
      const chordDur = Math.min(barSeconds * 1.15, Math.max(0.25, durationSeconds - t));
      events.push({
        kind: "chord",
        timeSeconds: Number(t.toFixed(4)),
        durationSeconds: chordDur,
        chordDegree: degree,
        gain: 0.32
      });
    }
    return events;
  }

  private computeSpatialGains(position: readonly [number, number, number] | undefined): readonly [number, number] {
    if (!this.spatialAmbience || !position) return [0.7071, 0.7071];
    const dx = position[0] - this.listener.position[0];
    const dy = position[1] - this.listener.position[1];
    const dz = position[2] - this.listener.position[2];
    const dist = Math.hypot(dx, dy, dz);
    const attenuation = 1 / (1 + 0.14 * dist + 0.015 * dist * dist);
    const pan =
      dist > 1e-5
        ? Math.max(-1, Math.min(1, (dx * this.listener.right[0] + dy * this.listener.right[1] + dz * this.listener.right[2]) / dist))
        : 0;
    const angle = (pan + 1) * Math.PI * 0.25;
    return [Math.cos(angle) * attenuation, Math.sin(angle) * attenuation];
  }

  /**
   * Deterministic offline 48 kHz stereo PCM renderer (identical virtual-clock output in
   * Node.js and browser environments for frame-exact MP4 audio muxing).
   */
  renderOfflinePcm(
    events: readonly SoundscapeEvent[],
    durationSeconds: number,
    sampleRate = 48000
  ): OfflinePcmResult {
    assertFinite(durationSeconds, "durationSeconds");
    if (durationSeconds <= 0 || durationSeconds > 600) {
      throw new RangeError(`durationSeconds must be in (0, 600] (got ${durationSeconds}).`);
    }
    if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000) {
      throw new RangeError(`sampleRate must be an integer in [8000, 192000] (got ${sampleRate}).`);
    }

    const frameCount = Math.max(1, Math.round(durationSeconds * sampleRate));
    const left = new Float32Array(frameCount);
    const right = new Float32Array(frameCount);
    const rng = createPrng(this.seed);
    const scale = SOUNDSCAPE_SCALES[this.generativeScale];

    for (let eIdx = 0; eIdx < events.length; eIdx++) {
      const ev = events[eIdx]!;
      assertFinite(ev.timeSeconds, `events[${eIdx}].timeSeconds`);
      if (ev.timeSeconds < 0 || ev.timeSeconds >= durationSeconds) continue;

      const startSample = Math.floor(ev.timeSeconds * sampleRate);
      const defaultDur =
        ev.kind === "footstep"
          ? 0.16
          : ev.kind === "impact-metal"
            ? 0.65
            : ev.kind === "impact-wood"
              ? 0.28
              : ev.kind === "chord"
                ? 2.4
                : Math.max(0.5, durationSeconds - ev.timeSeconds);
      const dur = Math.min(durationSeconds - ev.timeSeconds, ev.durationSeconds ?? defaultDur);
      const numSamples = Math.max(1, Math.min(frameCount - startSample, Math.round(dur * sampleRate)));
      const baseGain = ev.gain ?? 0.5;
      const [gainL, gainR] = this.computeSpatialGains(ev.position);

      if (ev.kind === "wind" || ev.kind === "waterfall" || ev.kind === "ambience") {
        // Filtered pink/brown noise modulated by slow gust/cascade envelope.
        let lp1 = 0;
        let lp2 = 0;
        const cutoff = ev.kind === "waterfall" ? 0.18 : ev.kind === "wind" ? 0.045 : 0.025;
        const modHz = ev.kind === "wind" ? 0.28 : ev.kind === "waterfall" ? 1.4 : 0.15;
        const phase0 = rng() * Math.PI * 2;
        for (let i = 0; i < numSamples; i++) {
          const t = i / sampleRate;
          const fadeIn = Math.min(1, t / 0.15);
          const fadeOut = Math.min(1, (dur - t) / 0.18);
          const env = Math.max(0, Math.min(fadeIn, fadeOut));
          const white = rng() * 2 - 1;
          lp1 += cutoff * (white - lp1);
          lp2 += cutoff * 0.7 * (lp1 - lp2);
          const gust = 0.65 + 0.35 * Math.sin(2 * Math.PI * modHz * t + phase0);
          const sample = (ev.kind === "waterfall" ? lp1 * 0.75 + white * 0.12 : lp2 * 1.9) * gust * env * baseGain;
          const idx = startSample + i;
          left[idx]! += sample * gainL;
          right[idx]! += sample * gainR;
        }
      } else if (ev.kind === "footstep" || ev.kind === "impact-wood") {
        // Band-limited transient thump + fibrous wood crack harmonics.
        const f0 =
          ev.pitchHz ??
          (ev.material === "wood" || ev.kind === "impact-wood"
            ? 185
            : ev.material === "metal"
              ? 420
              : ev.material === "grass"
                ? 110
                : 145);
        let lp = 0;
        for (let i = 0; i < numSamples; i++) {
          const t = i / sampleRate;
          const decay = Math.exp(-t * (ev.kind === "impact-wood" ? 16 : 26));
          const noise = rng() * 2 - 1;
          lp += 0.25 * (noise - lp);
          const body =
            Math.sin(2 * Math.PI * f0 * t) * 0.65 +
            Math.sin(2 * Math.PI * f0 * 2.38 * t) * 0.3 +
            lp * 0.55;
          const sample = body * decay * baseGain;
          const idx = startSample + i;
          left[idx]! += sample * gainL;
          right[idx]! += sample * gainR;
        }
      } else if (ev.kind === "impact-metal") {
        // Inharmonic modal sheet-metal crumple resonances + short scrape burst.
        const f0 = ev.pitchHz ?? 290;
        const ratios = [1.0, 1.58, 2.17, 2.91, 3.76];
        for (let i = 0; i < numSamples; i++) {
          const t = i / sampleRate;
          let sum = 0;
          for (let m = 0; m < ratios.length; m++) {
            const modalDecay = Math.exp(-t * (4.5 + m * 3.8));
            sum += Math.sin(2 * Math.PI * f0 * ratios[m]! * t) * modalDecay * (0.45 / (m + 1));
          }
          const scrape = (rng() * 2 - 1) * Math.exp(-t * 38) * 0.35;
          const sample = (sum + scrape) * baseGain;
          const idx = startSample + i;
          left[idx]! += sample * gainL;
          right[idx]! += sample * gainR;
        }
      } else if (ev.kind === "chord") {
        // Warm stereo detuned triad pad drawn from `generativeScale`.
        const deg = ((ev.chordDegree ?? 0) % scale.length + scale.length) % scale.length;
        const semis = [
          scale[deg]!,
          scale[(deg + 2) % scale.length]! + (deg + 2 >= scale.length ? 12 : 0),
          scale[(deg + 4) % scale.length]! + (deg + 4 >= scale.length ? 12 : 0)
        ];
        const freqs = semis.map((s) => midiToHz(this.rootMidi + s));
        const attack = Math.min(0.35, dur * 0.25);
        const release = Math.min(0.5, dur * 0.35);

        for (let i = 0; i < numSamples; i++) {
          const t = i / sampleRate;
          const envA = attack > 0 ? Math.min(1, t / attack) : 1;
          const envR = release > 0 ? Math.min(1, (dur - t) / release) : 1;
          const env = Math.max(0, Math.min(envA, envR));
          let sL = 0;
          let sR = 0;
          for (let n = 0; n < freqs.length; n++) {
            const f = freqs[n]!;
            sL += Math.sin(2 * Math.PI * f * 0.9985 * t) * 0.26 + Math.sin(2 * Math.PI * f * 2 * t) * 0.06;
            sR += Math.sin(2 * Math.PI * f * 1.0015 * t) * 0.26 + Math.sin(2 * Math.PI * f * 2 * t) * 0.06;
          }
          const idx = startSample + i;
          left[idx]! += sL * env * baseGain * gainL;
          right[idx]! += sR * env * baseGain * gainR;
        }
      }
    }

    // Stereo cross-fed algorithmic delay/reverb bus.
    if (this.reverbWet > 0) {
      const delaySamplesL = Math.max(1, Math.round(0.089 * sampleRate));
      const delaySamplesR = Math.max(1, Math.round(0.127 * sampleRate));
      const bufL = new Float32Array(delaySamplesL);
      const bufR = new Float32Array(delaySamplesR);
      const fb = Math.min(0.68, Math.max(0.15, this.reverbDecaySeconds * 0.2));
      const wet = this.reverbWet;
      let ptrL = 0;
      let ptrR = 0;

      for (let i = 0; i < frameCount; i++) {
        const dryL = left[i]!;
        const dryR = right[i]!;
        const tapL = bufL[ptrL]!;
        const tapR = bufR[ptrR]!;
        bufL[ptrL] = dryL + tapR * fb;
        bufR[ptrR] = dryR + tapL * fb;
        ptrL = (ptrL + 1) % delaySamplesL;
        ptrR = (ptrR + 1) % delaySamplesR;
        left[i] = dryL + tapL * wet;
        right[i] = dryR + tapR * wet;
      }
    }

    // Master gain + soft-knee dynamics ceiling limiter at `limiterDb`.
    const ceiling = dbToLinear(this.limiterDb);
    let peak = 0;
    let sumSq = 0;

    for (let i = 0; i < frameCount; i++) {
      let l = left[i]! * this.masterGain;
      let r = right[i]! * this.masterGain;
      const absMax = Math.max(Math.abs(l), Math.abs(r));
      if (absMax > ceiling * 0.85) {
        // Smooth tanh-style brickwall limiting guarantees output stays <= ceiling.
        const limited = ceiling * Math.tanh(absMax / ceiling);
        const scaleRatio = limited / absMax;
        l *= scaleRatio;
        r *= scaleRatio;
      }
      left[i] = l;
      right[i] = r;
      const m = Math.max(Math.abs(l), Math.abs(r));
      if (m > peak) peak = m;
      sumSq += 0.5 * (l * l + r * r);
    }

    const rms = Math.sqrt(sumSq / frameCount);
    return {
      sampleRate,
      durationSeconds,
      frameCount,
      channels: [left, right],
      peakDb: Number(linearToDb(peak).toFixed(3)),
      rmsDb: Number(linearToDb(rms).toFixed(3)),
      limiterCeilingLinear: ceiling
    };
  }

  renderOfflineWav(events: readonly SoundscapeEvent[], durationSeconds: number, sampleRate = 48000): Uint8Array {
    const pcm = this.renderOfflinePcm(events, durationSeconds, sampleRate);
    return encodeStereoWav(pcm.channels[0], pcm.channels[1], sampleRate);
  }

  dispose(): void {
    this.scheduledEvents.length = 0;
    this.awake = false;
    if (this.audioCtx) {
      // The context is injected (usually shared), so detach this soundscape's graph instead of closing it.
      this.limiterNode?.disconnect();
      this.masterGainNode?.disconnect();
      this.audioCtx = null;
      this.masterGainNode = null;
      this.limiterNode = null;
    }
  }
}
