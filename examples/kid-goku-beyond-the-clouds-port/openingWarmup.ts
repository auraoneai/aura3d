import { at, type V3 } from "./course";
import { COIN_POOL_CAP } from "./art/proceduralModels";
import type { Chapter } from "./chapter";

interface OpeningNode {
  snapshot(): { position: V3; visible: boolean };
  setPosition(x: number, y: number, z: number): unknown;
  setVisible(value: boolean): unknown;
}

interface OpeningView { position: V3; target: V3; fov: number }

/**
 * The title flyover misses the roast pickup and rolling boulders. Their
 * materials, warning decals and pickup effects would first upload mid-run.
 * Stage the opening encounters in one camera cut while the loader covers
 * the canvas. This does not tick the game, its event queue or its presenter.
 */
export async function warmOpening(
  chapter: Chapter,
  camera: { presented(): OpeningView; setPose(view: OpeningView, opts: { cut: boolean }): void },
  node: (id: string) => OpeningNode | undefined,
  burst: (kind: string, position: V3) => { stop(options: { immediate: boolean }): void } | undefined,
  draw: (dt: number) => void,
  precompile: () => Promise<unknown> | undefined,
  signal: AbortSignal
): Promise<void> {
  const { position, target, fov } = camera.presented();
  const staged: { handle: OpeningNode; position: V3; visible: boolean }[] = [];
  const bursts: NonNullable<ReturnType<typeof burst>>[] = [];
  const ids = [
    "sky-cloud", "staff", "meat-0", "ptera-body-0", "warn-dive-0",
    "vfx-log-dust", "vfx-cloud-wake", "vfx-orb-spark",
    ...chapter.balls.slice(0, 2).map(({ star }) => `ball-${star}`),
    ...chapter.boulders.slice(0, 2).flatMap((_, i) => [`boulder-${i}`, `warn-boulder-${i}`]),
    ...Array.from({ length: COIN_POOL_CAP }, (_, i) => `sky-coin-${i}`)
  ];
  try {
    camera.setPose({ position: at(0, 0, 5), target: at(16, 0, 1), fov: 60 }, { cut: true });
    for (const id of ids) {
      const handle = node(id);
      if (!handle) continue;
      const before = handle.snapshot();
      const i = staged.length;
      staged.push({ handle, position: before.position, visible: before.visible });
      handle.setPosition(...at(13 + Math.floor(i / 4) * 2, (i % 4 - 1.5) * 1.4, 1.3));
      handle.setVisible(true);
    }
    for (const kind of ["pearl-spark", "landing-dust", "cloud-puff", "speed-lines"]) {
      const effect = burst(kind, at(10, 0, 2));
      if (effect) bursts.push(effect);
    }
    // The first particle draw requests the sprite sheets and may still use
    // a soft dot. Keep the emitters alive through decoding, then submit the
    // actual textures without advancing their lifetimes or the simulation.
    draw(1 / 60);
    await precompile();
    if (!signal.aborted) draw(0);
  } finally {
    // Host disposal releases the scene and effects and invalidates all handles.
    if (!signal.aborted) {
      for (const effect of bursts) effect.stop({ immediate: true });
      for (const entry of staged) {
        entry.handle.setPosition(...entry.position);
        entry.handle.setVisible(entry.visible);
      }
      camera.setPose({ position, target, fov }, { cut: true });
    }
  }
}
