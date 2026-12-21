/**
 * score-beds.ts — $0 procedural underscore beds (pure TypeScript, deterministic).
 *
 * Six beds ported semantically from `explainer-video` `core/audio/synth_audio.py:synth_bgm`
 * (MIT, © 2026 Crazy Mei): per-bar chord pads with detuned stereo voices and an optional
 * 8-step arpeggiated pluck pulse. Two original beds (`cosmic_drift`, `archive_strings`) serve
 * the `cosmic-stage` / `history-diorama` wedges.
 *
 * Speech-clearing mastering (binding): ≤ 4 kHz low-pass (2 × 2nd-order), a −3 dB plateau across
 * 200 Hz–4 kHz (global −3 dB + low/high shelves restoring the outside bands), and a seamless
 * 250 ms loop crossfade when the requested duration exceeds one chord phrase. Synthesis cost is
 * bounded by one phrase (wavetable oscillators); the rest is tiling + 5 biquads per channel.
 */
import type { ScoreBedId } from "../episode-document.js";
import { applyBiquad, adsr, designBiquad } from "./foley-synth.js";
import { gaussian, hashSeed, mulberry32 } from "./prng.js";

export const SCORE_BED_SAMPLE_RATE = 48_000;
export const SCORE_BED_LOWPASS_HZ = 4000;
export const SCORE_BED_LOOP_CROSSFADE_SEC = 0.25;
export const SCORE_BED_PEAK_TARGET = Math.pow(10, -1 / 20);

export const SCORE_BED_IDS: readonly ScoreBedId[] = [
  "editorial_pulse", "minimal_pad", "cyber_grid", "docu_drone", "bento_warm", "finance_drive",
  "cosmic_drift", "archive_strings"
];

type BedVoice = "pad" | "strings" | "glass";

interface ScoreBedSpec {
  readonly label: string;
  readonly chords: readonly (readonly number[])[];
  readonly barSec: number;
  readonly voice: BedVoice;
  readonly pulse: boolean;
  /** Sub-octave root sine level (0 = none). */
  readonly sub: number;
  /** Filtered noise "air" level (0 = none). */
  readonly air: number;
  readonly attackSec: number;
  readonly releaseSec: number;
  /** Fractional bar overlap so pads sustain across bar lines. */
  readonly overlap: number;
  /** Slow stereo auto-pan depth (0 = static). */
  readonly panDepth: number;
  readonly vibratoHz: number;
  readonly vibratoDepth: number;
}

