import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  dealStylePacks,
  deriveBeatRoles,
  episodeLogEntry,
  episodeLogPath,
  inferHookFormula,
  jaccard,
  maxMirrorScore,
  mirrorScore,
  MIRROR_REJECT_THRESHOLD,
  orderByFreshness,
  packSignature,
  readEpisodeLog,
  recordEpisode,
  seededShuffle,
  storyboardHints,
  varyHookFormula,
  withEntry,
  type EpisodeLogEntry
} from "../src/anti-repeat";
import type { EpisodeDocument } from "../src/episode-document";
import { pilotBlackHoleShortDocument } from "../src/examples/pilot-black-hole-short";
import { HOOK_FORMULA_IDS } from "../src/director/hooks";
import { loadStylePacks } from "../src/style-pack";
import { buildStoryboard } from "../scripts/storyboard";
import { runStyleDeal, runStyleDealVerb } from "../scripts/style-deal";

const packs = loadStylePacks();
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

function entry(id: string, over: Partial<EpisodeLogEntry> = {}): EpisodeLogEntry {
  return {
    episodeId: id,
    at: "2026-12-01T00:00:00.000Z",
    stylePackId: null,
    overlayKinds: [],
    beatRoles: [],
    captionPreset: null,
    transition: null,
    thumbnailLayout: null,
    hookFormula: null,
    ...over
  };
}

function entryFromPack(id: string, packId: string, hookFormula: string | null = null): EpisodeLogEntry {
  const p = packs.find((x) => x.id === packId)!;
  return entry(id, {
    stylePackId: p.id,
    captionPreset: p.editorial.captionPreset,
    transition: p.editorial.transition,
    overlayKinds: [...p.editorial.preferredOverlays],
    hookFormula
  });
}

describe("log entries", () => {
  it("derives pack, overlays, roles, caption, transition, thumbnail and hook from a document", () => {
    const doc: EpisodeDocument = {
      ...clone(pilotBlackHoleShortDocument),
      stylePackId: "flat-vector-cosmos",
      editorial: { ...clone(pilotBlackHoleShortDocument.editorial!), captionPreset: "karaoke-pop", thumbnail: { title: "T", layouts: ["center-hook", "no-text"] } }
    };
    const e = episodeLogEntry(doc, { at: "2026-12-21T00:00:00.000Z" });
    expect(e).toMatchObject({
      episodeId: "pilot-black-hole-short-001",
      at: "2026-12-21T00:00:00.000Z",
      stylePackId: "flat-vector-cosmos",
      captionPreset: "karaoke-pop",
      transition: "cut",
      thumbnailLayout: "center-hook"
    });
    expect(e.overlayKinds).toEqual(["title", "metric", "callout", "callout", "metric", "end-card"]);
    const roles = deriveBeatRoles(doc);
    expect(roles[0]).toBe("hook");
    expect(roles[roles.length - 1]).toBe("cta");
    expect(roles).toHaveLength(doc.shots.length);
    // A "title" opening matches no hook formula.
    expect(inferHookFormula(doc)).toBeNull();
  });

  it("re-recording the same episode replaces it and moves it to the end", () => {
    let log = { schema: "aura3d.episodes-log/1.0" as const, entries: [] as EpisodeLogEntry[] };
    log = withEntry(log, entry("a"));
    log = withEntry(log, entry("b"));
    log = withEntry(log, entry("a", { captionPreset: "typewriter" }));
    expect(log.entries.map((e) => e.episodeId)).toEqual(["b", "a"]);
    expect(log.entries[1]!.captionPreset).toBe("typewriter");
  });
});

