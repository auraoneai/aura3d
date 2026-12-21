/**
 * Aura3D 6.3.0 — One-line builders for World-Pinned Stylized Looks, Optical Bodycam,
 * 360p Bayer Retro Dithering, Analytic Film Stock (+ Shift Lens), GT-VBAO, and
 * Real-Time Diffuse Global Illumination (WebGPU DDGI + Universal SSGI).
 *
 * Pure, side-effect-free builders with 0 B minimal WebGL2 startup impact.
 */

import type { AuraCustomPostPass, AuraPostPassOrder } from "../../contracts/post.js";
import type { AuraEffectNode, AuraGroupNode, AuraSceneNode } from "../nodes/types.js";
import { AuraNodeBuilder } from "../nodes/builder.js";
import { postEffectBuilders } from "../nodes/effects.post.js";
import { lights } from "../nodes/lights.js";
import {
  buildAfterRainCaltonUniforms,
  buildBodycamUniforms,
  buildFilmStockUniforms,
  buildOilPaintUniforms,
  buildPaintedValleyUniforms,
  buildRetroDitherUniforms,
  buildWatercolourUniforms,
  computeShiftProjectionMatrix,
  FILM_STOCK_PRESETS,
  getStylizedShaderSources,
  STYLIZED_LOOK_PRESETS,
  type AfterRainCaltonOptions,
  type BodycamOptions,
  type FilmStockId,
  type FilmStockOptions,
  type OilPaintOptions,
  type PaintedValleyOptions,
  type RetroDitherOptions,
  type StylizedLookMode,
  type StylizedLookPresetDescriptor,
  type WatercolourOptions
} from "@aura3d/rendering";
import {
  buildVisibilityBitmaskAOUniforms,
  GTVBAO_SHADER_SOURCES,
  normalizeVisibilityBitmaskAOOptions,
  type AmbientOcclusionModel,
  type VisibilityBitmaskAOOptions
} from "@aura3d/rendering";
import {
  createSSGIShaderSources,
  DDGI_SHADER_SOURCES,
  DDGIVolume,
  type DDGIVolumeOptions,
  type GlobalIlluminationModel,
  type SSGIOptions
} from "@aura3d/rendering";

export type {
  AfterRainCaltonOptions,
  AmbientOcclusionModel,
  BodycamOptions,
  DDGIVolumeOptions,
  FilmStockId,
  FilmStockOptions,
  GlobalIlluminationModel,
  OilPaintOptions,
  PaintedValleyOptions,
  RetroDitherOptions,
  SSGIOptions,
  StylizedLookMode,
  StylizedLookPresetDescriptor,
  VisibilityBitmaskAOOptions,
  WatercolourOptions
};

export type AuraStylizedLookOptions = (
  | PaintedValleyOptions
  | OilPaintOptions
  | WatercolourOptions
  | RetroDitherOptions
  | AfterRainCaltonOptions
) & {
  readonly name?: string;
  readonly order?: AuraPostPassOrder;
  readonly enabled?: boolean;
};

/**
 * Scene-graph compatible builder returned by `looksStylized(mode, options?)`.
 * Pass directly to `scene().add(looksStylized("painted-valley"))` for calibrated lighting &
 * grade, and mount `.postPass` via `app.post?.addPostPass(look.postPass)`.
 */
export class AuraStylizedLookBuilder extends AuraNodeBuilder<AuraGroupNode> {
  readonly mode: StylizedLookMode;
  readonly preset: StylizedLookPresetDescriptor;
  readonly postPass: AuraCustomPostPass;

  constructor(
    node: AuraGroupNode,
    mode: StylizedLookMode,
    preset: StylizedLookPresetDescriptor,
    postPass: AuraCustomPostPass
  ) {
    super(node);
    this.mode = mode;
    this.preset = preset;
    this.postPass = postPass;
  }
}

const VALID_STYLIZED_MODES: readonly StylizedLookMode[] = [
  "painted-valley",
  "oil-paint",
  "watercolour",
  "dither-ps1",
  "after-rain-calton"
];

