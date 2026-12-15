import type { CameraPose } from "./presentation";

interface ValleyRenderer {
  readonly camera?: {
    setPose(pose: { position: [number, number, number]; target: [number, number, number]; fov: number }, options: { cut: boolean }): void;
  };
  stepAsync(dt: number): Promise<void>;
  renderTermination?(): { readonly state: string } | undefined;
}

// The shoulder view misses the flanking camps. Draw their animated rigs once
// behind the loading screen so the first turn doesn't allocate skin palettes
// and WebGPU pipelines. The normal shader warmup follows at the opening pose.
export async function warmValleyActors(app: ValleyRenderer, opening: CameraPose, aspect: number): Promise<void> {
  const camera = app.camera;
  if (!camera) return;
  // At a 90° vertical FOV, fit the ±40 m camp spread even in portrait.
  const eyeZ = -35 - 42 / Math.max(0.2, Math.min(1, aspect));
  try {
    camera.setPose({ position: [0, 4, eyeZ], target: [0, 4, 0], fov: 90 }, { cut: true });
    await app.stepAsync(0);
  } finally {
    if (app.renderTermination?.()?.state !== "disposed") {
      camera.setPose({
        position: [opening.posX, opening.posY, opening.posZ],
        target: [opening.lookX, opening.lookY, opening.lookZ],
        fov: opening.fov
      }, { cut: true });
    }
  }
}
