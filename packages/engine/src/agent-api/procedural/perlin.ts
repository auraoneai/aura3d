import { seededRandom } from "./random.js";
import type { Noise3D } from "./noise.js";

// Classic "improved" Perlin noise (three.js r187 parity: examples/jsm/math/ImprovedNoise.js).
//
// The algorithm is Ken Perlin's 2002 "Improving Noise": a lattice of pseudo-random gradients chosen by a
// permutation table, blended with the quintic fade 6t^5 - 15t^4 + 10t^3. With no seed the table is the
// permutation Perlin published with the algorithm, so values agree with other implementations that use it to
// within floating-point rounding (the check value noise(3.14, 42, 7) = 0.13691995878400012 is the one quoted
// for the reference code).
// The simplex and fbm generators in noise.ts are a different function with a different look.

const REFERENCE_PERMUTATION: readonly number[] = [
  151, 160, 137, 91, 90, 15, 131, 13, 201, 95, 96, 53, 194, 233, 7, 225, 140, 36, 103, 30, 69, 142, 8, 99, 37, 240, 21, 10, 23, 190, 6, 148,
  247, 120, 234, 75, 0, 26, 197, 62, 94, 252, 219, 203, 117, 35, 11, 32, 57, 177, 33, 88, 237, 149, 56, 87, 174, 20, 125, 136, 171, 168, 68, 175,
  74, 165, 71, 134, 139, 48, 27, 166, 77, 146, 158, 231, 83, 111, 229, 122, 60, 211, 133, 230, 220, 105, 92, 41, 55, 46, 245, 40, 244, 102, 143, 54,
  65, 25, 63, 161, 1, 216, 80, 73, 209, 76, 132, 187, 208, 89, 18, 169, 200, 196, 135, 130, 116, 188, 159, 86, 164, 100, 109, 198, 173, 186, 3, 64,
  52, 217, 226, 250, 124, 123, 5, 202, 38, 147, 118, 126, 255, 82, 85, 212, 207, 206, 59, 227, 47, 16, 58, 17, 182, 189, 28, 42, 223, 183, 170, 213,
  119, 248, 152, 2, 44, 154, 163, 70, 221, 153, 101, 155, 167, 43, 172, 9, 129, 22, 39, 253, 19, 98, 108, 110, 79, 113, 224, 232, 178, 185, 112, 104,
  218, 246, 97, 228, 251, 34, 242, 193, 238, 210, 144, 12, 191, 179, 162, 241, 81, 51, 145, 235, 249, 14, 239, 107, 49, 192, 214, 31, 181, 199, 106, 157,
  184, 84, 204, 176, 115, 121, 50, 45, 127, 4, 150, 254, 138, 236, 205, 93, 222, 114, 67, 29, 24, 72, 243, 141, 128, 195, 78, 66, 215, 61, 156, 180
];

function table(seed: number | undefined): Uint8Array {
  const p = Uint8Array.from(REFERENCE_PERMUTATION);
  if (seed !== undefined) {
    if (!Number.isFinite(seed)) throw new RangeError("procedural: Perlin noise seed must be a finite number");
    const random = seededRandom(seed);
    for (let i = 0; i < 256; i += 1) p[i] = i;
    for (let i = 255; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      const t = p[i]!; p[i] = p[j]!; p[j] = t;
    }
  }
  const doubled = new Uint8Array(512);
  for (let i = 0; i < 512; i += 1) doubled[i] = p[i & 255]!;
  return doubled;
}

const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (t: number, a: number, b: number): number => a + t * (b - a);
/** Dot product with one of 12 edge gradients, selected by the low 4 bits of the hash. */
function grad(hash: number, x: number, y: number, z: number): number {
  const h = hash & 15;
  const u = h < 8 ? x : y;
  const v = h < 4 ? y : h === 12 || h === 14 ? x : z;
  return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
}

/**
 * Classic Perlin noise in 3D (three's `ImprovedNoise().noise(x, y, z)`): smooth, 0 at every integer lattice
 * point, within [-1, 1]. Without a seed it uses Perlin's reference permutation, so values match other
 * implementations of the 2002 algorithm to within floating-point rounding; a seed gives a different,
 * repeatable field.
 *
 * @example
 * import { createPerlinNoise3D, heightfieldGeometry } from "@aura3d/engine/procedural";
 *
 * const noise = createPerlinNoise3D();
 * const value = noise(3.14, 42, 7); // 0.13691995878400012
 * const hills = heightfieldGeometry({ size: 20, segments: 64, heightAt: (x, z) => noise(x * 0.3, 0, z * 0.3) * 2 });
 */
export function createPerlinNoise3D(seed?: number): Noise3D {
  const p = table(seed);
  return (x, y, z) => {
    const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
    const X = fx & 255, Y = fy & 255, Z = fz & 255;
    const rx = x - fx, ry = y - fy, rz = z - fz;
    const u = fade(rx), v = fade(ry), w = fade(rz);
    const A = p[X]! + Y, AA = p[A]! + Z, AB = p[A + 1]! + Z;
    const B = p[X + 1]! + Y, BA = p[B]! + Z, BB = p[B + 1]! + Z;
    return lerp(w,
      lerp(v, lerp(u, grad(p[AA]!, rx, ry, rz), grad(p[BA]!, rx - 1, ry, rz)), lerp(u, grad(p[AB]!, rx, ry - 1, rz), grad(p[BB]!, rx - 1, ry - 1, rz))),
      lerp(v, lerp(u, grad(p[AA + 1]!, rx, ry, rz - 1), grad(p[BA + 1]!, rx - 1, ry, rz - 1)), lerp(u, grad(p[AB + 1]!, rx, ry - 1, rz - 1), grad(p[BB + 1]!, rx - 1, ry - 1, rz - 1))));
  };
}
