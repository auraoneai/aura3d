import type { Texture, TextureCubeFace } from "../Texture.js";
import { halfToFloat } from "../environment/probeBuild.js";
import { projectCubeToSH9 } from "../environment/SphericalHarmonics.js";
import type { NativeLightProbeGrid, ProbeVector3 } from "./NativeLightProbeGrid.js";

/** GL face order. Row zero is the -v edge (+Y on side faces, -Z on +Y, +Z on -Y). */
export const PROBE_CUBE_FACES = ["px", "nx", "py", "ny", "pz", "nz"] as const;
export interface ProbeCubeReadback {
  readonly size: number;
  readonly colorSpace: "linear" | "srgb";
  readonly flipY?: boolean;
  /** Tightly packed RGBA, bytes, half floats or floats. The producer may reuse storage between calls. */
  readFace(face: TextureCubeFace, signal?: AbortSignal): Promise<Uint8Array | Uint16Array | Float32Array>;
}
export type ProbeCubeSource = Texture | ProbeCubeReadback;

function linear(v: number): number {
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

/** Read a CPU-backed cube texture or six render-target faces into linear radiance SH9. */
export async function readProbeCube(source: ProbeCubeSource, signal?: AbortSignal): Promise<Float32Array> {
  signal?.throwIfAborted();
  const texture = "getMipLevel" in source ? source : undefined;
  const size = "size" in source ? source.size : source.width;
  const revision = texture?.revision;
  if (!Number.isInteger(size) || size < 1 || size > 2048 || !["linear", "srgb"].includes(source.colorSpace) ||
      (texture && (texture.dimension !== "cube" || texture.disposed || !["rgba8", "rgba16f", "rgba32f"].includes(texture.format)))) {
    throw new RangeError("Expected a readable RGBA cube with size 1..2048");
  }
  const faces: Float32Array[] = [];
  for (const face of PROBE_CUBE_FACES) {
    signal?.throwIfAborted();
    const pixels = "readFace" in source ? await source.readFace(face, signal) : source.getMipLevel(0, face)?.data;
    signal?.throwIfAborted();
    if (!(pixels instanceof Uint8Array || pixels instanceof Uint8ClampedArray || pixels instanceof Uint16Array || pixels instanceof Float32Array) ||
        pixels.length !== size * size * 4 || texture?.disposed || texture?.revision !== revision) {
      throw new Error("Missing, changed or invalid probe cube face " + face);
    }
    const rgba = new Float32Array(pixels.length);
    const half = pixels instanceof Uint16Array, bytes = pixels instanceof Uint8Array || pixels instanceof Uint8ClampedArray;
    for (let y = 0; y < size; y++) {
      const row = source.flipY ? size - y - 1 : y;
      for (let x = 0; x < size; x++) for (let c = 0; c < 3; c++) {
        const raw = pixels[4 * (row * size + x) + c]!;
        const value = half ? halfToFloat(raw) : bytes ? raw / 255 : raw;
        const index = 4 * (y * size + x) + c;
        rgba[index] = source.colorSpace === "srgb" ? linear(value) : value;
        if (!Number.isFinite(rgba[index])) throw new RangeError("Invalid probe radiance on " + face);
      }
    }
    faces.push(rgba);
  }
  const sh = projectCubeToSH9(faces, size);
  if (!sh.every(Number.isFinite)) throw new RangeError("Probe projection exceeds float32 range");
  return sh;
}

/** Capture six faces per position. Exclude the destination grid from the scene to avoid feedback.
 * One attached grid replaces local diffuse IBL and cannot coexist with a volume, voxel source or lightmap. */
export interface ProbeSceneCapture<Fit> {
  getShadowFit(): Fit;
  fitShadows(min: ProbeVector3, max: ProbeVector3): void;
  restoreShadowFit(previous: Fit): void;
  capture(position: ProbeVector3, signal?: AbortSignal): Promise<{ cube: ProbeCubeSource; release(): void }>;
}

export async function bakeProbeGrid<Fit>(grid: NativeLightProbeGrid, scene: ProbeSceneCapture<Fit>,
  options: { batchSize?: number; signal?: AbortSignal; yieldBatch?: (completed: number) => Promise<void> } = {}): Promise<void> {
  const { batchSize = 4, signal } = options;
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 64) throw new RangeError("batchSize must be 1..64");
  signal?.throwIfAborted();
  const { revision, dimensions: [nx, ny, nz], radianceSH9 } = grid.snapshot();
  const previous = scene.getShadowFit();
  try {
    scene.fitShadows(grid.min, grid.max);
    let count = 0;
    for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      signal?.throwIfAborted();
      if (grid.revision !== revision) throw new Error("Probe grid changed during capture");
      const capture = await scene.capture(grid.getProbePosition(x, y, z), signal);
      try {
        radianceSH9.set(await readProbeCube(capture.cube, signal), count * 27);
      } finally { capture.release(); }
      if (++count % batchSize === 0 && count < grid.probeCount) {
        if (options.yieldBatch) await options.yieldBatch(count);
        else await new Promise<void>(resolve => setTimeout(resolve, 0));
      }
    }
  } finally { scene.restoreShadowFit(previous); }
  signal?.throwIfAborted();
  if (grid.revision !== revision) throw new Error("Probe grid changed during capture");
  grid.replaceProbes(radianceSH9);
}
