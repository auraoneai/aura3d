import { describe, expect, it } from "vitest";
import type { EpisodeDocument, SoundEvent } from "../src/episode-document";
import { validateEpisodeDocumentShape } from "../src/episode-document";
import { pilotSaturnEarthDocDocument } from "../src/examples/pilot-saturn-earth-doc";
import { DEFAULT_FOLEY_MAP, FOLEY_MAX_EVENTS_PER_WINDOW, FOLEY_MIN_SPACING_SEC, autoPlaceFoley } from "../src/audio/foley-auto";
import { FOLEY_SFX_IDS, SFX_DURATION_SEC, synthSfx } from "../src/audio/foley-synth";
import { gaussian, hashSeed, mulberry32 } from "../src/audio/prng";
import { SCORE_BED_IDS, synthScoreBed } from "../src/audio/score-beds";
import { buildFoleySfxClips, mixBroadcastBuffers } from "../scripts/mix-broadcast";

const SR = 48_000;

function peakOf(x: Float32Array): number {
  let p = 0;
  for (let i = 0; i < x.length; i += 1) p = Math.max(p, Math.abs(x[i]!));
  return p;
}

function rmsOf(x: Float32Array): number {
  let s = 0;
  for (let i = 0; i < x.length; i += 1) s += x[i]! * x[i]!;
  return Math.sqrt(s / Math.max(1, x.length));
}

/** Goertzel power of the mono (L+R) mix at `freq`, averaged over hops of `block` frames. */
function goertzelPower(stereo: Float32Array, freq: number, sampleRate: number, block = 4800): number {
  const frames = stereo.length / 2;
  const coeff = 2 * Math.cos((2 * Math.PI * freq) / sampleRate);
  let total = 0;
  let blocks = 0;
  for (let start = 0; start + block <= frames; start += block * 4) {
    let s1 = 0;
    let s2 = 0;
    for (let i = 0; i < block; i += 1) {
      const x = (stereo[(start + i) * 2]! + stereo[(start + i) * 2 + 1]!) * 0.5;
      const s0 = x + coeff * s1 - s2;
      s2 = s1;
      s1 = s0;
    }
    total += s1 * s1 + s2 * s2 - coeff * s1 * s2;
    blocks += 1;
  }
  return total / Math.max(1, blocks);
}

describe("prng", () => {
  it("is deterministic and well-distributed", () => {
    const a = mulberry32(123);
    const b = mulberry32(123);
    const xs = Array.from({ length: 1000 }, () => a());
    expect(xs).toEqual(Array.from({ length: 1000 }, () => b()));
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
    const n = gaussian(mulberry32(9));
    const g = Array.from({ length: 20_000 }, () => n());
    const mean = g.reduce((s, v) => s + v, 0) / g.length;
    const variance = g.reduce((s, v) => s + (v - mean) ** 2, 0) / g.length;
    expect(Math.abs(mean)).toBeLessThan(0.05);
    expect(Math.abs(variance - 1)).toBeLessThan(0.08);
    expect(hashSeed("abc")).toBe(hashSeed("abc"));
    expect(hashSeed("abc")).not.toBe(hashSeed("abd"));
  });
});

describe("synthSfx", () => {
  it("ships 22 SFX ids (16 editorial + 6 contact)", () => {
    expect(FOLEY_SFX_IDS).toHaveLength(22);
    expect(FOLEY_SFX_IDS).toContain("footstep");
    expect(FOLEY_SFX_IDS).toContain("impact_thud");
    expect(FOLEY_SFX_IDS).toContain("swell_reverse");
  });

  for (const id of FOLEY_SFX_IDS) {
    it(`${id}: finite, ≤ 0.98 peak, non-silent, deterministic by seed`, () => {
      const a = synthSfx(id, { seed: 42, pan: 0.25 });
      expect(a.length).toBe(Math.max(8, Math.round(SFX_DURATION_SEC[id] * SR)) * 2);
      expect(a.every((v) => Number.isFinite(v))).toBe(true);
      const peak = peakOf(a);
      expect(peak).toBeLessThanOrEqual(0.98);
      expect(peak).toBeGreaterThan(0.85);
      expect(rmsOf(a)).toBeGreaterThan(0.01);
      expect(synthSfx(id, { seed: 42, pan: 0.25 })).toEqual(a);
    });
  }

  it("noise-based SFX vary by seed", () => {
    for (const id of ["whoosh", "keystroke", "stamp", "shutter", "swell_reverse"] as const) {
      expect(synthSfx(id, { seed: 1 })).not.toEqual(synthSfx(id, { seed: 2 }));
    }
  });

  it("pans with equal power", () => {
    const left = synthSfx("pop", { seed: 3, pan: -1 });
    let r = 0;
    for (let i = 1; i < left.length; i += 2) r = Math.max(r, Math.abs(left[i]!));
    expect(r).toBeLessThan(1e-6);
  });
});

