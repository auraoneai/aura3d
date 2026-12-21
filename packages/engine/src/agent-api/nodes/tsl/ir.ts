/**
 * SH-01 / L1-11 — TSL-style node graph subset: IR, type inference, constant
 * folding and the imperative statement recorder (`Fn`, `If`, `Loop`).
 *
 * This is a deliberately small subset of three.js TSL that lowers to GLSL 300 es
 * and feeds `material.custom` (see `emit.ts`). Anything outside the subset fails
 * with a named `AuraRuntimeError`, never silently.
 */

import { AuraRuntimeError } from "../../../contracts/runtimeError.js";
import { parseAuraColorSrgb } from "../../color.js";
import { matrixDeterminant, matrixInverse, matrixMultiply, matrixTimesVector, matrixTranspose, vectorTimesMatrix } from "./matrix.js";

export type TslType =
  | "float" | "int" | "uint" | "bool"
  | "vec2" | "vec3" | "vec4"
  | "ivec2" | "ivec3" | "ivec4"
  | "uvec2" | "uvec3" | "uvec4"
  | "bvec2" | "bvec3" | "bvec4"
  | "sampler2D" | "samplerCube" | "sampler3D" | "mat2" | "mat3" | "mat4";
/** The texture sampler types a `texture` node can read. */
export const isSamplerType = (type: TslType): boolean => type === "sampler2D" || type === "samplerCube" || type === "sampler3D";
export type TslVecType = "vec2" | "vec3" | "vec4" | "ivec2" | "ivec3" | "ivec4" | "uvec2" | "uvec3" | "uvec4" | "bvec2" | "bvec3" | "bvec4";
export type TslScalarType = "float" | "int" | "uint" | "bool";
export type TslSceneInput = `sceneLight${"Direction" | "Radiance" | "Visibility"}${number}` | "sceneLightCount" | "sceneAmbient" | "sceneDiffuse" | "sceneSpecular";
export const SCENE_INPUT_TYPES: Record<TslSceneInput, TslType> = {
  sceneLightCount: "float", sceneAmbient: "vec3", sceneDiffuse: "vec3", sceneSpecular: "vec3"
};
for (let slot = 0; slot < 64; slot++) {
  SCENE_INPUT_TYPES[`sceneLightDirection${slot}`] = "vec3";
  SCENE_INPUT_TYPES[`sceneLightRadiance${slot}`] = "vec3";
  SCENE_INPUT_TYPES[`sceneLightVisibility${slot}`] = "float";
}
/** Material property accessors (`tsl.materialColor`, ...): see materialProperties.ts. */
export const MATERIAL_PROPERTY_TYPES = {
  materialColor: "vec3", materialOpacity: "float", materialEmissive: "vec3", materialRoughness: "float", materialMetalness: "float",
  materialNormal: "vec3", materialAO: "float", materialIOR: "float", materialSpecularIntensity: "float", materialSpecularColor: "vec3",
  materialClearcoat: "float", materialClearcoatRoughness: "float", materialSheen: "vec3", materialSheenRoughness: "float",
  materialIridescence: "float", materialIridescenceIOR: "float", materialIridescenceThickness: "float", materialAnisotropy: "float",
  materialTransmission: "float", materialThickness: "float", materialAttenuationDistance: "float", materialAttenuationColor: "vec3",
  materialDispersion: "float", materialShininess: "float", materialSpecular: "vec3"
} as const satisfies Record<string, TslType>;
export type TslMaterialPropertyName = keyof typeof MATERIAL_PROPERTY_TYPES;

export type TslBuiltinName = TslSceneInput | TslMaterialPropertyName | "positionLocal" | "positionWorld" | "normalLocal" | "normalWorld" | "uv" | "time" | "cameraPosition"
  // r187 parity (s12)
  | "modelWorldMatrix" | "modelNormalMatrix" | "cameraViewMatrix" | "cameraProjectionMatrix"
  | "uv1" | "uv2" | "uv3" | "instanceIndex" | "vertexIndex" | "depth" | "vertexColor" | "screenCoordinate" | "screenSize" | "frontFacing"
  /** The lit colour of the fragment before `outputNode` is applied; readable only by `outputNode`. */
  | "materialOutput"
  /** The per-instance transform of an instanced draw (identity otherwise), and the geometry's tangent attribute (xyz, handedness w). */
  | "instanceMatrix" | "instanceColor" | "tangentGeometry";

export const TSL_BUILTIN_TYPES: Readonly<Record<TslBuiltinName, TslType>> = {
  ...SCENE_INPUT_TYPES,
  positionLocal: "vec3",
  positionWorld: "vec3",
  normalLocal: "vec3",
  normalWorld: "vec3",
  uv: "vec2",
  time: "float",
  cameraPosition: "vec3",
  modelWorldMatrix: "mat4",
  modelNormalMatrix: "mat3",
  cameraViewMatrix: "mat4",
  cameraProjectionMatrix: "mat4",
  uv1: "vec2", uv2: "vec2", uv3: "vec2", instanceIndex: "float", vertexIndex: "float", depth: "float",
  vertexColor: "vec4",
  screenCoordinate: "vec2",
  screenSize: "vec2",
  frontFacing: "bool",
  materialOutput: "vec4",
  instanceMatrix: "mat4",
  instanceColor: "vec4",
  tangentGeometry: "vec4",
  ...MATERIAL_PROPERTY_TYPES
};


export type TslUnaryOp =
  | "sin" | "cos" | "tan" | "abs" | "sign" | "sqrt" | "exp" | "log" | "fract" | "floor" | "ceil"
  | "normalize" | "saturate" | "oneMinus" | "negate" | "length" | "not" | "toFloat" | "toInt" | "toUint"
  // r187 parity (s12): native in GLSL ES 3.00 and in WGSL.
  | "asin" | "acos" | "atan" | "sinh" | "cosh" | "tanh" | "asinh" | "acosh" | "atanh" | "exp2" | "log2" | "inverseSqrt"
  | "trunc" | "round" | "degrees" | "radians" | "dFdx" | "dFdy" | "fwidth" | "hash" | "bitNot" | "floatBitsToInt" | "intBitsToFloat"
  | "floatBitsToUint" | "uintBitsToFloat"
  | "packHalf2x16" | "unpackHalf2x16" | "packSnorm2x16" | "unpackSnorm2x16" | "packUnorm2x16" | "unpackUnorm2x16"
  | "packUnorm4x8" | "unpackUnorm4x8" | "packSnorm4x8" | "unpackSnorm4x8"
  | "countOneBits" | "countLeadingZeros" | "countTrailingZeros"
  | "transpose" | "determinant" | "inverse";
export type TslBinaryOp =
  | "lightProbeGrid"
  /** The renderer's opaque scene capture at (uv, level): `tsl.viewportTexture()` without a handle. */
  | "viewportColor"
  | "add" | "sub" | "mul" | "div" | "mod" | "pow" | "min" | "max" | "step" | "dot" | "cross" | "distance" | "atan2"
  | "lessThan" | "greaterThan" | "lessThanEqual" | "greaterThanEqual" | "equal" | "notEqual" | "and" | "or"
  | "reflect" | "modInt" | "bitAnd" | "bitOr" | "bitXor" | "shiftLeft" | "shiftRight";
export type TslTernaryOp = "mix" | "smoothstep" | "clamp" | "select" | "refract" | "faceForward";
export type TslOpName = TslUnaryOp | TslBinaryOp | TslTernaryOp;

export type TslBlock = TslStatement[];
export type TslStatement =
  | { readonly s: "decl"; readonly node: TslNode }
  | { readonly s: "assign"; readonly target: TslNode; readonly value: TslNode; readonly op?: "+" | "-" | "*" | "/" }
  | { readonly s: "if"; readonly branches: readonly { readonly cond: TslNode; readonly block: TslBlock }[]; readonly otherwise?: TslBlock }
  | { readonly s: "loop"; readonly index: TslNode; readonly start: TslNode; readonly end: TslNode; readonly block: TslBlock }
  | { readonly s: "break" }
  | { readonly s: "continue" }
  | { readonly s: "discard" }
  | { readonly s: "return"; readonly value?: TslNode };