export const SCORE_BED_SPECS: Readonly<Record<ScoreBedId, ScoreBedSpec>> = {
  editorial_pulse: {
    label: "Editorial pulse — Am–F–G–Em pads with an 8-step pluck",
    chords: [[220.0, 261.63, 329.63, 392.0], [174.61, 220.0, 261.63, 349.23], [196.0, 246.94, 293.66, 392.0], [164.81, 196.0, 246.94, 329.63]],
    barSec: 3.2, voice: "pad", pulse: true, sub: 0, air: 0, attackSec: 0.45, releaseSec: 0.55, overlap: 0.1,
    panDepth: 0, vibratoHz: 0, vibratoDepth: 0
  },
  minimal_pad: {
    label: "Minimal pad — slow two-chord bed",
    chords: [[130.81, 196.0, 246.94, 293.66], [110.0, 164.81, 220.0, 261.63]],
    barSec: 4.8, voice: "pad", pulse: false, sub: 0, air: 0.02, attackSec: 0.9, releaseSec: 1.0, overlap: 0.2,
    panDepth: 0.08, vibratoHz: 0, vibratoDepth: 0
  },
  cyber_grid: {
    label: "Cyber grid — low minor pads with a tight pulse",
    chords: [[110.0, 164.81, 220.0, 246.94], [87.31, 130.81, 174.61, 220.0], [98.0, 146.83, 196.0, 246.94]],
    barSec: 3.2, voice: "pad", pulse: true, sub: 0.1, air: 0, attackSec: 0.3, releaseSec: 0.45, overlap: 0.08,
    panDepth: 0, vibratoHz: 0, vibratoDepth: 0
  },
  docu_drone: {
    label: "Documentary drone — sustained low fifths with sub",
    chords: [[73.42, 110.0, 146.83, 220.0], [65.41, 98.0, 146.83, 196.0]],
    barSec: 4.8, voice: "pad", pulse: false, sub: 0.14, air: 0.025, attackSec: 1.2, releaseSec: 1.2, overlap: 0.25,
    panDepth: 0.06, vibratoHz: 0, vibratoDepth: 0
  },
  bento_warm: {
    label: "Bento warm — bright major-seventh pads with pluck",
    chords: [[261.63, 329.63, 392.0, 493.88], [220.0, 261.63, 329.63, 392.0], [174.61, 220.0, 261.63, 329.63], [196.0, 246.94, 293.66, 392.0]],
    barSec: 3.2, voice: "pad", pulse: true, sub: 0, air: 0, attackSec: 0.4, releaseSec: 0.5, overlap: 0.1,
    panDepth: 0, vibratoHz: 0, vibratoDepth: 0
  },
  finance_drive: {
    label: "Finance drive — Dm–C–Bb–C momentum with pluck",
    chords: [[146.83, 220.0, 293.66, 349.23], [130.81, 196.0, 261.63, 329.63], [116.54, 174.61, 233.08, 293.66], [130.81, 196.0, 261.63, 329.63]],
    barSec: 3.2, voice: "pad", pulse: true, sub: 0.08, air: 0, attackSec: 0.35, releaseSec: 0.45, overlap: 0.08,
    panDepth: 0, vibratoHz: 0, vibratoDepth: 0
  },
  cosmic_drift: {
    label: "Cosmic drift — lydian glass pads, octave shimmer, slow orbiting pan",
    chords: [[130.81, 196.0, 246.94, 369.99], [110.0, 164.81, 246.94, 329.63], [98.0, 146.83, 220.0, 293.66], [116.54, 174.61, 233.08, 349.23]],
    barSec: 6.4, voice: "glass", pulse: false, sub: 0.1, air: 0.03, attackSec: 1.6, releaseSec: 1.8, overlap: 0.3,
    panDepth: 0.18, vibratoHz: 0.3, vibratoDepth: 0.0015
  },
  archive_strings: {
    label: "Archive strings — bowed D-minor string section with vibrato",
    chords: [[146.83, 174.61, 220.0, 293.66], [116.54, 146.83, 174.61, 233.08], [130.81, 164.81, 196.0, 261.63], [110.0, 138.59, 164.81, 220.0]],
    barSec: 4.0, voice: "strings", pulse: false, sub: 0.05, air: 0.01, attackSec: 0.8, releaseSec: 0.9, overlap: 0.2,
    panDepth: 0.05, vibratoHz: 5.2, vibratoDepth: 0.0025
  }
};

