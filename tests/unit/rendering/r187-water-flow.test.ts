import { describe, expect, it, vi } from "vitest";
import { worldWater } from "../../../packages/engine/src/agent-api/world/water";
import { Texture } from "../../../packages/rendering/src/Texture";
import { FRAME_RESOURCES, type FrameContributorContext } from "../../../packages/rendering/src/contracts/frameGraph";
import { gerstnerEvaluate, packGerstnerWaves } from "../../../packages/rendering/src/world/water/GerstnerWaves";
import { SCENE_COPY_COLOR_KEY, sceneCopyFallbackPass } from "../../../packages/rendering/src/world/water/SceneCopyFallback";
import { waterShaderSources } from "../../../packages/rendering/src/world/water/WaterMaterial";
import { flowBindings, flowingWater, lowerFlowingWater } from "../../../packages/rendering/src/world/water/shaders/flowingWater";
import { a3d_prd10_gerstner } from "../../../packages/rendering/src/world/water/shaders/gerstner";
import { a3d_prd10_water } from "../../../packages/rendering/src/world/water/shaders/water";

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

  it("enforces WGSL 16-byte uniform array alignment, post-discard textureLod, depth guards, and Low absorption clamps", () => {
    expect(a3d_prd10_gerstner.wgsl).toContain("speed : array<vec4f, 8>");
    expect(a3d_prd10_gerstner.wgsl).toContain("u_waves.speed[i].x");
    expect(a3d_prd10_water.glsl).toContain("textureLod(u_sceneColor, ruv, 0.0).rgb");
    expect(a3d_prd10_water.glsl).not.toContain("texture(u_sceneColor, ruv)");
    expect(a3d_prd10_water.glsl).toContain("max(u_far + u_near - (z * 2.0 - 1.0) * (u_far - u_near), 1e-6)");
    expect(a3d_prd10_water.wgsl).toContain("max(u_water.far + u_water.near - (z * 2.0 - 1.0) * (u_water.far - u_water.near), 1e-6)");

    const low = waterShaderSources({ hasScene: false, planar: false });
    expect(low.fragment).toContain("exp(-max(u_absorption, vec3(0.0)) * thickness)");
    expect(low.webgpu!.fragment).toContain("max(aura.u_far + aura.u_near - (z * 2.0 - 1.0) * (aura.u_far - aura.u_near), 1e-6)");
    expect(low.webgpu!.fragment).toContain("exp(-max(aura.u_absorption, vec3f(0.0)) * thickness)");
  });

  it("clamps WGSL depth-copy pixel loads and disposes fallback color target when borrowedColor becomes available", () => {
    const blackboard = new Map<string, unknown>();
    const colorSrc = new Texture({ width: 4, height: 4, data: new Uint8Array(64) });
    const depthSrc = new Texture({ width: 4, height: 4, data: new Uint8Array(64) });
    const borrowed = new Texture({ width: 4, height: 4, data: new Uint8Array(64) });
    const createdTargets: Array<{ label?: string; disposed: boolean; dispose: ReturnType<typeof vi.fn>; width: number; height: number; colorTexture: Texture }> = [];
    const shaderSources: Array<{ webgpu?: { fragment: string } }> = [];
    const device = {
      getRenderTarget: () => null,
      setRenderTarget: vi.fn(),
      createShaderProgram: vi.fn((src: { webgpu?: { fragment: string } }) => {
        shaderSources.push(src);
        return { disposed: false, dispose: vi.fn() };
      }),
      createBuffer: vi.fn(() => ({ disposed: false, dispose: vi.fn() })),
      createRenderTarget: vi.fn((opts: { width: number; height: number; label?: string }) => {
        const tex = new Texture({ width: opts.width, height: opts.height, data: new Uint8Array(opts.width * opts.height * 4) });
        const target = {
          label: opts.label, width: opts.width, height: opts.height, colorTexture: tex, disposed: false,
          dispose: vi.fn(function (this: { disposed: boolean }) { this.disposed = true; tex.dispose(); })
        };
        createdTargets.push(target);
        return target;
      }),
      draw: vi.fn()
    };
    const ctx = {
      blackboard,
      sceneDepth: { available: true, texture: depthSrc, linearize: { near: 0.1, far: 100, orthographic: false, mode: "standard" } }
    } as unknown as FrameContributorContext;

    blackboard.set(FRAME_RESOURCES.sceneColor, colorSrc);
    const pass = sceneCopyFallbackPass(ctx);
    pass.execute({ device, width: 4, height: 4 } as never);
    const fallbackColor = createdTargets.find((t) => t.label === SCENE_COPY_COLOR_KEY)!;
    expect(fallbackColor.disposed).toBe(false);
    const depthWgsl = shaderSources.map((s) => s.webgpu?.fragment ?? "").find((f) => f.includes("textureLoad"))!;
    expect(depthWgsl).toContain("clamp(");

    blackboard.set(FRAME_RESOURCES.sceneColorCopy, borrowed);
    pass.execute({ device, width: 4, height: 4 } as never);
    expect(fallbackColor.dispose).toHaveBeenCalledTimes(1);
    expect(blackboard.get(SCENE_COPY_COLOR_KEY)).toBe(borrowed);

    for (const t of [colorSrc, depthSrc, borrowed]) t.dispose();
  });

  it("aligns CPU Gerstner height/normal queries and bounded immersion with the displaced wave field (B05/WP21)", () => {
    const waves = [{ directionDeg: 25, wavelength: 10, steepness: 0.3, speed: 1.1 }] as const;
    const packed = packGerstnerWaves(waves);
    const surface = worldWater({
      kind: "pool",
      height: 0,
      underwater: true,
      waves,
      shape: { kind: "circle", center: [0, 0], radius: 4 }
    }).handle;
    const t = 1.75;
    const displaced = gerstnerEvaluate(packed, 0.5, -0.5, t);
    const [dx, dy, dz] = displaced.position;
    expect(Math.abs(surface.heightAt(dx, dz, t) - dy)).toBeLessThan(0.02);
    const normal = surface.normalAt(dx, dz, t);
    const dot = normal[0] * displaced.normal[0] + normal[1] * displaced.normal[1] + normal[2] * displaced.normal[2];
    expect(dot).toBeGreaterThan(0.99);
    expect(surface.isUnderwater([dx, dy - 0.1, dz], t)).toBe(true);
    expect(surface.isUnderwater([dx, dy + 0.1, dz], t)).toBe(false);
    // Outside the bounded circle (radius 4), a point below the plane is never underwater.
    expect(surface.isUnderwater([6, -2, 0], t)).toBe(false);
  });
});
