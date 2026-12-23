/**
 * Aura3D 6.4.2 — Package 10 Public Scene & Material Builders (`WP-11`):
 * Signature GPU Compute Particles, Audio-Reactive Driver, Energy & Combat VFX
 * (Force Field, Dissolve, Blueprint Wireframe, Volumetric Laser, Shockwave),
 * 244 Procedural Pixel VFX, NPR Stylized Looks (incl. World-Pinned Oil Impasto,
 * Far-Side Crease PixelArt3D, CRT Monitor), Optical Cinema Post (Bokeh DoF &
 * Photochemical Halation), and 1-Draw GPU Slug/MSDF 3D Typography.
 *
 * Pure, zero top-level side-effect builders importing core symbols from `@aura3d/rendering`.
 */

import type { AuraCustomPostPass, AuraPostPassOrder } from "../../contracts/post.js";
import { defineAuraCustomGeometry } from "../RootGeometry.js";
import { assertPureCustomMaterialSpec } from "../sceneMathCore.js";
import { parsePureAuraColorLinear } from "../linearColorPure.js";
import { AuraNodeBuilder } from "../nodes/builder.js";
import { postEffectBuilders } from "../nodes/effects.post.js";
import { lights } from "../nodes/lights.js";
import { primitive } from "../nodes/primitives.js";
import { text3D } from "../nodes/text3d.js";
import { registerEffectHandle } from "../../production-runtime/effects/EffectHandleRegistry.js";
import { createLiveDataTexture, flipRowsRgba8, type AuraLiveDataTexture } from "../materials/liveDataTexture.js";
import type {
  AuraAssetRef,
  AuraColor,
  AuraCustomMaterialSpec,
  AuraCustomUniformSpec,
  AuraEffectNode,
  AuraGroupNode,
  AuraMaterialSpec,
  AuraPrimitiveNode,
  AuraSceneNode,
  AuraTextureRef,
  AuraVec3
} from "../nodes/types.js";
import {
  AudioReactiveAnalyzer,
  BokehDofPass,
  buildGpuTextLayout,
  buildNprLookUniforms,
  createBlueprintWireframeSpec,
  createBokehDofPass,
  createCrtMonitorPass,
  createDissolveMaterialSpec,
  createHalationPass,
  createPixelArt3DPass,
  ForceFieldEffect,
  getNprLookPreset,
  getPixelVfxPreset,
  GpuComputeParticleSystem,
  HalationPass,
  renderPixelVfxFlipbook,
  renderPixelVfxFrame,
  ShockwaveEffect,
  VolumetricLaserEffect,
  type AudioBandName,
  type AudioBeatEvent,
  type AudioReactiveFrame,
  type AudioReactiveAnalyzerOptions,
  type AudioReactiveAnalyzerSource,
  type AuraPixelVfxPreset,
  type BlueprintWireframeOptions,
  type BokehDofOptions,
  type CrtMonitorOptions,
  type DissolveMaterialOptions,
  type EnergyVfxMaterialShaderSpec,
  type ForceFieldHitRipple,
  type ForceFieldOptions,
  type GpuComputeParticlesOptions,
  type GpuParticleDepthCollisionOptions,
  type GpuParticlePreset,
  type GpuParticleShaderBundle,
  type GpuParticleStepStats,
  type GpuTextAlign,
  type GpuTextBackend,
  type GpuTextLayout,
  type HalationOptions,
  type NormalizedBokehDofOptions,
  type NormalizedCrtMonitorOptions,
  type NormalizedHalationOptions,
  type NormalizedPixelArt3DOptions,
  type NprCompanionMaterialShader,
  type NprLookOverrides,
  type NprLookPresetDescriptor,
  type NprLookPresetId,
  type ParticleDepthCollisionInput,
  type PixelArt3DOptions,
  type PixelVfxFlipbookSheet,
  type PixelVfxPaletteId,
  type PixelVfxPresetDescriptor,
  type PixelVfxRenderedFrame,
  type ShockwaveOptions,
  type VolumetricLaserOptions
} from "@aura3d/rendering";

export type {
  AudioBandName,
  AudioBeatEvent,
  AudioReactiveFrame,
  AudioReactiveAnalyzerOptions,
  AudioReactiveAnalyzerSource,
  AuraPixelVfxPreset,
  BlueprintWireframeOptions,
  BokehDofOptions,
  CrtMonitorOptions,
  DissolveMaterialOptions,
  ForceFieldHitRipple,
  ForceFieldOptions,
  GpuComputeParticlesOptions,
  GpuParticleDepthCollisionOptions,
  GpuParticlePreset,
  GpuTextAlign,
  GpuTextBackend,
  GpuTextLayout,
  HalationOptions,
  NormalizedBokehDofOptions,
  NormalizedCrtMonitorOptions,
  NormalizedHalationOptions,
  NormalizedPixelArt3DOptions,
  NprLookOverrides,
  NprLookPresetDescriptor,
  NprLookPresetId,
  PixelArt3DOptions,
  PixelVfxFlipbookSheet,
  PixelVfxPaletteId,
  PixelVfxPresetDescriptor,
  PixelVfxRenderedFrame,
  ShockwaveOptions,
  VolumetricLaserOptions
};

type LinearRgb3 = readonly [number, number, number];

function toLinearRgb3(color: AuraColor | LinearRgb3 | undefined, fallback: LinearRgb3): LinearRgb3 {
  if (color === undefined) return fallback;
  if (Array.isArray(color) && color.length === 3) {
    return [Number(color[0]), Number(color[1]), Number(color[2])] as const;
  }
  const rgba = parsePureAuraColorLinear(color as string);
  return [rgba[0], rgba[1], rgba[2]] as const;
}

