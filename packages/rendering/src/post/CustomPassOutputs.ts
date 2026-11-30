/**
 * Custom post passes with several colour outputs (multiple render targets).
 *
 * A pass lists its extra outputs in `outputs`; its fragment writes `outColor` (location 0) and declares one
 * `layout(location = N) out vec4 name;` per extra output, in the listed order from location 1. Every output is a
 * side buffer: location 0 is saved under the pass's `saveAs` names, each extra output under its own name, and the
 * chain's colour is left as it was. Later passes of the same anchor read them through `reads` or `source`.
 *
 * The render target of such a pass has one colour attachment per output. It is kept per pass between frames and
 * dropped when the pass stops running or its size or formats change.
 */

import type { PostPassDescriptor, PostPassOutput } from "../contracts/post";
import type { RenderDevice, RenderTarget } from "../RenderDevice";

/** One extra output with its format resolved. */
export interface ResolvedPostPassOutput {
  readonly name: string;
  readonly format: "rgba8" | "rgba16f";
}

/** Most extra outputs a pass may declare (WebGL2 guarantees 4 draw buffers; location 0 takes one). */
export const MAX_POST_PASS_EXTRA_OUTPUTS = 3;

/** The extra outputs of a pass with their formats; `fallback` is the format of the pass's own space. */
export function postPassOutputs(pass: Pick<PostPassDescriptor, "outputs">, fallback: "rgba8" | "rgba16f"): readonly ResolvedPostPassOutput[] {
  return (pass.outputs ?? []).map((output: PostPassOutput) => typeof output === "string"
    ? { name: output, format: fallback }
    : { name: output.name, format: output.format ?? fallback });
}

/** Number of `layout(location = N) out` declarations with N of 1 or more in a GLSL fragment body. */
export function declaredExtraOutputs(glsl: string): number {
  const text = glsl.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");
  let count = 0;
  for (const match of text.matchAll(/layout\s*\(\s*location\s*=\s*(\d+)\s*\)\s*out\b/g)) if (Number(match[1]) >= 1) count += 1;
  return count;
}

/** Diagnostic reason recorded when a pass's `outputs` and its fragment's declared outputs disagree. */
export const postOutputsSkipReason = (passId: string): string => `POSTPROCESS_OUTPUTS_MISMATCH:${passId}`;

interface CachedTarget { readonly target: RenderTarget; readonly key: string; lastTick: number }
interface OutputTargetCache { readonly targets: Map<string, CachedTarget>; tick: number }
const caches = new WeakMap<object, OutputTargetCache>();

function cacheOf(owner: object): OutputTargetCache {
  let cache = caches.get(owner);
  if (!cache) { cache = { targets: new Map(), tick: 0 }; caches.set(owner, cache); }
  return cache;
}

/**
 * The multi-attachment target of one pass under `owner` (the post state of one device), created on first use and
 * replaced when its size or formats change.
 */
export function acquirePostPassOutputTarget(owner: object, device: Pick<RenderDevice, "createRenderTarget">, passId: string,
  width: number, height: number, formats: readonly ("rgba8" | "rgba16f")[]): RenderTarget {
  const cache = cacheOf(owner);
  const key = `${width}x${height}:${formats.join(",")}`;
  const cached = cache.targets.get(passId);
  if (cached && cached.key === key && !cached.target.disposed) {
    cached.lastTick = cache.tick;
    return cached.target;
  }
  if (cached) { cache.targets.delete(passId); if (!cached.target.disposed) cached.target.dispose(); }
  const target = device.createRenderTarget({
    width, height, depth: false, format: formats[0], colorAttachments: formats.map((format) => ({ format })), label: `post-pass-outputs:${passId}`
  });
  cache.targets.set(passId, { target, key, lastTick: cache.tick });
  return target;
}

/** Advance `owner`'s clock by one post stage and drop the targets of passes that have not run for `maxIdle` stages. */
export function trimPostPassOutputTargets(owner: object, maxIdle = 24): void {
  const cache = caches.get(owner);
  if (!cache) return;
  cache.tick += 1;
  for (const [passId, cached] of cache.targets) {
    if (cache.tick - cached.lastTick <= maxIdle) continue;
    cache.targets.delete(passId);
    if (!cached.target.disposed) cached.target.dispose();
  }
}

/** Drop every multi-attachment target kept under `owner`. */
export function disposePostPassOutputTargets(owner: object): void {
  const cache = caches.get(owner);
  if (!cache) return;
  caches.delete(owner);
  for (const cached of cache.targets.values()) if (!cached.target.disposed) cached.target.dispose();
}
