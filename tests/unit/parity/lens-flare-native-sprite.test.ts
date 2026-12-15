/**
 * 6.1.0 regression: lens-flare elements are `UnlitMaterial({ spriteMode: true })` billboards. On native WebGPU
 * ForwardPass only draws them through the generated unlit program's `prd15.paritySprite` variant and otherwise throws
 * `NATIVE_UNLIT_SPRITE_UNSUPPORTED` ("Native WebGPU billboard sprites require a dedicated shader"). That feature is
 * registered by `compiler/lines.ts`, which WP04 made a lazy chunk loaded only for line/points/sprite nodes, so a scene
 * whose only billboards were lens flares (Apex Overdrive, Gridlock Courier, Ion Circuit) never registered it and the
 * renderer mount failed. Loading the lens-flare runtime alone must register the sprite feature and select it for the
 * flare materials.
 *
 * This file must not import `compiler/lines.ts` (or anything that loads it) directly.
 */

import { describe, expect, it } from "vitest";
import type { RenderItem } from "../../../packages/rendering/src";
import { allShaderFeatures, shaderFeaturesFor, type ShaderFeatureSelectInput } from "../../../packages/rendering/src/contracts";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { camera } from "../../../packages/engine/src/agent-api/nodes/camera";
import { lights } from "../../../packages/engine/src/agent-api/nodes/lights";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene";
import { createProductionLensFlares } from "../../../packages/engine/src/agent-api/compiler/lensFlare";

describe("lens-flare sprites on native WebGPU", () => {
  it("registers the prd15.paritySprite billboard program for flare elements without loading the line compiler", () => {
    const runtime = createProductionLensFlares(() => {});
    const feature = allShaderFeatures().find((candidate) => candidate.id === "prd15.paritySprite");
    expect(feature, "prd15.paritySprite must be registered once the lens-flare runtime is loaded").toBeDefined();
    // Default flags (A3D_PARITY_LINES is default-on) activate it.
    expect(shaderFeaturesFor(resolveQrFlags({})).some((candidate) => candidate.id === "prd15.paritySprite")).toBe(true);

    const snapshot = scene()
      .camera(camera.perspective({ position: [0, 0, 10], target: [0, 0, 0], fov: 60 }))
      .add(lights.lensFlare({ position: [2, 1, 0] }))
      .toJSON();
    const source = { collectRenderItems: () => [] } as never;
    const out = runtime.prepare(source, snapshot, undefined, 0, 16 / 9, 720) as { collectRenderItems(): readonly RenderItem[] };
    const flareItems = out.collectRenderItems();
    expect(flareItems.length).toBeGreaterThan(0);
    for (const item of flareItems) {
      expect(item.material!.getParameter("u_spriteMode")).toBe(1);
      expect(feature!.select({ item } as unknown as ShaderFeatureSelectInput)).toBe(true);
    }
    runtime.dispose();
  });
});