describe("synthScoreBed", () => {
  it("ships 8 beds", () => {
    expect(SCORE_BED_IDS).toHaveLength(8);
    expect(SCORE_BED_IDS).toContain("cosmic_drift");
    expect(SCORE_BED_IDS).toContain("archive_strings");
  });

  for (const id of SCORE_BED_IDS) {
    it(`${id}: exact length, finite, bounded, speech-clear spectrum, deterministic`, () => {
      const dur = 7.3;
      const bed = synthScoreBed(id, dur, { seed: 5, sampleRate: SR });
      expect(bed.length).toBe(Math.round(dur * SR) * 2);
      expect(bed.every((v) => Number.isFinite(v))).toBe(true);
      expect(peakOf(bed)).toBeLessThanOrEqual(0.98);
      expect(rmsOf(bed)).toBeGreaterThan(0.01);
      const low = goertzelPower(bed, 500, SR) + goertzelPower(bed, 220, SR) + goertzelPower(bed, 330, SR);
      const high = goertzelPower(bed, 8000, SR) + goertzelPower(bed, 9000, SR);
      expect(high / Math.max(1e-12, low)).toBeLessThan(1e-3);
      expect(synthScoreBed(id, dur, { seed: 5, sampleRate: SR })).toEqual(bed);
    }, 20_000);
  }

  it("synthesizes a 60 s bed well under 2 s and loops seamlessly", () => {
    const t0 = performance.now();
    const bed = synthScoreBed("archive_strings", 60, { seed: 1 });
    const elapsed = performance.now() - t0;
    expect(elapsed).toBeLessThan(2000);
    expect(bed.length).toBe(60 * SR * 2);
    // No discontinuities: max sample-to-sample step stays small relative to the peak.
    let maxStep = 0;
    for (let i = 2; i < bed.length; i += 2) maxStep = Math.max(maxStep, Math.abs(bed[i]! - bed[i - 2]!));
    expect(maxStep).toBeLessThan(0.1);
  });

  it("rejects bad input", () => {
    expect(() => synthScoreBed("editorial_pulse", 0)).toThrow();
    expect(() => synthScoreBed("nope" as never, 1)).toThrow();
  });
});