function lowerEnergyVfxSpec(spec: EnergyVfxMaterialShaderSpec, owner: string): AuraMaterialSpec {
  const uniforms: Record<string, AuraCustomUniformSpec> = {};
  for (const [name, u] of Object.entries(spec.uniforms)) {
    uniforms[name] = {
      type: u.type,
      value: Array.isArray(u.value) ? [...u.value] : u.value
    } as AuraCustomUniformSpec;
  }
  const custom: AuraCustomMaterialSpec = {
    glsl: { vertex: spec.glsl.vertex, fragment: spec.glsl.fragment },
    wgsl: { vertex: spec.wgsl.vertex, fragment: spec.wgsl.fragment },
    uniforms,
    transparent: spec.transparent,
    depthWrite: spec.transparent ? false : spec.depthWrite,
    blending: spec.blending,
    side: spec.side
  };
  assertPureCustomMaterialSpec(custom, owner);
  return { kind: "custom", custom };
}

function lowerCompanionShader(companion: NprCompanionMaterialShader, owner: string): AuraMaterialSpec {
  const uniforms: Record<string, AuraCustomUniformSpec> = {};
  for (const [name, u] of Object.entries(companion.uniforms)) {
    uniforms[name] = {
      type: u.type,
      value: Array.isArray(u.value) ? [...u.value] : u.value
    } as AuraCustomUniformSpec;
  }
  const custom: AuraCustomMaterialSpec = {
    glsl: { vertex: companion.glsl.vertex, fragment: companion.glsl.fragment },
    wgsl: { vertex: companion.wgsl.vertex, fragment: companion.wgsl.fragment },
    uniforms,
    side: companion.side
  };
  assertPureCustomMaterialSpec(custom, owner);
  return { kind: "custom", custom };
}

/* ========================================================================= */
/* 1. effectsGpuParticles                                                    */
/* ========================================================================= */

export interface AuraGpuParticlesOptions extends GpuComputeParticlesOptions {
  readonly name?: string;
}

export class AuraGpuParticlesNodeBuilder extends AuraNodeBuilder<AuraEffectNode> {
  readonly system: GpuComputeParticleSystem;
  readonly shaders: GpuParticleShaderBundle;

  constructor(node: AuraEffectNode, system: GpuComputeParticleSystem) {
    super(node);
    this.system = system;
    this.shaders = system.getShaderBundle();
  }

  step(dt: number, depthInput?: ParticleDepthCollisionInput): GpuParticleStepStats {
    return this.system.step(dt, depthInput);
  }

  emitBurst(count: number, origin?: AuraVec3, velocityBias?: AuraVec3): number {
    return this.system.emitBurst(count, origin, velocityBias);
  }
}

/**
 * GPU compute particle node (`effects.gpuParticles`). Adding the node to a scene simulates and draws the particles
 * every frame through the engine's particle pass:
 * - WebGPU: a WGSL compute kernel advances the storage buffer on the GPU (gravity, curl noise, drag, looping respawn,
 *   colour ramp) and writes the instance buffer the particle pass draws; no CPU readback.
 * - WebGL2: the same kernel in GLSL runs through transform feedback (two ping-pong vertex buffers, rasterizer discard),
 *   and the draw reads its output buffer directly; no CPU readback.
 * Both backends simulate every requested slot (`count`, e.g. 65536). With `depthCollision` the particles bounce off
 * this frame's scene depth (the simulation runs after the opaque pass and its depth copy, before the transparent draw)
 * on both backends and on every render route. A frame rendered into a target without sampleable depth (e.g. an
 * explicit render target without a depth attachment) gets a depth-only prepass of its opaque items into an internal
 * depth texture, so the particles still bounce off the scene; `depthCollision.groundY` only applies on the CPU path, or
 * for one frame if that prepass fails on the device (`GPU_PARTICLES_DEPTH_PREPASS_FAILED`). A device with neither WebGPU
 * compute nor WebGL2 transform feedback simulates on the CPU (`GPU_PARTICLES_CPU_FALLBACK`, capped at 8192 slots with
 * `GPU_PARTICLES_CPU_CAPPED`).
 * The emitter follows the node's `position(...)` (added to `options.origin`). Do not call `step()` on a mounted node:
 * the engine steps it; `step` and `emitBurst` stay available for headless use, and `emitBurst` on a mounted node
 * shows up on the next frame.
 */
export function effectsGpuParticles(options: AuraGpuParticlesOptions = {}): AuraGpuParticlesNodeBuilder {
  const system = new GpuComputeParticleSystem(options);
  const record: Record<string, unknown> = {};
  const node = {
    kind: "effect",
    effect: "gpu-compute-particles",
    name: options.name ?? `gpu-particles-${system.config.preset}`,
    userData: {
      auraGpuParticles: Object.assign(record, {
        handleId: registerEffectHandle("gpu-particles", system, record),
        preset: system.config.preset,
        count: system.config.count,
        softDepthFade: system.config.softDepthFade,
        origin: system.config.origin
      }),
      auraVfx: "gpu-compute-particles",
      preset: system.config.preset,
      count: system.config.count,
      renderMode: system.config.renderMode,
      depthCollision: system.config.depthCollisionEnabled,
      bounce: system.config.bounce,
      friction: system.config.friction,
      softDepthFade: system.config.softDepthFade,
      curlNoise: system.config.curlNoise,
      shaders: system.getShaderBundle()
    }
  } as unknown as AuraEffectNode;
  return new AuraGpuParticlesNodeBuilder(node, system);
}