export type TslNodeData =
  | { readonly k: "const"; readonly value: readonly number[] }
  | { readonly k: "builtin"; readonly name: TslBuiltinName }
  | { readonly k: "uniform"; readonly name?: string; readonly value: unknown; readonly specType: string }
  | { readonly k: "op"; readonly op: TslOpName; readonly args: readonly TslNode[] }
  | { readonly k: "swizzle"; readonly src: TslNode; readonly comps: string }
  | { readonly k: "construct"; readonly args: readonly TslNode[] }
  /** A matrix built from a diagonal value, column vectors, scalars in column-major order, or the upper-left of a larger matrix. */
  | { readonly k: "matrix"; readonly form: "diagonal" | "columns" | "scalars" | "shrink"; readonly args: readonly TslNode[] }
  /** A value computed in the vertex stage and interpolated across the triangle for the fragment stage. */
  | { readonly k: "varying"; readonly src: TslNode; readonly interpolation?: "flat" | "smooth" }
  | { readonly k: "texture"; readonly sampler: TslNode; readonly uv: TslNode; readonly level?: TslNode; readonly gradients?: readonly [TslNode, TslNode] }
  /** `textureSize(t, level)` (ivec2 / ivec3 texel extent) or `textureLoad(t, texel, level)` (vec4 texel fetch, no filtering). */
  | { readonly k: "textureQuery"; readonly query: "size" | "load"; readonly sampler: TslNode; readonly coord?: TslNode; readonly level: TslNode }
  | { readonly k: "element"; readonly array: TslUniformArray; readonly index: TslNode }
  | { readonly k: "var"; readonly init: TslNode }
  | { readonly k: "loopIndex" }
  | { readonly k: "call"; readonly native?: import("./pairedExpression.js").PairedExpression; readonly operationId?: string; readonly block: TslBlock; readonly result: TslNode; readonly args: readonly TslNode[] };

export type TslInput = TslNode | number | boolean | readonly number[] | string;

export function tslError(code: "invalid-tsl-graph" | "tsl-type-mismatch" | "tsl-unsupported-node" | "tsl-unsupported-output" | "tsl-statement-outside-fn" | "tsl-requires-glsl-backend", message: string): never {
  throw new AuraRuntimeError(code, message);
}

export const dimOf = (type: TslType): number =>
  type === "vec2" || type === "ivec2" || type === "uvec2" || type === "bvec2" ? 2
  : type === "vec3" || type === "ivec3" || type === "uvec3" || type === "bvec3" ? 3
  : type === "vec4" || type === "ivec4" || type === "uvec4" || type === "bvec4" ? 4
  : 1;
export const scalarOf = (type: TslType): TslScalarType =>
  type === "int" || type.startsWith("ivec") ? "int"
  : type === "uint" || type.startsWith("uvec") ? "uint"
  : type === "bool" || type.startsWith("bvec") ? "bool"
  : "float";
export const vecOfScalar = (scalar: TslScalarType, n: number): TslType => {
  if (n <= 1) return scalar;
  const prefix = scalar === "int" ? "ivec" : scalar === "uint" ? "uvec" : scalar === "bool" ? "bvec" : "vec";
  return `${prefix}${n}` as TslType;
};
/** Side length of a square matrix type, 0 for every other type. */
export const matDim = (type: TslType): number => (type === "mat2" ? 2 : type === "mat3" ? 3 : type === "mat4" ? 4 : 0);
export const isMat = (type: TslType): boolean => matDim(type) > 0;
/** Number of scalar components a value of the type holds. */
export const componentCount = (type: TslType): number => (isMat(type) ? matDim(type) ** 2 : dimOf(type));
export const isVec = (type: TslType): boolean => dimOf(type) > 1;
export const isFloatVec = (type: TslType): boolean => type === "vec2" || type === "vec3" || type === "vec4";
export const isIntScalar = (type: TslType): boolean => type === "int" || type === "uint";
export const isNumericScalar = (type: TslType): boolean => type === "float" || type === "int" || type === "uint";
const vecOf = (n: number): TslType => (n === 2 ? "vec2" : n === 3 ? "vec3" : n === 4 ? "vec4" : "float");

let nodeCounter = 0;

/** A node in the graph. Chainable methods mirror three's TSL (`a.mul(b).add(c)`). */
export class TslNode {
  readonly id: number;
  constructor(readonly type: TslType, readonly data: TslNodeData) {
    this.id = nodeCounter++;
  }

  add(other: TslInput): TslNode { return op("add", this, other); }
  sub(other: TslInput): TslNode { return op("sub", this, other); }
  mul(other: TslInput): TslNode { return op("mul", this, other); }
  div(other: TslInput): TslNode { return op("div", this, other); }
  mod(other: TslInput): TslNode { return op("mod", this, other); }
  pow(other: TslInput): TslNode { return op("pow", this, other); }
  min(other: TslInput): TslNode { return op("min", this, other); }
  max(other: TslInput): TslNode { return op("max", this, other); }
  dot(other: TslInput): TslNode { return op("dot", this, other); }
  cross(other: TslInput): TslNode { return op("cross", this, other); }
  distance(other: TslInput): TslNode { return op("distance", this, other); }
  atan2(other: TslInput): TslNode { return op("atan2", this, other); }
  /** `edge.step(x)` is GLSL `step(edge, x)`: 0 where `x < edge`, else 1. */
  step(x: TslInput): TslNode { return op("step", this, x); }
  lessThan(other: TslInput): TslNode { return op("lessThan", this, other); }
  greaterThan(other: TslInput): TslNode { return op("greaterThan", this, other); }
  lessThanEqual(other: TslInput): TslNode { return op("lessThanEqual", this, other); }
  greaterThanEqual(other: TslInput): TslNode { return op("greaterThanEqual", this, other); }
  equal(other: TslInput): TslNode { return op("equal", this, other); }
  notEqual(other: TslInput): TslNode { return op("notEqual", this, other); }
  and(other: TslInput): TslNode { return op("and", this, other); }
  or(other: TslInput): TslNode { return op("or", this, other); }
  not(): TslNode { return op("not", this); }
  sin(): TslNode { return op("sin", this); }
  cos(): TslNode { return op("cos", this); }
  tan(): TslNode { return op("tan", this); }
  abs(): TslNode { return op("abs", this); }
  sign(): TslNode { return op("sign", this); }
  sqrt(): TslNode { return op("sqrt", this); }
  exp(): TslNode { return op("exp", this); }
  log(): TslNode { return op("log", this); }
  fract(): TslNode { return op("fract", this); }
  floor(): TslNode { return op("floor", this); }
  ceil(): TslNode { return op("ceil", this); }
  normalize(): TslNode { return op("normalize", this); }
  saturate(): TslNode { return op("saturate", this); }
  oneMinus(): TslNode { return op("oneMinus", this); }
  negate(): TslNode { return op("negate", this); }
  length(): TslNode { return op("length", this); }
  mix(other: TslInput, t: TslInput): TslNode { return op("mix", this, other, t); }
  clamp(lo: TslInput = 0, hi: TslInput = 1): TslNode { return op("clamp", this, lo, hi); }
  smoothstep(edge0: TslInput, edge1: TslInput): TslNode { return op("smoothstep", edge0, edge1, this); }
  /**
   * Arc sine in radians, for a value in -1..1.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.uv().x.asin();
   */
  asin(): TslNode { return op("asin", this); }
  /**
   * Arc cosine in radians, for a value in -1..1.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.uv().x.acos();
   */
  acos(): TslNode { return op("acos", this); }
  /**
   * Arc tangent in radians.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.uv().x.atan();
   */
  atan(): TslNode { return op("atan", this); }
  /**
   * Hyperbolic sine.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.uv().x.sinh();
   */
  sinh(): TslNode { return op("sinh", this); }
  /**
   * Hyperbolic cosine.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.uv().x.cosh();
   */
  cosh(): TslNode { return op("cosh", this); }
  /**
   * Hyperbolic tangent.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.uv().x.tanh();
   */
  tanh(): TslNode { return op("tanh", this); }
  /**
   * 2 raised to this value.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.uv().x.exp2();
   */
  exp2(): TslNode { return op("exp2", this); }
  /**
   * Base 2 logarithm, for a value above 0.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.uv().x.add(1).log2();
   */
  log2(): TslNode { return op("log2", this); }
  /**
   * 1 / sqrt(x), for a value above 0.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.uv().x.add(1).inverseSqrt();
   */
  inverseSqrt(): TslNode { return op("inverseSqrt", this); }
  /**
   * The integer part, rounding toward zero.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.uv().x.mul(4).trunc();
   */
  trunc(): TslNode { return op("trunc", this); }
  /**
   * The nearest integer; a value exactly halfway goes to the even neighbour.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.uv().x.mul(4).round();
   */
  round(): TslNode { return op("round", this); }
  /**
   * Radians to degrees.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.uv().x.degrees();
   */
  degrees(): TslNode { return op("degrees", this); }
  /**
   * Degrees to radians.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.uv().x.mul(90).radians();
   */
  radians(): TslNode { return op("radians", this); }
  /**
   * Change per pixel to the right. Fragment stage only.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.uv().x.dFdx();
   */
  dFdx(): TslNode { return op("dFdx", this); }
  /**
   * Change per pixel upward on screen. Fragment stage only.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.uv().y.dFdy();
   */
  dFdy(): TslNode { return op("dFdy", this); }
  /**
   * |dFdx| + |dFdy|: the change across one pixel. Fragment stage only.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.uv().x.fwidth();
   */
  fwidth(): TslNode { return op("fwidth", this); }
  /**
   * This incident vector reflected about a unit normal.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.positionWorld.sub(tsl.cameraPosition).normalize().reflect(tsl.normalWorld);
   */
  reflect(normal: TslInput): TslNode { return op("reflect", this, normal); }
  /**
   * This unit incident vector refracted through a unit normal for the ratio of indices of refraction `eta`.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.positionWorld.sub(tsl.cameraPosition).normalize().refract(tsl.normalWorld, 1 / 1.5);
   */
  refract(normal: TslInput, eta: TslInput): TslNode { return op("refract", this, normal, eta); }
  /**
   * The transpose of this matrix.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.mat3(tsl.cameraViewMatrix).transpose();
   */
  transpose(): TslNode { return op("transpose", this); }
  /**
   * The determinant of this matrix.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.mat3(tsl.modelWorldMatrix).determinant();
   */
  determinant(): TslNode { return op("determinant", this); }
  /**
   * The inverse of this matrix.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.modelWorldMatrix.inverse();
   */
  inverse(): TslNode { return op("inverse", this); }
  /**
   * Evaluates this node once per vertex and interpolates the result for the fragment stage.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.positionLocal.x.mul(4).sin().toVarying();
   */
  toVarying(): TslNode { return varyingNode(this); }
  /** Local variable declaration (valid only inside `Fn`). */
  toVar(): TslNode {
    if (isSamplerType(this.type)) tslError("tsl-type-mismatch", "a texture sampler cannot be stored in a variable");
    const variable = new TslNode(this.type, { k: "var", init: this });
    record({ s: "decl", node: variable }, "toVar()");
    return variable;
  }
  assign(value: TslInput): TslNode { return assignTo(this, value, undefined); }
  addAssign(value: TslInput): TslNode { return assignTo(this, value, "+"); }
  subAssign(value: TslInput): TslNode { return assignTo(this, value, "-"); }
  mulAssign(value: TslInput): TslNode { return assignTo(this, value, "*"); }
  divAssign(value: TslInput): TslNode { return assignTo(this, value, "/"); }
  /** Static-index convenience for `uniformArray(...).element(i)` results. */
  get isConstant(): boolean { return this.data.k === "const"; }
}

