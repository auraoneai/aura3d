/**
 * SH-01 / L1-11 — public TSL-subset surface: `tsl.*` node factories and
 * `material.node(...)` (see `emit.ts`). One tree lowers to GLSL 300 es (WebGL2)
 * and to WGSL (WebGPU, `emitWgsl.ts`); three.js TSL names outside the subset
 * throw `tsl-unsupported-node` instead of resolving to `undefined`.
 */

import { uniformCell } from "./UniformCell.js";
import type { Renderer } from "@aura3d/rendering";
import { applyNodesHandler } from "./nodesCompiler.js";
import type { AuraMaterialSpec } from "../types.js";
import { assertAuraCustomMaterialSpec } from "../../materials/customSpec.js";
import {
  Break,
  Continue,
  Discard,
  Fn,
  If,
  Loop,
  Return,
  TSL_BUILTIN_TYPES,
  TslNode,
  TslUniformArray,
  constNode,
  construct,
  op,
  parseHexColor,
  swizzle,
  tslError,
  toNode,
  type TslBuiltinName,
  type TslInput,
  type TslType
} from "./ir.js";
import { migrateTslShaderGraph, shaderGraphMaterial } from "../shaderGraph.js";
import { compileTslMaterial, emitPostFragment, type TslCompileResult, type TslMaterialNodeOptions } from "./emit.js";

export { Break, Continue, Discard, Fn, If, Loop, Return, TslNode, compileTslMaterial };
export type { TslCompileResult, TslInput, TslMaterialNodeOptions, TslType };
import { evaluateTsl } from "./interpret.js";
import { TSL_MATH_EXTRA_NAMES, TSL_MATH_NAMES, tslMath } from "./math.js";
import { TSL_ACCESSOR_643_NAMES, TSL_ACCESSOR_EXTRA_NAMES, TSL_ACCESSOR_NAMES, TSL_MATERIAL_PROPERTY_NAMES, tslAccessors, tslUv } from "./accessors.js";
import { TSL_FLOW_CORE_NAMES, TSL_FLOW_EXTRA_NAMES, tslFlow } from "./flow.js";
import { tslBsdf } from "./bsdf.js";
import { createOperationRegistry } from "./operations.js";
import { tslCompute } from "./compute.js";
import { TSL_STAGE_CORE_NAMES, TSL_STAGE_EXTRA_NAMES, stageFunctions } from "./stageFunctions.js";
import { tslLighting } from "./lighting.js";
import { tslMaterialX } from "./materialX.js";
import { buildDepthPass, buildPostPass, buildToonOutlinePass, type TslPassInputs } from "./display.js";
import { TSL_UTIL_EXTRA_NAMES, TSL_UTIL_NAMES, tslUtils } from "./utils.js";
import { tslHexTileSample } from "../proceduralStudiesWave2.js";
export type { TslSwitchChain, TslToneOperator } from "./utils.js";
export { evaluateTsl };
export type { TslEvalContext } from "./interpret.js";

const builtin = (name: TslBuiltinName): TslNode => new TslNode(TSL_BUILTIN_TYPES[name], { k: "builtin", name });

export type TslUniformKind = "float" | "int" | "bool" | "vec2" | "vec3" | "vec4" | "color" | "mat3" | "mat4";
export interface TslUniformOptions { readonly name?: string; readonly type?: TslUniformKind; }

const IDENT = /^[A-Za-z_]\w*$/;
const KIND: Readonly<Record<TslUniformKind, { readonly type: TslType; readonly spec: string }>> = {
  float: { type: "float", spec: "f32" },
  int: { type: "int", spec: "i32" },
  bool: { type: "bool", spec: "bool" },
  vec2: { type: "vec2", spec: "vec2" },
  vec3: { type: "vec3", spec: "vec3" },
  vec4: { type: "vec4", spec: "vec4" },
  color: { type: "vec3", spec: "color3" },
  // Column-major values, 9 or 16 numbers (three.js `uniform(new Matrix3())`).
  mat3: { type: "mat3", spec: "mat3" },
  mat4: { type: "mat4", spec: "mat4" }
};

