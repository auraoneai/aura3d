/**
 * Aura3D 6.4.0 — Real-Time & Offline Audio-Reactive Shader Driver:
 * Web Audio AnalyserNode + Pure-TS Radix-2 FFT / RMS / Half-Wave Spectral-Flux /
 * Adaptive Beat-Onset Extractor packing 1D RGBA8 (`Uint8Array`) & RGBA32F (`Float32Array`)
 * GPU DataTextures and uniform vectors for WebGPU/WebGL2 shaders.
 *
 * Zero top-level side effects; zero per-frame allocations after construction.
 */

export type AudioBandName = "sub" | "bass" | "mid" | "high";

export const AUDIO_BAND_NAMES: readonly AudioBandName[] = Object.freeze([
  "sub",
  "bass",
  "mid",
  "high"
]);

export const AUDIO_BAND_RANGES_HZ: Readonly<Record<AudioBandName, readonly [number, number]>> = Object.freeze({
  sub: Object.freeze([20, 60] as const),
  bass: Object.freeze([60, 250] as const),
  mid: Object.freeze([250, 2000] as const),
  high: Object.freeze([2000, 16000] as const)
});

/** Minimal structural subset of Web Audio `AnalyserNode` (works without DOM lib globals). */
export interface AudioAnalyserNodeLike {
  readonly fftSize: number;
  readonly frequencyBinCount: number;
  readonly context?: { readonly sampleRate: number };
  getByteFrequencyData(array: Uint8Array): void;
  getFloatTimeDomainData?(array: Float32Array): void;
  getByteTimeDomainData?(array: Uint8Array): void;
}

/** Minimal structural subset of Web Audio `MediaElementAudioSourceNode`. */
export interface AudioMediaSourceLike {
  readonly context: { readonly sampleRate: number; createAnalyser(): AudioAnalyserNodeLike };
  connect(destination: unknown): unknown;
}

/** Input an {@link AudioReactiveAnalyzer} reads: an analyser node, a media source node, the game audio bus, or offline PCM. */
export type AudioReactiveAnalyzerSource = AudioAnalyserNodeLike | AudioMediaSourceLike | "game-audio" | "offline";

export interface AudioBeatEvent {
  readonly timestampSec: number;
  readonly beatIndex: number;
  readonly strength: number;
  readonly flux: number;
  readonly threshold: number;
  readonly rms: number;
  readonly estimatedBpm: number;
  readonly bands: Readonly<Record<AudioBandName, number>>;
}

/** Options for {@link AudioReactiveAnalyzer}. */
export interface AudioReactiveAnalyzerOptions {
  /** Web Audio `AnalyserNode`, `MediaElementAudioSourceNode`, `"game-audio"`, or `"offline"` (default `"offline"`). */
  readonly source?: AudioReactiveAnalyzerSource;
  /** Active frequency bands to monitor & expose (default all four: `sub`, `bass`, `mid`, `high`). */
  readonly bands?: readonly AudioBandName[];
  /** FFT size (power of 2 in `[64, 8192]`, default `1024`). */
  readonly fftSize?: number;
  /** Audio sample rate in Hz in `[8000, 192000]` (default `44100`). */
  readonly sampleRate?: number;
  /** Exponential smoothing factor in `[0, 0.99]` for spectrum & band envelopes (default `0.65`). */
  readonly smoothing?: number;
  /** Adaptive spectral-flux multiplier threshold in `[1.01, 10]` (default `1.45`). */
  readonly beatThreshold?: number;
  /** Minimum refractory interval between beat onsets in ms in `[50, 2000]` (default `220`). */
  readonly minBeatIntervalMs?: number;
  /** Rolling spectral-flux window length in frames in `[8, 256]` (default `43`). */
  readonly fluxHistorySize?: number;
  /** Optional callback fired synchronously when a beat onset is detected. */
  readonly onBeat?: (event: AudioBeatEvent) => void;
}

/** @deprecated Renamed to {@link AudioReactiveAnalyzerSource}; `AudioReactiveSource` is the game kit's type. */
export type AudioReactiveSource = AudioReactiveAnalyzerSource;
/** @deprecated Renamed to {@link AudioReactiveAnalyzerOptions}; `AudioReactiveOptions` is the game kit's type. */
export type AudioReactiveOptions = AudioReactiveAnalyzerOptions;

