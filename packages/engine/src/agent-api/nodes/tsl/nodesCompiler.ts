import type { Renderer } from "@aura3d/rendering";
import {
  canonicalGraphData, deserializeShaderGraph, migrateTslShaderGraph, serializeShaderGraph,
  type ShaderGraphMaterialOptions
} from "../shaderGraph.js";
import type { TslMaterialNodeOptions } from "./emit.js";
import { tslError } from "./ir.js";

/** Each installation has its own lifetime, even when two renderers share an implementation. */
type Installation = NonNullable<ReturnType<Renderer["getNodesHandler"]>>;
const transforms = new WeakMap<Installation, Map<string, string>>();
const compiling = new WeakSet<Installation>();

/** Only portable graph data enters the plug-in. Rebind live textures, storage and uniforms on every draw material. */
export function applyNodesHandler(options: ShaderGraphMaterialOptions | TslMaterialNodeOptions, renderer?: Renderer) {
  const installation = renderer?.getNodesHandler();
  if (!installation) return undefined;
  if (compiling.has(installation)) tslError("invalid-tsl-graph", "Recursive nodes handler compilation on the same renderer");
  const { backend, handler } = installation;
  if (options.backend !== undefined && options.backend !== backend) {
    tslError("invalid-tsl-graph", `Nodes compiler requires ${backend}`);
  }
  const source = "graph" in options ? options : { ...options, ...migrateTslShaderGraph(options) };
  if (source.graph.stage !== "material") tslError("invalid-tsl-graph", "Nodes compiler requires a material graph");
  let cache = transforms.get(installation);
  if (!cache) {
    cache = new Map();
    transforms.set(installation, cache);
  }
  const key = serializeShaderGraph(source.graph);
  let serialized = cache.get(key);
  if (serialized === undefined) {
    compiling.add(installation);
    let transformed: ShaderGraphMaterialOptions["graph"];
    try {
      transformed = handler.compile(deserializeShaderGraph(key), backend);
    } finally {
      compiling.delete(installation);
    }
    if (renderer?.getNodesHandler() !== installation) tslError("invalid-tsl-graph", "Nodes handler changed during compilation");
    if (transformed?.stage !== "material") tslError("invalid-tsl-graph", "Handler must return a material graph");
    // Handlers may replace expressions but must preserve the binding contract.
    if (canonicalGraphData(transformed.resources ?? []) !== canonicalGraphData(source.graph.resources ?? [])) {
      tslError("invalid-tsl-graph", "Nodes handler changed the material resource layout");
    }
    serialized = serializeShaderGraph(transformed);
    if (cache.size >= 64) cache.delete(cache.keys().next().value!);
    cache.set(key, serialized);
  }
  return { ...source, backend, graph: deserializeShaderGraph(serialized) };
}