/** `uniformArray` handle: lowered to N scalar/vector uniforms named `<name>_0 ... <name>_{N-1}`. */
export class TslUniformArray {
  readonly elements: readonly TslNode[];
  constructor(readonly name: string | undefined, readonly elementType: TslType, readonly values: readonly unknown[], elements: readonly TslNode[]) {
    this.elements = elements;
  }
  get length(): number { return this.elements.length; }
  /** Static index returns the element's uniform node; a node index lowers to a select ladder. */
  element(index: TslInput): TslNode {
    if (typeof index === "number") {
      if (!Number.isInteger(index) || index < 0 || index >= this.elements.length) {
        tslError("invalid-tsl-graph", `uniformArray element index ${index} is outside 0..${this.elements.length - 1}`);
      }
      return this.elements[index]!;
    }
    return new TslNode(this.elementType, { k: "element", array: this, index: toNode(index) });
  }
}

/* ------------------------------------------------------------------------- */
/* Statement recorder                                                         */
/* ------------------------------------------------------------------------- */

const blockStack: TslBlock[] = [];
const fnFrameStack: Array<{ loopDepth: number; returns: TslNode[] }> = [];

/** True when currently recording statements inside an `Fn(() => { ... })` body. */
export function isRecordingBlock(): boolean {
  return blockStack.length > 0;
}

/** True when a statement block (or nested If/Loop) contains a `return` statement. */
export function blockHasReturn(block: TslBlock): boolean {
  for (const stmt of block) {
    if (stmt.s === "return") return true;
    if (stmt.s === "if") {
      if (stmt.branches.some((b) => blockHasReturn(b.block))) return true;
      if (stmt.otherwise && blockHasReturn(stmt.otherwise)) return true;
    } else if (stmt.s === "loop" && blockHasReturn(stmt.block)) {
      return true;
    }
  }
  return false;
}

function record(statement: TslStatement, what: string): void {
  const top = blockStack[blockStack.length - 1];
  if (!top) tslError("tsl-statement-outside-fn", `${what} is a statement and is only valid inside Fn(() => { ... }); wrap imperative TSL code in Fn`);
  top.push(statement);
}

function withBlock<T>(fn: () => T): { readonly block: TslBlock; readonly result: T } {
  const block: TslBlock = [];
  blockStack.push(block);
  try {
    const result = fn();
    return { block, result };
  } finally {
    blockStack.pop();
  }
}

function assignTo(target: TslNode, value: TslInput, compound: "+" | "-" | "*" | "/" | undefined): TslNode {
  if (target.data.k !== "var") tslError("tsl-type-mismatch", "assign() target must be a node created with toVar()");
  const rhs = toNode(value);
  const compatible = target.type === rhs.type
    || (target.type === "float" && (rhs.type === "int" || rhs.type === "uint"))
    || (isFloatVec(target.type) && rhs.type === "float" && compound !== undefined)
    || (isVec(target.type) && scalarOf(target.type) === rhs.type && compound !== undefined);
  if (!compatible) tslError("tsl-type-mismatch", `cannot assign ${rhs.type} to a ${target.type} variable`);
  record({ s: "assign", target, value: rhs, ...(compound ? { op: compound } : {}) }, "assign()");
  return target;
}

/** Exit the innermost `Loop` immediately (valid only inside `Loop`). */
export function Break(): void {
  const frame = fnFrameStack[fnFrameStack.length - 1];
  if (!frame || blockStack.length === 0) tslError("tsl-statement-outside-fn", "Break() is a statement and is only valid inside Loop() inside Fn(() => { ... })");
  if (frame.loopDepth <= 0) tslError("invalid-tsl-graph", "Break() is only valid inside Loop()");
  record({ s: "break" }, "Break()");
}

/** Advance the innermost `Loop` to its next iteration (valid only inside `Loop`). */
export function Continue(): void {
  const frame = fnFrameStack[fnFrameStack.length - 1];
  if (!frame || blockStack.length === 0) tslError("tsl-statement-outside-fn", "Continue() is a statement and is only valid inside Loop() inside Fn(() => { ... })");
  if (frame.loopDepth <= 0) tslError("invalid-tsl-graph", "Continue() is only valid inside Loop()");
  record({ s: "continue" }, "Continue()");
}

/** Discard the current fragment (fragment stage only). With a boolean `condition`, discards only when true. */
export function Discard(condition?: TslInput): void {
  if (condition !== undefined) {
    If(condition, () => { record({ s: "discard" }, "Discard()"); });
    return;
  }
  record({ s: "discard" }, "Discard()");
}

/** Return early from the enclosing `Fn` block with `value`. */
export function Return(value?: TslInput): TslNode | undefined {
  const frame = fnFrameStack[fnFrameStack.length - 1];
  if (!frame || blockStack.length === 0) tslError("tsl-statement-outside-fn", "Return() is a statement and is only valid inside Fn(() => { ... })");
  if (value === undefined) {
    record({ s: "return" }, "Return()");
    return undefined;
  }
  const node = toNode(value);
  frame.returns.push(node);
  record({ s: "return", value: node }, "Return()");
  return node;
}

