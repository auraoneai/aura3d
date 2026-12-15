import { expect, it } from "vitest";
import { HEATSINK_VFX, HEATSINK_VFX_MAX_LIVE, HEATSINK_VFX_PRESETS, stepHeatsinkFrame } from "../../../examples/heatsink-port/art/vfx";
import { ProductionEffectSystem, type AppLike } from "../../../packages/engine/src/production-runtime/effects/ProductionEffectSystem";

it("freezes paused checkpoint bursts and retires them during the race", () => {
  const frames = new Set<Parameters<AppLike["onFrame"]>[0]>();
  const app = {
    scene: { nodes: [] },
    onFrame(listener) {
      frames.add(listener);
      return () => { frames.delete(listener); };
    },
    step(dt = 0) {
      for (const listener of [...frames]) listener({ dt });
    }
  } satisfies AppLike & { step(dt?: number): void };

  const effects = new ProductionEffectSystem(app, { tier: "high" });
  const emitter = HEATSINK_VFX_PRESETS[HEATSINK_VFX.checkpoint].layers.find(layer => layer.type === "emitter");
  try {
    if (typeof emitter?.count !== "number" || typeof emitter.life !== "number") throw new Error("Missing checkpoint emitter");
    for (let checkpoint = 0; checkpoint < 32; checkpoint++) {
      const id = "checkpoint-" + checkpoint;
      effects.addInstance(id, {
        id, kind: "effect", effect: "particles", emissionRate: 0,
        particleCount: emitter.count, burst: emitter.count, lifetime: [emitter.life, emitter.life], speed: 0, gravity: 0
      });
      const live = effects.liveCount();
      expect(live).toBeGreaterThan(0);
      expect(live).toBeLessThanOrEqual(HEATSINK_VFX_MAX_LIVE);
      for (let frame = 0; frame < 30; frame++) stepHeatsinkFrame(app, 0);
      expect(effects.liveCount()).toBe(live);
      for (let frame = 0; frame < 12; frame++) stepHeatsinkFrame(app, 1 / 60);
    }
    for (let frame = 0; frame < 60; frame++) stepHeatsinkFrame(app, 1 / 60);
    expect(effects.liveCount()).toBe(0);
  } finally {
    effects.dispose();
  }
});