/**
 * One-line world-pinned stylized look builder (`painted-valley`, `oil-paint`,
 * `watercolour`, `dither-ps1`, `after-rain-calton`).
 */
export function looksStylized(
  mode: StylizedLookMode,
  options: AuraStylizedLookOptions = {}
): AuraStylizedLookBuilder {
  if (!VALID_STYLIZED_MODES.includes(mode)) {
    throw new RangeError(
      `looksStylized: unknown mode "${String(mode)}". Expected ${VALID_STYLIZED_MODES.join(" | ")}.`
    );
  }
  const preset = STYLIZED_LOOK_PRESETS[mode];
  const bundle = getStylizedShaderSources(mode);
  const uniforms =
    mode === "painted-valley"
      ? buildPaintedValleyUniforms(options as PaintedValleyOptions)
      : mode === "oil-paint"
        ? buildOilPaintUniforms(options as OilPaintOptions)
        : mode === "watercolour"
          ? buildWatercolourUniforms(options as WatercolourOptions)
          : mode === "dither-ps1"
            ? buildRetroDitherUniforms(options as RetroDitherOptions)
            : buildAfterRainCaltonUniforms(options as AfterRainCaltonOptions);

  const postPass = postEffectBuilders.shaderPass({
    name: options.name ?? `aura-stylized:${mode}`,
    order: options.order ?? bundle.order,
    glsl: bundle.fragmentBodyGlsl,
    wgsl: bundle.wgsl,
    uniforms,
    inputs: bundle.inputs,
    ...(options.enabled !== undefined ? { enabled: options.enabled } : {})
  });

  const children: AuraSceneNode[] = [
    lights.directional({
      name: `${mode} key light`,
      color: preset.keyColor,
      intensity: preset.keyIntensity,
      position: [12, 18, 10],
      castShadow: true
    }).toJSON(),
    postEffectBuilders.colorGrade({
      name: `${mode} tonal grade`,
      contrast: preset.grade.contrast,
      saturation: preset.grade.saturation,
      temperature: preset.grade.temperature
    }).toJSON()
  ];

  const groupNode: AuraGroupNode = {
    kind: "group",
    name: options.name ?? `aura-look-stylized:${mode}`,
    children,
    userData: {
      auraStylizedLook: {
        mode,
        shaderId: preset.shaderId,
        background: preset.background,
        fillPreset: preset.fillPreset,
        fillIntensity: preset.fillIntensity,
        fogColor: preset.fogColor,
        fogDensity: preset.fogDensity,
        attribution: preset.attribution,
        postPass
      }
    }
  };

  return new AuraStylizedLookBuilder(groupNode, mode, preset, postPass);
}

export interface AuraBodycamBuilderOptions extends BodycamOptions {
  readonly name?: string;
  readonly order?: AuraPostPassOrder;
  readonly enabled?: boolean;
}

/**
 * One-line optical bodycam lens pass (`blendi/quarantine/src/lens.js`, MIT):
 * equidistant fisheye `tan(r * halfAngle)`, 7-tap `r²` radial chromatic fringe,
 * `r⁴` peripheral optical smear, hunting auto-exposure, sensor highlight clipping & CMOS grain.
 */
export function effectsBodycam(options: AuraBodycamBuilderOptions = {}): AuraCustomPostPass {
  const bundle = getStylizedShaderSources("bodycam");
  return postEffectBuilders.shaderPass({
    name: options.name ?? "bodycam",
    order: options.order ?? bundle.order,
    glsl: bundle.fragmentBodyGlsl,
    wgsl: bundle.wgsl,
    uniforms: buildBodycamUniforms(options),
    inputs: bundle.inputs,
    ...(options.enabled !== undefined ? { enabled: options.enabled } : {})
  });
}

export interface AuraRetroDitherBuilderOptions extends RetroDitherOptions {
  readonly name?: string;
  readonly order?: AuraPostPassOrder;
  readonly enabled?: boolean;
}

