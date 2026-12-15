import { describe, expect, it } from "vitest";
import { fogAmount, packV2, resolvePrd07FogSpec } from "../../../packages/rendering/src/atmosphere/HeightFog";
import { generatedFogUniformValues } from "../../../packages/rendering/src/ForwardPass";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";
import { InstancedUnlitMaterial } from "../../../packages/rendering/src/InstancedUnlitMaterial";
import { TexturedUnlitMaterial } from "../../../packages/rendering/src/TexturedUnlitMaterial";
import { Texture } from "../../../packages/rendering/src/Texture";

const origin = [0, 0, 0] as const;
describe("R187 distance fog selection", () => {
  it("keeps a wide wall at constant attenuation and permits independent radial and linear choices", () => {
    const spec = { mode: "linear", depth: "view", interpolation: "smooth", near: 0, far: 8 } as const;
    for (const x of [-12, 0, 12]) {
      expect(fogAmount(origin, [x, 0, -2], spec, 2)).toBe(0.15625);
      expect(fogAmount(origin, [x, 0, -6], spec, 6)).toBe(0.84375);
      expect(fogAmount(origin, [x, 0, -2], { ...spec, interpolation: "linear" }, 2)).toBe(0.25);
    }
    expect(fogAmount(origin, [12, 0, -2], { ...spec, depth: "radial" }, 2)).toBe(1);
    expect(fogAmount(origin, [0, 0, -2], { mode: "linear", near: 0, far: 8 })).toBe(0.25);
  });

  it("squares optical depth without height loss and packs both forward paths", () => {
    const spec = resolvePrd07FogSpec({ mode: "exp2", depth: "view", density: 0.25 });
    expect(spec.heightFalloff).toBe(0);
    for (const x of [0, 20]) expect(1 - fogAmount(origin, [x, 4, -4], spec, 4)).toBeCloseTo(0.368, 3);
    expect(1 - fogAmount(origin, [0, 4, -4], { ...spec, depth: "radial" }, 4)).toBeCloseTo(Math.exp(-2));
    const radial = { depth: "radial", interpolation: "linear" } as const;
    expect(packV2({ ...spec, ...radial }, { fogColor: origin }).fogAbsorption).toEqual([1, 1, 0]);
    expect(packV2({ mode: "absorption", absorption: [1, 2, 3] }, { fogColor: origin }).fogAbsorption).toEqual([1, 2, 3]);
    expect(generatedFogUniformValues({ ...radial, mode: "linear", near: 1, far: 5, density: 0, color: origin })?.get("u_fogSelection")).toBe(3);
  });

  it("keeps opt-outs across plain, instanced and white-textured unlit draws", () => {
    const texture = new Texture({ width: 1, height: 1, format: "rgba8", data: new Uint8Array([255, 255, 255, 255]) });
    for (const m of [new UnlitMaterial({ fog: false }), new InstancedUnlitMaterial({ fog: false }), new TexturedUnlitMaterial({ fog: false, texture })]) {
      expect(m.fog).toBe(false);
      const rev = m.getFeatureRevision();
      m.setFog(false);
      expect(m.getFeatureRevision()).toBe(rev);
      m.setFog(true);
      expect(m.getFeatureRevision()).toBe(rev + 1);
      m.dispose();
    }
    texture.dispose();
  });
});

import { LiveAtmosphere } from "../../../packages/engine/src/production-runtime/effects/LiveAtmosphere";
import { vfxEffectBuilders } from "../../../packages/engine/src/agent-api/nodes/effects";

describe("R187 authored fog snapshots", () => {
  it("carries selectors through live updates and records the completed view without changing its snapshot", () => {
    const live = new LiveAtmosphere();
    const node = vfxEffectBuilders.fog({ mode: "linear", depth: "radial", interpolation: "linear", near: 1, far: 7 }).toJSON();
    live.trackFogNodes([node]);
    const before = live.renderSnapshot();
    expect(before?.fog).toMatchObject({ mode: "linear", depth: "radial", interpolation: "linear" });
    live.setNodeFog(node, { depth: "view", interpolation: "smooth" });
    const after = live.renderSnapshot();
    expect(after?.fog).toMatchObject({ mode: "linear", depth: "view", interpolation: "smooth" });
    expect(before?.fog?.depth).toBe("radial");
    live.noteVolumetricFrame({ mode: "froxel-high", sliceBudget: 128, historyValid: false, maskedDraws: 1, notes: ["VOLUMETRIC_HISTORY_RESET"] });
    expect(live.report().volumetric).toMatchObject({ mode: "froxel", resolvedMode: "froxel-high", sliceBudget: 128, maskedDraws: 1 });
    expect(live.renderSnapshot()).toBe(after);
    live.noteVolumetricFrame(undefined);
    expect(live.report().volumetric).toMatchObject({ mode: "analytic", sliceBudget: 0 });
  });
});
