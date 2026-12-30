import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { globalShaderSource } from "../../../packages/rendering/src";
import { injectPortableBindings } from "../../../packages/rendering/src/WebGPUDevice";
import { boostWarpSpec, lunarDustSpec, planetRingSpec, regolithSpec, ringCalmFor, trackSpec } from "../../../apps/showcase-strange-orbit-port/src/materials";

const has = (tool: string): boolean => spawnSync(tool, ["--version"]).status === 0;

describe("the planet ring on a phone", () => {
  it("evens out the fine stripes in portrait only, alike in both shader languages", () => {
    expect([16 / 9, 4 / 3, 1].map(ringCalmFor)).toEqual([0, 0, 0]);
    const calm = ringCalmFor(390 / 844), { glsl, wgsl, uniforms } = planetRingSpec([-880, 70, 120], 260, 330, 530);
    expect(uniforms!.ringCalm).toEqual({ type: "f32", value: 0 });
    for (const [source, name] of [[glsl!.fragment, "ringCalm"], [wgsl!.fragment, "aura.u_ringCalm"]] as const) expect(source!.split(`, 0.5, ${name})`)).toHaveLength(3);
    // Light of the ring (tone times cover) over dark sky at the crest and in the trough of a stripe.
    const light = (band: number): number => { const b = band + (0.5 - band) * calm, cover = (0.55 + 0.45 * b) * 0.88; return 0.12 + (0.85 * (0.62 + 0.46 * b) * 1.26 - 0.12) * cover; };
    const wide = (0.12 + (0.85 * 1.08 * 1.26 - 0.12) * 0.88) - (0.12 + (0.85 * 0.62 * 1.26 - 0.12) * 0.55 * 0.88);
    expect((light(1) - light(0)) / wide).toBeLessThan(0.35);
    expect(light(1) - light(0)).toBeGreaterThan(0.1);
  });
});

describe.skipIf(!has("glslangValidator") || !has("naga"))("Craterline's changed programs", () => {
  for (const [name, spec] of [["regolith", regolithSpec(1)], ["speed-lines", boostWarpSpec()], ["dust", lunarDustSpec()], ["planet-ring", planetRingSpec([-880, 70, 120], 260, 330, 530)], ["road", trackSpec("gouache")], ["road-original", trackSpec("original")]] as const) {
    it(name + " compiles as GLSL and as WGSL", () => {
      const material = createCustomShaderMaterial(spec, "so-live-" + name), dir = mkdtempSync(join(tmpdir(), "so-wgsl-"));
      try {
        const run = (tool: string, files: Record<string, string>, together: boolean): void => {
          const paths = Object.entries(files).map(([file, source]) => { const path = join(dir, file); writeFileSync(path, source); return path; });
          for (const args of together ? [paths] : paths.map((path) => [path])) {
            const r = spawnSync(tool, args, { encoding: "utf8" });
            expect(r.status, r.stdout + r.stderr).toBe(0);
          }
        };
        const pair = globalShaderSource(material.shaderKey)!, { glsl, wgsl } = material.sources;
        run("glslangValidator", { "p.vert": glsl.vertex, "p.frag": glsl.fragment }, true);
        run("naga", { "v.wgsl": injectPortableBindings(wgsl!.vertex, pair.portableBindings ?? []), "f.wgsl": injectPortableBindings(wgsl!.fragment, pair.portableBindings ?? []) }, false);
      } finally { material.dispose(); rmSync(dir, { recursive: true, force: true }); }
    });
  }
});