/** `Fn(callback)`: callback runs once per call site; its statements and return node become an inline block. */
export function Fn(callback: (...args: TslNode[]) => TslInput | void): (...args: TslInput[]) => TslNode {
  return (...args: TslInput[]): TslNode => {
    const argNodes = args.map((arg) => toNode(arg));
    const frame = { loopDepth: 0, returns: [] as TslNode[] };
    fnFrameStack.push(frame);
    let block: TslBlock;
    let result: TslInput | void;
    try {
      const recorded = withBlock(() => callback(...argNodes));
      block = recorded.block;
      result = recorded.result;
    } finally {
      fnFrameStack.pop();
    }
    if (result === undefined) {
      if (frame.returns.length === 0) {
        tslError("invalid-tsl-graph", "Fn callback must return a node (statement-only Fn blocks have no value to use)");
      }
      const first = frame.returns[0]!;
      for (const ret of frame.returns) {
        if (ret.type !== first.type) tslError("tsl-type-mismatch", `Return() types must match inside Fn (got ${first.type} and ${ret.type})`);
      }
      return new TslNode(first.type, { k: "call", block, result: first, args: argNodes });
    }
    const returned = toNode(result);
    for (const ret of frame.returns) {
      if (ret.type !== returned.type && !(returned.type === "float" && (ret.type === "int" || ret.type === "uint"))) {
        tslError("tsl-type-mismatch", `Return() type ${ret.type} does not match Fn return type ${returned.type}`);
      }
    }
    return new TslNode(returned.type, { k: "call", block, result: returned, args: argNodes });
  };
}

export interface TslIfChain {
  ElseIf(condition: TslInput, body: () => void): TslIfChain;
  Else(body: () => void): void;
}

/** `If(cond, () => { ... }).ElseIf(...).Else(...)` — statement form, valid only inside `Fn`. */
export function If(condition: TslInput, body: () => void): TslIfChain {
  const branches: { cond: TslNode; block: TslBlock }[] = [];
  const statement: { s: "if"; branches: { cond: TslNode; block: TslBlock }[]; otherwise?: TslBlock } = { s: "if", branches };
  record(statement as TslStatement, "If()");
  const addBranch = (cond: TslInput, fn: () => void): void => {
    const node = toNode(cond);
    if (node.type !== "bool") tslError("tsl-type-mismatch", `If condition must be a bool node (got ${node.type}); build one with lessThan/greaterThan/equal/and/or/not`);
    branches.push({ cond: node, block: withBlock(fn).block });
  };
  addBranch(condition, body);
  const chain: TslIfChain = {
    ElseIf(cond, fn) { addBranch(cond, fn); return chain; },
    Else(fn) { statement.otherwise = withBlock(fn).block; }
  };
  return chain;
}

export const TSL_MAX_STATIC_LOOP = 1024;

/** `Loop(count | { start, end }, ({ i }) => { ... })` — statement form, valid only inside `Fn`. */
export function Loop(range: number | TslNode | { readonly start?: TslInput; readonly end: TslInput }, body: (scope: { i: TslNode }) => void): void {
  const bounds = typeof range === "number" || range instanceof TslNode ? { start: 0, end: range } : range;
  const start = toIntNode(bounds.start ?? 0, "Loop start");
  const end = toIntNode(bounds.end, "Loop end");
  if (start.data.k === "const" && end.data.k === "const" && end.data.value[0]! - start.data.value[0]! > TSL_MAX_STATIC_LOOP) {
    tslError("invalid-tsl-graph", `Loop of ${end.data.value[0]! - start.data.value[0]!} iterations exceeds the ${TSL_MAX_STATIC_LOOP} iteration limit`);
  }
  const index = new TslNode("int", { k: "loopIndex" });
  const frame = fnFrameStack[fnFrameStack.length - 1];
  if (frame) frame.loopDepth += 1;
  let loopBlock: TslBlock;
  try {
    loopBlock = withBlock(() => body({ i: index })).block;
  } finally {
    if (frame) frame.loopDepth -= 1;
  }
  const statement: TslStatement = { s: "loop", index, start, end, block: loopBlock };
  record(statement, "Loop()");
}

function toIntNode(value: TslInput, what: string): TslNode {
  if (typeof value === "number") {
    if (!Number.isInteger(value)) tslError("tsl-type-mismatch", `${what} must be an integer`);
    return new TslNode("int", { k: "const", value: [value] });
  }
  const node = toNode(value);
  if (node.type !== "int") tslError("tsl-type-mismatch", `${what} must be an int node (got ${node.type})`);
  return node;
}

/* ------------------------------------------------------------------------- */
/* Construction helpers                                                       */
/* ------------------------------------------------------------------------- */

export function constNode(type: TslType, value: readonly number[]): TslNode {
  if (value.length !== componentCount(type)) tslError("invalid-tsl-graph", `${type} constant needs ${componentCount(type)} component(s), got ${value.length}`);
  for (const component of value) {
    if (!Number.isFinite(component)) tslError("invalid-tsl-graph", `${type} constant has a non-finite component`);
  }
  return new TslNode(type, { k: "const", value: [...value] });
}

export function parseHexColor(value: string): readonly [number, number, number] {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (!match) {
    try { const [r, g, b] = parseAuraColorSrgb(value); return [r, g, b]; } catch { /* reported below */ }
    tslError("invalid-tsl-graph", `COLOR_INVALID: unsupported color "${value}" (use any CSS colour: "#rgb", "#rrggbb", rgb(), hsl(), a name)`);
  }
  let hex = match[1]!;
  if (hex.length === 3) hex = hex.split("").map((c) => c + c).join("");
  return [parseInt(hex.slice(0, 2), 16) / 255, parseInt(hex.slice(2, 4), 16) / 255, parseInt(hex.slice(4, 6), 16) / 255];
}

export function toNode(value: TslInput): TslNode {
  if (value instanceof TslNode) return value;
  if (typeof value === "number") return constNode("float", [value]);
  if (typeof value === "boolean") return constNode("bool", [value ? 1 : 0]);
  if (typeof value === "string") return constNode("vec3", [...parseHexColor(value)]);
  if (Array.isArray(value) && value.length >= 2 && value.length <= 4) return constNode(vecOf(value.length), value as readonly number[]);
  return tslError("invalid-tsl-graph", `cannot convert ${String(value)} to a node`);
}

/** Promote numeric argument types to one generic type (float, int, uint, or vector). */
function promoteGen(op: string, types: readonly TslType[], allowInt: boolean): TslType {
  let dim = 1;
  let sawFloat = false;
  let sawInt = false;
  let sawUint = false;
  for (const type of types) {
    if (type === "bool" || type.startsWith("bvec") || isSamplerType(type) || isMat(type)) {
      tslError("tsl-type-mismatch", `${op}() cannot take a ${type} operand`);
    }
    const d = dimOf(type);
    if (d > 1) {
      if (dim > 1 && d !== dim) tslError("tsl-type-mismatch", `${op}() cannot combine ${vecOf(dim)} with ${type}`);
      dim = d;
    }
    const sc = scalarOf(type);
    if (sc === "int") sawInt = true;
    else if (sc === "uint") sawUint = true;
    else sawFloat = true;
  }
  if (allowInt && !sawFloat) {
    if (sawUint && !sawInt) return vecOfScalar("uint", dim);
    if (sawInt && !sawUint) return vecOfScalar("int", dim);
  }
  if (dim > 1) return vecOf(dim);
  return allowInt && !sawFloat && !sawUint ? "int" : "float";
}

const COMPARISONS: ReadonlySet<TslOpName> = new Set(["lessThan", "greaterThan", "lessThanEqual", "greaterThanEqual", "equal", "notEqual"]);

/** Result type (and validation) for an op over already-converted argument nodes. */
/** Result type of an arithmetic op with at least one matrix operand. */
function matrixOpType(name: TslOpName, types: readonly TslType[]): TslType {
  const [a, b] = types as [TslType, TslType];
  if (name === "add" || name === "sub") {
    if (a !== b) tslError("tsl-type-mismatch", `${name}() needs two matrices of one size (got ${a} and ${b})`);
    return a;
  }
  if (name !== "mul") return tslError("tsl-type-mismatch", `${name}() cannot take a matrix operand`);
  if (isMat(a) && isMat(b)) {
    if (a !== b) tslError("tsl-type-mismatch", `cannot multiply ${a} by ${b}`);
    return a;
  }
  const matrix = isMat(a) ? a : b;
  const other = isMat(a) ? b : a;
  if (isNumericScalar(other)) return matrix;
  if (isVec(other) && dimOf(other) === matDim(matrix)) return other;
  return tslError("tsl-type-mismatch", `cannot multiply ${a} by ${b}: a ${matrix} multiplies a vec${matDim(matrix)}, a number or another ${matrix}`);
}

