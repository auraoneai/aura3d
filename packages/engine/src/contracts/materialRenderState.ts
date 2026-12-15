// three.js r187 parity, step s04: lowers the render-state options of a material spec
// (`nodes/materialRenderOptions.ts`) into the low-level `RenderState` both device back ends consume.
//
// One function serves `material.pbr` and its presets (through `productionPrimitiveRenderState`) and the
// custom-shader builders (through `customRenderState`), so an option means the same thing on every material.
// On WebGPU every field written here is part of the render-pipeline key (`resolveNativeRenderState`), except the
// stencil reference and the blend constant, which are set on the pass per draw.

import type { RenderState } from "@aura3d/rendering";
import type { BlendMode } from "@aura3d/rendering/contracts";
import type {
  AuraBlendEquationSpec, AuraBlendFactor, AuraBlendOperation, AuraDepthFunc, AuraMaterialRenderOptions,
  AuraPolygonOffsetSpec, AuraStencilOp, AuraStencilSpec
} from "../agent-api/nodes/materialRenderOptions.js";

const DEPTH_FUNCS: readonly AuraDepthFunc[] = ["never", "less", "equal", "less-equal", "greater", "not-equal", "greater-equal", "always"];
const STENCIL_OPS: readonly AuraStencilOp[] = ["keep", "zero", "replace", "increment", "decrement", "invert", "increment-wrap", "decrement-wrap"];
const BLEND_OPERATIONS: readonly AuraBlendOperation[] = ["add", "subtract", "reverse-subtract", "min", "max"];
const BLEND_FACTORS: readonly AuraBlendFactor[] = ["zero", "one", "src-color", "one-minus-src-color", "src-alpha", "one-minus-src-alpha",
  "dst-color", "one-minus-dst-color", "dst-alpha", "one-minus-dst-alpha", "constant", "one-minus-constant", "src-alpha-saturated"];

/** The spec fields this module reads. `AuraMaterialSpec` and `AuraCustomMaterialSpec` both satisfy it. */
export interface MaterialRenderOptionSource extends AuraMaterialRenderOptions {
  readonly side?: "front" | "back" | "double";
  readonly doubleSided?: boolean;
  readonly alphaHash?: boolean;
  readonly premultipliedAlpha?: boolean;
  readonly depthWrite?: boolean;
}

/** The part of a `RenderState` the render-state options decide. A field is present only when its option is set. */
export interface MaterialRenderStatePatch {
  forceSinglePass?: boolean;
  alphaHash?: boolean;
  premultipliedAlpha?: boolean;
  dithering?: boolean;
  toneMapped?: boolean;
  depthTest?: boolean;
  depthCompare?: "always" | "less-equal";
  depthCompareV2?: AuraDepthFunc;
  polygonOffset?: RenderState["polygonOffset"];
  colorWrite?: readonly [boolean, boolean, boolean, boolean];
  stencil?: NonNullable<RenderState["stencil"]>;
  blendMode?: BlendMode;
  blendConstant?: readonly [number, number, number, number];
  shadowCullMode?: "none" | "back" | "front";
}

function fail(owner: string, message: string): never {
  throw new RangeError(`${owner}: ${message}`);
}

function oneOf<T extends string>(owner: string, name: string, value: unknown, allowed: readonly T[]): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    fail(owner, `${name} must be one of ${allowed.join(", ")} (received ${JSON.stringify(value) ?? String(value)})`);
  }
  return value as T;
}

function byte(owner: string, name: string, value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 0xff) {
    fail(owner, `${name} must be an integer from 0 to 255, the stencil buffer has 8 bits (received ${String(value)})`);
  }
  return value;
}

function lowerPolygonOffset(owner: string, offset: AuraPolygonOffsetSpec): { factor: number; units: number } | undefined {
  if (offset === null || typeof offset !== "object") fail(owner, "polygonOffset must be an object { factor, units }");
  const factor = offset.factor ?? 0;
  const units = offset.units ?? 0;
  if (!Number.isFinite(factor) || !Number.isFinite(units)) fail(owner, "polygonOffset factor and units must be finite numbers");
  // The WebGPU depth bias is a signed 32-bit integer, so both back ends use the rounded value.
  const wholeUnits = Math.round(units);
  if (wholeUnits < -2147483648 || wholeUnits > 2147483647) fail(owner, "polygonOffset units is outside the signed 32-bit range");
  return factor === 0 && wholeUnits === 0 ? undefined : { factor, units: wholeUnits };
}