function inferKind(value: unknown): TslUniformKind {
  if (typeof value === "number") return "float";
  if (typeof value === "boolean") return "bool";
  if (typeof value === "string") return "color";
  if ((Array.isArray(value) || ArrayBuffer.isView(value)) && (value as ArrayLike<number>).length >= 2 && (value as ArrayLike<number>).length <= 4) {
    return (["vec2", "vec3", "vec4"] as const)[(value as ArrayLike<number>).length - 2]!;
  }
  if ((Array.isArray(value) || ArrayBuffer.isView(value)) && ((value as ArrayLike<number>).length === 9 || (value as ArrayLike<number>).length === 16)) {
    return (value as ArrayLike<number>).length === 9 ? "mat3" : "mat4";
  }
  return tslError("invalid-tsl-graph", `cannot infer a uniform type from ${String(value)}; pass { type } explicitly`);
}

/** `uniform(value, { name?, type? })` — name it to update it later with `handle.setUniform(name, value)`. */
function uniform(value: unknown, options: TslUniformOptions = {}): TslNode {
  const kind = options.type ?? inferKind(value);
  const mapped = KIND[kind];
  if (options.name !== undefined && !IDENT.test(options.name)) tslError("invalid-tsl-graph", `uniform name "${options.name}" is not a valid identifier`);
  if (kind === "color" && typeof value === "string") parseHexColor(value);
  return new TslNode(mapped.type, { k: "uniform", ...(options.name !== undefined ? { name: options.name } : {}), value, specType: mapped.spec });
}

/** `uniformArray(values, type, { name? })`: N uniforms named `<name>_0 … <name>_{N-1}`; `.element(i)` selects one. */
function uniformArray(values: readonly unknown[], type: TslUniformKind = "float", options: { readonly name?: string } = {}): TslUniformArray {
  if (values.length < 1 || values.length > 64) tslError("invalid-tsl-graph", "uniformArray needs 1..64 elements");
  if (options.name !== undefined && !IDENT.test(options.name)) tslError("invalid-tsl-graph", `uniformArray name "${options.name}" is not a valid identifier`);
  const elements = values.map((value, index) => uniform(value, { type, ...(options.name ? { name: `${options.name}_${index}` } : {}) }));
  return new TslUniformArray(options.name, KIND[type].type, values, elements);
}

/** `texture(handle, uvNode?, { name? })` → vec4. `handle` is whatever `material.custom` accepts for a texture2d uniform. */
function texture(handle: unknown, uvNode?: TslInput, options: {
  readonly name?: string;
  readonly level?: TslInput;
  readonly gradients?: readonly [TslInput, TslInput];
} = {}): TslNode {
  if (options.name !== undefined && !IDENT.test(options.name)) tslError("invalid-tsl-graph", `texture name "${options.name}" is not a valid identifier`);
  const sampler = new TslNode("sampler2D", { k: "uniform", ...(options.name !== undefined ? { name: options.name } : {}), value: handle, specType: "texture2d" });
  const uv = uvNode === undefined ? builtin("uv") : toNode(uvNode);
  if (uv.type !== "vec2") tslError("tsl-type-mismatch", `texture() uv must be a vec2 (got ${uv.type})`);
  if (options.level !== undefined) {
    if (options.gradients !== undefined) tslError("invalid-tsl-graph", "choose either a mip level or a gradient pair");
    const level = float(options.level);
    return new TslNode("vec4", { k: "texture", sampler, uv, level });
  }
  if (options.gradients !== undefined) {
    const [dx, dy] = options.gradients.map(toNode);
    if (dx?.type !== "vec2" || dy?.type !== "vec2" || options.gradients.length !== 2) return tslError("tsl-type-mismatch", "texture gradients require two vec2 inputs");
    return new TslNode("vec4", { k: "texture", sampler, uv, gradients: [dx, dy] });
  }
  return new TslNode("vec4", { k: "texture", sampler, uv });
}

interface TslSampledTextureOptions {
  readonly name?: string;
  readonly level?: TslInput;
}

function sampledTexture(kind: "samplerCube" | "sampler3D", handle: unknown, coordinate: TslInput, options: TslSampledTextureOptions, what: string): TslNode {
  if (options.name !== undefined && !IDENT.test(options.name)) tslError("invalid-tsl-graph", `${what} name "${options.name}" is not a valid identifier`);
  const sampler = new TslNode(kind, { k: "uniform", ...(options.name !== undefined ? { name: options.name } : {}), value: handle, specType: kind === "samplerCube" ? "textureCube" : "texture3d" });
  const uv = toNode(coordinate);
  if (uv.type !== "vec3") tslError("tsl-type-mismatch", `${what} coordinate must be a vec3 (got ${uv.type})`);
  return options.level !== undefined
    ? new TslNode("vec4", { k: "texture", sampler, uv, level: float(options.level) })
    : new TslNode("vec4", { k: "texture", sampler, uv });
}