/* ========================================================================= */
/* 2. effectsAudioReactive                                                   */
/* ========================================================================= */

/**
 * Uniforms `effects.audioReactive` writes every frame into each bound material (`material.custom`) and post pass. A
 * target receives only the uniforms it declares:
 * - `audioBands` (vec4): smoothed `[sub, bass, mid, high]` band energy in 0..1;
 * - `audioLevel` (vec4): `[rms, spectralFlux, beatPulse, estimatedBpm]`; beatPulse jumps to the onset strength and decays;
 * - `audioSpectrum` (texture2d, materials only): `binCount × 1` RGBA8 texture, r = smoothed magnitude per FFT bin,
 *   g = flux, b = band id / 3, a = beat pulse.
 * Post passes declare the GLSL names `uniform vec4 audioBands; uniform vec4 audioLevel;`.
 */
export const AUDIO_REACTIVE_UNIFORMS = Object.freeze({ bands: "audioBands", level: "audioLevel", spectrum: "audioSpectrum" } as const);

/** What an audio-reactive node drives each frame. */
export interface AuraAudioReactiveBindings {
  /** Runtime node ids (`.runtime({ id })`) whose `material.custom` receives the audio uniforms via `setUniform`. */
  readonly nodes?: readonly string[];
  /** Post pass names (`effects.shaderPass({ name })`, mounted with `app.post.addPostPass`) receiving `audioBands`/`audioLevel`. */
  readonly passes?: readonly string[];
}

/** Live audio-reactive driver state the engine reads while the node is mounted. */
export interface AuraAudioReactiveDriverState {
  readonly analyzer: AudioReactiveAnalyzer;
  readonly spectrum: AuraLiveDataTexture;
  readonly bindings: { nodes: string[]; passes: string[] };
  /** Frame source: "analyser" polls the Web Audio analyser each frame; "manual" uses the last `feedPcm` frame. */
  readonly source: "analyser" | "manual";
  /** Last analysed frame (updated by `feedPcm`, `updateFromAnalyser` and the mounted driver). */
  lastFrame: AudioReactiveFrame | null;
  /** Upload the analyser's current packed spectrum into `spectrum`. */
  syncSpectrum(): void;
}

/**
 * @deprecated Renamed to `AudioReactiveAnalyzerOptions` in `@aura3d/rendering` (the bare name belongs to
 * `@aura3d/engine/game`'s `audioReactive()` follower). Kept here as an alias.
 */
export type AudioReactiveOptions = AudioReactiveAnalyzerOptions;
/** @deprecated Renamed to `AudioReactiveAnalyzerSource` in `@aura3d/rendering`. Kept here as an alias. */
export type AudioReactiveSource = AudioReactiveAnalyzerSource;

export interface AuraAudioReactiveOptions extends AudioReactiveAnalyzerOptions {
  readonly name?: string;
  /** Targets the mounted node drives (also settable later with `.bind(...)`). */
  readonly bind?: AuraAudioReactiveBindings;
}

export class AuraAudioReactiveNodeBuilder extends AuraNodeBuilder<AuraEffectNode> {
  readonly analyzer: AudioReactiveAnalyzer;
  /** Live `binCount × 1` spectrum texture (`audioSpectrum`); usable as any `texture2d` uniform or material map. */
  readonly spectrum: AuraTextureRef;
  private readonly state: AuraAudioReactiveDriverState;

  constructor(node: AuraEffectNode, analyzer: AudioReactiveAnalyzer, state: AuraAudioReactiveDriverState) {
    super(node);
    this.analyzer = analyzer;
    this.state = state;
    this.spectrum = state.spectrum;
  }

  /**
   * Drive more targets: `nodes` are runtime node ids with a `material.custom`, `passes` are post pass names. Takes
   * effect on the next frame, including for an already mounted node (bindings are shared by every copy of the node).
   */
  bind(bindings: AuraAudioReactiveBindings): this {
    for (const id of bindings.nodes ?? []) if (!this.state.bindings.nodes.includes(id)) this.state.bindings.nodes.push(id);
    for (const name of bindings.passes ?? []) if (!this.state.bindings.passes.includes(name)) this.state.bindings.passes.push(name);
    return this;
  }

  /** Analyse PCM samples (offline / game-audio sources); the mounted node publishes this frame's values. */
  feedPcm(samples: ArrayLike<number>, timestampSec?: number): AudioReactiveFrame {
    const frame = this.analyzer.feedPcm(samples, timestampSec);
    this.state.lastFrame = frame;
    this.state.syncSpectrum();
    return frame;
  }

  /** Poll the attached analyser now (the mounted node already does this every frame for analyser sources). */
  updateFromAnalyser(timestampSec?: number): AudioReactiveFrame {
    const frame = this.analyzer.updateFromAnalyser(timestampSec);
    this.state.lastFrame = frame;
    this.state.syncSpectrum();
    return frame;
  }
}

/**
 * Audio-reactive driver node (`effects.audioReactive`). The analyser extracts FFT spectrum, band energy, RMS, spectral
 * flux and beat onsets. Adding the node to a scene drives visuals: every frame it polls the Web Audio analyser
 * (`source` = AnalyserNode / media element; offline and game-audio sources use the last `feedPcm` frame) and writes
 * {@link AUDIO_REACTIVE_UNIFORMS} into every bound target (`bind` option or `.bind({ nodes, passes })`): runtime nodes
 * with `material.custom` (uniforms that material declares) and named post passes. A bound node without a custom
 * material, or a target that declares none of the uniforms, is reported once as `AUDIO_REACTIVE_TARGET_INERT`; a
 * mounted node with no bindings is reported once as `AUDIO_REACTIVE_UNBOUND` and drives nothing.
 */