export function isScoreBedId(value: string): value is ScoreBedId {
  return (SCORE_BED_IDS as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------
// Wavetable oscillators (one lookup per voice per sample)
// ---------------------------------------------------------------------------
const TABLE_SIZE = 4096;

function buildTable(harmonics: readonly number[]): Float64Array {
  const table = new Float64Array(TABLE_SIZE + 1);
  let peak = 0;
  for (let i = 0; i <= TABLE_SIZE; i += 1) {
    const x = (i / TABLE_SIZE) * 2 * Math.PI;
    let v = 0;
    for (let k = 0; k < harmonics.length; k += 1) v += harmonics[k]! * Math.sin((k + 1) * x);
    table[i] = v;
    if (Math.abs(v) > peak) peak = Math.abs(v);
  }
  if (peak > 0) for (let i = 0; i <= TABLE_SIZE; i += 1) table[i] = table[i]! / peak;
  return table;
}

const SINE_TABLE = buildTable([1]);
const PAD_TABLE = buildTable([1, 0.18, 0.06]);
const STRINGS_TABLE = buildTable([1, 1 / 2, 1 / 3, 1 / 4, 1 / 5, 1 / 6]);

function lookup(table: Float64Array, cycles: number): number {
  const x = (cycles - Math.floor(cycles)) * TABLE_SIZE;
  const i = x | 0;
  const a = table[i]!;
  return a + (table[i + 1]! - a) * (x - i);
}

export interface SynthScoreBedOptions {
  readonly seed?: number;
  readonly sampleRate?: number;
}

/**
 * Synthesize `durationSec` of the bed `id` as interleaved stereo (exactly
 * `round(durationSec × sampleRate)` frames), peak −1 dBFS, with 0.6 s fade-in / 1.1 s fade-out.
 */
export function synthScoreBed(
  id: ScoreBedId,
  durationSec: number,
  { seed = 7, sampleRate = SCORE_BED_SAMPLE_RATE }: SynthScoreBedOptions = {}
): Float32Array {
  if (!isScoreBedId(id)) throw new RangeError(`unknown score bed id "${String(id)}"`);
  if (!Number.isFinite(durationSec) || durationSec <= 0) throw new RangeError(`durationSec must be > 0 (got ${durationSec})`);
  const spec = SCORE_BED_SPECS[id];
  const sr = sampleRate;
  const totalFrames = Math.max(1, Math.round(durationSec * sr));
  const rng = mulberry32((seed ^ hashSeed(id)) >>> 0);
  const normal = gaussian(rng);

  const numChords = spec.chords.length;
  const barN = Math.max(1, Math.round(spec.barSec * sr));
  const phraseN = barN * numChords;
  const overlapN = Math.round(barN * spec.overlap);
  // One extra bar (chord 0 again) provides the natural continuation used for the loop crossfade.
  const bufN = phraseN + barN + overlapN;
  const left = new Float64Array(bufN);
  const right = new Float64Array(bufN);

  // Per-chord seeded humanization, indexed by chord so the extra bar matches bar 0 exactly.
  const phaseOffsets = spec.chords.map((chord) => chord.map(() => [rng(), rng()] as const));
  const pluckVelocity = spec.chords.map(() => Array.from({ length: 8 }, () => 0.82 + rng() * 0.18));
  const table = spec.voice === "strings" ? STRINGS_TABLE : spec.voice === "glass" ? SINE_TABLE : PAD_TABLE;

  for (let b = 0; b <= numChords; b += 1) {
    const c = b % numChords;
    const chord = spec.chords[c]!;
    const start = b * barN;
    const len = Math.min(barN + overlapN, bufN - start);
    if (len <= 0) continue;
    const env = adsr(len, spec.attackSec, 0.4, 0.78, spec.releaseSec, sr);
    const amp = 0.28 / chord.length;

    for (let k = 0; k < chord.length; k += 1) {
      const f = chord[k]!;
      const detune = k % 2 === 0 ? 1.0025 : 0.9975;
      const [offL, offR] = phaseOffsets[c]![k]!;
      const vibK = spec.vibratoHz > 0 ? (spec.vibratoDepth * f) / spec.vibratoHz : 0;
      const vibW = 2 * Math.PI * spec.vibratoHz;
      for (let i = 0; i < len; i += 1) {
        const t = i / sr;
        const vib = vibK !== 0 ? vibK * Math.sin(vibW * t + k) : 0;
        const e = env[i]! * amp;
        left[start + i] = left[start + i]! + lookup(table, f * t + offL + vib) * e;
        right[start + i] = right[start + i]! + lookup(table, f * detune * t + offR + 0.0557 + vib) * e;
      }
      if (spec.voice === "glass") {
        // Octave shimmer with a slow per-note amplitude LFO.
        for (let i = 0; i < len; i += 1) {
          const t = i / sr;
          const lfo = 0.5 + 0.5 * Math.sin(2 * Math.PI * 0.13 * t + k * 1.7);
          const e = env[i]! * amp * 0.22 * lfo;
          left[start + i] = left[start + i]! + lookup(SINE_TABLE, 2.004 * f * t + offR) * e;
          right[start + i] = right[start + i]! + lookup(SINE_TABLE, 1.996 * f * t + offL) * e;
        }
      }
    }

    if (spec.sub > 0) {
      const root = chord[0]! / 2;
      for (let i = 0; i < len; i += 1) {
        const v = lookup(SINE_TABLE, (root * i) / sr) * env[i]! * spec.sub;
        left[start + i] = left[start + i]! + v;
        right[start + i] = right[start + i]! + v;
      }
    }

    if (spec.pulse) {
      const stepN = barN / 8;
      for (let s = 0; s < 8; s += 1) {
        const st = start + Math.round(s * stepN);
        const plen = Math.min(Math.round(stepN * 0.85), bufN - st);
        if (plen <= 0) continue;
        const arp = chord[s % chord.length]! * 2;
        const vel = pluckVelocity[c]![s]! * 0.085;
        const gl = s % 2 === 0 ? 1 : 0.6;
        const gr = s % 2 === 0 ? 0.6 : 1;
        for (let i = 0; i < plen; i += 1) {
          const t = i / sr;
          const v = (lookup(SINE_TABLE, arp * t) + 0.25 * lookup(SINE_TABLE, 2 * arp * t)) * Math.exp(-t * 9.5) * vel;
          left[st + i] = left[st + i]! + v * gl;
          right[st + i] = right[st + i]! + v * gr;
        }
      }
    }
  }

  if (spec.air > 0) {
    const airL = new Float64Array(bufN);
    const airR = new Float64Array(bufN);
    for (let i = 0; i < bufN; i += 1) {
      airL[i] = normal();
      airR[i] = normal();
    }
    const lp = designBiquad("lowpass", 1200, sr);
    const hp = designBiquad("highpass", 250, sr);
    applyBiquad(airL, lp); applyBiquad(airL, hp);
    applyBiquad(airR, lp); applyBiquad(airR, hp);
    for (let i = 0; i < bufN; i += 1) {
      left[i] = left[i]! + airL[i]! * spec.air;
      right[i] = right[i]! + airR[i]! * spec.air;
    }
  }

  // Seamless loop body: first 250 ms blends the natural continuation (bar after the phrase,
  // carrying the last bar's overlap tail) into the head, so loop[0] == buf[phraseN].
  const xfadeN = Math.min(Math.round(SCORE_BED_LOOP_CROSSFADE_SEC * sr), phraseN, bufN - phraseN);
  const loopL = left.slice(0, phraseN);
  const loopR = right.slice(0, phraseN);
  for (let i = 0; i < xfadeN; i += 1) {
    const w = Math.sin((Math.PI / 2) * (i / xfadeN));
    const cw = Math.cos((Math.PI / 2) * (i / xfadeN));
    loopL[i] = left[i]! * w + left[phraseN + i]! * cw;
    loopR[i] = right[i]! * w + right[phraseN + i]! * cw;
  }

  const out = new Float32Array(totalFrames * 2);
  const panW = 2 * Math.PI * (spec.voice === "glass" ? 0.045 : 0.03);
  for (let i = 0; i < totalFrames; i += 1) {
    let l: number;
    let r: number;
    if (i < phraseN) {
      l = left[i]!;
      r = right[i]!;
    } else {
      const j = (i - phraseN) % phraseN;
      l = loopL[j]!;
      r = loopR[j]!;
    }
    if (spec.panDepth > 0) {
      const p = spec.panDepth * Math.sin((panW * i) / sr);
      l *= 1 - p;
      r *= 1 + p;
    }
    out[i * 2] = l;
    out[i * 2 + 1] = r;
  }

  // Speech-clearing EQ: DC/rumble HP, −3 dB plateau 200 Hz–4 kHz, then 4 kHz low-pass ×2.
  const chain = [
    designBiquad("highpass", 30, sr),
    designBiquad("lowshelf", 200, sr, Math.SQRT1_2, 3),
    designBiquad("highshelf", SCORE_BED_LOWPASS_HZ, sr, Math.SQRT1_2, 3),
    designBiquad("lowpass", SCORE_BED_LOWPASS_HZ, sr),
    designBiquad("lowpass", SCORE_BED_LOWPASS_HZ, sr)
  ];
  const dip = Math.pow(10, -3 / 20);
  for (let ch = 0; ch < 2; ch += 1) {
    for (const c of chain) applyBiquad(out, c, 2, ch);
  }
  for (let i = 0; i < out.length; i += 1) out[i] = out[i]! * dip;

  let peak = 0;
  for (let i = 0; i < out.length; i += 1) {
    const a = Math.abs(out[i]!);
    if (a > peak) peak = a;
  }
  const scale = peak > 1e-9 ? SCORE_BED_PEAK_TARGET / peak : 1;

  const fadeIn = Math.min(Math.round(0.6 * sr), Math.floor(totalFrames / 4));
  const fadeOut = Math.min(Math.round(1.1 * sr), Math.floor(totalFrames / 3));
  for (let i = 0; i < totalFrames; i += 1) {
    let g = scale;
    if (fadeIn > 1 && i < fadeIn) g *= i / fadeIn;
    if (fadeOut > 1 && i >= totalFrames - fadeOut) g *= (totalFrames - 1 - i) / (fadeOut - 1);
    out[i * 2] = out[i * 2]! * g;
    out[i * 2 + 1] = out[i * 2 + 1]! * g;
  }
  return out;
}