export interface AudioReactiveFrame {
  readonly timestampSec: number;
  readonly rms: number;
  readonly peak: number;
  readonly spectralFlux: number;
  readonly adaptiveThreshold: number;
  readonly beat: boolean;
  readonly beatStrength: number;
  readonly beatPulse: number;
  readonly beatCount: number;
  readonly estimatedBpm: number;
  readonly bands: Readonly<Record<AudioBandName, number>>;
  readonly binCount: number;
  readonly textureDataU8: Uint8Array;
  readonly textureDataF32: Float32Array;
  readonly uniformData: Float32Array;
}

export interface SyntheticBeatPcmOptions {
  /** Tempo in beats per minute in `[30, 300]` (default `132`). */
  readonly bpm?: number;
  /** Sample rate in Hz in `[8000, 192000]` (default `44100`). */
  readonly sampleRate?: number;
  /** Signal length in seconds in `[0.25, 60]` (default `4.0`). */
  readonly durationSec?: number;
  /** Kick fundamental frequency in Hz (default `65`). */
  readonly kickFreqHz?: number;
  /** Kick exponential decay in seconds (default `0.09`). */
  readonly kickDecaySec?: number;
  /** Peak kick amplitude in `(0, 1]` (default `0.95`). */
  readonly amplitude?: number;
  /** First beat offset in seconds (default `0.15`). */
  readonly startOffsetSec?: number;
}

function isPowerOfTwo(n: number): boolean {
  return Number.isInteger(n) && n >= 2 && (n & (n - 1)) === 0;
}

function assertFiniteRange(value: number, min: number, max: number, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`AudioReactiveDriver: ${name} must be a finite number in [${min}, ${max}], got ${String(value)}.`);
  }
  return value;
}

function isAnalyserNodeLike(src: unknown): src is AudioAnalyserNodeLike {
  return (
    typeof src === "object" &&
    src !== null &&
    typeof (src as AudioAnalyserNodeLike).getByteFrequencyData === "function" &&
    typeof (src as AudioAnalyserNodeLike).frequencyBinCount === "number"
  );
}

function isMediaSourceLike(src: unknown): src is AudioMediaSourceLike {
  return (
    typeof src === "object" &&
    src !== null &&
    typeof (src as AudioMediaSourceLike).connect === "function" &&
    typeof (src as AudioMediaSourceLike).context?.createAnalyser === "function"
  );
}

/**
 * Generates a deterministic synthetic kick-drum + percussive click PCM signal
 * at an exact BPM (e.g. `132` BPM) for offline verification and rhythm tests.
 */
export function generateSyntheticBeatPcm(options: SyntheticBeatPcmOptions = {}): Float32Array {
  const bpm = assertFiniteRange(options.bpm ?? 132, 30, 300, "bpm");
  const sampleRate = Math.floor(assertFiniteRange(options.sampleRate ?? 44100, 8000, 192000, "sampleRate"));
  const durationSec = assertFiniteRange(options.durationSec ?? 4.0, 0.25, 60, "durationSec");
  const kickFreqHz = assertFiniteRange(options.kickFreqHz ?? 65, 25, 400, "kickFreqHz");
  const kickDecaySec = assertFiniteRange(options.kickDecaySec ?? 0.09, 0.01, 0.5, "kickDecaySec");
  const amplitude = assertFiniteRange(options.amplitude ?? 0.95, 0.01, 1.0, "amplitude");
  const startOffsetSec = assertFiniteRange(options.startOffsetSec ?? 0.15, 0, durationSec, "startOffsetSec");

  const totalSamples = Math.floor(sampleRate * durationSec);
  const pcm = new Float32Array(totalSamples);
  const beatPeriodSec = 60 / bpm;

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    // Gentle continuous mid-band harmonic bed so spectral flux baseline is non-zero
    let sample = 0.025 * Math.sin(2 * Math.PI * 440 * t);

    if (t >= startOffsetSec) {
      const localT = (t - startOffsetSec) % beatPeriodSec;
      if (localT < 0.22) {
        const kickEnv = Math.exp(-localT / kickDecaySec);
        // Pitch-swept kick body (140 Hz -> kickFreqHz) + crisp attack transient
        const instFreq = kickFreqHz + 95 * Math.exp(-localT / 0.018);
        const body = Math.sin(2 * Math.PI * instFreq * localT) * kickEnv;
        const attackEnv = Math.exp(-localT / 0.008);
        const click =
          (Math.sin(2 * Math.PI * 1200 * localT) + 0.6 * Math.sin(2 * Math.PI * 3600 * localT)) *
          0.35 *
          attackEnv;
        sample += (body + click) * amplitude;
      }
    }

    pcm[i] = Math.max(-1, Math.min(1, sample));
  }
  return pcm;
}

