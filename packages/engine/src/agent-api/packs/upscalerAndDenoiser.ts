/**
 * Aura3D 6.4.2 — Public one-line builders for Temporal/Spatial Upscaling
 * (`rendererUpscaler` -> `renderer.upscaler`) and Real-Time AMD FFX / Intel OIDN
 * Denoisers (`effectsFfxDenoise` -> `effects.ffxDenoise`) (WP-01).
 *
 * Pure, side-effect-free builders with strict `RangeError` option validation,
 * dual WebGPU WGSL + WebGL2 GLSL ES 3.00 post passes, and 0 B minimal WebGL2
 * startup impact.
 */

import type { AuraCustomPostPass, AuraPostPassOrder } from "../../contracts/post.js";
import type { AuraGroupNode } from "../nodes/types.js";
import { AuraNodeBuilder } from "../nodes/builder.js";
import { postEffectBuilders } from "../nodes/effects.post.js";
import {
  buildUpscalerUniforms,
  DynamicResolutionController,
  getUpscalerShaderBundle,
  resolveUpscalerMode,
  TemporalUpscaler,
  validateUpscalerOptions,
  type DynamicScaleOptions,
  type NormalizedDynamicScaleOptions,
  type NormalizedTemporalUpscalerOptions,
  type ResolvedUpscalerMode,
  type TemporalUpscalerOptions,
  type UpscalerCapabilities,
  type UpscalerMode,
  type UpscalerShaderBundle
} from "@aura3d/rendering";
import {
  buildDenoiserUniforms,
  DENOISER_SHADER_BUNDLES,
  getDenoiserShaderBundle,
  OidnProgressiveDenoiser,
  RealTimeDenoiser,
  validateDenoiserOptions,
  type DenoiserGpuDeviceLike,
  type DenoiserShaderBundle,
  type DenoiserStageId,
  type NormalizedRealTimeDenoiserOptions,
  type OidnActiveBackend,
  type OidnBackendResolution,
  type OidnDenoiserState,
  type RealTimeDenoiserOptions
} from "@aura3d/rendering";

export type {
  DenoiserGpuDeviceLike,
  DenoiserShaderBundle,
  DenoiserStageId,
  DynamicScaleOptions,
  NormalizedDynamicScaleOptions,
  NormalizedRealTimeDenoiserOptions,
  NormalizedTemporalUpscalerOptions,
  OidnActiveBackend,
  OidnBackendResolution,
  OidnDenoiserState,
  RealTimeDenoiserOptions,
  ResolvedUpscalerMode,
  TemporalUpscalerOptions,
  UpscalerCapabilities,
  UpscalerMode,
  UpscalerShaderBundle
};

/** Public `renderer.upscaler(options?)` contract (Aura3D 6.4.2 PRD §3). */
export interface AuraUpscalerOptions {
  readonly mode?: "auto" | "fsr3-webgpu" | "taau" | "fsr1" | "sgsr1" | "sgsr2";
  /** Render scale in [0.5, 1.0], default 0.67. */
  readonly scale?: number;
  /** RCAS / directional sharpness in [0, 1], default 0.25. */
  readonly sharpness?: number;
  readonly dynamicScale?: {
    readonly targetFps: number;
    readonly minScale?: number;
    readonly maxScale?: number;
  };
  readonly reactiveMask?: boolean;
  readonly name?: string;
  readonly order?: AuraPostPassOrder;
  readonly enabled?: boolean;
  readonly renderSize?: readonly [number, number];
  readonly outputSize?: readonly [number, number];
  readonly depthDisocclusionThreshold?: number;
  readonly varianceGamma?: number;
  readonly jitterLength?: number;
}

