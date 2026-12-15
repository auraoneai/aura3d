import { describe, expect, it } from "vitest";
import { screenLightUniforms } from "../../../packages/rendering/src/post/ScreenLighting";
import { QUALITY_TIERS } from "../../../packages/rendering/src/contracts/quality";
import { planPostGraph } from "../../../packages/rendering/src/post/PostGraph";
import { postEffectBuilders } from "../../../packages/engine/src/agent-api/nodes/effects.post";
import { createRootPostPipeline } from "../../../packages/engine/src/agent-api/postBridge";

describe("screen-space lighting", () => {
  it("lowers authored options to distinct full-resolution stages ahead of tone mapping", () => {
    const nodes = [
      postEffectBuilders.ambientOcclusion({ mode: "sao", scale: 3, bias: 0.01, depthCutoff: 0.4, radius: 0.75, intensity: 2 }).toJSON(),
      postEffectBuilders.indirectLight({ mode: "screen", radius: 4, intensity: 0.6, diffuseColor: "#ff0000", probeColor: "#00ff00" }).toJSON()
    ];
    const { options } = createRootPostPipeline({
      schema: "aura3d-scene-snapshot/1.0", background: "#000000", camera: { mode: "perspective" },
      nodes, diagnostics: { enabled: true }
    }, undefined, undefined, QUALITY_TIERS.high);
    expect(options.ao).toMatchObject({ mode: "sao", scale: 3, bias: 0.01, depthCutoff: 0.4, radius: 0.75, intensity: 2, halfRes: false });
    expect(options.indirectLight).toMatchObject({ mode: "screen", radius: 4, intensity: 0.6,
      diffuseColor: { r: 1, g: 0, b: 0 }, probeColor: { r: 0, g: 1, b: 0 } });
    const { stages } = planPostGraph(options, { width: 101, height: 51 });
    expect(stages.slice(0, 3).map(stage => stage.name)).toEqual(["S1-depth-prep", "S2-sao", "S2-ssgi"]);
    expect(stages[2]).toMatchObject({ width: 101, height: 51, format: "rgba16f" });
  });

  it("packs off-center projections, bounded reflectance and independent HDR probe values", () => {
    const projection = [2,0,0,0, 0,3,0,0, 0.25,-0.5,1,0, 0.75,1,0,1];
    const gi = screenLightUniforms({ kind: "ssgi", options: { mode: "screen", diffuseColor: { r: -1, g: 2, b: 0.5 },
      probeColor: { r: 3, g: 0, b: 2 } } }, projection, false);
    expect([...gi.slice(0,4)]).toEqual([2,3,-0.25,0.5]);
    expect([...gi.slice(12)]).toEqual([0,1,0.5,0, 3,0,2,0]);
    const ao = screenLightUniforms({ kind: "sao", options: { radius: 1, intensity: 2, depthCutoff: 0.25, scale: 4, bias: 0.125 } }, projection, true);
    expect([...ao.slice(0,12)]).toEqual([2,3,0.75,1, 1,2,0.25,1, 4,0.125,1,0]);
  });
});