/**
 * `cubeTexture(handle, direction, { level?, name? })` → vec4: sample a cube texture (`texture.*` cube handle, six
 * faces) in a world-space direction, as three.js `cubeTexture`. `level` picks a mip level (roughness-blurred
 * reflections). Lowers to `samplerCube` / `texture_cube<f32>`.
 */
function cubeTexture(handle: unknown, direction: TslInput, options: TslSampledTextureOptions = {}): TslNode {
  return sampledTexture("samplerCube", handle, direction, options, "cubeTexture()");
}

/**
 * `texture3D(handle, uvw, { level?, name? })` → vec4: sample a 3D texture at normalized coordinates (0..1 per axis),
 * as three.js `texture3D`. Lowers to `sampler3D` / `texture_3d<f32>`.
 */
function texture3D(handle: unknown, uvw: TslInput, options: TslSampledTextureOptions = {}): TslNode {
  return sampledTexture("sampler3D", handle, uvw, options, "texture3D()");
}

/** The sampler a texture expression reads: a `texture(...)` / `cubeTexture(...)` / `texture3D(...)` node. */
function samplerOf(source: TslNode, what: string): TslNode {
  if (source.data.k === "texture" || source.data.k === "textureQuery") return source.data.sampler;
  return tslError("tsl-type-mismatch", `${what} needs a texture node (tsl.texture, tsl.cubeTexture or tsl.texture3D)`);
}

/**
 * `textureSize(textureNode, level = 0)`: the texel extent of the sampled texture at a mip level, `ivec2` for 2D and
 * cube textures (one face), `ivec3` for 3D textures, as three.js `textureSize`.
 */
function textureSize(source: TslNode, level: TslInput = 0): TslNode {
  const sampler = samplerOf(source, "textureSize()");
  return new TslNode(sampler.type === "sampler3D" ? "ivec3" : "ivec2", { k: "textureQuery", query: "size", sampler, level: int(level) });
}

/**
 * `textureLoad(textureNode, texel, level = 0)` → vec4: read one texel by integer coordinates (`ivec2` for 2D,
 * `ivec3` for 3D) without filtering, as three.js `textureLoad` / GLSL `texelFetch`. Cube textures have no texel
 * addressing in either shading language; sample them with `cubeTexture`.
 */
function textureLoad(source: TslNode, texel: TslInput, level: TslInput = 0): TslNode {
  const sampler = samplerOf(source, "textureLoad()");
  if (sampler.type === "samplerCube") tslError("tsl-type-mismatch", "textureLoad() addresses 2D and 3D textures; sample a cube texture with cubeTexture()");
  let coord = toNode(texel);
  const want = sampler.type === "sampler3D" ? "ivec3" : "ivec2";
  if (coord.type !== want) {
    if (coord.type === (want === "ivec3" ? "vec3" : "vec2") || coord.type === (want === "ivec3" ? "uvec3" : "uvec2")) coord = construct(want, [coord]);
    else tslError("tsl-type-mismatch", `textureLoad() texel must be ${want} (got ${coord.type})`);
  }
  return new TslNode("vec4", { k: "textureQuery", query: "load", sampler, coord, level: int(level) });
}

/** `uv(index?)`: geometry UV channel 0, 1 or 2. Delegates to `tslUv`; kept as its own function so `tsl.uv` keeps its 5.7 declaration. */
function uvNode(index = 0): TslNode {
  return tslUv(index);
}

function float(value: TslInput): TslNode {
  const node = toNode(value);
  if (node.type === "float") return node;
  if (node.type === "int" || node.type === "uint" || node.type === "bool") return op("toFloat", node);
  return tslError("tsl-type-mismatch", `float() cannot convert ${node.type}`);
}

function int(value: TslInput): TslNode {
  const node = typeof value === "number" ? constNode("int", [Math.trunc(value)]) : toNode(value);
  if (node.type === "int") return node;
  if (node.type === "float" || node.type === "uint" || node.type === "bool") return op("toInt", node);
  return tslError("tsl-type-mismatch", `int() cannot convert ${node.type}`);
}

