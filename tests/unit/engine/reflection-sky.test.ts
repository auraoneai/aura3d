import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { rippleMaterial, skyDomeMaterial, texture } from "../../../packages/engine/src/public/index.js";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial.js";
import { globalShaderSource } from "../../../packages/rendering/src/index.js";
import { createNativeShaderSources } from "../../../packages/rendering/src/WebGPUDevice.js";
import { checkWgslTwin } from "../apps/wgslTwinChecks.js";

const sky = { sunDirection: [-1, 1, 0], horizon: [1, 0.5, 0.6], zenith: [0.1, 0.2, 0.3], sunRadiance: [5, 2, 1], sunPower: 400 } as const;
const waves = {
  ...sky, color: [0.1, 0.2, 0.3], waveX: [1, -2, 0.15], waveZ: [0.2, 0.4, 0.05],
  scroll: [-0.1, 0.2], strength: 0.6, scale: 0.2, detail: 4
} as const;

describe("procedural sky and reflection materials", () => {
  it("independently controls sky and surface shading", () => {
    const noiseMap = texture.data({ width: 2, height: 2, data: new Uint8Array(16) });
    try {
      const surface = rippleMaterial({ ...waves, noiseMap, reflectance: 0.3, fresnelPower: 5 });
      expect(surface.custom?.uniforms).toMatchObject({
        reflectance: { value: 0.3 }, fresnelPower: { value: 5 }, noiseScale: { value: 0.2 },
        waveX: { value: [1, -2, 0.15] }, waterTime: { value: 0 }, noiseScroll: { value: [-0.1, 0.2] }
      });
      const dome = skyDomeMaterial({ ...sky, falloff: 0.7 });
      expect(dome.custom).toMatchObject({ side: "back", depthWrite: false, uniforms: { falloff: { value: 0.7 } } });
      expect(dome.custom?.uniforms).not.toHaveProperty("waterTime");
      expect(() => rippleMaterial({ ...waves, noiseMap, reflectance: 2 })).toThrow(/reflectance/);
      expect(() => skyDomeMaterial({ ...sky, sunDirection: [0, 0, 0] })).toThrow(/sunDirection/);
      expect(() => skyDomeMaterial({ ...sky, sunPower: Infinity })).toThrow();
    } finally { noiseMap.dispose(); }
  });

  it.each(["ripples", "dome"])("binds and compiles the %s shader pair", name => {
    const noiseMap = texture.data({ width: 2, height: 2, data: new Uint8Array(16) });
    const folder = mkdtempSync(join(tmpdir(), "reflection-test-"));
    try {
      const spec = (name === "ripples" ? rippleMaterial({ ...waves, noiseMap }) : skyDomeMaterial(sky)).custom!;
      checkWgslTwin(name, spec, false);
      const shader = createCustomShaderMaterial(spec);
      try {
        const pair = globalShaderSource(shader.shaderKey)!;
        const native = createNativeShaderSources({ ...pair, label: name });
        expect(native.fragment).toContain("aura.u_sunRadiance");
        if (spawnSync("glslangValidator", ["--version"]).status === 0) {
          const vertex = join(folder, "material.vert"), fragment = join(folder, "material.frag");
          writeFileSync(vertex, pair.vertex);
          writeFileSync(fragment, pair.fragment);
          const result = spawnSync("glslangValidator", ["-l", vertex, fragment], { encoding: "utf8" });
          expect(result.status, result.stdout + result.stderr).toBe(0);
        }
        if (spawnSync("naga", ["--version"]).status === 0) {
          for (const source of [native.vertex, native.fragment]) {
            writeFileSync(join(folder, "material.wgsl"), source);
            const result = spawnSync("naga", ["material.wgsl"], { cwd: folder, encoding: "utf8" });
            expect(result.status, result.stdout + result.stderr).toBe(0);
          }
        }
      } finally { shader.dispose(); }
    } finally { noiseMap.dispose(); rmSync(folder, { recursive: true, force: true }); }
  });
});