/** Public `effects.ffxDenoise(options?)` contract (Aura3D 6.4.2 PRD §3). */
export interface AuraFfxDenoiseOptions {
  readonly shadows?: boolean;
  readonly reflections?: boolean;
  /** Progressive Intel OIDN fp16 beauty-shot denoiser (lazy weights + bilateral fallback). */
  readonly oidnBeauty?: boolean;
  /** Temporal history stability in [0, 1], default 0.85. */
  readonly temporalStability?: number;
  readonly atrousIterations?: number;
  readonly depthSigma?: number;
  readonly normalPower?: number;
  readonly luminanceSigma?: number;
  readonly oidnMaxSamples?: number;
  readonly oidnWeightsUrl?: string;
  readonly name?: string;
  readonly order?: AuraPostPassOrder;
  readonly enabled?: boolean;
}

/**
 * Scene-graph compatible builder returned by `rendererUpscaler(options?)`.
 * Adding it to a scene (`scene().add(renderer.upscaler(...))`) mounts `.postPass` on `app.post` automatically while the
 * node is in the scene and visible (WebGL2 and WebGPU), and releases it when the node is removed. Do not also call
 * `app.post.addPostPass(upscaler.postPass)` for a mounted node (the duplicate is skipped with
 * `EFFECT_POST_PASS_ALREADY_MOUNTED`); mount `.postPass` by hand only when the node is not in the scene. Call
 * `.createController()` for live zero-allocation per-frame Halton(2,3) jitter & `p95-120` dynamic scaling.
 */
export class AuraUpscalerBuilder implements AuraGroupNode {
  readonly kind = "group" as const;
  readonly name?: string;
  readonly children: AuraGroupNode["children"];
  readonly userData?: AuraGroupNode["userData"];
  readonly mode: UpscalerMode;
  readonly resolvedMode: ResolvedUpscalerMode;
  readonly scale: number;
  readonly sharpness: number;
  readonly reactiveMask: boolean;
  readonly dynamicScale: NormalizedDynamicScaleOptions | null;
  readonly options: NormalizedTemporalUpscalerOptions;
  readonly shaders: UpscalerShaderBundle;
  readonly postPass: AuraCustomPostPass;
  private readonly node: AuraGroupNode;

  constructor(
    node: AuraGroupNode,
    options: NormalizedTemporalUpscalerOptions,
    resolvedMode: ResolvedUpscalerMode,
    shaders: UpscalerShaderBundle,
    postPass: AuraCustomPostPass
  ) {
    this.node = node;
    this.name = node.name;
    this.children = node.children;
    this.userData = node.userData;
    this.mode = options.mode;
    this.resolvedMode = resolvedMode;
    this.scale = options.scale;
    this.sharpness = options.sharpness;
    this.reactiveMask = options.reactiveMask;
    this.dynamicScale = options.dynamicScale;
    this.options = options;
    this.shaders = shaders;
    this.postPass = postPass;
  }

  toJSON(): AuraGroupNode {
    return this.node;
  }

  /** Creates a stateful zero-allocation `TemporalUpscaler` frame controller. */
  createController(capabilities?: UpscalerCapabilities): TemporalUpscaler {
    return new TemporalUpscaler(
      {
        mode: this.options.mode,
        scale: this.options.scale,
        sharpness: this.options.sharpness,
        reactiveMask: this.options.reactiveMask,
        renderSize: this.options.renderSize,
        outputSize: this.options.outputSize,
        depthDisocclusionThreshold: this.options.depthDisocclusionThreshold,
        varianceGamma: this.options.varianceGamma,
        feedbackMin: this.options.feedbackMin,
        feedbackMax: this.options.feedbackMax,
        jitterLength: this.options.jitterLength,
        ...(this.options.dynamicScale ? { dynamicScale: this.options.dynamicScale } : {})
      },
      capabilities
    );
  }

  /** Creates a standalone `p95-120`-compatible `DynamicResolutionController` when `dynamicScale` is configured. */
  createDynamicScaleController(): DynamicResolutionController | null {
    if (!this.options.dynamicScale) return null;
    return new DynamicResolutionController(this.options.dynamicScale, this.options.scale);
  }
}

/**
 * One-line Temporal/Spatial Upscaler builder (`renderer.upscaler(options?)`):
 * supports `auto`, `fsr3-webgpu`, `taau` (5-tap Catmull-Rom + Halton jitter + YCoCg AABB),
 * `fsr1` (12-tap EASU + 5-tap RCAS), `sgsr1`, and `sgsr2`.
 */
