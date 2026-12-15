// three.js r187 parity, step s04: per-material render-state options.
//
// These are the option types behind the render-state fields of `AuraMaterialSpec` (`depthTest`, `depthFunc`,
// `polygonOffset`, `colorWrite`, `stencil`, `blendEquation`). They are plain data, so a spec that carries them
// still serialises to JSON. The compiler lowers them in `compiler/materialRenderState.ts`.

/**
 * Depth comparison a fragment must pass to be drawn (three.js `depthFunc`). The default is `"less-equal"`.
 * Authored in standard-depth terms: under a reversed depth buffer the renderer flips the ordering for you.
 *
 * @example
 * ```ts
 * import { material } from "@aura3d/engine";
 * const xray = material.pbr({ color: "#ff5a36", depthFunc: "always" });
 * ```
 */
export type AuraDepthFunc = "never" | "less" | "equal" | "less-equal" | "greater" | "not-equal" | "greater-equal" | "always";

/**
 * Stencil comparison (three.js `stencilFunc`): the test is `(ref & funcMask) <func> (stored & funcMask)`.
 *
 * @example
 * ```ts
 * import { material } from "@aura3d/engine";
 * const insidePortal = material.pbr({ stencil: { func: "equal", ref: 1 } });
 * ```
 */
export type AuraStencilFunc = AuraDepthFunc;

/**
 * What happens to the stored stencil value (three.js `stencilFail` / `stencilZFail` / `stencilZPass`).
 * `"increment"` and `"decrement"` clamp at 255 and 0; the `-wrap` forms wrap around.
 *
 * @example
 * ```ts
 * import { material } from "@aura3d/engine";
 * const portalMask = material.pbr({ colorWrite: false, depthWrite: false, stencil: { ref: 1, zPass: "replace" } });
 * ```
 */
export type AuraStencilOp = "keep" | "zero" | "replace" | "increment" | "decrement" | "invert" | "increment-wrap" | "decrement-wrap";

/**
 * Blend factor (three.js `blendSrc` / `blendDst`). `"constant"` and `"one-minus-constant"` read
 * `AuraBlendEquationSpec.constant`. `"src-alpha-saturated"` is valid only as the colour source factor.
 *
 * @example
 * ```ts
 * import { material } from "@aura3d/engine";
 * const screen = material.pbr({ blendEquation: { src: "one", dst: "one-minus-src-color" } });
 * ```
 */
export type AuraBlendFactor = "zero" | "one" | "src-color" | "one-minus-src-color" | "src-alpha" | "one-minus-src-alpha"
  | "dst-color" | "one-minus-dst-color" | "dst-alpha" | "one-minus-dst-alpha" | "constant" | "one-minus-constant" | "src-alpha-saturated";

/**
 * Blend equation (three.js `blendEquation`). `"min"` and `"max"` ignore the factors.
 *
 * @example
 * ```ts
 * import { material } from "@aura3d/engine";
 * const lighten = material.pbr({ blendEquation: { equation: "max" } });
 * ```
 */
export type AuraBlendOperation = "add" | "subtract" | "reverse-subtract" | "min" | "max";

/**
 * Polygon offset (three.js `polygonOffset`, `polygonOffsetFactor`, `polygonOffsetUnits`): moves the depth of a
 * filled triangle by `factor * slope + units * smallest depth step`. Positive values push the surface away from the
 * camera, negative values pull it toward the camera. `units` is rounded to a whole number, because the WebGPU depth
 * bias is an integer. Both default to 0.
 *
 * @example
 * ```ts
 * import { material, primitives } from "@aura3d/engine";
 * // A decal quad that lies in the same plane as the wall behind it, without z-fighting.
 * const decal = primitives.plane({ material: material.pbr({ color: "#f2c14e", polygonOffset: { factor: -2, units: -2 } }) });
 * ```
 */
export interface AuraPolygonOffsetSpec {
  readonly factor?: number;
  readonly units?: number;
}

/**
 * Stencil state for one material (three.js `stencilWrite`, `stencilFunc`, `stencilRef`, `stencilFuncMask`,
 * `stencilWriteMask`, `stencilFail`, `stencilZFail`, `stencilZPass`). Setting `stencil` turns the stencil test on.
 * Defaults: `func: "always"`, `ref: 0`, both masks `0xff`, all three operations `"keep"`. The stencil buffer has
 * 8 bits and is cleared to 0 at the start of each frame. Draw the material that writes the mask first: give its
 * node a lower `renderOrder`.
 *
 * @example
 * ```ts
 * import { material, primitives } from "@aura3d/engine";
 * const mask = primitives.plane({ renderOrder: 1, material: material.pbr({ colorWrite: false, depthWrite: false, stencil: { ref: 1, zPass: "replace" } }) });
 * const inside = primitives.box({ renderOrder: 2, material: material.pbr({ color: "#4ade80", stencil: { func: "equal", ref: 1 } }) });
 * ```
 */