export function opResultType(name: TslOpName, args: readonly TslNode[]): TslType {
  if (name === "lightProbeGrid") {
    if (!args.every(arg => arg.type === "vec3")) return tslError("tsl-type-mismatch", "lightProbeGrid needs a vec3 world position and normal");
    return "vec3";
  }
  if (name === "viewportColor") {
    if (args[0]?.type !== "vec2" || args[1]?.type !== "float") return tslError("tsl-type-mismatch", "viewportColor needs a vec2 uv and a float level");
    return "vec4";
  }
  const types = args.map((arg) => arg.type);
  if ((name === "add" || name === "sub" || name === "mul") && types.some(isMat)) return matrixOpType(name, types);
  switch (name) {
    case "transpose": case "inverse":
      if (!isMat(types[0]!)) tslError("tsl-type-mismatch", `${name}() needs a matrix (got ${types[0]})`);
      return types[0]!;
    case "determinant":
      if (!isMat(types[0]!)) tslError("tsl-type-mismatch", `determinant() needs a matrix (got ${types[0]})`);
      return "float";
    case "add": case "sub": case "mul":
      return promoteGen(name, types, true);
    case "min": case "max": case "clamp":
      return promoteGen(name, types, true);
    case "div": case "mod": case "pow": case "atan2": case "step":
      return promoteGen(name, types, false);
    case "mix": case "smoothstep":
      return promoteGen(name, types, false);
    case "sin": case "cos": case "tan": case "sqrt": case "exp": case "log": case "fract": case "floor": case "ceil": case "saturate": case "toFloat":
      return promoteGen(name, types, false);
    case "abs": case "sign": case "negate": case "oneMinus":
      return promoteGen(name, types, name === "abs" || name === "negate");
    case "asin": case "acos": case "atan": case "sinh": case "cosh": case "tanh": case "asinh": case "acosh": case "atanh":
    case "exp2": case "log2": case "inverseSqrt": case "trunc": case "round": case "degrees": case "radians":
    case "dFdx": case "dFdy": case "fwidth":
      return promoteGen(name, types, false);
    case "floatBitsToInt":
      if (types[0] !== "float") tslError("tsl-type-mismatch", "floatBitsToInt requires float");
      return "int";
    case "intBitsToFloat":
      if (types[0] !== "int") tslError("tsl-type-mismatch", "intBitsToFloat requires int");
      return "float";
    case "floatBitsToUint":
      if (types[0] !== "float") tslError("tsl-type-mismatch", "floatBitsToUint requires float");
      return "uint";
    case "uintBitsToFloat":
      if (types[0] !== "uint") tslError("tsl-type-mismatch", "uintBitsToFloat requires uint");
      return "float";
    case "packHalf2x16": case "packSnorm2x16": case "packUnorm2x16":
      if (types[0] !== "vec2") tslError("tsl-type-mismatch", `${name}() requires vec2 (got ${types[0]})`);
      return "uint";
    case "unpackHalf2x16": case "unpackSnorm2x16": case "unpackUnorm2x16":
      if (types[0] !== "uint") tslError("tsl-type-mismatch", `${name}() requires uint (got ${types[0]})`);
      return "vec2";
    case "packUnorm4x8": case "packSnorm4x8":
      if (types[0] !== "vec4") tslError("tsl-type-mismatch", `${name}() requires vec4 (got ${types[0]})`);
      return "uint";
    case "unpackUnorm4x8": case "unpackSnorm4x8":
      if (types[0] !== "uint") tslError("tsl-type-mismatch", `${name}() requires uint (got ${types[0]})`);
      return "vec4";
    case "countOneBits": case "countLeadingZeros": case "countTrailingZeros":
      if (!isIntScalar(types[0]!)) tslError("tsl-type-mismatch", `${name}() requires an int or uint operand (got ${types[0]})`);
      return types[0]!;
    case "hash":
      if (!isNumericScalar(types[0]!)) tslError("tsl-type-mismatch", "hash() takes a float seed; combine a vector into one number first (for example with dot)");
      return "float";
    case "bitNot":
      if (!isIntScalar(types[0]!)) tslError("tsl-type-mismatch", "bitNot() needs an int or uint operand");
      return types[0]!;
    case "modInt":
      if (types[0] !== "int" || types[1] !== "int") tslError("tsl-type-mismatch", "modInt() needs two int operands (convert with int())");
      return "int";
    case "bitAnd": case "bitOr": case "bitXor": case "shiftLeft": case "shiftRight":
      if (!isIntScalar(types[0]!) || types[0] !== types[1]) tslError("tsl-type-mismatch", `${name}() needs two matching int or uint operands`);
      return types[0]!;
    case "reflect": case "faceForward": {
      const type = promoteGen(name, types, false);
      if (!isFloatVec(type) || types.some((entry) => entry !== type)) tslError("tsl-type-mismatch", `${name}() needs vectors of one size`);
      return type;
    }
    case "refract": {
      if (!isFloatVec(types[0]!) || types[0] !== types[1]) tslError("tsl-type-mismatch", "refract() needs an incident and a normal vector of one size");
      if (!isNumericScalar(types[2]!)) tslError("tsl-type-mismatch", "refract() takes a scalar ratio of indices of refraction");
      return types[0]!;
    }
    case "normalize": {
      const type = promoteGen(name, types, false);
      if (!isFloatVec(type)) tslError("tsl-type-mismatch", "normalize() needs a vec2, vec3 or vec4");
      return type;
    }
    case "length": case "distance": case "dot": {
      promoteGen(name, types, false);
      return "float";
    }
    case "cross":
      if (types[0] !== "vec3" || types[1] !== "vec3") tslError("tsl-type-mismatch", "cross() needs two vec3 operands");
      return "vec3";
    case "toInt":
      if (!isNumericScalar(types[0]!) && types[0] !== "bool") tslError("tsl-type-mismatch", "int() needs a scalar operand");
      return "int";
    case "toUint":
      if (!isNumericScalar(types[0]!) && types[0] !== "bool") tslError("tsl-type-mismatch", "uint() needs a scalar operand");
      return "uint";
    case "not":
      if (types[0] !== "bool") tslError("tsl-type-mismatch", "not() needs a bool operand");
      return "bool";
    case "and": case "or":
      if (types[0] !== "bool" || types[1] !== "bool") tslError("tsl-type-mismatch", `${name}() needs two bool operands`);
      return "bool";
    case "select": {
      if (types[0] !== "bool") tslError("tsl-type-mismatch", "select() condition must be a bool node");
      if (types[1] === types[2] && (types[1] === "bool" || types[1]!.startsWith("bvec"))) return types[1]!;
      return promoteGen(name, types.slice(1), true);
    }
    default:
      if (COMPARISONS.has(name)) {
        for (const type of types) if (!isNumericScalar(type) && !(name === "equal" || name === "notEqual")) tslError("tsl-type-mismatch", `${name}() compares float or int scalars`);
        if (types.some(isMat)) tslError("tsl-type-mismatch", `${name}() cannot compare matrices`);
        if (name !== "equal" && name !== "notEqual" && types.length !== 2) tslError("invalid-tsl-graph", `${name}() takes two operands`);
        return "bool";
      }
      return tslError("tsl-unsupported-node", `unsupported op ${String(name)}`);
  }
}

export const ARITY: Readonly<Record<TslOpName, number>> = {
  sin: 1, cos: 1, tan: 1, abs: 1, sign: 1, sqrt: 1, exp: 1, log: 1, fract: 1, floor: 1, ceil: 1, normalize: 1,
  saturate: 1, oneMinus: 1, negate: 1, length: 1, not: 1, toFloat: 1, toInt: 1, toUint: 1,
  add: 2, sub: 2, mul: 2, div: 2, mod: 2, pow: 2, min: 2, max: 2, step: 2, dot: 2, cross: 2, lightProbeGrid: 2, viewportColor: 2, distance: 2, atan2: 2,
  lessThan: 2, greaterThan: 2, lessThanEqual: 2, greaterThanEqual: 2, equal: 2, notEqual: 2, and: 2, or: 2,
  mix: 3, smoothstep: 3, clamp: 3, select: 3,
  asin: 1, acos: 1, atan: 1, sinh: 1, cosh: 1, tanh: 1, asinh: 1, acosh: 1, atanh: 1, exp2: 1, log2: 1, inverseSqrt: 1,
  trunc: 1, round: 1, degrees: 1, radians: 1, dFdx: 1, dFdy: 1, fwidth: 1, hash: 1, bitNot: 1,
  floatBitsToInt: 1, intBitsToFloat: 1, floatBitsToUint: 1, uintBitsToFloat: 1,
  packHalf2x16: 1, unpackHalf2x16: 1, packSnorm2x16: 1, unpackSnorm2x16: 1, packUnorm2x16: 1, unpackUnorm2x16: 1,
  packUnorm4x8: 1, unpackUnorm4x8: 1, packSnorm4x8: 1, unpackSnorm4x8: 1,
  countOneBits: 1, countLeadingZeros: 1, countTrailingZeros: 1,
  transpose: 1, determinant: 1, inverse: 1,
  reflect: 2, modInt: 2, bitAnd: 2, bitOr: 2, bitXor: 2, shiftLeft: 2, shiftRight: 2,
  refract: 3, faceForward: 3
};