export function rendererUpscaler(
  options: AuraUpscalerOptions = {},
  capabilities?: UpscalerCapabilities
): AuraUpscalerBuilder {
  const normalized = validateUpscalerOptions(options);
  const resolvedMode = resolveUpscalerMode(normalized.mode, capabilities);
  const shaders = getUpscalerShaderBundle(resolvedMode, capabilities);
  const uniforms = buildUpscalerUniforms({
    ...normalized,
    dynamicScale: normalized.dynamicScale ?? undefined
  });

  const postPass = postEffectBuilders.shaderPass({
    name: options.name ?? `aura-upscaler:${resolvedMode}`,
    order: options.order ?? shaders.order,
    glsl: shaders.fragmentBodyGlsl,
    wgsl: shaders.wgsl,
    uniforms,
    inputs: shaders.inputs,
    ...(options.enabled !== undefined ? { enabled: options.enabled } : {})
  });

  const groupNode: AuraGroupNode = {
    kind: "group",
    name: options.name ?? `aura-renderer-upscaler:${resolvedMode}`,
    children: [],
    userData: {
      auraUpscaler: {
        mode: normalized.mode,
        resolvedMode,
        scale: normalized.scale,
        sharpness: normalized.sharpness,
        reactiveMask: normalized.reactiveMask,
        dynamicScale: normalized.dynamicScale,
        temporal: shaders.temporal,
        postPass
      },
      auraPostPasses: [postPass]
    }
  };

  return new AuraUpscalerBuilder(groupNode, normalized, resolvedMode, shaders, postPass);
}

/**
 * Scene-graph compatible builder returned by `effectsFfxDenoise(options?)`.
 * Exposes dual WGSL/GLSL custom passes (`postPass`, `shadowPass`, `reflectionPass`,
 * `oidnBeautyPass`) and shared-`GPUDevice` controller factories (`createDenoiser`,
 * `createOidnDenoiser`).
 */
export class AuraFfxDenoiseBuilder extends AuraNodeBuilder<AuraGroupNode> {
  readonly shadows: boolean;
  readonly reflections: boolean;
  readonly oidnBeauty: boolean;
  readonly temporalStability: number;
  readonly options: NormalizedRealTimeDenoiserOptions;
  readonly shaders: Readonly<Record<DenoiserStageId, DenoiserShaderBundle>>;
  readonly postPass: AuraCustomPostPass;
  readonly shadowPass: AuraCustomPostPass | null;
  readonly reflectionPass: AuraCustomPostPass | null;
  readonly oidnBeautyPass: AuraCustomPostPass | null;

  constructor(
    node: AuraGroupNode,
    options: NormalizedRealTimeDenoiserOptions,
    postPass: AuraCustomPostPass,
    shadowPass: AuraCustomPostPass | null,
    reflectionPass: AuraCustomPostPass | null,
    oidnBeautyPass: AuraCustomPostPass | null
  ) {
    super(node);
    this.shadows = options.shadows;
    this.reflections = options.reflections;
    this.oidnBeauty = options.oidnBeauty;
    this.temporalStability = options.temporalStability;
    this.options = options;
    this.shaders = DENOISER_SHADER_BUNDLES;
    this.postPass = postPass;
    this.shadowPass = shadowPass;
    this.reflectionPass = reflectionPass;
    this.oidnBeautyPass = oidnBeautyPass;
  }

  /** Creates a shared-`GPUDevice` `RealTimeDenoiser` controller configured from this builder. */
  createDenoiser(sharedDevice?: DenoiserGpuDeviceLike | null): RealTimeDenoiser {
    return new RealTimeDenoiser(this.options, sharedDevice);
  }

  /** Creates a lazy Intel OIDN fp16 progressive beauty-shot denoiser with bilateral fallback. */
  createOidnDenoiser(sharedDevice?: DenoiserGpuDeviceLike | null): OidnProgressiveDenoiser {
    return new OidnProgressiveDenoiser(this.options, sharedDevice);
  }
}

