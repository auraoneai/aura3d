import { describe, expect, it } from "vitest";
import { WebGL2StateCache } from "../../../packages/rendering/src/WebGL2StateCache";
import { WebGL2SamplerRegistry } from "../../../packages/rendering/src/webgl2/Samplers";
import { WebGL2ContextLifecycle } from "../../../packages/rendering/src/webgl2/ContextLifecycle";
import { WebGL2LegacyPostPipeline, normalizeNativeBloomOptions } from "../../../packages/rendering/src/webgl2/LegacyPost";
import { resolveBloomPyramidPlan } from "../../../packages/rendering/src/postprocess/NativeBloomPyramid";

/**
 * Bank Shot froze after a resize on Apple M4 / ANGLE Metal with
 * "WebGL2 LDR postprocess presentation failed: 0x502". ANGLE named the draw: the
 * HDR bloom bright-extract ("Mismatch between texture format and sampler type").
 * HDR sources never build the LDR bloom LUTs, so `u_brightLut` (unit 1) and
 * `u_compositeLut` (unit 2) were left with whatever an earlier pass bound there,
 * e.g. a depth texture under a compare sampler. WebGL validates every active
 * sampler at draw time, so each declared sampler must be bound on every draw.
 */

const FALLBACK = { id: "fallback-rgba8" };

function trackingPipeline(fusion: { accumulate: boolean; blur2dFromLevel: number; extract: boolean }, fused: boolean) {
  const sources = new Map<string, string>();
  const units = new Map<number, unknown>();
  let activeUnit = 0;
  let program = "none";
  const violations: string[] = [];
  let draws = 0;
  const known: Record<string, unknown> = {
    TEXTURE0: 33984, TEXTURE_2D: 3553, FRAMEBUFFER: 36160, NO_ERROR: 0, TRIANGLES: 4, COLOR_BUFFER_BIT: 16384,
    activeTexture: (unit: number) => { activeUnit = unit - 33984; },
    bindTexture: (_target: number, texture: unknown) => { units.set(activeUnit, texture); },
    useProgram: (value: { name: string } | null) => { program = value?.name ?? "none"; },
    getUniformLocation: (_program: unknown, name: string) => name,
    uniform1i: () => undefined,
    drawArrays: () => {
      draws += 1;
      const source = sources.get(program) ?? "";
      // Units follow the call sites: u_source/u_blurred are always bound; the LUTs sit on 1 (bright) and 2 (composite).
      if (source.includes("uniform sampler2D u_brightLut;") && !units.get(1)) violations.push(`${program}: u_brightLut unit 1 unbound`);
      if (source.includes("uniform sampler2D u_compositeLut;") && !units.get(2)) violations.push(`${program}: u_compositeLut unit 2 unbound`);
    },
    getParameter: () => null, isEnabled: () => false, getError: () => 0
  };
  const gl = new Proxy(known, { get: (target, property: string) => (property in target ? target[property] : () => null) }) as unknown as WebGL2RenderingContext;
  const device = { bloomFusedPasses: fused, bloomFusion: fusion };
  const host: Record<string, unknown> = {
    gl,
    stateCache: new WebGL2StateCache({ label: "test" }),
    counters: { textureBindCount: 0, nativeEnvironmentBindings: 0, nativeShadowMapBindings: 0, drawCalls: 0, programCompiles: 0, shaderProgramCreateCount: 0, shadowRenderTargetsAllocated: 0, releasedTextureHandles: 0 },
    renderTargets: new Set(), buffers: new Set(), shaders: new Set(),
    activeRenderTarget: null, disposed: false, contextLost: false, errorCheckMode: "frame", device,
    textureRegistry: { getTextureHandle: () => ({ id: "signal" }), getFallbackTextureHandle: () => FALLBACK }
  };
  host.lifecycle = new WebGL2ContextLifecycle(host as never, { width: 64, height: 64 } as never);
  host.samplers = new WebGL2SamplerRegistry(host as never);
  const post = new WebGL2LegacyPostPipeline(host as never);
  (post as unknown as Record<string, unknown>).createFullscreenProgram = (source: string) => {
    const name = `program-${sources.size + 1}`;
    sources.set(name, source);
    return { name } as unknown as WebGLProgram;
  };
  return { post, units, violations, draws: () => draws };
}

const handle = (id: string) => ({ id }) as never;

describe("bloom LUT samplers are always bound (Bank Shot 0x502 freeze)", () => {
  it("HDR pyramid bloom with an unfused bright-extract binds a texture to u_brightLut", () => {
    for (const fused of [false, true]) {
      const pipeline = trackingPipeline({ accumulate: false, blur2dFromLevel: 99, extract: false }, fused);
      // Units start empty, so only an explicit bind on every draw passes (a stale depth map from an earlier pass is what failed).
      const plan = resolveBloomPyramidPlan(320, 180, "cinematic", true);
      const resources = {
        plan, hdr: true,
        textures: plan.mips.flatMap((_m, i) => [handle(`t${i}a`), handle(`t${i}b`)]),
        framebuffers: plan.mips.flatMap((_m, i) => [handle(`f${i}a`), handle(`f${i}b`)]),
        accumulatorTextureA: handle("accA"), accumulatorFramebufferA: handle("accFA"), accumulatorTextureB: handle("accB"), accumulatorFramebufferB: handle("accFB")
      };
      const staging = { textureA: handle("sA"), framebufferA: handle("sFA"), textureB: handle("sB"), framebufferB: handle("sFB") };
      const options = normalizeNativeBloomOptions({ intensity: 0.2, threshold: 0.95, radius: 4 });
      pipeline.post.executeNativeBloomPyramidPasses(handle("src"), 320, 180, resources as never, staging as never, options as never, handle("vao"), true);
      expect(pipeline.draws()).toBeGreaterThan(0);
      expect(pipeline.violations).toEqual([]);
    }
  });

  it("HDR performance bloom binds textures to both LUT samplers without building the LUTs", () => {
    const pipeline = trackingPipeline({ accumulate: false, blur2dFromLevel: 99, extract: false }, false);
    const resources = { width: 320, height: 180, textures: [handle("pA"), handle("pB")], framebuffers: [handle("pFA"), handle("pFB")] };
    const options = normalizeNativeBloomOptions({ intensity: 0.2, threshold: 0.95, radius: 4, quality: "performance" });
    pipeline.post.executeNativeBloomPasses(handle("src"), resources as never, options as never, handle("vao"), true);
    expect(pipeline.draws()).toBeGreaterThan(0);
    expect(pipeline.violations).toEqual([]);
    expect(pipeline.units.get(2)).toBe(FALLBACK);
  });
});
