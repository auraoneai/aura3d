import type { CameraPose } from "./presentation";
import { FIXED_DT } from "./sim";

interface ValleyRenderer {
  readonly camera?: {
    setPose(pose: { position: [number, number, number]; target: [number, number, number]; fov: number }, options: { cut: boolean }): void;
  };
  stepAsync(dt: number): Promise<void>;
  precompile?(): Promise<unknown>;
  renderTermination?(): { readonly state: string } | undefined;
}

// A stationary pose reuses the same palette texture. Draw moving poses of
// every rig so both sides of the palette swap are resident before play.
export async function warmValleyActors(
  app: ValleyRenderer,
  opening: CameraPose,
  aspect: number,
  present: (offset: number) => void
): Promise<void> {
  const camera = app.camera;
  const disposed = () => app.renderTermination?.()?.state === "disposed";
  const terminated = () => {
    const state = app.renderTermination?.()?.state;
    return state === "disposed" || state === "failed" || state === "device-lost";
  };
  if (!camera || terminated()) return;
  // At a 90° vertical FOV, fit the ±40 m camp spread even in portrait.
  const eyeZ = -35 - 42 / Math.max(0.2, Math.min(1, aspect));
  const overview = () => camera.setPose({ position: [0, 4, eyeZ], target: [0, 4, 0], fov: 90 }, { cut: true });
  try {
    overview();
    await app.stepAsync(0);
    if (terminated()) return;
    // Keep the flanking camps in view while their WebGPU pipelines compile.
    await app.precompile?.();
    for (const offset of [FIXED_DT, 2 * FIXED_DT]) {
      if (terminated()) return;
      present(offset);
      overview();
      // The engine ticks wildlife clips. The standalone game loop is still stopped.
      await app.stepAsync(FIXED_DT);
    }
  } finally {
    if (!disposed()) {
      present(0);
      camera.setPose({
        position: [opening.posX, opening.posY, opening.posZ],
        target: [opening.lookX, opening.lookY, opening.lookZ],
        fov: opening.fov
      }, { cut: true });
    }
  }
}