export function effectsAudioReactive(options: AuraAudioReactiveOptions = {}): AuraAudioReactiveNodeBuilder {
  const analyzer = new AudioReactiveAnalyzer(options);
  const bins = analyzer.binCount;
  const spectrum = createLiveDataTexture({
    width: bins,
    height: 1,
    data: analyzer.textureDataU8,
    colorSpace: "linear",
    filter: "linear",
    label: "effects.audioReactive.spectrum"
  });
  const state: AuraAudioReactiveDriverState = {
    analyzer,
    spectrum,
    bindings: { nodes: [...(options.bind?.nodes ?? [])], passes: [...(options.bind?.passes ?? [])] },
    source: analyzer.sourceKind === "analyser" || analyzer.sourceKind === "media-element" ? "analyser" : "manual",
    lastFrame: null,
    syncSpectrum: () => spectrum.write(analyzer.textureDataU8)
  };
  const record: Record<string, unknown> = {};
  const node = {
    kind: "effect",
    effect: "audio-reactive",
    name: options.name ?? "audio-reactive-driver",
    userData: {
      auraAudioReactive: Object.assign(record, { handleId: registerEffectHandle("audio-reactive", state, record) }),
      auraVfx: "audio-reactive",
      sourceKind: analyzer.sourceKind,
      fftSize: analyzer.fftSize,
      binCount: analyzer.binCount,
      bands: analyzer.activeBands,
      beatThreshold: analyzer.beatThreshold,
      uniforms: AUDIO_REACTIVE_UNIFORMS
    }
  } as unknown as AuraEffectNode;
  return new AuraAudioReactiveNodeBuilder(node, analyzer, state);
}

/* ========================================================================= */
/* 3. materialForceField                                                     */
/* ========================================================================= */

export interface AuraForceFieldOptions extends Omit<ForceFieldOptions, "color"> {
  readonly color?: AuraColor | LinearRgb3;
}

export interface AuraForceFieldMaterialSpec extends AuraMaterialSpec {
  readonly effect: ForceFieldEffect;
  hit(worldPos: AuraVec3, strength?: number): ForceFieldHitRipple;
  update(dt: number): readonly ForceFieldHitRipple[];
}

/** Depth-intersection hex / grid / plasma force-field material with live `.hit(worldPos, strength)` ripple queue. */
export function materialForceField(options: AuraForceFieldOptions = {}): AuraForceFieldMaterialSpec {
  const { color, ...rest } = options;
  const effect = new ForceFieldEffect({
    ...rest,
    ...(color !== undefined ? { color: toLinearRgb3(color, [0.16, 0.78, 1.0]) } : {})
  });
  const baseMat = lowerEnergyVfxSpec(effect.toShaderSpec(), "materialForceField");
  const syncUniforms = (): void => {
    const target = baseMat.custom?.uniforms as Record<string, AuraCustomUniformSpec> | undefined;
    if (!target) return;
    const latest = effect.getUniforms();
    for (const [k, u] of Object.entries(latest)) {
      target[k] = {
        type: u.type,
        value: Array.isArray(u.value) ? [...u.value] : u.value
      } as AuraCustomUniformSpec;
    }
  };
  return {
    ...baseMat,
    effect,
    hit(worldPos: AuraVec3, strength = 1.0): ForceFieldHitRipple {
      const ripple = effect.hit(worldPos, strength);
      syncUniforms();
      return ripple;
    },
    update(dt: number): readonly ForceFieldHitRipple[] {
      const active = effect.update(dt);
      syncUniforms();
      return active;
    }
  };
}

/* ========================================================================= */
/* 4. materialDissolve                                                       */
/* ========================================================================= */

export interface AuraDissolveOptions extends Omit<DissolveMaterialOptions, "baseColor" | "edgeColor"> {
  readonly baseColor?: AuraColor | LinearRgb3;
  readonly edgeColor?: AuraColor | LinearRgb3;
}

/** Burn / teleport dissolve material (`"noise" | "vertical" | "sphere"`) with glowing ember rim. */
export function materialDissolve(options: AuraDissolveOptions): AuraMaterialSpec {
  const { baseColor, edgeColor, ...rest } = options;
  const spec = createDissolveMaterialSpec({
    ...rest,
    ...(baseColor !== undefined ? { baseColor: toLinearRgb3(baseColor, [0.78, 0.8, 0.84]) } : {}),
    ...(edgeColor !== undefined ? { edgeColor: toLinearRgb3(edgeColor, [1.0, 0.36, 0.06]) } : {})
  });
  return lowerEnergyVfxSpec(spec, "materialDissolve");
}

/* ========================================================================= */
/* 5. materialBlueprintWireframe                                             */
/* ========================================================================= */

export interface AuraBlueprintWireframeOptions extends Omit<BlueprintWireframeOptions, "lineColor" | "fillColor"> {
  readonly lineColor?: AuraColor | LinearRgb3;
  readonly fillColor?: AuraColor | LinearRgb3;
}

/** Anti-aliased barycentric blueprint wireframe material with optional dashed strokes & glow. */
export function materialBlueprintWireframe(options: AuraBlueprintWireframeOptions = {}): AuraMaterialSpec {
  const { lineColor, fillColor, ...rest } = options;
  const spec = createBlueprintWireframeSpec({
    ...rest,
    ...(lineColor !== undefined ? { lineColor: toLinearRgb3(lineColor, [0.22, 0.85, 1.0]) } : {}),
    ...(fillColor !== undefined ? { fillColor: toLinearRgb3(fillColor, [0.03, 0.14, 0.28]) } : {})
  });
  return lowerEnergyVfxSpec(spec, "materialBlueprintWireframe");
}

