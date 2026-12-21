/**
 * contact-foley.ts — contact events from rig samples → `source: "contact"` Foley (Part II LR-WP-7).
 *
 * `contactEventsFromSamples(file, contacts)` reads the same per-frame data the contact gate uses
 * (`rig-samples.json`, `aura3d.rig-samples/1.0`) so picture and sound share one clock. For each
 * declared `ContactSpec` it follows the signed skin → surface gap around the declared window and
 * reports:
 *   onset    the gap crosses into contact (≤ `contactGapM`) with approach speed > `minApproachSpeed`
 *   hold     each in-contact run overlapping the window (no sound of its own)
 *   slip     tangential speed spikes during a hold (> `slipSpeed` and > `slipRatio` × the hold median)
 *   release  the gap opens again with separation speed ≥ `minReleaseSpeed`
 * Intensity (0..1) grows with the approach / slip / separation speed and the square root of the
 * character's mass estimate (from skeleton height, 70 kg at 1.7 m, cube law).
 *
 * `contactSoundEvents` maps them to SFX: foot onset → footstep, hand onset → grip_take (cloth_brush
 * on another character), slip → scuff, release → toe_off / grip_release. Pure; no I/O.
 */
import type { ContactMaterial, ContactSfxId, ContactSpec, SoundEvent } from "../episode-document.js";
import {
  average3,
  dot3,
  effectorInTargetFrame,
  gapToSurface,
  length3,
  resolveEffector,
  scale3,
  sub3,
  targetSurfaceAt,
  type TargetSurface
} from "../rig/contact-math.js";
import {
  bonePosition,
  contactTargetId,
  decodeCharacterFrames,
  type ContactTargetSamples,
  type DecodedRigFrame,
  type DeclaredContact,
  type RigSamplesFile,
  type RigVec3
} from "../rig/samples.js";
import { SFX_DEFAULT_GAIN } from "./foley-synth.js";
import { hashSeed } from "./prng.js";

export interface ContactFoleyThresholds {
  /** Skin gap (m) at or below which the effector counts as touching. */
  readonly contactGapM: number;
  /** Onsets need at least this approach speed along the surface normal (m/s). */
  readonly minApproachSpeed: number;
  /** Slip spikes need at least this tangential speed (m/s)… */
  readonly slipSpeed: number;
  /** …and this multiple of the hold's median tangential speed. */
  readonly slipRatio: number;
  /** Releases need at least this separation speed (m/s). */
  readonly minReleaseSpeed: number;
  /** Seconds searched either side of the declared window for the onset and release. */
  readonly searchPadSec: number;
}

export const DEFAULT_CONTACT_FOLEY_THRESHOLDS: ContactFoleyThresholds = {
  contactGapM: 0.006,
  minApproachSpeed: 0.05,
  slipSpeed: 0.12,
  slipRatio: 3,
  minReleaseSpeed: 0.03,
  searchPadSec: 0.3
};

/** Reference mass and height of the intensity model. */
export const REFERENCE_MASS_KG = 70;
export const REFERENCE_HEIGHT_M = 1.7;
/** Speed (m/s) at which a reference-mass character reaches intensity 1, per effector and phase. */
const REFERENCE_SPEED: Readonly<Record<"foot" | "hand" | "bone", Readonly<Record<"onset" | "slip" | "release", number>>>> = {
  foot: { onset: 0.8, slip: 0.5, release: 0.6 },
  hand: { onset: 0.5, slip: 0.4, release: 0.4 },
  bone: { onset: 0.6, slip: 0.45, release: 0.5 }
};
const MIN_INTENSITY = 0.05;

export type ContactEventKind = "onset" | "hold" | "slip" | "release";

export interface ContactEvent {
  readonly kind: ContactEventKind;
  readonly contactId: string;
  readonly characterId: string;
  readonly shotId: string;
  readonly effector: "hand" | "foot" | "bone";
  readonly effectorName: string;
  readonly targetId: string;
  readonly targetKind: ContactSpec["target"]["kind"];
  /** Seconds, episode clock (onset/release interpolated to the gap crossing). */
  readonly t: number;
  /** Holds only: seconds in contact. */
  readonly durationSec?: number;
  /** Approach (onset), peak tangential (slip), separation (release) or 0 (hold), m/s. */
  readonly speedMps: number;
  readonly intensity: number;
  readonly material: ContactMaterial;
  readonly wet: boolean;
}

