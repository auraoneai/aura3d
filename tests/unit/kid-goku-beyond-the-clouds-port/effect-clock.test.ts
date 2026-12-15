import { expect, it } from "vitest";
import { CUMULUS_VFX_LIVE_CAP, cumulusVfxPresets, stepCumulusFrame } from "../../../examples/kid-goku-beyond-the-clouds-port/art/vfx";
import { ProductionEffectSystem, type AppLike } from "../../../packages/engine/src/production-runtime/effects/ProductionEffectSystem";

it("expires repeated Cumulus pearl bursts without advancing a zero-delta capture", () => {
  const callbacks = new Set<Parameters<AppLike["onFrame"]>[0]>();
  const app = {
    scene: { nodes: [] },
    onFrame(callback) {
      callbacks.add(callback);
      return () => { callbacks.delete(callback); };
    },
    step(dt = 0) {
      for (const callback of [...callbacks]) callback({ dt });
    }
  } satisfies AppLike & { step(dt?: number): void };
  const effects = new ProductionEffectSystem(app, { tier: "high" });
  const layer = cumulusVfxPresets()["pearl-spark"].layers.find(item => item.type === "emitter");
  try {
    if (!layer || typeof layer.count !== "number" || !Array.isArray(layer.life)) throw new Error("Missing pearl emitter");
    const lifetime = [Number(layer.life[0]), Number(layer.life[1])] as const;
    stepCumulusFrame(app, 0);
    for (let i = 0; i < 32; i++) {
      const id = "pearl-" + i;
      effects.addInstance(id, {
        kind: "effect", effect: "particles", id, particleCount: layer.count, emissionRate: 0,
        burst: layer.count, lifetime, speed: 0, gravity: 0
      });
      const live = effects.liveCount();
      expect(live).toBeGreaterThan(0);
      expect(live).toBeLessThanOrEqual(CUMULUS_VFX_LIVE_CAP);
      stepCumulusFrame(app, 0);
      expect(effects.liveCount()).toBe(live);
      for (let f = 0; f < 15; f++) stepCumulusFrame(app, 1 / 60);
    }
    for (let f = 0; f < 60; f++) stepCumulusFrame(app, 1 / 60);
    expect(effects.liveCount()).toBe(0);
  } finally {
    effects.dispose();
  }
});