describe("autoPlaceFoley", () => {
  const doc: EpisodeDocument = pilotSaturnEarthDocDocument;

  it("places deterministic, spaced, density-capped events", () => {
    const events = autoPlaceFoley(doc, DEFAULT_FOLEY_MAP);
    expect(events.length).toBeGreaterThan(5);
    expect(autoPlaceFoley(doc, DEFAULT_FOLEY_MAP)).toEqual(events);
    expect(new Set(events.map((e) => e.id)).size).toBe(events.length);
    for (const e of events) {
      expect(e.source).toBe("auto");
      expect(e.t).toBeGreaterThanOrEqual(0);
      expect(e.t).toBeLessThanOrEqual(doc.duration);
      expect(e.seed).toBe(hashSeed(e.id));
    }
    const ts = events.map((e) => e.t).sort((a, b) => a - b);
    for (let i = 1; i < ts.length; i += 1) expect(ts[i]! - ts[i - 1]!).toBeGreaterThanOrEqual(FOLEY_MIN_SPACING_SEC - 1e-9);
    for (const s of ts) expect(ts.filter((x) => x >= s && x < s + 3).length).toBeLessThanOrEqual(FOLEY_MAX_EVENTS_PER_WINDOW);
    expect(validateEpisodeDocumentShape({ ...doc, soundEvents: events }).ok).toBe(true);
  });

  it("puts cut whooshes only in speech pauses, at most one per 6 s", () => {
    const line = (lineId: string, startTime: number, endTime: number) => ({ lineId, speakerId: "narrator", text: "x", startTime, endTime });
    const shot = (shotId: string, startTime: number, endTime: number) => ({ ...doc.shots[0]!, shotId, startTime, endTime, chapterTitle: undefined });
    const d: EpisodeDocument = {
      ...doc,
      duration: 24,
      editorial: { ...doc.editorial!, overlays: [] },
      explainer3d: [],
      soundEvents: [],
      // cuts at 3 (back-to-back lines), 8 (1 s pause), 11 (pause but < 6 s after 8), 18 (pause)
      shots: [shot("s1", 0, 3), shot("s2", 3, 8), shot("s3", 8, 11), shot("s4", 11, 18), shot("s5", 18, 24)],
      dialogue: { ...doc.dialogue!, lines: [line("l1", 0, 3), line("l2", 3, 7.5), line("l3", 8.5, 10.5), line("l4", 11.5, 17.5), line("l5", 18.5, 23)] }
    };
    const cuts = autoPlaceFoley(d, DEFAULT_FOLEY_MAP).filter((e) => e.id.includes("shot-cut"));
    expect(cuts.map((e) => e.t)).toEqual([8, 18]);
  });

  it("skips the first shot, lands swells on chapter boundaries", () => {
    const events = autoPlaceFoley(doc, DEFAULT_FOLEY_MAP);
    const first = [...doc.shots].sort((a, b) => a.startTime - b.startTime)[0]!;
    expect(events.some((e) => e.sfx === "whoosh" && Math.abs(e.t - first.startTime) < 1e-6)).toBe(false);
    const chapterStarts = doc.shots.filter((s) => s.chapterTitle && s.startTime > 1).map((s) => s.startTime);
    const risers = events.filter((e) => e.sfx === "swell_reverse");
    expect(risers.length).toBeGreaterThan(0);
    for (const r of risers) {
      expect(chapterStarts.some((c) => Math.abs(r.t + SFX_DURATION_SEC.swell_reverse - c) < 0.002)).toBe(true);
    }
  });

  it("resolves collisions by priority: stamp > pop > whoosh > data_tick", () => {
    const base: EpisodeDocument = {
      ...doc,
      shots: [
        { ...doc.shots[0]!, shotId: "a", startTime: 0, endTime: 5, chapterTitle: undefined },
        { ...doc.shots[1]!, shotId: "b", startTime: 5, endTime: 10, chapterTitle: undefined }
      ],
      editorial: {
        ...doc.editorial!,
        overlays: [
          { id: "m", kind: "metric", startSec: 5.05, endSec: 7, headline: "42" },
          { id: "s", kind: "stamp", startSec: 5.1, endSec: 7, headline: "OK" },
          { id: "c", kind: "counter", startSec: 4.95, endSec: 7, headline: "1" }
        ]
      },
      explainer3d: [],
      soundEvents: []
    };
    const events = autoPlaceFoley(base, DEFAULT_FOLEY_MAP);
    const near = events.filter((e) => e.t > 4.5 && e.t < 5.5);
    expect(near.map((e) => e.sfx)).toEqual(["stamp"]);
  });

  it("keeps manual events reserved and adds a punch companion", () => {
    const manual: SoundEvent = { id: "hit", t: 20, sfx: "stamp", punch: true, source: "manual" };
    const events = autoPlaceFoley({ ...doc, soundEvents: [manual] }, DEFAULT_FOLEY_MAP);
    expect(events.some((e) => e.id === "hit")).toBe(false);
    expect(events.some((e) => e.sfx === "sub_drop" && e.t === 20)).toBe(true);
    expect(events.filter((e) => e.sfx !== "sub_drop" && Math.abs(e.t - 20) < FOLEY_MIN_SPACING_SEC)).toHaveLength(0);
  });
});

describe("mixBroadcastBuffers with sfxClips", () => {
  it("keeps exact length, never clips, and ducks SFX under speech", () => {
    const durationSec = 6;
    const speech = new Float32Array(Math.round(2 * SR) * 2);
    for (let i = 0; i < speech.length / 2; i += 1) {
      const v = 0.6 * Math.sin((2 * Math.PI * 220 * i) / SR);
      speech[i * 2] = v;
      speech[i * 2 + 1] = v;
    }
    const events: SoundEvent[] = [
      { id: "a", t: 0.5, sfx: "stamp", gain: 1, source: "manual" },
      { id: "b", t: 2.5, sfx: "stamp", gain: 1, source: "manual" },
      { id: "c", t: 2.52, sfx: "sub_drop", gain: 1, source: "manual" },
      { id: "late", t: 99, sfx: "pop", source: "manual" }
    ];
    const sfxClips = buildFoleySfxClips({ soundEvents: events }, durationSec, SR);
    expect(sfxClips).toHaveLength(3);
    const bed = synthScoreBed("editorial_pulse", durationSec, { seed: 1 });
    const res = mixBroadcastBuffers({
      durationSec,
      sampleRate: SR,
      speechClips: [{ startSec: 2, pcmStereo: speech }],
      bedStereo: bed,
      sfxClips,
      sfxBusGain: 1.5
    });
    expect(res.frameCount).toBe(durationSec * SR);
    expect(res.pcmStereo.length).toBe(durationSec * SR * 2);
    expect(res.sfxPlaced).toBe(3);
    expect(res.pcmStereo.every((v) => Number.isFinite(v) && Math.abs(v) <= 1)).toBe(true);

    // Duck check: same stamp clip, isolated mixes with and without speech overlap.
    const solo = (startSec: number, withSpeech: boolean): number => {
      const r = mixBroadcastBuffers({
        durationSec,
        sampleRate: SR,
        speechClips: withSpeech ? [{ startSec: 2, pcmStereo: new Float32Array(Math.round(2 * SR) * 2) }] : [],
        sfxClips: [{ startSec, pcmStereo: sfxClips[0]!.pcmStereo, gain: 0.5 }]
      });
      return peakOf(r.pcmStereo);
    };
    const ratio = solo(3, true) / solo(3, false);
    expect(20 * Math.log10(ratio)).toBeCloseTo(-4, 1);
  });

  it("is backward compatible without sfxClips", () => {
    const res = mixBroadcastBuffers({ durationSec: 1, sampleRate: SR, speechClips: [] });
    expect(res.sfxPlaced).toBe(0);
    expect(peakOf(res.pcmStereo)).toBe(0);
  });
});

