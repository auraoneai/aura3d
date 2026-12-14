/**
 * PRD-10 world frame passes against the pass declarations the real Renderer
 * makes (Renderer.ts render(): legacy ForwardPass "forward" writes `color`;
 * the A3D_QR_CORE_OUTPUT path writes `aura.scene.color.opaque`, then
 * `prd01.scene-depth-copy` → `aura.scene.depth.copy`, then the interleaved
 * transparent pass → `aura.scene.color`; the `background` phase runs only
 * with an environment background). Nothing writes `aura.scene.depth`.
 *
 * The older T0-33 regression faked an opaque pass that also wrote
 * `aura.scene.depth`/`aura.scene.color`, so it passed while every real
 * refracting-water frame, every `world`-without-`core` water frame and every
 * colour-background terrain frame either threw in compilePlan (frame loop
 * dies) or silently drew no terrain.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MockRenderDevice, RenderGraph, TextureBinding, ENVIRONMENT_BACKGROUND_COLOR_RESOURCE, type DrawCommand, type RenderPass } from "../../../../packages/rendering/src";
import { identityMat4 } from "@aura3d/scene";
import { resolveQrFlags } from "../../../../packages/engine/src/contracts/flags";
import { QUALITY_TIERS } from "../../../../packages/rendering/src/contracts";
import type { FrameContributor, FrameContributorContext } from "../../../../packages/rendering/src/contracts";
import { frameContributors } from "../../../../packages/rendering/src/contracts/frameGraph";
import { registerWorldFramePasses } from "../../../../packages/engine/src/production-runtime/world/WorldFramePasses";
import { waterTransparentPass } from "../../../../packages/engine/src/production-runtime/world/WaterRuntime";
import { worldTerrain } from "../../../../packages/engine/src/agent-api/world/terrain";
import { worldWater, clearWaterRecords } from "../../../../packages/engine/src/agent-api/world/water";
import { SCENE_COPY_COLOR_KEY, SCENE_COPY_DEPTH_KEY, UNDERWATER_KEY } from "../../../../packages/rendering/src/world";

type Tier = "low" | "medium" | "high";
interface Variant { readonly core: boolean; readonly envBackground: boolean; readonly tier: Tier }

const writer = (name: string, reads: readonly string[], writes: readonly string[]): RenderPass => ({ name, reads, writes, execute() {} });

function flagsFor(core: boolean) {
  return resolveQrFlags({ options: core ? ["world", "core"] : ["world", "-core"], env: {} });
}

function ctx(v: Variant): FrameContributorContext {
  return {
    device: null, width: 1280, height: 720, frameIndex: 0, timeSeconds: 0, camera: null, source: null, items: [],
    tier: QUALITY_TIERS[v.tier] as FrameContributorContext["tier"],
    flags: flagsFor(v.core),
    sceneDepth: { texture: null, linearize: { near: 0.1, far: 100, orthographic: false }, available: false },
    blackboard: new Map()
  } as unknown as FrameContributorContext;
}

function contributor(v: Variant): FrameContributor {
  const con = frameContributors(flagsFor(v.core)).find((c) => c.id === "prd10.world");
  if (!con) throw new Error("prd10.world contributor not registered");
  return con;
}

/** Mirrors the pass declarations and phase order of Renderer.render(). */
function rendererGraph(v: Variant): RenderGraph {
  const graph = new RenderGraph();
  const c = ctx(v);
  const con = contributor(v);
  const add = (phase: Parameters<NonNullable<FrameContributor["passes"]>>[0]) => {
    for (const p of con.passes!(phase, c)) graph.addPass(p);
  };
  const bgRead = v.envBackground ? [ENVIRONMENT_BACKGROUND_COLOR_RESOURCE] : [];
  if (v.envBackground) {
    graph.addPass(writer("environment-background", [], [ENVIRONMENT_BACKGROUND_COLOR_RESOURCE]));
    add("background");
  }
  if (v.core) {
    graph.addPass(writer("prd01.opaque", bgRead, ["aura.scene.color.opaque"]));
    graph.addPass(writer("prd01.scene-depth-copy", [], ["aura.scene.depth.copy"]));
    add("after-opaque");
    add("transmission");
    add("transparent");
    graph.addPass(writer("prd01.transparent", ["aura.scene.color.opaque"], ["aura.scene.color"]));
  } else {
    graph.addPass(writer("forward", bgRead, ["color"]));
    add("after-opaque");
    add("transmission");
    add("transparent");
  }
  add("after-transparent");
  return graph;
}

