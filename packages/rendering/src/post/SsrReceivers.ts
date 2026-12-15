import { invertMat4, type Mat4 } from "@aura3d/scene/math";

/** Reuse the forward camera's depth. The mirror capture is in a different
 * camera space, so its depth must never be compared to the main view. */
export function ssrReceivers(options: unknown, view?: ArrayLike<number>) {
  const bag = options as {
    mirrorIds?: readonly string[];
    mirrorReceivers?: readonly number[][];
    opacity?: number;
    distanceFalloff?: number;
    fresnel?: boolean;
  } | undefined;
  const masked = bag?.mirrorIds !== undefined;
  const bounds = new Float32Array(masked ? 16 * 8 : 0);
  let count = 0;
  if (masked && view && bag?.mirrorReceivers) {
    for (const receiver of bag.mirrorReceivers) {
      if (count >= Math.min(16, bag.mirrorIds!.length)) break;
      if (receiver.length !== 5 || !receiver.every(Number.isFinite)) continue;
      bounds.set(receiver, 8 * count++);
    }
  }
  const inverseView = count && view ? Float32Array.from(invertMat4(Array.from(view) as unknown as Mat4)) : undefined;
  return {
    masked, count, bounds, inverseView,
    opacity: Math.min(1, Math.max(0, bag?.opacity ?? 1)),
    falloff: Math.max(0, bag?.distanceFalloff ?? 1),
    fresnel: bag?.fresnel !== false
  };
}

export type SsrReceivers = ReturnType<typeof ssrReceivers>;