/* ========================================================================= */
/* 6. effectsLaser                                                           */
/* ========================================================================= */

export interface AuraLaserOptions extends Omit<VolumetricLaserOptions, "color" | "coreColor"> {
  readonly color?: AuraColor | LinearRgb3;
  readonly coreColor?: AuraColor | LinearRgb3;
  readonly name?: string;
}

export class AuraLaserNodeBuilder extends AuraNodeBuilder<AuraPrimitiveNode> {
  readonly laser: VolumetricLaserEffect;

  constructor(node: AuraPrimitiveNode, laser: VolumetricLaserEffect) {
    super(node);
    this.laser = laser;
  }

  setRay(from: AuraVec3, direction: AuraVec3, hitDistance?: number): void {
    this.laser.setRay(from, direction, hitDistance);
  }

  setEndpoints(from: AuraVec3, to: AuraVec3): void {
    this.laser.setEndpoints(from, to);
  }

  update(dt: number) {
    return this.laser.update(dt);
  }
}

/** Camera-facing volumetric laser beam node with live ray clamping & hit-spark endpoint. */
export function effectsLaser(options: AuraLaserOptions): AuraLaserNodeBuilder {
  const { color, coreColor, name, ...rest } = options;
  const laser = new VolumetricLaserEffect({
    ...rest,
    ...(color !== undefined ? { color: toLinearRgb3(color, [1.0, 0.14, 0.18]) } : {}),
    ...(coreColor !== undefined ? { coreColor: toLinearRgb3(coreColor, [2.0, 1.85, 1.65]) } : {})
  });
  const mat = lowerEnergyVfxSpec(laser.toShaderSpec(), "effectsLaser");
  const geo = defineAuraCustomGeometry({
    positions: laser.geometry.positions,
    normals: laser.geometry.normals,
    uvs: laser.geometry.uvs,
    indices: laser.geometry.indices
  });
  const node = primitive("custom", {
    name: name ?? "volumetric-laser",
    geometry: geo,
    material: mat,
    castShadow: false,
    receiveShadow: false,
    userData: {
      auraVfx: "volumetric-laser",
      maxRange: laser.maxRange,
      radius: laser.radius,
      hitSparks: laser.hitSparks
    }
  }).toJSON();
  return new AuraLaserNodeBuilder(node, laser);
}

/* ========================================================================= */
/* 7. effectsShockwave                                                       */
/* ========================================================================= */

export interface AuraShockwaveOptions extends Omit<ShockwaveOptions, "tint"> {
  readonly tint?: AuraColor | LinearRgb3;
  readonly name?: string;
}

export class AuraShockwaveNodeBuilder extends AuraNodeBuilder<AuraPrimitiveNode> {
  readonly shockwave: ShockwaveEffect;

  constructor(node: AuraPrimitiveNode, shockwave: ShockwaveEffect) {
    super(node);
    this.shockwave = shockwave;
  }

  trigger(origin?: AuraVec3): void {
    this.shockwave.trigger(origin);
  }

  update(dt: number): number {
    return this.shockwave.update(dt);
  }
}

/** Refractive shockwave ring node with radial chromatic dispersion & smooth expansion decay. */
export function effectsShockwave(options: AuraShockwaveOptions): AuraShockwaveNodeBuilder {
  const { tint, name, ...rest } = options;
  const shockwave = new ShockwaveEffect({
    ...rest,
    ...(tint !== undefined ? { tint: toLinearRgb3(tint, [0.75, 0.92, 1.0]) } : {})
  });
  const mat = lowerEnergyVfxSpec(shockwave.toShaderSpec(), "effectsShockwave");
  const geo = defineAuraCustomGeometry({
    positions: shockwave.geometry.positions,
    normals: shockwave.geometry.normals,
    uvs: shockwave.geometry.uvs,
    indices: shockwave.geometry.indices
  });
  const node = primitive("custom", {
    name: name ?? "shockwave-ring",
    position: shockwave.origin,
    geometry: geo,
    material: mat,
    castShadow: false,
    receiveShadow: false,
    userData: {
      auraVfx: "shockwave-ring",
      maxRadius: shockwave.maxRadius,
      distortion: shockwave.distortion,
      duration: shockwave.duration
    }
  }).toJSON();
  return new AuraShockwaveNodeBuilder(node, shockwave);
}

/* ========================================================================= */
/* 8. effectsPixelVfx                                                        */
/* ========================================================================= */

export interface AuraPixelVfxOptions {
  readonly palette?: PixelVfxPaletteId | string;
  readonly fps?: number;
  /** Integer pixel upscale of the baked sheet. */
  readonly scale?: number;
  /** Frame size in source pixels (8..256) of the baked sheet. */
  readonly size?: number;
  /** World size of the drawn sprite in metres (default 1). */
  readonly worldSize?: number;
  /** Loop the animation (default true); `false` plays once and holds hidden. */
  readonly loop?: boolean;
  readonly name?: string;
}

export class AuraPixelVfxNodeBuilder extends AuraNodeBuilder<AuraEffectNode> {
  readonly preset: PixelVfxPresetDescriptor;
  readonly flipbook: PixelVfxFlipbookSheet;
  /** Live sheet texture the node draws (nearest-sampled, sRGB). */
  readonly texture: AuraTextureRef;