describe("recordEpisode + project log file", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "aura3d-antirepeat-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("writes <project>/.aura3d/episodes.log.json on a passing report only", () => {
    expect(readEpisodeLog(dir).entries).toEqual([]);
    expect(() => recordEpisode(clone(pilotBlackHoleShortDocument), { passed: false }, { projectDir: dir })).toThrow(/did not pass/);
    const { path, entry: e } = recordEpisode(clone(pilotBlackHoleShortDocument), { passed: true }, { projectDir: dir, at: "2026-12-21T01:00:00.000Z" });
    expect(path).toBe(episodeLogPath(dir));
    expect(path.endsWith(join(".aura3d", "episodes.log.json"))).toBe(true);
    const onDisk = JSON.parse(readFileSync(path, "utf8"));
    expect(onDisk.schema).toBe("aura3d.episodes-log/1.0");
    expect(onDisk.entries).toEqual([e]);
    expect(readEpisodeLog(dir).entries).toHaveLength(1);
  });
});

describe("mirror score", () => {
  it("Jaccard over pack, caption preset, transition, overlay-kind set and hook formula", () => {
    expect(jaccard(new Set(["a", "b"]), new Set(["b", "c"]))).toBeCloseTo(1 / 3);
    expect(jaccard(new Set(), new Set())).toBe(0);
    const e = entry("x", { stylePackId: "p", captionPreset: "c", transition: "t", overlayKinds: ["k1", "k2", "k1"], hookFormula: "h" });
    expect(mirrorScore({ pack: "p", captionPreset: "c", transition: "t", overlayKinds: ["k2", "k1"], hookFormula: "h" }, e)).toBe(1);
    // Different pack + hook, same caption/transition/overlays: 4 shared of 8 features.
    expect(mirrorScore({ pack: "q", captionPreset: "c", transition: "t", overlayKinds: ["k1", "k2"], hookFormula: "g" }, e)).toBeCloseTo(4 / 8);
    // A candidate with no hook is compared without the logged hook.
    expect(mirrorScore({ pack: "p", captionPreset: "c", transition: "t", overlayKinds: ["k1", "k2"] }, e)).toBe(1);
  });

  it("only the last 5 episodes count", () => {
    const sig = packSignature(packs[0]!);
    const twin = entryFromPack("old", packs[0]!.id);
    const others = packs.slice(1, 6).map((p, i) => entryFromPack(`n${i}`, p.id));
    expect(maxMirrorScore(sig, [twin, ...others.slice(0, 4)]).score).toBe(1);
    expect(maxMirrorScore(sig, [twin, ...others]).score).toBeLessThan(1);
  });
});