/** Build an op node, folding it to a constant when every argument is a constant. */
export function op(name: TslOpName, ...inputs: TslInput[]): TslNode {
  if (inputs.length !== ARITY[name]) tslError("invalid-tsl-graph", `${name}() takes ${ARITY[name]} argument(s), got ${inputs.length}`);
  const args = inputs.map((input) => toNode(input));
  const type = opResultType(name, args);
  if (name !== "lightProbeGrid" && name !== "viewportColor" && args.every((arg) => arg.data.k === "const")) {
    const folded = evalOp(name, args.map((arg) => ({ type: arg.type, value: (arg.data as { value: readonly number[] }).value })), type);
    return constNode(type, folded);
  }
  return new TslNode(type, { k: "op", op: name, args });
}

/* ------------------------------------------------------------------------- */
/* Numeric op semantics (shared by constant folding and the interpreter)      */
/* ------------------------------------------------------------------------- */

export interface TslValue { readonly type: TslType; readonly value: readonly number[]; }

const at = (value: readonly number[], index: number): number => (value.length === 1 ? value[0]! : value[index]!);
const glslFract = (x: number): number => x - Math.floor(x);
const glslSign = (x: number): number => (x > 0 ? 1 : x < 0 ? -1 : 0);
const glslMod = (x: number, y: number): number => x - y * Math.floor(x / y);
const smooth = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** Round half to even, the rule WGSL `round` and GLSL `roundEven` share. */
const roundEven = (x: number): number => {
  const floor = Math.floor(x);
  const diff = x - floor;
  if (diff < 0.5) return floor;
  if (diff > 0.5) return floor + 1;
  return floor % 2 === 0 ? floor : floor + 1;
};

const hashScratch = new DataView(new ArrayBuffer(4));
/**
 * `hash(seed)`: the bits of the 32-bit float seed, plus 0x9e3779b9 (so a zero seed is not a fixed point), through an
 * integer mixer (xor-shift 16, multiply 0x7feb352d, xor-shift 15, multiply 0x846ca68b, xor-shift 16), the top 24 bits
 * scaled to 0..1. Both shader languages run the same wrapping 32-bit steps, so a seed gives the same value on the CPU,
 * in GLSL and in WGSL.
 */
export function tslHashValue(seed: number): number {
  const single = Math.fround(seed);
  hashScratch.setFloat32(0, single === 0 ? 0 : single);
  let h = (hashScratch.getUint32(0) + 0x9e3779b9) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return (h >>> 8) / 16777216;
}

function floatToHalfBits(value: number): number {
  hashScratch.setFloat32(0, Math.fround(value));
  const bits = hashScratch.getUint32(0);
  const sign = (bits >>> 16) & 0x8000;
  const exp = (bits >>> 23) & 0xff;
  let mant = bits & 0x7fffff;
  if (exp === 0xff) return sign | 0x7c00 | (mant !== 0 ? 0x200 : 0);
  const hExp = exp - 127 + 15;
  if (hExp >= 0x1f) return sign | 0x7c00;
  if (hExp <= 0) {
    if (hExp < -10) return sign;
    mant |= 0x800000;
    const shift = 14 - hExp;
    const rounded = mant >>> shift;
    const rem = mant & ((1 << shift) - 1);
    const half = 1 << (shift - 1);
    return sign | (rounded + (rem > half || (rem === half && (rounded & 1) === 1) ? 1 : 0));
  }
  const rounded = mant >>> 13;
  const rem = mant & 0x1fff;
  return sign | (((hExp << 10) | rounded) + (rem > 0x1000 || (rem === 0x1000 && (rounded & 1) === 1) ? 1 : 0));
}

function halfBitsToFloat(bits: number): number {
  const sign = (bits & 0x8000) !== 0 ? -1 : 1;
  const exp = (bits >>> 10) & 0x1f;
  const mant = bits & 0x3ff;
  if (exp === 0) return sign * 2 ** -14 * (mant / 1024);
  if (exp === 0x1f) return mant !== 0 ? Number.NaN : sign * Number.POSITIVE_INFINITY;
  return sign * 2 ** (exp - 15) * (1 + mant / 1024);
}

function popcount32(u: number): number {
  let x = u >>> 0;
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  x = (x + (x >>> 4)) & 0x0f0f0f0f;
  return Math.imul(x, 0x01010101) >>> 24;
}

function ctz32(u: number): number {
  const x = u >>> 0;
  return x === 0 ? 32 : 31 - Math.clz32(x & -x);
}

const clampRange = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

const dotOf = (a: readonly number[], b: readonly number[]): number => a.reduce((sum, value, index) => sum + value * b[index]!, 0);

/** Arithmetic with a matrix operand: product, sum, difference, transpose, determinant, inverse. */
function evalMatrixOp(name: TslOpName, args: readonly TslValue[]): number[] {
  const [a, b] = args as [TslValue, TslValue | undefined];
  if (name === "transpose") return matrixTranspose(a.value, matDim(a.type));
  if (name === "determinant") return [matrixDeterminant(a.value, matDim(a.type))];
  if (name === "inverse") return matrixInverse(a.value, matDim(a.type));
  const other = b!;
  if (name === "add") return a.value.map((component, index) => component + other.value[index]!);
  if (name === "sub") return a.value.map((component, index) => component - other.value[index]!);
  if (isMat(a.type) && isMat(other.type)) return matrixMultiply(a.value, other.value, matDim(a.type));
  if (isMat(a.type) && isVec(other.type)) return matrixTimesVector(a.value, other.value, matDim(a.type));
  if (isVec(a.type)) return vectorTimesMatrix(a.value, other.value, matDim(other.type));
  const matrix = isMat(a.type) ? a : other;
  const scalar = (isMat(a.type) ? other : a).value[0]!;
  return matrix.value.map((component) => component * scalar);
}

