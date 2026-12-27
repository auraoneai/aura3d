/**
 * `renderer.pathTrace` live state, keyed by the builder's node id. The mounted path tracer publishes a reader here
 * and `renderer.pathTrace(...).stats()` reads it, so a handle created before the app still sees the running tracer.
 * Kept tiny and dependency-free: the builder lives on the public surface, the tracer loads on demand.
 */
import type { PathTraceSampler } from "@aura3d/rendering";
import type { ScenePathTraceStats } from "./runtime.js";

export type { ScenePathTraceStats } from "./runtime.js";

const readers = new Map<string, () => ScenePathTraceStats>();

/** Mount side: publish (or, with `null`, withdraw) the live stats reader of one path trace node. */
export function publishPathTraceStats(id: string, reader: (() => ScenePathTraceStats) | null): void {
  if (reader) readers.set(id, reader);
  else readers.delete(id);
}

/** Stats of the path trace node `id`, or a `starting` record when no app has mounted it yet. */
export function readPathTraceStats(id: string): ScenePathTraceStats {
  const reader = readers.get(id);
  if (reader) return reader();
  return {
    backend: "none", status: "starting", samples: 0, frames: 0, resets: 0, width: 0, height: 0, triangles: 0,
    instances: 0, lights: 0, denoiser: "none", lastFrameMs: 0, pendingTextures: 0, pendingGeometry: 0, warnings: []
  };
}

/** Node `userData` key that marks a `renderer.pathTrace(...)` scene node. */
export const PATH_TRACE_USER_DATA_KEY = "auraPathTrace";

/** The serialised settings a path trace node carries. */
export interface AuraPathTraceNodeSpec {
  readonly id: string;
  readonly enabled: boolean;
  readonly denoise: "hush" | "oidn" | "none";
  readonly maxBounces: number;
  readonly samplesPerFrame: number;
  readonly progressive: boolean;
  readonly russianRouletteBounce: number;
  readonly radianceClamp: number;
  readonly sampler: PathTraceSampler;
  /** Explicit trace resolution scale; absent = the quality tier's default. */
  readonly resolutionScale?: number;
  readonly maxSamples: number;
  readonly maxTriangles: number;
  /** Explicit material texture atlas tile size; absent = the quality tier's default. */
  readonly textureSize?: number;
}

/**
 * The path trace nodes of a scene tree, for its flattened render list: they are groups without children, which
 * flattening drops, and the renderer mount, the HDR path choice and the frame loop read them from that list.
 */
export function pathTraceMarkers<T>(nodes: readonly T[], out: T[] = []): T[] {
  for (const node of nodes) {
    const n = node as { kind?: string; userData?: Record<string, unknown>; children?: readonly T[] } | null;
    if (!n || typeof n !== "object") continue;
    if (n.userData?.[PATH_TRACE_USER_DATA_KEY]) out.push(n.children?.length ? { ...n, children: [] } as T : node);
    if (n.kind === "group" && Array.isArray(n.children)) pathTraceMarkers(n.children, out);
  }
  return out;
}

/** Path trace node specs in a scene tree (groups are searched; disabled nodes are returned too). */
export function findPathTraceSpecs(nodes: readonly unknown[], out: AuraPathTraceNodeSpec[] = []): AuraPathTraceNodeSpec[] {
  for (const node of nodes) {
    if (!node || typeof node !== "object") continue;
    const n = node as { kind?: string; userData?: Record<string, unknown>; children?: readonly unknown[] };
    const spec = n.userData?.[PATH_TRACE_USER_DATA_KEY] as AuraPathTraceNodeSpec | undefined;
    if (spec && typeof spec === "object" && typeof spec.id === "string") out.push(spec);
    if (n.kind === "group" && Array.isArray(n.children)) findPathTraceSpecs(n.children, out);
  }
  return out;
}