/**
 * Real-time & offline audio-reactive FFT / RMS / spectral-flux / beat-onset analyzer.
 * Packs a 1D RGBA8 (`Uint8Array`) and RGBA32F (`Float32Array`) GPU DataTexture buffer
 * (`width = binCount`, `height = 1`) where:
 * - `R` = instantaneous normalized magnitude spectrum
 * - `G` = smoothed magnitude spectrum
 * - `B` = normalized time-domain waveform (`0.5 + 0.5 * sample`)
 * - `A` = band envelope & beat pulse intensity
 */
export class AudioReactiveAnalyzer {
  readonly fftSize: number;
  readonly binCount: number;
  readonly sampleRate: number;
  readonly smoothing: number;
  readonly beatThreshold: number;
  readonly minBeatIntervalSec: number;
  readonly activeBands: readonly AudioBandName[];
  readonly sourceKind: "analyser" | "media-element" | "game-audio" | "offline";

  /** 1D RGBA8 DataTexture payload (`binCount * 4` bytes). */
  readonly textureDataU8: Uint8Array;
  /** 1D RGBA32F DataTexture payload (`binCount * 4` floats). */
  readonly textureDataF32: Float32Array;
  /** Two packed `vec4` uniforms: `[sub, bass, mid, high, rms, spectralFlux, beatPulse, estimatedBpm]`. */
  readonly uniformData: Float32Array;

  private analyser: AudioAnalyserNodeLike | null = null;
  private readonly onBeatCallback?: (event: AudioBeatEvent) => void;

  // Pre-allocated FFT & analysis scratch buffers (zero GC per frame)
  private readonly hannWindow: Float32Array;
  private readonly bitRev: Uint32Array;
  private readonly fftRe: Float32Array;
  private readonly fftIm: Float32Array;
  private readonly magnitudes: Float32Array;
  private readonly prevMagnitudes: Float32Array;
  private readonly smoothedMagnitudes: Float32Array;
  private readonly waveform: Float32Array;
  private readonly byteFreqScratch: Uint8Array;
  private readonly byteTimeScratch: Uint8Array;
  private readonly fluxHistory: Float32Array;
  private fluxCursor = 0;
  private fluxFilled = 0;

  private readonly bandValues: Record<AudioBandName, number> = { sub: 0, bass: 0, mid: 0, high: 0 };
  private readonly beatTimestamps: number[] = [];
  private lastBeatTimeSec = -1e9;
  private lastTimestampSec = 0;
  private beatCount = 0;
  private beatPulse = 0;
  private estimatedBpm = 0;
  private hasPreviousSpectrum = false;