describe("CLI argument guards (no file writes, no paid calls)", () => {
  it("foley/bed --help prints usage instead of running the verb", async () => {
    const { runFoleyVerb, runBedVerb } = await import("../scripts/foley");
    const logs: string[] = [];
    const orig = console.log;
    console.log = (...a: unknown[]) => void logs.push(a.join(" "));
    try {
      expect(await runFoleyVerb(["render-bank", "--help"])).toBe(0);
      expect(await runBedVerb(["bed", "--help"])).toBe(0);
    } finally {
      console.log = orig;
    }
    expect(logs.join("\n")).toMatch(/usage: foley/);
    expect(logs.join("\n")).toMatch(/usage: bed --procedural/);
  });

  it("audio-prism refuses a value flag that would swallow --dry-run", async () => {
    const { parseCliArgs, AudioPrismUsageRequest } = await import("../scripts/audio-prism");
    expect(() => parseCliArgs(["--voice", "--dry-run"])).toThrow(/Missing value for --voice/);
    expect(() => parseCliArgs(["--procedural-bed"])).toThrow(/Missing value/);
    expect(() => parseCliArgs(["--bogus"])).toThrow(/Unknown argument/);
    expect(() => parseCliArgs(["--help"])).toThrow(AudioPrismUsageRequest);
    expect(parseCliArgs(["--voice", "abc", "--dry-run"])).toMatchObject({ voiceId: "abc", dryRun: true });
  });

  it("audio-sync wrapper rejects unknown flags and forwards --help", async () => {
    const { checkAudioSyncArgs } = await import("../scripts/lib/audio-sync-args");
    expect(checkAudioSyncArgs(["--help"])).toEqual({ help: true });
    expect(checkAudioSyncArgs(["-h"])).toEqual({ help: true });
    expect(checkAudioSyncArgs(["--dryrun"]).error).toMatch(/unknown flag/);
    expect(checkAudioSyncArgs(["--voice", "--dry-run"]).error).toMatch(/missing value/);
    expect(checkAudioSyncArgs(["oops"]).error).toMatch(/unexpected argument/);
    expect(checkAudioSyncArgs(["--voice", "v1", "--procedural-bed=docu_drone", "--repace", "--dry-run"])).toEqual({});
  });
});

describe("scene mix default video", () => {
  it("prefers the latest passing editorial render, then the 3D plate", async () => {
    const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const { resolveDefaultMixVideo } = await import("../scripts/mix-broadcast");
    const root = mkdtempSync(join(tmpdir(), "mixvid-"));
    try {
      expect(resolveDefaultMixVideo(root)).toBeUndefined();
      mkdirSync(join(root, "dist/episodes/scene"), { recursive: true });
      writeFileSync(join(root, "dist/episodes/scene/episode-3d.mp4"), "x");
      expect(resolveDefaultMixVideo(root)).toBe(join(root, "dist/episodes/scene/episode-3d.mp4"));
      mkdirSync(join(root, "dist/episodes/editorial"), { recursive: true });
      const ed = join(root, "dist/episodes/editorial/DocMaster16x9-16x9.mp4");
      writeFileSync(ed, "x");
      writeFileSync(
        join(root, "dist/episodes/editorial/editorial-summary.json"),
        JSON.stringify({ renders: [{ outputPath: join(root, "missing.mp4"), passed: true }, { outputPath: ed, passed: true }] })
      );
      expect(resolveDefaultMixVideo(root)).toBe(ed);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
