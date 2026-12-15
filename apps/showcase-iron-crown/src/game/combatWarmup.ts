import type { AuraApp } from "@aura3d/engine";
import { FLIPBOOK_VFX_IDS, SLASH_ARC_IDS } from "./arena";

/**
 * A block uses a different atlas from a hit. A special can still be
 * lighting the arena when the hit lands, changing the lighting program
 * for every lit surface. Draw all three states behind the loading veil.
 */
export async function warmCombat(
  app: Pick<AuraApp, "nodes" | "effects">,
  reducedFlash: boolean,
  signal: AbortSignal,
  step: (seconds: number) => void,
  settle: () => Promise<unknown>
): Promise<void> {
  const effects = app.effects;
  if (!effects || signal.aborted) return;
  const restore: (() => void)[] = [];
  try {
    const ids = reducedFlash ? [FLIPBOOK_VFX_IDS.dust] : [...Object.values(FLIPBOOK_VFX_IDS), ...Object.values(SLASH_ARC_IDS)];
    for (const id of ids) {
      const node = app.nodes.get(id);
      if (!node) continue;
      node.setPosition(0, 1, 0);
      restore.push(() => { node.setPosition(0, -40, 0); });
    }
    for (const kind of ["ic-guard-ember", "ic-special-burst", "ic-forge-spark"]) {
      const burst = effects.burst(kind, [0, 1, 0], { camera: false, count: 1, seed: 0 });
      restore.push(() => { burst.stop(); });
      // Emitters advance only on positive timesteps. With flash disabled
      // the three presets share one lighting state, so settle them together.
      if (reducedFlash && kind !== "ic-forge-spark") continue;
      step(1 / 60);
      await settle();
      if (signal.aborted) return;
    }
  } finally {
    if (!signal.aborted) {
      for (const reset of restore) reset();
      // stop() removes particles but the independent point lights finish
      // their decay (special 300 ms, hit 120 ms) on the renderer clock.
      if (!reducedFlash) for (let i = 0; i < 6; i++) step(0.05);
      step(0);
    }
  }
}
