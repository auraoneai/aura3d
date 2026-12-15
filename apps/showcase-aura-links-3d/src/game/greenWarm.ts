import type { AuraApp } from "@aura3d/engine";
import type { HoleTerrain } from "./types";

/**
 * The tee and aerial shots can miss the gallery behind the green. Look
 * across the cup in both directions and submit each shot before changing
 * the camera. No game events, scores, audio or shot inputs are involved.
 */
export async function warmGreen(
  app: Pick<AuraApp, "camera" | "effects" | "stepAsync">,
  terrain: HoleTerrain,
  current: () => boolean,
  settle: () => Promise<unknown>
): Promise<void> {
  const [x, y, z] = terrain.cup;
  for (const side of [-1, 1]) {
    if (!app.camera || !current()) return;
    const px = x + side * Math.sin(terrain.lineYaw) * 36;
    const pz = z + side * Math.cos(terrain.lineYaw) * 36;
    app.camera.setPose({
      position: [px, Math.max(y, terrain.height(px, pz)) + 14, pz],
      target: [x, y, z], up: [0, 1, 0], fov: 64
    }, { cut: true });
    await app.stepAsync(0);
  }
  if (!current() || !app.effects || app.effects.runtime === "off") return;
  // The ring's short point light changes the lit materials on the whole
  // course. Render that variant before the first putt, then expire the light.
  const burst = app.effects.burst("links-holeout-ring", [x, y + 0.02, z], { camera: false, count: 1, seed: 0 });
  try {
    await app.stepAsync(1 / 60);
    if (current()) await settle();
  } finally {
    if (current()) {
      burst.stop();
      // The point light is independent of the particle handle and lasts 300 ms.
      for (let i = 0; i < 6 && current(); i++) await app.stepAsync(0.05);
    }
  }
}