export function evalOp(name: TslOpName, args: readonly TslValue[], resultType: TslType): number[] {
  if (args.some((arg) => isMat(arg.type))) return evalMatrixOp(name, args);
  const n = dimOf(resultType);
  const values = args.map((arg) => arg.value);
  const cw = (fn: (...xs: number[]) => number): number[] => Array.from({ length: n }, (_, i) => fn(...values.map((v) => at(v, i))));
  switch (name) {
    case "add": return cw((a, b) => a! + b!);
    case "sub": return cw((a, b) => a! - b!);
    case "mul": return cw((a, b) => a! * b!);
    case "div": return cw((a, b) => a! / b!);
    case "mod": return cw((a, b) => glslMod(a!, b!));
    case "pow": return cw((a, b) => Math.pow(a!, b!));
    case "min": return cw((a, b) => Math.min(a!, b!));
    case "max": return cw((a, b) => Math.max(a!, b!));
    case "atan2": return cw((a, b) => Math.atan2(a!, b!));
    case "step": return cw((edge, x) => (x! < edge! ? 0 : 1));
    case "sin": return cw((a) => Math.sin(a!));
    case "cos": return cw((a) => Math.cos(a!));
    case "tan": return cw((a) => Math.tan(a!));
    case "abs": return cw((a) => Math.abs(a!));
    case "sign": return cw((a) => glslSign(a!));
    case "sqrt": return cw((a) => Math.sqrt(a!));
    case "exp": return cw((a) => Math.exp(a!));
    case "log": return cw((a) => Math.log(a!));
    case "fract": return cw((a) => glslFract(a!));
    case "floor": return cw((a) => Math.floor(a!));
    case "ceil": return cw((a) => Math.ceil(a!));
    case "saturate": return cw((a) => Math.min(1, Math.max(0, a!)));
    case "oneMinus": return cw((a) => 1 - a!);
    case "negate": return cw((a) => -a!);
    case "toFloat": return [values[0]![0]!];
    case "toInt": return [Math.trunc(values[0]![0]!) | 0];
    case "toUint": return [Math.trunc(values[0]![0]!) >>> 0];
    case "normalize": {
      const v = values[0]!;
      const len = Math.hypot(...v);
      return v.map((x) => x / len);
    }
    case "length": return [Math.hypot(...values[0]!)];
    case "dot": {
      const a = values[0]!;
      const b = values[1]!;
      const d = Math.max(a.length, b.length);
      let sum = 0;
      for (let i = 0; i < d; i++) sum += at(a, i) * at(b, i);
      return [sum];
    }
    case "distance": {
      const a = values[0]!;
      const b = values[1]!;
      const d = Math.max(a.length, b.length);
      let sum = 0;
      for (let i = 0; i < d; i++) sum += (at(a, i) - at(b, i)) ** 2;
      return [Math.sqrt(sum)];
    }
    case "cross": {
      const [ax, ay, az] = values[0] as [number, number, number];
      const [bx, by, bz] = values[1] as [number, number, number];
      return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
    }
    case "mix": return cw((a, b, t) => a! * (1 - t!) + b! * t!);
    case "smoothstep": return cw((e0, e1, x) => smooth(e0!, e1!, x!));
    case "clamp": return cw((x, lo, hi) => Math.min(Math.max(x!, lo!), hi!));
    case "select": return values[0]![0] ? [...values[1]!] : [...values[2]!];
    case "lessThan": return [values[0]![0]! < values[1]![0]! ? 1 : 0];
    case "greaterThan": return [values[0]![0]! > values[1]![0]! ? 1 : 0];
    case "lessThanEqual": return [values[0]![0]! <= values[1]![0]! ? 1 : 0];
    case "greaterThanEqual": return [values[0]![0]! >= values[1]![0]! ? 1 : 0];
    case "equal": return [values[0]![0]! === values[1]![0]! ? 1 : 0];
    case "notEqual": return [values[0]![0]! !== values[1]![0]! ? 1 : 0];
    case "and": return [values[0]![0]! && values[1]![0]! ? 1 : 0];
    case "or": return [values[0]![0]! || values[1]![0]! ? 1 : 0];
    case "not": return [values[0]![0]! ? 0 : 1];
    case "asin": return cw((a) => Math.asin(a!));
    case "acos": return cw((a) => Math.acos(a!));
    case "atan": return cw((a) => Math.atan(a!));
    case "sinh": return cw((a) => Math.sinh(a!));
    case "cosh": return cw((a) => Math.cosh(a!));
    case "tanh": return cw((a) => Math.tanh(a!));
    case "asinh": return cw((a) => Math.asinh(a!));
    case "acosh": return cw((a) => Math.acosh(a!));
    case "atanh": return cw((a) => Math.atanh(a!));
    case "exp2": return cw((a) => Math.pow(2, a!));
    case "log2": return cw((a) => Math.log2(a!));
    case "inverseSqrt": return cw((a) => 1 / Math.sqrt(a!));
    case "trunc": return cw((a) => Math.trunc(a!));
    case "round": return cw((a) => roundEven(a!));
    case "degrees": return cw((a) => a! * (180 / Math.PI));
    case "radians": return cw((a) => a! * (Math.PI / 180));
    // A constant does not change from one pixel to the next. Non-constant derivatives never reach here (see interpret.ts).
    case "dFdx": case "dFdy": case "fwidth": return cw(() => 0);
    case "floatBitsToInt":
      hashScratch.setFloat32(0, values[0]![0]!);
      return [hashScratch.getInt32(0)];
    case "intBitsToFloat":
      hashScratch.setInt32(0, values[0]![0]!);
      return [hashScratch.getFloat32(0)];
    case "floatBitsToUint":
      hashScratch.setFloat32(0, values[0]![0]!);
      return [hashScratch.getUint32(0)];
    case "uintBitsToFloat":
      hashScratch.setUint32(0, values[0]![0]! >>> 0);
      return [hashScratch.getFloat32(0)];
    case "packHalf2x16": {
      const [x, y] = values[0]!;
      return [(floatToHalfBits(x!) | (floatToHalfBits(y!) << 16)) >>> 0];
    }
    case "unpackHalf2x16": {
      const u = values[0]![0]! >>> 0;
      return [halfBitsToFloat(u & 0xffff), halfBitsToFloat((u >>> 16) & 0xffff)];
    }
    case "packSnorm2x16": {
      const [x, y] = values[0]!;
      const a = Math.round(clampRange(x!, -1, 1) * 32767) & 0xffff;
      const b = Math.round(clampRange(y!, -1, 1) * 32767) & 0xffff;
      return [(a | (b << 16)) >>> 0];
    }
    case "unpackSnorm2x16": {
      const u = values[0]![0]! >>> 0;
      const a = ((u & 0xffff) << 16) >> 16;
      const b = (((u >>> 16) & 0xffff) << 16) >> 16;
      return [Math.max(-1, a / 32767), Math.max(-1, b / 32767)];
    }
    case "packUnorm2x16": {
      const [x, y] = values[0]!;
      const a = Math.round(clampRange(x!, 0, 1) * 65535) & 0xffff;
      const b = Math.round(clampRange(y!, 0, 1) * 65535) & 0xffff;
      return [(a | (b << 16)) >>> 0];
    }
    case "unpackUnorm2x16": {
      const u = values[0]![0]! >>> 0;
      return [(u & 0xffff) / 65535, ((u >>> 16) & 0xffff) / 65535];
    }
    case "packUnorm4x8": {
      const v = values[0]!;
      const b0 = Math.round(clampRange(v[0]!, 0, 1) * 255) & 0xff;
      const b1 = Math.round(clampRange(v[1]!, 0, 1) * 255) & 0xff;
      const b2 = Math.round(clampRange(v[2]!, 0, 1) * 255) & 0xff;
      const b3 = Math.round(clampRange(v[3]!, 0, 1) * 255) & 0xff;
      return [(b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) >>> 0];
    }
    case "unpackUnorm4x8": {
      const u = values[0]![0]! >>> 0;
      return [(u & 0xff) / 255, ((u >>> 8) & 0xff) / 255, ((u >>> 16) & 0xff) / 255, ((u >>> 24) & 0xff) / 255];
    }
    case "packSnorm4x8": {
      const v = values[0]!;
      const b0 = Math.round(clampRange(v[0]!, -1, 1) * 127) & 0xff;
      const b1 = Math.round(clampRange(v[1]!, -1, 1) * 127) & 0xff;
      const b2 = Math.round(clampRange(v[2]!, -1, 1) * 127) & 0xff;
      const b3 = Math.round(clampRange(v[3]!, -1, 1) * 127) & 0xff;
      return [(b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) >>> 0];
    }
    case "unpackSnorm4x8": {
      const u = values[0]![0]! >>> 0;
      const s = (shift: number) => Math.max(-1, (((u >>> shift) & 0xff) << 24 >> 24) / 127);
      return [s(0), s(8), s(16), s(24)];
    }
    case "countOneBits": return [popcount32(values[0]![0]!)];
    case "countLeadingZeros": return [Math.clz32(values[0]![0]! >>> 0)];
    case "countTrailingZeros": return [ctz32(values[0]![0]!)];
    case "hash": return [tslHashValue(values[0]![0]!)];
    case "bitNot": return [resultType === "uint" ? (~values[0]![0]!) >>> 0 : ~values[0]![0]!];
    case "modInt": return [(values[0]![0]! % values[1]![0]!) || 0];
    case "bitAnd": return [resultType === "uint" ? (values[0]![0]! & values[1]![0]!) >>> 0 : values[0]![0]! & values[1]![0]!];
    case "bitOr": return [resultType === "uint" ? (values[0]![0]! | values[1]![0]!) >>> 0 : values[0]![0]! | values[1]![0]!];
    case "bitXor": return [resultType === "uint" ? (values[0]![0]! ^ values[1]![0]!) >>> 0 : values[0]![0]! ^ values[1]![0]!];
    case "shiftLeft": return [resultType === "uint" ? (values[0]![0]! << (values[1]![0]! & 31)) >>> 0 : values[0]![0]! << (values[1]![0]! & 31)];
    case "shiftRight": return [resultType === "uint" ? (values[0]![0]! >>> (values[1]![0]! & 31)) >>> 0 : values[0]![0]! >> (values[1]![0]! & 31)];
    case "reflect": {
      // I - 2 * dot(N, I) * N
      const [incident, normal] = values as [readonly number[], readonly number[]];
      const d = dotOf(normal, incident);
      return incident.map((component, index) => component - 2 * d * normal[index]!);
    }
    case "refract": {
      // k = 1 - eta^2 * (1 - dot(N, I)^2); zero vector when k < 0 (total internal reflection)
      const [incident, normal] = values as [readonly number[], readonly number[]];
      const eta = values[2]![0]!;
      const d = dotOf(normal, incident);
      const k = 1 - eta * eta * (1 - d * d);
      if (k < 0) return incident.map(() => 0);
      return incident.map((component, index) => eta * component - (eta * d + Math.sqrt(k)) * normal[index]!);
    }
    case "faceForward": {
      // N when dot(Nref, I) < 0, else -N
      const [normal, incident, reference] = values as [readonly number[], readonly number[], readonly number[]];
      return dotOf(reference, incident) < 0 ? [...normal] : normal.map((component) => -component);
    }
    default: return tslError("tsl-unsupported-node", `unsupported op ${String(name)}`);
  }
}

