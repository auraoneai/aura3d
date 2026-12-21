// World generators either mount through `scene().add(...)` as ordinary scene nodes (tree, forest, road spline) or
// are generator-only and fail fast with an actionable error instead of being silently dropped by the compiler.
import "@aura3d/engine";
import "../../../packages/engine/src/lanes/prd15";
import { describe, expect, expectTypeOf, it } from "vitest";
import { compileScene, updateCompiledScene } from "@aura3d/engine-runtime/contracts";
import type { RenderItem } from "@aura3d/rendering";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import type { AuraDegradation } from "../../../packages/engine/src/contracts/compiler";
import type { AuraGroupNode, AuraSceneNode } from "../../../packages/engine/src/agent-api/nodes/types";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene";
import { group } from "../../../packages/engine/src/agent-api/nodes/groups";
import { weather } from "../../../packages/engine/src/agent-api/nodes/weather";
import { effects } from "../../../packages/engine/src/agent-api/nodes/effects.full";
import { world } from "../../../packages/engine/src/agent-api/world/index";
import type { MountSceneCompileContext } from "../../../packages/engine/src/agent-api/compiler/compileScene";
import { setPrd01ModelMatrixCache } from "../../../packages/engine/src/agent-api/compiler/renderInput";
import { modelMatrixFor } from "../../../packages/engine/src/agent-api/compiler/sceneGraph";
import { createModelMatrixCache } from "../../../packages/engine/src/agent-api/sceneGraph";

const mountCtx = (degradations: AuraDegradation[]): MountSceneCompileContext => ({
  renderer: undefined,
  assets: undefined,
  quality: { tier: "high" } as MountSceneCompileContext["quality"],
  strict: true,
  flags: resolveQrFlags({ options: ["compiler"] }),
  degrade: (d) => degradations.push({ ...d, frame: 0 }),
  canvas: { width: 800, height: 600 } as unknown as HTMLCanvasElement,
  environmentLighting: () => ({ color: [0, 0, 0], intensity: 0 }) as never,
  collectedLights: [],
  runtimeWarnings: new Set<string>()
});

async function compiledRenderItems(nodes: readonly Parameters<ReturnType<typeof scene>["add"]>[0][]): Promise<{ items: RenderItem[]; degradations: AuraDegradation[] }> {
  const builder = scene();
  for (const node of nodes) builder.add(node);
  const snapshot = builder.toJSON();
  const degradations: AuraDegradation[] = [];
  const ctx = mountCtx(degradations);
  const owner = {};
  const release = setPrd01ModelMatrixCache(createModelMatrixCache(modelMatrixFor(ctx.flags)), owner);
  const compiled = await compileScene(snapshot, { ...ctx, runtimeOwner: owner } as MountSceneCompileContext);
  try {
    const source = updateCompiledScene(compiled, snapshot, undefined as never, 0) as { collectRenderItems?: () => Iterable<RenderItem>; renderItems?: RenderItem[] };
    const items = source.collectRenderItems ? [...source.collectRenderItems()] : (source.renderItems ?? []);
    return { items, degradations: [...degradations, ...compiled.degradations] };
  } finally {
    compiled.dispose();
    release();
  }
}

const primitiveChildren = (node: AuraGroupNode) =>
  node.children.filter((child): child is Extract<AuraSceneNode, { kind: "primitive" }> => child.kind === "primitive");