function uint(value: TslInput): TslNode {
  const node = typeof value === "number" ? constNode("uint", [Math.trunc(value) >>> 0]) : toNode(value);
  if (node.type === "uint") return node;
  if (node.type === "float" || node.type === "int" || node.type === "bool") return op("toUint", node);
  return tslError("tsl-type-mismatch", `uint() cannot convert ${node.type}`);
}

function bool(value: boolean | TslNode): TslNode {
  const node = toNode(value);
  if (node.type !== "bool") tslError("tsl-type-mismatch", `bool() cannot convert ${node.type}`);
  return node;
}

/** `color("#rrggbb")`, `color(r, g, b)` or `color(grey)` → vec3 as authored (no colour-space conversion). */
function color(...args: [string] | [number] | [number, number, number]): TslNode {
  if (args.length === 3) return constNode("vec3", args);
  const only = args[0];
  if (typeof only === "string") return constNode("vec3", [...parseHexColor(only)]);
  return constNode("vec3", [only, only, only]);
}

const unary = (name: Parameters<typeof op>[0]) => (a: TslInput): TslNode => op(name, a);
const binary = (name: Parameters<typeof op>[0]) => (a: TslInput, b: TslInput): TslNode => op(name, a, b);

/** Every name in the supported subset (also the codemod's and docs' source of truth). */
export const TSL_SUPPORTED_NAMES = [
  "positionLocal", "positionWorld", "normalLocal", "normalWorld", "uv", "time", "cameraPosition",
  "uniform", "uniformCell", "uniformArray", "texture", "waterRefraction", "color", "float", "int", "bool", "vec2", "vec3", "vec4",
  "add", "sub", "mul", "div", "mod", "mix", "smoothstep", "clamp", "pow", "abs", "min", "max", "dot", "cross",
  "normalize", "length", "distance", "sin", "cos", "tan", "fract", "floor", "ceil", "sign", "sqrt", "exp", "log",
  "step", "atan2", "saturate", "oneMinus", "negate", "select",
  "lessThan", "greaterThan", "lessThanEqual", "greaterThanEqual", "equal", "notEqual", "and", "or", "not",
  "translator", "Fn", "If", "Loop", "floatBitsToInt", "intBitsToFloat",
  // r187 parity (s12)
  ...TSL_MATH_NAMES,
  ...TSL_ACCESSOR_NAMES,
  ...TSL_UTIL_NAMES, "pass",
  ...TSL_FLOW_CORE_NAMES,
  ...Object.keys(tslCompute) as (keyof typeof tslCompute)[],
  ...TSL_STAGE_CORE_NAMES,
  ...Object.keys(tslLighting) as (keyof typeof tslLighting)[],
  ...Object.keys(tslMaterialX) as (keyof typeof tslMaterialX)[],
  ...Object.keys(tslBsdf) as (keyof typeof tslBsdf)[],
  "createOperationRegistry",
  // r187 parity (WP-7b — appended to preserve published tuple prefix order)
  "uint", "ivec2", "ivec3", "ivec4", "uvec2", "uvec3", "uvec4", "bvec2", "bvec3", "bvec4",
  "depthPass", "toonOutlinePass",
  ...TSL_MATH_EXTRA_NAMES,
  ...TSL_ACCESSOR_EXTRA_NAMES,
  ...TSL_UTIL_EXTRA_NAMES,
  ...TSL_FLOW_EXTRA_NAMES,
  ...TSL_STAGE_EXTRA_NAMES,
  // Aura3D 6.4.2 — appended to preserve published tuple prefix order
  "hexTileSample",
  // 6.4.3 — appended to preserve published tuple prefix order
  ...TSL_ACCESSOR_643_NAMES,
  ...TSL_MATERIAL_PROPERTY_NAMES,
  "cubeTexture", "texture3D", "textureSize", "textureLoad", "overloadingFn"
] as const;

/** Nested contexts inherit properties. Rebinding an inherited key shadows it only in that context. */
interface GraphContext {
  property(name: string, input?: TslInput): TslNode;
  share(name: string, build: () => TslInput): TslNode;
  invalidate(): void;
  child(): GraphContext;
}