/**
 * One-line 360p Bayer ordered retro dithering pass (`blendi/meadow-blade`, MIT):
 * internal `height` raster quantization + 4×4 Bayer dithering to `levels` per channel +
 * soft sub-pixel reconstruction upscale.
 */
export function effectsRetroDither(options: AuraRetroDitherBuilderOptions = {}): AuraCustomPostPass {
  const bundle = getStylizedShaderSources("retro-dither");
  return postEffectBuilders.shaderPass({
    name: options.name ?? "retro-dither",
    order: options.order ?? bundle.order,
    glsl: bundle.fragmentBodyGlsl,
    wgsl: bundle.wgsl,
    uniforms: buildRetroDitherUniforms(options),
    inputs: bundle.inputs,
    ...(options.enabled !== undefined ? { enabled: options.enabled } : {})
  });
}

export interface AuraFilmStockBuilderOptions extends FilmStockOptions {
  readonly name?: string;
  readonly order?: AuraPostPassOrder;
  readonly enabled?: boolean;
}

export interface AuraFilmStockPass extends AuraCustomPostPass {
  readonly stock: FilmStockId;
  readonly shutterDeg: number;
  readonly shiftX: number;
  readonly shiftY: number;
  /** Returns a shifted 4×4 projection matrix keeping architectural verticals parallel. */
  applyShift(projMatrix: ArrayLike<number>): Float32Array;
}

/**
 * One-line analytic 35mm film stock pass (`w1379/Edinburgh-Through-the-Lens`, MIT):
 * `edinburgh-35mm` / `kodak-2383` / `tungsten-500t` neutral-black / cyan-shadow /
 * highlight-shoulder curve + luminance-bell grain + architectural shift-lens helper.
 */
export function effectsFilmStock(options: AuraFilmStockBuilderOptions = {}): AuraFilmStockPass {
  const stock = options.stock ?? "edinburgh-35mm";
  if (!Object.prototype.hasOwnProperty.call(FILM_STOCK_PRESETS, stock)) {
    throw new RangeError(`effectsFilmStock: unknown stock "${String(stock)}". Expected edinburgh-35mm | kodak-2383 | tungsten-500t.`);
  }
  const bundle = getStylizedShaderSources("film-stock");
  const uniforms = buildFilmStockUniforms({ ...options, stock });
  const cameraVec = uniforms.u_fsCamera as readonly number[];
  const shutterDeg = cameraVec[0]!;
  const shiftX = cameraVec[1]!;
  const shiftY = cameraVec[2]!;

  const basePass = postEffectBuilders.shaderPass({
    name: options.name ?? `film-stock:${stock}`,
    order: options.order ?? bundle.order,
    glsl: bundle.fragmentBodyGlsl,
    wgsl: bundle.wgsl,
    uniforms,
    inputs: bundle.inputs,
    ...(options.enabled !== undefined ? { enabled: options.enabled } : {})
  });

  return Object.freeze({
    ...basePass,
    stock,
    shutterDeg,
    shiftX,
    shiftY,
    applyShift: (projMatrix: ArrayLike<number>) => computeShiftProjectionMatrix(projMatrix, shiftX, shiftY)
  });
}

export interface AuraAmbientOcclusionBuilderOptions extends VisibilityBitmaskAOOptions {
  readonly name?: string;
  readonly order?: AuraPostPassOrder;
  readonly projMatrix?: ArrayLike<number>;
  readonly invProjMatrix?: ArrayLike<number>;
  readonly resolution?: readonly [number, number];
}

/**
 * Scene-graph compatible builder returned by `effectsAmbientOcclusion(...)`.
 * Drops directly into `scene().add(...)` and also exposes `.postPass` (dual GLSL/WGSL
 * GT-VBAO shader pass) and `.denoiseShaders` (bilateral spatial denoise).
 */
export class AuraAmbientOcclusionBuilder extends AuraNodeBuilder<AuraEffectNode> {
  readonly model: AmbientOcclusionModel;
  readonly bitmaskSectors: number;
  readonly halfRes: boolean;
  readonly postPass: AuraCustomPostPass;
  readonly denoiseShaders: typeof GTVBAO_SHADER_SOURCES.denoise;

