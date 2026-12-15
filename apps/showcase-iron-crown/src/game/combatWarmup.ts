import type { AuraApp } from "@aura3d/engine";
import { FLIPBOOK_VFX_IDS, SLASH_ARC_IDS } from "./arena";
import { KO_SCORCH_ID, SCORCH_PARKED, scorchAt } from "./flareScorch";

/**
 * A block uses a different atlas from a hit. A special can still be
 * lighting the arena when the hit lands, changing the lighting program
 * for every lit surface. A knockout adds a third light, a floor decal
 * and a post pulse. Draw these states behind the loading veil.
 */
export async function warmCombat(
  app: Pick<AuraApp, "nodes" | "effects">,
  reducedFlash: boolean,
  signal: AbortSignal,
  step: (seconds: number) => void,
  settle: () => Promise<unknown>,
  pulse: (on: boolean) => void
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
    for (const kind of ["ic-guard-ember", "ic-special-burst", "ic-forge-spark", "ic-ko-shower", "ic-win-confetti"]) {
      if (kind === "ic-ko-shower") {
        const scorch = app.nodes.get(KO_SCORCH_ID);
        if (scorch) {
          const at = scorchAt([0, 0, 0]);
          scorch.setPosition(at[0], at[1], at[2]);
          restore.push(() => { scorch.setPosition(SCORCH_PARKED[0], SCORCH_PARKED[1], SCORCH_PARKED[2]); });
        }
        restore.push(() => pulse(false));
        pulse(true);
      }
      const burst = effects.burst(kind, [0, 1, 0], { camera: false, count: 1, seed: 0 });
      restore.push(() => { burst.stop(); });
      // Emitters advance only on positive timesteps. With flash disabled
      // all presets share one lighting state. Confetti adds no light.
      if (kind === "ic-ko-shower" || (reducedFlash && kind !== "ic-win-confetti")) continue;
      step(1 / 60);
      await settle();
      if (signal.aborted) return;
    }
  } finally {
    if (!signal.aborted) {
      for (const reset of restore) reset();
      // stop() removes particles but the independent point lights finish
      // their decay (special 300 ms, hit 120 ms, KO 450 ms) on the renderer clock.
      if (!reducedFlash) for (let i = 0; i < 10; i++) step(0.05);
      step(0);
    }
  }
}
