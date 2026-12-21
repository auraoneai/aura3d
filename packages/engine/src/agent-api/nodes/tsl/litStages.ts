/**
 * 6.4.3 — lit TSL node materials whose slot expressions the serializable shader graph cannot represent.
 *
 * A lit node material (any lighting slot set) is built by the shader graph program, which evaluates the scene lights,
 * environment, shadows and physical lobes. The graph document is plain data without statements of its own beyond
 * bounded `if`/`loop`, so TSL that needs real statements — an `Fn` with an early `Return`, a `Loop` whose bound is
 * a uniform, `Break`/`Continue`, `Switch`, `varying()`, texture sampling at an explicit level or with gradients,
 * matrix truncation, or MaterialX noise (whose integer hash expands past the graph's node limit) — used to be refused.
 *
 * This module lowers such a material with the same direct emitters the unlit path uses (`emit.ts` for GLSL,
 * `emitWgsl.ts` for WGSL), and hands the generated statements to the graph compiler as trusted stage code
 * (`ShaderGraphExternalStages`). The graph keeps one placeholder node per authored slot so that lighting model
 * selection, lobe selection and output types are decided exactly as for a graph-expressible material; the compiler
 * then substitutes the emitted expression for each slot. TSL built-ins resolve to the graph program's own locals
 * (`auraGraph_positionWorld`, `auraGraph_uv0`, ...), uniforms to its resource names, and `varying()` nodes become
 * interpolants declared by the graph program in both languages.
 */

import type { ShaderGraphBuiltin, ShaderGraphDocument, ShaderGraphExternalStages, ShaderGraphMaterialOutput, ShaderGraphNode, ShaderGraphResource, ShaderGraphValueType } from "@aura3d/rendering/shader-graph";
import { TslNode, parseHexColor, toNode, tslError, type TslBuiltinName, type TslInput, type TslType } from "./ir.js";
import { NeedsSceneBindings, Program, StageEmitter, type TslMaterialNodeOptions } from "./emit.js";
import { WgslStage, type CustomVaryings } from "./emitWgsl.js";
import { tslHelperDeclarations, type TslHelperName } from "./helpers.js";
import { LEGACY_OUTPUTS, type LegacyShaderGraphMigration } from "../shaderGraph.js";

const PREFIX = "auraGraph_resource_";
const GRAPH_TYPE: Partial<Record<TslType, ShaderGraphValueType>> = { float: "f32", int: "i32", uint: "u32", bool: "bool", vec2: "vec2", vec3: "vec3", vec4: "vec4" };
/** Output channel types, as the graph compiler accepts them (first entry is the coercion target). */
const CHANNEL_TYPES: Readonly<Partial<Record<ShaderGraphMaterialOutput, readonly ShaderGraphValueType[]>>> = {
  color: ["vec3", "vec4"], output: ["vec3", "vec4"], vertex: ["vec4"]
};
const VEC3_CHANNELS = new Set<ShaderGraphMaterialOutput>(["normal", "emissive", "position", "specular", "scatteringColor", "clearcoatNormal",
  "anisotropyTangent", "sheenColor", "specularColor", "diffuseTransmissionColor", "attenuationColor", "env", "lights", "backdrop"]);
const VERTEX_CHANNELS = new Set<ShaderGraphMaterialOutput>(["position", "vertex"]);
/** TSL built-ins that the graph program declares as `auraGraph_<graph name>` in each stage. */
const GRAPH_BUILTIN: Partial<Record<TslBuiltinName, ShaderGraphBuiltin>> = {
  positionLocal: "positionLocal", positionWorld: "positionWorld", normalLocal: "normalLocal", normalWorld: "normalWorld",
  uv: "uv0", uv1: "uv1", uv2: "uv2", uv3: "uv3", instanceIndex: "instanceIndex"
};

function channelType(channel: ShaderGraphMaterialOutput): readonly ShaderGraphValueType[] {
  return CHANNEL_TYPES[channel] ?? (VEC3_CHANNELS.has(channel) ? ["vec3"] : ["f32"]);
}

interface StageCollector {
  readonly vertexBuiltins: Set<ShaderGraphBuiltin>;
  readonly fragmentBuiltins: Set<ShaderGraphBuiltin>;
  postPhase: boolean;
  sceneInputs: boolean;
  frontFacing: boolean;
}

