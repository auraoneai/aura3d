/**
 * contact-synth.ts — parametric contact Foley (ExplainerMotion Part II, LR-WP-7).
 *
 * Every sound is synthesized from parameters, never from samples:
 *   footstep     heel transient + body thump + heel→ball roll, through a sole-damping low-pass
 *   scuff        friction noise band with grainy amplitude texture
 *   toe_off      short high click as the toe leaves the surface
 *   grip_take    palm slap / press: transient + flesh thump + surface ring
 *   grip_release soft peel: rising noise tick, high-passed
 *   cloth_brush  swept band of fabric noise under a smooth window
 * The surface `material` sets the spectrum (transient brightness, body pitch, resonant partials)
 * and decay; `wet` (or material `water`) adds a splash of droplets and a low slap. `intensity`
 * (0..1) makes the attack harder and brighter; loudness is applied at placement time via gain.
 *
 * Output: interleaved stereo Float32 at −1 dBFS peak, deterministic in (id, params, seed, pan, sr).
 */
import type { ContactMaterial, ContactSfxId, ContactSoundParams } from "../episode-document.js";
import { SFX_DURATION_SEC, applyBiquad, bandLimit, designBiquad, finalizeStereo, softClip, stereoPan } from "./foley-synth.js";
import { gaussian, mulberry32 } from "./prng.js";

export interface ContactMaterialProfile {
  /** Fundamental of the body thump (Hz). */
  readonly bodyHz: number;
  /** Low-pass corner of the contact transient (Hz): harder surfaces are brighter. */
  readonly brightHz: number;
  /** Body / ring decay time constant (s). */
  readonly decaySec: number;
  /** Resonant partials of the surface (Hz) and their mix level. */
  readonly ringHz: readonly number[];
  readonly ringGain: number;
  /** Granular crunch (snow, gravel-like) or rustle (grass) mix. */
  readonly crunch: number;
  readonly rustle: number;
}

export const CONTACT_MATERIALS: Readonly<Record<ContactMaterial, ContactMaterialProfile>> = {
  wood: { bodyHz: 140, brightHz: 4200, decaySec: 0.08, ringHz: [610, 1180], ringGain: 0.25, crunch: 0, rustle: 0 },
  metal: { bodyHz: 190, brightHz: 9000, decaySec: 0.3, ringHz: [1720, 2890, 4370], ringGain: 0.45, crunch: 0, rustle: 0 },
  glass: { bodyHz: 240, brightHz: 10_000, decaySec: 0.22, ringHz: [3150, 5230], ringGain: 0.4, crunch: 0, rustle: 0 },
  cloth: { bodyHz: 95, brightHz: 1800, decaySec: 0.045, ringHz: [], ringGain: 0, crunch: 0, rustle: 0.3 },
  paper: { bodyHz: 130, brightHz: 6200, decaySec: 0.05, ringHz: [2400], ringGain: 0.1, crunch: 0, rustle: 0.35 },
  skin: { bodyHz: 105, brightHz: 2300, decaySec: 0.04, ringHz: [], ringGain: 0, crunch: 0, rustle: 0 },
  stone: { bodyHz: 115, brightHz: 5200, decaySec: 0.06, ringHz: [890], ringGain: 0.12, crunch: 0.1, rustle: 0 },
  water: { bodyHz: 80, brightHz: 3000, decaySec: 0.16, ringHz: [], ringGain: 0, crunch: 0, rustle: 0 },
  snow: { bodyHz: 70, brightHz: 2600, decaySec: 0.11, ringHz: [], ringGain: 0, crunch: 0.8, rustle: 0 },
  grass: { bodyHz: 90, brightHz: 3600, decaySec: 0.09, ringHz: [], ringGain: 0, crunch: 0.15, rustle: 0.6 }
};

/** Extra seconds the wet splash tail adds to any contact SFX. */
export const WET_SPLASH_SEC = 0.25;
export const DEFAULT_CONTACT_INTENSITY = 0.6;

export type ContactSynthParams = Partial<Pick<ContactSoundParams, "material" | "wet" | "intensity" | "effector">>;

export function isWet(params: ContactSynthParams): boolean {
  return params.wet === true || params.material === "water";
}

/** Clip length: the SFX's base duration plus the splash tail when wet. */
export function contactSfxDurationSec(id: ContactSfxId, params: ContactSynthParams = {}): number {
  return SFX_DURATION_SEC[id] + (isWet(params) ? WET_SPLASH_SEC : 0);
}

const TWO_PI = 2 * Math.PI;

function clamp01(x: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(x) ? x : 0));
}

/** Add a decaying noise burst at `startSec` into `out`, low-passed at `lpHz` (two poles). */
function addBurst(out: Float64Array, normal: () => number, sr: number, startSec: number, decayPerSec: number, lpHz: number, gain: number): void {
  const a = Math.max(0, Math.round(startSec * sr));
  const len = Math.min(out.length - a, Math.round((6 / decayPerSec) * sr));
  if (len <= 0) return;
  const buf = new Float64Array(len);
  for (let i = 0; i < len; i += 1) buf[i] = normal() * Math.exp(-(i / sr) * decayPerSec);
  const lp = designBiquad("lowpass", lpHz, sr);
  applyBiquad(buf, lp);
  applyBiquad(buf, lp);
  for (let i = 0; i < len; i += 1) out[a + i] = out[a + i]! + buf[i]! * gain;
}

