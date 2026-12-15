// three.js r187 parity (s04): per-material render-state options.
//
// Three layers are checked here, none of them from source text:
//   1. `lowerMaterialRenderOptions` / `applyMaterialRenderOptions`: the spec-to-render-state mapping.
//   2. The materials the compiler really builds for `material.pbr`, its unlit and instanced forms, and
//      `material.custom`: the option must be on `material.renderState`, which is what both devices consume.
//   3. The WebGPU pipeline identity (`resolveNativeRenderState`): each fixed option must change the pipeline key,
//      and the two dynamic values (stencil reference, blend constant) must not.
//   4. The clear colour of the scene target a WebGPU frame without a tone operator draws into (s04b).
// Rendered pixels on both back ends are in tests/browser/parity-material-render-state.spec.ts.
import { describe, expect, it } from "vitest";
import { AURA_PRESET_DEFAULTS, material } from "../../../packages/engine/src/agent-api/nodes/material";
import { primitives } from "../../../packages/engine/src/agent-api/nodes/primitives";
import { instances } from "../../../packages/engine/src/agent-api/nodes/instances";
import { geometry } from "../../../packages/engine/src/agent-api/nodes/geometry";
import { texture, type TextureHandle } from "../../../packages/engine/src/agent-api/nodes/texture";
import { tsl } from "../../../packages/engine/src/agent-api/nodes/tsl/index";
import { materialIgnoredOptions } from "../../../packages/engine/src/agent-api/nodes/optionDiagnostics";
import {
  applyMaterialRenderOptions, lowerMaterialRenderOptions, materialCullMode, materialQuerySide
} from "../../../packages/engine/src/agent-api/compiler/materialRenderState";
import {
  createProductionPrimitiveMaterial, productionPrimitiveCullMode, productionPrimitiveMaterialPoolKey, productionPrimitiveRenderState
} from "../../../packages/engine/src/agent-api/compiler/primitives";
import { assertAuraCustomMaterialSpec, createCustomShaderMaterial, customMaterialCacheKey } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import type { AuraCustomMaterialSpec, AuraMaterialSpec, AuraPrimitiveNode } from "../../../packages/engine/src/agent-api/nodes/types";
import type { RenderCommandState, RenderDevice, RenderShaderProgram } from "../../../packages/rendering/src/RenderDevice";
import { identityInstanceAttributes, readsInstanceMatrix } from "../../../packages/rendering/src/forward/IdentityInstanceBinding";
import type { RendererPostProcessOptions } from "../../../packages/rendering/src/Renderer";
import { resolvePostprocessTargetFormat } from "../../../packages/rendering/src/renderer/PostprocessExecution";
import { postprocessSceneClearColor, postprocessTargetPromotedToLinearHdr } from "../../../packages/rendering/src/renderer/postprocessClearColor";
import { DEFAULT_RENDER_STATE, type RenderState } from "../../../packages/rendering/src/Material";
import { resolveNativeRenderState, type NativeRenderStateInput } from "../../../packages/rendering/src/webgpu/NativeRenderState";
import { renderPipelineStateKey } from "../../../packages/rendering/src/contracts/blend";
import { resolveDepthDrawState } from "../../../packages/rendering/src/DepthConvention";

const boxNode = (spec: AuraMaterialSpec): AuraPrimitiveNode => primitives.box({ name: "probe", material: spec }).toJSON() as AuraPrimitiveNode;

/** The render state of the material the compiler builds for a `material.pbr` box. */
function compiledState(options: AuraMaterialSpec): RenderState {
  const built = createProductionPrimitiveMaterial(boxNode(material.pbr(options)));
  try { return built.renderState; } finally { built.dispose(); }
}

const customSpec = (extra: Partial<AuraCustomMaterialSpec> = {}): AuraCustomMaterialSpec => ({
  glsl: { fragment: "out vec4 outColor; void main() { outColor = vec4(1.0, 0.5, 0.25, 1.0); }" },
  ...extra
});

function customState(extra: Partial<AuraCustomMaterialSpec>): RenderState {
  const built = createCustomShaderMaterial(customSpec(extra), "probe");
  try { return built.renderState; } finally { built.dispose(); }
}

/** WebGPU pipeline identity for a material render state, on the canvas formats the engine presents with. */
const nativeInput = (state: RenderCommandState): NativeRenderStateInput => ({
  state, topology: "triangles", colorFormats: ["bgra8unorm"], depthStencilFormat: "depth24plus-stencil8", sampleCount: 1,
  targetWidth: 64, targetHeight: 64, deviceGeneration: 1, targetKey: "target:main", targetGeneration: 1, shaderKey: "shader:pbr", layoutKey: "auto"
});
const native = (state: RenderState) => resolveNativeRenderState(nativeInput(state as RenderCommandState));
const pipelineKey = (options: AuraMaterialSpec): string => native(compiledState(options)).pipelineKey;

