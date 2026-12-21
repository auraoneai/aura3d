/**
 * C-10 — lighting model and lights API (engine side, CONTRACTS.md). Provider: PRD 02.
 * Flag: A3D_QR_LIGHTING. AuraLightType gains "hemisphere" in PR 0a (index.ts:1542).
 */

import type { AuraNodeBuilder } from "../agent-api/nodes/builder.js";
import type { AuraColor, AuraVec3, AuraLightNode, AuraAssetRef } from "../agent-api/nodes/types.js";
import type { AuraQualityTier } from "@aura3d/rendering/contracts";
import type { IESProfile } from "@aura3d/assets";
import type { NativeBakedLightmapRenderData, NativeLightProbeGrid, ProbeOutsidePolicy, VoxelIndirectLighting, VoxelSceneSource } from "@aura3d/rendering/lighting";

/**
 * A parsed Type-C distribution. Its candelas replace the punctual light's
 * scalar candela value; `scale` applies a linear dimmer. The local forward
 * axis points from the light toward `target`, 0 degrees is along that axis,
 * and `rotation` turns the profile around it in radians.
 */
export interface AuraPhotometricProfile {
  readonly profile: IESProfile;
  readonly scale?: number;
  readonly rotation?: number;
}

/** Spot-light projection sampled in local light space and multiplied by shadow visibility. */
export interface AuraProjectedLightImage {
  readonly texture: AuraAssetRef<"texture">;
  /** UV offset, default [0, 0]. */
  readonly offset?: readonly [number, number];
  /** UV scale, default [1, 1]. */
  readonly scale?: readonly [number, number];
  /** UV rotation around the image center, in radians. */
  readonly rotation?: number;
}

/** Explicit capacity and fallback choice for the local-light clustering path. */
export interface AuraClusteredLightingOptions {
  readonly enabled?: boolean;
  readonly maxLights?: number;
  readonly maxLightsPerCluster?: number;
  readonly depthSlices?: number;
  readonly dynamic?: boolean;
  readonly fallback?: "forward" | "error";
}