export interface AuraStencilSpec {
  readonly func?: AuraStencilFunc;
  readonly ref?: number;
  /** Bits of `ref` and of the stored value that take part in the comparison. */
  readonly funcMask?: number;
  /** Bits of the stored value this material may change. 0 makes the stencil buffer read-only. */
  readonly writeMask?: number;
  /** Applied when the stencil test fails. */
  readonly fail?: AuraStencilOp;
  /** Applied when the stencil test passes and the depth test fails. */
  readonly zFail?: AuraStencilOp;
  /** Applied when both tests pass. */
  readonly zPass?: AuraStencilOp;
}

/**
 * Custom blending (three.js `CustomBlending` with `blendEquation`, `blendSrc`, `blendDst` and their `Alpha`
 * forms). The result is `equation(src * sourceColour, dst * storedColour)`. Defaults: `equation: "add"`,
 * `src: "src-alpha"`, `dst: "one-minus-src-alpha"`; the alpha fields default to the colour fields. Setting
 * `blendEquation` makes the material blended (drawn after opaque surfaces, sorted back to front, no depth write
 * unless `depthWrite: true` is set) and wins over `blend` and `alphaMode`.
 *
 * @example
 * ```ts
 * import { material } from "@aura3d/engine";
 * // Subtractive: darkens what is behind it by the material colour.
 * const shade = material.pbr({ color: "#404040", unlit: true, blendEquation: { equation: "reverse-subtract", src: "one", dst: "one" } });
 * ```
 */
export interface AuraBlendEquationSpec {
  readonly equation?: AuraBlendOperation;
  readonly src?: AuraBlendFactor;
  readonly dst?: AuraBlendFactor;
  readonly equationAlpha?: AuraBlendOperation;
  readonly srcAlpha?: AuraBlendFactor;
  readonly dstAlpha?: AuraBlendFactor;
  /** RGBA in 0..1 for the `"constant"` and `"one-minus-constant"` factors (three.js `blendColor` and `blendAlpha`). */
  readonly constant?: readonly [number, number, number, number];
}

/**
 * The render-state options every material builder accepts. `AuraMaterialSpec` and `AuraCustomMaterialSpec` carry
 * these fields; an option left out keeps the behaviour the material had before.
 *
 * @example
 * ```ts
 * import { material } from "@aura3d/engine";
 * const options = { depthTest: false, colorWrite: [true, true, true, false] as const };
 * const overlay = material.pbr({ color: "#ffffff", unlit: true, ...options });
 * ```
 */
export interface AuraMaterialRenderOptions {
  /** Draw both sides of a blended triangle in one pass (true) or back then front (false). Defaults to one pass. */
  readonly forceSinglePass?: boolean;
  /** Override the output stage's dither for this surface. Omit to inherit the frame setting. */
  readonly dithering?: boolean;
  /** Set false for display-referred linear colors that bypass exposure and the tone curve. */
  readonly toneMapped?: boolean;
  /** `false` draws the material without testing against the depth buffer (three.js `depthTest`). Default `true`. */
  readonly depthTest?: boolean;
  /** Depth comparison (three.js `depthFunc`). Default `"less-equal"`. */
  readonly depthFunc?: AuraDepthFunc;
  /** Depth offset for coplanar surfaces (three.js `polygonOffset*`). */
  readonly polygonOffset?: AuraPolygonOffsetSpec;
  /**
   * Which colour channels the material writes (three.js `colorWrite`). `false` writes none (a depth-only or
   * stencil-only material); a tuple selects red, green, blue and alpha separately. Default: all four.
   */
  readonly colorWrite?: boolean | readonly [boolean, boolean, boolean, boolean];
  /** Stencil test and write state (three.js `stencil*`). */
  readonly stencil?: AuraStencilSpec;
  /** Custom blend equation and factors (three.js `CustomBlending`). */
  readonly blendEquation?: AuraBlendEquationSpec;
  /** Faces that cast this material's shadow (three.js `shadowSide`). See `AuraShadowSide`. */
  readonly shadowSide?: AuraShadowSide;
}

/**
 * Which faces of a material are drawn into shadow maps (three.js `Material.shadowSide`): `"front"` the faces turned
 * toward the light, `"back"` the faces turned away from it, `"double"` both. Unset, the shadow pass draws the same
 * faces the material shows (`side`, `doubleSided`). `"back"` moves the stored depth to the far side of a closed mesh,
 * which removes self-shadow acne on its lit side; a single-sided sheet facing the light then casts no shadow.
 *
 * @example
 * ```ts
 * import { material, primitives } from "@aura3d/engine";
 *
 * // A closed mesh that casts with its back faces, so its lit side needs no depth bias.
 * const pillar = primitives.box({ size: [1, 4, 1], material: material.pbr({ color: "#c9c2b8", shadowSide: "back" }) });
 * ```
 */
export type AuraShadowSide = "front" | "back" | "double";
