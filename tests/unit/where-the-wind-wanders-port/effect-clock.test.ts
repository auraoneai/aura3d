import { expect, it } from "vitest";
import { createWindRenderClock } from "../../../examples/where-the-wind-wanders-port/presentation";
import { createWindVfx } from "../../../examples/where-the-wind-wanders-port/vfx";
import { createAppEffects } from "../../../packages/engine/src/agent-api/vfx/effects-api";
import { ProductionEffectSystem, type AppLike } from "../../../packages/engine/src/production-runtime/effects/ProductionEffectSystem";

it("retires letter and footfall bursts during a walk and preserves them on a paused redraw", () => {
  const listeners = new Set<Parameters<AppLike["onFrame"]>[0]>();
  const onFrame: AppLike["onFrame"] = listener => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  const system = new ProductionEffectSystem({ scene: { nodes: [] }, onFrame }, { tier: "high" });
  const effects = createAppEffects({ onFrame } as never, system);
  const wind = createWindVfx({ effects } as never, { low: false, reducedMotion: () => false, reducedFlash: () => false });
  const delta = createWindRenderClock();
  function draw(time: number) {
    const dt = delta(time);
    for (const listener of [...listeners]) listener({ dt });
  }
  try {
    for (let step = 0; step < 48; step++) {
      wind.footfall([step, 0, 0], step % 2 === 0);
      if (step % 12 === 0) wind.letterFound([step, 1, 0]);
      const live = system.liveCount();
      expect(live).toBeGreaterThan(0);
      // At most one 44-particle letter burst and four overlapping footsteps.
      expect(live).toBeLessThanOrEqual(44 + 4 * 5);
      draw(step / 4);
      expect(system.liveCount()).toBe(live);
      draw((step + 1) / 4);
    }
    draw(15);
    expect(system.liveCount()).toBe(0);
  } finally {
    system.dispose();
  }
});
