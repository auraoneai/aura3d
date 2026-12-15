import { probeSceneCapture, bakeProbeGrid, bakeScene, progressiveLightmap, readProbeCube, type ProbeCubeSource } from "@aura3d/rendering/lighting";
import { lights } from "./lights.js";

export const lighting = {
  probeSceneCapture, bakeProbeGrid, bakeScene, progressiveLightmap,
  /** Project a typed cube or render-target readback into a world-space incident-radiance light. */
  async probeFromCube(source: ProbeCubeSource, options: { name?: string; intensity?: number; signal?: AbortSignal } = {}) {
    const { signal, ...light } = options;
    const sh = await readProbeCube(source, signal);
    signal?.throwIfAborted();
    return lights.lightProbe({ ...light, sh, shSpace: "radiance" });
  }
};
