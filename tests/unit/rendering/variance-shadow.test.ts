import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { PerspectiveCamera, identityMat4 } from "@aura3d/scene";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { resolveVarianceShadow } from "../../../packages/engine/src/agent-api/compiler/varianceShadow";
import "../../../packages/rendering/src/lanes/prd01";
import "../../../packages/rendering/src/lanes/prd02";
import { QUALITY_TIERS } from "../../../packages/rendering/src/contracts/quality";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { toHalfFloat, fromHalfFloat } from "../../../packages/rendering/src/textures/TextureFormatInfo";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { Prd02ShadowSystem } from "../../../packages/rendering/src/shadows/ShadowSystem";
import { DEFAULT_VARIANCE_SETTINGS, sunVarianceSettings, varianceKernel, VarianceShadowPass, varianceShader } from "../../../packages/rendering/src/shadows/VarianceShadow";
import { generateProgramImpl } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import { prd02BridgeShadowFilterKernel } from "../../../packages/rendering/src/shadows/Prd02ShadowBridge";

const flags = resolveQrFlags({ options: { A3D_QR_LIGHTING: true, A3D_QR_CORE: true } });
const variance = DEFAULT_VARIANCE_SETTINGS;

describe("variance shadow maps", () => {
  it("validates options without silently substituting another filter", () => {
    expect(resolveVarianceShadow("spot", { filter: "vsm" })).toEqual(variance);
    expect(() => resolveVarianceShadow("point", { filter: "vsm" })).toThrow("SHADOW_VSM_POINT_UNSUPPORTED");
    expect(() => resolveVarianceShadow("spot", { filter: "pcf", blurSamples: 3 })).toThrow("SHADOW_VARIANCE_FILTER_REQUIRED");
    expect(() => resolveVarianceShadow("directional", { filter: "vsm", contactHardening: true })).toThrow("SHADOW_VSM_PCSS_CONFLICT");
    for (const blurSamples of [0, 2, 3.5, 33, NaN]) expect(() => resolveVarianceShadow("spot", { filter: "vsm", blurSamples })).toThrow("SHADOW_BLUR_SAMPLES_INVALID");
    expect(() => resolveVarianceShadow("spot", { filter: "vsm", lightBleedReduction: 1 })).toThrow("SHADOW_LIGHT_BLEED_INVALID");
    expect(() => resolveVarianceShadow("spot", { filter: "vsm", varianceFloor: 0 })).toThrow("SHADOW_VARIANCE_FLOOR_INVALID");
    expect(prd02BridgeShadowFilterKernel("vsm", 3).samples).toHaveLength(1);
  });

  it("gives the sun a floor of one texel of depth, so a small caster far from the light still shadows", () => {
    const scaled = (width: number, depth: number) => [1 / width, 0, 0, 0, 0, 1 / width, 0, 0, 0, 0, 1 / depth, 0, 0, 0, 0, 1];
    expect(resolveVarianceShadow("directional", { filter: "vsm" })).not.toHaveProperty("varianceFloor");
    const { varianceFloor } = sunVarianceSettings(undefined, scaled(16, 800), 2048);
    expect(Math.sqrt(varianceFloor!) * 800).toBeLessThan(0.1); // metres; the fixed floor was 3.6 m
    expect(sunVarianceSettings({ ...variance, varianceFloor: 1e-3 }, scaled(16, 800), 2048).varianceFloor).toBe(1e-3);
  });

  it.each([3, 7, 15])("shares a normalized Gaussian across axes with %i taps", blurSamples => {
    const [radius, exponent] = varianceKernel({ ...variance, blurSamples });
    const weights = Array.from({ length: blurSamples }, (_, i) => Math.exp(exponent! * (i - radius!) ** 2));
    const sum = weights.reduce((a,b) => a+b);
    const impulse = weights.map(w => weights.map(v => w*v/(sum*sum)));
    expect(impulse.flat().reduce((a,b) => a+b)).toBeCloseTo(1, 10);
    for (let y = 0; y < blurSamples; y++) for (let x = 0; x < blurSamples; x++) {
      const r2 = (x-radius!)**2 + (y-radius!)**2;
      expect(impulse[y]![x]! / impulse[radius!]![radius!]!).toBeCloseTo(Math.exp(-18 * r2/(blurSamples**2)), 10);
    }
  });

  it.each([3, 7, 15])("matches full 2D moments for a thin wall and layered blockers with %i taps", blurSamples => {
    // CPU emulation of both RGBA16F writes, compared with a direct, double-precision 2D convolution.
    const [radius, exponent, floor, bleed] = varianceKernel({ ...variance, blurSamples }) as [number, number, number, number];
    const half = (v: number) => fromHalfFloat(toHalfFloat(v));
    const axis = (samples: readonly (readonly [number, number])[], minimum: number) => {
      let mean = 0, m2 = 0, sum = 0;
      samples.forEach(([z, deviation], i) => {
        const w = Math.exp((i - radius) ** 2 * exponent);
        const delta = z - mean;
        sum += w;
        mean += delta * w / sum;
        m2 += w * (delta * (z - mean) + deviation ** 2);
      });
      const high = Math.floor(mean * 1024) / 1024;
      return [half(high) + half(mean - high), half(Math.sqrt(Math.max(m2 / sum, minimum)))] as const;
    };
    const visibility = (depth: number, z: number, v: number, threshold: number) =>
      Math.max(0, (v / (v + Math.max(depth - z, 0) ** 2) - threshold) / (1 - threshold));
    for (const depthAt of [
      (x: number) => x === 0 ? 0.25 : 1,
      (x: number, y: number) => y < 0 ? 0.25 : x > 0 ? 0.5 : 0.75
    ]) {
      for (let offset = -radius; offset <= radius; offset++) {
        let weight = 0, first = 0, second = 0;
        const rows = [];
        for (let y = -radius; y <= radius; y++) {
          const samples = [];
          for (let x = -radius; x <= radius; x++) {
            const z = depthAt(x + offset, y);
            const w = Math.exp(-18 * (x*x + y*y) / blurSamples ** 2);
            weight += w;
            first += w * z;
            second += w * z * z;
            samples.push([z, 0] as const);
          }
          rows.push(axis(samples, 0));
        }
        const [mean, deviation] = axis(rows, floor);
        const expectedMean = first / weight;
        const expectedVariance = Math.max(floor, second / weight - expectedMean ** 2);
        expect(Math.abs(mean - expectedMean)).toBeLessThan(0.00001);
        expect(Math.abs(deviation ** 2 / expectedVariance - 1)).toBeLessThan(0.02);
        for (const receiver of [0.25, 0.5, 0.75, 0.95, 1]) {
          const lit = visibility(receiver, mean, deviation ** 2, half(bleed + 1) - 1);
          expect(lit).toBeGreaterThanOrEqual(0);
          expect(lit).toBeLessThanOrEqual(1);
          expect(Math.abs(lit - visibility(receiver, expectedMean, expectedVariance, bleed))).toBeLessThan(0.02);
        }
      }
    }
    expect(visibility(0.75, 0.25, floor, bleed)).toBe(0);
  });

  it.each(["vsm", "hard"] as const)("renders %s into cascades and a mixed atlas and restores the target", filter => {
    const device = new MockRenderDevice();
    device.beginFrame(64,64);
    const system = new Prd02ShadowSystem(device, { enabled: true, mapSize: 64, cascades: 2, maxDistance: 50, splitLambda: .5, filter, strength: 1, bias: 0, normalBias: 1 });
    const camera = new PerspectiveCamera({ fovYRadians: 1, aspect: 1, near: .1, far: 50 });
    camera.transform.setPosition(0,3,8);
    camera.updateCameraMatrices();
    const frame = system.update({
      camera, flags, tier: QUALITY_TIERS.high, sun: { direction: [0,-1,-.2] },
      casters: [{ geometry: Geometry.triangle(), modelMatrix: identityMat4() }],
      localLights: [
        { kind: "spot", shadowIndex: 0, cubeBlock: true, position: [0,4,0], direction: [0,-1,0], range: 12, ...(filter === "vsm" ? {variance} : {}) },
        { kind: "spot", shadowIndex: 1, cubeBlock: true, position: [1,4,0], direction: [0,-1,0], range: 12 }
      ]
    });
    const draws = device.drawCommands.filter(c => c.label?.startsWith("vsm-"));
    expect(system.diagnostics().variancePassCount).toBe(filter === "vsm" ? 6 : 0);
    expect(draws).toHaveLength(filter === "vsm" ? 7 : 0);
    expect(frame.cascadeTexture?.format).toBe(filter === "vsm" ? "rgba16f" : "depth24");
    expect(frame.atlasTexture?.format).toBe(filter === "vsm" ? "rgba16f" : "depth24");
    if (filter === "vsm") {
      expect(draws[0]!.uniforms?.get("u_axis")).toEqual([1,0]);
      expect(draws[1]!.uniforms?.get("u_axis")).toEqual([0,1]);
      expect(draws[0]!.uniforms?.get("u_kernel")).toBe(draws[1]!.uniforms?.get("u_kernel"));
      expect(draws.filter(d => d.label?.endsWith("copy"))).toHaveLength(1);
    }
    expect(device.getRenderTarget()).toBeNull();
    device.endFrame();
    system.dispose();
  });

  it("inverts native WebGPU atlas bounds while retaining bottom-left render scissor", () => {
    const device = new MockRenderDevice();
    Object.defineProperty(device, "kind", { value: "webgpu" });
    device.beginFrame(64,64);
    const source = device.createRenderTarget({ width:64, height:64, format:"rgba16f" });
    const pass = new VarianceShadowPass(device);
    const rect = { x: 5, y: 10, width: 12, height: 16 };
    pass.filter(source, "atlas", [{ rect, settings: variance }]);
    expect(device.drawCommands[0]!.uniforms?.get("u_bounds")).toEqual([5,38,16,53]);
    expect(device.drawCommands[0]!.renderState?.scissor).toEqual(rect);
    device.endFrame();
    pass.dispose();
    source.dispose();
  });

  it("selects a non-comparison sampler for WebGL variance atlases", () => {
    const { fragment } = generateProgramImpl(normalizeProgramFeatures({
      lighting:"lit", lights: { dir:1, point:0, spot:1, rect:0, hemisphere:false, clustered:false },
      shadows: { cascades:1, localShadows:6, contact:false, pcfTaps:4 }, features: { "a3d.varianceAtlas": true }
    }), { flags });
    expect(fragment).toContain("sampler2D u_localShadowAtlas");
    expect(fragment).toContain("a3dVarianceAtlasCompare(uv, reference)");
    expect(fragment).toContain("moments.a < 0.0");
    if (spawnSync("glslangValidator", ["--version"]).status === 0) {
      for (const [stage, source] of [["vert", varianceShader.vertex], ["frag", varianceShader.fragment], ["frag", fragment]] as const) {
        const result = spawnSync("glslangValidator", ["--stdin", "-S", stage], { encoding: "utf8", input: source });
        expect(result.status, result.stdout + result.stderr).toBe(0);
      }
    }
  });
});