/** Pitch-dropping sine thump (2nd harmonic at 0.3) from `startSec`. */
function addThump(out: Float64Array, sr: number, startSec: number, hz: number, decaySec: number, gain: number): void {
  const a = Math.max(0, Math.round(startSec * sr));
  let phase = 0;
  for (let i = a; i < out.length; i += 1) {
    const t = (i - a) / sr;
    const env = Math.exp(-t / Math.max(0.005, decaySec));
    if (env < 1e-4) break;
    phase += (hz * (1 + 0.6 * Math.exp(-t * 40))) / sr;
    out[i] = out[i]! + (Math.sin(TWO_PI * phase) + 0.3 * Math.sin(TWO_PI * 2 * phase)) * env * gain;
  }
}

/** Surface resonance: inharmonic partials ringing from `startSec`. */
function addRing(out: Float64Array, sr: number, startSec: number, partials: readonly number[], decaySec: number, gain: number, rng: () => number): void {
  if (partials.length === 0 || gain <= 0) return;
  const a = Math.max(0, Math.round(startSec * sr));
  partials.forEach((hz, k) => {
    const phase0 = rng() * TWO_PI;
    const d = decaySec * (1 - 0.15 * k);
    const g = gain / (1 + k);
    for (let i = a; i < out.length; i += 1) {
      const t = (i - a) / sr;
      const env = Math.exp(-t / Math.max(0.005, d));
      if (env < 1e-4) break;
      out[i] = out[i]! + Math.sin(phase0 + TWO_PI * hz * t) * env * g;
    }
  });
}

/** Sparse band-passed grains (crunch) between `startSec` and `startSec + spanSec`. */
function addGrains(out: Float64Array, normal: () => number, rng: () => number, sr: number, startSec: number, spanSec: number, perSec: number, lowHz: number, highHz: number, gain: number): void {
  if (gain <= 0) return;
  const buf = new Float64Array(out.length);
  const count = Math.max(1, Math.round(perSec * spanSec));
  for (let g = 0; g < count; g += 1) {
    const u = rng();
    const at = Math.round((startSec + spanSec * u * u) * sr); // grains cluster early
    const len = Math.round((0.002 + 0.004 * rng()) * sr);
    const amp = (0.4 + 0.6 * rng()) * (1 - 0.7 * u);
    for (let i = 0; i < len && at + i < buf.length; i += 1) buf[at + i] = buf[at + i]! + normal() * amp * Math.exp(-i / (len * 0.35));
  }
  bandLimit(buf, lowHz, highHz, sr, 1);
  for (let i = 0; i < out.length; i += 1) out[i] = out[i]! + buf[i]! * gain;
}

/** Band of noise under a raised-sine window over `[startSec, startSec + spanSec]`. */
function addBand(out: Float64Array, normal: () => number, sr: number, startSec: number, spanSec: number, lowHz: number, highHz: number, gain: number, texture?: () => number): void {
  const a = Math.max(0, Math.round(startSec * sr));
  const len = Math.min(out.length - a, Math.round(spanSec * sr));
  if (len <= 0) return;
  const buf = new Float64Array(len);
  for (let i = 0; i < len; i += 1) {
    const w = Math.sin((Math.PI * i) / len);
    buf[i] = normal() * w * w * (texture ? texture() : 1);
  }
  bandLimit(buf, lowHz, highHz, sr, 2);
  for (let i = 0; i < len; i += 1) out[a + i] = out[a + i]! + buf[i]! * gain;
}

/** Wet component: low slap + a cloud of droplets decaying over the splash tail. */
function addSplash(out: Float64Array, normal: () => number, rng: () => number, sr: number, startSec: number, intensity: number): void {
  addBurst(out, normal, sr, startSec, 70, 700, 0.5 + 0.4 * intensity);
  addGrains(out, normal, rng, sr, startSec + 0.01, WET_SPLASH_SEC + 0.05, 90 + 120 * intensity, 1400, 6500, 0.9);
  // Droplet "plinks": short rising sines.
  const drops = 3 + Math.round(5 * intensity);
  for (let d = 0; d < drops; d += 1) {
    const at = Math.round((startSec + 0.02 + rng() * WET_SPLASH_SEC) * sr);
    const f0 = 900 + rng() * 1600;
    const len = Math.round(0.012 * sr);
    let phase = 0;
    for (let i = 0; i < len && at + i < out.length; i += 1) {
      phase += (f0 * (1 + (i / len) * 0.8)) / sr;
      out[at + i] = out[at + i]! + Math.sin(TWO_PI * phase) * Math.exp(-i / (len * 0.4)) * 0.25;
    }
  }
}