function resolver(target: "glsl" | "wgsl", state: StageCollector) {
  return (name: TslBuiltinName, stage: "vertex" | "fragment"): string | undefined => {
    if (name === "materialOutput") {
      if (!state.postPhase) tslError("invalid-tsl-graph", "tsl.output (the lit colour) can only be read by outputNode");
      return "auraGraph_materialOutput";
    }
    if (name.startsWith("scene")) {
      if (stage === "vertex") tslError("invalid-tsl-graph", `${name} exists per fragment only`);
      state.sceneInputs = true;
      state.fragmentBuiltins.add(name as ShaderGraphBuiltin);
      return `auraGraph_${name}`;
    }
    if (name === "vertexColor" || name === "vertexIndex") {
      return tslError("tsl-unsupported-node", `${name} is not available in a lit node material (the lit program reads position, normal and UV sets 0-3); use it in an unlit node material`);
    }
    if (name === "time" || name === "cameraPosition") {
      (stage === "vertex" ? state.vertexBuiltins : state.fragmentBuiltins).add(name);
      return `auraGraph_${name}`;
    }
    if (target === "wgsl" && stage === "fragment") {
      if (name === "screenCoordinate") return "input.position.xy";
      if (name === "depth") return "input.position.z";
      if (name === "frontFacing") { state.frontFacing = true; return "frontFacing"; }
    }
    const graphName = GRAPH_BUILTIN[name];
    if (!graphName) return undefined;
    (stage === "vertex" ? state.vertexBuiltins : state.fragmentBuiltins).add(graphName);
    return name === "normalWorld" && stage === "fragment" ? `normalize(auraGraph_${graphName})` : `auraGraph_${graphName}`;
  };
}

interface EmitterLike {
  expr(node: TslNode): string;
  coerce(expr: string, from: TslType, to: TslType): string;
  readonly body: readonly string[];
  readonly helpers: Set<TslHelperName>;
}

interface Slot { readonly channel: ShaderGraphMaterialOutput; readonly node: TslNode; readonly type: ShaderGraphValueType; }

function emitSlots(slots: readonly Slot[], fragment: EmitterLike, vertex: EmitterLike, state: StageCollector, tslTypeOf: (type: ShaderGraphValueType) => TslType) {
  const outputs = { vertex: {} as Partial<Record<ShaderGraphMaterialOutput, string>>, fragment: {} as Partial<Record<ShaderGraphMaterialOutput, string>>, post: {} as Partial<Record<ShaderGraphMaterialOutput, string>> };
  const value = (emitter: EmitterLike, slot: Slot) => emitter.coerce(emitter.expr(slot.node), slot.node.type, tslTypeOf(slot.type));
  for (const slot of slots) if (!VERTEX_CHANNELS.has(slot.channel) && slot.channel !== "output") outputs.fragment[slot.channel] = value(fragment, slot);
  const fragmentLength = fragment.body.length;
  const post = slots.find((slot) => slot.channel === "output");
  if (post) {
    state.postPhase = true;
    outputs.post.output = value(fragment, post);
    state.postPhase = false;
  }
  for (const slot of slots) if (VERTEX_CHANNELS.has(slot.channel)) outputs.vertex[slot.channel] = value(vertex, slot);
  return { outputs, fragmentLength };
}

/**
 * Build the graph (placeholder slot nodes plus the uniform resources) and the paired external stage code of a lit
 * TSL node material. Throws a named `AuraRuntimeError` for a construct that has no lit form.
 */