describe("material render-state options: spec to render state", () => {
  it("leaves the render state untouched when no option is set", () => {
    const base = { blend: false, depthWrite: true, cullMode: "back" as const };
    expect(applyMaterialRenderOptions(base, {})).toBe(base);
    expect(applyMaterialRenderOptions(base, undefined)).toBe(base);
    expect(applyMaterialRenderOptions(base, { side: "front" })).toBe(base);
    expect(lowerMaterialRenderOptions({})).toEqual({});
    // Options spelled with their default value are also a no-op, so the default fast paths stay eligible.
    expect(applyMaterialRenderOptions(base, { depthFunc: "less-equal", colorWrite: true, polygonOffset: { factor: 0, units: 0 } })).toBe(base);
    const plain = compiledState({ color: "#ffffff" });
    expect(plain).toEqual({ ...DEFAULT_RENDER_STATE, cullMode: "back" });
    expect(Object.keys(plain).sort()).toEqual(Object.keys({ ...DEFAULT_RENDER_STATE }).sort());
  });

  it("depthTest: false turns the depth test off and keeps depth write as authored", () => {
    expect(compiledState({ depthTest: false })).toMatchObject({ depthTest: false, depthWrite: true });
    expect(compiledState({ depthTest: false, depthWrite: false })).toMatchObject({ depthTest: false, depthWrite: false });
    expect(compiledState({ depthTest: true }).depthTest).toBe(true);
    expect(compiledState({}).depthTest).toBe(true);
    expect(() => lowerMaterialRenderOptions({ depthTest: "no" as never })).toThrow(/depthTest must be a boolean/);
  });

  it.each(["never", "less", "equal", "greater", "not-equal", "greater-equal", "always"] as const)("depthFunc %s reaches depthCompareV2", (func) => {
    const state = compiledState({ depthFunc: func });
    expect(state.depthCompareV2).toBe(func);
    // The legacy two-value field must not read "less-equal", or paths that only read it would treat the draw as default depth.
    expect(state.depthCompare).toBe("always");
    expect(native(state).depthStencil?.depthCompare).toBe(func);
  });

  it("depthFunc is authored in standard depth and flips under a reversed depth buffer", () => {
    const state = compiledState({ depthFunc: "less" });
    expect(resolveDepthDrawState(state, { mode: "reversed" }).depthCompareV2).toBe("greater");
    expect(resolveDepthDrawState(state, { mode: "standard" }).depthCompareV2).toBe("less");
    expect(() => lowerMaterialRenderOptions({ depthFunc: "lequal" as never }, "material.pbr")).toThrow(/material\.pbr: depthFunc must be one of never, less, equal, less-equal/);
  });

  it("polygonOffset carries factor and whole units, and is dropped for lines and points", () => {
    expect(compiledState({ polygonOffset: { factor: -2, units: -4 } }).polygonOffset).toEqual({ factor: -2, units: -4 });
    expect(compiledState({ polygonOffset: { factor: 1.5 } }).polygonOffset).toEqual({ factor: 1.5, units: 0 });
    // The WebGPU depth bias is an integer: both back ends receive the rounded value.
    expect(compiledState({ polygonOffset: { units: 2.6 } }).polygonOffset).toEqual({ factor: 0, units: 3 });
    expect(compiledState({ polygonOffset: {} }).polygonOffset).toBeNull();
    expect(lowerMaterialRenderOptions({ polygonOffset: { factor: -1, units: -1 } }, "material", "lines")).toEqual({});
    expect(lowerMaterialRenderOptions({ polygonOffset: { factor: -1, units: -1 } }, "material", "points")).toEqual({});
    expect(() => lowerMaterialRenderOptions({ polygonOffset: { factor: Number.NaN } })).toThrow(/finite/);
    expect(() => lowerMaterialRenderOptions({ polygonOffset: { units: 3e9 } })).toThrow(/32-bit/);
    // A line-topology primitive never receives a depth bias (WebGPU rejects one on a line pipeline).
    const lineNode = geometry.custom({ positions: [[0, 0, 0], [1, 0, 0]], topology: "lines" } as never, { material: material.pbr({ polygonOffset: { factor: -1, units: -1 } }) }).toJSON() as AuraPrimitiveNode;
    expect(productionPrimitiveRenderState(lineNode, 1)).not.toHaveProperty("polygonOffset");
  });

  it("colorWrite accepts a boolean or one flag per channel", () => {
    expect(compiledState({ colorWrite: false }).colorWrite).toEqual([false, false, false, false]);
    expect(compiledState({ colorWrite: [true, false, true, true] }).colorWrite).toEqual([true, false, true, true]);
    expect(compiledState({ colorWrite: true }).colorWrite).toEqual([true, true, true, true]);
    expect(() => lowerMaterialRenderOptions({ colorWrite: [true, false] as never })).toThrow(/four booleans/);
    expect(() => lowerMaterialRenderOptions({ colorWrite: 1 as never })).toThrow(/four booleans/);
  });

  it("stencil maps func, ref, masks and the three operations, with three.js defaults", () => {
    expect(compiledState({ stencil: {} }).stencil).toEqual({
      compare: "always", reference: 0, readMask: 0xff, writeMask: 0xff, fail: "keep", depthFail: "keep", depthPass: "keep"
    });
    expect(compiledState({ stencil: { func: "equal", ref: 3, funcMask: 0x0f, writeMask: 0, fail: "zero", zFail: "invert", zPass: "increment-wrap" } }).stencil).toEqual({
      compare: "equal", reference: 3, readMask: 0x0f, writeMask: 0, fail: "zero", depthFail: "invert", depthPass: "increment-wrap"
    });
    expect(compiledState({}).stencil).toBeNull();
    expect(() => lowerMaterialRenderOptions({ stencil: { ref: 256 } })).toThrow(/stencil\.ref must be an integer from 0 to 255/);
    expect(() => lowerMaterialRenderOptions({ stencil: { ref: 1.5 } })).toThrow(/stencil\.ref/);
    expect(() => lowerMaterialRenderOptions({ stencil: { writeMask: -1 } })).toThrow(/stencil\.writeMask/);
    expect(() => lowerMaterialRenderOptions({ stencil: { func: "eq" as never } })).toThrow(/stencil\.func must be one of/);
    expect(() => lowerMaterialRenderOptions({ stencil: { zPass: "incr" as never } })).toThrow(/stencil\.zPass must be one of/);
  });

  it("blendEquation lowers to a custom blend mode, with alpha defaulting to the colour fields", () => {
    const state = compiledState({ blendEquation: { equation: "reverse-subtract", src: "one", dst: "one" } });
    expect(state.blendMode).toEqual({
      kind: "custom", color: { equation: "reverse-subtract", src: "one", dst: "one" }, alpha: { equation: "reverse-subtract", src: "one", dst: "one" }
    });
    // A custom blend makes the material blended: no depth write, and it sorts with the transparent draws.
    expect(state).toMatchObject({ blend: true, depthWrite: false });
    expect(state.blendedDepthWrite).toBeUndefined();
    expect(compiledState({ blendEquation: {} }).blendMode).toEqual({
      kind: "custom", color: { equation: "add", src: "src-alpha", dst: "one-minus-src-alpha" }, alpha: { equation: "add", src: "src-alpha", dst: "one-minus-src-alpha" }
    });
    expect(compiledState({ blendEquation: { src: "dst-color", dst: "zero", equationAlpha: "max", srcAlpha: "one", dstAlpha: "one" } }).blendMode).toEqual({
      kind: "custom", color: { equation: "add", src: "dst-color", dst: "zero" }, alpha: { equation: "max", src: "one", dst: "one" }
    });
    // `src-alpha-saturated` is a colour-source factor only, so the alpha source falls back to "one".
    expect(compiledState({ blendEquation: { src: "src-alpha-saturated", dst: "one" } }).blendMode).toMatchObject({
      color: { src: "src-alpha-saturated", dst: "one" }, alpha: { src: "one", dst: "one" }
    });
  });

  it("blendEquation wins over blend and alphaMode, and an explicit depthWrite is an opt-in", () => {
    const state = compiledState({ blend: "additive", alphaMode: "opaque", blendEquation: { equation: "min" } });
    expect(state.blendMode).toMatchObject({ kind: "custom", color: { equation: "min" } });
    expect(state.blend).toBe(true);
    expect(compiledState({ blendEquation: { equation: "max" }, depthWrite: true })).toMatchObject({ depthWrite: true, blendedDepthWrite: "allow" });
    expect(compiledState({ blendEquation: { src: "constant", dst: "one-minus-constant", constant: [0.25, 0.5, 0.75, 1] } }).blendConstant).toEqual([0.25, 0.5, 0.75, 1]);
    expect(() => lowerMaterialRenderOptions({ blendEquation: { equation: "plus" as never } })).toThrow(/blendEquation\.equation must be one of add, subtract/);
    expect(() => lowerMaterialRenderOptions({ blendEquation: { dst: "src-alpha-saturated" } })).toThrow(/valid only as blendEquation\.src/);
    expect(() => lowerMaterialRenderOptions({ blendEquation: { constant: [2, 0, 0, 1] } })).toThrow(/four numbers in 0\.\.1/);
  });

  it("side: back culls front faces; doubleSided wins; front and double are unchanged", () => {
    expect(compiledState({ side: "back" }).cullMode).toBe("front");
    expect(compiledState({ side: "back", doubleSided: true }).cullMode).toBe("none");
    expect(compiledState({ side: "double" }).cullMode).toBe("none");
    expect(compiledState({ side: "front" }).cullMode).toBe("back");
    expect(compiledState({}).cullMode).toBe("back");
    // A plane and a see-through surface draw both faces by default; an authored side: "back" still wins.
    expect(productionPrimitiveCullMode(primitives.plane({ material: material.pbr({}) }).toJSON() as AuraPrimitiveNode, 1)).toBe("none");
    expect(productionPrimitiveCullMode(primitives.plane({ material: material.pbr({ side: "back" }) }).toJSON() as AuraPrimitiveNode, 1)).toBe("front");
    expect(productionPrimitiveCullMode(boxNode(material.pbr({ side: "back", opacity: 0.5 })), 0.5)).toBe("front");
    expect(materialCullMode({ side: "back" }, "back")).toBe("front");
    expect(materialCullMode({ side: "back", doubleSided: true }, "none")).toBe("none");
    expect(materialCullMode(undefined, "back")).toBe("back");
    // Ray queries hit the faces that are drawn.
    expect([materialQuerySide("none"), materialQuerySide("back"), materialQuerySide("front")]).toEqual(["double", "front", "back"]);
  });

  it("side: back and depthTest are no longer reported as ignored options", () => {
    expect(materialIgnoredOptions(material.pbr({ side: "back", depthTest: false }))).toEqual([]);
    expect(materialIgnoredOptions(material.metal({ side: "back", depthTest: false }))).toEqual([]);
    expect(material.pbr({ depthTest: false }).depthTest).toBe(false);
    expect(material.standard({ side: "back" }).side).toBe("back");
  });

  it("reaches the unlit, instanced and preset materials, not only plain PBR", () => {
    const options: AuraMaterialSpec = { depthFunc: "always", colorWrite: [true, true, false, true], polygonOffset: { factor: -1, units: -2 }, stencil: { ref: 2, zPass: "replace" }, side: "back" };
    const expected = {
      depthCompareV2: "always", colorWrite: [true, true, false, true], polygonOffset: { factor: -1, units: -2 }, cullMode: "front",
      stencil: { compare: "always", reference: 2, readMask: 0xff, writeMask: 0xff, fail: "keep", depthFail: "keep", depthPass: "replace" }
    };
    const nodes: AuraPrimitiveNode[] = [
      boxNode(material.pbr({ ...options, unlit: true })),
      instances.box({ transforms: [{ position: [0, 0, 0] }, { position: [2, 0, 0] }], material: material.pbr(options) }).toJSON() as AuraPrimitiveNode,
      instances.box({ transforms: [{ position: [0, 0, 0] }, { position: [2, 0, 0] }], material: material.pbr({ ...options, unlit: true }) }).toJSON() as AuraPrimitiveNode,
      boxNode(material.metal(options)), boxNode(material.rubber(options)), boxNode(material.clearcoat(options)), boxNode(material.emissive(options)), boxNode(material.physical(options))
    ];
    for (const node of nodes) {
      const built = createProductionPrimitiveMaterial(node);
      try { expect(built.renderState, built.name).toMatchObject(expected); } finally { built.dispose(); }
    }
  });

  it("separates pooled materials that differ only in a render-state option", () => {
    const key = (options: AuraMaterialSpec) => productionPrimitiveMaterialPoolKey(boxNode(material.pbr({ color: "#336699", ...options })));
    const variants: AuraMaterialSpec[] = [
      {}, { depthTest: false }, { depthFunc: "always" }, { polygonOffset: { factor: -1, units: -1 } }, { colorWrite: [true, false, true, true] },
      { stencil: { ref: 1, zPass: "replace" } }, { stencil: { ref: 2, zPass: "replace" } }, { blendEquation: { equation: "max" } }, { side: "back" }
    ];
    expect(new Set(variants.map(key)).size).toBe(variants.length);
    expect(key({ depthFunc: "always" })).toBe(key({ depthFunc: "always" }));
  });
});

