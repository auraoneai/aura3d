import {
  compileShaderGraph,
  type ShaderGraphCompileResult,
  type ShaderGraphDocument,
  type ShaderGraphNode,
  type ShaderGraphResource,
  type ShaderGraphStatement,
  type ShaderGraphValueType
} from "@aura3d/rendering/shader-graph";

type AtomicUpdate = Extract<ShaderGraphStatement, { op: "atomicAdd" | "atomicSub" | "atomicMax" | "atomicMin" | "atomicAnd" | "atomicOr" | "atomicXor" | "atomicExchange" }>["op"];
function update(op: AtomicUpdate) {
  return (resource: string, index: string, value: string, result?: string): ShaderGraphStatement =>
    ({ op, resource, index, value, ...(result === undefined ? {} : { result }) });
}

/**
 * Compute factories use node IDs for operands and resource names for bindings.
 * A result is a lexical local, so reusing it never repeats an atomic operation.
 * Pass the compiled result directly to app.compute.pipeline({ graph }).
 */
export const tslCompute = {
  compute(description: Omit<ShaderGraphDocument, "version" | "stage">): ShaderGraphCompileResult {
    return compileShaderGraph({ ...description, version: 1, stage: "compute" }, "wgsl");
  },
  storage(name: string, type: ShaderGraphValueType, access: NonNullable<ShaderGraphResource["access"]> = "read_write"): ShaderGraphResource {
    return { kind: "storage-buffer", name, type, access };
  },
  workgroupArray(name: string, type: "f32" | "u32" | "i32" | "vec2" | "vec3" | "vec4" | "uvec3", length: number): ShaderGraphResource {
    return { kind: "workgroup-array", name, type, length };
  },
  storageTexture(name: string, format: NonNullable<ShaderGraphResource["format"]>, viewDimension: NonNullable<ShaderGraphResource["viewDimension"]> = "2d", access: NonNullable<ShaderGraphResource["access"]> = "write"): ShaderGraphResource {
    return { kind: "storage-texture", name, format, viewDimension, access };
  },
  storageLoad(id: string, type: ShaderGraphValueType, resource: string, index: string): ShaderGraphNode {
    return { id, type, op: "storageLoad", resource, inputs: [index] };
  },
  storageStore(resource: string, index: string, value: string): ShaderGraphStatement {
    return { op: "store", resource, index, value };
  },
  textureStore(resource: string, coordinates: string, value: string): ShaderGraphStatement {
    return { op: "textureStore", resource, coordinates, value };
  },
  atomicLoad(resource: string, index: string, result: string): ShaderGraphStatement {
    return { op: "atomicLoad", resource, index, result };
  },
  atomicStore(resource: string, index: string, value: string): ShaderGraphStatement {
    return { op: "atomicStore", resource, index, value };
  },
  atomicAdd: update("atomicAdd"),
  atomicSub: update("atomicSub"),
  atomicMin: update("atomicMin"),
  atomicMax: update("atomicMax"),
  atomicAnd: update("atomicAnd"),
  atomicOr: update("atomicOr"),
  atomicXor: update("atomicXor"),
  atomicExchange: update("atomicExchange"),
  atomicCompareExchangeWeak(resource: string, index: string, compare: string, value: string, result?: string, exchanged?: string): ShaderGraphStatement {
    return { op: "atomicCompareExchangeWeak", resource, index, compare, value,
      ...(result === undefined ? {} : { result }), ...(exchanged === undefined ? {} : { exchanged }) };
  },
  atomicResult(id: string, type: "u32" | "i32" | "bool" = "u32"): ShaderGraphNode {
    return { op: "local", id, name: id, type };
  },
  workgroupBarrier: (): ShaderGraphStatement => ({ op: "barrier", scope: "workgroup" }),
  storageBarrier: (): ShaderGraphStatement => ({ op: "barrier", scope: "storage" }),
  textureBarrier: (): ShaderGraphStatement => ({ op: "barrier", scope: "texture" })
};