/**
 * One-line AMD FidelityFX-style temporal shadow & reflection denoiser + lazy Intel
 * OIDN fp16 progressive beauty-shot denoiser (`effects.ffxDenoise(options?)`).
 * Adding the node to a scene mounts `.postPass` (the primary stage: shadows, reflections, OIDN beauty or the combined
 * stage when several are enabled) on `app.post` automatically while the node is visible, on WebGL2 and WebGPU.
 * `shadowPass` / `reflectionPass` / `oidnBeautyPass` are the single-stage variants for custom chains; they are not
 * mounted by the node (the primary pass already covers the enabled stages).
 */
export function effectsFfxDenoise(options: AuraFfxDenoiseOptions = {}): AuraFfxDenoiseBuilder {
  const normalized = validateDenoiserOptions(options);
  const uniforms = buildDenoiserUniforms(normalized);

  const primaryStage: DenoiserStageId =
    normalized.shadows && !normalized.reflections && !normalized.oidnBeauty
      ? "ffxShadows"
      : !normalized.shadows && normalized.reflections && !normalized.oidnBeauty
        ? "ffxReflections"
        : !normalized.shadows && !normalized.reflections && normalized.oidnBeauty
          ? "oidnBeauty"
          : "ffxCombined";

  const primaryBundle = getDenoiserShaderBundle(primaryStage);
  const baseName = options.name ?? `aura-ffx-denoise:${primaryStage}`;
  const order = options.order ?? primaryBundle.order;
  const enabledFlag = options.enabled !== undefined ? { enabled: options.enabled } : {};

  const postPass = postEffectBuilders.shaderPass({
    name: baseName,
    order,
    glsl: primaryBundle.fragmentBodyGlsl,
    wgsl: primaryBundle.wgsl,
    uniforms,
    inputs: primaryBundle.inputs,
    ...enabledFlag
  });

  const shadowBundle = getDenoiserShaderBundle("ffxShadows");
  const shadowPass = normalized.shadows
    ? postEffectBuilders.shaderPass({
        name: `${baseName}:shadows`,
        order,
        glsl: shadowBundle.fragmentBodyGlsl,
        wgsl: shadowBundle.wgsl,
        uniforms,
        inputs: shadowBundle.inputs,
        ...enabledFlag
      })
    : null;

  const reflectionBundle = getDenoiserShaderBundle("ffxReflections");
  const reflectionPass = normalized.reflections
    ? postEffectBuilders.shaderPass({
        name: `${baseName}:reflections`,
        order,
        glsl: reflectionBundle.fragmentBodyGlsl,
        wgsl: reflectionBundle.wgsl,
        uniforms,
        inputs: reflectionBundle.inputs,
        ...enabledFlag
      })
    : null;

  const oidnBundle = getDenoiserShaderBundle("oidnBeauty");
  const oidnBeautyPass = normalized.oidnBeauty
    ? postEffectBuilders.shaderPass({
        name: `${baseName}:oidn-beauty`,
        order,
        glsl: oidnBundle.fragmentBodyGlsl,
        wgsl: oidnBundle.wgsl,
        uniforms,
        inputs: oidnBundle.inputs,
        ...enabledFlag
      })
    : null;

  const groupNode: AuraGroupNode = {
    kind: "group",
    name: baseName,
    children: [],
    userData: {
      auraFfxDenoise: {
        shadows: normalized.shadows,
        reflections: normalized.reflections,
        oidnBeauty: normalized.oidnBeauty,
        temporalStability: normalized.temporalStability,
        atrousIterations: normalized.atrousIterations,
        primaryStage,
        postPass,
        shadowPass,
        reflectionPass,
        oidnBeautyPass
      },
      auraPostPasses: [postPass]
    }
  };

  return new AuraFfxDenoiseBuilder(
    groupNode,
    normalized,
    postPass,
    shadowPass,
    reflectionPass,
    oidnBeautyPass
  );
}