function lowerColorWrite(owner: string, value: AuraMaterialRenderOptions["colorWrite"]): readonly [boolean, boolean, boolean, boolean] {
  if (typeof value === "boolean") return [value, value, value, value];
  if (!Array.isArray(value) || value.length !== 4 || !value.every((channel) => typeof channel === "boolean")) {
    fail(owner, "colorWrite must be a boolean or four booleans [red, green, blue, alpha]");
  }
  return [value[0]!, value[1]!, value[2]!, value[3]!];
}

function lowerStencil(owner: string, stencil: AuraStencilSpec): NonNullable<RenderState["stencil"]> {
  if (stencil === null || typeof stencil !== "object") fail(owner, "stencil must be an object");
  return {
    compare: oneOf(owner, "stencil.func", stencil.func ?? "always", DEPTH_FUNCS),
    reference: byte(owner, "stencil.ref", stencil.ref ?? 0),
    readMask: byte(owner, "stencil.funcMask", stencil.funcMask ?? 0xff),
    writeMask: byte(owner, "stencil.writeMask", stencil.writeMask ?? 0xff),
    fail: oneOf(owner, "stencil.fail", stencil.fail ?? "keep", STENCIL_OPS),
    depthFail: oneOf(owner, "stencil.zFail", stencil.zFail ?? "keep", STENCIL_OPS),
    depthPass: oneOf(owner, "stencil.zPass", stencil.zPass ?? "keep", STENCIL_OPS)
  };
}

function lowerBlendEquation(owner: string, spec: AuraBlendEquationSpec): { blendMode: BlendMode; blendConstant?: readonly [number, number, number, number] } {
  if (spec === null || typeof spec !== "object") fail(owner, "blendEquation must be an object");
  const equation = oneOf(owner, "blendEquation.equation", spec.equation ?? "add", BLEND_OPERATIONS);
  const src = oneOf(owner, "blendEquation.src", spec.src ?? "src-alpha", BLEND_FACTORS);
  const dst = oneOf(owner, "blendEquation.dst", spec.dst ?? "one-minus-src-alpha", BLEND_FACTORS);
  const equationAlpha = oneOf(owner, "blendEquation.equationAlpha", spec.equationAlpha ?? equation, BLEND_OPERATIONS);
  // `src-alpha-saturated` is a colour-source factor only, so it never becomes the alpha default.
  const srcAlpha = oneOf(owner, "blendEquation.srcAlpha", spec.srcAlpha ?? (src === "src-alpha-saturated" ? "one" : src), BLEND_FACTORS);
  const dstAlpha = oneOf(owner, "blendEquation.dstAlpha", spec.dstAlpha ?? dst, BLEND_FACTORS);
  if (dst === "src-alpha-saturated" || srcAlpha === "src-alpha-saturated" || dstAlpha === "src-alpha-saturated") {
    fail(owner, "\"src-alpha-saturated\" is valid only as blendEquation.src");
  }
  const constant = spec.constant;
  if (constant !== undefined && (!Array.isArray(constant) || constant.length !== 4 || !constant.every((channel) => typeof channel === "number" && channel >= 0 && channel <= 1))) {
    fail(owner, "blendEquation.constant must be four numbers in 0..1 [red, green, blue, alpha]");
  }
  return {
    blendMode: { kind: "custom", color: { equation, src, dst }, alpha: { equation: equationAlpha, src: srcAlpha, dst: dstAlpha } },
    ...(constant === undefined ? {} : { blendConstant: [constant[0]!, constant[1]!, constant[2]!, constant[3]!] as const })
  };
}

/**
 * Validates the render-state options of `options` and returns the low-level fields they decide. `owner` names the
 * builder in error messages. `topology` is the topology the material is drawn with: polygon offset applies to filled
 * triangles only (as in WebGL), so it is left out for lines and points, where a WebGPU depth bias is not allowed.
 * Set `includeDefaults` when layering author options over an earlier override.
 */