export interface ContactFoleyAnalysis {
  readonly events: readonly ContactEvent[];
  /** Mass estimate per character (kg). */
  readonly massKg: Readonly<Record<string, number>>;
  readonly missing: readonly { readonly id: string; readonly characterId: string; readonly reason: string }[];
}

const r3 = (x: number): number => Math.round(x * 1000) / 1000;
const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));

/**
 * Character mass from its skeleton height: the largest vertical joint span over the sampled frames
 * (feet planted at some frame) taken as ≈ 93 % of standing height, cube law around 70 kg / 1.7 m.
 */
export function estimateMassKg(frames: readonly DecodedRigFrame[], boneCount: number): number {
  let span = 0;
  for (const frame of frames) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let b = 0; b < boneCount; b += 1) {
      const y = frame.positions[b * 3 + 1]!;
      if (!Number.isFinite(y)) continue;
      lo = Math.min(lo, y);
      hi = Math.max(hi, y);
    }
    if (hi > lo) span = Math.max(span, hi - lo);
  }
  if (!(span > 0.1)) return REFERENCE_MASS_KG;
  const height = span / 0.93;
  return r3(clamp(REFERENCE_MASS_KG * (height / REFERENCE_HEIGHT_M) ** 3, 3, 250));
}

/** Intensity 0..1: speed relative to the reference speed, scaled by √(mass / 70 kg). */
export function contactIntensity(speedMps: number, massKg: number, effector: "hand" | "foot" | "bone", phase: "onset" | "slip" | "release"): number {
  const ref = REFERENCE_SPEED[effector][phase];
  return r3(clamp((Math.max(0, speedMps) / ref) * Math.sqrt(Math.max(0, massKg) / REFERENCE_MASS_KG), MIN_INTENSITY, 1));
}

export function defaultContactMaterial(spec: ContactSpec): ContactMaterial {
  if (spec.material) return spec.material;
  if (spec.target.kind === "ground") return "stone";
  if (spec.target.kind === "character") return "cloth";
  return "wood";
}

