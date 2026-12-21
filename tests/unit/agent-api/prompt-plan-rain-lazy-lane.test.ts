// The cinematic prompt plan compiles before any app exists. With the lean root entry the prd07 effects lane (which
// provides the C-20 particle slot) loads only at app boot, so the plan's slot check rejected its rain (and the C-21/C-13
// wet reflection) and the scene never had a rain node. Availability now counts the lanes the boot loads on demand.
// Order matters: the first case runs before any lane is cached in this file.

import { describe, expect, it } from "vitest";
import { createAuraApp, defineAuraAssets, definePromptPlan, compilePromptPlan, groups } from "../../../packages/engine/src/public/index";
import { prd07SystemFor } from "../../../packages/engine/src/agent-api/vfx/effects-api";
import { particleRenderHookSlot } from "@aura3d/rendering/contracts";
import type { AuraEffectNode } from "../../../packages/engine/src/agent-api/nodes/types";

const assets = defineAuraAssets({
  robot: { type: "model", format: "glb", url: "/aura-assets/robot.12345678.glb", bounds: [1, 2, 1], hash: "sha256-test" }
});

const cinematic = () => definePromptPlan({
  sceneType: "cinematic-scene",
  subject: { asset: assets.robot, label: "robot hero" },
  style: "rainy neon alley",
  camera: { preset: "cinematic-dolly" },
  lighting: { preset: "neon-practicals" },
  effects: ["rain", "fog", "bloom", "wet-reflection"],
  acceptanceCriteria: ["hero asset visible", "rain visible", "wet floor visible"]
} as const);

describe("cinematic prompt plan rain with lazily loaded lanes", () => {
  it("compiles the rain node before the effects lane loads, and the headless app simulates and submits it", async () => {
    expect(particleRenderHookSlot.provided).toBe(false); // the lane is not loaded yet: the bug's precondition
    const compiled = compilePromptPlan(cinematic());
    const flat = groups.flatten(compiled.scene.toJSON().nodes);
    const rain = flat.find((node): node is AuraEffectNode => node.kind === "effect" && node.effect === "rain");
    expect(rain?.name).toBe("prompt rain");
    expect(flat.some((node) => node.kind === "effect" && node.effect === "screen-space-reflections")).toBe(true);
    expect(compiled.report.visualSystems).toContain("effect:rain");

    const app = createAuraApp(null, { autoStart: false, scene: compiled.scene });
    await app.ready();
    expect(particleRenderHookSlot.provided).toBe(true);
    app.step(1 / 60);
    app.step(1 / 60);
    const system = prd07SystemFor(app)!;
    expect(system.emitterIds()).toContain("prompt rain");
    const effectsDiag = (app.diagnostics() as unknown as { effects: { nodes: { id: string; consumer: string; live: number; sim: string }[] } }).effects;
    const rainDiag = effectsDiag.nodes.find((node) => node.id === "prompt rain");
    expect(rainDiag).toMatchObject({ consumer: "particle-pass", sim: "procedural" });
    expect(rainDiag!.live).toBeGreaterThan(1000);

    // The particle pass input: the rain volume reaches the render hook as a streak batch with live instances.
    const batches: { key: string; atlas?: string; live: number }[] = [];
    let next = 0;
    const hook = {
      upsertBatch: (desc: { key?: string; atlasKey?: string }) => ({ id: ++next, desc }),
      writeInstances: (h: { desc: { key?: string; atlasKey?: string } }, _data: Float32Array, live: number) => { batches.push({ key: String(h.desc.key), atlas: h.desc.atlasKey, live }); },
      removeBatch: () => {}
    };
    system.feed(hook as never);
    expect(batches.some((batch) => batch.live > 1000)).toBe(true);
    app.dispose();
  }, 60000);

  it("A3D_QR_VFX off still rejects rain honestly", () => {
    const prev = process.env.A3D_QR_VFX;
    process.env.A3D_QR_VFX = "0";
    try {
      const compiled = compilePromptPlan(cinematic());
      expect(groups.flatten(compiled.scene.toJSON().nodes).some((node) => node.kind === "effect" && node.effect === "rain")).toBe(false);
    } finally {
      if (prev === undefined) delete process.env.A3D_QR_VFX; else process.env.A3D_QR_VFX = prev;
    }
  });
});
