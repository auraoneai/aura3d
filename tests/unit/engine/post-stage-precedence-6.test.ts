import { describe, expect, it } from "vitest";
import "../../../packages/rendering/src/lanes/prd03";
import { createRootPostPipeline, resolvePostStagePrecedence } from "../../../packages/engine/src/agent-api/postBridge";
import { effects, looks, scene } from "../../../packages/engine/src/agent-api/index";
import { DEFAULT_AMBIENT_OCCLUSION_NODE, DEFAULT_BLOOM_NODE } from "../../../packages/engine/src/agent-api/app/visualDefaults";
import type { AuraSceneNode, AuraSceneSnapshot } from "../../../packages/engine/src/agent-api/index";
import type { AuraQualityTierSettings } from "../../../packages/rendering/src/contracts/quality";

/**
 * 6.0 engine gap 1 (POST_DUPLICATE_STAGE): a look preset and the game both supplying AO or bloom used to resolve by
 * scene order (the look group came first, so Aura FC lost its own AO and bloom). The bridge now resolves every
 * single-node stage by source: authored app/scene effect > look > 6.0 default, in any order, and reports the winner.
 */
const tier = { bloomMipLevels: 3, minRenderScale: 1 } as unknown as AuraQualityTierSettings;
const camera = { near: 0.1, far: 200, mode: "perspective" };

const lookBloom = { intensity: 0.11, threshold: 0.97 };
const look = () => looks.preset("outdoor-day", { post: { bloom: lookBloom } }).toJSON() as AuraSceneNode;
const gameAo = () => effects.ambientOcclusion({ name: "fc-ao", intensity: 0.9, radius: 1.0 }).toJSON() as AuraSceneNode;
const gameBloom = () => effects.bloom({ name: "fc-bloom", intensity: 0.6, threshold: 0.8 }).toJSON() as AuraSceneNode;

function pipeline(nodes: readonly AuraSceneNode[]) {
  return createRootPostPipeline({ nodes } as unknown as AuraSceneSnapshot, camera, undefined, tier);
}

describe("6.0 post stage precedence: authored > look > default, regardless of order", () => {
  it("the look's AO/bloom do not override the game's when the look group comes first (the Aura FC case)", () => {
    const lookFirst = pipeline([look(), gameAo(), gameBloom()]);
    const lookLast = pipeline([gameAo(), gameBloom(), look()]);
    for (const result of [lookFirst, lookLast]) {
      expect((result.options.ao as { radius: number }).radius).toBeCloseTo(1.0, 6);
      expect((result.options.ao as { intensity: number }).intensity).toBeCloseTo(0.9, 6);
      expect((result.options.bloom as { intensity: number }).intensity).toBeCloseTo(0.6, 6);
      expect((result.options.bloom as { threshold: number }).threshold).toBeCloseTo(0.8, 6);
    }
    expect(lookFirst.options.ao).toEqual(lookLast.options.ao);
    expect(lookFirst.options.bloom).toEqual(lookLast.options.bloom);
  });

  it.each(["cinematicBloom", "neonBloom"] as const)("%s preserves game-authored bloom controls in the post chain", (factory) => {
    const controls = { knee: 0.45, scatter: 0.63, threshold: 1, clampLuminance: 12 };
    const bloom = effects[factory]({ name: "game bloom", radius: 0.62, ...controls }).toJSON();
    expect(bloom.name).toBe("game bloom");
    expect(pipeline([bloom]).options.bloom).toMatchObject(controls);
  });

  it("reports which node won each stage and why", () => {
    const { diagnostics } = pipeline([look(), gameAo(), gameBloom()]);
    const dup = diagnostics.filter((d) => d.code === "POST_DUPLICATE_STAGE");
    const ao = dup.find((d) => d.effect === "S2-gtao");
    const bloom = dup.find((d) => d.effect === "S9-bloom");
    expect(ao?.winner).toEqual({ effect: "ambient-occlusion", name: "fc-ao", source: "authored" });
    expect(ao?.dropped).toEqual([{ effect: "ambient-occlusion", name: "look ambient occlusion", source: "look" }]);
    expect(ao?.message).toMatch(/"fc-ao" \(ambient-occlusion, authored\) drives it/);
    expect(ao?.message).toMatch(/authored > look > 6\.0 default/);
    expect(bloom?.winner).toMatchObject({ name: "fc-bloom", source: "authored" });
    expect(bloom?.dropped).toEqual([{ effect: "bloom", name: "look bloom", source: "look" }]);
  });

  it("the look's stage wins over a 6.0 default in either order", () => {
    const lookOnly = pipeline([look()]).options;
    expect(lookOnly.bloom).toMatchObject(lookBloom);
    for (const nodes of [[DEFAULT_AMBIENT_OCCLUSION_NODE, DEFAULT_BLOOM_NODE, look()], [look(), DEFAULT_AMBIENT_OCCLUSION_NODE, DEFAULT_BLOOM_NODE]]) {
      const { options, diagnostics } = pipeline(nodes as AuraSceneNode[]);
      expect(options.bloom).toEqual(lookOnly.bloom);
      expect(options.ao).toEqual(lookOnly.ao);
      expect((options.ao as { falloff: number }).falloff).not.toBeCloseTo(DEFAULT_AMBIENT_OCCLUSION_NODE.falloff as number, 3);
      const ao = diagnostics.find((d) => d.code === "POST_DUPLICATE_STAGE" && d.effect === "S2-gtao");
      expect(ao?.winner?.source).toBe("look");
      expect(ao?.dropped?.[0]?.source).toBe("default");
    }
  });

  it("an authored contactOcclusion beats the look's ambientOcclusion (source before the S2 AO-over-contact rule)", () => {
    const contact = effects.contactOcclusion({ name: "game-contact", radius: 0.25 }).toJSON() as AuraSceneNode;
    const { options } = pipeline([look(), contact]);
    expect((options.ao as { radius: number }).radius).toBeCloseTo(0.25, 6);
  });

  it("looks.nodes() children (no aura-look group) still count as the look's", () => {
    const flat = looks.nodes("outdoor-day", { post: { bloom: lookBloom } }).map((b) => b.toJSON() as AuraSceneNode);
    expect(pipeline(flat).options.bloom).toMatchObject(lookBloom);
    const { options } = pipeline([...flat, gameBloom()]);
    expect((options.bloom as { intensity: number }).intensity).toBeCloseTo(0.6, 6);
  });

  it("same source keeps the first in scene order and says so", () => {
    const a = effects.bloom({ name: "first", intensity: 0.2 }).toJSON() as AuraSceneNode;
    const b = effects.bloom({ name: "second", intensity: 0.7 }).toJSON() as AuraSceneNode;
    const { nodes, diagnostics } = resolvePostStagePrecedence([a, b], [a, b]);
    expect(nodes).toEqual([a]);
    expect(diagnostics[0]?.message).toMatch(/first in scene order/);
  });

  it("a scene with one node per stage is returned untouched (no diagnostics, same array)", () => {
    const nodes = scene().add(effects.bloom({ intensity: 0.3 })).add(effects.ambientOcclusion()).toJSON().nodes;
    const result = resolvePostStagePrecedence(nodes, nodes);
    expect(result.nodes).toBe(nodes);
    expect(result.diagnostics).toEqual([]);
  });
});
