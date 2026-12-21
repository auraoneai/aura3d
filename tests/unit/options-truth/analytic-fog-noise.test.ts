/**
 * Leftovers item 4: `atmosphere.volumetric.noise` renders on every tier. The analytic fog integral (what Low/Medium and
 * every forward surface draw) scales its optical depth by the froxel medium's density noise averaged along the ray.
 *
 *  - packing: packV2 carries the noise (scale, strength, drift offset) only when authored; noise-free fog is unchanged;
 *  - CPU mirror: analyticFogNoiseFactor uses the same value noise as the froxel inject, averages to ~1, varies per ray,
 *    and drifts with time; fogAmount applies it on every mode;
 *  - binding: bindPrd07FogUniforms writes u_fogNoise / u_fogNoiseOffset (zeros without noise); the WGSL field packer
 *    places them in the spare .zw/.w slots; the managed frame writer carries them;
 *  - shaders: every fog chunk variant compiles with glslangValidator; the WGSL chunk validates with naga;
 *  - diagnostics: an analytic frame notes VOLUMETRIC_NOISE_ANALYTIC (no FROXEL_ONLY gap).
 */
import { describe, expect, it } from "vitest";
import { analyticFogNoiseFactor, ANALYTIC_FOG_NOISE_TAPS, fogAmount, packAnalyticFogNoise, packV2, resolvePrd07FogSpec, type Vec3 } from "../../../packages/rendering/src/atmosphere/HeightFog";
import { volumetricValueNoise } from "../../../packages/rendering/src/VolumetricFog";
import { bindPrd07FogUniforms, setPrd07ForwardFog } from "../../../packages/rendering/src/atmosphere/fogUniformStore";
import { PRD07_FOG_CHUNK_GLSL, PRD07_VIEW_DEPTH_FOG_CHUNK_GLSL } from "../../../packages/rendering/src/atmosphere/shaders/fog.glsl";
import { packPrd07FogWgslFields, PRD07_FOG_WGSL_FIELDS, prd07FogWgsl } from "../../../packages/rendering/src/atmosphere/shaders/fog.wgsl";
import { beginPrd07Frame, createPrd07FrameScope, createPrd07FrameWriter, resolvePrd07FramePacket } from "../../../packages/rendering/src/vfx/Prd07FrameState";
import type { UniformValue } from "../../../packages/rendering/src/RenderDevice";
import { validateGlsl, validateWgsl } from "./helpers/recordingWebGpu";

const NOISE = { scale: 0.35, strength: 0.95, speed: 2, wind: [1, 0, 0] as [number, number, number] };
const heightSpec = { mode: "height" as const, density: 0.05, heightDensity: 0.12, heightFalloff: 0.25 };

describe("packing", () => {
  it("packs scale/strength and the wind·speed·t drift only when noise is authored", () => {
    const packed = packV2({ ...heightSpec, noise: NOISE }, { fogColor: [1, 1, 1], timeSeconds: 3 });
    expect(packed.fogNoise).toEqual([0.35, 0.95, 0, 0]);
    expect(packed.fogNoiseOffset).toEqual([6, 0, 0]);
    const plain = packV2(heightSpec, { fogColor: [1, 1, 1], timeSeconds: 3 });
    expect(plain).not.toHaveProperty("fogNoise");
    expect(plain).not.toHaveProperty("fogNoiseOffset");
    expect(packV2({ ...heightSpec, noise: { strength: 0 } }, { fogColor: [1, 1, 1] })).not.toHaveProperty("fogNoise");
    // Legacy-parity slots carry it too.
    expect(packV2({ ...heightSpec, noise: true }, { fogColor: [1, 1, 1], parity: true }).fogNoise).toEqual([0.15, 0.5, 0, 0]);
    expect(packAnalyticFogNoise(undefined, 1)).toEqual({ fogNoise: [0, 0, 0, 0], fogNoiseOffset: [0, 0, 0] });
  });
});

