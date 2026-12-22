import { describe, expect, it, vi } from "vitest";
import { effects } from "../../../packages/engine/src/agent-api/nodes/effects.composite";
import { surfaces } from "../../../packages/engine/src/agent-api/nodes/surfaces";
import { createProductionRuntimePostprocess } from "../../../packages/engine/src/agent-api/compiler/postprocess";
import { createProductionParitySurfaces } from "../../../packages/engine/src/agent-api/compiler/paritySurfaces";
import { createRootPostPipeline, validatePostEffectNode } from "../../../packages/engine/src/agent-api/postBridge";
import { QUALITY_TIERS } from "../../../packages/rendering/src/contracts/quality";
import { Renderer } from "../../../packages/rendering/src/Renderer";
import { ssrReceivers } from "../../../packages/rendering/src/post/SsrReceivers";
import { resolveWebGPUSsrOptions, webgpuSsrCompositeUniforms, webgpuSsrTraceUniforms } from "../../../packages/rendering/src/post/WebGPUScreenSpaceReflections";
import { runV2HdrStages } from "../../../packages/rendering/src/post/v2Stages";
import { CAMERA, fakeHost, fakeTarget, recordingGl } from "../gu47/ec/recordingGl";

const camera = CAMERA as { viewMatrix: Float32Array; projectionMatrix: Float32Array };
const controls = { mirrorIds: ["floor"], opacity: 0.5, fresnel: false, distanceFalloff: 2 };

describe("SSR planar mirror selection", () => {
  it("retains validated reflection fields and deduplicates mirror IDs", () => {
    const node = effects.screenSpaceReflections({ ...controls, mirrorIds: ["floor", "floor"] }).toJSON();
    expect(validatePostEffectNode(node) ?? []).toEqual([]);
    const pipeline = createRootPostPipeline({ nodes: [node] } as never, undefined, undefined, QUALITY_TIERS.high);
    expect(pipeline.options.ssr).toMatchObject(controls);
    expect(() => effects.screenSpaceReflections({ distanceFalloff: -1 })).toThrow(/distanceFalloff/);
    expect(() => effects.screenSpaceReflections({ mirrorIds: [""] })).toThrow(/mirrorIds/);
    expect(() => effects.screenSpaceReflections({ opacity: 2 })).toThrow(/opacity/);
  });

  it("uses only the selected live slab and shares each planar capture across a resize", async () => {
    const renderer = await Renderer.create({ backend: "mock", width: 32, height: 32 });
    const warnings: string[] = [];
    const parity = createProductionParitySurfaces(renderer, warning => warnings.push(warning));
    try {
      const snapshot = {
        camera: { kind: "perspective", position: [0, 2, 6], target: [0, 1, 0], fov: 40 },
        nodes: [
          surfaces.mirror({ name: "floor", position: [-2, 0, 0], size: [4, 6], resolution: 16 }).toJSON(),
          surfaces.mirror({ name: "other", position: [2, 0, 0], resolution: 16 }).toJSON()
        ]
      };
      const render = vi.spyOn(renderer, "renderProbeFace");
      let floorTarget: unknown;
      for (const width of [32, 64]) {
        renderer.resize(width, 32);
        const postprocess = createProductionRuntimePostprocess({
          ...snapshot, nodes: [...snapshot.nodes, effects.screenSpaceReflections(controls).toJSON()]
        } as never, [], width, 32);
        expect(postprocess).toMatchObject({ v2: true, ssr: { intensity: 0 }, pipeline: { ssr: { ...controls, intensity: 0.9 } } });
        const source = parity.prepare({ renderItems: [], postprocess },
          snapshot as never, undefined, 0, width / 32, { width, height: 32 });
        const post = source.postprocess as { pipeline: { ssr: unknown } };
        const selection = ssrReceivers(post.pipeline.ssr, camera.viewMatrix);
        expect(warnings).toEqual([]);
        expect(selection.count).toBe(1);
        expect([...selection.bounds.slice(0, 5)]).toEqual([-2, 0, 0, 2, 3]);
        expect([...source.collectRenderItems!()]).toHaveLength(2);
        expect(render).toHaveBeenCalledTimes(2);
        const target = (render.mock.calls[0] as unknown as unknown[]).find((argument) => Boolean((argument as { colorTexture?: unknown } | undefined)?.colorTexture));
        expect(target).toBeDefined();
        if (floorTarget) expect(target).toBe(floorTarget);
        floorTarget = target;
        render.mockClear();
      }
    } finally {
      parity.dispose();
      renderer.dispose();
    }
  });

  it("fails closed for missing or empty selections, while the default remains unmasked", () => {
    expect(ssrReceivers(controls, camera.viewMatrix)).toMatchObject({ masked: true, count: 0 });
    expect(ssrReceivers({ mirrorIds: [] }, camera.viewMatrix)).toMatchObject({ masked: true, count: 0 });
    expect(ssrReceivers({}, camera.viewMatrix).masked).toBe(false);
  });

  it("uploads matching attenuation, fresnel, opacity and receiver bounds on both backends", () => {
    const ssr = { ...controls, intensity: 0.8, mirrorReceivers: [[-2, 0, 0, 2, 3]] };
    const rec = recordingGl();
    runV2HdrStages(fakeHost(rec.gl), fakeTarget(), { antiAliasing: "off", ssr } as never, CAMERA);
    const trace = rec.draws.find(draw => draw.fragment.includes("u_receiverCount"))!;
    expect(trace.uniforms).toMatchObject({ u_receiverCount: [1], u_fresnel: [0], u_distanceFalloff: [2] });
    expect(rec.draws.find(draw => draw.fragment.includes("u_reflection"))!.uniforms.u_intensity).toEqual([0.4]);
    const selection = ssrReceivers(ssr, camera.viewMatrix);
    const options = resolveWebGPUSsrOptions(ssr);
    const data = webgpuSsrTraceUniforms({ projection: camera.projectionMatrix, inverseProjection: camera.projectionMatrix,
      far: 100, orthographic: false, clipRange: "zero-to-one", clearDepth: 0 }, options, 32, 32, selection);
    expect([...data.slice(44, 47)]).toEqual([2, 0, 1]);
    expect([...data.slice(64, 69)]).toEqual([-2, 0, 0, 2, 3]);
    expect([...webgpuSsrCompositeUniforms(options, selection)]).toEqual([Math.fround(0.4), 1, 0, 0]);
  });
});