const tslCore = {
  /** Build an HDR post pass from borrowed scene inputs before the renderer's final display transfer. */
  pass: (name: string, build: (inputs: TslPassInputs) => TslInput) => buildPostPass(emitPostFragment, name, build),
  /** Build a fullscreen linearized depth post pass (`depthPass`). */
  depthPass: (name = "depthPass", options?: { readonly near?: number; readonly far?: number }) => buildDepthPass(emitPostFragment, name, options),
  /** Build a fullscreen depth-edge toon outline post pass (`toonOutlinePass`). */
  toonOutlinePass: (name = "toonOutlinePass", options?: { readonly color?: readonly [number, number, number]; readonly thickness?: number; readonly threshold?: number }) => buildToonOutlinePass(emitPostFragment, name, options),
  ...tslFlow,
  context: tslFlow.context as () => GraphContext,
  ...tslBsdf,
  ...tslMaterialX,
  ...tslCompute,
  ...stageFunctions,
  ...tslLighting,
  createOperationRegistry,
  positionLocal: builtin("positionLocal"),
  positionWorld: builtin("positionWorld"),
  normalLocal: builtin("normalLocal"),
  normalWorld: builtin("normalWorld"),
  time: builtin("time"),
  cameraPosition: builtin("cameraPosition"),
  /**
   * `uv(index)`: UV channel 0, 1 or 2. Supply channel 2 as a vec2 attribute named uv2.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.uv(), tsl.uv(1).x) });
   */
  uv: uvNode,
  uniform,
  uniformCell,
  uniformArray,
  floatBitsToInt: unary("floatBitsToInt"), intBitsToFloat: unary("intBitsToFloat"),
  texture, cubeTexture, texture3D, textureSize, textureLoad,
  /**
   * Distort a scene-color copy with a matching positive linear depth copy.
   * Use nearest, clamp-to-edge samplers for both copies so foreground texels
   * cannot bleed across a silhouette. UV offsets are in screen fractions.
   */
  waterRefraction: (options: {
    readonly sceneColor: unknown;
    readonly linearDepth: unknown;
    readonly uv: TslInput;
    readonly offset: TslInput;
    readonly waterDepth: TslInput;
  }): TslNode => {
    const uv = toNode(options.uv);
    const water = toNode(options.waterDepth);
    const offset = toNode(options.offset);
    if (uv.type !== "vec2" || offset.type !== "vec2" || water.type !== "float") {
      return tslError("tsl-type-mismatch", "waterRefraction requires vec2 uv and offset and float waterDepth");
    }
    const thickness = texture(options.linearDepth, uv, { level: 0 }).r.sub(water);
    const candidate = uv.add(offset.mul(thickness.mul(0.45).clamp())).clamp();
    const behind = texture(options.linearDepth, candidate, { level: 0 }).r.greaterThanEqual(water);
    return texture(options.sceneColor, op("select", behind, candidate, uv), { level: 0 }).rgb;
  },
  color,
  float,
  int,
  uint,
  bool,
  vec2: (...args: TslInput[]): TslNode => construct("vec2", args),
  vec3: (...args: TslInput[]): TslNode => construct("vec3", args),
  vec4: (...args: TslInput[]): TslNode => construct("vec4", args),
  ivec2: (...args: TslInput[]): TslNode => construct("ivec2", args),
  ivec3: (...args: TslInput[]): TslNode => construct("ivec3", args),
  ivec4: (...args: TslInput[]): TslNode => construct("ivec4", args),
  uvec2: (...args: TslInput[]): TslNode => construct("uvec2", args),
  uvec3: (...args: TslInput[]): TslNode => construct("uvec3", args),
  uvec4: (...args: TslInput[]): TslNode => construct("uvec4", args),
  bvec2: (...args: TslInput[]): TslNode => construct("bvec2", args),
  bvec3: (...args: TslInput[]): TslNode => construct("bvec3", args),
  bvec4: (...args: TslInput[]): TslNode => construct("bvec4", args),
  add: binary("add"), sub: binary("sub"), mul: binary("mul"), div: binary("div"), mod: binary("mod"),
  pow: binary("pow"), min: binary("min"), max: binary("max"), dot: binary("dot"), cross: binary("cross"),
  distance: binary("distance"), atan2: binary("atan2"), step: binary("step"),
  mix: (a: TslInput, b: TslInput, t: TslInput): TslNode => op("mix", a, b, t),
  smoothstep: (edge0: TslInput, edge1: TslInput, x: TslInput): TslNode => op("smoothstep", edge0, edge1, x),
  clamp: (x: TslInput, lo: TslInput = 0, hi: TslInput = 1): TslNode => op("clamp", x, lo, hi),
  select: (condition: TslInput, whenTrue: TslInput, whenFalse: TslInput): TslNode => op("select", condition, whenTrue, whenFalse),
  abs: unary("abs"), normalize: unary("normalize"), length: unary("length"), sin: unary("sin"), cos: unary("cos"),
  tan: unary("tan"), fract: unary("fract"), floor: unary("floor"), ceil: unary("ceil"), sign: unary("sign"),
  sqrt: unary("sqrt"), exp: unary("exp"), log: unary("log"), saturate: unary("saturate"), oneMinus: unary("oneMinus"),
  negate: unary("negate"), not: unary("not"),
  lessThan: binary("lessThan"), greaterThan: binary("greaterThan"), lessThanEqual: binary("lessThanEqual"),
  greaterThanEqual: binary("greaterThanEqual"), equal: binary("equal"), notEqual: binary("notEqual"),
  and: binary("and"), or: binary("or"),
  Fn,
  If,
  Loop,
  /** Load the optional GLSL and ShaderToy readers, linker and shader writers. */
  translator: () => import("./translator.js"),
  /** `tsl.compile(options)`: the generated GLSL and WGSL, uniform list and `material.custom` spec for a node material. */
  compile: compileTslMaterial,
  /** `tsl.evaluate(node, context)`: CPU reference evaluation of a graph (same op semantics as constant folding). */
  evaluate: evaluateTsl,
  /** Aura3D 6.4.2 — Portable 3-tap Neyret/MaterialX stochastic hex-tiling TSL sampler (`vec4`). */
  hexTileSample: (...args: Parameters<typeof tslHexTileSample>): ReturnType<typeof tslHexTileSample> =>
    tslHexTileSample(...args),
  supportedNames: TSL_SUPPORTED_NAMES
};

