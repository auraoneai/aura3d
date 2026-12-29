import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createAuraApp, effects, scene, texture } from "@aura3d/engine";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import type { AuraCustomMaterialSpec } from "../../../packages/engine/src/agent-api/nodes/types";
import { globalShaderSource, registeredPostPasses } from "../../../packages/rendering/src/index";
import { injectPortableBindings } from "../../../packages/rendering/src/WebGPUDevice";
import { FACADE_CALM, SHIFT_WALLS, facadeMaterial, facadeMean, type Textures } from "../../../examples/drift-and-deliver-port/look";
import { SPEED_STREAK_PASS, STREAKS, installSpeedStreaks } from "../../../examples/drift-and-deliver-port/speedStreaks";
import type { FacadeKind } from "../../../examples/drift-and-deliver-port/textures";
import { facadeAverage, facadeFilm } from "./facadeFilm";

const calm = { near: FACADE_CALM.near, far: FACADE_CALM.far, average: FACADE_CALM.share, desaturate: FACADE_CALM.desaturate };
const WALLS: readonly (readonly [FacadeKind, number])[] = [["brick", 0], ["apartment", 0], ["apartment", 2], ["tower", 1]];

function facadeSpec(): AuraCustomMaterialSpec {
  const pixel = () => texture.data({ width: 1, height: 1, data: new Uint8Array([200, 120, 100, 255]) });
  const tex = { facade: { "brick:0": { mean: facadeMean("brick", SHIFT_WALLS.brick[0]!), albedo: pixel(), emissive: pixel() } } } as unknown as Textures;
  const authored = facadeMaterial(tex, "brick:0", 0.6) as unknown as { readonly customMaterial?: AuraCustomMaterialSpec; readonly custom?: AuraCustomMaterialSpec };
  return authored.customMaterial ?? authored.custom ?? (authored as unknown as AuraCustomMaterialSpec);
}

describe("Gridlock Courier facades at speed (WCAG 2.3.1)", () => {
  it("the painted walls flash bare, and pass with the near-wall calm and the speed passes", () => {
    const old = facadeFilm({ kind: "brick", variant: 0, extraDecode: 1, calm: null });
    expect([old.general > 0, old.red > 0]).toEqual([true, true]);
    for (const [kind, variant] of WALLS) for (const passes of ["streaks", "both"] as const) {
      const r = facadeFilm({ kind, variant, extraDecode: 0, calm, passes });
      if (process.env.FILM_TRACE) console.log("film", kind, variant, passes, JSON.stringify(r), "walls only", JSON.stringify(facadeFilm({ kind, variant, extraDecode: 0, calm })));
      expect([kind, variant, passes, r.general, r.red]).toEqual([kind, variant, passes, 0, 0]);
    }
  }, 120_000);

  it("fades to the average colour the painter really makes", () => {
    for (const kind of Object.keys(SHIFT_WALLS) as FacadeKind[]) for (const hex of SHIFT_WALLS[kind]) {
      const painted = facadeAverage(kind, hex), used = facadeMean(kind, hex);
      for (let k = 0; k < 3; k++) expect(Math.abs(painted[k]! - used[k]!)).toBeLessThan(0.05);
    }
  }, 60_000);

  it("decodes the sRGB maps once, in both languages", () => {
    const spec = facadeSpec();
    for (const code of [spec.glsl!.fragment, spec.wgsl!.fragment]) {
      expect(code).not.toMatch(/a3dSrgbToLinear\(texture/);
      expect(code).toContain("FACADE_CALM_SHARE");
    }
  });

  const tools = ["glslangValidator", "naga"].every((tool) => spawnSync(tool, ["--version"]).status === 0);
  it.skipIf(!tools)("the facade compiles as GLSL and WGSL", () => {
    const compiled = createCustomShaderMaterial(facadeSpec(), "facade"), dir = mkdtempSync(join(tmpdir(), "facade-"));
    try {
      const pair = globalShaderSource(compiled.shaderKey)!, wgsl = compiled.sources.wgsl!, bind = (code: string) => injectPortableBindings(code, pair.portableBindings ?? []);
      for (const [name, code] of Object.entries({ "a.vert": pair.vertex, "a.frag": pair.fragment, "v.wgsl": bind(wgsl.vertex), "f.wgsl": bind(wgsl.fragment) })) {
        writeFileSync(join(dir, name), code);
        const r = spawnSync(name.endsWith("wgsl") ? "naga" : "glslangValidator", [join(dir, name)], { encoding: "utf8" });
        expect(r.status, r.stdout + r.stderr).toBe(0);
      }
    } finally {
      compiled.dispose();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the streak strength reaches the pass of a real app (it stayed 0 through app.setPassUniform)", async () => {
    const app = createAuraApp(undefined, { scene: scene().add(effects.bloom({ intensity: 0.4 })), autoStart: false });
    const find = () => registeredPostPasses().find((pass) => pass.id.includes(SPEED_STREAK_PASS)) as unknown as { uniforms(frame: object): Record<string, ArrayLike<number>> } | undefined;
    try {
      await app.ready().catch(() => undefined);
      const streaks = installSpeedStreaks(app as never, false);
      await expect.poll(() => find() !== undefined).toBe(true);
      streaks.update({ eye: [0, 3.4, -9], look: [0, 1, 9], fovDeg: 62, aspect: 1.78, car: { x: 0, z: 0, heading: 0, speed: 30 } });
      await expect.poll(() => find()!.uniforms({}).u_travel![3]).toBeCloseTo(STREAKS.mix, 5);
      streaks.dispose();
    } finally {
      app.dispose?.();
    }
  }, 60_000);
});
