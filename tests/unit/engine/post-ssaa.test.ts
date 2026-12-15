import { expect, it } from "vitest";
import { postEffectBuilders } from "../../../packages/engine/src/agent-api/nodes/effects.post";
import { createProductionRuntimePostprocess } from "../../../packages/engine/src/agent-api/compiler/postprocess";
import { recordAuthoredPostContext, validatePostEffectNode } from "../../../packages/engine/src/agent-api/postBridge";
import { createTrustedQrFlags } from "../../../packages/rendering/src/contracts/core";
import type { AuraApp } from "../../../packages/engine/src/agent-api/nodes/types";

it.each([true, false])("submits SSAA to the renderer with post v2 %s", enabled => {
  const canvas = {} as HTMLCanvasElement;
  recordAuthoredPostContext({ flags: createTrustedQrFlags({ A3D_QR_POST: enabled }), options: {} }, { canvas } as AuraApp);
  const aa = postEffectBuilders.antiAlias({ mode: "ssaa", sampleLevel: 3 }).toJSON();
  expect(validatePostEffectNode(aa) ?? []).toEqual([]);
  const post = createProductionRuntimePostprocess({
    schema: "aura3d-scene-snapshot/1.0", background: "#000000", camera: { mode: "perspective" },
    diagnostics: { enabled: false }, nodes: [aa]
  }, [], 32, 32, true, { canvas });
  expect(post.sampleCount).toBe(1);
  expect(post.ssaa).toEqual({ sampleLevel: 3 });
  expect(post.fxaa).toBeUndefined();
  expect(post.taa).toBeUndefined();
  if (enabled) expect(post.pipeline).toMatchObject({ antiAliasing: "ssaa" });
});

it("rejects unbounded or inapplicable sample levels before mounting", () => {
  expect(() => postEffectBuilders.antiAlias({ mode: "ssaa", sampleLevel: 20 })).toThrow(/sampleLevel/);
  expect(() => postEffectBuilders.antiAlias({ mode: "fxaa", sampleLevel: 2 })).toThrow(/sampleLevel/);
});
