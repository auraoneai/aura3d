// PR 0b-1 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts; 0 changed logic lines.

import type { AuraEffectNode, AuraTextureRef } from "../nodes/types.js";
import { AuraNodeBuilder } from "../nodes/builder.js";
import type { AuraAntiAliasMode, AuraCustomPostPass, AuraPostPassMask, AuraPostPassOrder, AuraPostPassOutput } from "../../contracts/post.js";
import { validatedPostChainFields, withDefaultPostPassAnchor } from "../post/postChain.js";
import type { PostInsertAt } from "@aura3d/rendering/contracts";
import { AuraRuntimeError } from "../compiler/errors.js";

/**
 * Phase-3 v2 effect option fields (`vignette`, `film-grain`,
 * `chromatic-aberration`) — `AuraEffectNode` field additions are a lane-15
 * `nodes/types.ts` touch (qr-request filed); this local widening keeps the
 * factories typed until the union lands.
 */
// Exported so declaration emit can name it through the `effects` namespace
// spread in effects.composite.ts (build:raw TS4023).
export interface PostV3EffectOptions extends Omit<AuraEffectNode, "kind" | "effect"> {
  readonly smoothness?: number;
  readonly roundness?: number;
  readonly size?: number;
  readonly luminanceResponse?: number;
}

/** GU47 E-C: a per-channel grade term — a scalar applies to all three channels. */
export type AuraGradeRgb = number | readonly [number, number, number] | { readonly r: number; readonly g: number; readonly b: number };

/**
 * GU47 E-C (PRD §3.1): `colorGrade({ lut })` takes a typed `.cube` asset
 * (`aura3d assets add <file.cube> --type lut` → `assets.<name>`), i.e.
 * `AuraAssetRef<"lut">` (`AuraAssetType` includes `"lut"`). This structural
 * type accepts that typed ref as well as hand-built refs, and a plain served
 * URL string (`"/luts/venue.cube"`) is accepted too.
 */
export interface AuraLutAssetRef {
  readonly kind: "aura-asset-ref";
  readonly id: string;
  readonly type: "lut";
  readonly url: string;
  readonly format?: string;
  readonly hash?: string;
  readonly sha256?: string;
}

/**
 * GU47 E-C: `effects.colorGrade` options. `exposure`/`contrast`/`saturation`
 * as before; the HDR terms reach pixels through the S10 linear grade
 * (`post/shaders/hdrGrade.glsl.ts`): `temperature`/`tint` in [-1, 1]
 * (0 neutral, +temperature warmer, +tint magenta; 0.2 ≈ a "+20" white-balance
 * slider), `lift` (additive, default 0), `gamma`/`gain` (default 1) and the
 * `shadows`/`midtones`/`highlights` multipliers (default 1). `lut` binds a
 * `.cube` or a `bakeColorLutTexture` result in the S10b display grade at `lutIntensity` (0..1, default 1).
 * The `AuraEffectNode` field widening is a lane E-D `nodes/types.ts` handoff;
 * this local type keeps the factory typed until it lands.
 */
export interface AuraColorGradeOptions extends Omit<AuraEffectNode, "kind" | "effect" | "shadows" | "highlights" | "lut"> {
  readonly temperature?: number;
  readonly tint?: number;
  readonly vibrance?: number;
  readonly lift?: AuraGradeRgb;
  readonly gamma?: AuraGradeRgb;
  readonly gain?: AuraGradeRgb;
  readonly shadows?: AuraGradeRgb;
  readonly midtones?: AuraGradeRgb;
  readonly highlights?: AuraGradeRgb;
  readonly lut?: AuraLutAssetRef | string | import("@aura3d/assets/importers").BakedColorLut;
  readonly lutIntensity?: number;
}

/** Grade fields the factory forwards verbatim when authored (the v2 bridge reads them; §7.1 allowlist). */
/** Upper clamp of `effects.bloom({ intensity })` on every path (the v2 chain's [0, 4]); a clamped value is reported. */
export const BLOOM_MAX_INTENSITY = 4;

const COLOR_GRADE_PASS_THROUGH = ["temperature", "tint", "vibrance", "lift", "gamma", "gain", "shadows", "midtones", "highlights", "lut", "lutIntensity"] as const;


/**
 * `effects.bloom` options: the node fields plus the v2 bright-pass `knee`
 * (0..1) and `clampLuminance` (0..64), copied onto the node when authored so
 * the v2 bridge (`mapBloomOptionsV2`) reads them (GU47 E-A handoff).
 */
export type BloomBuilderOptions = Omit<AuraEffectNode, "kind" | "effect"> & { readonly knee?: number; readonly clampLuminance?: number };

