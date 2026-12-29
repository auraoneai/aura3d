import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { globalShaderSource } from "../../../packages/rendering/src";
import { injectPortableBindings } from "../../../packages/rendering/src/WebGPUDevice";
import { boostWarpSpec, lunarDustSpec, regolithSpec, trackSpec } from "../../../apps/showcase-strange-orbit-port/src/materials";

const has = (tool: string): boolean => spawnSync(tool, ["--version"]).status === 0;

describe.skipIf(!has("glslangValidator") || !has("naga"))("Craterline's changed programs", () => {
  for (const [name, spec] of [["regolith", regolithSpec(1)], ["speed-lines", boostWarpSpec()], ["dust", lunarDustSpec()], ["road", trackSpec("gouache")], ["road-original", trackSpec("original")]] as const) {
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
