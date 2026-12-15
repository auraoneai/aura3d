import { describe, expect, it } from "vitest";
import { surfaceFrame } from "../../../packages/engine/src/agent-api/compiler/paneProjection";
import { mirrorReceiver, reflectionFields } from "../../../packages/engine/src/agent-api/ssrSelection";
import { ssrReceivers } from "../../../packages/rendering/src/post/SsrReceivers";
import { webgpuSsrTraceUniforms, resolveWebGPUSsrOptions } from "../../../packages/rendering/src/post/WebGPUScreenSpaceReflections";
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