const VARIANTS: Variant[] = [];
for (const core of [false, true]) for (const envBackground of [false, true]) for (const tier of ["low", "medium", "high"] as const) VARIANTS.push({ core, envBackground, tier });
const label = (v: Variant) => `core=${v.core} envBg=${v.envBackground} tier=${v.tier}`;

let dispose: (() => void) | null = null;

describe("prd10 world passes vs the real Renderer graph", () => {
  beforeEach(() => {
    dispose = registerWorldFramePasses();
  });
  afterEach(() => {
    clearWaterRecords();
    dispose?.();
    dispose = null;
  });

  it("binds scene copies only for water that requested refraction and retains local wave submersion", () => {
    const camera = {
      position: [2, 0.05, 0] as const,
      projection: "perspective" as const,
      viewProjectionMatrix: new Float32Array(identityMat4()),
      previousViewProjectionMatrix: null,
      viewMatrix: new Float32Array(identityMat4()),
      projectionMatrix: new Float32Array(identityMat4()),
      near: 0.1,
      far: 1000
    };
    const device = new MockRenderDevice();
    const draws: DrawCommand[] = [];
    device.draw = (command) => { draws.push(command); };
    const color = device.createRenderTarget({ width: 4, height: 4 }).colorTexture;
    const depth = device.createRenderTarget({ width: 4, height: 4 }).colorTexture;
    const c = { ...ctx({ core: false, envBackground: false, tier: "medium" }), device, camera };
    c.blackboard.set(SCENE_COPY_COLOR_KEY, color);
    c.blackboard.set(SCENE_COPY_DEPTH_KEY, depth);
    const waves = [{ directionDeg: 0, wavelength: 8, steepness: 0.2 }];
    worldWater({ id: "submerged", kind: "lake", shape: { kind: "circle", center: [2, 0], radius: 4 }, waves });
    worldWater({ id: "refracting", kind: "pool", shape: { kind: "circle", center: [10, 0], radius: 4 }, refraction: true });
    worldWater({ id: "dry", kind: "lake", shape: { kind: "circle", center: [20, 0], radius: 4 }, height: 1, refraction: false });

    waterTransparentPass(c).execute({ device, width: 4, height: 4 });

    expect(draws.map((draw) => [draw.label, draw.renderState?.cullMode])).toEqual([
      ["prd10.sceneCopy.submerged", "none"],
      ["prd10.water.submerged", "front"],
      ["prd10.water.refracting", "back"],
      ["prd10.water.dry", "back"]
    ]);
    expect(c.blackboard.get(UNDERWATER_KEY)).toBe(true);
    const binding = (draw: DrawCommand, name: string) => (draw.uniforms?.get(name) as TextureBinding).texture;
    expect(binding(draws[2]!, "u_sceneColor")).toBe(color);
    expect(binding(draws[2]!, "u_sceneDepth")).toBe(depth);
    expect(binding(draws[3]!, "u_sceneColor")).not.toBe(color);
    expect(binding(draws[3]!, "u_sceneDepth")).not.toBe(depth);
    device.dispose();
  });

  it("terrain + refracting/planar water compiles in every renderer path and draws terrain exactly once", () => {
    worldTerrain({
      id: "graph-real-terrain",
      size: [8, 8],
      height: { kind: "array", columns: 2, rows: 2, heights: new Float32Array([0, 0.1, 0.1, 0.2]) },
      layers: [{ name: "grass" }],
      collider: false
    });
    worldWater({ id: "graph-real-water", kind: "lake", shape: { kind: "circle", center: [0, 0], radius: 5 }, waves: "calm" });
    for (const v of VARIANTS) {
      let names: string[] = [];
      expect(() => {
        names = rendererGraph(v).compilePlan().passes.map((p) => p.name);
      }, label(v)).not.toThrow();
      const terrain = names.filter((n) => n === "prd10.terrain" || n === "prd10.terrain.late");
      expect(terrain, label(v)).toHaveLength(1);
      expect(names, label(v)).toContain("prd10.water");
      // terrain must draw after the opaque forward pass or after the env background
      const opaque = names.indexOf(v.core ? "prd01.opaque" : "forward");
      if (!v.envBackground) expect(names.indexOf(terrain[0]!), label(v)).toBeGreaterThan(opaque);
      expect(names.indexOf("prd10.water"), label(v)).toBeGreaterThan(names.indexOf(terrain[0]!));
    }
  });
});