describe("style deal", () => {
  it("is deterministic for a seed and varies with it", () => {
    expect(seededShuffle([1, 2, 3, 4, 5], 7)).toEqual(seededShuffle([1, 2, 3, 4, 5], 7));
    const a = dealStylePacks(packs, [], { seed: 42 });
    const b = dealStylePacks(packs, [], { seed: 42 });
    expect(a.dealt.map((p) => p.id)).toEqual(b.dealt.map((p) => p.id));
    expect(a.dealt).toHaveLength(3);
    const seeds = [1, 2, 3, 4, 5].map((s) => dealStylePacks(packs, [], { seed: s }).dealt.map((p) => p.id).join(","));
    expect(new Set(seeds).size).toBeGreaterThan(1);
  });

  it("avoids the last N packs and their caption presets", () => {
    const recentIds = packs.slice(0, 5).map((p) => p.id);
    const log = recentIds.map((id, i) => entryFromPack(`e${i}`, id));
    const recentCaptions = new Set(packs.slice(0, 5).map((p) => p.editorial.captionPreset));
    for (const seed of [1, 9, 77]) {
      const r = dealStylePacks(packs, log, { seed, count: 3, avoid: 5 });
      for (const d of r.dealt) {
        expect(recentIds).not.toContain(d.id);
        if (!r.captionRuleRelaxed) expect(recentCaptions.has(d.captionPreset)).toBe(false);
      }
      expect(r.excluded.recentPacks.sort()).toEqual([...recentIds].sort());
    }
    // A window of 1 only avoids the newest pack.
    const narrow = dealStylePacks(packs, log, { seed: 1, avoid: 1, count: 24 });
    expect(narrow.dealt.map((d) => d.id)).not.toContain(recentIds[4]);
  });

  it("rejects candidates that mirror a recent episode (> 0.7)", () => {
    // An episode that looked like pack X but was logged under another pack id: X mirrors it.
    const target = packs[3]!;
    const lookalike = entry("e1", {
      stylePackId: "retired-pack",
      captionPreset: target.editorial.captionPreset,
      transition: target.editorial.transition,
      overlayKinds: [...target.editorial.preferredOverlays]
    });
    const r = dealStylePacks(packs, [lookalike], { seed: 3, count: 24, avoid: 0 });
    const rej = r.rejectedAsMirror.find((x) => x.id === target.id);
    expect(rej).toBeDefined();
    expect(rej!.score).toBeGreaterThan(MIRROR_REJECT_THRESHOLD);
    expect(r.dealt.map((d) => d.id)).not.toContain(target.id);
    for (const d of r.dealt) expect(d.mirrorScore).toBeLessThanOrEqual(MIRROR_REJECT_THRESHOLD);
  });

  it("CLI deals from the project log and prints JSON", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aura3d-deal-"));
    const prev = process.env.AURA3D_PROJECT_DIR;
    process.env.AURA3D_PROJECT_DIR = dir;
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      recordEpisode({ ...clone(pilotBlackHoleShortDocument), stylePackId: packs[0]!.id }, { passed: true });
      const direct = runStyleDeal({ seed: 5 });
      expect(direct.logEntries).toBe(1);
      expect(direct.dealt.map((d) => d.id)).not.toContain(packs[0]!.id);
      expect(await runStyleDealVerb(["deal", "--count", "2", "--seed", "5", "--json"])).toBe(0);
      const out = JSON.parse(String(logSpy.mock.calls.at(-1)?.[0]));
      expect(out.dealt).toHaveLength(2);
      expect(out.seed).toBe(5);
      expect(await runStyleDealVerb(["--count", "x"])).toBe(2);
    } finally {
      logSpy.mockRestore();
      vi.restoreAllMocks();
      if (prev === undefined) delete process.env.AURA3D_PROJECT_DIR;
      else process.env.AURA3D_PROJECT_DIR = prev;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("storyboard variation", () => {
  it("hints: recent hooks and overlay use", () => {
    const h = storyboardHints([entry("a", { hookFormula: "scale-shock", overlayKinds: ["counter", "counter", "metric"] }), entry("b", { hookFormula: "price-paradox", overlayKinds: ["counter"] })]);
    expect(h.recentHooks).toEqual(["scale-shock", "price-paradox"]);
    expect(h.overlayUse).toEqual({ counter: 3, metric: 1 });
    expect(orderByFreshness(["counter", "metric", "compare-split"], h)).toEqual(["compare-split", "metric", "counter"]);
    expect(varyHookFormula("scale-shock", HOOK_FORMULA_IDS, h)).not.toBe("scale-shock");
    expect(varyHookFormula("myth-redaction", HOOK_FORMULA_IDS, h)).toBe("myth-redaction");
  });

  it("buildStoryboard changes the opening hook when the last episode used it, deterministically", () => {
    const script = "The ocean holds 1,300 million cubic kilometres of water. Most of it has never been seen. Deep trenches hide whole ecosystems. Subscribe for part two.";
    const doc = clone(pilotBlackHoleShortDocument);
    const plain = buildStoryboard(doc, script);
    const firstHook = plain.beats[0]!.hookFormula!;
    expect(firstHook).toBeDefined();
    const variation = storyboardHints([entry("prev", { hookFormula: firstHook })]);
    const varied = buildStoryboard(doc, script, { variation });
    const again = buildStoryboard(doc, script, { variation });
    expect(varied.beats[0]!.hookFormula).not.toBe(firstHook);
    expect(again.beats.map((b) => [b.hookFormula, b.overlayKind])).toEqual(varied.beats.map((b) => [b.hookFormula, b.overlayKind]));
    // No log → identical to the plain storyboard.
    expect(buildStoryboard(doc, script, { variation: storyboardHints([]) }).beats).toEqual(plain.beats);
  });
});
