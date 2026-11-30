/**
 * Creates a repeatable random number generator (mulberry32). Each call of the returned function gives the next
 * number in `[0, 1)`, and the same seed gives the same sequence on every machine. The seed is truncated to an
 * unsigned 32-bit integer, so `7` and `7.9` are the same seed. Use it in place of `Math.random` when a scene
 * must rebuild identically.
 *
 * @example
 * import { seededRandom } from "@aura3d/engine/procedural";
 *
 * const random = seededRandom(42);
 * // Ten scatter positions inside a 20 x 20 area, identical on every run.
 * const spots = Array.from({ length: 10 }, () => [random() * 20 - 10, 0, random() * 20 - 10] as const);
 */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
