import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { volumeFragmentGlsl } from "../../../packages/rendering/src/VolumeRenderer";
import { volumeFragmentWgsl } from "../../../packages/rendering/src/webgpu/ScalarVolumePass";
import { resolveSkinOptics, skinTransmittance } from "../../../packages/rendering/src/materials/CharacterSurface";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { texture } from "../../../packages/engine/src/agent-api/nodes/texture";
import { velocityMaterial } from "../../../packages/engine/src/agent-api/nodes/material.velocity";
import { classicToonMaterial, usesClassicToonOptions } from "../../../packages/engine/src/agent-api/nodes/material.classic";
import { tsl } from "../../../packages/engine/src/agent-api/nodes/tsl/index";

describe("R187-089 through 092", () => {
  it("transmits more red through a thin ear than the adjacent thick skin", () => {
    const skin = resolveSkinOptics({ thicknessMm: 4 });
    const ear = skinTransmittance(skin, 0.1);
    expect(ear[0]).toBeGreaterThan(skinTransmittance(skin)[0]);
    expect(ear[0]).toBeGreaterThan(ear[2]);
  });
  it("rejects foreground refraction and retains submerged detail", () => {
    const node = tsl.waterRefraction({ sceneColor: "color", linearDepth: "depth", uv: tsl.uv(),
      offset: tsl.vec2(0.5, 0), waterDepth: 2 });
    const evaluate = (depth: number) => tsl.evaluate(node, { uv: [0.25, 0.5],
      textures: (name, uv) => name === "depth" ? [uv[0]! > 0.5 ? depth : 6, 0, 0, 1] : [uv[0]!, 0, 0, 1] });
    expect(evaluate(1).value).toEqual([0.25, 0, 0]);
    expect(evaluate(4).value).toEqual([0.75, 0, 0]);
  });
  it.each(["stipple", "crosshatch", "outline", "shaded"] as const)("filters %s on both devices", style => {
    expect(usesClassicToonOptions({ style })).toBe(true);
    const { custom } = classicToonMaterial({ style, alphaTest: 0.5 });
    for (const stage of [custom!.glsl!, custom!.wgsl!]) {
      expect(stage.fragment).toContain("fwidth(");
      if (style === "stipple" || style === "crosshatch") expect(stage.fragment).toContain("u_clInkSpacing");
    }
  });
  it("keeps raw motion, caps only by request and resets missing or cut history", () => {
    const previousMvp = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -0.6, 0, 0, 1];
    const raw = velocityMaterial({ previousMvp });
    expect(raw.custom!.uniforms).toMatchObject({ velocityCap: { value: 0 }, cameraCut: { value: 0 } });
    expect(velocityMaterial({ mode: "capped", previousMvp }).custom!.uniforms).toMatchObject({ velocityCap: { value: 0.25 } });
    for (const options of [{}, { previousMvp, cameraCut: true }]) {
      expect(velocityMaterial(options).custom!.uniforms).toMatchObject({ cameraCut: { value: 1 } });
    }
    expect(() => velocityMaterial({ previousMvp: [1] })).toThrow(/16/);
  });
  it.runIf(spawnSync("glslangValidator", ["--version"]).status === 0)("validates styled and deformed material GLSL", () => {
    const positions = texture.data({ width: 1, height: 1, format: "rgba32f", data: new Float32Array([0, 0, 0, 1]) });
    try {
      const specs = [
        velocityMaterial(),
        velocityMaterial({ deformation: { current: positions, previous: positions } }),
        ...(["crosshatch", "stipple", "shaded", "outline"] as const).map(style => classicToonMaterial({ style, alphaTest: 0.5 }))
      ];
      for (const spec of specs) {
        const material = createCustomShaderMaterial(spec.custom!);
        try {
          for (const key of ["vertex", "fragment"] as const) {
            const result = spawnSync("glslangValidator", ["--stdin", "-S", key === "vertex" ? "vert" : "frag"],
              { encoding: "utf8", input: material.sources.glsl![key] });
            expect(result.status, result.stdout + result.stderr).toBe(0);
          }
        } finally { material.dispose(); }
      }
    } finally { positions.dispose(); }
  });
  for (const compile of [volumeFragmentGlsl, volumeFragmentWgsl]) {
    it(`${compile.name} selects a source scalar before transfer and respects exit controls`, () => {
      const peak = compile(undefined, { type: "mip", earlyExitValue: 2 });
      expect(peak).toContain("fieldValue <= peakScalar");
      expect(peak).toContain("fieldValue >= 2.0");
      expect(peak).not.toContain("result.a >= 0.995");
      const iso = compile(undefined, { type: "isosurface", threshold: -0.35 });
      expect(iso).toContain("if (fieldValue < -0.35) { continue; }");
      expect(iso).toMatch(/hit = t;\s*break;/);
      expect(compile(undefined, { type: "composite", earlyExitAlpha: 0.7 })).toContain("result.a >= 0.7");
      expect(() => compile(undefined, { type: "isosurface", threshold: NaN })).toThrow(/finite/);
    });
  }
  it.runIf(spawnSync("glslangValidator", ["--version"]).status === 0)("compiles both projection modes", () => {
    for (const program of [{ type: "mip" }, { type: "isosurface", threshold: 0.6 }] as const) {
      const result = spawnSync("glslangValidator", ["--stdin", "-S", "frag"], { encoding: "utf8", input: volumeFragmentGlsl(undefined, program) });
      expect(result.status, result.stdout + result.stderr).toBe(0);
    }
  });
});
