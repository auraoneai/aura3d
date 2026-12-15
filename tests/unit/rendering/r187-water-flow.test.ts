import { describe, expect, it } from "vitest";
import { worldWater } from "../../../packages/engine/src/agent-api/world/water";
import { Texture } from "../../../packages/rendering/src/Texture";
import { waterShaderSources } from "../../../packages/rendering/src/world/water/WaterMaterial";
import { flowBindings, flowingWater, lowerFlowingWater } from "../../../packages/rendering/src/world/water/shaders/flowingWater";

describe("R187-297/298 regional water flow", () => {
  const pool = { kind: "pool", shape: { kind: "circle", center: [0, 0], radius: 4 } } as const;
  it("supports independent regional and normal repeats and rejects invalid current maps", () => {
    const texture = (colorSpace: "linear" | "srgb") => new Texture({
      width: 2, height: 1, data: new Uint8Array([255, 128, 0, 255, 0, 128, 0, 255]), colorSpace
    });
    const flowMap = texture("linear");
    expect(() => worldWater({ ...pool, flowMap, flowMapSize: 8, detailSize: 4, normalSpeed: -0.5 })).not.toThrow();
    for (const flowMapSize of [0, -1, NaN, Infinity]) {
      expect(() => worldWater({ ...pool, flowMap, flowMapSize })).toThrow(/flowMapSize/);
    }
    const srgb = texture("srgb");
    expect(() => worldWater({ ...pool, flowMap: srgb })).toThrow(/linear/);
    srgb.dispose();
    flowMap.dispose();
    expect(() => worldWater({ ...pool, flowMap })).toThrow(/live/);
  });

  it.each(["glsl", "wgsl"] as const)("zero shore depth isolates the shore term without disabling crest foam in %s", language => {
    const program = waterShaderSources({ hasScene: true, planar: false });
    const fragment = language === "wgsl" ? program.webgpu!.fragment : program.fragment;
    expect(fragment).toMatch(/shoreBand = [^;]*u_foamShoreDepth > 0\.0 && thickness > 0\.001/);
    expect(fragment).toMatch(/crestFoam = [^;]*u_foamCrest/);
    expect(fragment).toContain("clamp(shoreFoam + crestFoam, 0.0, 1.0)");
    const water = worldWater({ ...pool, foam: { shoreDepth: 0, crest: 0.78 } });
    expect(water.toJSON().options.foam).toEqual({ shoreDepth: 0, crest: 0.78 });
  });

  it.each(["glsl", "wgsl"] as const)("binds both phases and the independent regional sampler in %s", language => {
    const program = waterShaderSources({ hasScene: true, planar: false });
    const fragment = language === "wgsl" ? program.webgpu!.fragment : program.fragment;
    const body = lowerFlowingWater(flowingWater, language);
    expect(fragment).toContain(body);
    for (const binding of flowBindings(flowingWater)) expect(program.portableBindings).toContainEqual(binding);
    expect(body).toMatch(/velocity = (aura\.)?u_flow0;/);
    expect(body).toMatch(/flowUV = xz \/ (aura\.)?u_flowMapSize;/);
    expect(body).toMatch(/u_flowMap.*flowUV, 0.0\).rg .*u_flow1.y/);
    expect(body).toMatch(/u_normal0.*uv - phase \* travel, 0.0/);
    expect(body).toMatch(/u_normal1.*uv - other \* travel, 0.0/);
    expect(body).toContain("other = fract(phase + 0.5)");
    const fast = lowerFlowingWater({ ...flowingWater, periodSeconds: 1.5 }, language);
    expect(fast).toContain("fract(time / 1.5)");
    expect(fast).toContain("travel = velocity * (1.5 /");
    expect(() => lowerFlowingWater({ ...flowingWater, periodSeconds: 0 }, language)).toThrow(/period/);
  });
});
