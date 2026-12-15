import { describe, expect, it } from "vitest";
import { surfaceFrame } from "../../../packages/engine/src/agent-api/compiler/paneProjection";
import { mirrorFootprint, mirrorReceiver, reflectionFields } from "../../../packages/engine/src/agent-api/ssrSelection";
import { ssrHistoryTrace, SSR_GUIDED_TRACE_WGSL } from "../../../packages/rendering/src/post/shaders/ssr.wgsl";
import { ssrHistory, ssrReceivers } from "../../../packages/rendering/src/post/SsrReceivers";
import { webgpuSsrCompositeUniforms, webgpuSsrTraceUniforms, resolveWebGPUSsrOptions } from "../../../packages/rendering/src/post/WebGPUScreenSpaceReflections";
import { PlanarReflectionCapture, GlassRefractionCapture } from "../../../packages/rendering/src/PlanarReflection";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { planReflection, reflectionKey } from "../../../packages/rendering/src/world/water/ReflectionViewPass";
import { lowerWaterRadiance } from "../../../packages/rendering/src/world/water/shaders/waterRadiance";
import { lookAtMat4, perspectiveMat4 } from "@aura3d/scene/math";

const identity = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
function ndc(m: ArrayLike<number>, x: number, y: number, z: number) {
  const at = (i: number) => x*m[i]! + y*m[i+4]! + z*m[i+8]! + m[i+12]!;
  return [at(0)/at(3), at(1)/at(3), at(2)/at(3)];
}

describe("R187 oriented planar captures", () => {
  for (const surface of ["glass", "mirror"] as const) {
    for (const degrees of [0, 45, 60, 90]) {
      it(`projects ${surface} corners from both sides at ${degrees} degrees`, () => {
        const c = Math.cos(degrees*Math.PI/180), s = Math.sin(degrees*Math.PI/180);
        const matrix = [2*c,0,-2*s,0, c/2,3,-s/2,0, 0,0,1,0, 2,1,3,1];
        const device = new MockRenderDevice();
        const capture = new PlanarReflectionCapture(device, 0, { resolution: 4 });
        for (const side of [-1, 1]) {
          const eye = [2 + side*4*s + 0.3*c, 1.2, 3 + side*4*c - 0.3*s] as const;
          const pane = surfaceFrame({ surface, kind: "surface", size: [2, 1], resolution: 4,
            thickness: 0, roughness: 0, absorption: 0, plane: { normal: [0,0,1] } }, matrix, eye)!;
          const vp = surface === "glass" ? pane.viewProjection : capture.computeFrame(eye, pane.target,
            pane.vertical, pane.projectionMatrix, { normal: pane.normal, point: pane.centre }).viewProjectionMatrix;
          for (const u of [0,1]) for (const v of [0,1]) {
            const along = 4*(u-0.5) + 0.5*(v-0.5);
            const p = ndc(vp, 2+c*along, 1+3*(v-0.5), 3-s*along);
            const uv = pane.uv(u,v);
            expect(Math.abs((p[0]! + 1)/2 - uv[0])*2048).toBeLessThan(1);
            expect(Math.abs((p[1]! + 1)/2 - uv[1])*2048).toBeLessThan(1);
            expect(p[2]).toBeCloseTo(-1, 5);
          }
          const wrong = side * (surface === "glass" ? 1 : -1);
          expect(ndc(vp, 2 + wrong*s, 1, 3 + wrong*c)[2]).toBeLessThan(-1);
          expect(ndc(vp, 2 - wrong*s, 1, 3 - wrong*c)[2]).toBeGreaterThan(-1);
        }
        capture.dispose();
      });
    }
  }

  it("rejects recursive capture and restores a parent target after errors", () => {
    const device = new MockRenderDevice();
    const parent = device.createRenderTarget({ width: 4, height: 4, format: "rgba8" });
    device.setRenderTarget(parent);
    const glass = new GlassRefractionCapture(device, { resolution: 4 });
    const optics = { thickness: 0, roughness: 0 };
    expect(() => glass.capture(() => glass.capture(() => {}, optics), optics)).toThrow(/Recursive/);
    expect(device.getRenderTarget()).toBe(parent);
    expect(glass.capture(() => {}, optics).revision).toBe(1);
    expect(device.getRenderTarget()).toBe(parent);
    glass.dispose();
    parent.dispose();
  });

  it("samples owned GPU targets without synchronous readback and retires both textures", () => {
    const device = new MockRenderDevice();
    device.readPixels = () => { throw new Error("No synchronous readback"); };
    const mirror = new PlanarReflectionCapture(device, 0, { resolution: 8 });
    const glass = new GlassRefractionCapture(device, { resolution: 8 });
    const reflected = mirror.captureTexture(() => {}, [0,2,3], [0,0,0], [0,1,0], perspectiveMat4(Math.PI/3,1,0.1,100));
    const refracted = glass.captureTexture(() => {}, { thickness: 1, roughness: 0 });
    expect(refracted.transmittance).toBeCloseTo(Math.exp(-0.35));
    expect(reflected.texture).not.toBe(refracted.texture);
    expect(device.getRenderTarget()).toBeNull();
    mirror.dispose();
    glass.dispose();
    expect(reflected.texture.disposed).toBe(true);
    expect(refracted.texture.disposed).toBe(true);
  });

  it("packs a vertical receiver and stochastic GGX selection in the native uniforms", () => {
    const options = reflectionFields({ mirrorIds: ["vertical"], stochastic: true });
    const selection = ssrReceivers({ ...options, mirrorReceivers: [mirrorReceiver(Float32Array.from(identity))] }, identity);
    const data = webgpuSsrTraceUniforms({ projection: identity, inverseProjection: identity, far: 500,
      orthographic: false, clipRange: "minus-one-to-one", clearDepth: 1 }, resolveWebGPUSsrOptions(options), 16, 16, selection);
    expect([...data.slice(46,48)]).toEqual([1,1]);
    expect([...data.slice(64,75)]).toEqual([0,0,0,0.5,0.5,1,0,0,0,1,0]);
    expect(() => reflectionFields({ stochastic: 1 as never })).toThrow(/stochastic/);
  });

  it("water clips below the surface and keeps reflection sources separate by eye and body", () => {
    const viewMatrix = lookAtMat4([0,2,5], [0,0,0], [0,1,0]);
    const ctx = { viewId: "left", camera: { viewMatrix, projectionMatrix: perspectiveMat4(Math.PI/3,1,0.1,100), position: [0,2,5] } };
    const request = { waterId: "ocean", planeY: 0, extent: 10, layers: ["hero"] };
    const plan = planReflection(ctx as never, request)!;
    expect(ndc(plan.mirrorViewProjection, 0, -0.1, 0)[2]).toBeLessThan(-1);
    expect(ndc(plan.mirrorViewProjection, 0, 0.1, 0)[2]).toBeGreaterThan(-1);
    const key = reflectionKey(ctx as never, request);
    expect(reflectionKey({ ...ctx, viewId: "right" } as never, request)).not.toBe(key);
    expect(reflectionKey(ctx as never, { ...request, waterId: "pond" })).not.toBe(key);
    for (const language of ["glsl", "wgsl"] as const) {
      const body = lowerWaterRadiance(language);
      expect(body).toContain("1.0 - suv.x");
      expect(body).toContain("a3dWaterTrace");
      expect(body).toContain("a3dDirectSpecularGGX");
    }
  });
});

