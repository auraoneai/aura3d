import { afterEach, expect, it } from "vitest";
import { createProductionRuntimePostprocess } from "../../../packages/engine/src/agent-api/compiler/postprocess";
import { postEffectBuilders } from "../../../packages/engine/src/agent-api/nodes/effects.post";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene";
import { recordAuthoredPostContext, resetAuthoredPostContext } from "../../../packages/engine/src/agent-api/postBridge";
import { createTrustedQrFlags } from "../../../packages/rendering/src/contracts/core";
import { webgpuNativeDepthPostStages } from "../../../packages/rendering/src/post/WebGPUScreenSpaceReflections";

afterEach(() => resetAuthoredPostContext());

it("admits root TAA only with native support and a single-sample temporal plan", () => {
  const canvas = { width: 640, height: 360 } as HTMLCanvasElement;
  recordAuthoredPostContext({ flags: createTrustedQrFlags({ A3D_QR_POST: true }), options: {} }, { canvas } as never);
  const snapshot = scene().add(postEffectBuilders.antiAlias({ mode: "taa" })).toJSON();
  const compile = (supported: boolean) => createProductionRuntimePostprocess(snapshot, [], 640, 360, supported, { canvas });
  const gap = (createProductionRuntimePostprocess as unknown as Record<symbol, (...args: unknown[]) => unknown>)[
    Symbol.for("@aura3d/root-postprocess/webgpu-post-gap/v1")]!;
  expect(compile(true)).toMatchObject({ v2: true, sampleCount: 1, temporal: {}, taa: {}, pipeline: { antiAliasing: "taa", taa: {} } });
  expect(gap(snapshot, canvas, undefined, [])).toMatchObject({ missing: ["depth-textures", "taa"] });
  expect(gap(snapshot, canvas, undefined, webgpuNativeDepthPostStages())).toBeUndefined();
  const fallback = compile(false);
  expect(fallback.taa).toBeUndefined();
  expect(fallback.temporal).toBeUndefined();
  expect(fallback.pipeline).not.toHaveProperty("taa");
});
