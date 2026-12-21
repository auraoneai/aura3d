import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildLookControlCompare, controlledApply, controlLookFile, runLookControl } from "../../../packages/aura3d-cli/src/look/control";
import { findLookRecipe, loadLookRecipes } from "../../../packages/aura3d-cli/src/look/recipe";

const catalog = loadLookRecipes();
const recipe = (id: string) => findLookRecipe(catalog.recipes, id)!.recipe;

describe("aura3d look control (LR-WP-3)", () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it("controlledApply removes or swaps only the overridden keys", () => {
    expect(controlledApply({ lookPreset: "a", filmStock: "b" }, { filmStock: null }).apply).toEqual({ lookPreset: "a" });
    expect(controlledApply({ lookPostPass: "kodak-2383", setTemplateId: "studio" }, { lookPostPass: "none" }).apply).toEqual({ lookPostPass: "none", setTemplateId: "studio" });
    expect(controlledApply({ lookPreset: "a" }, { shadows: null })).toEqual({ apply: { lookPreset: "a" }, extra: { shadows: null } });
  });

  it("every standalone recipe yields a control look file that differs from the look", () => {
    for (const { recipe: r } of catalog.recipes) {
      const file = controlLookFile(undefined, r);
      expect(file.recipeId, r.id).toBe(r.id);
      expect((file as { control?: { overrides?: unknown } }).control?.overrides, r.id).toEqual(r.control.overrides);
    }
    expect(catalog.errors).toEqual([]);
  });

  it("pairs look and control PNGs by shot and flags missing ones", () => {
    dir = mkdtempSync(join(tmpdir(), "look-control-"));
    const take = join(dir, "1");
    mkdirSync(join(take, "control"), { recursive: true });
    for (const f of ["opening.png", "mid.png"]) writeFileSync(join(take, f), "x");
    writeFileSync(join(take, "control", "opening.png"), "x");
    const cmp = buildLookControlCompare(take, join(take, "control"), recipe("virtual-shadow-soft-contact"));
    expect(cmp.pairs.map((p) => p.shot)).toEqual(["opening"]);
    expect(cmp.matched).toBe(false);
    expect(cmp.mismatches).toEqual(["mid.png: no control capture"]);
    expect(cmp.judgePrompt).toMatch(/survive motion/);
  });

  it("captures with the controlled aura.look.json, restores it, and writes compare.json", async () => {
    dir = mkdtempSync(join(tmpdir(), "look-control-"));
    const take = join(dir, "dist", "lookdev", "1");
    mkdirSync(take, { recursive: true });
    writeFileSync(join(take, "opening.png"), "x");
    writeFileSync(join(dir, "aura.look.json"), JSON.stringify({ schema: "aura3d.look-apply/1.0", recipeId: "old", apply: {} }));
    let seenDuringCapture: unknown;
    const out: string[] = [];
    const io = { cwd: dir, stdout: (s: string) => out.push(s), stderr: () => undefined };
    const code = await runLookControl(["--recipe", "virtual-shadow-soft-contact", "--remote-cmd", "fake-runner"], io as never, {
      exec: (_cmd, args) => {
        seenDuringCapture = JSON.parse(readFileSync(join(dir!, "aura.look.json"), "utf8"));
        const outDir = args[args.length - 1]!;
        writeFileSync(join(outDir, "opening.png"), "z");
        return { status: 0, stdout: "", stderr: "" };
      }
    });
    expect(code).toBe(0);
    expect((seenDuringCapture as { control?: { recipeId?: string } }).control?.recipeId).toBe("virtual-shadow-soft-contact");
    expect(JSON.parse(readFileSync(join(dir, "aura.look.json"), "utf8")).recipeId).toBe("old");
    expect(existsSync(join(take, "compare.json"))).toBe(true);
    expect(JSON.parse(readFileSync(join(take, "compare.json"), "utf8")).pairs).toHaveLength(1);
  });
});