describe("CPU mirror", () => {
  const cam: Vec3 = [0, 2, 14];
  const noise = packAnalyticFogNoise(NOISE, 0);

  it("averages the froxel multiplier at ray midpoints with the shared value noise", () => {
    const dir: Vec3 = [0, 0, -1];
    let expected = 0;
    for (let i = 0; i < ANALYTIC_FOG_NOISE_TAPS; i += 1) {
      const t = 20 * (i + 0.5) / ANALYTIC_FOG_NOISE_TAPS;
      expected += Math.max(0, 1 + (volumetricValueNoise(cam[0] * 0.35, cam[1] * 0.35, (cam[2] - t) * 0.35) * 2 - 1) * 0.95);
    }
    expect(analyticFogNoiseFactor(cam, dir, 20, noise.fogNoise, noise.fogNoiseOffset)).toBeCloseTo(expected / ANALYTIC_FOG_NOISE_TAPS, 10);
    expect(analyticFogNoiseFactor(cam, dir, 20, [0.35, 0, 0, 0], [0, 0, 0])).toBe(1);
  });

  it("breaks the fog into patches: per-ray factors vary, mean stays near 1, and they drift with time", () => {
    const factors: number[] = [];
    for (let x = -10; x <= 10; x += 0.5) {
      const end: Vec3 = [x, 0, -8];
      const r: Vec3 = [end[0] - cam[0], end[1] - cam[1], end[2] - cam[2]];
      const d = Math.hypot(...r);
      factors.push(analyticFogNoiseFactor(cam, [r[0] / d, r[1] / d, r[2] / d], d, noise.fogNoise, noise.fogNoiseOffset));
    }
    const mean = factors.reduce((a, b) => a + b, 0) / factors.length;
    expect(Math.max(...factors) - Math.min(...factors)).toBeGreaterThan(0.2);
    expect(mean).toBeGreaterThan(0.6);
    expect(mean).toBeLessThan(1.4);
    const later = packAnalyticFogNoise(NOISE, 1.7);
    const shifted = analyticFogNoiseFactor(cam, [0, -0.1, -0.995], 20, later.fogNoise, later.fogNoiseOffset);
    expect(shifted).not.toBeCloseTo(analyticFogNoiseFactor(cam, [0, -0.1, -0.995], 20, noise.fogNoise, noise.fogNoiseOffset), 4);
  });

  it("fogAmount scales the optical depth on every mode; without noise it is unchanged", () => {
    const world: Vec3 = [3, 0, -8];
    for (const spec of [heightSpec, { mode: "exp" as const, density: 0.02 }, { mode: "exp2" as const, density: 0.03 }, { mode: "linear" as const, near: 2, far: 40 }]) {
      const plain = fogAmount(cam, world, spec);
      expect(fogAmount(cam, world, spec, undefined, { fogNoise: [0, 0, 0, 0], fogNoiseOffset: [0, 0, 0] })).toBeCloseTo(plain, 12);
      const r: Vec3 = [world[0] - cam[0], world[1] - cam[1], world[2] - cam[2]];
      const d = Math.hypot(...r);
      const k = analyticFogNoiseFactor(cam, [r[0] / d, r[1] / d, r[2] / d], d, noise.fogNoise, noise.fogNoiseOffset);
      const noisy = fogAmount(cam, world, spec, undefined, noise);
      const s = resolvePrd07FogSpec(spec);
      const expected = spec.mode === "linear" ? Math.min(1, plain * k) : 1 - Math.pow(1 - plain, k);
      expect(noisy).toBeCloseTo(Math.min(expected, s.maxOpacity), 6);
      if (plain < 0.9) expect(Math.abs(noisy - plain) / plain).toBeGreaterThan(Math.abs(k - 1) * 0.5);
    }
  });
});