  constructor(
    node: AuraEffectNode,
    model: AmbientOcclusionModel,
    bitmaskSectors: number,
    halfRes: boolean,
    postPass: AuraCustomPostPass
  ) {
    super(node);
    this.model = model;
    this.bitmaskSectors = bitmaskSectors;
    this.halfRes = halfRes;
    this.postPass = postPass;
    this.denoiseShaders = GTVBAO_SHADER_SOURCES.denoise;
  }
}

/**
 * One-line next-gen Ambient Occlusion builder supporting GT-VBAO (`norio/three-gtvbao`, MIT),
 * N8AO-style bilateral denoise (`andrewslabmd/n8ao-webgpu`, CC0), and native GTAO.
 */
export function effectsAmbientOcclusion(
  options: AuraAmbientOcclusionBuilderOptions = {}
): AuraAmbientOcclusionBuilder {
  const norm = normalizeVisibilityBitmaskAOOptions(options);
  const pack = buildVisibilityBitmaskAOUniforms(
    norm,
    options.projMatrix,
    options.invProjMatrix,
    options.resolution
  );

  const postPass = postEffectBuilders.shaderPass({
    name: options.name ?? `ao:${norm.model}`,
    order: options.order ?? "before-tonemap",
    glsl: GTVBAO_SHADER_SOURCES.customPass.glsl,
    wgsl: GTVBAO_SHADER_SOURCES.customPass.wgsl,
    uniforms: pack.uniforms,
    inputs: ["color", "depth"]
  });

  const AO_BRIDGE_KEYS = new Set([
    "name", "mode", "radius", "intensity", "thickness", "falloff", "directions", "steps", "multiBounce"
  ]);
  const postAuthored = Object.keys(options).filter((k) => AO_BRIDGE_KEYS.has(k));

  const node = {
    kind: "effect",
    effect: "ambient-occlusion",
    name: options.name ?? `ambient occlusion (${norm.model})`,
    mode: "gtao",
    radius: norm.radius,
    intensity: norm.intensity,
    thickness: norm.thickness,
    falloff: norm.falloff,
    directions: norm.directions,
    steps: norm.steps,
    multiBounce: norm.multiBounce,
    postAuthored,
    userData: {
      auraAmbientOcclusion: {
        model: norm.model,
        bitmaskSectors: norm.bitmaskSectors,
        halfRes: norm.halfRes,
        denoiseDepthSigma: norm.denoiseDepthSigma
      }
    }
  } as unknown as AuraEffectNode;

  return new AuraAmbientOcclusionBuilder(node, norm.model, norm.bitmaskSectors, norm.halfRes, postPass);
}

export interface AuraGlobalIlluminationOptions {
  readonly name?: string;
  /** `"ddgi"` (ray-traced probes, WebGL2 and WebGPU), `"ssgi"` (screen-space post pass) or `"auto"` (DDGI, SSGI fallback). */
  readonly model?: GlobalIlluminationModel;
  /** Indirect diffuse bounces in [1, 4] (default 2). */
  readonly bounces?: number;
  /** Diffuse GI intensity multiplier in [0, 4] (default 0.85). */
  readonly intensity?: number;
  /** Optional DDGI 3D probe grid configuration. */
  readonly probeGrid?: Pick<DDGIVolumeOptions, "probeCount" | "origin" | "spacing" | "irradianceOctSize" | "visibilityOctSize" | "hysteresis" | "normalBias" | "viewBias">;
  /**
   * Per-frame probe update budget in milliseconds (default 0.4; halved on the low quality tier). On WebGPU it sets the
   * compute ray budget (400,000 probe rays per ms, at least 65,536 rays: every probe of a typical grid each frame); on
   * WebGL2 it is the CPU tracer's wall time per frame.
   */
  readonly maxUpdateMs?: number;
  /** DDGI rays traced per probe update in [16, 256] (default 64; 32 on low, 128 on ultra). */
  readonly raysPerProbe?: number;
  /** Optional SSGI screen-space raymarch parameters. */
  readonly ssgi?: Omit<SSGIOptions, "bounces" | "intensity">;
  readonly order?: AuraPostPassOrder;
}

