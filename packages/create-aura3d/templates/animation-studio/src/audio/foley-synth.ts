/**
 * foley-synth.ts — $0 procedural Foley SFX synthesizer (pure TypeScript, deterministic).
 *
 * Algorithms ported semantically from `explainer-video` `core/audio/synth_audio.py:synth_sfx`
 * (MIT, © 2026 Crazy Mei) — re-expressed without NumPy/SciPy: seeded `mulberry32` noise,
 * RBJ-cookbook biquads in place of Butterworth `lfilter`, phase-accumulated sweeps. Adds two
 * original recipes (`impact_thud`, `swell_reverse`) for 16 SFX, plus 6 parametric contact SFX
 * (`contact-synth.ts`: footstep, scuff, toe_off, grip_take, grip_release, cloth_brush) — 22 total.
 *
 * Every clip is interleaved stereo `Float32Array` at `sampleRate` (default 48 kHz), peak-
 * normalized to −1 dBFS. Per-SFX loudness is applied at placement time from `SFX_DEFAULT_GAIN`
 * (or the event's own `gain`).
 */
import type { ContactSfxId, ContactSoundParams, FoleySfxId } from "../episode-document.js";
import { synthContactSfx } from "./contact-synth.js";
import { gaussian, mulberry32 } from "./prng.js";

export const FOLEY_SAMPLE_RATE = 48_000;
/** −1 dBFS linear peak target for every synthesized clip. */
export const SFX_PEAK_TARGET = Math.pow(10, -1 / 20);

export const FOLEY_SFX_IDS: readonly FoleySfxId[] = [
  "whoosh", "pop", "click", "keystroke", "marker", "riser", "sub_drop", "chime",
  "radar_ping", "paper_flip", "data_tick", "glitch", "shutter", "stamp", "impact_thud", "swell_reverse",
  "footstep", "scuff", "toe_off", "grip_take", "grip_release", "cloth_brush"
];

/** Contact Foley SFX (LR-WP-7): parametric, synthesized by `contact-synth.ts` from `SoundEvent.contact`. */
export const CONTACT_SFX_IDS: readonly ContactSfxId[] = ["footstep", "scuff", "toe_off", "grip_take", "grip_release", "cloth_brush"];

export function isContactSfxId(value: string): value is ContactSfxId {
  return (CONTACT_SFX_IDS as readonly string[]).includes(value);
}

/** Default linear placement gain per SFX (relative to unity-gain speech). */
export const SFX_DEFAULT_GAIN: Readonly<Record<FoleySfxId, number>> = {
  whoosh: 0.34,
  pop: 0.42,
  click: 0.35,
  keystroke: 0.32,
  marker: 0.2,
  riser: 0.32,
  sub_drop: 0.48,
  chime: 0.3,
  radar_ping: 0.28,
  paper_flip: 0.26,
  data_tick: 0.22,
  glitch: 0.2,
  shutter: 0.25,
  stamp: 0.42,
  impact_thud: 0.45,
  swell_reverse: 0.3,
  footstep: 0.4,
  scuff: 0.22,
  toe_off: 0.18,
  grip_take: 0.3,
  grip_release: 0.2,
  cloth_brush: 0.2
};

/** Clip length in seconds per SFX (independent of sample rate). */
export const SFX_DURATION_SEC: Readonly<Record<FoleySfxId, number>> = {
  whoosh: 0.36,
  pop: 0.11,
  click: 0.045,
  keystroke: 0.055,
  marker: 0.28,
  riser: 0.85,
  sub_drop: 0.7,
  chime: 0.65,
  radar_ping: 0.9,
  paper_flip: 0.19,
  data_tick: 0.032,
  glitch: 0.14,
  shutter: 0.12,
  stamp: 0.26,
  impact_thud: 0.5,
  swell_reverse: 0.9,
  footstep: 0.32,
  scuff: 0.24,
  toe_off: 0.06,
  grip_take: 0.14,
  grip_release: 0.1,
  cloth_brush: 0.28
};

/**
 * SFX whose energy builds toward the end of the clip; auto-placement aligns the clip END
 * (not its start) with the trigger time.
 */