export type AuraLightingModel = "physical" | "legacy-3.0";
export interface AuraLightingOptions { readonly model?: AuraLightingModel; readonly autoSunShadow?: boolean; readonly quality?: AuraQualityTier | "auto"; readonly maxShadowedLights?: number; readonly clustered?: AuraClusteredLightingOptions;
  /**
   * `false` renders the shadow maps once and keeps them, the counterpart of three.js
   * `renderer.shadowMap.autoUpdate = false`: later frames draw no shadow caster until
   * `app.lighting?.requestShadowUpdate?.()` is called. Use it for a scene whose casters do not move. Moving a shadow light
   * redraws the maps by itself (they would be wrong for the light's new position); moving a caster does not. A sun
   * without a `shadow.fit` box follows the camera, so its maps are also redrawn whenever the camera moves; give the sun
   * a `fit` box to keep them while the camera orbits. Default `true` (automatically update changed local shadows). Change it later with
   * `app.lighting.setShadowAutoUpdate`.
   *
   * @example
   * import { createAuraApp, lights, primitives, scene } from "@aura3d/engine";
   *
   * const canvas = document.querySelector("canvas")!;
   * const level = scene()
   *   .add(lights.directional({ position: [4, 8, 2], shadow: { fit: { center: [0, 0, 0], extent: 10 } } }))
   *   .add(primitives.plane({ size: [20, 1, 20] }))
   *   .add(primitives.box({ size: 1, castShadow: true }).position(0, 0.5, 0).runtime({ id: "door" }));
   * const app = createAuraApp(canvas, { lighting: { shadowAutoUpdate: false }, scene: level });
   * app.nodes.require("door").setPosition?.(2, 0.5, 0); // the door's shadow stays where it was
   * app.lighting?.requestShadowUpdate?.();               // the next frame redraws the shadow maps once
   */
  readonly shadowAutoUpdate?: boolean;
}
// AuraCreateAppOptions.lighting?: AuraLightingOptions    (PR 0a)
export interface AuraShadowOptions {
  readonly intensity?: number;
  readonly mapSize?: 512 | 1024 | 2048 | 4096;
  /** Signed offset subtracted from receiver depth. For a three.js depth bias, invert its sign. */
  readonly bias?: number;
  /** Offset along the receiver normal. Defaults to texel units for compatibility. */
  readonly normalBias?: number;
  readonly normalBiasUnits?: "texel" | "world";
  /**
   * Receiver filter for directional and local shadows. Default: the quality tier's filter (`low` hard, `medium` and up a soft PCF
   * kernel). An explicit value wins over the tier: `"hard"` is one depth tap (a hard edge, like `softness: 0`),
   * `"pcf"` uses a fixed kernel scaled by `softness`. PCSS enables contact hardening on PBR sun receivers.
   * Local PCSS falls back to PCF. Local lights without a filter or softness retain bilinear comparison.
   */
  readonly filter?: "hard" | "pcf" | "pcss" | "vsm";
  /** VSM only. Odd Gaussian tap count per axis in [1,31], default 7. The two passes filter nearest caster
   * depths for directional and spot lights. Point lights must explicitly choose a different filter. */
  readonly blurSamples?: number;
  /** Minimum variance in normalized depth squared [1e-8,1]. Default 0.00002 for spots; one shadow texel of depth for the sun. */
  readonly varianceFloor?: number;
  /** Suppress light leakage by remapping the one-sided probability bound from this threshold to 1. Default 0.2, range [0,0.99]. */
  readonly lightBleedReduction?: number;
  /**
   * Penumbra width in shadow-map texels: the reach of the PCF kernel around each receiver, the
   * counterpart of three.js `light.shadow.radius`. Default 1 (the 3 x 3 kernel one texel apart every release before 5.7.0
   * drew, so unset leaves pixels unchanged). `0` is a hard edge; values above 1 widen the penumbra (2 and 4 are good soft
   * values; the kernel clamps at 8). Applies to every receiver the sun's map reaches: PBR materials, `material.shadow`
   * catchers and custom `a3d_shadow` shaders, on WebGL2 and WebGPU. Ignored by `filter: "hard"`. Finite and >= 0.
   * Width on screen also scales with texel size: a smaller `mapSize` or larger `maxDistance` softens the same value.
   */
  readonly softness?: number;
  /**
   * Angular diameter of a PCSS sun in radians. Defaults to 0.05.
   */
  readonly lightSize?: number;
  /** PCF grid is 3x3 for economy and balanced, 5x5 for quality. Sun PCSS costs 8+16, 8+12 and 16+32 taps respectively. */
  readonly filterQuality?: "economy" | "balanced" | "quality";
}
export interface AuraDirectionalShadowOptions extends AuraShadowOptions { readonly cascades?: 1 | 2 | 3 | 4 | "auto"; readonly maxDistance?: number; readonly splitLambda?: number; readonly blend?: number;
  /**
   * Shadow box of the sun. `"camera"` (the default) fits cascades to the camera frustum, so the world size of a shadow-map
   * texel, and with it a texel-measured `normalBias` and `softness`, changes with framing and canvas size. A box draws one
   * cascade over a fixed light-space box, the counterpart of a three.js directional `shadow.camera`: `center` is a world
   * point, `extent` the half side across the light (a number for a square box, or `[halfWidth, halfHeight]`; three.js
   * `left: -8, right: 8, top: 6, bottom: -6` is `extent: [8, 6]`), and `depth` the full length along the light, centred on
   * `center` (unset: the box plus every caster over it). Texel world size is `2 * max(extent) / mapSize`, whatever the
   * camera does. Receivers outside the box are unshadowed; `cascades` is ignored with a box. Invalid values throw
   * `SHADOW_FIT_INVALID`.
   */
  readonly fit?: "camera" | { readonly center: AuraVec3; readonly extent: number | readonly [number, number]; readonly depth?: number };
  /**
   * `true` turns the sun's shadow into a contact-hardening soft shadow (PCSS): each receiver searches the shadow map
   * for the occluders around it and widens the penumbra with their distance, so a shadow is sharp where the caster
   * touches the receiver and soft far from it. `lightSize` is then the light's angular diameter in radians: the
   * penumbra is `lightSize` world units wide per world unit between the occluder and the receiver (default 0.05; the
   * real sun is 0.0093). `softness` is the radius at the contact point in shadow-map texels (default 1), and the
   * radius is capped at 32 texels, so a small `mapSize` or a large shadow box allows a wider penumbra. Costs 48
   * shadow-map taps per shadowed pixel (16 for the search, 32 for the filter) where the default kernel takes 9, and
   * no extra draw. Read by `material.pbr` receivers and its presets, on WebGL2 and WebGPU; other receivers (classic
   * and custom-shader materials, the `material.shadow` catcher) keep the fixed kernel. Ignored with `filter: "hard"`.
   * Since 6.1, filter "pcss" enables this unless explicitly disabled. Zero softness forces a hard edge.
   *
   * @example
   * import { lights } from "@aura3d/engine";
   *
   * const sun = lights.directional({
   *   position: [-6, 6, 0],
   *   target: [0, 0, 0],
   *   shadow: { contactHardening: true, lightSize: 0.1, fit: { center: [0, 0, 0], extent: 8 } }
   * });
   */
  readonly contactHardening?: boolean;
  /** PCSS search and penumbra cap, 0.5 to 32 shadow-map texels. */
  readonly maxRadiusTexels?: number;
}
/**
 * Shadow options of a spot or point light. On an app created with `lighting: { maxShadowedLights }` every shadowed
 * spot and point light gets its own block of the local shadow atlas (a point light's six cube faces share one block),
 * so up to six of them cast at once, and `mapSize` and `camera` below are read per light: `mapSize` is the edge of a
 * spot's map or of one cube face (default 512), the counterpart of three.js `light.shadow.mapSize`. A light that sets
 * `camera` or `mapSize` gets its own block, `mapSize` and camera without the app option too. Otherwise the quality tier caps the
 * local casters, they share 256 px tiles and one point light fills the atlas, as before.
 *
 * @example
 * import { createAuraApp, lights, primitives, scene } from "@aura3d/engine";
 *
 * const canvas = document.querySelector("canvas")!;
 * const app = createAuraApp(canvas, {
 *   lighting: { maxShadowedLights: 4 },
 *   scene: scene()
 *     .add(lights.point({ position: [-3, 3, 0], distance: 20, shadow: { mapSize: 1024, camera: { near: 0.1, far: 20 } } }))
 *     .add(lights.point({ position: [3, 3, 0], distance: 20, shadow: true }))
 *     .add(primitives.plane({ size: [16, 1, 16] }))
 *     .add(primitives.box({ size: [0.6, 2, 0.6], castShadow: true }).position(0, 1, 0))
 * });
 */