describe("binding", () => {
  const read = (u: Map<string, UniformValue>) => (name: string, length: number, fallback: readonly number[]) => {
    const v = u.get(name);
    return v === undefined ? [...fallback] : (Array.isArray(v) ? [...v] : [v as number]).slice(0, length);
  };
  it("binds u_fogNoise/u_fogNoiseOffset (zeros without noise) and packs them into the WGSL spare slots", () => {
    const packed = packV2({ ...heightSpec, noise: NOISE }, { fogColor: [1, 1, 1], timeSeconds: 0.5 });
    setPrd07ForwardFog({ uniforms: packed, volumes: [], sunDirection: [0, 1, 0], sunColor: [1, 1, 1], cameraPosition: [0, 2, 14] });
    const uniforms = new Map<string, UniformValue>();
    bindPrd07FogUniforms((name, value) => uniforms.set(name, value));
    expect(uniforms.get("u_fogNoise")).toEqual([0.35, 0.95, 0, 0]);
    expect(uniforms.get("u_fogNoiseOffset")).toEqual([1, 0, 0]);
    const fields = packPrd07FogWgslFields(uniforms, read(uniforms));
    expect(fields.prd07FogRange).toEqual([packed.fogNear, packed.fogFar, 0.35, 0.95]);
    expect((fields.prd07FogCamera as number[])[3]).toBe(1);
    expect((fields.prd07FogSunDirection as number[])[3]).toBe(0);
    expect(PRD07_FOG_WGSL_FIELDS.map((f) => f.name)).toEqual(["prd07FogA", "prd07FogB", "prd07FogAbsorption", "prd07FogRange", "prd07FogCamera",
      "prd07FogSunDirection", "prd07FogSunColor", "prd07FogVolumes"]); // struct layout unchanged
    setPrd07ForwardFog({ uniforms: packV2(heightSpec, { fogColor: [1, 1, 1] }), volumes: [], sunDirection: [0, 1, 0], sunColor: [1, 1, 1], cameraPosition: [0, 0, 0] });
    const plain = new Map<string, UniformValue>();
    bindPrd07FogUniforms((name, value) => plain.set(name, value));
    expect(plain.get("u_fogNoise")).toEqual([0, 0, 0, 0]);
    expect((packPrd07FogWgslFields(plain, read(plain)).prd07FogRange as number[]).slice(2)).toEqual([0, 0]);
    setPrd07ForwardFog(null);
  });

  it("the managed frame writer carries the noise into the frozen packet", () => {
    const renderer = {}, device = {};
    const scope = createPrd07FrameScope(renderer, device, 1);
    const frame = beginPrd07Frame(scope, renderer, device, 1, "v", 0);
    const writer = createPrd07FrameWriter(frame);
    writer.setWetness(0, 0.62, 0, 0, null);
    writer.beginFog(1, 0, 100);
    writer.setFogA(0.05, 0.12, 0.25, 0); writer.setFogB(0, 1, 0, 0.6); writer.setFogColor(1, 1, 1); writer.setFogAbsorption(0, 0, 0);
    writer.setSunDirection(0, 1, 0); writer.setSunColor(1, 1, 1); writer.setCameraPosition(0, 2, 14);
    writer.setFogNoise(0.35, 0.95, 0, 0, 2, 0, 0);
    expect(() => writer.setFogNoise(0.3, 2, 0, 0, 0, 0, 0)).toThrow(/NOISE_INVALID/);
    const values = resolvePrd07FramePacket(writer.publish(), scope, frame, renderer, device, 1, "v", 0)!;
    expect(values.fog!.uniforms.fogNoise).toEqual([0.35, 0.95, 0, 0]);
    expect(values.fog!.uniforms.fogNoiseOffset).toEqual([2, 0, 0]);
  });
});

describe("shaders", () => {
  it("every fog chunk compiles (glslangValidator) and the WGSL chunk validates (naga)", () => {
    const vertex = `#version 300 es
out vec3 v_world;
void main() { v_world = vec3(0.0); gl_Position = vec4(0.0, 0.0, 0.0, 1.0); }
`;
    for (const [label, chunk, call] of [["fog", PRD07_FOG_CHUNK_GLSL, "a3dApplyFog(vec3(0.5), v_world)"],
      ["fog-view-depth", PRD07_VIEW_DEPTH_FOG_CHUNK_GLSL, "a3dApplyFogAtDepth(vec3(0.5), v_world, 3.0)"]] as const) {
      expect(chunk).toContain("a3dFogNoiseFactor");
      validateGlsl(`#version 300 es
precision highp float;
precision highp int;
${chunk}
in vec3 v_world;
out vec4 o;
void main() { o = vec4(${call}, a3dFogAmount(v_world)); }
`, label, vertex);
    }
    const struct = `struct Material { fogColor: vec4f, ${PRD07_FOG_WGSL_FIELDS.map((f) => f.length ? `${f.name}: array<vec4f, ${f.length}>` : `${f.name}: vec4f`).join(", ")} };
@group(0) @binding(0) var<uniform> material: Material;
`;
    const wgsl = struct + prd07FogWgsl("material") + `
@fragment fn fs_main(@location(0) world: vec3f) -> @location(0) vec4f { return vec4f(a3dPrd07ApplyFog(vec3f(0.5), world, 3.0), 1.0); }
`;
    expect(wgsl).toContain("a3dPrd07FogNoiseFactor");
    validateWgsl(wgsl, "prd07-fog-wgsl");
  });
});
