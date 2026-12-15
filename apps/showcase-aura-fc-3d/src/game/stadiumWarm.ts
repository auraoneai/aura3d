import { type ShotPose } from "./camera";
import { PITCH_HX, PITCH_HZ } from "./dims";

export type WarmHalf = -1 | 1;

/** Cover the full half, including the fans three metres behind the far touchline.
 * The aerial establishing shot alone leaves small skinned meshes far from the camera. */
export function halfPitchWarmPose(side: WarmHalf, aspect: number): ShotPose {
  const x = side * PITCH_HX / 2;
  const fov = 86;
  const radius = Math.max(PITCH_HZ + 5, (PITCH_HX / 2 + 2) / (aspect > 0 ? aspect : 1));
  const height = 3 + radius / Math.tan(fov * Math.PI / 360);
  return { eye: [x, height, 1], target: [x, 0, 0], fov };
}

/**
 * A moving skin alternates current and previous palette textures. The rigs
 * sample performance.now(), so stepping app time alone can repeat a pose.
 * Allow one motion sample between draws, including on a fast renderer.
 */
export async function warmStadiumMotion(
  app: { stepAsync(dt: number): Promise<void> },
  covered: () => boolean,
  selectHalf: (side: WarmHalf | null) => void
): Promise<void> {
  const dt = 1 / 30;
  try {
    for (const side of [-1, 1] as const) {
      if (!covered()) return;
      selectHalf(side);
      const started = performance.now();
      await app.stepAsync(dt);
      if (!covered()) return;
      const remaining = dt * 1000 - (performance.now() - started);
      if (remaining > 0) await new Promise<void>(resolve => setTimeout(resolve, Math.ceil(remaining)));
      if (!covered()) return;
      await app.stepAsync(dt);
    }
  } finally {
    selectHalf(null);
  }
}