/**
 * `effects.antiAlias` options. `mode` accepts every anti-aliasing mode the post chain resolves: `fxaa`, `smaa`
 * (morphological, three passes), `ssaa` (2^sampleLevel frozen-time samples), `taa`, `msaa`, `auto` (the quality tier decides) and `off`. The engine may answer
 * with another mode when the requested one cannot run, and reports it in `app.diagnostics().post.antiAlias`.
 *
 * @example
 * import { effects, scene, type AuraAntiAliasOptions } from "@aura3d/engine";
 *
 * const options: AuraAntiAliasOptions = { mode: "smaa" };
 * scene().add(effects.antiAlias(options));
 */
export interface AuraAntiAliasOptions extends Omit<AuraEffectNode, "kind" | "effect" | "mode"> {
  readonly mode?: AuraAntiAliasMode;
}

export interface AuraNativePostBaseOptions { readonly name?: string }
export interface AuraPixelationOptions extends AuraNativePostBaseOptions { readonly size?: number }
export interface AuraScreenPatternOptions extends AuraPixelationOptions {
  readonly angle?: number;
  readonly strength?: number;
  /** Normalized center, frequency multiplier, and crossed monochrome screen. */
  readonly center?: readonly [number, number];
  readonly scale?: number;
  readonly monochrome?: boolean;
  readonly shape?: "dot" | "ellipse" | "line" | "square" | "diamond";
  /** Absolute channel rotations in radians. Without angles the default uses luminance. */
  readonly channelAngles?: readonly [number, number, number];
  readonly scatter?: number;
  readonly grayscale?: boolean;
  readonly blendMode?: "linear" | "add" | "multiply" | "lighter" | "darker";
}
export interface AuraGlitchOptions extends AuraNativePostBaseOptions {
  readonly intensity?: number;
  readonly seed?: number;
  /** Optional RG displacement, centered at 0.5. */
  readonly texture?: AuraTextureRef;
  /** Start inclusive and end exclusive, measured in frames. */
  readonly startFrame?: number;
  readonly endFrame?: number;
  /** Repeat a burst every period frames, for duration frames. */
  readonly period?: number;
  readonly duration?: number;
  /** Horizontal channel separation in pixels at full intensity. */
  readonly separation?: number;
}
export interface AuraTransitionOptions extends AuraNativePostBaseOptions {
  readonly texture: AuraTextureRef;
  readonly progress?: number;
  /** Live output A, defaulting to the chain input. Texture supplies output B. */
  readonly from?: AuraTextureRef;
  readonly mask?: AuraTextureRef;
  readonly softness?: number;
}
export interface AuraLensDirtOptions extends AuraNativePostBaseOptions { readonly texture: AuraTextureRef; readonly intensity?: number }
export interface AuraPostMaskOptions extends AuraNativePostBaseOptions { readonly texture: AuraTextureRef; readonly invert?: boolean; readonly opacity?: number }
export interface AuraAfterimageOptions extends AuraNativePostBaseOptions {
  /** Fraction of prior alpha retained per frame. */
  readonly decay?: number;
  /** Minimum prior display luminance retained, inclusive. */
  readonly cutoff?: number;
}

function nativePostNumber(value: number | undefined, fallback: number, field: string, min: number, max: number): number {
  const resolved = value ?? fallback;
  if (!Number.isFinite(resolved) || resolved < min || resolved > max) {
    throw new AuraRuntimeError("POST_FIELD_UNSUPPORTED", `effects post field ${field} must be finite and in [${min}, ${max}]`);
  }
  return resolved;
}

function nativePostTexture(texture: AuraTextureRef | undefined, effect: string): AuraTextureRef {
  if (!texture || texture.kind !== "aura-texture-ref") {
    throw new AuraRuntimeError("POST_FIELD_UNSUPPORTED", `effects.${effect} requires a live 2D texture reference`);
  }
  return texture;
}

function nativePostNode(effect: string, options: AuraNativePostBaseOptions, fields: Record<string, unknown>): AuraNodeBuilder<AuraEffectNode> {
  return new AuraNodeBuilder<AuraEffectNode>({
    kind: "effect", effect, name: options.name ?? effect,
    ...fields, postAuthored: Object.keys(options)
  } as unknown as AuraEffectNode);
}

function patternControls(options: AuraScreenPatternOptions) {
  const { center, scale, monochrome, shape, channelAngles, scatter, grayscale, blendMode } = options;
  return Object.fromEntries(Object.entries({ center, scale, monochrome, shape, channelAngles, scatter, grayscale, blendMode })
    .filter(([, value]) => value !== undefined));
}

