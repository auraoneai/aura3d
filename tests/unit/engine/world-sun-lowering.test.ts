/** `world.biome` and `world.timeOfDay` light the scene with an ordinary sun light node. */
import { describe, expect, it } from "vitest";
import { createAuraApp, environments, primitives, scene, world } from "@aura3d/engine";
import "../../../packages/engine/src/lanes/prd10";
import { flattenSceneNodes } from "../../../packages/engine/src/agent-api/sceneMathCore";
import { noteSceneSunOwner } from "../../../packages/engine/src/agent-api/sceneMath.lookLowering";
import { sunColorHex, worldSunId } from "../../../packages/engine/src/agent-api/world/sunLowering";
import type { AuraLightNode } from "../../../packages/engine/src/agent-api/nodes/types";

const suns = (nodes: ReturnType<typeof flattenSceneNodes>) => nodes.filter((node): node is AuraLightNode => node.kind === "light");

describe("biome and time-of-day suns", () => {
  it("a biome adds one shadowed directional light in the direction of its sky's sun", () => {
    const [sun, ...rest] = suns(flattenSceneNodes(scene().add(world.biome("golden-hour")).toJSON().nodes));
    expect(rest).toHaveLength(0);
    expect(sun!.light).toBe("directional");
    expect(sun!.intensity).toBeGreaterThan(0);
    expect(sun!.shadow).toMatchObject({ cascades: expect.any(Number) });
    // Azimuth 250 degrees, elevation 9: the sky's convention is +Z at 0 degrees.
    const [x, y, z] = sun!.position!;
    expect(x).toBeLessThan(-0.8);
    expect(y).toBeCloseTo(Math.sin((9 * Math.PI) / 180), 3);
    expect(z).toBeLessThan(0);
  });

  it("an environment-only biome adds no light; a time of day owns the sun next to a biome", () => {
    expect(suns(flattenSceneNodes(scene().add(environments.outdoor()).toJSON().nodes))).toHaveLength(0);
    const pair = scene().add(world.biome("outdoor-day")).add(world.timeOfDay({ id: "tod-lowering", hour: 17, mode: "arc" })).toJSON().nodes;
    noteSceneSunOwner(pair);
    const both = suns(pair.flatMap((node) => flattenSceneNodes([node]))); // the app flattens root by root
    expect(both.map((light) => light.name)).toEqual([worldSunId("tod-lowering")]);
    const night = suns(flattenSceneNodes(scene().add(world.timeOfDay({ id: "tod-night", hour: 0, mode: "arc" })).toJSON().nodes));
    expect(night).toHaveLength(0);
    const evening = both[0]!, noon = suns(flattenSceneNodes(scene().add(world.timeOfDay({ id: "tod-noon", hour: 12, mode: "arc" })).toJSON().nodes))[0]!;
    expect(noon.position![1]).toBeGreaterThan(evening.position![1]!);
    expect(evening.position![0]).toBeLessThan(0); // west
    expect(parseInt(String(evening.color).slice(5, 7), 16)).toBeLessThan(parseInt(String(noon.color).slice(5, 7), 16));
  });

  it("the sun colour warms with lower temperatures", () => {
    expect(sunColorHex(6500)).toBe("#ffffff");
    const warm = sunColorHex(3000);
    expect(parseInt(warm.slice(1, 3), 16)).toBe(255);
    expect(parseInt(warm.slice(5, 7), 16)).toBeLessThan(140);
  });

  it("an app with a biome mounts headless and exposes the sun as a runtime node", async () => {
    const biome = world.biome("outdoor-day");
    const id = (biome.toJSON() as unknown as { id: string }).id;
    const app = createAuraApp(null as never, { scene: scene().add(biome).add(primitives.box()) } as never);
    await app.ready();
    expect(app.nodes.get(worldSunId(id))).toBeDefined();
    app.dispose();
  });
});