  constructor(node: AuraEffectNode, preset: PixelVfxPresetDescriptor, flipbook: PixelVfxFlipbookSheet, texture: AuraTextureRef) {
    super(node);
    this.preset = preset;
    this.flipbook = flipbook;
    this.texture = texture;
  }

  renderFrame(frameIndex: number): PixelVfxRenderedFrame {
    return renderPixelVfxFrame(this.preset, frameIndex, {
      palette: this.flipbook.palette,
      size: this.preset.size
    });
  }
}

/**
 * Procedural pixel-art VFX node (`effects.pixelVfx(preset)`), zero assets, from the 244-preset catalogue. The builder
 * bakes the preset's flipbook sheet once; adding the node draws it as a camera-facing animated sprite through the
 * particle pass on WebGL2 and WebGPU: `size` (world metres, default 1) at the node position, playing at `fps` and
 * looping, sampled with nearest filtering so the pixels stay crisp. `options.size` is the sprite's world size;
 * `options.scale` the integer pixel scale of the baked sheet. `flipbook` exposes the baked sheet and `texture` the
 * live sheet texture.
 */
export function effectsPixelVfx(
  preset: AuraPixelVfxPreset | PixelVfxPresetDescriptor,
  options: AuraPixelVfxOptions = {}
): AuraPixelVfxNodeBuilder {
  const descriptor = getPixelVfxPreset(preset);
  const flipbook = renderPixelVfxFlipbook(descriptor, {
    palette: options.palette,
    fps: options.fps,
    scale: options.scale,
    size: options.size
  });
  // The sheet is in image order (row 0 = top); raw data textures put row 0 at v = 0 (bottom).
  const texture = createLiveDataTexture({
    width: flipbook.width,
    height: flipbook.height,
    data: flipRowsRgba8(flipbook.data, flipbook.width, flipbook.height),
    colorSpace: "srgb",
    filter: "nearest",
    label: `effects.pixelVfx:${descriptor.id}`
  });
  const worldSize = options.worldSize ?? 1;
  if (!Number.isFinite(worldSize) || worldSize <= 0) throw new RangeError("effectsPixelVfx: worldSize must be finite and > 0.");
  const node = {
    kind: "effect",
    effect: "pixel-vfx",
    name: options.name ?? `pixel-vfx:${descriptor.id}`,
    userData: {
      auraPixelVfx: {
        texture,
        columns: flipbook.columns,
        rows: flipbook.rows,
        frameCount: flipbook.frameCount,
        fps: flipbook.fps,
        worldSize,
        loop: options.loop !== false
      },
      auraVfx: "pixel-vfx",
      presetId: descriptor.id,
      family: descriptor.family,
      palette: flipbook.palette,
      fps: flipbook.fps,
      frameCount: flipbook.frameCount,
      columns: flipbook.columns,
      rows: flipbook.rows,
      width: flipbook.width,
      height: flipbook.height
    }
  } as unknown as AuraEffectNode;
  return new AuraPixelVfxNodeBuilder(node, descriptor, flipbook, texture);
}

/* ========================================================================= */
/* 9. looksNprPreset                                                         */
/* ========================================================================= */

export interface AuraNprPresetOptions extends NprLookOverrides {
  readonly name?: string;
  readonly order?: AuraPostPassOrder;
  readonly enabled?: boolean;
}

export class AuraNprLookBuilder extends AuraNodeBuilder<AuraGroupNode> {
  readonly presetId: NprLookPresetId;
  readonly preset: NprLookPresetDescriptor;
  readonly postPass: AuraCustomPostPass;
  readonly companionMaterial?: AuraMaterialSpec;

  constructor(
    node: AuraGroupNode,
    preset: NprLookPresetDescriptor,
    postPass: AuraCustomPostPass,
    companionMaterial?: AuraMaterialSpec
  ) {
    super(node);
    this.presetId = preset.id;
    this.preset = preset;
    this.postPass = postPass;
    this.companionMaterial = companionMaterial;
  }
}

/** One-line NPR look builder (`moebius-ink`, `engraving-hatch`, `comic-halftone`, `sumi-e-wash`, `anime-cel`, `oil-impasto-strokes`, `ps1-retro`). */
export function looksNprPreset(
  presetId: NprLookPresetId,
  overrides: AuraNprPresetOptions = {}
): AuraNprLookBuilder {
  const preset = getNprLookPreset(presetId);
  const bundle = preset.shaderBundle;
  const uniforms = buildNprLookUniforms(presetId, overrides);
  const postPass = postEffectBuilders.shaderPass({
    name: overrides.name ?? `aura-npr:${presetId}`,
    order: overrides.order ?? bundle.order,
    glsl: bundle.fragmentBodyGlsl,
    wgsl: bundle.wgsl,
    uniforms,
    inputs: bundle.inputs,
    ...(overrides.enabled !== undefined ? { enabled: overrides.enabled } : {})
  });
  const companionMaterial = preset.companionMaterial
    ? lowerCompanionShader(preset.companionMaterial, `looksNprPreset(${presetId})`)
    : undefined;

  const children: AuraSceneNode[] = [
    lights.directional({
      name: `${presetId} key light`,
      color: preset.keyColor,
      intensity: preset.keyIntensity,
      position: [12, 18, 10],
      castShadow: true
    }).toJSON(),
    postEffectBuilders.colorGrade({
      name: `${presetId} tonal grade`,
      contrast: preset.grade.contrast,
      saturation: preset.grade.saturation,
      temperature: preset.grade.temperature
    }).toJSON()
  ];

  const groupNode: AuraGroupNode = {
    kind: "group",
    name: overrides.name ?? `aura-look-npr:${presetId}`,
    children,
    userData: {
      auraNprLook: {
        presetId,
        label: preset.label,
        worldPinned: preset.worldPinned,
        background: preset.background,
        fogColor: preset.fogColor,
        fogDensity: preset.fogDensity,
        postPass,
        ...(companionMaterial ? { companionMaterial } : {})
      }
    }
  };
  return new AuraNprLookBuilder(groupNode, preset, postPass, companionMaterial);
}