export function lowerLitTslStages(options: TslMaterialNodeOptions): { readonly migration: LegacyShaderGraphMigration; readonly external: { readonly glsl: ShaderGraphExternalStages; readonly wgsl: ShaderGraphExternalStages } } {
  if (options.outputNode !== undefined && options.fragmentNode !== undefined) {
    tslError("invalid-tsl-graph", "set either outputNode or fragmentNode: both replace the final colour");
  }
  const slots: Slot[] = [];
  for (const [key, channel] of LEGACY_OUTPUTS) {
    const input = options[key] as TslInput | undefined;
    if (input === undefined) continue;
    if (key === "pointSizeNode" || key === "spriteRotationNode" || key === "shadowVisibilityNode") {
      tslError("tsl-unsupported-output", `${key} is a per-draw control and must be a uniform expression`);
    }
    const node = toNode(input);
    const allowed = channelType(channel);
    const own = GRAPH_TYPE[node.type];
    const type = own && allowed.includes(own) ? own : allowed[0]!;
    slots.push({ channel, node, type });
  }
  const tslTypeOf = (type: ShaderGraphValueType): TslType => (type === "f32" ? "float" : type as TslType);

  const program = new Program(PREFIX);
  const build = (target: "glsl" | "wgsl"): ShaderGraphExternalStages => {
    const state: StageCollector = { vertexBuiltins: new Set(), fragmentBuiltins: new Set(), postPhase: false, sceneInputs: false, frontFacing: false };
    const resolve = resolver(target, state);
    let fragment: EmitterLike, vertex: EmitterLike;
    let varyingEntries: () => { readonly name: string; readonly type: ShaderGraphValueType; readonly flat: boolean; readonly value: string }[];
    if (target === "glsl") {
      const fe = new StageEmitter(program, "fragment", undefined, resolve);
      const ve = new StageEmitter(program, "vertex", undefined, resolve);
      fragment = fe; vertex = ve;
      varyingEntries = () => [...program.customVaryings].map(([node, name]) => {
        const data = node.data as { readonly src: TslNode; readonly interpolation?: "flat" | "smooth" };
        const type = GRAPH_TYPE[node.type] ?? tslError("tsl-type-mismatch", `varying() of ${node.type} is not available in a lit node material`);
        return { name, type, flat: data.interpolation === "flat" || type === "i32" || type === "u32", value: ve.expr(data.src) };
      });
    } else {
      const customVaryings: CustomVaryings = new Map();
      const registry = { register: (node: TslNode) => program.register(node) };
      const fe = new WgslStage(registry, "fragment", customVaryings, undefined, resolve);
      const ve = new WgslStage(registry, "vertex", customVaryings, undefined, resolve);
      fragment = fe as unknown as EmitterLike; vertex = ve as unknown as EmitterLike;
      varyingEntries = () => [...customVaryings].map(([node, name]) => {
        const data = node.data as { readonly src: TslNode; readonly interpolation?: "flat" | "smooth" };
        const type = GRAPH_TYPE[node.type] ?? tslError("tsl-type-mismatch", `varying() of ${node.type} is not available in a lit node material`);
        return { name, type, flat: data.interpolation === "flat" || type === "i32" || type === "u32", value: ve.expr(data.src) };
      });
    }
    let emitted: ReturnType<typeof emitSlots>;
    try {
      emitted = emitSlots(slots, fragment, vertex, state, tslTypeOf);
    } catch (error) {
      if (error instanceof NeedsSceneBindings) {
        return tslError("tsl-unsupported-node", "lightProbeGrid needs a graph-expressible lit material: keep its inputs free of statements, dynamic loops and varyings");
      }
      throw error;
    }
    const varyings = varyingEntries();
    const vertexBodyLength = vertex.body.length;
    if (state.sceneInputs && slots.some((slot) => !["color", "emissive", "opacity", "position", "output", "vertex", "depth"].includes(slot.channel))) {
      tslError("invalid-tsl-graph", "scene lighting inputs (tsl.sceneLight*) cannot be combined with automatic metallic-roughness lighting slots");
    }
    const strip = (lines: readonly string[]) => lines.map((line) => line.replace(/^ {2}/, ""));
    const helpers = new Set([...fragment.helpers, ...vertex.helpers]);
    const fragmentBody = fragment.body;
    return {
      key: "",
      declarations: tslHelperDeclarations(helpers, target),
      vertex: { statements: strip(vertex.body.slice(0, vertexBodyLength)), outputs: emitted.outputs.vertex },
      fragment: { statements: strip(fragmentBody.slice(0, emitted.fragmentLength)), outputs: emitted.outputs.fragment },
      ...(slots.some((slot) => slot.channel === "output") ? { post: { statements: strip(fragmentBody.slice(emitted.fragmentLength)), outputs: emitted.outputs.post } } : {}),
      vertexBuiltins: [...state.vertexBuiltins].sort(),
      fragmentBuiltins: [...state.fragmentBuiltins].sort(),
      ...(state.frontFacing ? { frontFacing: true } : {}),
      varyings
    };
  };
  const glsl = build("glsl");
  const wgsl = build("wgsl");

  const resources: ShaderGraphResource[] = [];
  const uniforms: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const record of program.uniforms.values()) {
    let value = record.value;
    if (record.specType === "texture2d") resources.push({ name: record.name, kind: "texture2d" });
    else if (record.specType === "color3") {
      resources.push({ name: record.name, kind: "uniform", type: "vec3" });
      if (typeof value === "string") value = [...parseHexColor(value)];
    } else if (["f32", "i32", "u32", "bool", "vec2", "vec3", "vec4"].includes(record.specType)) {
      resources.push({ name: record.name, kind: "uniform", type: record.specType as ShaderGraphValueType });
    } else return tslError("tsl-unsupported-node", `uniform ${record.name} of type ${record.specType} is not available in a lit node material`);
    uniforms[record.name] = value;
  }
  const placeholder = (type: ShaderGraphValueType): number | boolean | readonly number[] =>
    type === "f32" ? 0.5 : type === "vec2" ? [0.5, 0.5] : type === "vec3" ? [0.5, 0.5, 0.5] : [0.5, 0.5, 0.5, 1];
  const nodes: ShaderGraphNode[] = [];
  const outputs: Partial<Record<ShaderGraphMaterialOutput, string>> = {};
  for (const slot of slots) {
    const id = `litSlot_${slot.channel}`;
    nodes.push({ id, op: "constant", type: slot.type, value: placeholder(slot.type) });
    outputs[slot.channel] = id;
  }
  const graph: ShaderGraphDocument = { version: 1, stage: "material", nodes, resources, outputs,
    ...(options.lightingModel !== undefined ? { lightingModel: options.lightingModel } : {}),
    ...(options.alphaTest !== undefined ? { alphaTest: options.alphaTest } : {}) };
  // The key covers the emitted code of both languages, so two materials share a program only when their code matches.
  const key = stableKey(JSON.stringify([glsl, wgsl]));
  return { migration: { graph, uniforms }, external: { glsl: { ...glsl, key }, wgsl: { ...wgsl, key } } };
}

/** FNV-1a 64-bit over the UTF-16 code units, as 16 hex digits. */
function stableKey(text: string): string {
  let h1 = 0x811c9dc5 | 0, h2 = 0x01000193 | 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) ^ (h1 >>> 13);
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}