const PROBES: ReadonlySet<string> = new Set([
  "then", "toJSON", "constructor", "asymmetricMatch", "$$typeof", "nodeType", "inspect", "toString", "valueOf", "__esModule", "prototype", "length", "name", "tagName"
]);

type TslCoreMembers = typeof tslCore;
type TslMathMembers = typeof tslMath;
type TslAccessorMembers = typeof tslAccessors;
type TslUtilMembers = typeof tslUtils;

/**
 * The type of the `tsl` namespace: the original subset plus the math, accessor and utility members. It is an
 * interface that extends the four parts, and not one object built with spreads, so that each member keeps its
 * description and example in the published declarations. It is local to this module: read it as `typeof tsl`.
 */
export interface TslNamespace extends TslCoreMembers, TslMathMembers, TslAccessorMembers, TslUtilMembers {}

const tslAll: TslNamespace = { ...tslCore, ...tslMath, ...tslAccessors, ...tslUtils };

/**
 * The `tsl` namespace. Reading a name that is not part of the supported set
 * (for example `unsupportedExample`) throws
 * `tsl-unsupported-node` so a ported graph fails loudly at authoring time.
 */
export const tsl: TslNamespace = new Proxy(tslAll, {
  get(target, property, receiver) {
    if (typeof property === "symbol" || property in target || PROBES.has(property)) return Reflect.get(target, property, receiver);
    return tslError("tsl-unsupported-node", `tsl.${property} is not part of the supported TSL subset (supported: ${TSL_SUPPORTED_NAMES.join(", ")})`);
  }
});

/** `material.node({ colorNode, emissiveNode, opacityNode, positionNode, ... })` → a `material.custom` spec with paired GLSL and WGSL stages. */
export function materialNode(options: TslMaterialNodeOptions, renderer?: Renderer): AuraMaterialSpec {
  // Per-draw controls resolve on the CPU and do not produce shader stages.
  if (options.pointSizeNode !== undefined || options.spriteRotationNode !== undefined) {
    return shaderGraphMaterial(applyNodesHandler(options, renderer) ?? { ...options, ...migrateTslShaderGraph(options) });
  }
  const { spec } = compileTslMaterial(options, renderer);
  assertAuraCustomMaterialSpec(spec, "material.node");
  return { kind: "custom", custom: spec };
}

export { swizzle };