/* ========================================================================= */
/* 10. looksPixelArt3D                                                       */
/* ========================================================================= */

export interface AuraPixelArt3DOptions extends Omit<PixelArt3DOptions, "outlineColor"> {
  readonly outlineColor?: AuraColor | LinearRgb3;
  readonly name?: string;
  readonly order?: AuraPostPassOrder;
  readonly enabled?: boolean;
}

export interface AuraPixelArt3DPass extends AuraCustomPostPass {
  readonly pixelArtOptions: NormalizedPixelArt3DOptions;
  readonly unlinedLayer: string | undefined;
}

/** Crisp 3D pixel-art post pass with virtual pixel height, palette quantization, far-side crease outlines & unlinedLayer support. */
export function looksPixelArt3D(options: AuraPixelArt3DOptions = {}): AuraPixelArt3DPass {
  const { outlineColor, name, order, enabled, ...rest } = options;
  const pass = createPixelArt3DPass({
    ...rest,
    ...(outlineColor !== undefined ? { outlineColor: toLinearRgb3(outlineColor, [0.06, 0.05, 0.09]) } : {})
  });
  const base = postEffectBuilders.shaderPass({
    name: name ?? "pixel-art-3d",
    order: order ?? pass.order,
    glsl: pass.fragmentBodyGlsl,
    wgsl: pass.wgsl,
    uniforms: pass.uniforms,
    inputs: pass.inputs,
    ...(enabled !== undefined ? { enabled } : {})
  });
  return {
    ...base,
    pixelArtOptions: pass.options,
    unlinedLayer: pass.options.unlinedLayer
  };
}

/* ========================================================================= */
/* 11. effectsCrtMonitor                                                     */
/* ========================================================================= */

export interface AuraCrtMonitorOptions extends CrtMonitorOptions {
  readonly name?: string;
  readonly order?: AuraPostPassOrder;
  readonly enabled?: boolean;
}

export interface AuraCrtMonitorPass extends AuraCustomPostPass {
  readonly crtOptions: NormalizedCrtMonitorOptions;
}

/** Electron-beam CRT monitor post pass with barrel curvature, scanlines, grille/slot/shadow phosphor mask & VHS chroma bleed. */
export function effectsCrtMonitor(options: AuraCrtMonitorOptions = {}): AuraCrtMonitorPass {
  const { name, order, enabled, ...rest } = options;
  const pass = createCrtMonitorPass(rest);
  const base = postEffectBuilders.shaderPass({
    name: name ?? "crt-monitor",
    order: order ?? pass.order,
    glsl: pass.fragmentBodyGlsl,
    wgsl: pass.wgsl,
    uniforms: pass.uniforms,
    inputs: pass.inputs,
    ...(enabled !== undefined ? { enabled } : {})
  });
  return {
    ...base,
    crtOptions: pass.options
  };
}

/* ========================================================================= */
/* 12. effectsBokehDof                                                       */
/* ========================================================================= */

export interface AuraBokehDofOptions extends BokehDofOptions {
  readonly name?: string;
  readonly order?: AuraPostPassOrder;
  readonly enabled?: boolean;
}

export interface AuraBokehDofPass extends AuraCustomPostPass {
  readonly controller: BokehDofPass;
  readonly bokehOptions: NormalizedBokehDofOptions;
  evaluateCoC(depthMeters: number): number;
}

/** Physical polygonal / anamorphic bokeh depth-of-field post pass with tiled CoC, median firefly filter & chromatic dispersion. */
export function effectsBokehDof(options: AuraBokehDofOptions): AuraBokehDofPass {
  const { name, order, enabled, ...rest } = options;
  const controller = createBokehDofPass(rest);
  const base = postEffectBuilders.shaderPass({
    name: name ?? "bokeh-dof",
    order: order ?? controller.order,
    glsl: controller.fragmentBodyGlsl,
    wgsl: controller.wgsl,
    uniforms: controller.uniforms,
    inputs: controller.inputs,
    ...(enabled !== undefined ? { enabled } : {})
  });
  return {
    ...base,
    controller,
    bokehOptions: controller.options,
    evaluateCoC: (depthMeters: number) => controller.evaluateCoC(depthMeters)
  };
}

/* ========================================================================= */
/* 13. effectsHalation                                                       */
/* ========================================================================= */

export interface AuraHalationOptions extends Omit<HalationOptions, "tint"> {
  readonly tint?: AuraColor | LinearRgb3;
  readonly name?: string;
  readonly order?: AuraPostPassOrder;
  readonly enabled?: boolean;
}

export interface AuraHalationPass extends AuraCustomPostPass {
  readonly controller: HalationPass;
  readonly halationOptions: NormalizedHalationOptions;
  evaluateHalationEmission(rgb: LinearRgb3): LinearRgb3;
}

