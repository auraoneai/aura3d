import type { AudioContextLike } from "./AudioContextManager";

export interface AudioContextRouteChange {
  commit(): void;
  rollback(): void;
}

type PrepareRoute = (context: AudioContextLike, ports: Map<AudioNode, AudioNode>) => AudioContextRouteChange;
const routes = new WeakMap<AudioContextLike, Set<PrepareRoute>>();
const sources = new WeakMap<AudioContextLike, Set<PrepareRoute>>();

export function trackAudioContextRoute(context: AudioContextLike, prepare: PrepareRoute, upstream = false): () => void {
  const registry = upstream ? routes : sources;
  let entries = registry.get(context);
  if (!entries) registry.set(context, entries = new Set());
  entries.add(prepare);
  return () => { entries.delete(prepare); };
}

export function replaceAudioContextRoutes(
  previous: AudioContextLike | undefined,
  context: AudioContextLike,
  prepareMixer?: PrepareRoute
): void {
  const ports = new Map<AudioNode, AudioNode>();
  if (previous) ports.set(previous.destination, context.destination);
  const changes: AudioContextRouteChange[] = [];
  try {
    if (prepareMixer) changes.push(prepareMixer(context, ports));
    if (previous) {
      for (const prepare of routes.get(previous) ?? []) changes.push(prepare(context, ports));
      for (const prepare of sources.get(previous) ?? []) changes.push(prepare(context, ports));
    }
  } catch (error) {
    for (const change of changes.reverse()) change.rollback();
    throw error;
  }
  for (const change of changes.reverse()) change.commit();
}

export function resolveAudioContextPort(context: AudioContextLike, ports: ReadonlyMap<AudioNode, AudioNode>, node: AudioNode): AudioNode {
  const replacement = ports.get(node);
  if (replacement) return replacement;
  if (node.context === (context.destination.context ?? context)) return node;
  throw new Error("Cannot replace audio context while a route uses a node from another context");
}