function candidateTargets(targets: readonly ContactTargetSamples[], id: string): ContactTargetSamples[] {
  return targets.filter((t) => (t.id === id || t.id.startsWith(`${id}@`)) && t.samples.length > 0);
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Linear time at which `gap` crosses `level` between two samples. */
function crossingTime(t0: number, g0: number, t1: number, g1: number, level: number): number {
  if (Math.abs(g1 - g0) < 1e-12) return t1;
  return t0 + clamp((level - g0) / (g1 - g0), 0, 1) * (t1 - t0);
}

interface Sample {
  readonly t: number;
  readonly gap: number;
  readonly normal: RigVec3;
  readonly rel: RigVec3;
}

/**
 * Detect onsets, holds, slips and releases for every declared contact (defaults to `file.contacts`).
 * Contacts whose character, effector, target or frames are missing are listed in `missing`.
 */
export function contactEventsFromSamples(
  file: RigSamplesFile,
  contacts: readonly DeclaredContact[] = file.contacts,
  options: { readonly thresholds?: Partial<ContactFoleyThresholds>; readonly massKg?: Readonly<Record<string, number>> } = {}
): ContactFoleyAnalysis {
  const th = { ...DEFAULT_CONTACT_FOLEY_THRESHOLDS, ...options.thresholds };
  const events: ContactEvent[] = [];
  const missing: { id: string; characterId: string; reason: string }[] = [];
  const massKg: Record<string, number> = {};
  const decoded = new Map<string, DecodedRigFrame[] | Error>();

  for (const declared of contacts) {
    const spec = declared.spec;
    const fail = (reason: string): void => {
      missing.push({ id: spec.id, characterId: declared.characterId, reason });
    };
    const character = file.characters.find((c) => c.characterId === declared.characterId);
    if (!character) {
      fail(`no rig samples for character "${declared.characterId}"`);
      continue;
    }
    let frames = decoded.get(character.characterId);
    if (!frames) {
      try {
        frames = decodeCharacterFrames(character);
      } catch (err) {
        frames = err as Error;
      }
      decoded.set(character.characterId, frames);
    }
    if (frames instanceof Error) {
      fail(frames.message);
      continue;
    }
    if (frames.length === 0) {
      fail("character has no sampled frames");
      continue;
    }
    if (massKg[character.characterId] === undefined) {
      massKg[character.characterId] = options.massKg?.[character.characterId] ?? estimateMassKg(frames, character.bones.length);
    }
    const mass = massKg[character.characterId]!;
    const effector = resolveEffector(character.bones, character.parents, spec.effector);
    if (!effector) {
      fail(`effector "${spec.effector}" matches no bone of ${character.characterId}`);
      continue;
    }
    const targetId = contactTargetId(spec.target);
    const candidates = candidateTargets(file.contactTargets, targetId);
    if (candidates.length === 0) {
      fail(`no samples for contact target "${targetId}"`);
      continue;
    }
    const [w0, w1] = spec.window;
    const span = frames.filter((f) => f.t >= w0 - th.searchPadSec - 1e-6 && f.t <= w1 + th.searchPadSec + 1e-6);
    if (span.length < 2) {
      fail(`fewer than 2 sampled frames around window [${w0}, ${w1}] s`);
      continue;
    }
    const offsets = character.skinOffsetsM;
    const offset =
      offsets && offsets.length === character.bones.length
        ? effector.boneIndices.reduce((sum, i) => sum + (offsets[i] ?? 0), 0) / effector.boneIndices.length
        : 0;
    const pointAt = (f: DecodedRigFrame): RigVec3 => average3(effector.boneIndices.map((i) => bonePosition(f, i)));

    // Several placements of one prop: hold the placement nearest the effector at the window start.
    const startFrame = span.find((f) => f.t >= w0 - 1e-6) ?? span[0]!;
    let target = candidates[0]!;
    let best = Infinity;
    for (const cand of candidates) {
      const surf = targetSurfaceAt(cand, startFrame.t);
      if (!surf) continue;
      const g = Math.abs(gapToSurface(pointAt(startFrame), surf).gap - offset);
      if (g < best) {
        best = g;
        target = cand;
      }
    }

    const samples: Sample[] = [];
    for (const f of span) {
      const surface: TargetSurface | null = targetSurfaceAt(target, f.t);
      const p = pointAt(f);
      if (!surface || !p.every(Number.isFinite)) continue;
      const g = gapToSurface(p, surface);
      samples.push({ t: f.t, gap: g.gap - offset, normal: g.normal, rel: effectorInTargetFrame(p, surface) });
    }
    if (samples.length < 2) {
      fail("target has no usable samples around the window");
      continue;
    }

    const material = defaultContactMaterial(spec);
    const wet = spec.wet === true || material === "water";
    const base = {
      contactId: spec.id,
      characterId: declared.characterId,
      shotId: declared.shotId,
      effector: effector.kind,
      effectorName: spec.effector,
      targetId: target.id,
      targetKind: spec.target.kind,
      material,
      wet
    } as const;
    const inContact = samples.map((s) => s.gap <= th.contactGapM);

    // In-contact runs that overlap the declared window.
    let k = 0;
    while (k < samples.length) {
      if (!inContact[k]) {
        k += 1;
        continue;
      }
      const a = k;
      while (k + 1 < samples.length && inContact[k + 1]) k += 1;
      const b = k;
      k += 1;
      if (samples[b]!.t < w0 - 1e-6 || samples[a]!.t > w1 + 1e-6) continue;

      if (a > 0) {
        const prev = samples[a - 1]!;
        const cur = samples[a]!;
        const dt = cur.t - prev.t;
        // Approach: the faster of the last two intervals before touching (along the normal).
        let speed = dt > 0 ? (prev.gap - cur.gap) / dt : 0;
        if (a > 1) {
          const pp = samples[a - 2]!;
          const dt2 = prev.t - pp.t;
          if (dt2 > 0) speed = Math.max(speed, (pp.gap - prev.gap) / dt2);
        }
        if (speed > th.minApproachSpeed) {
          events.push({
            ...base,
            kind: "onset",
            t: r3(crossingTime(prev.t, prev.gap, cur.t, cur.gap, th.contactGapM)),
            speedMps: r3(speed),
            intensity: contactIntensity(speed, mass, effector.kind, "onset")
          });
        }
      }

      events.push({ ...base, kind: "hold", t: r3(samples[a]!.t), durationSec: r3(samples[b]!.t - samples[a]!.t), speedMps: 0, intensity: 0 });

      // Slips: tangential speed spikes inside the hold.
      const tangential: { t: number; v: number }[] = [];
      for (let j = a + 1; j <= b; j += 1) {
        const s0 = samples[j - 1]!;
        const s1 = samples[j]!;
        const dt = s1.t - s0.t;
        if (!(dt > 0)) continue;
        const d = sub3(s1.rel, s0.rel);
        const tan = sub3(d, scale3(s1.normal, dot3(d, s1.normal)));
        tangential.push({ t: s1.t, v: length3(tan) / dt });
      }
      const limit = Math.max(th.slipSpeed, th.slipRatio * median(tangential.map((x) => x.v)));
      let j = 0;
      while (j < tangential.length) {
        if (tangential[j]!.v <= limit) {
          j += 1;
          continue;
        }
        let peak = tangential[j]!;
        while (j + 1 < tangential.length && tangential[j + 1]!.v > limit) {
          j += 1;
          if (tangential[j]!.v > peak.v) peak = tangential[j]!;
        }
        j += 1;
        events.push({ ...base, kind: "slip", t: r3(peak.t), speedMps: r3(peak.v), intensity: contactIntensity(peak.v, mass, effector.kind, "slip") });
      }

      if (b + 1 < samples.length) {
        const cur = samples[b]!;
        const next = samples[b + 1]!;
        const dt = next.t - cur.t;
        const speed = dt > 0 ? (next.gap - cur.gap) / dt : 0;
        if (speed >= th.minReleaseSpeed) {
          events.push({
            ...base,
            kind: "release",
            t: r3(crossingTime(cur.t, cur.gap, next.t, next.gap, th.contactGapM)),
            speedMps: r3(speed),
            intensity: contactIntensity(speed, mass, effector.kind, "release")
          });
        }
      }
    }
  }

  const order: Record<ContactEventKind, number> = { onset: 0, hold: 1, slip: 2, release: 3 };
  events.sort((x, y) => x.t - y.t || order[x.kind] - order[y.kind] || x.contactId.localeCompare(y.contactId));
  return { events, massKg, missing };
}

/** The SFX a contact event sounds like, or null for silent events (holds). */
export function contactSfxFor(event: Pick<ContactEvent, "kind" | "effector" | "targetKind">): ContactSfxId | null {
  const onCharacter = event.targetKind === "character";
  const footLike = event.effector === "foot" || (event.effector === "bone" && event.targetKind === "ground");
  switch (event.kind) {
    case "hold":
      return null;
    case "onset":
      return onCharacter ? "cloth_brush" : footLike ? "footstep" : "grip_take";
    case "slip":
      return onCharacter ? "cloth_brush" : "scuff";
    case "release":
      return onCharacter ? null : footLike ? "toe_off" : "grip_release";
  }
}

/**
 * `source: "contact"` sound events for the audible contact events. Gain scales the SFX default by
 * `0.35 + 0.65 × intensity`; events outside `[0, durationSec]` are dropped. Spacing against other
 * events is applied by `mergeContactEvents` (foley-auto.ts).
 */
export function contactSoundEvents(events: readonly ContactEvent[], durationSec = Infinity): SoundEvent[] {
  const out: SoundEvent[] = [];
  const used = new Set<string>();
  for (const ev of events) {
    const sfx = contactSfxFor(ev);
    if (!sfx || ev.kind === "hold" || !(ev.t >= 0 && ev.t <= durationSec)) continue;
    const baseId = `foley-contact-${ev.contactId.replace(/[^a-z0-9]+/gi, "-")}-${ev.kind}-${Math.round(ev.t * 1000)}`;
    let id = baseId;
    for (let n = 2; used.has(id); n += 1) id = `${baseId}-${n}`;
    used.add(id);
    out.push({
      id,
      t: ev.t,
      sfx,
      gain: r3(SFX_DEFAULT_GAIN[sfx] * (0.35 + 0.65 * ev.intensity)),
      seed: hashSeed(id),
      source: "contact",
      contact: {
        contactId: ev.contactId,
        characterId: ev.characterId,
        phase: ev.kind,
        effector: ev.effector,
        material: ev.material,
        ...(ev.wet ? { wet: true } : {}),
        intensity: ev.intensity
      }
    });
  }
  return out;
}
