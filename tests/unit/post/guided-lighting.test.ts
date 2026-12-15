import { describe, expect, it } from "vitest";
import { contactShadowMask, denoise, depthAwareBlend } from "../../../packages/engine/src/agent-api/post/denoise";
import { translatePostFragmentToWgsl } from "../../../packages/rendering/src/post/PostGlslToWgsl";
import { resolveAoKernel } from "../../../packages/rendering/src/post/AoKernel";
import { normalizeWebGPUGtaoOptions, packWebGPUGtaoUniforms, packWebGPUAoApplyUniforms, webgpuGtaoFragment } from "../../../packages/rendering/src/webgpu/WebGPUAmbientOcclusion";
import { screenLightUniforms } from "../../../packages/rendering/src/post/ScreenLighting";

const matrix = Float32Array.from({ length: 16 }, (_, i) => i % 5 === 0 ? 1 : 0);
const camera = { projectionMatrix: matrix, projectionMatrixInverse: matrix, orthographic: true };

describe("guided lighting", () => {
  it("keeps seeded kernels independent of frame and bounds independent of one another", () => {
    const options = normalizeWebGPUGtaoOptions({ mode: "ssao", noiseSeed: 123, samples: 20, minDistance: 0.25, maxDistance: 0.75 });
    const frame = packWebGPUGtaoUniforms(camera, options, 1);
    expect(frame).toEqual(packWebGPUGtaoUniforms(camera, options, 25));
    expect(Array.from(frame.slice(23, 27))).toEqual([123, 0.25, 0.75, 20]);
    expect(resolveAoKernel({ ...options, samples: 99 }).label).toBe("ssao-64");
    expect(resolveAoKernel({ ...options, minDistance: 2 })).toMatchObject({ min: 2, max: 0.75 });
    expect(webgpuGtaoFragment(4, 4, true, true)).toContain("d < u_gtao.bounds.x || d > u_gtao.bounds.y");
  });

  it("passes through GTAO controls and binds shading guides only on request", () => {
    const options = normalizeWebGPUGtaoOptions({ thickness: 0.125, distanceExponent: 2, output: "filtered" });
    expect(Array.from(packWebGPUGtaoUniforms(camera, options, 7).slice(21))).toEqual([2, 0.125, 7]);
    expect(packWebGPUAoApplyUniforms(10, options)[3]).toBe(1);
    expect(webgpuGtaoFragment(2, 6)).not.toContain("u_surface");
    expect(webgpuGtaoFragment(2, 6, false, true)).toContain("abs(surface.w-depth)");
  });

  it("translates guided and recurrent passes with only the requested texture bindings", () => {
    const history = () => { throw new Error("history resolved before draw"); };
    const pass = depthAwareBlend({ signal: "gi", confidenceMap: "reliable", history, kernel: "poisson" });
    expect(pass.previous?.u_history).toBe(history);
    expect(pass.reads).toEqual({ u_signal: "gi", u_confidenceMap: "reliable" });
    const samplers = (glsl: string) => translatePostFragmentToWgsl(glsl).textures.map(t => t.name);
    expect(samplers(pass.fragment.glsl)).toEqual(expect.arrayContaining(["u_velocity", "u_previousDepth", "u_normal", "u_depthLinear", "u_history", "u_confidenceMap", "u_signal"]));
    expect(samplers(denoise().fragment.glsl)).toEqual(["u_color", "u_depthLinear", "u_normal"]);
    expect(() => denoise({ depthCutoff: 0 })).toThrow(RangeError);
    expect(() => denoise({ confidence: NaN })).toThrow(RangeError);
    expect(samplers(contactShadowMask().fragment.glsl)).toContain("u_contactShadowMask");
    expect(contactShadowMask()).toMatchObject({ swap: false, contactMask: true });
  });

  it("limits offscreen irradiance and clips diffuse reflectance without clipping valid HDR", () => {
    const block = screenLightUniforms({ kind: "ssgi", options: { mode: "screen", diffuseColor: { r: 2, g: -1, b: 0.5 }, probeColor: { r: 5, g: -2, b: 1e10 } } }, matrix, false);
    expect(Array.from(block.slice(12))).toEqual([1, 0, 0.5, 0, 5, 0, 65504, 0]);
  });
});