describe("material render-state options: material.custom", () => {
  it("carries the same options through customRenderState", () => {
    expect(customState({ depthFunc: "greater" })).toMatchObject({ depthCompareV2: "greater", depthCompare: "always" });
    expect(customState({ polygonOffset: { factor: -1, units: -1 } }).polygonOffset).toEqual({ factor: -1, units: -1 });
    expect(customState({ colorWrite: false }).colorWrite).toEqual([false, false, false, false]);
    expect(customState({ stencil: { func: "not-equal", ref: 1 } }).stencil).toMatchObject({ compare: "not-equal", reference: 1 });
    expect(customState({ side: "back" }).cullMode).toBe("front");
    expect(customState({ depthTest: false }).depthTest).toBe(false);
  });

  it("blending: custom is accepted with a blendEquation and still rejected without one", () => {
    expect(() => assertAuraCustomMaterialSpec(customSpec({ blending: "custom" }))).toThrowError(/blending "custom" needs blendEquation/);
    const spec = customSpec({ blending: "custom", blendEquation: { equation: "subtract", src: "one", dst: "one" } });
    expect(() => assertAuraCustomMaterialSpec(spec)).not.toThrow();
    const state = customState({ blending: "custom", blendEquation: { equation: "subtract", src: "one", dst: "one" } });
    expect(state.blendMode).toEqual({ kind: "custom", color: { equation: "subtract", src: "one", dst: "one" }, alpha: { equation: "subtract", src: "one", dst: "one" } });
    expect(state).toMatchObject({ blend: true, depthWrite: false });
    // A blendEquation alone selects custom blending as well.
    expect(customState({ blendEquation: { equation: "max" } })).toMatchObject({ blend: true, depthWrite: false, blendMode: { kind: "custom", color: { equation: "max" } } });
    expect(material.custom(spec).custom?.blendEquation).toEqual({ equation: "subtract", src: "one", dst: "one" });
  });

  it("validates the options at the builder with the invalid-material-spec error", () => {
    expect(() => material.custom(customSpec({ depthFunc: "lequal" as never }))).toThrowError(/depthFunc must be one of/);
    expect(() => material.custom(customSpec({ stencil: { ref: 999 } }))).toThrowError(/stencil\.ref/);
    expect(() => material.custom(customSpec({ colorWrite: [true] as never }))).toThrowError(/four booleans/);
    try { material.custom(customSpec({ polygonOffset: { factor: Number.NaN } })); expect.unreachable(); } catch (error) {
      expect((error as { code?: string }).code).toBe("invalid-material-spec");
    }
  });

  it("gives specs that differ only in a render-state option different program cache keys", () => {
    const keys = [
      customSpec(), customSpec({ depthFunc: "always" }), customSpec({ polygonOffset: { factor: -1, units: -1 } }), customSpec({ colorWrite: false }),
      customSpec({ stencil: { ref: 1, zPass: "replace" } }), customSpec({ blendEquation: { equation: "max" } })
    ].map(customMaterialCacheKey);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("material render-state options: WebGPU pipeline identity", () => {
  const base = pipelineKey({});

  it.each([
    ["depthTest", { depthTest: false }],
    ["depthFunc", { depthFunc: "always" }],
    ["polygonOffset", { polygonOffset: { factor: -2, units: -4 } }],
    ["colorWrite", { colorWrite: [true, false, true, true] }],
    ["stencil", { stencil: { ref: 1, zPass: "replace" } }],
    ["blendEquation", { blendEquation: { equation: "reverse-subtract", src: "one", dst: "one" } }],
    ["side: back", { side: "back" }],
    ["depthWrite", { depthWrite: false }]
  ] as const)("%s changes the pipeline key", (_name, options) => {
    const key = pipelineKey(options as AuraMaterialSpec);
    expect(key).not.toBe(base);
    // The same option twice is the same pipeline (the cache is reused, not grown per material).
    expect(pipelineKey(options as AuraMaterialSpec)).toBe(key);
  });

  it("gives every option value its own pipeline", () => {
    const keys = [
      pipelineKey({ depthFunc: "always" }), pipelineKey({ depthFunc: "greater" }), pipelineKey({ depthFunc: "never" }),
      pipelineKey({ polygonOffset: { factor: -1, units: -1 } }), pipelineKey({ polygonOffset: { factor: -1, units: -2 } }), pipelineKey({ polygonOffset: { factor: -2, units: -1 } }),
      pipelineKey({ colorWrite: [false, true, true, true] }), pipelineKey({ colorWrite: [true, true, true, false] }), pipelineKey({ colorWrite: false }),
      pipelineKey({ stencil: { func: "equal" } }), pipelineKey({ stencil: { func: "not-equal" } }), pipelineKey({ stencil: { funcMask: 0x0f } }),
      pipelineKey({ stencil: { writeMask: 0x0f } }), pipelineKey({ stencil: { fail: "zero" } }), pipelineKey({ stencil: { zFail: "zero" } }), pipelineKey({ stencil: { zPass: "zero" } }),
      pipelineKey({ blendEquation: { equation: "subtract", src: "one", dst: "one" } }), pipelineKey({ blendEquation: { equation: "add", src: "one", dst: "one" } }),
      pipelineKey({ blendEquation: { equation: "add", src: "one", dst: "one", dstAlpha: "zero" } })
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("writes the options into the native pipeline descriptor", () => {
    const depth = native(compiledState({ depthFunc: "greater", polygonOffset: { factor: -2, units: -4 }, stencil: { func: "equal", ref: 5, funcMask: 0x0f, writeMask: 0xf0, fail: "zero", zFail: "invert", zPass: "increment" } }));
    expect(depth.depthStencil).toMatchObject({
      depthCompare: "greater", depthBias: -4, depthBiasSlopeScale: -2, depthBiasClamp: 0, stencilReadMask: 0x0f, stencilWriteMask: 0xf0,
      stencilFront: { compare: "equal", failOp: "zero", depthFailOp: "invert", passOp: "increment-clamp" },
      stencilBack: { compare: "equal", failOp: "zero", depthFailOp: "invert", passOp: "increment-clamp" }
    });
    expect(native(compiledState({ depthTest: false })).depthStencil).toMatchObject({ depthCompare: "always", depthWriteEnabled: false });
    expect(native(compiledState({ colorWrite: [true, false, true, true] })).colorTargets[0]?.writeMask).toBe(0b1101);
    expect(native(compiledState({ colorWrite: false })).colorTargets[0]?.writeMask).toBe(0);
    expect(native(compiledState({ side: "back" })).primitive.cullMode).toBe("front");
    expect(native(compiledState({ blendEquation: { equation: "reverse-subtract", src: "one", dst: "one" } })).colorTargets[0]?.blend).toEqual({
      color: { operation: "reverse-subtract", srcFactor: "one", dstFactor: "one" }, alpha: { operation: "reverse-subtract", srcFactor: "one", dstFactor: "one" }
    });
  });

  it("keeps the stencil reference and the blend constant out of the pipeline key (they are set per draw)", () => {
    const one = native(compiledState({ stencil: { func: "equal", ref: 1 } }));
    const two = native(compiledState({ stencil: { func: "equal", ref: 2 } }));
    expect(one.pipelineKey).toBe(two.pipelineKey);
    expect([one.dynamic.stencilReference, two.dynamic.stencilReference]).toEqual([1, 2]);
    const constant = (value: readonly [number, number, number, number]) => native(compiledState({ blendEquation: { src: "constant", dst: "one-minus-constant", constant: value } }));
    expect(constant([0.25, 0.25, 0.25, 1]).pipelineKey).toBe(constant([0.75, 0.75, 0.75, 1]).pipelineKey);
    expect(constant([0.25, 0.5, 0.75, 1]).dynamic.blendConstant).toEqual([0.25, 0.5, 0.75, 1]);
  });

  it("changes the back-end independent pipeline state key as well (used to decide whether draws can merge)", () => {
    const key = (options: AuraMaterialSpec) => renderPipelineStateKey(compiledState(options) as RenderCommandState);
    const keys = [key({}), key({ depthTest: false }), key({ depthFunc: "always" }), key({ polygonOffset: { factor: -1, units: -1 } }),
      key({ colorWrite: false }), key({ stencil: { zPass: "replace" } }), key({ blendEquation: { equation: "max" } }), key({ side: "back" })];
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("transparent materials over the background colour: the scene clear on WebGPU", () => {
  // The mount-time clear is the background pre-inverted through the ACES curve: "#0000ff" clears to about 3.93 blue.
  const preInvertedBlue = [0, 0, 3.926907384446637, 1] as const;
  const device = (kind: "webgl2" | "webgpu", hdr = true): RenderDevice => ({
    kind, info: { capabilities: hdr ? ["hdr-render-targets"] : [] }, presentLdrPostprocess: () => undefined
  }) as unknown as RenderDevice;
  // What the engine sends for `output: { toneMapping: "none" }`: a v2 chain with no tone operator.
  const untoned = { toneMapping: false, v2: true } as RendererPostProcessOptions;

  it("clamps the clear to 0..1 on the float target WebGPU promotes from rgba8, as the rgba8 target stores it", () => {
    expect(resolvePostprocessTargetFormat(device("webgpu"), untoned)).toBe("rgba16f");
    expect(resolvePostprocessTargetFormat(device("webgl2"), untoned)).toBe("rgba8");
    expect(postprocessTargetPromotedToLinearHdr(device("webgpu"), untoned)).toBe(true);
    expect(postprocessSceneClearColor(device("webgpu"), untoned, preInvertedBlue)).toEqual([0, 0, 1, 1]);
    // A blended draw at alpha 0.5 over that background keeps half of 1, not half of 3.93 (which presents as full blue).
    const kept = postprocessSceneClearColor(device("webgpu"), untoned, preInvertedBlue)[2] * 0.5;
    expect(kept).toBe(0.5);
    expect(postprocessSceneClearColor(device("webgpu"), untoned, [-0.5, 51 / 255, 2, 1.5])).toEqual([0, 51 / 255, 1, 1]);
  });

  it("returns the same array for the same clear, so a steady frame allocates nothing", () => {
    const first = postprocessSceneClearColor(device("webgpu"), untoned, preInvertedBlue);
    expect(postprocessSceneClearColor(device("webgpu"), untoned, preInvertedBlue)).toBe(first);
    const exact = [0, 51 / 255, 1, 1] as const;
    expect(postprocessSceneClearColor(device("webgpu"), untoned, exact)).toBe(exact);
  });

  it("rounds the clear to the 256 steps the rgba8 target stores, so a black background presents as black", () => {
    // "#000000" pre-inverted through the ACES toe is 0.00195: rgba8 stores 0, a float target presented it as sRGB 6.
    expect(postprocessSceneClearColor(device("webgpu"), untoned, [0.0019518155420882827, 0.0019518155420882822, 0.0019518155420882822, 1])).toEqual([0, 0, 0, 1]);
    const stored = postprocessSceneClearColor(device("webgpu"), untoned, [0.1, 0.2, 0.3, 1]);
    expect(stored.map((value) => value * 255)).toEqual([26, 51, 77, 255].map((value) => expect.closeTo(value, 9)));
  });

  it("leaves every other frame's clear alone", () => {
    // WebGL2 draws into rgba8, which clamps by itself.
    expect(postprocessSceneClearColor(device("webgl2"), untoned, preInvertedBlue)).toBe(preInvertedBlue);
    // A tone-mapped frame needs the pre-inverted value: the tone curve maps it back to the authored colour.
    const toned = { toneMapping: { operator: "aces" }, v2: true } as unknown as RendererPostProcessOptions;
    expect(postprocessTargetPromotedToLinearHdr(device("webgpu"), toned)).toBe(false);
    expect(postprocessSceneClearColor(device("webgpu"), toned, preInvertedBlue)).toBe(preInvertedBlue);
    // An app that asked for a float target explicitly keeps its unclamped clear.
    const explicitFloat = { ...untoned, targetFormat: "rgba16f" } as RendererPostProcessOptions;
    expect(postprocessSceneClearColor(device("webgpu"), explicitFloat, preInvertedBlue)).toBe(preInvertedBlue);
    // The legacy (non-v2) chain and the CPU chain are not promoted.
    expect(postprocessSceneClearColor(device("webgpu"), { toneMapping: false } as RendererPostProcessOptions, preInvertedBlue)).toBe(preInvertedBlue);
    expect(postprocessSceneClearColor(device("webgpu"), { ...untoned, execution: "cpu-deterministic" } as RendererPostProcessOptions, preInvertedBlue)).toBe(preInvertedBlue);
    expect(postprocessSceneClearColor(device("webgpu", false), untoned, preInvertedBlue)).toBe(preInvertedBlue);
    expect(postprocessSceneClearColor(device("webgpu"), undefined, preInvertedBlue)).toBe(preInvertedBlue);
  });
});

describe("render-state options on the builders with their own option types (s04b)", () => {
  const matcapMap = (): TextureHandle => texture.data({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) });
  const options = { depthFunc: "always", polygonOffset: { factor: -1, units: -2 }, colorWrite: [true, false, true, true], stencil: { func: "equal", ref: 3 } } as const;
  /** Every builder that lowers to a custom-shader program, called with `extra` on top of what it needs. */
  const builders: Readonly<Record<string, (extra: Record<string, unknown>) => AuraMaterialSpec>> = {
    toon: (extra) => material.toon({ color: "#ffb347", ...extra }),
    "toon (gradient map)": (extra) => material.toon({ color: "#ffb347", gradientMap: matcapMap(), ...extra } as never),
    matcap: (extra) => material.matcap({ map: matcapMap(), ...extra }),
    normal: (extra) => material.normal(extra),
    distance: (extra) => material.distance({ near: 0, far: 10, ...extra }),
    shadow: (extra) => material.shadow({ opacity: 0.5, ...extra }),
    strata: (extra) => material.strata({ bands: 4, ...extra }),
    caustics: (extra) => material.caustics({ strength: 1, ...extra }),
    lightBeam: (extra) => material.lightBeam({ intensity: 1, ...extra }),
    node: (extra) => material.node({ colorNode: tsl.vec3(1, 0, 0), ...extra }),
    basic: (extra) => material.basic({ color: "#ffffff", ...extra }),
    lambert: (extra) => material.lambert({ color: "#ffffff", ...extra }),
    phong: (extra) => material.phong({ color: "#ffffff", ...extra })
  };
  const built = (spec: AuraMaterialSpec): RenderState => {
    const compiled = createProductionPrimitiveMaterial(boxNode(spec));
    try { return compiled.renderState; } finally { compiled.dispose(); }
  };

  it.each(Object.keys(builders))("material.%s carries depthFunc, polygonOffset, colorWrite and stencil to the compiled material", (name) => {
    const state = built(builders[name]!(options));
    expect(state.depthCompareV2).toBe("always");
    expect(state.polygonOffset).toEqual({ factor: -1, units: -2 });
    expect(state.colorWrite).toEqual([true, false, true, true]);
    expect(state.stencil).toMatchObject({ compare: "equal", reference: 3 });
    expect(native(state).pipelineKey).not.toBe(native(built(builders[name]!({}))).pipelineKey);
  });

  it.each(Object.keys(builders))("material.%s without an option builds the spec and the render state it built before", (name) => {
    const spec = builders[name]!({});
    for (const key of ["depthFunc", "polygonOffset", "colorWrite", "stencil", "blendEquation"]) expect(spec.custom, `${name} ${key}`).not.toHaveProperty(key);
    const state = built(spec);
    expect(state.depthCompareV2).toBeUndefined();
    expect(state.polygonOffset ?? null).toBeNull();
    expect(state.colorWrite).toEqual([true, true, true, true]);
    expect(state.stencil ?? null).toBeNull();
  });

  it("carries depthTest, depthWrite and a custom blend equation", () => {
    for (const name of ["toon", "matcap", "normal", "distance", "strata", "caustics", "basic", "lambert", "phong"]) {
      expect(built(builders[name]!({ depthTest: false })).depthTest, `${name} depthTest`).toBe(false);
      expect(built(builders[name]!({ depthWrite: false })).depthWrite, `${name} depthWrite`).toBe(false);
      const blended = built(builders[name]!({ blendEquation: { src: "one", dst: "one" } }));
      expect(blended.blendMode, `${name} blendEquation`).toEqual({ kind: "custom", color: { equation: "add", src: "one", dst: "one" }, alpha: { equation: "add", src: "one", dst: "one" } });
      expect(blended.depthWrite, `${name} blended depth write`).toBe(false);
    }
  });

  it("carries shadowSide with the other options, so a wrapped builder does not drop it", () => {
    // The option itself is lowered by the shadow pass (s09); here only that the builders hand it on.
    for (const name of Object.keys(builders)) expect(builders[name]!({ shadowSide: "back" }).custom, name).toMatchObject({ shadowSide: "back" });
    expect(() => material.depth({ shadowSide: "back" } as never)).toThrow(/material\.depth: shadowSide is not supported on this material/);
  });

  it("gives material.toon a side, which its banded form did not have", () => {
    expect(built(material.toon({ color: "#ffb347" })).cullMode).toBe("back");
    expect(built(material.toon({ color: "#ffb347", side: "back" })).cullMode).toBe("front");
    expect(built(material.toon({ color: "#ffb347", side: "double" })).cullMode).toBe("none");
  });

  it("validates the options at the builder and names it", () => {
    expect(() => material.toon({ depthFunc: "sometimes" as never })).toThrow(/material\.toon.*depthFunc must be one of/);
    expect(() => material.strata({ stencil: { ref: 300 } })).toThrow(/material\.strata.*stencil\.ref/);
    expect(() => material.normal({ polygonOffset: { factor: Number.NaN } })).toThrow(/material\.normal.*polygonOffset/);
    // A blended material cannot keep its depth write, as on material.custom.
    expect(() => material.matcap({ map: matcapMap(), blendEquation: { src: "one", dst: "one" }, depthWrite: true })).toThrow(/material\.matcap.*depthWrite/);
    // Options the builder never had are still refused.
    expect(() => material.normal({ opacity: 0.5 } as never)).toThrow(/material\.normal.*unsupported option/i);
  });

  it("material.depth carries the options that leave its depth state alone and refuses the others with the reason", () => {
    const spec = material.depth({ near: 1, far: 5, polygonOffset: { factor: -1, units: -2 }, colorWrite: [true, false, true, true], stencil: { func: "equal", ref: 3 } });
    expect(spec).toMatchObject({ kind: "depth-preview", depthPreview: { near: 1, far: 5, side: "front" } });
    expect(Object.isFrozen(spec)).toBe(true);
    const state = built(spec);
    expect(state.polygonOffset).toEqual({ factor: -1, units: -2 });
    expect(state.colorWrite).toEqual([true, false, true, true]);
    expect(state.stencil).toMatchObject({ compare: "equal", reference: 3 });
    // The depth state the preview is drawn with is unchanged.
    expect(state).toMatchObject({ blend: false, depthTest: true, depthWrite: true, cullMode: "back" });
    expect(material.depth({ near: 1, far: 5 })).toEqual({ kind: "depth-preview", depthPreview: { near: 1, far: 5, side: "front" } });
    expect(built(material.depth({ depthFunc: "always", depthTest: false, depthWrite: false }))).toMatchObject({
      depthCompareV2: "always", depthTest: false, depthWrite: false
    });
    expect(() => material.depth({ blendEquation: { src: "one", dst: "one" } } as never)).toThrow(/material\.depth: blendEquation is not supported on this material: a depth preview is opaque/);
    expect(() => material.depth({ stencil: { ref: 999 } })).toThrow(/material\.depth.*stencil\.ref/);
  });

  it("keeps a graph material certified: the options are not part of its program", () => {
    const plain = material.node({ colorNode: tsl.vec3(1, 0, 0), backend: "wgsl" });
    const offset = material.node({ colorNode: tsl.vec3(1, 0, 0), backend: "wgsl", polygonOffset: { factor: -1, units: -2 }, depthFunc: "always" });
    expect(offset.custom?.wgsl).toEqual(plain.custom?.wgsl);
    const state = built(offset);
    expect(state.polygonOffset).toEqual({ factor: -1, units: -2 });
    expect(state.depthCompareV2).toBe("always");
  });
});

describe("a plain mesh whose WebGPU vertex stage reads the instance matrix (material.toon, strata, caustics)", () => {
  const program = (attributes: readonly string[]): RenderShaderProgram =>
    ({ reflection: { attributes: new Map(attributes.map((name, index) => [name, index])), uniforms: new Map() } }) as unknown as RenderShaderProgram;
  const matrixInputs = ["a_instanceMatrix0", "a_instanceMatrix1", "a_instanceMatrix2", "a_instanceMatrix3"];
  const fakeDevice = (kind: "webgl2" | "webgpu") => {
    const created: { usage: string; data: Float32Array }[] = [];
    const device = {
      kind,
      createBuffer(usage: string, byteLength: number, data: Float32Array) { created.push({ usage, data: new Float32Array(data) }); return { id: created.length, usage, byteLength, disposed: false, dispose() {} }; }
    } as unknown as RenderDevice;
    return { device, created };
  };

  it("binds one identity instance on WebGPU, so the pipeline has a buffer for every declared input", () => {
    const { device, created } = fakeDevice("webgpu");
    const attributes = identityInstanceAttributes(device, program(["a_position", "a_normal", ...matrixInputs]), 1)!;
    expect(attributes.map((attribute) => [attribute.shaderName, attribute.components, attribute.offset, attribute.stride, attribute.divisor]))
      .toEqual(matrixInputs.map((name, column) => [name, 4, column * 16, 64, 1]));
    expect(created).toHaveLength(1);
    expect(created[0]!.usage).toBe("vertex");
    expect([...created[0]!.data]).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    // One buffer and one attribute list per device, however many draws use it.
    expect(identityInstanceAttributes(device, program(matrixInputs), 1)).toBe(attributes);
    expect(created).toHaveLength(1);
  });

  it("binds nothing where it is not needed", () => {
    expect(identityInstanceAttributes(fakeDevice("webgl2").device, program(matrixInputs), 1)).toBeUndefined();
    expect(identityInstanceAttributes(fakeDevice("webgpu").device, program(["a_position", "a_normal"]), 1)).toBeUndefined();
    expect(identityInstanceAttributes(fakeDevice("webgpu").device, program(matrixInputs.slice(0, 3)), 1)).toBeUndefined();
    expect(identityInstanceAttributes(fakeDevice("webgpu").device, program(matrixInputs), 4)).toBeUndefined();
    expect(readsInstanceMatrix(program(matrixInputs))).toBe(true);
    expect(readsInstanceMatrix(program(["a_position"]))).toBe(false);
  });
});

describe("material option ownership and lifecycle", () => {
  it("copies option values and preserves live resources and preset ownership", () => {
    const map = texture.data({ width: 1, height: 1, data: new Uint8Array([0, 0, 0, 255]) });
    const source = material.glass({ texture: map, userData: { tags: ["glass"] } });
    const copy = material.copy(source);
    (copy.userData?.tags as string[]).push("copy");
    expect(source.userData?.tags).toEqual(["glass"]);
    expect(copy.texture).toBe(map);
    expect(Object.isFrozen(copy)).toBe(true);
    const edited = material.with(copy, { depthWrite: true, doubleSided: false, roughness: 0.7 });
    expect(edited).toMatchObject({ depthWrite: true, doubleSided: false });
    expect(source.depthWrite).toBeUndefined();
    expect(source.roughness).toBe(0.04);
    const defaults = (edited as AuraMaterialSpec & { [AURA_PRESET_DEFAULTS]: ReadonlySet<string> })[AURA_PRESET_DEFAULTS];
    expect(defaults.has("roughness")).toBe(false);
    expect(defaults.has("transmission")).toBe(true);
    map.dispose();
  });

  it("selects a program by schema, defines and GLSL precision while keeping independent values", () => {
    const shader = (value: number) => customSpec({ uniforms: { gain: { type: "f32", value } } });
    const first = createCustomShaderMaterial(shader(1));
    const second = createCustomShaderMaterial(shader(2));
    expect(second.shaderKey).toBe(first.shaderKey);
    expect(second.getParameter("u_gain")).toBe(2);
    expect(first.getParameter("u_gain")).toBe(1);
    const changed = customMaterialCacheKey({ ...shader(2), defines: { LIGHTS: 2 } });
    expect(changed).not.toBe(customMaterialCacheKey(shader(1)));
    expect(changed).toBe(customMaterialCacheKey({ ...shader(3), defines: { LIGHTS: 2 } }));
    const medium = createCustomShaderMaterial({ ...shader(1), precision: "mediump" });
    expect(medium.shaderKey).not.toBe(first.shaderKey);
    expect(medium.sources.glsl.fragment).toContain("precision mediump float;");
    let disposed = 0;
    medium.onDispose(() => disposed++);
    medium.onDispose(() => disposed++)();
    medium.markClean();
    medium.needsUpdate = true;
    expect(medium.isDirty()).toBe(true);
    medium.dispose();
    medium.dispose();
    expect(disposed).toBe(1);
    expect(() => { medium.needsUpdate = true; }).toThrow(/disposed/);
    expect(() => medium.setParameter("u_gain", 5)).toThrow(/disposed/);
    first.dispose();
    second.dispose();
  });

  it("keeps opacity, source representation, hashing and blend selection separate", () => {
    expect(compiledState({ opacity: 0.5, alphaHash: true })).toMatchObject({ alphaHash: true, blend: false, depthWrite: true });
    expect(compiledState({ opacity: 0.5, transparent: false })).toMatchObject({ blend: false });
    expect(compiledState({ transparent: true, premultipliedAlpha: true })).toMatchObject({ blend: true, premultipliedAlpha: true });
    expect(compiledState({ blend: "premultiplied", premultipliedAlpha: false })).toMatchObject({ blendMode: "premultiplied", premultipliedAlpha: false });
    expect(customState({ blending: "subtractive" })).toMatchObject({ blend: true, depthWrite: false, blendMode: {
      color: { equation: "add", src: "zero", dst: "one-minus-src-color" }, alpha: { equation: "add", src: "zero", dst: "one" }
    } });
    expect(material.normal({ dithering: true, toneMapped: false }).custom).toMatchObject({ dithering: true, toneMapped: false });
  });
});