/**
 * Synthesize one contact SFX. Material defaults to wood, intensity to 0.6; `wet` (or material
 * water) appends the splash and lengthens the clip by {@link WET_SPLASH_SEC}.
 */
export function synthContactSfx(
  id: ContactSfxId,
  params: ContactSynthParams,
  { seed, pan = 0, sampleRate }: { readonly seed: number; readonly pan?: number; readonly sampleRate: number }
): Float32Array {
  const sr = sampleRate;
  const material = params.material && CONTACT_MATERIALS[params.material] ? params.material : "wood";
  const m = CONTACT_MATERIALS[material];
  const i = clamp01(params.intensity ?? DEFAULT_CONTACT_INTENSITY);
  const wet = isWet(params);
  const n = Math.max(8, Math.round(contactSfxDurationSec(id, params) * sr));
  const mono = new Float64Array(n);
  const rng = mulberry32(seed);
  const normal = gaussian(rng);
  // Harder hits are brighter and decay faster at the transient.
  const bright = m.brightHz * (0.45 + 0.55 * i);

  switch (id) {
    case "footstep": {
      // Heel transient + body thump, then the ball of the foot rolls down 45–70 ms later.
      const roll = 0.045 + 0.025 * rng();
      addBurst(mono, normal, sr, 0, 180 + 260 * i, bright, 1);
      addThump(mono, sr, 0, m.bodyHz, m.decaySec * (0.8 + 0.6 * i), 0.7 + 0.5 * i);
      addBurst(mono, normal, sr, roll, 260, bright * 0.8, 0.45);
      addThump(mono, sr, roll, m.bodyHz * 1.25, m.decaySec * 0.6, 0.3);
      addRing(mono, sr, 0, m.ringHz, m.decaySec * 1.5, m.ringGain * (0.4 + 0.6 * i), rng);
      addGrains(mono, normal, rng, sr, 0, 0.12, 160, 1500, 4200, m.crunch);
      addBand(mono, normal, sr, 0, 0.14, 2000, 6500, m.rustle * 0.5);
      // Sole damping: rubber sole low-pass on everything (softer step = darker).
      const sole = designBiquad("lowpass", 1400 + 5200 * i, sr, 0.6);
      applyBiquad(mono, sole);
      break;
    }
    case "scuff": {
      let grain = 1;
      const texture = (): number => {
        if (rng() < 0.004) grain = 0.35 + 0.65 * rng();
        return grain;
      };
      addBand(mono, normal, sr, 0, SFX_DURATION_SEC.scuff, Math.max(300, bright * 0.12), Math.max(900, bright * 0.9), 1, texture);
      addGrains(mono, normal, rng, sr, 0, SFX_DURATION_SEC.scuff, 120, 1800, 5000, 0.5 * m.crunch + 0.15);
      addThump(mono, sr, 0, m.bodyHz * 0.9, 0.03, 0.2);
      break;
    }
    case "toe_off": {
      addBurst(mono, normal, sr, 0, 900, Math.min(bright * 1.4, sr * 0.45), 1);
      applyBiquad(mono, designBiquad("highpass", 1500, sr));
      addThump(mono, sr, 0, m.bodyHz * 2, 0.012, 0.25);
      break;
    }
    case "grip_take": {
      addBurst(mono, normal, sr, 0, 240 + 220 * i, bright * 0.7, 1);
      addThump(mono, sr, 0, Math.max(m.bodyHz, 150), Math.min(0.05, m.decaySec), 0.55);
      addRing(mono, sr, 0.002, m.ringHz, m.decaySec, m.ringGain * 0.6 * (0.5 + 0.5 * i), rng);
      addBand(mono, normal, sr, 0, 0.08, 1800, 5500, m.rustle * 0.4);
      break;
    }
    case "grip_release": {
      // Peel: noise rising over 18 ms then a quick decay, high-passed.
      const rise = Math.round(0.018 * sr);
      for (let k = 0; k < n; k += 1) {
        const env = k < rise ? (k / rise) ** 2 : Math.exp(-((k - rise) / sr) * 90);
        mono[k] = normal() * env;
      }
      applyBiquad(mono, designBiquad("highpass", 1400, sr));
      applyBiquad(mono, designBiquad("lowpass", Math.max(2500, bright), sr));
      addRing(mono, sr, rise / sr, m.ringHz, m.decaySec * 0.5, m.ringGain * 0.3, rng);
      break;
    }
    case "cloth_brush": {
      let gust = 1;
      const texture = (): number => {
        gust += (0.6 + 0.8 * rng() - gust) * 0.0015;
        return gust;
      };
      addBand(mono, normal, sr, 0, SFX_DURATION_SEC.cloth_brush, 1200, 5200, 1, texture);
      addBand(mono, normal, sr, 0.03, SFX_DURATION_SEC.cloth_brush * 0.7, 350, 1200, 0.35);
      break;
    }
  }
  if (wet) addSplash(mono, normal, rng, sr, id === "footstep" ? 0.004 : 0, i);
  for (let k = 0; k < n; k += 1) mono[k] = softClip(mono[k]!, 1.2);
  return finalizeStereo(stereoPan(mono, pan), sr);
}