export const postEffectBuilders = {
  /** Quantize the sample coordinate into square blocks, measured in output pixels. */
  pixelation: (options: AuraPixelationOptions = {}) => nativePostNode("pixelation", options, {
    size: nativePostNumber(options.size, 6, "size", 1, 4096)
  }),
  halftone: (options: AuraScreenPatternOptions = {}) => nativePostNode("halftone", options, {
    ...patternControls(options),
    size: nativePostNumber(options.size, 8, "size", 1, 4096),
    angle: nativePostNumber(options.angle, Math.PI / 4, "angle", -1e6, 1e6),
    strength: nativePostNumber(options.strength, 1, "strength", 0, 1)
  }),
  dotScreen: (options: AuraScreenPatternOptions = {}) => nativePostNode("dot-screen", options, {
    ...patternControls(options),
    size: nativePostNumber(options.size, 8, "size", 1, 4096),
    angle: nativePostNumber(options.angle, Math.PI / 4, "angle", -1e6, 1e6),
    strength: nativePostNumber(options.strength, 1, "strength", 0, 1)
  }),
  glitch: (options: AuraGlitchOptions = {}) => nativePostNode("glitch", options, {
    ...Object.fromEntries(Object.entries(options).filter(([key]) => ["startFrame", "endFrame", "period", "duration", "separation"].includes(key))),
    ...(options.texture !== undefined ? { texture: nativePostTexture(options.texture, "glitch") } : {}),
    intensity: nativePostNumber(options.intensity, 0.15, "intensity", 0, 1),
    seed: nativePostNumber(options.seed, 0, "seed", -1e6, 1e6)
  }),
  transition: (options: AuraTransitionOptions) => nativePostNode("transition", options, {
    texture: nativePostTexture(options?.texture, "transition"),
    ...(options.from ? { transitionFrom: nativePostTexture(options.from, "transition") } : {}),
    ...(options.mask ? { mask: nativePostTexture(options.mask, "transition") } : {}),
    ...(options.softness !== undefined ? { softness: nativePostNumber(options.softness, 0, "softness", 0, 1) } : {}),
    progress: nativePostNumber(options?.progress, 0, "progress", 0, 1)
  }),
  lensDirt: (options: AuraLensDirtOptions) => nativePostNode("lens-dirt", options, {
    texture: nativePostTexture(options?.texture, "lensDirt"),
    intensity: nativePostNumber(options?.intensity, 1, "intensity", 0, 1)
  }),
  /** Subsequent native effects are blended by the red channel until clearMask. */
  mask: (options: AuraPostMaskOptions) => {
    if (options?.invert !== undefined && typeof options.invert !== "boolean") {
      throw new AuraRuntimeError("POST_FIELD_UNSUPPORTED", "effects.mask invert must be boolean");
    }
    return nativePostNode("mask", options, {
      texture: nativePostTexture(options?.texture, "mask"), invert: options?.invert ?? false,
      opacity: nativePostNumber(options?.opacity, 1, "opacity", 0, 1)
    });
  },
  clearMask: (options: AuraNativePostBaseOptions = {}) => nativePostNode("clear-mask", options, {}),
  afterimage: (options: AuraAfterimageOptions = {}) => nativePostNode("afterimage", options, {
    ...(options.cutoff !== undefined ? { cutoff: nativePostNumber(options.cutoff, 0, "cutoff", 0, 1) } : {}),
    decay: nativePostNumber(options.decay, 0.85, "decay", 0, 1)
  }),
  bloom: (options: BloomBuilderOptions = {}) => {
    const antiBlowout = options.antiBlowout ?? true;
    const maxIntensity = options.maxIntensity ?? 0.92;
    const authoredIntensity = options.intensity ?? 0.35;
    // 6.0: the authored intensity is honoured on every path, clamped to [0, BLOOM_MAX_INTENSITY] (4). 5.x capped it at
    // `maxIntensity` (0.92) here, so the compat/legacy bloom pass and diagnostics read 0.92 while the v2 chain read the
    // authored value. `antiBlowout` / `maxIntensity` now only bound the bloom source luminance (v2 `clampLuminance`).
    // A clamped value keeps the authored number in `postIntensity` so the bridges report BLOOM_INTENSITY_CLAMPED.
    const intensity = Number.isFinite(authoredIntensity) ? Math.min(BLOOM_MAX_INTENSITY, Math.max(0, authoredIntensity)) : 0.35;
    return new AuraNodeBuilder<AuraEffectNode>({
      kind: "effect",
      effect: "bloom",
      // GU47 pass 4 (g07, g08, g12): keep an authored name so rigs can find or replace the look's bloom.
      ...(options.name !== undefined ? { name: options.name } : {}),
      intensity,
      ...(intensity !== authoredIntensity && Number.isFinite(authoredIntensity) ? { postIntensity: authoredIntensity } : {}),
      color: options.color ?? "#ffffff",
      radius: options.radius ?? 0.38,
      threshold: options.threshold ?? 0.7,
      antiBlowout,
      maxIntensity,
      // CCR-03-3: authored keys, inert on the legacy bridge. Delegating
      // factories pass their own caller's list through `postAuthored`.
      postAuthored: options.postAuthored ?? Object.keys(options).filter((key) => key !== "postAuthored"),
      ...(options.quality !== undefined ? { quality: options.quality } : {}),
      ...(options.softKnee !== undefined ? { softKnee: options.softKnee } : {}),
      ...(options.shoulder !== undefined ? { shoulder: options.shoulder } : {}),
      ...(options.scatter !== undefined ? { scatter: options.scatter } : {}),
      ...(options.knee !== undefined ? { knee: options.knee } : {}),
      ...(options.clampLuminance !== undefined ? { clampLuminance: options.clampLuminance } : {})
    });
  },
  // Calls this object's own `bloom` (the same function `effects.bloom` resolves to) so this module
  // does not import the composite `effects` namespace that spreads it (no-cycles).
  neonBloom: (options: BloomBuilderOptions = {}) =>
    postEffectBuilders.bloom({
      ...options,
      intensity: options.intensity ?? 0.72,
      color: options.color ?? "#ff42c8",
      radius: options.radius ?? 0.48,
      threshold: options.threshold ?? 0.68,
      antiBlowout: options.antiBlowout ?? true,
      postAuthored: Object.keys(options).filter((key) => key !== "postAuthored")
    }),
  indirectLight: (options: Pick<AuraEffectNode, "name" | "radius" | "intensity" | "depthCutoff" | "diffuseColor" | "probeColor"> & { mode?: "screen" } = {}) =>
    new AuraNodeBuilder<AuraEffectNode>({
      ...options, kind: "effect", effect: "indirect-light", mode: "screen",
      postAuthored: Object.keys(options)
    }),
  ambientOcclusion: (options: Omit<AuraEffectNode, "kind" | "effect" | "mode"> & { mode?: "sao" | "gtao" | "ssao" } = {}) =>
    new AuraNodeBuilder<AuraEffectNode>({
      kind: "effect",
      effect: "ambient-occlusion",
      ...(options.thickness !== undefined ? { thickness: options.thickness } : {}),
      ...(options.distanceExponent !== undefined ? { distanceExponent: options.distanceExponent } : {}),
      ...(options.normalSource !== undefined ? { normalSource: options.normalSource } : {}),
      ...(options.output !== undefined ? { output: options.output } : {}),
      ...(options.samples !== undefined ? { samples: options.samples } : {}),
      ...(options.noiseSeed !== undefined ? { noiseSeed: options.noiseSeed } : {}),
      ...(options.minDistance !== undefined ? { minDistance: options.minDistance } : {}),
      ...(options.maxDistance !== undefined ? { maxDistance: options.maxDistance } : {}),
      ...(options.directions !== undefined ? { directions: options.directions } : {}),
      ...(options.steps !== undefined ? { steps: options.steps } : {}),

      ...(options.mode ? { mode: options.mode } : {}),
      ...(options.mode === "sao" ? {
        scale: options.scale ?? 1, bias: options.bias ?? 0.002, depthCutoff: options.depthCutoff ?? 0.5
      } : {}),
      name: options.name ?? "screen space ambient occlusion grounding",
      intensity: options.intensity ?? 0.42,
      radius: options.radius ?? 0.74,
      density: options.density ?? 0.58,
      color: options.color ?? "#020617",
      postAuthored: options.postAuthored ?? Object.keys(options).filter((key) => key !== "postAuthored"),
      // §8.3 v2 fields (CCR-03-11): pass-through so authored values reach the bridge.
      ...(options.falloff !== undefined ? { falloff: options.falloff } : {}),
      ...(options.multiBounce !== undefined ? { multiBounce: options.multiBounce } : {})
    }),
  contactOcclusion: (options: Omit<AuraEffectNode, "kind" | "effect"> = {}) =>
    new AuraNodeBuilder<AuraEffectNode>({
      kind: "effect",
      effect: "contact-occlusion",
      name: options.name ?? "contact occlusion grounding",
      intensity: options.intensity ?? 0.36,
      radius: options.radius ?? 0.52,
      density: options.density ?? 0.7,
      color: options.color ?? "#020617",
      postAuthored: options.postAuthored ?? Object.keys(options).filter((key) => key !== "postAuthored"),
      ...(options.falloff !== undefined ? { falloff: options.falloff } : {}),
      ...(options.multiBounce !== undefined ? { multiBounce: options.multiBounce } : {})
    }),
  /**
   * Root color-grade node (muse3jsparity-PRD A3). contrast/saturation run in
   * the fused present; GU47 E-C: temperature/tint/lift/gamma/gain/shadows/
   * midtones/highlights run in the S10 linear grade and `lut` (a `.cube`
   * asset, URL or baked table) in the S10b display grade on the v2 chain. The
   * legacy chains (`compat.post: "3.0"`, A3D_QR_POST off) run the same linear
   * grade before tone mapping, vibrance in the display grade and the LUT after
   * it, on WebGL2, WebGPU and the CPU readback route, so every field renders on
   * every chain.
   */
  colorGrade: (options: AuraColorGradeOptions = {}) => {
    const fields = options as unknown as Record<string, unknown>;
    const passThrough: Record<string, unknown> = {};
    for (const key of COLOR_GRADE_PASS_THROUGH) {
      if (fields[key] !== undefined) passThrough[key] = fields[key];
    }
    return new AuraNodeBuilder<AuraEffectNode>({
      kind: "effect",
      effect: "color-grade",
      name: options.name ?? "color grade",
      intensity: options.intensity ?? 1,
      exposure: options.exposure ?? 1,
      contrast: options.contrast ?? 1,
      saturation: options.saturation ?? 1,
      postAuthored: options.postAuthored ?? Object.keys(options).filter((key) => key !== "postAuthored"),
      ...passThrough
    } as unknown as AuraEffectNode);
  },
  /**
   * Root anti-alias node (muse3jsparity-PRD A3). `fxaa` executes natively; `off` submits nothing. `taa` resolves
   * history with YCoCg variance clipping, velocity reprojection and previous-depth disocclusion rejection on WebGL2 and
   * WebGPU, reading the renderer-owned per-object velocity of rigid, instanced, skinned, morphed and batched draws
   * (transparent, line and point draws are reactive). `auto` (or no node) follows the quality tier: 4x MSAA on Medium
   * and High, TAA on Ultra, FXAA on Low. TAA draws every moving object a second time for velocity; when velocity coverage fails TAA falls back to MSAA 4x (SMAA above 2.4 Mpx) with
   * reason `TAA_VELOCITY_COVERAGE` in `app.diagnostics().post.antiAlias`.
   */
  antiAlias: (options: AuraAntiAliasOptions = {}) => {
    if ((options.exact !== undefined && (typeof options.exact !== "boolean" || options.mode !== "fxaa")) ||
        (options.jittered !== undefined && (typeof options.jittered !== "boolean" || options.mode !== "smaa")) ||
        (options.edgeMode !== undefined && (options.mode !== "smaa" || !["color", "luma", "alpha"].includes(options.edgeMode)))) {
      throw new AuraRuntimeError("POST_FIELD_UNSUPPORTED", "exact requires FXAA. edgeMode (color/luma/alpha) and jittered require SMAA.");
    }
    if (options.sampleLevel !== undefined && (options.mode !== "ssaa" ||
      !Number.isInteger(options.sampleLevel) || options.sampleLevel < 0 || options.sampleLevel > 5)) {
      throw new AuraRuntimeError("POST_FIELD_UNSUPPORTED", "sampleLevel requires SSAA and an integer from 0 to 5.");
    }
    return new AuraNodeBuilder<AuraEffectNode>({
      kind: "effect",
      effect: "anti-alias",
      name: options.name ?? "anti alias",
      ...(options.exact !== undefined ? { exact: options.exact } : {}),
      ...(options.jittered !== undefined ? { jittered: options.jittered } : {}),
      ...(options.edgeMode !== undefined ? { edgeMode: options.edgeMode } : {}),
      ...(options.sampleLevel !== undefined ? { sampleLevel: options.sampleLevel } : {}),
      mode: (options.mode ?? "fxaa") as AuraEffectNode["mode"],
      intensity: options.intensity ?? 1,
      // `postAuthored` — not `mode` — carries the authored/default split: the
      // factory keeps its legacy `mode ?? "fxaa"` fill, so the bridge reads
      // `postAuthored` for "mode actually authored" (absent → `auto`).
      postAuthored: options.postAuthored ?? Object.keys(options).filter((key) => key !== "postAuthored")
    });
  },
  /**
   * Display vignette. For migration, offset (0 to 64) sets the radius of full tint to frame height / offset
   * (zero disables it), and darkness from 0 to 1 maps the edge multiplier from white to black.
   * Supplying either alias selects quadratic falloff, offset 1 and darkness 1 by default.
   * Explicit intensity, color and smoothness override their respective migration defaults.
   */
  vignette: (options: PostV3EffectOptions & { readonly offset?: number; readonly darkness?: number } = {}) => {
    const migrate = options.offset !== undefined || options.darkness !== undefined;
    const intensity = migrate ? nativePostNumber(options.offset, 1, "vignette offset", 0, 64) / 2 : 0.3;
    const tint = 1 - nativePostNumber(options.darkness, 1, "vignette darkness", 0, 1);
    const smoothness = options.smoothness ?? (migrate ? 2 : undefined);
    const color = options.color ?? (migrate ? [tint, tint, tint] : undefined);
    // Only canonical fields reach the bridge, including its authored-field diagnostics.
    const authored = options.postAuthored ?? Object.keys(options).filter(key => key !== "postAuthored");
    return new AuraNodeBuilder<AuraEffectNode>({
      kind: "effect",
      effect: "vignette",
      name: options.name ?? "vignette",
      intensity: options.intensity ?? intensity,
      postAuthored: migrate ? [...new Set(authored.map(key => key === "offset" ? "intensity" : key === "darkness" ? "color" : key))] : authored,
      ...(smoothness !== undefined ? { smoothness } : {}),
      ...(options.roundness !== undefined ? { roundness: options.roundness } : {}),
      ...(color !== undefined ? { color } : {})
    } as unknown as AuraEffectNode);
  },
  /** Phase 3: S12 film grain (size in px, luminanceResponse modulates the lerp). */
  filmGrain: (options: PostV3EffectOptions = {}) =>
    new AuraNodeBuilder<AuraEffectNode>({
      kind: "effect",
      effect: "film-grain",
      name: options.name ?? "film grain",
      intensity: options.intensity ?? 0.05,
      postAuthored: options.postAuthored ?? Object.keys(options).filter((key) => key !== "postAuthored"),
      ...(options.size !== undefined ? { size: options.size } : {}),
      ...(options.luminanceResponse !== undefined ? { luminanceResponse: options.luminanceResponse } : {})
    } as unknown as AuraEffectNode),
  /** Phase 3: §8.12 radial chromatic aberration on the HDR composite (S10). */
  chromaticAberration: (options: PostV3EffectOptions = {}) =>
    new AuraNodeBuilder<AuraEffectNode>({
      kind: "effect",
      effect: "chromatic-aberration",
      name: options.name ?? "chromatic aberration",
      intensity: options.intensity ?? 0.0015,
      postAuthored: options.postAuthored ?? Object.keys(options).filter((key) => key !== "postAuthored")
    } as unknown as AuraEffectNode),

  /**
   * threejs-parity SH-03 (L1): three-style custom fullscreen shader pass.
   * Returns a frozen `AuraCustomPostPass` for `app.post.addPostPass(...)` —
   * the frozen `AuraEffectType` union has no shader-pass kind, so the factory
   * emits the contract object directly rather than an effect node.
   *
   * `options.fragment`/`options.glsl` accept the fragment GLSL (required —
   * the live post graph is GLSL-first). On WebGPU the pass runs through WGSL
   * generated from that GLSL; `options.wgsl` overrides the generated stage.
   * `options.textures` binds app textures to the fragment's sampler uniforms. `insertAt` defaults from a named `order` slot ("before-bloom" →
   * "after-taa", "after-bloom"/"before-tonemap" → "before-tonemap",
   * "after-tonemap" → "after-tonemap", number → "before-tonemap").
   */
  shaderPass: (options: AuraShaderPassOptions): AuraCustomPostPass => {
    if (typeof options !== "object" || options === null) {
      throw new AuraRuntimeError("invalid-material-spec", "effects.shaderPass requires an options object");
    }
    const glsl = options.glsl ?? options.fragment?.glsl;
    if (typeof glsl !== "string" || !glsl.trim()) {
      throw new AuraRuntimeError("invalid-material-spec", "effects.shaderPass requires GLSL fragment source (`glsl` or `fragment.glsl`)");
    }
    const wgsl = options.wgsl ?? options.fragment?.wgsl;
    if (wgsl !== undefined && (typeof wgsl !== "string" || !wgsl.trim())) {
      throw new AuraRuntimeError("invalid-material-spec", "effects.shaderPass `wgsl` must be a non-empty string when provided");
    }
    if (wgsl && (!/@fragment\s+fn\s+\w+\s*\(/.test(wgsl) || !/\bvoid\s+main\s*\(/.test(glsl))) {
      throw new AuraRuntimeError("invalid-material-spec", "shaderPass needs GLSL main and WGSL @fragment entry points");
    }
    if (options.fragment && ((options.glsl && options.fragment.glsl && options.glsl !== options.fragment.glsl)
      || (options.wgsl && options.fragment.wgsl && options.wgsl !== options.fragment.wgsl))) {
      throw new AuraRuntimeError("invalid-material-spec", "shaderPass received conflicting fragment sources");
    }
    const order = options.order;
    if (order !== undefined && typeof order !== "number" && !["before-bloom", "after-bloom", "before-tonemap", "after-tonemap"].includes(order)) {
      throw new AuraRuntimeError("invalid-material-spec", `effects.shaderPass order ${String(order)} is not a named slot or number`);
    }
    if (typeof order === "number" && !Number.isFinite(order)) {
      throw new AuraRuntimeError("invalid-material-spec", "effects.shaderPass numeric order must be finite");
    }
    const insertAt = options.insertAt ?? (
      order === undefined && options.inputSpace === "display" ? "after-tonemap"
      : order === "before-bloom" ? "after-taa"
        : order === "after-bloom" || order === "before-tonemap" || typeof order === "number" ? "before-tonemap"
          : order === "after-tonemap" ? "after-tonemap"
            : "before-tonemap"
    );
    if (!["after-depth", "before-taa", "after-taa", "before-tonemap", "after-tonemap"].includes(insertAt)) {
      throw new AuraRuntimeError("invalid-material-spec", `effects.shaderPass insertAt ${String(insertAt)} is not a v2 anchor`);
    }
    if (options.inputSpace && (insertAt === "after-tonemap" ? "display" : "linear-hdr") !== options.inputSpace) {
      throw new AuraRuntimeError("invalid-material-spec", "shaderPass inputSpace conflicts with its insertion anchor");
    }
    if (options.vertex && (!/\bvoid\s+main\s*\(/.test(options.vertex.glsl) || !/@vertex\s+fn\s+vs_post\s*\(/.test(options.vertex.wgsl))) {
      throw new AuraRuntimeError("invalid-material-spec", "shaderPass.vertex needs both GLSL main and WGSL @vertex fn vs_post");
    }
    if ((options.loadOp !== undefined && options.loadOp !== "load" && options.loadOp !== "clear") ||
        (options.storeOp !== undefined && options.storeOp !== "store") ||
        ((options.loadOp !== undefined || options.storeOp !== undefined) && !options.destination)) {
      throw new AuraRuntimeError("invalid-material-spec", "shaderPass loadOp and storeOp require a destination and supported operations");
    }
    if (options.viewport && !options.destination || options.destination && (options.outputs || options.swap === true)) {
      throw new AuraRuntimeError("invalid-material-spec", "shaderPass viewport requires a single side destination");
    }
    const uniforms = options.uniforms;
    if (uniforms !== undefined) {
      if (typeof uniforms !== "object" || uniforms === null) {
        throw new AuraRuntimeError("invalid-material-spec", "effects.shaderPass uniforms must be a record of number|number[] values");
      }
      for (const [key, value] of Object.entries(uniforms)) {
        const ok = typeof value === "number" ? Number.isFinite(value)
          : Array.isArray(value) && value.length > 0 && value.length <= 4096 && value.every(Number.isFinite);
        const declaration = [...glsl.matchAll(/\buniform\s+(?:(?:lowp|mediump|highp)\s+)?(mat[234]|[iu]?vec[234]|float|int|uint|bool)\s+(\w+)\s*(?:\[\s*(\d+)\s*\])?\s*;/g)].find(match => match[2] === key);
        const type = declaration?.[1] ?? "";
        const lanes = Number(type.at(-1)) || 1;
        const expected = (type.startsWith("mat") ? lanes * lanes : lanes) * Number(declaration?.[3] ?? 1);
        if (!ok || (declaration ? (Array.isArray(value) ? value.length : 1) !== expected : Array.isArray(value) && value.length > 4)) {
          throw new AuraRuntimeError("invalid-material-spec", `effects.shaderPass uniform "${key}" must be a finite number or 1–4096 number array`);
        }
      }
    }
    const inputs = options.inputs ?? ["color"];
    for (const input of inputs) {
      if (!["color", "depth", "velocity", "normal", "reactive", "previousDepth"].includes(input)) {
        throw new AuraRuntimeError("invalid-material-spec", `effects.shaderPass input ${String(input)} is not color|depth|velocity|normal|reactive|previousDepth`);
      }
    }
    const textures = options.textures;
    if (textures !== undefined) {
      if (typeof textures !== "object" || textures === null) {
        throw new AuraRuntimeError("invalid-material-spec", "effects.shaderPass textures must be a record of live texture handles");
      }
      for (const [key, value] of Object.entries(textures)) {
        if (!/^[A-Za-z_]\w*$/.test(key) || !value || value.kind !== "aura-texture-ref") {
          throw new AuraRuntimeError("invalid-material-spec", `effects.shaderPass texture "${key}" must be a live texture handle named after its sampler uniform`);
        }
      }
    }
    const pass: AuraCustomPostPass = {
      name: options.name ?? `shader-pass-${customShaderPassSequence++}`,
      insertAt,
      fragment: { glsl, ...(wgsl !== undefined ? { wgsl } : {}) },
      ...(uniforms ? { uniforms } : {}),
      ...(options.inputs ? { inputs } : {}),
      ...(order !== undefined ? { order } : {}),
      ...(options.enabled !== undefined ? { enabled: options.enabled } : {}),
      ...(textures ? { textures } : {}),
      ...validatedPostChainFields(options),
      ...(options.vertex ? { vertex: options.vertex } : {}),
      ...(options.destination ? { destination: options.destination, swap: false, loadOp: options.loadOp ?? "load", storeOp: "store" as const } : {}),
      ...(options.viewport ? { viewport: options.viewport } : {})
    };
    return options.inputSpace === undefined && options.insertAt === undefined && typeof order !== "string" ? withDefaultPostPassAnchor(pass) : pass;
  },
};

let customShaderPassSequence = 0;

/** SH-03 `effects.shaderPass` options — mirrors `AuraCustomPostPass` with friendlier source shorthands. */
export interface AuraShaderPassOptions {
  readonly inputSpace?: "linear-hdr" | "display";
  readonly vertex?: AuraCustomPostPass["vertex"];
  readonly destination?: AuraCustomPostPass["destination"];
  readonly viewport?: AuraCustomPostPass["viewport"];
  readonly loadOp?: "load" | "clear";
  readonly storeOp?: "store";
  readonly name?: string;
  /** Fragment GLSL shorthand (same as `fragment.glsl`). */
  readonly glsl?: string;
  /** WGSL fragment shorthand (same as `fragment.wgsl`). */
  readonly wgsl?: string;
  readonly fragment?: { readonly glsl?: string; readonly wgsl?: string };
  /** Numeric pass uniforms, bound by name at draw time. */
  readonly uniforms?: Readonly<Record<string, number | readonly number[]>>;
  /**
   * `normal` samples view-space normals reconstructed from this frame's depth
   * (`u_normal`). HDR temporal guides include `u_reactive`, `u_previousDepth`
   * and unjittered current minus previous UV in `u_velocity.xy`.
   */
  readonly inputs?: readonly ("color" | "depth" | "velocity" | "normal" | "reactive" | "previousDepth")[];
  /** v2 anchor — defaults from a named `order` slot when omitted. */
  readonly insertAt?: PostInsertAt;
  readonly order?: AuraPostPassOrder;
  /** `false` keeps the pass registered but skips execution. */
  readonly enabled?: boolean;
  /**
   * Textures the fragment samples, keyed by the sampler uniform name it declares (`uniform sampler2D u_noise;`).
   *
   * @example
   * import { effects, texture } from "@aura3d/engine";
   *
   * const dirtTexture = texture.data({ width: 1, height: 1, data: new Uint8Array(4) });
   * effects.shaderPass({ name: "dirt", glsl: "uniform sampler2D u_dirt; void main() { outColor = texture(u_color, v_uv) + texture(u_dirt, v_uv); }", textures: { u_dirt: dirtTexture } });
   */
  readonly textures?: Readonly<Record<string, AuraTextureRef>>;
  /** Keep the output under these names for later passes of the same anchor (see `AuraCustomPostPass.saveAs`). */
  readonly saveAs?: string | readonly string[];
  /** Read this saved output as `u_color` (see `AuraCustomPostPass.source`). */
  readonly source?: string;
  /** Saved outputs to sample: sampler uniform name to saved name (see `AuraCustomPostPass.reads`). */
  readonly reads?: Readonly<Record<string, string>>;
  /** `false` keeps the output a side buffer (see `AuraCustomPostPass.swap`). */
  readonly swap?: boolean;
  /** Target size as a fraction of the frame, 0.0625 to 1 (see `AuraCustomPostPass.scale`). */
  readonly scale?: number;
  /** Limit the pass to a region (see `AuraCustomPostPass.mask`). */
  readonly mask?: AuraPostPassMask;
  /** Extra colour outputs, each a side buffer under its own name (see `AuraCustomPostPass.outputs`). */
  readonly outputs?: readonly AuraPostPassOutput[];
}
