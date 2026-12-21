import { describe, expect, it } from "vitest";
import { emptyDocument } from "../src/empty-document";
import type { ContactSpec, EpisodeDocument, SoundEvent } from "../src/episode-document";
import {
  contactEventsFromSamples,
  contactIntensity,
  contactSfxFor,
  contactSoundEvents,
  estimateMassKg
} from "../src/audio/contact-foley";
import { CONTACT_MATERIALS, WET_SPLASH_SEC, contactSfxDurationSec, synthContactSfx } from "../src/audio/contact-synth";
import { CONTACT_MIN_SPACING_SEC, autoPlaceFoley, mergeContactEvents } from "../src/audio/foley-auto";
import { CONTACT_SFX_IDS, FOLEY_SAMPLE_RATE, SFX_DURATION_SEC, synthSfx } from "../src/audio/foley-synth";
import { encodeRigFrame, RIG_SAMPLES_SCHEMA, type DeclaredContact, type RigSamplesFile } from "../src/rig/samples";
import { buildFoleySfxClips } from "../scripts/mix-broadcast";
import { runPacingLint } from "../scripts/pacing-lint";

const FPS = 30;
const BONES = ["Hips", "Head", "LeftUpLeg", "LeftFoot", "LeftToeBase"];
const PARENTS = [-1, 0, 0, 2, 3];

interface FootPath {
  readonly y: (t: number) => number;
  readonly x?: (t: number) => number;
}

/** One-character file: the left foot (heel + toe at the same height) follows `path` over [0, 1] s. */
function stepFile(path: FootPath, contacts: readonly DeclaredContact[], scale = 1, duration = 1): RigSamplesFile {
  const frames = [];
  for (let k = 0; k <= Math.round(duration * FPS); k += 1) {
    const t = k / FPS;
    const fy = path.y(t);
    const fx = path.x ? path.x(t) : 0;
    const pose = [
      [0, 0.95 * scale, 0],
      [0, 1.58 * scale, 0],
      [0.1, 0.9 * scale, 0],
      [fx, fy, 0],
      [fx, fy, 0.12]
    ];
    frames.push(encodeRigFrame(t, pose.flat()));
  }
  return {
    schema: RIG_SAMPLES_SCHEMA,
    fps: FPS,
    frameCount: frames.length,
    units: "m",
    characters: [{ characterId: "miko", bones: BONES, parents: PARENTS, frames }],
    contactTargets: [{ id: "ground", kind: "ground", samples: [{ t: 0, height: 0 }] }],
    contacts,
    expectedCharacters: ["miko"],
    collector: "player-hook"
  };
}

const groundStep = (extra: Partial<ContactSpec> = {}): DeclaredContact => ({
  characterId: "miko",
  shotId: "s1",
  spec: { id: "step-l", effector: "left-foot", target: { kind: "ground" }, window: [0.3, 0.7], ...extra }
});

/** Heel comes down at 1/3 m/s, plants 0.3–0.7 s with a 2 cm skid at 0.53 s, lifts at 0.5 m/s. */
const STEP: FootPath = {
  y: (t) => (t < 0.3 ? 0.1 - (t / 0.3) * 0.1 : t <= 0.7 + 1e-9 ? 0 : (t - 0.7) * 0.5),
  x: (t) => (t >= 0.53 ? 0.02 : 0)
};