/** Photochemical red-emulsion film halation post pass. */
export function effectsHalation(options: AuraHalationOptions = {}): AuraHalationPass {
  const { tint, name, order, enabled, ...rest } = options;
  const controller = createHalationPass({
    ...rest,
    ...(tint !== undefined ? { tint: toLinearRgb3(tint, [1.0, 0.24, 0.08]) } : {})
  });
  const base = postEffectBuilders.shaderPass({
    name: name ?? "film-halation",
    order: order ?? controller.order,
    glsl: controller.fragmentBodyGlsl,
    wgsl: controller.wgsl,
    uniforms: controller.uniforms,
    inputs: controller.inputs,
    ...(enabled !== undefined ? { enabled } : {})
  });
  return {
    ...base,
    controller,
    halationOptions: controller.options,
    evaluateHalationEmission: (rgb: LinearRgb3) => controller.evaluateHalationEmission(rgb)
  };
}

/* ========================================================================= */
/* 14. textGpu                                                               */
/* ========================================================================= */

export interface AuraTextGpuOptions {
  readonly content: string;
  readonly backend?: GpuTextBackend;
  readonly font?: AuraAssetRef | string;
  readonly tabular?: boolean;
  readonly size?: number;
  readonly color?: AuraColor | LinearRgb3;
  readonly outlineColor?: AuraColor | LinearRgb3;
  readonly outlineWidth?: number;
  readonly letterSpacing?: number;
  readonly lineHeight?: number;
  readonly maxWidth?: number;
  readonly align?: GpuTextAlign;
  readonly name?: string;
  readonly position?: AuraVec3;
}

export class AuraGpuTextNodeBuilder extends AuraNodeBuilder<AuraPrimitiveNode> {
  readonly layout: GpuTextLayout;
  readonly drawCalls = 1 as const;
  private readonly baseOptions: AuraTextGpuOptions;

  constructor(node: AuraPrimitiveNode, layout: GpuTextLayout, baseOptions: AuraTextGpuOptions) {
    super(node);
    this.layout = layout;
    this.baseOptions = baseOptions;
  }

  /** Re-lays out new string content using identical styling, backend & tabular settings. */
  reshape(nextContent: string): GpuTextLayout {
    const fontName =
      typeof this.baseOptions.font === "string"
        ? this.baseOptions.font
        : this.baseOptions.font?.id ?? "aura-sans-slug";
    return buildGpuTextLayout({
      content: nextContent,
      backend: this.baseOptions.backend,
      font: fontName,
      tabular: this.baseOptions.tabular,
      size: this.baseOptions.size,
      color: this.baseOptions.color ? toLinearRgb3(this.baseOptions.color, [1, 1, 1]) : undefined,
      outlineColor: this.baseOptions.outlineColor ? toLinearRgb3(this.baseOptions.outlineColor, [0, 0, 0]) : undefined,
      outlineWidth: this.baseOptions.outlineWidth,
      letterSpacing: this.baseOptions.letterSpacing,
      lineHeight: this.baseOptions.lineHeight,
      maxWidth: this.baseOptions.maxWidth,
      align: this.baseOptions.align
    });
  }
}

/** 1-draw-call analytic Slug / MSDF / SDF 3D GPU typography node with tabular counter spacing. */
export function textGpu(options: AuraTextGpuOptions): AuraGpuTextNodeBuilder {
  const fontName =
    typeof options.font === "string"
      ? options.font
      : options.font?.id ?? "aura-sans-slug";
  const colorRgb = toLinearRgb3(options.color, [1, 1, 1]);
  const outlineRgb = toLinearRgb3(options.outlineColor, [0, 0, 0]);
  const layout = buildGpuTextLayout({
    content: options.content,
    backend: options.backend,
    font: fontName,
    tabular: options.tabular,
    size: options.size,
    color: colorRgb,
    outlineColor: outlineRgb,
    outlineWidth: options.outlineWidth,
    letterSpacing: options.letterSpacing,
    lineHeight: options.lineHeight,
    maxWidth: options.maxWidth,
    align: options.align
  });

  // Mount a 1-draw shared-atlas SDF primitive node (100% valid on WebGPU Dawn + WebGL2 with zero unbound @location(3)/@group(1) slots)
  // while exposing the full Slug/MSDF/SDF layout, curve buffers, tabular metrics, and reshape() on the returned builder.
  const normalizedContent = options.content.replace(/\r?\n/g, "  ").trim().slice(0, 64);
  const isBlank = normalizedContent.length === 0;
  const renderText = isBlank ? "." : normalizedContent;
  const colorHex = typeof options.color === "string" || typeof options.color === "number" ? options.color : "#ffffff";
  const sdfBuilt = text3D(renderText, {
    name: options.name ?? `text-gpu-${layout.backend}`,
    position: options.position,
    backend: "sdf",
    sdfGlyphAtlas: "shared",
    size: options.size ?? 1,
    ...(options.letterSpacing === undefined ? {} : { letterSpacing: options.letterSpacing }),
    ...(options.outlineWidth && options.outlineWidth > 0
      ? { sdfStyle: { outlineWidthEm: Math.max(0, Math.min(0.25, options.outlineWidth)) } }
      : {}),
    material: {
      color: colorHex,
      emissive: colorHex,
      emissiveIntensity: 0.72,
      roughness: 0.35,
      ...(isBlank ? { opacity: 0 } : {})
    },
    castShadow: false,
    receiveShadow: false
  }).toJSON();

  const node: AuraPrimitiveNode = {
    ...sdfBuilt,
    userData: {
      ...(sdfBuilt.userData ?? {}),
      auraTextGpu: {
        backend: layout.backend,
        font: layout.font,
        content: layout.content,
        tabular: layout.tabular,
        drawCalls: layout.drawCalls,
        quadCount: layout.quadCount,
        totalCurves: layout.totalCurves,
        width: layout.width,
        height: layout.height,
        lineCount: layout.lineCount
      }
    }
  };

  return new AuraGpuTextNodeBuilder(node, layout, options);
}
