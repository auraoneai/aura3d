// PRD-10 §6.3: a scope-"all" `world.biome` applies its C-13 post preset and `postOverrides` (EV, bloom, grade)
// through the shared post pipeline (both backends read the same `pipeline` bag); scope "environment" biomes do not.

import { beforeEach, describe, expect, it } from "vitest";
import { effects, looks, primitives, scene } from "../../../packages/engine/src/agent-api/index";
import { worldBiome } from "../../../packages/engine/src/agent-api/world/worldBiome";
const world = { biome: worldBiome };
import { createRootPostPipeline, recordAuthoredPostContext, resetAuthoredPostContext, resetSubmittedPostprocess } from "../../../packages/engine/src/agent-api/postBridge";
import { createProductionRuntimePostprocess } from "../../../packages/engine/src/agent-api/compiler/postprocess";
import { BIOME_POST_RIGS, withBiomePost } from "../../../packages/engine/src/agent-api/world/biomePost";
import { BIOME_RIGS } from "../../../packages/engine/src/agent-api/world/biomes";
import { prd03PostPresets } from "../../../packages/engine/src/agent-api/postPresets";
import type { AuraSceneSnapshot } from "../../../packages/engine/src/agent-api/nodes/types";
import { QUALITY_TIERS } from "@aura3d/rendering/contracts";
import { resolveQrFlags } from "@aura3d/engine-runtime/contracts";

const tier = QUALITY_TIERS.high;
const camera = { near: 0.1, far: 100, mode: "perspective" };
type Pipeline = { exposure: number; toneMapping: string; bloom?: { threshold: number; intensity: number }; grade?: { contrast: number; saturation: number; temperature: number; shadows: { b: number } } };

const biomeScene = (...extra: Parameters<ReturnType<typeof scene>["add"]>[0][]): AuraSceneSnapshot => {
  const b = scene().add(primitives.box()).add(world.biome("night-city"));
  for (const node of extra) b.add(node);
  return b.toJSON() as AuraSceneSnapshot;
};

beforeEach(() => {
  resetSubmittedPostprocess();
  resetAuthoredPostContext();
});

describe("world.biome postOverrides reach the post pipeline", () => {
  it("BIOME_RIGS reads its post columns from the shared table", () => {
    for (const [id, rig] of Object.entries(BIOME_RIGS)) {
      expect(rig.post).toBe(BIOME_POST_RIGS[id as keyof typeof BIOME_POST_RIGS].post);
      expect(rig.postOverrides).toEqual(BIOME_POST_RIGS[id as keyof typeof BIOME_POST_RIGS].postOverrides);
    }
  });

  it("night-city: neon-night preset exposure x 2^0.8, bloom threshold/strength and the teal-orange grade", () => {
    const options = createRootPostPipeline(biomeScene(), camera, undefined, tier).options as unknown as Pipeline;
    const presetExposure = prd03PostPresets["neon-night"].output.exposure ?? 1;
    expect(options.exposure).toBeCloseTo(presetExposure * Math.pow(2, 0.8), 5);
    expect(options.toneMapping).toBe("aces");
    expect(options.bloom?.threshold).toBeCloseTo(0.9);
    expect(options.bloom?.intensity).toBeCloseTo(0.12);
    expect(options.grade?.contrast).toBeCloseTo(1.08);
    expect(options.grade?.temperature).toBeGreaterThan(0);
    expect(options.grade?.shadows.b).toBeGreaterThan(1);
  });

  it("node overrides.post merge onto the rig (preset and EV)", () => {
    const snap = scene().add(primitives.box()).add(world.biome("outdoor-day", { post: { preset: "cinematic-film", exposureEv: -1 } })).toJSON() as AuraSceneSnapshot;
    const options = createRootPostPipeline(snap, camera, undefined, tier).options as unknown as Pipeline;
    expect(options.exposure).toBeCloseTo((prd03PostPresets["cinematic-film"].output.exposure ?? 1) * 0.5, 5);
    expect(options.toneMapping).toBe("agx");
  });

  it("an authored grade exposure and an authored output win", () => {
    const snap = biomeScene(effects.colorGrade({ exposure: 1.25 }));
    const options = createRootPostPipeline(snap, camera, { exposure: 2, toneMapping: "neutral" }, tier).options as unknown as Pipeline;
    expect(options.exposure).toBeCloseTo(2 * 1.25, 5);
    expect(options.toneMapping).toBe("neutral");
    // The biome's other grade fields stay under the authored exposure.
    expect(options.grade?.contrast).toBeCloseTo(1.08);
  });

  it("a look in the same scene keeps its stages and preset", () => {
    const withLook = createRootPostPipeline(biomeScene(looks.preset("outdoor-day")), camera, undefined, tier).options as unknown as Pipeline;
    const lookOnly = createRootPostPipeline(scene().add(primitives.box()).add(looks.preset("outdoor-day")).toJSON() as AuraSceneSnapshot, camera, undefined, tier).options as unknown as Pipeline;
    expect(withLook.exposure).toBeCloseTo(lookOnly.exposure, 6);
    expect(withLook.toneMapping).toBe(lookOnly.toneMapping);
    expect(withLook.bloom).toEqual(lookOnly.bloom);
  });

  it("scope environment (environments.* rooms) contributes no post", () => {
    const snap = scene().add(primitives.box()).add(world.biome("night-city", undefined, "environment")).toJSON() as AuraSceneSnapshot;
    expect(withBiomePost(snap)).toBe(snap);
    const options = createRootPostPipeline(snap, camera, undefined, tier).options as unknown as Pipeline;
    expect(options.exposure).toBe(1);
  });

  it("is idempotent and leaves biome-free scenes untouched", () => {
    const once = withBiomePost(biomeScene());
    expect(withBiomePost(once)).toBe(once);
    const plain = scene().add(primitives.box()).toJSON() as AuraSceneSnapshot;
    expect(withBiomePost(plain)).toBe(plain);
    expect(createRootPostPipeline(plain, camera, undefined, tier).options).toEqual(createRootPostPipeline(plain, camera, undefined, tier).options);
  });

  it("the compiler bag (both backends) carries the biome exposure and bloom on the v2 route", () => {
    recordAuthoredPostContext({ flags: resolveQrFlags({ options: ["post"] }), options: {} });
    const post = createProductionRuntimePostprocess(biomeScene(), [], 64, 64) as unknown as { pipeline?: Pipeline; bloom?: { threshold: number }; v2?: boolean };
    expect(post.v2).toBe(true);
    expect(post.pipeline?.exposure).toBeCloseTo((prd03PostPresets["neon-night"].output.exposure ?? 1) * Math.pow(2, 0.8), 5);
    expect(post.pipeline?.bloom?.threshold).toBeCloseTo(0.9);
    expect(post.bloom).toBeDefined();
  });

  it("the submitted tone pass (WebGPU tone-maps from it) names the preset's operator and exposure", () => {
    recordAuthoredPostContext({ flags: resolveQrFlags({ options: ["post"] }), options: {} });
    const snap = scene().add(primitives.box()).add(world.biome("golden-hour")).toJSON() as AuraSceneSnapshot;
    const post = createProductionRuntimePostprocess(snap, [], 64, 64) as unknown as { pipeline?: Pipeline; toneMapping?: { operator?: string; exposure?: number } };
    expect(post.toneMapping?.operator).toBe("agx");
    expect(post.toneMapping?.operator).toBe(post.pipeline?.toneMapping);
    expect(post.toneMapping?.exposure).toBeCloseTo(Math.pow(2, 0.3), 5);
  });
});