  constructor(options: AudioReactiveAnalyzerOptions = {}) {
    const requestedBands = options.bands ?? AUDIO_BAND_NAMES;
    if (!Array.isArray(requestedBands) || requestedBands.length === 0) {
      throw new RangeError("AudioReactiveAnalyzer: bands must be a non-empty array.");
    }
    for (const band of requestedBands) {
      if (!AUDIO_BAND_NAMES.includes(band)) {
        throw new RangeError(`AudioReactiveAnalyzer: unknown frequency band "${String(band)}".`);
      }
    }
    this.activeBands = Object.freeze([...new Set(requestedBands)]);

    let fftSize = options.fftSize ?? 1024;
    let sampleRate = options.sampleRate ?? 44100;

    const src = options.source ?? "offline";
    if (isAnalyserNodeLike(src)) {
      this.analyser = src;
      this.sourceKind = "analyser";
      fftSize = options.fftSize ?? src.fftSize;
      sampleRate = options.sampleRate ?? src.context?.sampleRate ?? 44100;
    } else if (isMediaSourceLike(src)) {
      const node = src.context.createAnalyser();
      src.connect(node);
      this.analyser = node;
      this.sourceKind = "media-element";
      fftSize = options.fftSize ?? node.fftSize;
      sampleRate = options.sampleRate ?? src.context.sampleRate;
    } else if (src === "game-audio") {
      this.sourceKind = "game-audio";
    } else if (src === "offline") {
      this.sourceKind = "offline";
    } else {
      throw new RangeError(`AudioReactiveAnalyzer: unsupported audio source "${String(src)}".`);
    }

    if (!isPowerOfTwo(fftSize) || fftSize < 64 || fftSize > 8192) {
      throw new RangeError(`AudioReactiveAnalyzer: fftSize must be a power of 2 in [64, 8192], got ${fftSize}.`);
    }
    this.fftSize = fftSize;
    this.binCount = fftSize >> 1;
    this.sampleRate = assertFiniteRange(sampleRate, 8000, 192000, "sampleRate");
    this.smoothing = assertFiniteRange(options.smoothing ?? 0.65, 0, 0.99, "smoothing");
    this.beatThreshold = assertFiniteRange(options.beatThreshold ?? 1.45, 1.01, 10, "beatThreshold");
    this.minBeatIntervalSec = assertFiniteRange(options.minBeatIntervalMs ?? 220, 50, 2000, "minBeatIntervalMs") / 1000;
    const historySize = Math.floor(assertFiniteRange(options.fluxHistorySize ?? 43, 8, 256, "fluxHistorySize"));
    this.onBeatCallback = options.onBeat;

    this.textureDataU8 = new Uint8Array(this.binCount * 4);
    this.textureDataF32 = new Float32Array(this.binCount * 4);
    this.uniformData = new Float32Array(8);

    this.hannWindow = new Float32Array(fftSize);
    for (let i = 0; i < fftSize; i++) {
      this.hannWindow[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
    }

    this.bitRev = new Uint32Array(fftSize);
    const bits = Math.round(Math.log2(fftSize));
    for (let i = 0; i < fftSize; i++) {
      let x = i;
      let rev = 0;
      for (let b = 0; b < bits; b++) {
        rev = (rev << 1) | (x & 1);
        x >>>= 1;
      }
      this.bitRev[i] = rev;
    }

    this.fftRe = new Float32Array(fftSize);
    this.fftIm = new Float32Array(fftSize);
    this.magnitudes = new Float32Array(this.binCount);
    this.prevMagnitudes = new Float32Array(this.binCount);
    this.smoothedMagnitudes = new Float32Array(this.binCount);
    this.waveform = new Float32Array(fftSize);
    this.byteFreqScratch = new Uint8Array(this.binCount);
    this.byteTimeScratch = new Uint8Array(fftSize);
    this.fluxHistory = new Float32Array(historySize);
  }

  attachAnalyser(analyser: AudioAnalyserNodeLike): void {
    if (!isAnalyserNodeLike(analyser)) {
      throw new RangeError("AudioReactiveAnalyzer.attachAnalyser: expected an AnalyserNode-compatible object.");
    }
    this.analyser = analyser;
  }

  reset(): void {
    this.magnitudes.fill(0);
    this.prevMagnitudes.fill(0);
    this.smoothedMagnitudes.fill(0);
    this.waveform.fill(0);
    this.fluxHistory.fill(0);
    this.textureDataU8.fill(0);
    this.textureDataF32.fill(0);
    this.uniformData.fill(0);
    this.bandValues.sub = 0;
    this.bandValues.bass = 0;
    this.bandValues.mid = 0;
    this.bandValues.high = 0;
    this.fluxCursor = 0;
    this.fluxFilled = 0;
    this.beatTimestamps.length = 0;
    this.lastBeatTimeSec = -1e9;
    this.lastTimestampSec = 0;
    this.beatCount = 0;
    this.beatPulse = 0;
    this.estimatedBpm = 0;
    this.hasPreviousSpectrum = false;
  }

  private computeRadix2Fft(samples: ArrayLike<number>): void {
    const N = this.fftSize;
    const re = this.fftRe;
    const im = this.fftIm;
    const win = this.hannWindow;
    const rev = this.bitRev;
    const len = Math.min(samples.length, N);

    for (let i = 0; i < N; i++) {
      const s = i < len ? (samples[i] ?? 0) : 0;
      this.waveform[i] = s;
      const j = rev[i]!;
      re[j] = s * win[i]!;
      im[j] = 0;
    }

    for (let size = 2; size <= N; size <<= 1) {
      const half = size >> 1;
      const step = (-2 * Math.PI) / size;
      const wStepRe = Math.cos(step);
      const wStepIm = Math.sin(step);
      for (let start = 0; start < N; start += size) {
        let wRe = 1;
        let wIm = 0;
        for (let k = 0; k < half; k++) {
          const evenIdx = start + k;
          const oddIdx = evenIdx + half;
          const oRe = re[oddIdx]!;
          const oIm = im[oddIdx]!;
          const tRe = wRe * oRe - wIm * oIm;
          const tIm = wRe * oIm + wIm * oRe;
          re[oddIdx] = re[evenIdx]! - tRe;
          im[oddIdx] = im[evenIdx]! - tIm;
          re[evenIdx] = re[evenIdx]! + tRe;
          im[evenIdx] = im[evenIdx]! + tIm;
          const nextWRe = wRe * wStepRe - wIm * wStepIm;
          wIm = wRe * wStepIm + wIm * wStepRe;
          wRe = nextWRe;
        }
      }
    }

    const norm = 2 / N;
    for (let k = 0; k < this.binCount; k++) {
      const mag = Math.hypot(re[k]!, im[k]!) * norm;
      // Gentle perceptual compression into [0, 1]
      this.magnitudes[k] = Math.min(1, mag * 2.2);
    }
  }

  /**
   * Feeds a raw mono PCM buffer slice (deterministic offline or AudioWorklet capture)
   * and updates FFT spectrum, band energies, spectral flux, beat onset & 1D GPU DataTextures.
   */
  feedPcm(samples: ArrayLike<number>, timestampSec?: number): AudioReactiveFrame {
    if (!samples || typeof samples.length !== "number" || samples.length === 0) {
      throw new RangeError("AudioReactiveAnalyzer.feedPcm: samples must be a non-empty ArrayLike<number>.");
    }
    const ts =
      timestampSec !== undefined
        ? assertFiniteRange(timestampSec, 0, 1e9, "timestampSec")
        : this.lastTimestampSec + samples.length / this.sampleRate;

    this.computeRadix2Fft(samples);
    return this.finalizeFrame(ts);
  }

  /**
   * Pulls live FFT + waveform data from an attached Web Audio `AnalyserNode`
   * and updates band energies, beat detection & 1D GPU DataTextures.
   */
  updateFromAnalyser(timestampSec?: number): AudioReactiveFrame {
    if (!this.analyser) {
      throw new RangeError("AudioReactiveAnalyzer.updateFromAnalyser: no AnalyserNode attached.");
    }
    const ts =
      timestampSec !== undefined
        ? assertFiniteRange(timestampSec, 0, 1e9, "timestampSec")
        : this.lastTimestampSec + this.fftSize / this.sampleRate;

    const count = Math.min(this.binCount, this.analyser.frequencyBinCount);
    this.analyser.getByteFrequencyData(this.byteFreqScratch);
    for (let i = 0; i < this.binCount; i++) {
      this.magnitudes[i] = i < count ? this.byteFreqScratch[i]! / 255 : 0;
    }

    if (typeof this.analyser.getFloatTimeDomainData === "function") {
      this.analyser.getFloatTimeDomainData(this.waveform);
    } else if (typeof this.analyser.getByteTimeDomainData === "function") {
      this.analyser.getByteTimeDomainData(this.byteTimeScratch);
      for (let i = 0; i < this.fftSize; i++) {
        this.waveform[i] = (this.byteTimeScratch[i]! - 128) / 128;
      }
    }

    return this.finalizeFrame(ts);
  }

  /**
   * Streams an entire PCM track through overlapping frames (`hopSize` samples apart)
   * and returns all detected beat onset events — ideal for offline audio baking & testing.
   */
  analyzePcmTrack(
    pcm: ArrayLike<number>,
    hopSize = this.fftSize >> 1
  ): { readonly beats: readonly AudioBeatEvent[]; readonly lastFrame: AudioReactiveFrame | null; readonly estimatedBpm: number } {
    if (!pcm || pcm.length < this.fftSize) {
      throw new RangeError(`AudioReactiveAnalyzer.analyzePcmTrack: pcm length must be >= fftSize (${this.fftSize}).`);
    }
    const hop = Math.floor(assertFiniteRange(hopSize, 16, this.fftSize, "hopSize"));
    const windowBuf = new Float32Array(this.fftSize);
    const beats: AudioBeatEvent[] = [];
    let lastFrame: AudioReactiveFrame | null = null;

    for (let offset = 0; offset + this.fftSize <= pcm.length; offset += hop) {
      for (let i = 0; i < this.fftSize; i++) {
        windowBuf[i] = pcm[offset + i] ?? 0;
      }
      const ts = (offset + this.fftSize * 0.5) / this.sampleRate;
      const frame = this.feedPcm(windowBuf, ts);
      lastFrame = frame;
      if (frame.beat) {
        beats.push({
          timestampSec: frame.timestampSec,
          beatIndex: frame.beatCount,
          strength: frame.beatStrength,
          flux: frame.spectralFlux,
          threshold: frame.adaptiveThreshold,
          rms: frame.rms,
          estimatedBpm: frame.estimatedBpm,
          bands: { ...frame.bands }
        });
      }
    }

    return { beats, lastFrame, estimatedBpm: this.estimatedBpm };
  }

  private finalizeFrame(timestampSec: number): AudioReactiveFrame {
    const dt = Math.max(0, timestampSec - this.lastTimestampSec);
    this.lastTimestampSec = timestampSec;

    // 1. RMS & peak from time-domain waveform
    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < this.fftSize; i++) {
      const s = this.waveform[i]!;
      sumSq += s * s;
      const a = Math.abs(s);
      if (a > peak) peak = a;
    }
    const rms = Math.sqrt(sumSq / this.fftSize);

    // 2. Half-wave rectified spectral flux & smoothed spectrum
    let flux = 0;
    const smooth = this.smoothing;
    const invSmooth = 1 - smooth;
    for (let k = 0; k < this.binCount; k++) {
      const cur = this.magnitudes[k]!;
      const prev = this.prevMagnitudes[k]!;
      if (this.hasPreviousSpectrum && cur > prev) {
        // Slight emphasis on sub/bass/low-mid bins for rhythmic beat precision
        const weight = k < Math.max(16, this.binCount >> 3) ? 1.6 : 1.0;
        flux += (cur - prev) * weight;
      }
      this.prevMagnitudes[k] = cur;
      this.smoothedMagnitudes[k] = this.smoothedMagnitudes[k]! * smooth + cur * invSmooth;
    }
    flux /= Math.max(1, this.binCount * 0.12);
    this.hasPreviousSpectrum = true;

    // 3. Band energies (`sub`, `bass`, `mid`, `high`)
    const binHz = this.sampleRate / this.fftSize;
    for (const band of AUDIO_BAND_NAMES) {
      const [loHz, hiHz] = AUDIO_BAND_RANGES_HZ[band];
      const loBin = Math.max(1, Math.floor(loHz / binHz));
      const hiBin = Math.min(this.binCount - 1, Math.max(loBin, Math.ceil(hiHz / binHz)));
      let bandSum = 0;
      let count = 0;
      for (let b = loBin; b <= hiBin; b++) {
        bandSum += this.smoothedMagnitudes[b]!;
        count += 1;
      }
      const avg = count > 0 ? bandSum / count : 0;
      this.bandValues[band] = this.activeBands.includes(band) ? avg : 0;
    }

    // 4. Adaptive spectral-flux beat onset detector
    let historyMean = 0;
    for (let i = 0; i < this.fluxFilled; i++) {
      historyMean += this.fluxHistory[i]!;
    }
    if (this.fluxFilled > 0) historyMean /= this.fluxFilled;

    let historyVar = 0;
    for (let i = 0; i < this.fluxFilled; i++) {
      const d = this.fluxHistory[i]! - historyMean;
      historyVar += d * d;
    }
    const historyStd = this.fluxFilled > 1 ? Math.sqrt(historyVar / this.fluxFilled) : 0;
    const adaptiveThreshold = Math.max(0.025, historyMean * this.beatThreshold + historyStd * 0.35);

    let beat = false;
    let beatStrength = 0;
    const enoughHistory = this.fluxFilled >= 4;
    const outsideRefractory = timestampSec - this.lastBeatTimeSec >= this.minBeatIntervalSec;

    if (enoughHistory && outsideRefractory && flux > adaptiveThreshold && rms > 0.04) {
      beat = true;
      beatStrength = Math.min(4, flux / Math.max(adaptiveThreshold, 1e-4));
      this.beatCount += 1;
      this.beatPulse = 1.0;
      this.lastBeatTimeSec = timestampSec;
      this.beatTimestamps.push(timestampSec);
      if (this.beatTimestamps.length > 16) this.beatTimestamps.shift();
      this.recomputeEstimatedBpm();
    } else {
      this.beatPulse *= Math.exp(-dt * 7.5);
    }

    // Push current flux into rolling history after thresholding so the onset doesn't mask itself
    this.fluxHistory[this.fluxCursor] = flux;
    this.fluxCursor = (this.fluxCursor + 1) % this.fluxHistory.length;
    if (this.fluxFilled < this.fluxHistory.length) this.fluxFilled += 1;

    // 5. Pack 1D GPU DataTextures (RGBA8 + RGBA32F) & uniform vec4 pair
    const u8 = this.textureDataU8;
    const f32 = this.textureDataF32;
    const bandQuarter = Math.max(1, this.binCount >> 2);
    for (let i = 0; i < this.binCount; i++) {
      const r = Math.min(1, Math.max(0, this.magnitudes[i]!));
      const g = Math.min(1, Math.max(0, this.smoothedMagnitudes[i]!));
      const waveIdx = Math.min(this.fftSize - 1, i << 1);
      const b = Math.min(1, Math.max(0, 0.5 + 0.5 * this.waveform[waveIdx]!));
      const bandIdx = Math.min(3, Math.floor(i / bandQuarter));
      const bandKey = AUDIO_BAND_NAMES[bandIdx]!;
      const a = Math.min(1, Math.max(0, this.bandValues[bandKey] * 0.65 + this.beatPulse * 0.35));

      const o = i * 4;
      f32[o] = r;
      f32[o + 1] = g;
      f32[o + 2] = b;
      f32[o + 3] = a;

      u8[o] = Math.round(r * 255);
      u8[o + 1] = Math.round(g * 255);
      u8[o + 2] = Math.round(b * 255);
      u8[o + 3] = Math.round(a * 255);
    }

    this.uniformData[0] = this.bandValues.sub;
    this.uniformData[1] = this.bandValues.bass;
    this.uniformData[2] = this.bandValues.mid;
    this.uniformData[3] = this.bandValues.high;
    this.uniformData[4] = rms;
    this.uniformData[5] = flux;
    this.uniformData[6] = this.beatPulse;
    this.uniformData[7] = this.estimatedBpm;

    const bandsSnapshot: Readonly<Record<AudioBandName, number>> = Object.freeze({
      sub: this.bandValues.sub,
      bass: this.bandValues.bass,
      mid: this.bandValues.mid,
      high: this.bandValues.high
    });

    if (beat && this.onBeatCallback) {
      this.onBeatCallback({
        timestampSec,
        beatIndex: this.beatCount,
        strength: beatStrength,
        flux,
        threshold: adaptiveThreshold,
        rms,
        estimatedBpm: this.estimatedBpm,
        bands: bandsSnapshot
      });
    }

    return {
      timestampSec,
      rms,
      peak,
      spectralFlux: flux,
      adaptiveThreshold,
      beat,
      beatStrength,
      beatPulse: this.beatPulse,
      beatCount: this.beatCount,
      estimatedBpm: this.estimatedBpm,
      bands: bandsSnapshot,
      binCount: this.binCount,
      textureDataU8: this.textureDataU8,
      textureDataF32: this.textureDataF32,
      uniformData: this.uniformData
    };
  }

  private recomputeEstimatedBpm(): void {
    const n = this.beatTimestamps.length;
    if (n < 2) return;
    const intervals: number[] = [];
    for (let i = 1; i < n; i++) {
      const ibi = this.beatTimestamps[i]! - this.beatTimestamps[i - 1]!;
      if (ibi >= 0.2 && ibi <= 2.0) {
        intervals.push(ibi);
      }
    }
    if (intervals.length === 0) return;
    intervals.sort((a, b) => a - b);
    const mid = intervals.length >> 1;
    const medianIbi =
      intervals.length % 2 === 1
        ? intervals[mid]!
        : (intervals[mid - 1]! + intervals[mid]!) * 0.5;
    this.estimatedBpm = Math.max(30, Math.min(300, 60 / medianIbi));
  }
}
