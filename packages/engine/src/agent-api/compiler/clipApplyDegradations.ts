import type { AuraDegradation } from "../../contracts/compiler.js";

/**
 * 06-Q061 — bounded clip-apply/resolve degradation queue shared by
 * `AnimationController` and `compiler/animation` without pulling
 * `compiler/actors` or `@aura3d/rendering` into `AnimationController`.
 */
const MAX_PENDING_CLIP_APPLY_DEGRADATIONS = 64;
const pendingClipApplyDegradations: Omit<AuraDegradation, "frame">[] = [];
const pendingDegradationCounts = new Map<string, number>();
let droppedDegradationCount = 0;

const degradationKey = (entry: Omit<AuraDegradation, "frame">): string =>
  `${entry.code}|${entry.nodeId ?? ""}|${entry.message}`;

/** @internal — exported for the 06-Q061 bound unit test (tests/qr/prd06/unit/clip-degradation-queue.test.ts). */
export function pushClipApplyDegradation(entry: Omit<AuraDegradation, "frame">): void {
  const key = degradationKey(entry);
  const seen = pendingDegradationCounts.get(key) ?? 0;
  if (seen > 0) {
    pendingDegradationCounts.set(key, seen + 1);
    return;
  }
  if (pendingClipApplyDegradations.length >= MAX_PENDING_CLIP_APPLY_DEGRADATIONS) {
    droppedDegradationCount += 1;
    return;
  }
  pendingDegradationCounts.set(key, 1);
  pendingClipApplyDegradations.push(entry);
}

export function takeClipApplyDegradations(): Omit<AuraDegradation, "frame">[] {
  const drained = pendingClipApplyDegradations.splice(0, pendingClipApplyDegradations.length);
  const out = drained.map((entry) => {
    const count = pendingDegradationCounts.get(degradationKey(entry)) ?? 1;
    pendingDegradationCounts.delete(degradationKey(entry));
    return count > 1 ? { ...entry, message: `${entry.message} (x${count} occurrences)` } : entry;
  });
  if (droppedDegradationCount > 0) {
    out.push({
      code: "capability-degraded",
      message: `${droppedDegradationCount} clip degradation report(s) dropped after the ${MAX_PENDING_CLIP_APPLY_DEGRADATIONS}-entry queue cap.`
    });
    droppedDegradationCount = 0;
  }
  return out;
}

/**
 * 06-HANG — queue a clip-resolve failure/timeout for the C-36 drain.
 */
export function recordClipResolveDegradation(
  reason: "ANIMATION_CLIP_RESOLVE_TIMEOUT" | "ANIMATION_CLIP_RESOLVE_FAILED",
  nodeId: string | undefined,
  message: string,
  cause?: unknown
): void {
  pushClipApplyDegradation({ code: "clip-apply-failed", nodeId, message: `${reason}: ${message}`, cause });
}