describe("contactEventsFromSamples", () => {
  it("detects onset, hold, slip and release on a synthetic footstep", () => {
    const { events, missing, massKg } = contactEventsFromSamples(stepFile(STEP, [groundStep()]));
    expect(missing).toEqual([]);
    expect(events.map((e) => e.kind)).toEqual(["onset", "hold", "slip", "release"]);
    const [onset, hold, slip, release] = events;
    expect(onset!.t).toBeGreaterThan(0.27);
    expect(onset!.t).toBeLessThan(0.3);
    expect(onset!.speedMps).toBeCloseTo(1 / 3, 2);
    expect(hold!.durationSec).toBeCloseTo(0.4, 2);
    expect(slip!.t).toBeCloseTo(0.5333, 3);
    expect(slip!.speedMps).toBeCloseTo(0.6, 2);
    expect(release!.t).toBeGreaterThan(0.7);
    expect(release!.t).toBeLessThan(0.7334);
    expect(release!.speedMps).toBeCloseTo(0.5, 2);
    expect(onset!.effector).toBe("foot");
    expect(onset!.material).toBe("stone");
    expect(massKg.miko).toBeGreaterThan(60);
    expect(massKg.miko).toBeLessThan(85);
  });

  it("a slow (gentle) approach gives a hold but no onset", () => {
    const slow: FootPath = { y: (t) => Math.max(0, 0.012 - t * 0.03) };
    const { events } = contactEventsFromSamples(stepFile(slow, [groundStep({ window: [0.4, 0.9] })]));
    expect(events.some((e) => e.kind === "onset")).toBe(false);
    expect(events.some((e) => e.kind === "hold")).toBe(true);
  });

  it("intensity grows with approach speed and with body mass", () => {
    const fast: FootPath = { y: (t) => (t < 0.3 ? 0.3 - t : 0) };
    const slowOnset = contactEventsFromSamples(stepFile(STEP, [groundStep()])).events.find((e) => e.kind === "onset")!;
    const fastOnset = contactEventsFromSamples(stepFile(fast, [groundStep()])).events.find((e) => e.kind === "onset")!;
    expect(fastOnset.intensity).toBeGreaterThan(slowOnset.intensity);
    const child = contactEventsFromSamples(stepFile(STEP, [groundStep()], 0.55));
    expect(child.massKg.miko).toBeLessThan(25);
    expect(child.events.find((e) => e.kind === "onset")!.intensity).toBeLessThan(slowOnset.intensity);
    expect(contactIntensity(0.4, 140, "foot", "onset")).toBeGreaterThan(contactIntensity(0.4, 70, "foot", "onset"));
    expect(contactIntensity(10, 70, "foot", "onset")).toBe(1);
  });

  it("reports contacts without samples instead of inventing events", () => {
    const file = stepFile(STEP, []);
    const { events, missing } = contactEventsFromSamples(file, [
      { characterId: "ghost", shotId: "s1", spec: { id: "x", effector: "left-foot", target: { kind: "ground" }, window: [0, 1] } },
      { characterId: "miko", shotId: "s1", spec: { id: "y", effector: "right-hand", target: { kind: "ground" }, window: [0, 1] } },
      { characterId: "miko", shotId: "s1", spec: { id: "z", effector: "left-foot", target: { kind: "prop", propId: "cup" }, window: [0, 1] } }
    ]);
    expect(events).toEqual([]);
    expect(missing.map((m) => m.id)).toEqual(["x", "y", "z"]);
  });

  it("estimateMassKg falls back to 70 kg for a degenerate skeleton", () => {
    expect(estimateMassKg([{ t: 0, positions: new Float32Array([0, 0, 0, 0, 0.01, 0]) }], 2)).toBe(70);
  });
});

describe("contact sound events", () => {
  it("maps phases to SFX and writes source: contact with synthesis params", () => {
    const { events } = contactEventsFromSamples(stepFile(STEP, [groundStep({ material: "wood", wet: true })]));
    const sounds = contactSoundEvents(events, 1);
    expect(sounds.map((s) => s.sfx)).toEqual(["footstep", "scuff", "toe_off"]);
    for (const s of sounds) {
      expect(s.source).toBe("contact");
      expect(s.contact).toMatchObject({ contactId: "step-l", characterId: "miko", effector: "foot", material: "wood", wet: true });
      expect(s.gain).toBeGreaterThan(0);
    }
    expect(contactSfxFor({ kind: "onset", effector: "hand", targetKind: "prop" })).toBe("grip_take");
    expect(contactSfxFor({ kind: "release", effector: "hand", targetKind: "prop" })).toBe("grip_release");
    expect(contactSfxFor({ kind: "onset", effector: "hand", targetKind: "character" })).toBe("cloth_brush");
    expect(contactSfxFor({ kind: "hold", effector: "foot", targetKind: "ground" })).toBeNull();
  });

  it("merge: non-contact events win within 0.25 s; contact events may be 80 ms apart", () => {
    const ev = (id: string, t: number, source: SoundEvent["source"], gain = 0.3): SoundEvent => ({ id, t, sfx: source === "contact" ? "footstep" : "whoosh", gain, source });
    const existing = [ev("auto-1", 1.0, "auto")];
    const contact = [ev("c-a", 0.8, "contact"), ev("c-b", 2.0, "contact"), ev("c-c", 2.08, "contact", 0.2), ev("c-d", 2.12, "contact", 0.1)];
    const { accepted, dropped } = mergeContactEvents(existing, contact);
    expect(accepted.map((e) => e.id)).toEqual(["c-b", "c-c"]);
    expect(dropped.map((e) => e.id)).toEqual(["c-a", "c-d"]);
    expect(CONTACT_MIN_SPACING_SEC).toBe(0.08);
  });

  it("foley auto ignores contact events as reserved slots", () => {
    const doc: EpisodeDocument = {
      ...emptyDocument,
      duration: 6,
      shots: [
        { shotId: "a", presetId: "establishing", startTime: 0, endTime: 3, cameraSubject: [0, 1, 0] },
        { shotId: "b", presetId: "establishing", startTime: 3, endTime: 6, cameraSubject: [0, 1, 0] }
      ],
      soundEvents: [{ id: "c", t: 3.05, sfx: "footstep", source: "contact" }]
    };
    expect(autoPlaceFoley(doc).some((e) => Math.abs(e.t - 3) < 1e-6)).toBe(true);
  });

  it("the mixer synthesizes contact events with their params", () => {
    const base: SoundEvent = { id: "c1", t: 0.1, sfx: "footstep", seed: 5, source: "contact", contact: { contactId: "x", characterId: "m", phase: "onset", effector: "foot", material: "wood", intensity: 0.5 } };
    const dry = buildFoleySfxClips({ soundEvents: [base] }, 2);
    const wet = buildFoleySfxClips({ soundEvents: [{ ...base, contact: { ...base.contact!, wet: true } }] }, 2);
    expect(wet[0]!.pcmStereo.length).toBeGreaterThan(dry[0]!.pcmStereo.length);
  });
});