describe("R187 receiver isolation and temporal rejection", () => {
  it("packs triangle coordinates for cutouts instead of selecting the pane rectangle", () => {
    const matrix = new Float32Array([2,0,0,0, 1,3,0,0, 0,0,1,0, 1,1,2,1]);
    const triangles = mirrorFootprint(matrix, [[0,0], [1,0], [0,1], [0,0], [0,0], [1,1]]);
    const { bounds, count } = ssrReceivers({ mirrorIds: ["cutout"], mirrorReceivers: triangles }, identity);
    expect(count).toBe(1);
    expect(bounds[11]).toBe(1);
    const selected = (u: number, v: number) => {
      const dx = 1 + 2*(u-0.5) + v-0.5 - bounds[0]!;
      const dy = 1 + 3*(v-0.5) - bounds[1]!;
      const a = (dx*bounds[5]! + dy*bounds[6]!) / bounds[3]!;
      const b = (dx*bounds[8]! + dy*bounds[9]!) / bounds[4]!;
      return Math.min(a,b) >= 0 && a+b <= 2;
    };
    expect(selected(0.2,0.3)).toBe(true);
    expect(selected(0.8,0.6)).toBe(false);
    expect(selected(-0.1,0.3)).toBe(false);
  });

  it("reprojects valid history with top-left depth jitter and discards cuts, unsupported motion and stale targets", () => {
    const device = new MockRenderDevice();
    const color = device.createRenderTarget({ width: 4, height: 4, format: "rgba16f" });
    const depth = device.createRenderTarget({ width: 4, height: 4, format: "rgba32f" });
    const temporal = {
      history: color, historyValid: true,
      v2: { linZ: depth, previous: Float32Array.from(identity), previousJitterClip: [0.25, -0.5], unsupportedMotion: [] }
    } as unknown as NonNullable<Parameters<typeof ssrHistory>[0]>;
    const view = lookAtMat4([0,0,5], [0,0,0], [0,1,0]);
    const history = ssrHistory(temporal, view, false);
    expect(history?.color).toBe(color);
    expect(history?.depth).toBe(depth);
    const values = webgpuSsrTraceUniforms({ projection: identity, inverseProjection: identity, far: 100,
      orthographic: false, clipRange: "minus-one-to-one", clearDepth: 1 }, resolveWebGPUSsrOptions({}), 4, 4, undefined, history);
    expect([...values.slice(42,44)]).toEqual([0.125,0.25]);
    expect(values.at(-2)).toBeCloseTo(5);
    expect(ssrHistory({ ...temporal, historyValid: false }, view, false)).toBeUndefined();
    expect(ssrHistory({ ...temporal, v2: { ...temporal.v2!, resetReason: "camera-cut" } }, view, false)).toBeUndefined();
    expect(ssrHistory({ ...temporal, v2: { ...temporal.v2!, unsupportedMotion: ["unknown"] } }, view, false)).toBeUndefined();
    expect(ssrHistory(temporal, view, true)).toBeUndefined();
    depth.dispose();
    expect(ssrHistory(temporal, view, false)).toBeUndefined();
    color.dispose();
  });

  it("uses a sharp per-pixel composite and appends history after guide bindings in both depth variants", () => {
    expect(webgpuSsrCompositeUniforms(resolveWebGPUSsrOptions({}), undefined, true)[1]).toBe(1);
    expect(SSR_GUIDED_TRACE_WGSL).not.toContain("var u_history:");
    for (const msaa of [true, false]) {
      for (const guided of [true, false]) {
        const shader = ssrHistoryTrace(guided, msaa);
        expect(shader).toContain(`@binding(${guided ? 6 : 4}) var u_history:`);
        expect(shader).toContain(`@binding(${guided ? 7 : 5}) var u_historyDepth:`);
        expect(shader).toContain("abs(prevZ - prevClip.w)");
        expect(shader.includes("texture_depth_multisampled_2d")).toBe(msaa);
        expect(shader.includes("max(f0.r, max(f0.g, f0.b)) <= 0.0")).toBe(guided);
      }
    }
  });
});