export interface AuraLocalShadowOptions extends Omit<AuraShadowOptions, "mapSize"> {
  readonly filterQuality?: "economy" | "quality";
  /** Dimensions of a spot tile or one cube face. Cube faces use the smaller dimension. */
  readonly mapSize?: number | readonly [number, number];
  /**
   * The light's shadow camera planes in world units, the counterpart of three.js `light.shadow.camera.near` and
   * `.far`. Default: `far` is the light's `distance` (500 when it is 0, an unbounded light) and `near` is
   * `clamp(far * 0.005, 0.01, 0.5)`. Casters beyond `far` are not drawn into this light's map. `focus` (spot lights,
   * three.js `light.shadow.focus`, 0 to 1, default 1) is the shadow camera's field of view as a fraction of the light
   * cone: a smaller value spends the map on the centre of the cone and leaves its rim unshadowed. Setting `camera`
   * (even `{}`) gives this light its own block of the shadow atlas, sized by its `mapSize`.
   *
   * @example
   * import { lights } from "@aura3d/engine";
   *
   * const lamp = lights.spot({ position: [0, 6, 0], target: [0, 0, 0], shadow: { camera: { near: 0.5, far: 12, focus: 0.8 } } });
   */
  readonly camera?: { readonly near?: number; readonly far?: number; readonly focus?: number };
}
export interface AuraLightsApiAdditions {
  hemisphere(o?: { name?: string; skyColor?: AuraColor; groundColor?: AuraColor; intensity?: number; position?: AuraVec3 }): AuraNodeBuilder<AuraLightNode>;
  // point/spot gain: distance?: number (0 = infinite), decay?: number (default 2), power?: number (lumens), shadow?: boolean | AuraLocalShadowOptions
  // directional gains: shadow?: boolean | AuraDirectionalShadowOptions
}
export interface AuraLightingDiagnostics {
  readonly environment: { readonly transition?: {
    readonly phase: string;
    readonly blend: number;
    readonly active?: { readonly id: string; readonly readiness: "pending" | "ready" | "fallback" };
    readonly requestedId?: string;
    readonly reflectionId?: string;
    readonly failedId?: string;
    readonly error?: "HDRI_SWAP_FAILED";
  }; readonly source: string; readonly faceSize: number; readonly mipCount: number; readonly format: string; readonly shBound: boolean; readonly backgroundDrawn: boolean; readonly pmremGpuMs: number | null };
  /** Sun row: `cascadeCount` fitted this frame and `skippedCascades` (indices allocated but not redrawn, PRD-2 WP-7). */
  readonly shadows: readonly { readonly light: string; readonly filter: string;
    /** Local submissions in +X, -X, +Y, -Y, +Z, -Z order, or one entry for a spot. */
    readonly faceDrawCounts?: readonly number[];
    /** True when a local light retained its depth tiles without clearing or submitting them. */
    readonly reused?: boolean;
    readonly filterVersion?: "6.1";
    /** Maximum depth comparisons per lookup, including any blocker search. */
    readonly taps?: number;
    readonly radius?: number;
    readonly maxRadius?: number;
    readonly blockerTaps?: number;
    readonly lightSize?: number;
    readonly fallbackTaps?: number;
    readonly fallbackReceivers?: readonly string[];
    readonly fallback?: string;
    readonly camera?: { readonly near?: number; readonly far?: number; readonly fov?: number; readonly width: number; readonly height: number; readonly clamped?: boolean };
    readonly receiver?: { readonly intensity: number; readonly bias?: number; readonly normalBias: number; readonly normalBiasUnits: "world" | "texel" };
    readonly requestedCascadeCount?: number;
    readonly resolvedCascadeCount?: number;
    readonly cascadeReductionReason?: string;
    readonly cascadeFrame?: import("@aura3d/rendering").Prd02ShadowDiagnostics["shadows"][number]["cascadeFrame"];
    readonly casterVariants: readonly string[]; readonly sampled: boolean; readonly cascadeCount?: number; readonly skippedCascades?: readonly number[] }[];
  readonly droppedFeatures: readonly string[];
  readonly contactShadows: { readonly passExecuted: boolean };
  readonly programCompileCount: number;
  readonly readPixelsCalls: number;
  /** GU47 E-B: visible authored punctual lights (directional, point, spot, rect/softbox) this app submitted on its last frame. */
  readonly punctualLights: number;
  /**
   * GU47 E-B: visible local (spot/point/rect) lights holding a shadow caster slot on the last frame, at most `shadows.atlas` maxLocalLights or the quality
   * tier's `localShadowLights` (low 1 on a 128 px tile, medium 1, high 2, ultra 4; a scene whose only shadow request is one local light
   * keeps that caster on every tier). The sun is not counted. When the PRD-02 shadow pass renders local tiles, each
   * caster also has a `local-<i>` row in `shadows`.
   */
  readonly localShadowLights: number;
  /** Local shadow GPU time in milliseconds when measured by a timer query. */
  readonly localShadowGpuMs?: number;
  /**
   * Shadow map update counters of the renderer since it first drew shadows: `autoUpdate` is the mode of the last
   * shadowed frame, `renders` the frames that drew the shadow maps and `reuses` the frames that kept the maps of an
   * earlier frame and drew no caster, including automatic local reuse. Absent before the first shadowed frame.
   *
   * @example
   * import { createAuraApp, scene } from "@aura3d/engine";
   *
   * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });
   * const { renders, reuses } = app.lighting?.diagnostics().shadowUpdates ?? { renders: 0, reuses: 0 };
   * console.log(`shadow maps drawn ${renders} times, reused ${reuses} times`);
   */
  readonly shadowUpdates?: { readonly autoUpdate: boolean; readonly renders: number; readonly reuses: number };
}
/** GU47 E-B: options of `app.lighting.setEnvironment`. */
export interface AuraEnvironmentSwapOptions {
  /**
   * Scale on the environment term (image-based diffuse + specular) once the new environment is bound; the same
   * value `setEnvironmentIntensity` takes (finite, >= 0). Default: the current scale.
   */
  readonly intensity?: number;
  /** Draw the new environment as the background. Default: what the current environment does (false when none). */
  readonly background?: boolean;
  /** Yaw of the new environment in degrees; same as calling `setEnvironmentRotation` with the radians. */
  readonly rotationDeg?: number;
  readonly reflectionTexture?: AuraAssetRef<"texture">;
  /** Blend linear radiance after preload (default), or deliberately fade through black. */
  readonly crossfadeMode?: "radiance" | "through-black";
  /** Duration in seconds, excluding preload. */
  readonly crossfadeSeconds?: number;
}
/** A runtime-only indirect-light source; neither resource is serialized into the scene. */
export type AuraAdvancedIndirectSource =
  | { readonly kind: "probe-grid"; readonly grid: NativeLightProbeGrid }
  | { readonly kind: "voxel"; readonly volume: VoxelIndirectLighting;
      /** Collect this scene before each rendered frame. Omit to manage voxel contents manually. */
      readonly scene?: VoxelSceneSource };

