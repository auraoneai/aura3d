import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { EpisodeDocument } from "../src/episode-document";
import { pilotBlackHoleShortDocument } from "../src/examples/pilot-black-hole-short";
import { applyControlOverrides, assertControlInvariants, ControlInvariantError, lockedControlFields, planControlTake } from "../src/look-control";
import { applyStylePack, loadStylePacks, type LookRecipe } from "../src/style-pack";
import { buildLookCompare } from "../scripts/render-control";
import { resolveLookRecipe } from "../scripts/lib/look-recipes";

const base: EpisodeDocument = {
  ...pilotBlackHoleShortDocument,
  set: {
    ...pilotBlackHoleShortDocument.set,
    enhancement641: { ...pilotBlackHoleShortDocument.set.enhancement641!, lookPostPass: "kodak-2383", vsmShadows: true, seed: 77 },
    pieces: [
      { id: "floor", geometry: "cube", position: [0, 0, 0], scale: [1, 1, 1], baseColor: [1, 1, 1, 1], materialFamily: "wetPavement" },
      { id: "post", geometry: "cylinder", position: [1, 0, 0], scale: [1, 1, 1], baseColor: [1, 1, 1, 1], materialFamily: "brushedMetal" }
    ]
  },
  lookRecipeId: "x"
};

const recipe = (overrides: LookRecipe["control"]["overrides"]): Pick<LookRecipe, "id" | "control"> => ({ id: "x", control: { description: "d", overrides } });

describe("applyControlOverrides (LR-WP-3)", () => {
  it("lookPostPass swap changes only the post pass", () => {
    const out = applyControlOverrides(base, recipe({ lookPostPass: "none" }));
    expect(out.set.enhancement641?.lookPostPass).toBe("none");
    expect({ ...out, set: { ...out.set, enhancement641: { ...out.set.enhancement641!, lookPostPass: "kodak-2383" } } }).toEqual(base);
    expect(base.set.enhancement641?.lookPostPass).toBe("kodak-2383");
  });

  it("filmStock: null removes a film-stock pass; npr: null leaves it", () => {
    expect(applyControlOverrides(base, recipe({ filmStock: null })).set.enhancement641?.lookPostPass).toBe("none");
    const plan = planControlTake(base, recipe({ npr: null }));
    expect(plan.doc).toEqual(base);
    expect(plan.notes.join(" ")).toMatch(/not an NPR pass/);
  });

  it("materialFamily swaps pieces and records the builder remap", () => {
    const out = applyControlOverrides(base, recipe({ materialFamily: { wetPavement: "standard" } }));
    expect(out.set.pieces.map((p) => p.materialFamily)).toEqual(["standard", "brushedMetal"]);
    expect(out.set.enhancement641?.materialFamilyRemap).toEqual({ wetPavement: "standard" });
  });

  it("shadows: null turns real and virtual shadow maps off", () => {
    const out = applyControlOverrides(base, recipe({ shadows: null }));
    expect(out.set.realShadows).toBe(false);
    expect(out.set.enhancement641?.vsmShadows).toBe(false);
  });

  it("motionBlur: null is a render setting, the document is unchanged", () => {
    const plan = planControlTake(base, recipe({ motionBlur: null }));
    expect(plan.doc).toEqual(base);
    expect(plan.render.disableMotionBlur).toBe(true);
  });

  it("locks seed, camera rails, lens, lights, blocking and duration", () => {
    const locked = lockedControlFields(base);
    expect(Object.keys(locked)).toEqual(expect.arrayContaining(["seed", "camera rails", "lens", "lights", "blocking", "duration"]));
    const mutations: [string, EpisodeDocument][] = [
      ["seed", { ...base, set: { ...base.set, enhancement641: { ...base.set.enhancement641!, seed: 1 } } }],
      ["camera rails", { ...base, shots: base.shots.map((s, i) => (i === 0 ? { ...s, cameraSubject: [9, 9, 9] as const } : s)) }],
      ["lens", { ...base, shots: base.shots.map((s, i) => (i === 0 ? { ...s, cameraRail: { from: [0, 0, 0] as const, to: [0, 0, 1] as const, fovFrom: 20 } } : s)) }],
      ["lights", { ...base, set: { ...base.set, studioLightingScale: base.set.studioLightingScale + 1 } }],
      ["blocking", { ...base, blocking: [{ characterId: "c", shots: [] } as unknown as EpisodeDocument["blocking"][number]] }],
      ["duration", { ...base, duration: base.duration + 1 }]
    ];
    for (const [field, mutated] of mutations) {
      expect(() => assertControlInvariants(base, mutated), field).toThrow(ControlInvariantError);
    }
  });

  it("every style pack recipe removes something from an episode in its own style", () => {
    for (const pack of loadStylePacks()) {
      const plan = planControlTake(applyStylePack(base, pack), pack.recipe);
      expect(plan.changes.length, `${pack.id}: ${plan.notes.join("; ")}`).toBeGreaterThan(0);
    }
  });

  it("resolves standalone recipes (virtual-shadow-soft-contact controls shadows)", () => {
    const hit = resolveLookRecipe("virtual-shadow-soft-contact");
    expect(hit.source).toBe("standalone");
    expect(hit.recipe.control.overrides).toEqual({ shadows: null });
    expect(() => resolveLookRecipe("no-such-recipe")).toThrow(/unknown look recipe/);
  });
});

describe("compare.json (LR-WP-3)", () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  const writeTake = (root: string, over: Record<string, unknown> = {}): void => {
    mkdirSync(join(root, "frames"), { recursive: true });
    writeFileSync(join(root, "plate-manifest.json"), JSON.stringify({ aspect: "16:9", fps: 30, frameCount: 60, width: 1920, height: 1080, backend: "webgpu", realGpuVerified: true, stills: { first: "frames/first.png", final: "frames/final.png" }, ...over }));
    writeFileSync(join(root, "render-live-summary.json"), JSON.stringify({ ready: { lookPostPass: "kodak-2383", renderHost: "aura-app" }, dHashMaxHamming: 9, determinism: { pass: true } }));
  };

  it("pairs both takes' stills with telemetry and compare_takes inputs", () => {
    dir = mkdtempSync(join(tmpdir(), "look-compare-"));
    writeTake(join(dir, "scene"));
    writeTake(join(dir, "scene-control"));
    const plan = planControlTake(base, recipe({ lookPostPass: "none" }));
    const cmp = buildLookCompare(join(dir, "scene"), join(dir, "scene-control"), recipe({ lookPostPass: "none" }), plan);
    expect(cmp.matched).toBe(true);
    expect(cmp.pairs.map((p) => p.still)).toEqual(["first", "final"]);
    expect(cmp.pairs[0]!.compareTakes.takes.map((t) => t.name)).toEqual(["look", "control"]);
    expect(cmp.takes.look[0]!.lookPostPass).toBe("kodak-2383");
    expect(cmp.judgePrompt).toMatch(/what does the look add, and does it survive motion/i);
  });

  it("flags unmatched frame counts", () => {
    dir = mkdtempSync(join(tmpdir(), "look-compare-"));
    writeTake(join(dir, "scene"));
    writeTake(join(dir, "scene-control"), { frameCount: 59 });
    const cmp = buildLookCompare(join(dir, "scene"), join(dir, "scene-control"), recipe({ lookPostPass: "none" }), { changes: [], notes: [] });
    expect(cmp.matched).toBe(false);
    expect(cmp.mismatches.join(" ")).toMatch(/frameCount 60 \(look\) vs 59/);
  });
});
