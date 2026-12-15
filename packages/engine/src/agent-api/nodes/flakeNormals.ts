import { AuraRuntimeError } from "../../contracts/runtimeError.js";

export interface FlakeOptions {
  readonly seed?: number;
  /** Width and height in texels. */
  readonly size?: number;
  /** Probability that a texel contains a flake, between 0 and 1. */
  readonly density?: number;
  /** Maximum tangent slope. */
  readonly normalStrength?: number;
}

export function flakeNormals({ seed = 1, size = 128, density = 0.28, normalStrength = 0.65 }: FlakeOptions) {
  if (!Number.isSafeInteger(seed) || !Number.isInteger(size) || size < 1 || size > 2048 ||
      !Number.isFinite(density) || density < 0 || density > 1 || !Number.isFinite(normalStrength) || normalStrength < 0) {
    throw new AuraRuntimeError("unsupported-texture", "texture.flakes requires integer seed, size 1–2048, density 0–1 and finite nonnegative normalStrength");
  }
  let state = seed >>> 0;
  const random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296);
  const levels: { width: number; height: number; data: Uint8Array }[] = [];
  for (let width = size; width >= 1; width = Math.floor(width / 2)) {
    const parent = levels.at(-1);
    const data = new Uint8Array(width * width * 4);
    for (let y = 0; y < width; y++) for (let x = 0; x < width; x++) {
      let nx = 0, ny = 0, nz = 1;
      if (parent) {
        // Include odd trailing rows and columns. Average vectors, then
        // normalize in tangent space before quantizing the filtered normal.
        nz = 0;
        const ratio = parent.width / width;
        for (let j = Math.floor(y * ratio); j < Math.floor((y + 1) * ratio); j++) {
          for (let i = Math.floor(x * ratio); i < Math.floor((x + 1) * ratio); i++) {
            const p = 4 * (j * parent.width + i);
            nx += parent.data[p]! - 127.5;
            ny += parent.data[p + 1]! - 127.5;
            nz += parent.data[p + 2]! - 127.5;
          }
        }
      } else if (random() < density) {
        const angle = random() * Math.PI * 2;
        const slope = Math.sqrt(random()) * normalStrength;
        nx = Math.cos(angle) * slope;
        ny = Math.sin(angle) * slope;
      }
      const scale = 127.5 / Math.hypot(nx, ny, nz);
      const p = 4 * (y * width + x);
      data[p] = Math.round(127.5 + nx * scale);
      data[p + 1] = Math.round(127.5 + ny * scale);
      data[p + 2] = Math.round(127.5 + nz * scale);
      data[p + 3] = 255;
    }
    levels.push({ width, height: width, data });
  }
  return levels;
}