export interface AuraProbeGridAttachmentOptions {
  readonly intensity?: number;
  /** `null` leaves the existing environment outside the grid. */
  readonly outside?: ProbeOutsidePolicy;
}

export interface AuraVoxelAttachmentOptions {
  readonly intensity?: number;
  /** Maximum trace distance in world units, up to four volume diagonals. */
  readonly maxDistance?: number;
}

export type AuraAdvancedIndirectOptions = AuraProbeGridAttachmentOptions | AuraVoxelAttachmentOptions;

export interface AuraLightmapAttachmentOptions {
  /**
   * `replace-diffuse` replaces dynamic diffuse lighting where the bake has
   * coverage, while preserving dynamic specular; `add-indirect` adds an
   * indirect-only bake. Choose explicitly to avoid double-counting light.
   */
  readonly composition: "replace-diffuse" | "add-indirect";
  readonly intensity?: number;
}

/** The requested advanced-lighting renderer path is not available for this app. */
export class AuraAdvancedLightingUnavailableError extends Error {
  readonly code = "ADVANCED_LIGHTING_RENDER_PATH_UNAVAILABLE";

  constructor() {
    super("Advanced lighting requires a ready renderer with a compatible lighting consumer.");
    this.name = "AuraAdvancedLightingUnavailableError";
  }
}

