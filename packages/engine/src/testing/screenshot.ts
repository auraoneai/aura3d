import type { AuraApp, AuraScreenshot } from "../agent-api/index.js";

/**
 * Resolves with `app.screenshot()`: the current canvas as a PNG data URL with its pixel width and height. It adds
 * nothing to that call except a promise, so render a frame first.
 *
 * @example
 * import { createAuraApp, primitives, scene } from "@aura3d/engine";
 * import { assertAuraScreenshotNotBlank, captureAuraAppScreenshot } from "@aura3d/engine/devtools";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene().add(primitives.box({ name: "crate" })), autoStart: false });
 * void app.ready().then(async () => {
 *   app.step(1 / 60);
 *   const shot = await captureAuraAppScreenshot(app);
 *   assertAuraScreenshotNotBlank(shot);
 *   console.log(shot.width, shot.height, shot.dataUrl.length);
 * });
 */
export async function captureAuraAppScreenshot(app: AuraApp): Promise<AuraScreenshot> {
  return app.screenshot();
}

/**
 * Throws an `Error` when a screenshot has zero width or height, or when its `dataUrl` is not a PNG data URL. It
 * checks the size and the format only and does not look at the pixels, so a uniformly black image passes.
 *
 * @example
 * import { createAuraApp, primitives, scene } from "@aura3d/engine";
 * import { assertAuraScreenshotNotBlank } from "@aura3d/engine/devtools";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene().add(primitives.box({ name: "crate" })), autoStart: false });
 * void app.ready().then(() => {
 *   app.step(1 / 60);
 *   assertAuraScreenshotNotBlank(app.screenshot());
 * });
 */
export function assertAuraScreenshotNotBlank(screenshot: AuraScreenshot): void {
  if (screenshot.width <= 0 || screenshot.height <= 0) throw new Error("Aura3D screenshot is blank because width or height is zero.");
  if (!screenshot.dataUrl.startsWith("data:image/png")) throw new Error("Aura3D screenshot must be a PNG data URL.");
}