/* ------------------------------------------------------------------------- */
/* Swizzle + construct                                                        */
/* ------------------------------------------------------------------------- */

const SWIZZLE_SETS = ["xyzw", "rgba"] as const;

export function swizzle(src: TslNode, comps: string): TslNode {
  const set = SWIZZLE_SETS.find((candidate) => [...comps].every((c) => candidate.includes(c)));
  if (!set || comps.length < 1 || comps.length > 4) tslError("invalid-tsl-graph", `invalid swizzle ".${comps}"`);
  if (!isVec(src.type)) tslError("tsl-type-mismatch", `cannot swizzle a ${src.type}`);
  const indices = [...comps].map((c) => set.indexOf(c));
  if (indices.some((i) => i >= dimOf(src.type))) tslError("tsl-type-mismatch", `swizzle ".${comps}" is out of range for ${src.type}`);
  const normalized = indices.map((i) => "xyzw"[i]).join("");
  const type = vecOfScalar(scalarOf(src.type), indices.length);
  if (src.data.k === "const") return constNode(type, indices.map((i) => (src.data as { value: readonly number[] }).value[i]!));
  return new TslNode(type, { k: "swizzle", src, comps: normalized });
}

export function construct(type: TslVecType, inputs: readonly TslInput[]): TslNode {
  const targetScalar = scalarOf(type);
  const args = inputs.map((input) => {
    if (typeof input === "number") {
      if (targetScalar === "int") return constNode("int", [Math.trunc(input) | 0]);
      if (targetScalar === "uint") return constNode("uint", [Math.trunc(input) >>> 0]);
      if (targetScalar === "bool") return constNode("bool", [input ? 1 : 0]);
    }
    return toNode(input);
  });
  const need = dimOf(type);
  const total = args.reduce((sum, arg) => sum + dimOf(arg.type), 0);
  for (const arg of args) {
    if (isSamplerType(arg.type) || isMat(arg.type)) tslError("tsl-type-mismatch", `${type}() cannot take a ${arg.type}`);
    if (targetScalar !== "bool" && (arg.type === "bool" || arg.type.startsWith("bvec"))) {
      tslError("tsl-type-mismatch", `${type}() cannot take a ${arg.type}`);
    }
  }
  const broadcast = args.length === 1 && dimOf(args[0]!.type) === 1;
  if (!broadcast && total !== need) tslError("tsl-type-mismatch", `${type}() needs ${need} component(s) in total, got ${total}`);
  if (args.every((arg) => arg.data.k === "const")) {
    const raw = args.flatMap((arg) => [...(arg.data as { value: readonly number[] }).value]);
    const converted = raw.map((v) =>
      targetScalar === "int" ? (Math.trunc(v) | 0)
      : targetScalar === "uint" ? (Math.trunc(v) >>> 0)
      : targetScalar === "bool" ? (v ? 1 : 0)
      : v
    );
    return constNode(type, broadcast ? Array.from({ length: need }, () => converted[0]!) : converted);
  }
  return new TslNode(type, { k: "construct", args });
}

/** Values of a matrix node's components from the values of its arguments (shared by constant folding and the interpreter). */
export function matrixComponents(type: TslType, form: "diagonal" | "columns" | "scalars" | "shrink", args: readonly TslValue[]): number[] {
  const n = matDim(type);
  if (form === "diagonal") {
    const out = new Array<number>(n * n).fill(0);
    for (let i = 0; i < n; i += 1) out[i * n + i] = args[0]!.value[0]!;
    return out;
  }
  if (form === "shrink") {
    const source = args[0]!;
    const from = matDim(source.type);
    const out: number[] = [];
    for (let c = 0; c < n; c += 1) for (let r = 0; r < n; r += 1) out.push(source.value[c * from + r]!);
    return out;
  }
  return args.flatMap((arg) => [...arg.value]);
}

/**
 * `mat2 / mat3 / mat4` constructor: one number (that value on the diagonal), one larger matrix (its upper-left part),
 * one column vector per column, or every component as a number in column-major order.
 */
export function constructMatrix(type: "mat2" | "mat3" | "mat4", inputs: readonly TslInput[]): TslNode {
  const n = matDim(type);
  const args = inputs.map((input) => toNode(input));
  let form: "diagonal" | "columns" | "scalars" | "shrink";
  if (args.length === 1 && isNumericScalar(args[0]!.type)) form = "diagonal";
  else if (args.length === 1 && matDim(args[0]!.type) > n) form = "shrink";
  else if (args.length === n && args.every((arg) => dimOf(arg.type) === n)) form = "columns";
  else if (args.length === n * n && args.every((arg) => isNumericScalar(arg.type))) form = "scalars";
  else {
    return tslError("tsl-type-mismatch", `${type}() takes one number, one larger matrix, ${n} vec${n} columns or ${n * n} numbers in column-major order (got ${args.map((arg) => arg.type).join(", ") || "nothing"})`);
  }
  if (args.every((arg) => arg.data.k === "const")) {
    return constNode(type, matrixComponents(type, form, args.map((arg) => ({ type: arg.type, value: (arg.data as { value: readonly number[] }).value }))));
  }
  return new TslNode(type, { k: "matrix", form, args });
}

/** `varying(node)`: evaluate `node` once per vertex and interpolate it across the triangle. */
export function varyingNode(input: TslInput, interpolation: "flat" | "smooth" = "smooth"): TslNode {
  if (interpolation !== "flat" && interpolation !== "smooth") tslError("invalid-tsl-graph", "unsupported interpolation mode");
  const src = toNode(input);
  if (src.type !== "float" && !isVec(src.type)) tslError("tsl-type-mismatch", `varying() carries a float or a vector (got ${src.type})`);
  if (src.data.k === "const") return src;
  return new TslNode(src.type, { k: "varying", src, interpolation });
}

/* Swizzle accessors (x, y, z, w, xy, xyz, rgb, ...) defined once on the prototype. */
const swizzleKeys = new Set<string>();
function defineSwizzles(set: string): void {
  const build = (prefix: string, depth: number): void => {
    for (const ch of set) {
      const key = prefix + ch;
      swizzleKeys.add(key);
      if (depth < 4) build(key, depth + 1);
    }
  };
  build("", 1);
}
for (const set of SWIZZLE_SETS) defineSwizzles(set);
for (const key of swizzleKeys) {
  if (key in TslNode.prototype) continue;
  Object.defineProperty(TslNode.prototype, key, { configurable: true, get(this: TslNode) { return swizzle(this, key); } });
}

/** Swizzle accessors are defined dynamically; this declaration surfaces the common ones to TypeScript. */
export interface TslNode {
  readonly x: TslNode; readonly y: TslNode; readonly z: TslNode; readonly w: TslNode;
  readonly r: TslNode; readonly g: TslNode; readonly b: TslNode; readonly a: TslNode;
  readonly xy: TslNode; readonly xz: TslNode; readonly yz: TslNode; readonly zw: TslNode; readonly xyz: TslNode; readonly xyzw: TslNode;
  readonly rg: TslNode; readonly rgb: TslNode; readonly rgba: TslNode;
}