export interface AuraLightingRuntime {
  updateProbe(name: string): Promise<void>;
  rebakeIrradiance(name?: string): Promise<void>;
  /** Absolute yaw or [pitch, yaw, roll] in radians applied to diffuse and specular probe lookups. */
  setEnvironmentRotation(radians: import("@aura3d/scene").EnvironmentRotation): void;
  setEnvironmentIntensity(value: number): void;
  /** Preload an environment by typed texture or { url, reflectionUrl? } and optionally blend its radiance. */
  setEnvironment(texture: import("../agent-api/nodes/hdriSource.js").RuntimeHdriSource, opts?: AuraEnvironmentSwapOptions): void;
  /**
   * Attach one caller-owned probe grid or voxel volume to the current scene.
   * Replacing it invalidates its old detach handle. Attachment requires a
   * ready renderer that supports the selected source and its material path.
   * The generated physical forward path accepts one diffuse source per draw;
   * it rejects incompatible materials, attached lightmaps and overlapping
   * PRD02 irradiance volumes. The source remains owned by the caller.
   */
  attachIndirect(source: Extract<AuraAdvancedIndirectSource, { kind: "probe-grid" }>, options?: AuraProbeGridAttachmentOptions): () => void;
  attachIndirect(source: Extract<AuraAdvancedIndirectSource, { kind: "voxel" }>, options?: AuraVoxelAttachmentOptions): () => void;
  attachIndirect(source: AuraAdvancedIndirectSource, options?: AuraAdvancedIndirectOptions): () => void;
  /**
   * Attach a caller-owned completed lightmap to a named scene mesh. Supported
   * UV channels and material paths are validated by the active renderer; the
   * name must identify exactly one node that emits one draw item. The caller
   * must use the geometry and UV atlas that were used for the bake. The current
   * renderer rejects bakes containing authored ambient or direct lights for
   * either composition, and rejects concurrent global indirect sources.
   * Both lightmap and indirect attachments are cleared by `setScene`; callers
   * reattach them after loading or replacing a scene.
   */
  attachLightmap(nodeName: string, lightmap: NativeBakedLightmapRenderData, options: AuraLightmapAttachmentOptions): () => void;
  diagnostics(): AuraLightingDiagnostics;
  /**
   * Turns per-frame shadow map updates on or off, the counterpart of three.js `renderer.shadowMap.autoUpdate`. With
   * `false` the next frame draws the shadow maps and later frames keep them (see `lighting.shadowAutoUpdate`).
   *
   * @example
   * import { createAuraApp, scene } from "@aura3d/engine";
   *
   * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });
   * app.lighting?.setShadowAutoUpdate?.(false); // the level is built: stop redrawing its shadows
   */
  setShadowAutoUpdate?(enabled: boolean): void;
  /**
   * Redraws the named light or all shadow maps once on the next frame, the counterpart of three.js
   * `renderer.shadowMap.needsUpdate = true`. Call it after moving a caster or a light while updates are off.
   *
   * @example
   * import { createAuraApp, primitives, scene } from "@aura3d/engine";
   *
   * const crate = primitives.box({ size: 1, castShadow: true }).runtime({ id: "crate" });
   * const app = createAuraApp(document.querySelector("canvas")!, { lighting: { shadowAutoUpdate: false }, scene: scene().add(crate) });
   * app.nodes.require("crate").setPosition?.(4, 0, 2);
   * app.lighting?.requestShadowUpdate?.();
   */
  requestShadowUpdate?(lightName?: string): void;
}
// AuraApp.lighting: AuraLightingRuntime   (via C-38)
// decals.blobShadow({ name?, position?, footprint?, opacity?, color? }); shadows.contact stays as deprecated alias
// effects.contactShadows(o?: { length?; thickness?; steps?: 8|12|16; intensity?; lights?: "shadowed" (default: every shadow-casting directional/spot/point light) | "sun" (directional only) })
// probes.reflection(o: { name; position; box?; resolution?; update?; blendDistance?; priority?; intensity? }); probes.irradianceVolume(o: { name; bounds; resolution: [n,n,n]; update?; intensity? })