export function lowerMaterialRenderOptions(
  options: MaterialRenderOptionSource,
  owner = "material",
  topology: "triangles" | "lines" | "points" = "triangles",
  includeDefaults = false
): MaterialRenderStatePatch {
  const patch: MaterialRenderStatePatch = {};
  for (const key of ["forceSinglePass", "dithering", "toneMapped", "alphaHash", "premultipliedAlpha"] as const) {
    const value = options[key];
    if (value !== undefined) {
      if (typeof value !== "boolean") fail(owner, key + " must be a boolean");
      patch[key] = value;
    }
  }
  if (options.depthTest !== undefined) {
    if (typeof options.depthTest !== "boolean") fail(owner, "depthTest must be a boolean");
    patch.depthTest = options.depthTest;
  }
  if (options.depthFunc !== undefined) {
    const func = oneOf(owner, "depthFunc", options.depthFunc, DEPTH_FUNCS);
    if (func !== "less-equal") {
      patch.depthCompareV2 = func;
      // The two-value legacy field cannot express the function. "always" keeps render paths that only read the
      // legacy field (and assume "less-equal") from treating this material as a default-depth draw.
      patch.depthCompare = "always";
    } else if (includeDefaults) {
      patch.depthCompareV2 = func;
      patch.depthCompare = func;
    }
  }
  if (options.polygonOffset !== undefined) {
    const offset = lowerPolygonOffset(owner, options.polygonOffset);
    if (topology === "triangles" && (offset || includeDefaults)) patch.polygonOffset = offset ?? null;
  }
  if (options.colorWrite !== undefined) {
    const mask = lowerColorWrite(owner, options.colorWrite);
    if (includeDefaults || !mask.every(Boolean)) patch.colorWrite = mask;
  }
  if (options.stencil !== undefined) patch.stencil = lowerStencil(owner, options.stencil);
  if (options.blendEquation !== undefined) {
    const blend = lowerBlendEquation(owner, options.blendEquation);
    patch.blendMode = blend.blendMode;
    if (blend.blendConstant) patch.blendConstant = blend.blendConstant;
  }
  // r187 parity (s09): `shadowSide` names the faces drawn into shadow maps, so the pass culls the other ones.
  if (options.shadowSide !== undefined) {
    const side = oneOf(owner, "shadowSide", options.shadowSide, ["front", "back", "double"] as const);
    patch.shadowCullMode = side === "double" ? "none" : side === "back" ? "front" : "back";
  }
  return patch;
}

/**
 * Cull mode for a spec's `side`. `"back"` draws back faces only (three.js `BackSide`): front faces are culled.
 * An explicit `doubleSided: true` wins. Any other value keeps `base`, the cull mode the material had before.
 */
export function materialCullMode<TBase extends "none" | "back" | "front">(spec: MaterialRenderOptionSource | undefined, base: TBase): TBase | "front" {
  return spec?.side === "back" && spec.doubleSided !== true ? "front" : base;
}

/** The face a ray may hit for a cull mode: culling front faces leaves the back faces. */
export function materialQuerySide(cullMode: "none" | "back" | "front"): "double" | "front" | "back" {
  return cullMode === "none" ? "double" : cullMode === "front" ? "back" : "front";
}

/** A base render state with the render-state options applied: `side: "back"` and a custom blend widen two fields. */
export type MaterialRenderStateWithOptions<TBase> = Omit<TBase, "cullMode" | "blendMode" | keyof MaterialRenderStatePatch>
  & MaterialRenderStatePatch & { cullMode: "none" | "back" | "front" };

/**
 * Applies the render-state options of `spec` on top of `base`, the state the material had without them. With no
 * option set the result is `base` itself. A custom blend equation makes the material blended: depth write then
 * follows the blended default (off) unless `depthWrite` is set on the spec.
 */
export function applyMaterialRenderOptions<TBase extends { blend: boolean; depthWrite: boolean; cullMode: "none" | "back" | "front"; blendMode?: BlendMode; blendedDepthWrite?: "allow" }>(
  base: TBase,
  spec: MaterialRenderOptionSource | undefined,
  owner = "material",
  topology: "triangles" | "lines" | "points" = "triangles"
): MaterialRenderStateWithOptions<TBase> {
  if (!spec) return base;
  const patch = lowerMaterialRenderOptions(spec, owner, topology);
  const cullMode = materialCullMode(spec, base.cullMode);
  if (cullMode === base.cullMode && Object.keys(patch).length === 0) return base;
  const state: MaterialRenderStateWithOptions<TBase> & { blend: boolean; depthWrite: boolean; blendedDepthWrite?: "allow" } = { ...base, ...patch, cullMode };
  if (patch.blendMode !== undefined) {
    const depthWrite = spec.depthWrite ?? false;
    state.blend = true;
    state.depthWrite = depthWrite;
    if (depthWrite) state.blendedDepthWrite = "allow";
    else delete state.blendedDepthWrite;
  }
  return state;
}