/**
 * Scene-graph compatible builder returned by `effectsGlobalIllumination(...)`.
 * Drops directly into `scene().add(...)` and exposes `.createVolume()` (WebGPU DDGI)
 * plus `.ssgiPass` (universal WebGL2/WebGPU SSGI fallback) and shader sources.
 */
export class AuraGlobalIlluminationBuilder extends AuraNodeBuilder<AuraEffectNode> {
  readonly model: GlobalIlluminationModel;
  readonly bounces: number;
  readonly intensity: number;
  readonly maxUpdateMs: number;
  readonly probeGrid: DDGIVolumeOptions;
  readonly ssgiPass: AuraCustomPostPass;
  readonly ddgiShaders: typeof DDGI_SHADER_SOURCES;
  readonly ssgiShaders: ReturnType<typeof createSSGIShaderSources>;

  constructor(
    node: AuraEffectNode,
    model: GlobalIlluminationModel,
    bounces: number,
    intensity: number,
    maxUpdateMs: number,
    probeGrid: DDGIVolumeOptions,
    ssgiPass: AuraCustomPostPass,
    ssgiShaders: ReturnType<typeof createSSGIShaderSources>
  ) {
    super(node);
    this.model = model;
    this.bounces = bounces;
    this.intensity = intensity;
    this.maxUpdateMs = maxUpdateMs;
    this.probeGrid = probeGrid;
    this.ssgiPass = ssgiPass;
    this.ddgiShaders = DDGI_SHADER_SOURCES;
    this.ssgiShaders = ssgiShaders;
  }

  /** Instantiates a fresh WebGPU-primary `DDGIVolume` configured from this builder's grid spec. */
  createVolume(): DDGIVolume {
    return new DDGIVolume(this.probeGrid);
  }
}

/**
 * Real-time diffuse global illumination (coloured bounce light).
 *
 * - `model: "ddgi"`: a grid of irradiance probes (`probeGrid`: count, origin, spacing; octahedral irradiance and
 *   Chebyshev visibility tiles). Each frame the renderer ray-traces probes against a BVH of all of the scene's
 *   opaque triangles and instances (no triangle cap; large scenes build their BVH in a worker), lighting every ray
 *   hit with its material colour (base colour times base-colour texture; alpha-tested texels let rays through), the
 *   scene's directional, point, spot and rect lights (shadowed) and the probes' own previous irradiance, so bounces
 *   accumulate (temporal `hysteresis`). On WebGPU the tracing and probe blending run as compute kernels and the
 *   probe atlas never leaves the GPU; on WebGL2 (and on WebGPU after device loss, reported as `GI_GPU_TRACER_LOST`)
 *   the CPU tracer updates probes round robin within `maxUpdateMs`. `app.diagnostics().renderer.runtime.sceneLighting`
 *   reports the backend and the per-update convergence (`ddgi.relativeChange`).
 *   Lit physical materials sample the probes in their forward lighting on WebGL2 and WebGPU alike, with
 *   visibility weighting against light leaks. Probes inside geometry switch themselves off. A renderer without the
 *   generated forward program serves the node with SSGI and reports `GI_DDGI_UNAVAILABLE` in the app warnings.
 * - `model: "ssgi"`: the screen-space GI post pass (only what is on screen bounces).
 * - `model: "auto"` (default): DDGI, with the same SSGI fallback.
 *
 * Cover the lit area with the probe grid (`origin` is the minimum-corner probe, `spacing` the distance between
 * probes); surfaces up to one spacing outside the grid fade out. `bounces` scales the SSGI fallback only;
 * DDGI's bounce count follows from its recurrence. The low quality tier traces 32 rays per probe at half the budget.
 *
 * @example
 * import { effects, scene } from "@aura3d/engine";
 *
 * const room = scene().add(effects.globalIllumination({
 *   model: "ddgi",
 *   probeGrid: { probeCount: [6, 4, 6], origin: [-2.5, 0.25, -2.5], spacing: [1, 0.9, 1] }
 * }));
 */