/**
 * PR 0a stub runtime: hemisphere lowers to two directional fills at 0.5
 * intensity each (sky above, ground below) with a `capability-degraded`
 * degradation; diagnostics reports observed values with unknown fields null.
 */
export class StubLightingRuntime implements AuraLightingRuntime {
  private rotation: import("@aura3d/scene").EnvironmentRotation = 0;
  private intensity = 1;
  private environment: import("../agent-api/nodes/hdriSource.js").RuntimeHdriSource | null = null;

  async updateProbe(_name: string): Promise<void> { /* no probe path on the stub */ }
  async rebakeIrradiance(_name?: string): Promise<void> { /* noop */ }
  attachIndirect(_source: AuraAdvancedIndirectSource, _options?: AuraAdvancedIndirectOptions): () => void { throw new AuraAdvancedLightingUnavailableError(); }
  attachLightmap(_nodeName: string, _lightmap: NativeBakedLightmapRenderData, _options: AuraLightmapAttachmentOptions): () => void { throw new AuraAdvancedLightingUnavailableError(); }
  setEnvironmentRotation(radians: import("@aura3d/scene").EnvironmentRotation): void { this.rotation = radians; }
  setEnvironmentIntensity(value: number): void { this.intensity = value; }
  /** Bookkeeping only on the stub: no probe path exists to swap. */
  setEnvironment(texture: import("../agent-api/nodes/hdriSource.js").RuntimeHdriSource, opts?: AuraEnvironmentSwapOptions): void {
    this.environment = texture;
    if (opts?.intensity !== undefined) this.intensity = opts.intensity;
    if (opts?.rotationDeg !== undefined) this.rotation = (opts.rotationDeg * Math.PI) / 180;
  }
  /** Bookkeeping only here: this runtime draws no shadow map. */
  setShadowAutoUpdate(enabled: boolean): void { this.shadowAutoUpdate = enabled; }
  requestShadowUpdate(): void { void this.shadowAutoUpdate; }
  private shadowAutoUpdate = true;
  diagnostics(): AuraLightingDiagnostics {
    void this.environment;
    return {
      environment: { source: "legacy", faceSize: 0, mipCount: 0, format: "rgba16f", shBound: false, backgroundDrawn: false, pmremGpuMs: null },
      shadows: [],
      droppedFeatures: [],
      contactShadows: { passExecuted: false },
      programCompileCount: 0,
      readPixelsCalls: 0,
      punctualLights: 0,
      localShadowLights: 0
    };
  }
}