describe("world builders mount through scene().add", () => {
  it("world.tree lowers to a bark mesh and a leaf mesh that compile to render items", async () => {
    const tree = world.tree({ id: "mount-oak", species: "oak", seed: 7, position: [2, 0, -1] });
    expectTypeOf(tree.toJSON()).toEqualTypeOf<AuraGroupNode>();
    const node = tree.toJSON();
    expect(node).toMatchObject({ kind: "group", name: "mount-oak", position: [2, 0, -1] });
    const parts = primitiveChildren(node);
    expect(parts.map((part) => part.name)).toEqual(["mount-oak-bark", "mount-oak-leaves"]);
    expect(parts[0]!.material).toBe(tree.materials.bark);
    expect(parts[1]!.material).toBe(tree.materials.leaves);
    expect(tree.toJSON().children[0]).toBe(node.children[0]);

    const { items, degradations } = await compiledRenderItems([tree]);
    expect(degradations.filter((d) => /unknown to the compiler/.test(d.message))).toEqual([]);
    expect(items.length).toBeGreaterThanOrEqual(2);
  });

  it("chained transforms on a world builder reach the mounted group", () => {
    const tree = world.tree({ species: "pine", seed: 3 }).position(5, 1, 4).rotate(0, 1, 0).scale(2).name("pine-hero");
    expect(tree.toJSON()).toMatchObject({ kind: "group", name: "pine-hero", position: [5, 1, 4], rotation: [0, 1, 0], scale: 2 });
    expect(tree.sourceNode.kind).toBe("procedural-tree");
  });

  it("world.forest lowers to instanced bark and leaf draws per species covering every placed tree", async () => {
    const forest = world.forest({ id: "mount-forest", species: ["oak", "pine"], count: 40, seed: 11, bounds: { min: [-30, -30], max: [30, 30] } });
    const parts = primitiveChildren(forest.toJSON());
    expect(parts.length).toBeGreaterThanOrEqual(2);
    for (const part of parts) expect(part.name).toMatch(/^mount-forest-(oak|pine)-(bark|leaves)$/);
    const barkInstances = parts.filter((part) => part.name!.endsWith("-bark")).reduce((sum, part) => sum + (part.instances?.length ?? 0), 0);
    expect(barkInstances).toBe(forest.placement.count);

    const { items, degradations } = await compiledRenderItems([forest]);
    expect(degradations.filter((d) => /unknown to the compiler/.test(d.message))).toEqual([]);
    expect(items.length).toBeGreaterThanOrEqual(parts.length);
  });

  it("world.roadSpline lowers to road, guardrail and pier meshes with overridable materials", async () => {
    const road = world.roadSpline({ id: "mount-road", points: [[0, 0, 0], [20, 0, 4], [40, 6, 0], [60, 0, -6]], guardrails: true });
    const parts = primitiveChildren(road.toJSON());
    expect(parts.map((part) => part.name)).toContain("mount-road-road");
    expect(parts.find((part) => part.name === "mount-road-guardrails")).toBeDefined();

    const custom = world.roadSpline({ id: "custom-road", points: [[0, 0, 0], [10, 0, 0]], guardrails: false, roadMaterial: { color: "#111111", roughness: 0.9 } });
    const customParts = primitiveChildren(custom.toJSON());
    expect(customParts.map((part) => part.name)).toEqual(["custom-road-road"]);
    expect(customParts[0]!.material).toMatchObject({ color: "#111111" });

    const { items } = await compiledRenderItems([road]);
    expect(items.length).toBeGreaterThanOrEqual(parts.length);
  });
});

describe("generator-only world builders fail fast instead of being dropped", () => {
  const generators: readonly [string, () => unknown][] = [
    ["world.clouds", () => world.clouds()],
    ["world.waterfall", () => world.waterfall()],
    ["world.interactiveGrass", () => world.interactiveGrass({ count: 100 })],
    ["world.city", () => world.city({ seed: 4, size: 80 })],
    ["world.livingTree", () => world.livingTree()],
    ["world.underwater", () => world.underwater()],
    ["weather.rain", () => weather.rain()],
    ["effects.tireTrails", () => effects.tireTrails()],
    ["effects.tornado", () => effects.tornado()],
    ["world.snapshot", () => world.snapshot("before-storm")]
  ];

  for (const [api, build] of generators) {
    it(`${api} is rejected by scene().add and group() with a message naming the builder`, () => {
      const builder = build();
      expect(() => scene().add(builder as never)).toThrow(new RegExp(`scene\\(\\)\\.add: ${api.replace(".", "\\.")}\\(`));
      expect(() => scene({ children: [builder as never] })).toThrow(/not a scene node/);
      expect(() => group("holder", [builder as never])).toThrow(/group\(name, children\)/);
    });
  }

  it("the types already keep generator-only builders out of scene().add", () => {
    const s = scene();
    // @ts-expect-error world.clouds is generator-only
    expect(() => s.add(world.clouds())).toThrow();
    // @ts-expect-error world.waterfall is generator-only
    expect(() => s.add(world.waterfall())).toThrow();
    // @ts-expect-error weather.rain is generator-only
    expect(() => s.add(weather.rain())).toThrow();
    // @ts-expect-error world.city is generator-only
    expect(() => s.add(world.city({ seed: 1, size: 60 }))).toThrow();
    s.add(world.tree({ seed: 1 }));
    expect(s.toJSON().nodes.map((node) => node.kind)).toEqual(["group"]);
  });
});