describe("contact synth", () => {
  const SR = FOLEY_SAMPLE_RATE;
  const peak = (a: Float32Array): number => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  /** High-frequency share: energy of the first difference over signal energy (spectral-centroid proxy). */
  const brightness = (a: Float32Array): number => {
    let e = 0;
    let d = 0;
    for (let i = 2; i < a.length; i += 2) {
      e += a[i]! * a[i]!;
      d += (a[i]! - a[i - 2]!) ** 2;
    }
    return d / Math.max(1e-12, e);
  };

  for (const id of CONTACT_SFX_IDS) {
    it(`${id}: finite, peak-normalized, deterministic, seed-varied, wet adds a splash tail`, () => {
      const a = synthContactSfx(id, { material: "wood", intensity: 0.7 }, { seed: 3, sampleRate: SR });
      expect(a.length).toBe(Math.round(SFX_DURATION_SEC[id] * SR) * 2);
      expect(a.every(Number.isFinite)).toBe(true);
      expect(peak(a)).toBeGreaterThan(0.85);
      expect(peak(a)).toBeLessThanOrEqual(0.98);
      expect(synthContactSfx(id, { material: "wood", intensity: 0.7 }, { seed: 3, sampleRate: SR })).toEqual(a);
      expect(synthContactSfx(id, { material: "wood", intensity: 0.7 }, { seed: 4, sampleRate: SR })).not.toEqual(a);
      const wet = synthContactSfx(id, { material: "wood", intensity: 0.7, wet: true }, { seed: 3, sampleRate: SR });
      expect(wet.length).toBe(Math.round((SFX_DURATION_SEC[id] + WET_SPLASH_SEC) * SR) * 2);
      expect(contactSfxDurationSec(id, { material: "water" })).toBeCloseTo(SFX_DURATION_SEC[id] + WET_SPLASH_SEC, 9);
    });
  }

  it("material sets the spectrum: metal and glass footsteps are brighter than cloth and snow", () => {
    const step = (material: keyof typeof CONTACT_MATERIALS): number =>
      brightness(synthContactSfx("footstep", { material, intensity: 0.8 }, { seed: 9, sampleRate: SR }));
    expect(step("metal")).toBeGreaterThan(step("cloth"));
    expect(step("glass")).toBeGreaterThan(step("cloth"));
    expect(step("metal")).toBeGreaterThan(step("wood") * 0.9);
  });

  it("harder steps are brighter", () => {
    const soft = brightness(synthContactSfx("footstep", { material: "stone", intensity: 0.1 }, { seed: 2, sampleRate: SR }));
    const hard = brightness(synthContactSfx("footstep", { material: "stone", intensity: 1 }, { seed: 2, sampleRate: SR }));
    expect(hard).toBeGreaterThan(soft);
  });

  it("synthSfx delegates contact ids", () => {
    expect(synthSfx("grip_take", { seed: 1, contact: { material: "metal" } })).toEqual(synthContactSfx("grip_take", { material: "metal" }, { seed: 1, sampleRate: SR, pan: 0 }));
  });
});

describe("RL013 / RL009 contact rules", () => {
  const docWith = (soundEvents: SoundEvent[]): EpisodeDocument => ({
    ...emptyDocument,
    duration: 6,
    blocking: [
      {
        characterId: "miko",
        shots: [
          {
            shotId: "shot-empty",
            clip: "Walk",
            waypoints: [{ time: 0, position: [0, 0, 0], yaw: 0 }],
            contacts: [{ id: "step-l", effector: "left-foot", target: { kind: "ground" }, window: [2, 2.4] }]
          }
        ]
      }
    ],
    soundEvents
  });

  it("flags a declared contact with no sound within ±60 ms, clears it when one lands", () => {
    expect(runPacingLint(docWith([])).filter((a) => a.code === "RL013")).toHaveLength(1);
    expect(runPacingLint(docWith([{ id: "s", t: 2.05, sfx: "footstep", source: "contact" }])).filter((a) => a.code === "RL013")).toHaveLength(0);
    expect(runPacingLint(docWith([{ id: "s", t: 2.07, sfx: "footstep", source: "contact" }])).filter((a) => a.code === "RL013")).toHaveLength(1);
  });

  it("contact events 80 ms apart pass RL009; a contact 0.1 s from an auto event does not", () => {
    const rl009 = (evs: SoundEvent[]) => runPacingLint(docWith(evs)).filter((a) => a.code === "RL009");
    expect(rl009([{ id: "a", t: 2, sfx: "footstep", source: "contact" }, { id: "b", t: 2.08, sfx: "toe_off", source: "contact" }])).toHaveLength(0);
    expect(rl009([{ id: "a", t: 2, sfx: "whoosh", source: "auto" }, { id: "b", t: 2.1, sfx: "footstep", source: "contact" }])).toHaveLength(1);
  });
});
