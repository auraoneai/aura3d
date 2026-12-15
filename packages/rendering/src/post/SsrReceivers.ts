import { ssrDistribution, type SsrEnvironment } from "./SsrEnvironment";
import { temporalCanAccumulate } from "../TemporalMath";
import type { TemporalGpuBindings } from "../TemporalHistory";
import type { RenderTarget } from "../RenderDevice";
import { invertMat4, multiplyMat4, type Mat4 } from "@aura3d/scene";

/** Reuse the forward camera's depth. The mirror capture is in a different
 * camera space, so its depth must never be compared to the main view. */
export function ssrReceivers(options: unknown, view?: ArrayLike<number>) {
  const bag = options as {
    mirrorIds?: readonly string[];
    mirrorReceivers?: readonly number[][];
    opacity?: number;
    stochastic?: boolean;
    missEnvironment?: SsrEnvironment;
    distanceFalloff?: number;
    fresnel?: boolean;
  } | undefined;
  const masked = bag?.mirrorIds !== undefined;
  const bounds = new Float32Array(masked ? 48 * 12 : 0);
  let count = 0;
  if (masked && view && bag?.mirrorReceivers) {
    for (const receiver of bag.mirrorReceivers) {
      if (count >= 48 || !bag.mirrorIds!.length) break;
      if ((receiver.length !== 5 && receiver.length !== 11 && receiver.length !== 12) || !receiver.every(Number.isFinite)) continue;
      bounds.set(receiver.length === 5 ? [...receiver, 1, 0, 0, 0, 0, 1] : receiver, 12 * count++);
    }
  }
  if (bag?.missEnvironment && !view) throw new Error("SSR environment requires a view matrix");
  const environment = bag?.missEnvironment && ssrDistribution(bag.missEnvironment);
  const inverseView = (count || environment) && view ? Float32Array.from(invertMat4(Array.from(view) as unknown as Mat4)) : undefined;
  return {
    masked, count, bounds, inverseView, environment, stochastic: bag?.stochastic === true,
    opacity: Math.min(1, Math.max(0, bag?.opacity ?? 1)),
    falloff: Math.max(0, bag?.distanceFalloff ?? 1),
    fresnel: bag?.fresnel !== false
  };
}

export type SsrReceivers = ReturnType<typeof ssrReceivers>;

export interface SsrHistory {
  readonly color: RenderTarget;
  readonly depth: RenderTarget;
  readonly viewToPrevClip: Float32Array;
  readonly jitter: readonly [number, number];
}

/** Borrow only the same view's last committed color/depth pair. Perspective
 * clip w is positive view distance. Orthographic w cannot validate depth. */
export function ssrHistory(
  temporal: Pick<TemporalGpuBindings, "historyValid" | "history" | "v2"> | undefined,
  view: ArrayLike<number> | undefined, orthographic: boolean
): SsrHistory | undefined {
  const v2 = temporal?.v2;
  if (!temporal || !view || orthographic || !v2 || v2.resetReason ||
      !temporalCanAccumulate(temporal.historyValid, v2.unsupportedMotion) ||
      !temporal.history || temporal.history.disposed || !v2.linZ || v2.linZ.disposed ||
      v2.previous.length !== 16 || !v2.previous.every(Number.isFinite)) return undefined;
  const previous = Array.from(v2.previous) as unknown as Mat4;
  const inverse = invertMat4(Array.from(view) as unknown as Mat4);
  const viewToPrevClip = Float32Array.from(multiplyMat4(previous, inverse));
  const jitter = v2.previousJitterClip ?? [0, 0];
  if (!viewToPrevClip.every(Number.isFinite) || !jitter.every(Number.isFinite)) return undefined;
  return { color: temporal.history, depth: v2.linZ, viewToPrevClip, jitter };
}