export const ANTICIPATORY_SFX: ReadonlySet<FoleySfxId> = new Set<FoleySfxId>(["riser", "swell_reverse"]);

export function isFoleySfxId(value: string): value is FoleySfxId {
  return (FOLEY_SFX_IDS as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------
// DSP helpers
// ---------------------------------------------------------------------------

/** tanh soft clipper. */
export function softClip(x: number, drive = 1): number {
  return Math.tanh(x * drive);
}

/**
 * Linear ADSR envelope of exactly `n` samples (port of `adsr_env`): attack → decay to
 * `sustain` → hold → release to 0. Segments shrink proportionally when they exceed `n`.
 */
export function adsr(
  n: number,
  attackSec: number,
  decaySec: number,
  sustain: number,
  releaseSec: number,
  sampleRate = FOLEY_SAMPLE_RATE
): Float32Array {
  const len = Math.max(0, Math.floor(n));
  const env = new Float32Array(len);
  if (len === 0) return env;
  let a = Math.max(1, Math.floor(attackSec * sampleRate));
  let d = Math.max(1, Math.floor(decaySec * sampleRate));
  let r = Math.max(1, Math.floor(releaseSec * sampleRate));
  if (a + d + r > len) {
    const scale = len / (a + d + r);
    a = Math.max(1, Math.floor(a * scale));
    d = Math.max(1, Math.floor(d * scale));
    r = Math.max(1, len - a - d);
  }
  const s = Math.max(0, len - a - d - r);
  let i = 0;
  for (let k = 0; k < a && i < len; k += 1, i += 1) env[i] = k / a;
  for (let k = 0; k < d && i < len; k += 1, i += 1) env[i] = 1 + (sustain - 1) * (k / d);
  for (let k = 0; k < s && i < len; k += 1, i += 1) env[i] = sustain;
  for (let k = 0; k < r && i < len; k += 1, i += 1) env[i] = sustain * (1 - (r > 1 ? k / (r - 1) : 1));
  return env;
}

/** Equal-power panner (−1 left … +1 right) → interleaved stereo. */
export function stereoPan(mono: ArrayLike<number>, pan = 0): Float32Array {
  const p = Math.max(-1, Math.min(1, Number.isFinite(pan) ? pan : 0));
  const angle = (p + 1) * (Math.PI / 4);
  const gl = Math.cos(angle);
  const gr = Math.sin(angle);
  const out = new Float32Array(mono.length * 2);
  for (let i = 0; i < mono.length; i += 1) {
    const v = mono[i]!;
    out[i * 2] = v * gl;
    out[i * 2 + 1] = v * gr;
  }
  return out;
}

export type BiquadType = "lowpass" | "highpass" | "bandpass" | "peaking" | "lowshelf" | "highshelf";

export interface BiquadCoefficients {
  readonly b0: number;
  readonly b1: number;
  readonly b2: number;
  readonly a1: number;
  readonly a2: number;
}

/** RBJ Audio-EQ-Cookbook biquad design (normalized by a0). */
export function designBiquad(
  type: BiquadType,
  freqHz: number,
  sampleRate: number,
  q = Math.SQRT1_2,
  gainDb = 0
): BiquadCoefficients {
  const f = Math.max(1, Math.min(freqHz, sampleRate * 0.49));
  const w0 = (2 * Math.PI * f) / sampleRate;
  const cw = Math.cos(w0);
  const sw = Math.sin(w0);
  const alpha = sw / (2 * Math.max(1e-4, q));
  const A = Math.pow(10, gainDb / 40);
  let b0: number;
  let b1: number;
  let b2: number;
  let a0: number;
  let a1: number;
  let a2: number;
  switch (type) {
    case "lowpass":
      b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = (1 - cw) / 2;
      a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
      break;
    case "highpass":
      b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = (1 + cw) / 2;
      a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
      break;
    case "bandpass":
      b0 = alpha; b1 = 0; b2 = -alpha;
      a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
      break;
    case "peaking":
      b0 = 1 + alpha * A; b1 = -2 * cw; b2 = 1 - alpha * A;
      a0 = 1 + alpha / A; a1 = -2 * cw; a2 = 1 - alpha / A;
      break;
    case "lowshelf": {
      const k = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 - (A - 1) * cw + k);
      b1 = 2 * A * (A - 1 - (A + 1) * cw);
      b2 = A * (A + 1 - (A - 1) * cw - k);
      a0 = A + 1 + (A - 1) * cw + k;
      a1 = -2 * (A - 1 + (A + 1) * cw);
      a2 = A + 1 + (A - 1) * cw - k;
      break;
    }
    case "highshelf": {
      const k = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 + (A - 1) * cw + k);
      b1 = -2 * A * (A - 1 + (A + 1) * cw);
      b2 = A * (A + 1 + (A - 1) * cw - k);
      a0 = A + 1 - (A - 1) * cw + k;
      a1 = 2 * (A - 1 - (A + 1) * cw);
      a2 = A + 1 - (A - 1) * cw - k;
      break;
    }
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

/**
 * In-place transposed direct-form II biquad over `x[offset], x[offset+stride], …`
 * (stride 2 + offset 0/1 filters one channel of an interleaved stereo buffer).
 */
export function applyBiquad(
  x: Float32Array | Float64Array,
  c: BiquadCoefficients,
  stride = 1,
  offset = 0
): void {
  let z1 = 0;
  let z2 = 0;
  const { b0, b1, b2, a1, a2 } = c;
  for (let i = offset; i < x.length; i += stride) {
    const input = x[i]!;
    const y = b0 * input + z1;
    z1 = b1 * input - a1 * y + z2;
    z2 = b2 * input - a2 * y;
    x[i] = y;
  }
}

/** Band-limit a mono buffer: `stages` × (high-pass at `lowHz` + low-pass at `highHz`). */
export function bandLimit(x: Float64Array, lowHz: number, highHz: number, sampleRate: number, stages = 1): void {
  const hp = designBiquad("highpass", lowHz, sampleRate);
  const lp = designBiquad("lowpass", highHz, sampleRate);
  for (let s = 0; s < stages; s += 1) {
    applyBiquad(x, hp);
    applyBiquad(x, lp);
  }
}

/** Constant-Q band-pass whose centre glides exponentially `fromHz → toHz` (64-sample coefficient blocks). */
function sweptBandpass(x: Float64Array, fromHz: number, toHz: number, q: number, sampleRate: number): void {
  const block = 64;
  let z1 = 0;
  let z2 = 0;
  const n = x.length;
  for (let start = 0; start < n; start += block) {
    const u = n > 1 ? start / (n - 1) : 0;
    const f = fromHz * Math.pow(toHz / fromHz, u);
    const { b0, b1, b2, a1, a2 } = designBiquad("bandpass", f, sampleRate, q);
    const end = Math.min(n, start + block);
    for (let i = start; i < end; i += 1) {
      const input = x[i]!;
      const y = b0 * input + z1;
      z1 = b1 * input - a1 * y + z2;
      z2 = b2 * input - a2 * y;
      x[i] = y;
    }
  }
}

function noiseBuffer(n: number, normal: () => number): Float64Array {
  const out = new Float64Array(n);
  for (let i = 0; i < n; i += 1) out[i] = normal();
  return out;
}

/** Scale interleaved stereo so |peak| = target; adds a short de-click fade at the tail. */
export function finalizeStereo(stereo: Float32Array, sampleRate: number, tailFadeSec = 0.003): Float32Array {
  const frames = stereo.length / 2;
  const fadeN = Math.min(frames, Math.max(1, Math.round(tailFadeSec * sampleRate)));
  for (let k = 0; k < fadeN; k += 1) {
    const idx = frames - fadeN + k;
    const gain = 1 - (k + 1) / fadeN;
    stereo[idx * 2] = stereo[idx * 2]! * gain;
    stereo[idx * 2 + 1] = stereo[idx * 2 + 1]! * gain;
  }
  let peak = 0;
  for (let i = 0; i < stereo.length; i += 1) {
    const a = Math.abs(stereo[i]!);
    if (a > peak) peak = a;
  }
  if (peak > 1e-9) {
    const scale = SFX_PEAK_TARGET / peak;
    for (let i = 0; i < stereo.length; i += 1) stereo[i] = stereo[i]! * scale;
  }
  return stereo;
}

// ---------------------------------------------------------------------------
// SFX recipes
// ---------------------------------------------------------------------------

export interface SynthSfxOptions {
  readonly seed: number;
  readonly pan?: number;
  readonly sampleRate?: number;
  /** Contact SFX only: material / wet / intensity (defaults: wood, dry, 0.6). */
  readonly contact?: Partial<Pick<ContactSoundParams, "material" | "wet" | "intensity" | "effector">>;
}

/**
 * Synthesize one Foley SFX as interleaved stereo at −1 dBFS peak. Pure `f(id, seed, pan, sr)`.
 */
export function synthSfx(id: FoleySfxId, { seed, pan = 0, sampleRate = FOLEY_SAMPLE_RATE, contact }: SynthSfxOptions): Float32Array {
  if (!isFoleySfxId(id)) throw new RangeError(`unknown Foley SFX id "${String(id)}"`);
  if (isContactSfxId(id)) return synthContactSfx(id, contact ?? {}, { seed, pan, sampleRate });
  const sr = sampleRate;
  const rng = mulberry32(seed);
  const normal = gaussian(rng);
  const dur = SFX_DURATION_SEC[id];
  const n = Math.max(8, Math.round(dur * sr));
  const mono = new Float64Array(n);
  const TWO_PI = 2 * Math.PI;

  switch (id) {
    case "whoosh": {
      // Band-limited noise burst + a resonant band sweep, sin^1.8 envelope, L↔R motion.
      const body = noiseBuffer(n, normal);
      bandLimit(body, 220, 2600, sr, 2);
      const sweep = noiseBuffer(n, normal);
      sweptBandpass(sweep, 380, 2200, 2.2, sr);
      const stereo = new Float32Array(n * 2);
      const p = Math.max(-1, Math.min(1, pan));
      const angle = (p + 1) * (Math.PI / 4);
      const biasL = Math.cos(angle) * Math.SQRT2;
      const biasR = Math.sin(angle) * Math.SQRT2;
      const leftToRight = p >= 0;
      for (let i = 0; i < n; i += 1) {
        const u = n > 1 ? i / (n - 1) : 0;
        const env = Math.pow(Math.sin(Math.PI * u), 1.8);
        const v = (body[i]! + sweep[i]! * 1.6) * env;
        const a = 1 - 0.55 * u;
        const b = 0.45 + 0.55 * u;
        const gl = leftToRight ? a : b;
        const gr = leftToRight ? b : a;
        stereo[i * 2] = v * gl * biasL;
        stereo[i * 2 + 1] = v * gr * biasR;
      }
      return finalizeStereo(stereo, sr);
    }
    case "pop": {
      // Damped downward-chirp sine + a short click.
      let phase = 0;
      for (let i = 0; i < n; i += 1) {
        const t = i / sr;
        const f = 160 + 460 * Math.exp(-t * 42);
        phase += (TWO_PI * f) / sr;
        const click = i < Math.round(0.002 * sr) ? normal() * 0.35 * (1 - i / Math.round(0.002 * sr)) : 0;
        mono[i] = Math.sin(phase) * Math.exp(-t * 32) + click;
      }
      break;
    }
    case "click": {
      for (let i = 0; i < n; i += 1) {
        const t = i / sr;
        mono[i] = (Math.sin(TWO_PI * 1850 * t) * 0.65 + Math.sin(TWO_PI * 3400 * t) * 0.35) * Math.exp(-t * 130);
      }
      break;
    }
    case "keystroke": {
      // Filtered noise tick + a low body tone.
      const burst = new Float64Array(n);
      for (let i = 0; i < n; i += 1) burst[i] = normal() * Math.exp(-(i / sr) * 170);
      bandLimit(burst, 900, 5500, sr, 1);
      const bodyHz = 880 + rng() * 80;
      for (let i = 0; i < n; i += 1) {
        const t = i / sr;
        mono[i] = burst[i]! + Math.sin(TWO_PI * bodyHz * t) * Math.exp(-t * 140) * 0.3;
      }
      break;
    }
    case "marker": {
      // Felt-tip scratch: bright band noise under a sin^0.7 stroke envelope.
      const felt = noiseBuffer(n, normal);
      bandLimit(felt, 1600, 6200, sr, 1);
      for (let i = 0; i < n; i += 1) {
        const u = n > 1 ? i / (n - 1) : 0;
        const grain = 0.8 + 0.2 * Math.sin(TWO_PI * 23 * u);
        mono[i] = felt[i]! * Math.pow(Math.sin(Math.PI * u), 0.7) * grain;
      }
      break;
    }
    case "riser": {
      // Exponentially rising saw (6 partials) + growing band-noise shimmer; ends hot at clip end.
      const shimmer = noiseBuffer(n, normal);
      bandLimit(shimmer, 400, 4500, sr, 1);
      let phase = 0;
      for (let i = 0; i < n; i += 1) {
        const u = n > 1 ? i / (n - 1) : 0;
        const f = 140 * Math.pow(4.2, Math.pow(u, 1.7));
        phase += f / sr;
        let saw = 0;
        for (let k = 1; k <= 6; k += 1) saw += Math.sin(TWO_PI * k * phase) / k;
        const sig = saw * 0.5 + shimmer[i]! * Math.pow(u, 2.2) * 0.35;
        mono[i] = sig * Math.pow(u, 1.6) * Math.pow(Math.max(0, 1 - u), 0.12);
      }
      break;
    }
    case "sub_drop": {
      // 50 → 30 Hz pitch-drop sine with a 2nd harmonic for small speakers + transient punch.
      const punch = new Float64Array(n);
      for (let i = 0; i < n; i += 1) punch[i] = normal() * Math.exp(-(i / sr) * 85) * 0.25;
      bandLimit(punch, 40, 1200, sr, 1);
      let phase = 0;
      for (let i = 0; i < n; i += 1) {
        const t = i / sr;
        const f = 30 + 20 * Math.exp(-t * 5) + 60 * Math.exp(-t * 40);
        phase += f / sr;
        const tone = (Math.sin(TWO_PI * phase) + 0.35 * Math.sin(TWO_PI * 2 * phase)) * Math.exp(-t * 4.2);
        mono[i] = softClip(tone + punch[i]!, 1.35);
      }
      break;
    }
    case "chime": {
      // Harmonic triad + inharmonic bell partials, seeded micro-detune.
      const det = 1 + (rng() - 0.5) * 0.004;
      for (let i = 0; i < n; i += 1) {
        const t = i / sr;
        const harmonic =
          Math.sin(TWO_PI * 880 * det * t) * 0.55 +
          Math.sin(TWO_PI * 1318.5 * det * t) * 0.3 +
          Math.sin(TWO_PI * 1760 * det * t) * 0.15;
        const inharmonic =
          Math.sin(TWO_PI * 880 * 2.756 * det * t) * 0.12 * Math.exp(-t * 9) +
          Math.sin(TWO_PI * 880 * 5.404 * det * t) * 0.05 * Math.exp(-t * 14);
        const attack = 1 - Math.exp(-t * 900);
        mono[i] = (harmonic * Math.exp(-t * 5.8) + inharmonic) * attack;
      }
      break;
    }
    case "radar_ping": {
      // 1480 Hz ping plus two decaying echo taps.
      const taps: ReadonlyArray<readonly [number, number]> = [[0, 1], [0.2, 0.42], [0.4, 0.18]];
      for (const [delaySec, g] of taps) {
        const d = Math.round(delaySec * sr);
        for (let i = d; i < n; i += 1) {
          const t = (i - d) / sr;
          mono[i] = mono[i]! + g * Math.sin(TWO_PI * 1480 * t) * Math.exp(-t * 7.5) * (1 - Math.exp(-t * 250));
        }
      }
      break;
    }
    case "paper_flip": {
      // Crisp band noise under a main flick bump and a smaller follow-through flutter.
      const crisp = noiseBuffer(n, normal);
      bandLimit(crisp, 1200, Math.min(7500, sr * 0.45), sr, 1);
      for (let i = 0; i < n; i += 1) {
        const u = n > 1 ? i / (n - 1) : 0;
        const bump = Math.exp(-((u - 0.22) ** 2) / 0.035) + 0.4 * Math.exp(-((u - 0.62) ** 2) / 0.008);
        mono[i] = crisp[i]! * bump * (1 - u * 0.5);
      }
      break;
    }
    case "data_tick": {
      for (let i = 0; i < n; i += 1) {
        const t = i / sr;
        mono[i] = Math.sin(TWO_PI * 2450 * t) * Math.exp(-t * 210);
      }
      break;
    }
    case "glitch": {
      // Saw-swept square with sample-and-hold crush and seeded segment drop-outs.
      const segs = 9;
      const gates: number[] = [];
      for (let s = 0; s < segs; s += 1) gates.push(rng() < 0.22 ? 0.15 : 1);
      const hold = 6;
      let phase = 0;
      let held = 0;
      for (let i = 0; i < n; i += 1) {
        const t = i / sr;
        const f = 320 + 900 * ((t * 37) % 1);
        phase += f / sr;
        if (i % hold === 0) held = Math.sin(TWO_PI * phase) >= 0 ? 1 : -1;
        const seg = Math.min(segs - 1, Math.floor((i / n) * segs));
        mono[i] = held * Math.exp(-t * 18) * gates[seg]!;
      }
      break;
    }
    case "shutter": {
      // Two noise clicks 42 ms apart (curtain open/close), high-passed.
      const second = Math.round(0.042 * sr);
      for (let i = 0; i < n; i += 1) {
        const t = i / sr;
        let v = normal() * Math.exp(-t * 160);
        if (i >= second) v += normal() * Math.exp(-((i - second) / sr) * 180);
        mono[i] = v;
      }
      applyBiquad(mono, designBiquad("highpass", 800, sr));
      break;
    }
    case "stamp": {
      // Rubber-stamp thud (pitch-falling sine) + paper snap, soft-clipped.
      let phase = 0;
      for (let i = 0; i < n; i += 1) {
        const t = i / sr;
        phase += (65 + 180 * Math.exp(-t * 38)) / sr;
        const thud = Math.sin(TWO_PI * phase) * Math.exp(-t * 16);
        const snap = normal() * Math.exp(-t * 95) * 0.45;
        mono[i] = softClip(thud + snap, 1.4);
      }
      break;
    }
    case "impact_thud": {
      // Low pitch-dropping sine body + low-passed noise transient (original recipe).
      const transient = new Float64Array(n);
      for (let i = 0; i < n; i += 1) transient[i] = normal() * Math.exp(-(i / sr) * 60);
      applyBiquad(transient, designBiquad("lowpass", 900, sr));
      applyBiquad(transient, designBiquad("lowpass", 900, sr));
      let phase = 0;
      for (let i = 0; i < n; i += 1) {
        const t = i / sr;
        phase += (48 + 70 * Math.exp(-t * 22)) / sr;
        const body = (Math.sin(TWO_PI * phase) + 0.3 * Math.sin(TWO_PI * 2 * phase)) * Math.exp(-t * 8);
        mono[i] = softClip(body + transient[i]! * 1.2, 1.6);
      }
      break;
    }
    case "swell_reverse": {
      // A decaying noise + tone "cymbal" rendered forward, then time-reversed (original recipe).
      const forward = noiseBuffer(n, normal);
      bandLimit(forward, 300, Math.min(5000, sr * 0.45), sr, 1);
      for (let i = 0; i < n; i += 1) {
        const t = i / sr;
        const decay = Math.exp(-t * 5.5);
        const tone =
          Math.sin(TWO_PI * 220 * t) * 0.3 + Math.sin(TWO_PI * 330 * t) * 0.2 + Math.sin(TWO_PI * 440 * t) * 0.12;
        const attack = 1 - Math.exp(-t * 400);
        forward[i] = (forward[i]! * 0.8 + tone) * decay * attack;
      }
      for (let i = 0; i < n; i += 1) mono[i] = forward[n - 1 - i]!;
      // Fast 8 ms release so the swell stops dead at the trigger point.
      const rel = Math.min(n, Math.round(0.008 * sr));
      for (let k = 0; k < rel; k += 1) mono[n - rel + k] = mono[n - rel + k]! * (1 - (k + 1) / rel);
      break;
    }
  }
  return finalizeStereo(stereoPan(mono, pan), sr);
}
