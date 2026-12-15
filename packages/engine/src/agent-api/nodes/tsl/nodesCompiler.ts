import {
  deserializeShaderGraph, migrateTslShaderGraph, serializeShaderGraph, shaderGraphMaterial,
  type ShaderGraphDocument, type ShaderGraphMaterialOptions
} from "../shaderGraph.js";
import type { TslMaterialNodeOptions } from "./emit.js";
import type { AuraMaterialSpec } from "../types.js";
import { tslError } from "./ir.js";

type Backend = "glsl" | "wgsl";

/** A deterministic pass on portable graph data. Runtime bindings never enter the handler. */
export interface NodesHandler {
  readonly backends: readonly Backend[];
  readonly compile: (graph: ShaderGraphDocument, backend: Backend) => ShaderGraphDocument;
  readonly dispose?: () => void;
}

/**
 * Create one compiler per renderer. Swapping a handler invalidates only this compiler's
 * transformed graphs. Native validation and shader generation always run on the result.
 */
export function createNodesCompiler(backend: Backend) {
  if (backend !== "glsl" && backend !== "wgsl") tslError("invalid-tsl-graph", "Unknown nodes compiler backend");
  let handler: NodesHandler | undefined;
  let disposed = false;
  const cache = new Map<string, string>();

  function checkActive() {
    if (disposed) tslError("invalid-tsl-graph", "Nodes compiler has been disposed");
  }

  function setNodesHandler(next?: NodesHandler) {
    checkActive();
    if (next === handler) return;
    if (next !== undefined && (!Array.isArray(next?.backends) || !next.backends.includes(backend) ||
        typeof next.compile !== "function" || (next.dispose !== undefined && typeof next.dispose !== "function"))) {
      tslError("invalid-tsl-graph", `Nodes handler must support ${backend}`);
    }
    const previous = handler;
    handler = next;
    cache.clear();
    previous?.dispose?.();
  }

  function compile(options: ShaderGraphMaterialOptions | TslMaterialNodeOptions): AuraMaterialSpec {
    checkActive();
    if (options.backend !== undefined && options.backend !== backend) {
      tslError("invalid-tsl-graph", `Nodes compiler requires ${backend}`);
    }
    const source = "graph" in options ? options : { ...options, ...migrateTslShaderGraph(options) };
    if (source.graph.stage !== "material") tslError("invalid-tsl-graph", "Nodes compiler requires a material graph");
    if (!handler) return shaderGraphMaterial({ ...source, backend });
    const key = serializeShaderGraph(source.graph);
    let serialized = cache.get(key);
    if (serialized === undefined) {
      const transformed = handler.compile(deserializeShaderGraph(key), backend);
      if (transformed?.stage !== "material") tslError("invalid-tsl-graph", "Handler must return a material graph");
      serialized = serializeShaderGraph(transformed);
      if (cache.size >= 64) cache.delete(cache.keys().next().value!);
      cache.set(key, serialized);
    }
    // Always bind the caller's current uniforms, textures and storage, including on cache hits.
    return shaderGraphMaterial({ ...source, backend, graph: deserializeShaderGraph(serialized) });
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    const previous = handler;
    handler = undefined;
    cache.clear();
    previous?.dispose?.();
  }

  return { setNodesHandler, compile, dispose };
}