export function effectsGlobalIllumination(
  options: AuraGlobalIlluminationOptions = {}
): AuraGlobalIlluminationBuilder {
  const model = options.model ?? "auto";
  if (model !== "ddgi" && model !== "ssgi" && model !== "auto") {
    throw new RangeError(`effectsGlobalIllumination: unknown model "${String(model)}". Expected ddgi | ssgi | auto.`);
  }
  const bounces = Math.round(Math.min(4, Math.max(1, Number.isFinite(options.bounces) ? options.bounces! : 2)));
  const intensity = Math.min(4, Math.max(0, Number.isFinite(options.intensity) ? options.intensity! : 0.85));
  const maxUpdateMs = Math.min(16, Math.max(0.05, Number.isFinite(options.maxUpdateMs) ? options.maxUpdateMs! : 0.4));

  const probeGrid: DDGIVolumeOptions = Object.freeze({
    probeCount: options.probeGrid?.probeCount ?? ([8, 4, 8] as const),
    origin: options.probeGrid?.origin ?? ([-8, 0.5, -8] as const),
    spacing: options.probeGrid?.spacing ?? ([2, 2, 2] as const),
    ...(options.probeGrid?.irradianceOctSize !== undefined ? { irradianceOctSize: options.probeGrid.irradianceOctSize } : {}),
    ...(options.probeGrid?.visibilityOctSize !== undefined ? { visibilityOctSize: options.probeGrid.visibilityOctSize } : {}),
    ...(options.probeGrid?.hysteresis !== undefined ? { hysteresis: options.probeGrid.hysteresis } : {}),
    ...(options.probeGrid?.normalBias !== undefined ? { normalBias: options.probeGrid.normalBias } : {}),
    ...(options.probeGrid?.viewBias !== undefined ? { viewBias: options.probeGrid.viewBias } : {}),
    intensity,
    bounces,
    maxUpdateMs
  });

  const ssgiShaders = createSSGIShaderSources({
    ...options.ssgi,
    bounces,
    intensity
  });

  const ssgiPass = postEffectBuilders.shaderPass({
    name: options.name ?? `gi-ssgi:${model}`,
    order: options.order ?? "before-tonemap",
    glsl: ssgiShaders.customPass.glsl,
    wgsl: ssgiShaders.customPass.wgsl,
    uniforms: ssgiShaders.uniforms,
    inputs: ["color", "depth"]
  });

  const GI_BRIDGE_KEYS = new Set([
    "name", "mode", "radius", "intensity", "depthCutoff", "diffuseColor", "probeColor"
  ]);
  const postAuthored = Object.keys(options).filter((k) => GI_BRIDGE_KEYS.has(k));

  // "ssgi" stays the screen-space post pass. "ddgi" and "auto" are ray-traced probe GI in the forward lighting on
  // WebGL2 and WebGPU; "auto" (and "ddgi" on a renderer without the generated forward program) falls back to SSGI.
  const node = {
    kind: "effect",
    effect: model === "ssgi" ? "indirect-light" : "global-illumination",
    name: options.name ?? `diffuse global illumination (${model})`,
    mode: "screen",
    intensity,
    radius: ssgiShaders.options.radius,
    depthCutoff: ssgiShaders.options.thickness,
    postAuthored,
    userData: {
      auraGlobalIllumination: {
        model,
        bounces,
        probeGrid,
        maxUpdateMs,
        intensity,
        ...(options.raysPerProbe !== undefined ? { raysPerProbe: options.raysPerProbe } : {})
      }
    }
  } as unknown as AuraEffectNode;

  return new AuraGlobalIlluminationBuilder(
    node,
    model,
    bounces,
    intensity,
    maxUpdateMs,
    probeGrid,
    ssgiPass,
    ssgiShaders
  );
}
