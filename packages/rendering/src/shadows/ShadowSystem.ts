/**
 * ShadowSystem — PRD-02 Phase 4 flag-path shadow orchestration: stable-fit
 * CSM for the sun (DirectionalCascadeFitter) + a depth atlas of spot/point
 * tiles (ShadowAtlas), rendered through DepthPass into one 2D target per
 * cascade. Targets expose depth textures on WebGL and encoded color on WebGPU.
 * Produces the C-11
 * `ShadowFrameUniforms` for the `prd02.shadowFrameUniforms` blackboard key;
 * the flag-path forward binding reads the extra `cascadeTextures` /
 * `localShadowMatrices` fields on the same object.
 *
 * Rasterization uses each fit/tile's *unbiased* draw VP (`drawViewProjection`);
 * the sampling VP (`viewProjection`, biased to [0,1]³) is what the forward
 * pass multiplies world positions by before comparing.
 */

import { withStandardDeviceDepth } from "../renderer/FrameDepthConvention";
import type { ShadowPcfTapTier } from "./ShadowFilterTier";
import { DepthPass, assertStableDepthClippingInputs, customDepthShaderKeyOf, depthAlphaVariantForItem, skipWebGPUPointDepthCaster, type PreparedDepthPlan } from "../DepthPass";
import { RenderDeviceError, type RenderDevice, type RenderTarget, type RenderTargetDescriptor } from "../RenderDevice";
import type { RenderPassContext } from "../RenderPass";
import type { Texture } from "../Texture";
import type { RenderItem } from "../contracts/renderItem";
import type { ShadowCasterVariantKey, ShadowFrameUniforms } from "../contracts/shadows";
import { MAX_LOCAL_SHADOW_LIGHTS, shadowCasterVariantId, type DepthVariantFeature } from "../contracts/shadows";
import type { FrameCamera } from "../contracts/frameGraph";
import type { QrFlags } from "../contracts/core";
import type { AuraQualityTierSettings } from "../contracts/quality";
import { webgpuShadowColorFormat } from "./ShadowDepthColorFormat";
import { shadowFitLegacy } from "./shadowLegacy";
import { cameraDepthOf, standardViewProjection, fitDirectionalCascades, fitFixedDirectionalShadow, isOversizeShadowCaster, itemWorldBounds, type CascadeFitterCamera, type DirectionalCascadeFit, type FixedDirectionalShadowBox } from "./DirectionalCascadeFitter";
import { isRegisteredStockPrd10WindDeform } from "../program/StockRegistries";
import { LocalShadowUpdates } from "./LocalShadowUpdates";
import { planLocalShadowAtlas, type AtlasTile } from "./ShadowAtlas";
import { localShadowClipPlanes, planLocalShadowBlocks, type LocalShadowSlot } from "./LocalShadowBlocks";
import { unusedCascadeIndices, type CascadeUseCamera } from "./CascadeUse";
import {
  PRD02_DEPTH_MAX_INSTANCES,
  activeDepthFeatures,
  depthDeformIncompatibility,
  ensurePrd02DepthFeatures,
  withFixedDirectionalDepthBatch,
  prd02DepthFeatures,
  prd02DepthVariantForVertexFormat,
  resolvePrd02ShadowCasterVariant,
  precompilePrd02DepthVariants,
  registerPrd02DepthShader
} from "./Prd02DepthShaderLibrary";
import { staticInstanceBatchFor } from "../renderer/StaticInstanceBatch";
import type { ShaderLibrary } from "../ShaderLibraryCore";
import { createLeanCoreShaderLibrary } from "../ShaderLibraryCore";
import { resolveRenderGeometry } from "../forward/Deform";
import { createClippingBinding, type ClippingGroupInput } from "../ClippingPlanes";
import { MaterialInstance } from "../MaterialInstance";
import { expandLogicalBatchItems } from "../batching/BatchMembers";

import { ShadowTileClear } from "./ShadowTileClear";
import { VirtualShadowClipmap, vsmLevelLayout, vsmPackedDrawViewProjection, VSM_MAX_SAMPLED_LEVELS, type VirtualClipmapFrame, type VirtualPageRect, type VsmLevelSlot } from "./VirtualShadowClipmap";
import { VarianceShadowPass, DEFAULT_VARIANCE_SETTINGS, sunVarianceSettings, varianceKernel, type VarianceSettings } from "./VarianceShadow";

/** Structural match of the compiler's ShadowSystemConfig (engine-side type). */
export interface ShadowSystemConfigInput {
  readonly mapSizeClamped?: boolean;
  readonly variance?: VarianceSettings;
  readonly enabled: boolean;
  readonly mapSize: number;
  readonly requestedCascadeCount?: number;
  readonly cascadeReductionReason?: string;
  readonly blend?: number;
  /** Sun maps: 1..4 split cascades, or with `vsm` 1..8 clipmap levels (5..8 pack two levels per texture). */
  readonly cascades: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  readonly maxDistance: number;
  readonly splitLambda: number;
  readonly filter: "hard" | "pcf" | "pcss" | "vsm";
  readonly strength: number;
  readonly bias: number;
  readonly normalBias: number;
  readonly autoBias?: boolean;
  readonly normalBiasUnits?: "texel" | "world";
  /** PCF tap-count cap (PRD-2 WP-3), read by Prd02ShadowBridge and passed to the forward shader; unset keeps the kernel as authored. */
  readonly pcfTapTier?: ShadowPcfTapTier;
  /**
   * Receiver PCF kernel scale in shadow-map texels (`shadow.softness`): unset or 1 keeps the default kernel, 0 is one hard
   * tap. Receiver-side only, so a change retunes the system instead of rebuilding it.
   */
  readonly softness?: number;
  readonly filterQuality?: import("./ReceiverFilter").ShadowFilterQuality;
  /**
   * `shadow.fit: { center, extent, depth }` (5.7.0): one cascade over this fixed light-space box instead of the camera-fit
   * cascades, so the light matrix and the world size of a texel do not follow the camera. Unset keeps the camera fit.
   */
  readonly fit?: FixedDirectionalShadowBox;
  /**
   * Contact-hardening sun shadow (PCSS): receivers widen the penumbra with the distance to the occluder. Receiver-side
   * only. Unset keeps the fixed kernel of `filter` and `softness`.
   */
  readonly contactHardening?: import("./ContactHardening").ContactHardeningConfig;
  /**
   * `shadows.vsm`: render the sun as a camera-centred, page-snapped clipmap (`VirtualShadowClipmap.ts`) instead of
   * distance-split cascades. `cascades` is then the number of clipmap levels (1..8; five to eight levels pack two levels
   * per cascade texture, see `vsmLevelLayout`). With `fit` the box is one cached level.
   */
  readonly vsm?: import("../contracts/shadows").VirtualShadowClipmapConfig;
  /** `shadows.atlas`: local atlas edge and default tile size (`maxTileSize`). Unset keeps a 1024 atlas of 256 px tiles. */
  readonly atlas?: import("../contracts/shadows").LocalShadowAtlasConfig;
}

export interface ShadowSystemSun {
  readonly direction: readonly [number, number, number];
}

export interface ShadowSystemLocalLight {
  readonly variance?: VarianceSettings;
  readonly shadowIndex: number;
  readonly kind: "spot" | "point";
  readonly position: readonly [number, number, number];
  readonly direction: readonly [number, number, number];
  readonly range: number;
  readonly outerAngleRadians?: number;
  readonly size?: number;
  readonly height?: number;
  /**
   * Per-light local shadows: pack a point light's six cube faces into one 3 x 2 atlas block that takes one sampling
   * slot (see `LocalShadowBlocks.ts`). A frame with at least one such light plans every local light as a block or a
   * tile of its own `size`, so six slots hold six lights. Unset keeps the six-tiles-per-point-light plan.
   */
  readonly cubeBlock?: boolean;
  /** Shadow camera near plane in world units (block plan only). */
  readonly near?: number;
  /** Shadow camera far plane in world units (block plan only). */
  readonly far?: number;
  /** Spot lights: shadow camera field of view as a fraction of the cone, 0..1 (block plan only). */
  readonly focus?: number;
}

export interface ShadowSystemFrame {
  /** Retain clean, rigid local depth views across automatic updates. */
  readonly automaticLocalUpdates?: boolean;
  /** Frozen frame with unchanged atlas layout. */
  readonly partial?: { readonly keepSun: boolean; readonly dirtyLights: ReadonlySet<number> };
  readonly camera: CascadeFitterCamera | FrameCamera;
  /** The same scene eye used for forward custom-vertex displacement. */
  readonly cameraPosition?: readonly [number, number, number];
  /** The same frame time used for forward custom-vertex displacement. */
  readonly timeSeconds?: number;
  readonly sun?: ShadowSystemSun | null;
  readonly casters: readonly RenderItem[];
  readonly localLights?: readonly ShadowSystemLocalLight[];
  readonly flags: QrFlags;
  readonly tier: AuraQualityTierSettings;
  /**
   * PRD-2 WP-7: the frame's receivers and eye. When present, a cascade no receiver can select (`unusedCascadeIndices`) gets its target
   * allocated but is not redrawn: the legacy forward path never samples it, so no pixel changes. Absent: every cascade is rendered.
   */
  /** Visible receivers for virtual-shadow-map page allocation (`config.vsm`); absent marks whole frustum slices. */
  readonly vsmReceivers?: readonly RenderItem[];
  /** `VirtualClipmapFrameInput.singleLevelReceiver` for `vsmReceivers`. */
  readonly vsmSingleLevelReceiver?: (item: RenderItem) => boolean;
  readonly cascadeUse?: {
    readonly receivers: readonly RenderItem[];
    /** What the forward pass gets as `cameraViewMatrix` / `cameraPosition` (see `CascadeUseCamera`). */
    readonly camera: CascadeUseCamera;
  };
}

/** ShadowFrameUniforms plus the extra bindings the PRD-02 forward path needs. */
export interface Prd02ShadowFrameUniforms extends ShadowFrameUniforms {
  /**
   * One sampled shadow texture per cascade target: depth on WebGL, encoded color on WebGPU. A packed `shadows.vsm`
   * frame (5..8 levels) holds two levels per texture; `Prd02ShadowSystem.cascadeSlots` maps a level to its texture.
   */
  readonly cascadeTextures: readonly (Texture | null)[];
  /** Column-major tile sample VPs, 6 × mat4 (point faces/spots). */
  readonly localShadowMatrices: Float32Array;
  /** 6 × vec4 (lightIndex, tileSlot, 0, 0) for `u_prd02LocalShadowIndex`. */
  readonly localShadowIndexData: Float32Array;
  /** Shadow-map edge in px used for texel-space uniforms. */
  readonly mapSize: number;
  /**
   * Set on a block-plan frame (`ShadowSystemLocalLight.cubeBlock`): one entry per sampling slot. `localShadowData`,
   * `localShadowMatrices` and `perLightShadowIndex` then describe slots (a point light's whole block), not tiles.
   */
  readonly localShadowSlots?: readonly LocalShadowSlot[];
  /**
   * Packed `shadows.vsm` frame (5..8 levels): `cascadeMatrices` / `cascadeSplits` / `cascadeTexelWorld` hold levels
   * 0..3 and this holds levels 4..7 (`u_prd02CascadeMatrix2` etc. of the lookup chunk), `levels` the level count.
   * Level `c` is half `c & 1` of `cascadeTextures[c >> 1]`. Absent on every other frame.
   */
  readonly packedCascades?: { readonly levels: number; readonly matrices: Float32Array; readonly splits: Float32Array; readonly texelWorld: Float32Array };
}

const ATLAS_SIZE = 1024;
const MAX_CASCADE_TEXTURES = 4;
// The tile atlas uses one receiver slot per face. The block atlas uses one per light.
const MAX_LOCAL_TILES = MAX_LOCAL_SHADOW_LIGHTS;
/** Largest local atlas edge the block plan grows to, px. */
const MAX_LOCAL_BLOCK_ATLAS_SIZE = 4096;
/** Face edge of a block-plan point light and tile edge of a block-plan spot light without an authored size, px. */
const DEFAULT_LOCAL_BLOCK_SIZE = 512;

interface PreparedShadowDraw {
  readonly pass: DepthPass;
  readonly plan: PreparedDepthPlan;
  readonly context: RenderPassContext;
}

interface PreparedShadowFrame {
  readonly cascades: ReadonlyMap<number, PreparedShadowDraw>;
  readonly tiles: ReadonlyMap<number, PreparedShadowDraw>;
  readonly all: readonly PreparedShadowDraw[];
}

function disposePreparedShadowDraws(draws: readonly PreparedShadowDraw[]): void {
  const errors: unknown[] = [];
  for (const draw of draws) {
    try { draw.plan.dispose(); } catch (error) { errors.push(error); }
  }
  if (errors.length) throw new AggregateError(errors, "Prepared shadow depth cleanup failed");
}

export class Prd02ShadowSystem {
  private tileClear?: ShadowTileClear;
  private variancePass?: VarianceShadowPass;
  private readonly filteredCascades = new Map<number, Texture>();
  /** Virtual levels whose moment map has been filtered whole at least once since the clipmap was (re)built. */
  private readonly virtualVarianceReady = new Set<number>();
  private filteredAtlas?: Texture;
  private readonly localVariance = new Map<number, VarianceSettings>();
  private variancePassCount = 0;
  private cascadeTargets: (RenderTarget | null)[] = [];
  private atlasTarget: RenderTarget | null = null;
  private lastFits: DirectionalCascadeFit[] = [];
  private lastTiles: AtlasTile[] = [];
  /** Block-plan frames only: the sampling slots, the atlas edge and the casters each tile draws. */
  private lastSlots: LocalShadowSlot[] | null = null;
  private lastAtlasSize = ATLAS_SIZE;
  private lastTileCasters: (readonly RenderItem[])[] | null = null;
  private readonly pointUniforms = new Map<number, readonly [number, number, number, number]>();
  private tileDrawCounts: number[] = [];
  private readonly reusedLocalLights = new Set<number>();
  private readonly localUpdates = new LocalShadowUpdates();
  private lastVariants: string[] = [];
  private lastDropped: string[] = [];
  private lastSkippedCascades: number[] = [];
  private readonly shaderLibrary: ShaderLibrary;
  private depthFeatures: readonly DepthVariantFeature[];
  private precompiled = false;
  private clipmap: VirtualShadowClipmap | null = null;
  private clipmapKey = "";
  private lastClipmap: VirtualClipmapFrame | null = null;
  private virtualDraws = 0;
  /** Texture (and packed half) of each `lastFits` entry; kept with the fits on a frozen-sun frame. */
  private lastFitSlots: VsmLevelSlot[] = [];
  /** Width multiplier of the cascade targets: 2 while a packed clipmap (5..8 levels) is active, else 1. */
  private cascadeWidthScale = 1;

  constructor(
    private readonly device: RenderDevice,
    private config: ShadowSystemConfigInput,
    shaderLibrary?: ShaderLibrary
  ) {
    ensurePrd02DepthFeatures();
    this.shaderLibrary = shaderLibrary ?? createLeanCoreShaderLibrary();
    registerPrd02DepthShader(this.shaderLibrary);
    this.depthFeatures = prd02DepthFeatures();
  }

  update(frame: ShadowSystemFrame): Prd02ShadowFrameUniforms {
    const previousFits = frame.partial?.keepSun ? this.lastFits : undefined;
    const previousFitSlots = frame.partial?.keepSun ? this.lastFitSlots : undefined;
    const previousFilters = frame.partial?.keepSun ? [...this.filteredCascades] : [];
    const previousFilteredAtlas = this.filteredAtlas;
    const previousAtlasTarget = this.atlasTarget;
    this.resetFrameState();
    if (previousFits) this.lastFits = previousFits;
    if (previousFitSlots) this.lastFitSlots = previousFitSlots;
    for (const [index, texture] of previousFilters) this.filteredCascades.set(index, texture);
    try {
      if (this.device.kind === "webgpu" && typeof this.device.getRenderTarget !== "function") {
        throw new RenderDeviceError("WebGPU shadow passes require render-target state restoration.", "SHADOW_TARGET_STATE_UNAVAILABLE");
      }
      return this.updateFrame(frame, previousFilteredAtlas, previousAtlasTarget);
    } catch (error) {
      // No diagnostics or cascade fits from a partially submitted frame may
      // be mistaken for a completed set. Targets remain owned for retry.
      this.localUpdates.reset();
      this.resetFrameState();
      throw error;
    }
  }

  private resetFrameState(): void {
    this.filteredCascades.clear();
    this.localVariance.clear();
    this.filteredAtlas = undefined;
    this.variancePassCount = 0;
    this.lastFits = [];
    this.lastFitSlots = [];
    this.lastTiles = [];
    this.tileDrawCounts = [];
    this.reusedLocalLights.clear();
    this.pointUniforms.clear();
    this.lastSlots = null;
    this.lastAtlasSize = ATLAS_SIZE;
    this.lastTileCasters = null;
    this.lastVariants = [];
    this.lastDropped = [];
    this.lastSkippedCascades = [];
  }

  private updateFrame(
    frame: ShadowSystemFrame,
    previousFilteredAtlas?: Texture,
    previousAtlasTarget?: RenderTarget | null
  ): Prd02ShadowFrameUniforms {
    const { camera } = frame;
    if (this.config.filter === "vsm") varianceKernel(this.config.variance ?? DEFAULT_VARIANCE_SETTINGS);
    for (const light of frame.localLights ?? []) {
      if (!light.variance) continue;
      if (light.kind === "point") throw new RenderDeviceError("Point VSM is unsupported. Choose PCF.", "SHADOW_VSM_POINT_UNSUPPORTED");
      varianceKernel(light.variance);
      this.localVariance.set(light.shadowIndex, light.variance);
    }
    const fixedBox = this.config.fit;
    // A fixed box is camera-independent, so its oversize-caster scale is the box, not the camera's shadow distance.
    const shadowDistance = fixedBox
      ? Math.max(2 * fixedBox.halfExtents[0], 2 * fixedBox.halfExtents[1], fixedBox.depth ?? 0)
      : Math.min(camera.far ?? Infinity, this.config.maxDistance);
    // The oversize-caster skip is part of the 4.3.0 fit; legacy mode (the default) keeps every caster as 4.2.0 did. A
    // clipmap always skips them: its levels stay small, so a sky dome around the camera would put them entirely in shade.
    const oversize = shadowFitLegacy() && !this.config.vsm ? [] : frame.casters.filter((item) => isOversizeShadowCaster(item, shadowDistance));
    const casters = oversize.length > 0 ? frame.casters.filter((item) => !oversize.includes(item)) : frame.casters;
    const sun = frame.sun ?? null;
    const vsmDropped: string[] = [];
    // `shadows.vsm` also drives a fixed `shadow.fit` sun (page caching over the box) and a variance-filtered sun (each
    // level's redrawn pages are re-filtered into its moment map, see filterVariance).
    const virtualConfig = sun && this.config.vsm ? this.config.vsm : undefined;
    if (!virtualConfig) { this.clipmap = null; this.clipmapKey = ""; this.virtualVarianceReady.clear(); }
    this.lastClipmap = null;
    // Every frame except a packed clipmap (set below) draws square cascade targets.
    if (!frame.partial?.keepSun) this.cascadeWidthScale = 1;
    if (virtualConfig && fixedBox && !frame.partial?.keepSun) {
      const key = JSON.stringify([virtualConfig, this.config.mapSize, this.device.generation, "fixed"]);
      if (!this.clipmap || this.clipmapKey !== key) { this.clipmap = new VirtualShadowClipmap(virtualConfig); this.clipmapKey = key; this.virtualVarianceReady.clear(); }
      this.ensureCascadeTarget(0);
      const fit: DirectionalCascadeFit = {
        ...fitFixedDirectionalShadow({ box: fixedBox, lightDirection: sun!.direction, mapSize: this.config.mapSize, casters, splitFar: this.config.maxDistance }),
        splitNear: camera.near ?? 0.1,
        splitCamera: {
          near: camera.near ?? 0.1, far: camera.far ?? 200,
          viewProjectionMatrix: Array.from(standardViewProjection(camera.viewProjectionMatrix, cameraDepthOf(camera)))
        }
      };
      this.lastClipmap = this.clipmap.planFixed({
        camera: cameraDepthOf(camera) ? { viewProjectionMatrix: camera.viewProjectionMatrix, near: camera.near, far: camera.far, depth: cameraDepthOf(camera) } : camera,
        lightDirection: sun!.direction, mapSize: this.config.mapSize, casters, fit, halfExtents: fixedBox.halfExtents,
        ...(frame.vsmReceivers ? { receivers: frame.vsmReceivers } : {}),
        targets: [this.cascadeTargets[0] ?? null]
      });
    } else if (virtualConfig && !frame.partial?.keepSun) {
      const key = JSON.stringify([virtualConfig, this.config.mapSize, this.device.generation]);
      if (!this.clipmap || this.clipmapKey !== key) { this.clipmap = new VirtualShadowClipmap(virtualConfig); this.clipmapKey = key; this.virtualVarianceReady.clear(); }
      const eye = (frame.cameraPosition ?? (camera as Partial<FrameCamera>).position ?? frame.cascadeUse?.camera.eye) as readonly [number, number, number] | undefined;
      if (eye) {
        // Allocate the level targets first: a target's identity is part of each level's page validity. Five to eight
        // levels pack two per target (twice as wide, vsmLevelLayout), so at most four cascade textures are bound.
        const levels = Math.max(1, Math.min(VSM_MAX_SAMPLED_LEVELS, Math.floor(virtualConfig.levels), this.config.cascades));
        const layout = vsmLevelLayout(levels);
        this.cascadeWidthScale = layout.packed ? 2 : 1;
        for (let i = 0; i < layout.targets; i += 1) this.ensureCascadeTarget(i);
        this.lastClipmap = this.clipmap.plan({
          camera: cameraDepthOf(camera) ? { viewProjectionMatrix: camera.viewProjectionMatrix, near: camera.near, far: camera.far, depth: cameraDepthOf(camera) } : camera,
          eye, lightDirection: sun!.direction, mapSize: this.config.mapSize, casters,
          ...(frame.vsmReceivers ? { receivers: frame.vsmReceivers } : {}),
          ...(frame.vsmSingleLevelReceiver ? { singleLevelReceiver: frame.vsmSingleLevelReceiver } : {}),
          maxLevels: levels,
          targets: layout.slots.map((slot) => this.cascadeTargets[slot.target] ?? null)
        });
      } else {
        vsmDropped.push("shadow.vsm:no-camera-position");
      }
    }
    this.lastFits = frame.partial?.keepSun ? this.lastFits : this.lastClipmap ? this.lastClipmap.levels.map((level) => level.fit) : sun && fixedBox
      ? [{
          ...fitFixedDirectionalShadow({ box: fixedBox, lightDirection: sun.direction, mapSize: this.config.mapSize, casters, splitFar: this.config.maxDistance }),
          splitNear: camera.near ?? 0.1,
          splitCamera: {
            near: camera.near ?? 0.1, far: camera.far ?? 200,
            viewProjectionMatrix: Array.from(standardViewProjection(camera.viewProjectionMatrix, cameraDepthOf(camera)))
          }
        }]
      : sun
      ? fitDirectionalCascades({
          // FrameCamera carries `depth`; a reversed camera's VP is re-expressed in standard depth by the fitter.
          camera: cameraDepthOf(camera) ? { viewProjectionMatrix: camera.viewProjectionMatrix, near: camera.near, far: camera.far, depth: cameraDepthOf(camera) } : camera,
          lightDirection: sun.direction,
          casters,
          mapSize: this.config.mapSize,
          cascadeCount: this.config.cascades,
          blend: this.config.blend,
          splitLambda: this.config.splitLambda,
          maxDistance: this.config.maxDistance
        })
      : [];
    if (!frame.partial?.keepSun) {
      this.lastFitSlots = this.lastClipmap ? this.lastClipmap.levels.map((level) => level.slot) : this.lastFits.map((fit) => ({ target: fit.index }));
    }
    const localRequests = (frame.localLights ?? []).map((light) => ({
      lightIndex: light.shadowIndex,
      kind: light.kind,
      size: light.size ?? this.config.atlas?.maxTileSize ?? 256,
      position: light.position,
      direction: light.direction,
      range: light.range,
      outerAngleRadians: light.outerAngleRadians
    }));
    const blockPlan = (frame.localLights ?? []).some((light) => light.cubeBlock === true)
      ? planLocalShadowBlocks((frame.localLights ?? []).map((light) => ({
          lightIndex: light.shadowIndex,
          kind: light.kind,
          size: light.size ?? DEFAULT_LOCAL_BLOCK_SIZE,
          height: light.height,
          position: light.position,
          direction: light.direction,
          range: light.range,
          outerAngleRadians: light.outerAngleRadians,
          near: light.near,
          far: light.far,
          focus: light.focus
        })), { atlasSize: this.atlasEdge(), maxAtlasSize: Math.min(MAX_LOCAL_BLOCK_ATLAS_SIZE, this.device.maxShadowAtlasSize ?? Infinity), maxSlots: MAX_LOCAL_TILES })
      : null;
    const plannedTiles = blockPlan ? blockPlan.tiles : planLocalShadowAtlas(localRequests, this.atlasEdge()).tiles;
    this.lastTiles = blockPlan ? [...blockPlan.tiles] : plannedTiles.slice(0, MAX_LOCAL_TILES);
    for (const light of frame.localLights ?? []) {
      if (light.kind !== "point") continue;
      const far = blockPlan ? localShadowClipPlanes(light).far : (Number.isFinite(light.range) && light.range > 0.02 ? light.range : 500);
      this.pointUniforms.set(light.shadowIndex, [...light.position, far]);
    }
    this.lastSlots = blockPlan ? [...blockPlan.slots] : null;
    this.lastAtlasSize = blockPlan ? blockPlan.atlasSize : this.atlasEdge();
    // C-31 droppedFeatures: report any local light whose tiles didn't fit.
    this.lastDropped = [...vsmDropped];
    if (this.lastClipmap && !this.lastClipmap.fixedFit && this.lastClipmap.requestedLevels > this.lastClipmap.levels.length) {
      // Only a stepped-down runtime quality rung draws fewer levels than requested; named, never silent.
      this.lastDropped.push(`shadow.vsm.levels-limited:${this.lastClipmap.requestedLevels}->${this.lastClipmap.levels.length}`);
    }
    for (const item of oversize) this.lastDropped.push(`shadow.caster.oversize:${item.label ?? "unnamed"}`);
    for (const slot of blockPlan?.slots ?? []) if (slot.clamped) this.lastDropped.push(`shadow.mapSize.clamped:${slot.lightIndex}`);
    for (const lightIndex of blockPlan?.dropped ?? []) this.lastDropped.push(`shadow.localLight:${lightIndex}`);
    if (!blockPlan && this.lastTiles.length < localRequests.reduce((count, light) => count + (light.kind === "point" ? 6 : 1), 0)) {
      const keptCounts = new Map<number, number>();
      for (const tile of this.lastTiles) {
        keptCounts.set(tile.lightIndex, (keptCounts.get(tile.lightIndex) ?? 0) + 1);
      }
      for (const light of localRequests) {
        const needed = light.kind === "point" ? 6 : 1;
        if ((keptCounts.get(light.lightIndex) ?? 0) < needed) {
          this.lastDropped.push(`shadow.localLight:${light.lightIndex}`);
        }
      }
    }

    // Virtual levels are drawn page by page in renderVirtualPages; the cascade path skips them (targets still allocated).
    const skip = frame.partial?.keepSun || this.lastClipmap ? new Set(this.lastFits.map(fit => fit.index)) : frame.cascadeUse
      ? unusedCascadeIndices(this.lastFits, frame.cascadeUse.receivers, frame.cascadeUse.camera)
      : undefined;
    // Feature selectors are caller-extensible. Reject existing clipping
    // accessors before they can be observed by a selector, then check again
    // immediately before plans in case a selector changes an input.
    this.assertStableMultiTargetClipping(casters, skip);

    // 02-DEPTH: compose every active C-11 depth feature (all lanes), not only
    // prd02's own; deform features without a C-18 entry point are reported.
    this.depthFeatures = activeDepthFeatures(frame.flags);
    for (const feature of this.depthFeatures) {
      if (!feature.hooks.includes("vertex:deform")) continue;
      const reason = depthDeformIncompatibility(feature);
      if (reason) this.lastDropped.push(`depth.deform:${reason}`);
    }
    const variantCache = new Map<RenderItem, ShadowCasterVariantKey>();
    const variantKeys = new Map<string, { key: ShadowCasterVariantKey; features: readonly DepthVariantFeature[] }>();
    // The authored box fixes the light projection; leave camera-fit and local shadow paths on their existing variants.
    const batchFixedDirectionalDepth = this.fixedDirectionalDepthBatchSupported() && sun !== null && localRequests.length === 0;
    const resolve = (item: RenderItem): ShadowCasterVariantKey => {
      const cached = variantCache.get(item);
      if (cached) return cached;
      const key = resolvePrd02ShadowCasterVariant(item, frame.flags, frame.tier, this.depthFeatures);
      const computed = batchFixedDirectionalDepth ? withFixedDirectionalDepthBatch(item, key, this.depthFeatures) : key;
      variantCache.set(item, computed);
      return computed;
    };
    for (const caster of casters) {
      const key = resolve(caster);
      variantKeys.set(shadowCasterVariantId(key), { key, features: this.depthFeatures });
    }
    this.lastVariants = [...variantKeys.keys()].sort();

    this.lastSkippedCascades = skip && !this.lastClipmap ? [...skip].sort() : [];
    const subTexelK = cascadeSubTexelThreshold(frame.tier);
    const cullEntries = this.lastFits.length > 0 || this.lastTiles.length > 0 ? buildCascadeCasterCullEntries(casters, resolve, this.depthFeatures) : [];
    const cascadeCasterLists = new Map<number, readonly RenderItem[]>();
    for (const fit of this.lastFits) {
      if (skip?.has(fit.index)) continue;
      cascadeCasterLists.set(fit.index, filterCastersForCascade(cullEntries, fit, subTexelK));
    }
    // Both atlas layouts: each cube face and spot tile draws only the casters that reach its frustum.
    this.lastTileCasters = this.lastTiles.length && casters.length > 0
      ? cullCastersPerLocalTile(this.lastTiles, frame.localLights ?? [], cullEntries)
      : null;
    const cameraPosition = frame.cameraPosition ?? (camera as Partial<FrameCamera>).position ?? frame.cascadeUse?.camera.eye;
    let dirtyLights = frame.partial?.dirtyLights;
    if (!this.atlasTarget || this.atlasTarget.disposed) this.localUpdates.reset();
    if (frame.automaticLocalUpdates && !frame.partial && this.lastTileCasters) {
      dirtyLights = this.localUpdates.dirty(this.device.generation, this.lastAtlasSize, this.lastTiles,
        frame.localLights ?? [], this.lastTileCasters, resolve);
    } else this.localUpdates.reset();
    if (dirtyLights) {
      for (const { lightIndex } of this.lastTiles) {
        if (!dirtyLights.has(lightIndex)) this.reusedLocalLights.add(lightIndex);
      }
    }
    const prepared = this.prepareShadowFrame(casters, cascadeCasterLists, resolve, cameraPosition, frame.timeSeconds, skip, dirtyLights);
    let uniforms: Prd02ShadowFrameUniforms;
    try {
      // Light depth stays standard inside reversed/logarithmic camera frames.
      withStandardDeviceDepth(this.device, () => {
        this.renderCascades(casters, cascadeCasterLists, resolve, cameraPosition, frame.timeSeconds, skip, prepared);
        if (this.lastClipmap) this.renderVirtualPages(this.lastClipmap, cullEntries, resolve, cameraPosition, frame.timeSeconds, subTexelK);
        this.renderAtlas(casters, resolve, cameraPosition, frame.timeSeconds, prepared, dirtyLights);
        if (casters.length) this.filterVariance(skip, dirtyLights, previousFilteredAtlas, previousAtlasTarget);
      });
      uniforms = this.frameUniforms();
    } catch (error) {
      try { disposePreparedShadowDraws(prepared?.all ?? []); }
      catch (cleanup) { throw new AggregateError([error, cleanup], "Shadow rendering and prepared depth cleanup failed"); }
      throw error;
    }
    disposePreparedShadowDraws(prepared?.all ?? []);
    return uniforms;
  }

  /** One-time async warm-up so steady-state `programCompileCount` delta is 0. */
  async precompile(frame: Omit<ShadowSystemFrame, "sun" | "localLights">): Promise<void> {
    this.depthFeatures = activeDepthFeatures(frame.flags);
    const variants = new Map<string, { key: ShadowCasterVariantKey; features: readonly DepthVariantFeature[] }>();
    for (const caster of frame.casters) {
      // DepthPass skips empty instance sets and clipped WebGPU point casters, and applies CPU morphs before it
      // selects a variant. Mirror that preparation here: a morph-aware feature
      // must see the same geometry and cleared morph fields as the actual draw.
      if (caster.instanceTransforms !== undefined && caster.instanceTransforms.length === 0) continue;
      if (skipWebGPUPointDepthCaster(caster, this.device)) continue;
      const hasMorph = caster.morphTargets !== undefined || caster.morphWeights !== undefined;
      const geometry = hasMorph ? resolveRenderGeometry(caster) : caster.geometry;
      try {
        const prepared = hasMorph
          ? { ...caster, geometry, shadowGeometry: undefined, morphTargets: undefined, morphWeights: undefined }
          : caster;
        let key = resolvePrd02ShadowCasterVariant(prepared, frame.flags, frame.tier, this.depthFeatures);
        // ShadowSystem supplies no pass-wide clipping override, so mirror the
        // item/material groups DepthPass reads and the shadow-only opt-in.
        const clipItem = prepared as RenderItem & { readonly globalClipping?: ClippingGroupInput; readonly materialClipping?: ClippingGroupInput };
        const base = prepared.material instanceof MaterialInstance ? prepared.material.baseMaterial : prepared.material;
        const clipping = createClippingBinding({
          global: clipItem.globalClipping, inherited: clipItem.inheritedClipping,
          material: clipItem.materialClipping ?? (base as (typeof base & { readonly clipping?: ClippingGroupInput }))?.clipping,
          pass: "shadow",
          primitive: prepared.geometry.topology === "lines" ? "line" : prepared.geometry.topology === "points" ? "point" : "mesh",
          backend: this.device.kind
        });
        if (clipping.groups.length > 0) key = { ...key, features: { ...key.features, "a3d.clipping": true } };
        // Match the depth draw after morph preparation and clipping selection,
        // including UV0 (whose feature value is zero) and vertex-alpha inputs.
        key = depthAlphaVariantForItem(prepared, key, this.device);
        // Masked depth must use the original geometry to preserve coverage.
        // Unmasked casters may instead draw a shadow proxy, so do not validate
        // their original layout as if it were necessarily the submitted one.
        if (key.alphaTest && (this.device.kind === "webgpu" || this.device.kind === "webgl2")) {
          key = prd02DepthVariantForVertexFormat(key, prepared.geometry.vertexBuffer.format, this.device.kind);
        }
        variants.set(shadowCasterVariantId(key), { key, features: this.depthFeatures });
        if (this.fixedDirectionalDepthBatchSupported() && !hasMorph) {
          const batched = withFixedDirectionalDepthBatch(prepared, key, this.depthFeatures);
          if (batched !== key) variants.set(shadowCasterVariantId(batched), { key: batched, features: this.depthFeatures });
        }
        if (staticInstanceBatchFor(prepared.instanceTransforms) && !hasMorph && !key.features["prd02.depthInstanceAlpha"] &&
            key.instanced && prepared.instanceTransforms instanceof Float32Array &&
            prepared.instanceTransforms.length > PRD02_DEPTH_MAX_INSTANCES * 16 &&
            !key.skinning && !prepared.skinning && !key.morphTargets && !prepared.instanceAttributes &&
            !prepared.geometry.vertexBuffer.format.streams.some((stream) => stream.stepMode === "instance") &&
            !prepared.geometry.vertexBuffer.format.attributes.some((attribute) => attribute.shaderLocation >= 8 && attribute.shaderLocation <= 11) &&
            key.features["prd02.depthInstanceAttr"] === undefined) {
          const attrKey = { ...key, features: { ...key.features, "prd02.depthInstanceAttr": 1 } };
          variants.set(shadowCasterVariantId(attrKey), { key: attrKey, features: this.depthFeatures });
        }
      } finally {
        if (geometry !== caster.geometry) geometry.dispose();
      }
    }
    await precompilePrd02DepthVariants(this.device, this.shaderLibrary, variants);
    this.precompiled = true;
  }

  get isPrecompiled(): boolean {
    return this.precompiled;
  }

  /** Local atlas edge: `shadows.atlas({ atlasSize })` clamped to the device limit, else 1024. */
  private atlasEdge(): number {
    const requested = this.config.atlas?.atlasSize;
    if (requested === undefined || !Number.isFinite(requested) || requested < 64) return ATLAS_SIZE;
    return Math.min(Math.floor(requested), MAX_LOCAL_BLOCK_ATLAS_SIZE, this.device.maxShadowAtlasSize ?? MAX_LOCAL_BLOCK_ATLAS_SIZE);
  }

  private fixedDirectionalDepthBatchSupported(): boolean {
    return this.config.fit?.depth !== undefined;
  }

  /** T0-26: the sun cascade fits of the last `update` (bridge → legacy forward options). */
  cascadeFits(): readonly DirectionalCascadeFit[] {
    return this.lastFits;
  }

  /**
   * Where each fit of `cascadeFits()` was drawn: its texture in `cascadeTextures` and, on a packed `shadows.vsm` frame
   * (5..8 levels), the half of that twice-as-wide texture. Every other frame maps fit `i` to texture `i`.
   */
  cascadeSlots(): readonly VsmLevelSlot[] {
    return this.lastFitSlots;
  }

  /** True only if the entire atlas survived this frame without clearing a tile. */
  get reusedLocalAtlas(): boolean {
    return this.lastTiles.length > 0 && this.lastTiles.every(t => this.reusedLocalLights.has(t.lightIndex));
  }

  /** Diagnostics for the C-31 `shadows` section (observed values only). */
  diagnostics(): {
    readonly cascadeCount: number;
    readonly tiles: number;
    readonly tileDraws: readonly { readonly lightIndex: number; readonly face: number; readonly reused: boolean; readonly draws: number }[];
    readonly localLights: number;
    readonly slots: readonly LocalShadowSlot[];
    readonly variancePassCount: number;
    readonly localVariance: readonly (VarianceSettings | undefined)[];
    readonly casterVariants: readonly string[];
    readonly droppedFeatures: readonly string[];
    readonly skippedCascades: readonly number[];
    /** `shadows.vsm` frames: per-level page counts of the last update (absent on cascade frames). */
    readonly virtualShadowMap?: {
      readonly levels: readonly { readonly level: number; readonly extent: number; readonly pagesPerAxis: number; readonly neededPages: number; readonly cachedPages: number; readonly renderedPages: number; readonly rects: number; readonly invalidated: boolean; readonly target: number; readonly half?: 0 | 1 }[];
      readonly requestedLevels: number;
      /** Two levels per cascade texture (5..8 levels). */
      readonly packed: boolean;
      /** Cascade textures the levels occupy. */
      readonly targets: number;
      readonly pageTexels: number;
      readonly casterDraws: number;
    };
  } {
    const clipmap = this.lastClipmap;
    return {
      ...(clipmap ? { virtualShadowMap: {
        levels: clipmap.levels.map((level) => ({
          level: level.fit.index, extent: 2 * (level.fit.radius / Math.SQRT2), pagesPerAxis: level.pagesPerAxis,
          neededPages: level.neededPages, cachedPages: level.cachedPages, renderedPages: level.renderedPages,
          rects: level.rects.length, invalidated: level.invalidated,
          target: level.slot.target, ...(level.slot.half !== undefined ? { half: level.slot.half } : {})
        })),
        requestedLevels: clipmap.requestedLevels,
        packed: clipmap.packed,
        targets: new Set(clipmap.levels.map((level) => level.slot.target)).size,
        pageTexels: clipmap.pageTexels,
        casterDraws: this.virtualDraws
      } } : {}),
      skippedCascades: this.lastSkippedCascades,
      cascadeCount: this.lastFits.length,
      tiles: this.lastTiles.length,
      tileDraws: this.lastTiles.map(({ lightIndex, face }, i) => ({ lightIndex, face, reused: this.reusedLocalLights.has(lightIndex), draws: this.tileDrawCounts[i] ?? 0 })),
      variancePassCount: this.variancePassCount,
      localVariance: [...new Set(this.lastTiles.map(tile => tile.lightIndex))].map(index => this.localVariance.get(index)),
      slots: this.lastSlots ?? [],
      localLights: new Set(this.lastTiles.map((tile) => tile.lightIndex)).size,
      casterVariants: this.lastVariants,
      droppedFeatures: this.lastDropped
    };
  }

  /**
   * GPU evidence probe (shadow-pixels investigation): min/max/mean of each
   * rendered cascade's depth texture via `readDepthPixels`, plus the share of
   * texels nearer than the cleared far plane. A healthy cascade over casters
   * has `covered > 0` and `min < 1`; an all-1.0 map means casters never
   * reached the depth surface. Two packed `shadows.vsm` levels report their shared texture.
   * Call between frames (sets the render target).
   */
  readCascadeDepthStats(): { index: number; width: number; min: number; max: number; mean: number; covered: number }[] {
    if (!this.device.readDepthPixels) return [];
    const prev = this.device.getRenderTarget?.() ?? null;
    const out: { index: number; width: number; min: number; max: number; mean: number; covered: number }[] = [];
    try {
      const slots = this.cascadeSlots();
      for (const [i, fit] of this.lastFits.entries()) {
        const target = this.cascadeTargets[slots[i]?.target ?? fit.index];
        if (!target || target.disposed || !target.depthTexture) continue;
        this.device.setRenderTarget(target);
        const depth = this.device.readDepthPixels(0, 0, target.width, target.height);
        let min = Infinity;
        let max = -Infinity;
        let sum = 0;
        let covered = 0;
        for (const d of depth) {
          if (d < min) min = d;
          if (d > max) max = d;
          sum += d;
          if (d < 0.9999) covered += 1;
        }
        out.push({ index: fit.index, width: target.width, min, max, mean: sum / Math.max(1, depth.length), covered: covered / Math.max(1, depth.length) });
      }
    } finally {
      this.device.setRenderTarget(prev);
    }
    return out;
  }

  /** Adopt a config that differs only in receiver sampling values (see `shadowSystemForDevice`); targets and programs stay. */
  retune(config: ShadowSystemConfigInput): void {
    if (config.mapSize !== this.config.mapSize || config.cascades !== this.config.cascades) {
      throw new RenderDeviceError("Shadow map size and cascade count need a new shadow system", "SHADOW_CONFIG_STRUCTURAL_CHANGE");
    }
    this.config = config;
  }

  dispose(): void {
    this.localUpdates.reset();
    this.resetFrameState();
    for (const target of this.cascadeTargets) target?.dispose();
    this.tileClear?.dispose();
    this.tileClear = undefined;
    this.variancePass?.dispose();
    this.variancePass = undefined;
    this.cascadeTargets = [];
    this.atlasTarget?.dispose();
    this.atlasTarget = null;
  }

  /**
   * WebGL uses depth-only targets when depth textures are available, saving
   * the color attachment. WebGPU graph receivers use the encoded color
   * attachment and an ordinary depth attachment for raster depth testing.
   */
  private depthTargetDescriptor(size: number, label: string): RenderTargetDescriptor {
    // WebGPU graph receivers sample encoded depth through texture_2d<f32>.
    // The GPU depth attachment is still used for raster depth testing, but is
    // not bound as a float texture or an unsupported comparison sampler.
    if (this.device.kind === "webgpu") return { width: size, height: size, label, ...webgpuShadowColorFormat(this.device), depth: true };
    return this.device.info.capabilities?.includes("depth-textures")
      ? { width: size, height: size, label, depthOnly: true }
      : { width: size, height: size, label, format: "rgba8", depth: "texture" };
  }

  private ensureCascadeTarget(index: number): RenderTarget {
    const existing = this.cascadeTargets[index];
    const width = this.config.mapSize * this.cascadeWidthScale;
    if (existing && !existing.disposed && existing.width === width && existing.height === this.config.mapSize) return existing;
    existing?.dispose();
    const target = this.device.createRenderTarget({ ...this.depthTargetDescriptor(this.config.mapSize, `prd02-cascade-${index}`), width });
    this.cascadeTargets[index] = target;
    return target;
  }

  private ensureAtlasTarget(): RenderTarget {
    if (this.atlasTarget && !this.atlasTarget.disposed && this.atlasTarget.width === this.lastAtlasSize) return this.atlasTarget;
    this.atlasTarget?.dispose();
    this.atlasTarget = this.device.createRenderTarget(this.depthTargetDescriptor(this.lastAtlasSize, "prd02-local-shadow-atlas"));
    return this.atlasTarget;
  }

  private depthPassOptions(
    casters: readonly RenderItem[],
    resolve: (item: RenderItem) => ShadowCasterVariantKey,
    viewProjection: Float32Array,
    cameraPosition: readonly [number, number, number] | undefined,
    timeSeconds: number | undefined,
    scissor?: { x: number; y: number; width: number; height: number },
    cullFixedShadowInstances = false,
    localIndex?: number
  ) {
    return {
      casters,
      shaderLibrary: this.shaderLibrary,
      viewProjectionMatrix: viewProjection,
      cameraPosition,
      timeSeconds,
      checkedSubmission: this.device.kind === "webgpu",
      variantResolver: resolve,
      depthVariantFeatures: this.depthFeatures,
      shadowCasterSide: true,
      shadowPoint: localIndex === undefined ? undefined : this.pointUniforms.get(localIndex),
      cullFixedShadowInstances,
      ...(scissor ? { scissor } : {})
    };
  }

  private assertStableMultiTargetClipping(casters: readonly RenderItem[], skip?: ReadonlySet<number>): void {
    const fits = this.lastFits.filter((fit) => !skip?.has(fit.index));
    if (fits.length + this.lastTiles.length <= 1) return;
    // Each target receives its own single-use plan. Reject accessor-backed
    // clipping before any plan can observe a different value; ordinary data
    // groups are copied by each synchronous preparation before target clears.
    for (const caster of expandLogicalBatchItems(casters)) {
      if (caster.instanceTransforms !== undefined && caster.instanceTransforms.length === 0) continue;
      assertStableDepthClippingInputs(caster);
    }
  }

  private prepareShadowFrame(
    casters: readonly RenderItem[],
    cascadeCasterLists: ReadonlyMap<number, readonly RenderItem[]>,
    resolve: (item: RenderItem) => ShadowCasterVariantKey,
    cameraPosition: readonly [number, number, number] | undefined,
    timeSeconds: number | undefined,
    skip?: ReadonlySet<number>,
    dirtyLights?: ReadonlySet<number>
  ): PreparedShadowFrame | undefined {
    if (casters.length === 0) return undefined;
    const fits = this.lastFits.filter((fit) => !skip?.has(fit.index));
    if (fits.length === 0 && this.lastTiles.length === 0) return undefined;
    const firstProjection = fits[0]?.drawViewProjection ?? this.lastTiles[0]!.drawViewProjection;
    this.assertStableMultiTargetClipping(casters, skip);
    if (this.device.activeFrameToken === undefined) {
      // Preserve the legacy third-party path for unclipped casters only; it
      // cannot guarantee preflight across the entire shadow frame.
      const pass = new DepthPass(this.depthPassOptions(casters, resolve, firstProjection, cameraPosition, timeSeconds));
      pass.assertLegacyDepthFallback({ device: this.device, width: this.config.mapSize, height: this.config.mapSize });
      return undefined;
    }
    const cascades = new Map<number, PreparedShadowDraw>();
    const tiles = new Map<number, PreparedShadowDraw>();
    const all: PreparedShadowDraw[] = [];
    const prepare = (passCasters: readonly RenderItem[], viewProjection: Float32Array, size: number, scissor?: AtlasTile["scissor"],
      cullFixedShadowInstances = false, localIndex?: number): PreparedShadowDraw => {
      const pass = new DepthPass(this.depthPassOptions(passCasters, resolve, viewProjection, cameraPosition, timeSeconds, scissor, cullFixedShadowInstances, localIndex));
      const context = { device: this.device, width: size, height: size };
      const plan = pass.prepare(context);
      const draw = { pass, plan, context };
      all.push(draw);
      // Validated once below, after every plan exists (a later preparation can invalidate an earlier plan anyway).
      return draw;
    };
    try {
      for (const fit of fits) {
        const fitCasters = cascadeCasterLists.get(fit.index) ?? casters;
        cascades.set(fit.index, prepare(fitCasters, fit.drawViewProjection, this.config.mapSize, undefined,
          this.device.kind === "webgl2" && this.config.fit?.depth !== undefined));
      }
      for (const [index, tile] of this.lastTiles.entries()) {
        if (dirtyLights && !dirtyLights.has(tile.lightIndex)) continue;
        tiles.set(index, prepare(this.lastTileCasters?.[index] ?? casters, tile.drawViewProjection, this.lastAtlasSize, tile.scissor, false, tile.lightIndex));
      }
      // A later preparation can invalidate an earlier plan through shared
      // resources. Recheck the whole set before clearing the first target.
      for (const draw of all) draw.pass.validatePrepared(draw.context, draw.plan);
      return { cascades, tiles, all };
    } catch (error) {
      try { disposePreparedShadowDraws(all); }
      catch (cleanup) { throw new AggregateError([error, cleanup], "Shadow preparation and prepared depth cleanup failed"); }
      throw error;
    }
  }

  private renderCascades(
    casters: readonly RenderItem[],
    cascadeCasterLists: ReadonlyMap<number, readonly RenderItem[]>,
    resolve: (item: RenderItem) => ShadowCasterVariantKey,
    cameraPosition: readonly [number, number, number] | undefined,
    timeSeconds: number | undefined,
    skip: ReadonlySet<number> | undefined,
    prepared: PreparedShadowFrame | undefined
  ): void {
    if (casters.length === 0) return;
    const prevTarget = this.device.getRenderTarget?.() ?? null;
    try {
      for (const [i, fit] of this.lastFits.entries()) {
        // Clipmap levels (packed or not) are drawn by renderVirtualPages; their targets are already allocated.
        if (this.lastFitSlots[i]?.half !== undefined || (skip?.has(fit.index) && this.lastClipmap)) continue;
        const target = this.ensureCascadeTarget(this.lastFitSlots[i]?.target ?? fit.index);
        // Allocated (the frame uniforms need its texture) but never sampled this frame: no clear, no casters.
        if (skip?.has(fit.index)) continue;
        const draw = prepared?.cascades.get(fit.index);
        if (prepared && !draw) throw new RenderDeviceError("Prepared cascade depth is missing", "SHADOW_PREPARED_PLAN_MISSING", { cascade: fit.index });
        // Checked after the target switch (which could affect shared resources) and again by executePrepared after
        // the clear; a stale plan throws either way and the finally block restores the previous target.
        this.device.setRenderTarget(target);
        if (draw) draw.pass.validatePrepared(draw.context, draw.plan);
        this.device.clearRenderTarget?.([1, 1, 1, 1]);
        if (draw) draw.pass.executePrepared(draw.context, draw.plan);
        else {
          const fitCasters = cascadeCasterLists.get(fit.index) ?? casters;
          if (fitCasters.length > 0) {
            new DepthPass(this.depthPassOptions(fitCasters, resolve, fit.drawViewProjection, cameraPosition, timeSeconds, undefined,
              this.device.kind === "webgl2" && this.config.fit?.depth !== undefined))
              .execute({ device: this.device, width: this.config.mapSize, height: this.config.mapSize });
          }
        }
      }
    } finally {
      this.device.setRenderTarget(prevTarget);
    }
  }

  /**
   * `shadows.vsm`: clear and redraw only the planned page rectangles of each clipmap level (scissored), keeping every
   * other page's depth from earlier frames. Casters are culled to each rectangle. A failed draw invalidates the clipmap
   * so the next frame redraws every needed page.
   */
  private renderVirtualPages(
    clipmap: VirtualClipmapFrame,
    cullEntries: readonly CascadeCasterCullEntry[],
    resolve: (item: RenderItem) => ShadowCasterVariantKey,
    cameraPosition: readonly [number, number, number] | undefined,
    timeSeconds: number | undefined,
    subTexelK: number
  ): void {
    const prevTarget = this.device.getRenderTarget?.() ?? null;
    let draws = 0;
    // A caster bent by the wind would leave this frame's pose in pages that keep an earlier one.
    const still = !cullEntries.some((entry) => entry.wind);
    try {
      for (const level of clipmap.levels) {
        if (level.rects.length === 0) continue;
        const target = this.ensureCascadeTarget(level.slot.target);
        // Packed levels draw their level-local projection into their half; the page scissors already lie inside it.
        const drawViewProjection = level.slot.half === undefined ? level.fit.drawViewProjection : vsmPackedDrawViewProjection(level.fit.drawViewProjection, level.slot.half);
        this.device.setRenderTarget(target);
        const clear = (rect: VirtualPageRect): void => {
          if (this.device.kind === "webgpu") {
            this.tileClear ??= new ShadowTileClear(this.device);
            this.tileClear.execute(rect.scissor);
          } else {
            this.device.setScissor?.(rect.scissor.x, rect.scissor.y, rect.scissor.width, rect.scissor.height);
            this.device.setScissorTest?.(true);
            try { this.device.clearRenderTarget?.([1, 1, 1, 1]); }
            finally { this.device.setScissorTest?.(false); }
          }
        };
        const reaching = (rect: VirtualPageRect): readonly RenderItem[] =>
          filterCastersForCascade(cullEntries, { ...level.fit, drawViewProjection: rect.cullViewProjection }, subTexelK);
        const draw = (casters: readonly RenderItem[], scissor: VirtualPageRect["scissor"]): void => {
          if (casters.length === 0) return;
          const pass = new DepthPass(this.depthPassOptions(casters, resolve, drawViewProjection, cameraPosition, timeSeconds, scissor));
          pass.execute({ device: this.device, width: target.width, height: target.height });
          draws += pass.drawCount;
        };
        // WebGPU: the clears and draws of a level share one command encoder.
        this.device.beginDrawBatch?.();
        try {
          if (still && level.singlePass && level.rects.length > 1) {
            // One pass for the whole level: a caster over several rectangles draws once.
            const reached = new Set<RenderItem>();
            let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
            for (const rect of level.rects) {
              clear(rect);
              for (const caster of reaching(rect)) reached.add(caster);
              const { x, y, width, height } = rect.scissor;
              x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + width); y1 = Math.max(y1, y + height);
            }
            draw([...reached], { x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
          } else for (const rect of level.rects) { clear(rect); draw(reaching(rect), rect.scissor); }
        } finally { this.device.endDrawBatch?.(); }
      }
    } catch (error) {
      this.clipmap?.invalidate();
      this.virtualVarianceReady.clear();
      throw error;
    } finally {
      this.device.setRenderTarget(prevTarget);
    }
    this.virtualDraws = draws;
  }

  private renderAtlas(casters: readonly RenderItem[], resolve: (item: RenderItem) => ShadowCasterVariantKey,
    cameraPosition: readonly [number, number, number] | undefined, timeSeconds: number | undefined,
    prepared: PreparedShadowFrame | undefined, dirtyLights?: ReadonlySet<number>): void {
    if (this.lastTiles.length === 0 || (!dirtyLights && casters.length === 0)) return;
    if (dirtyLights && dirtyLights.size === 0) return;
    const target = this.ensureAtlasTarget();
    const prevTarget = this.device.getRenderTarget?.() ?? null;
    try {
      this.device.setRenderTarget(target);
      for (const draw of prepared?.tiles.values() ?? []) draw.pass.validatePrepared(draw.context, draw.plan);
      if (!dirtyLights) this.device.clearRenderTarget?.([1, 1, 1, 1]);
      for (const [index, tile] of this.lastTiles.entries()) {
        if (dirtyLights) {
          if (!dirtyLights.has(tile.lightIndex)) continue;
          const rect = tile.scissor;
          if (this.device.kind === "webgpu") {
            this.tileClear ??= new ShadowTileClear(this.device);
            this.tileClear.execute(rect);
          } else {
            this.device.setScissor?.(rect.x, rect.y, rect.width, rect.height);
            this.device.setScissorTest?.(true);
            try { this.device.clearRenderTarget?.([1, 1, 1, 1]); }
            finally { this.device.setScissorTest?.(false); }
          }
          if (!casters.length) continue;
        }
        const draw = prepared?.tiles.get(index);
        if (prepared && !draw) throw new RenderDeviceError("Prepared atlas depth is missing", "SHADOW_PREPARED_PLAN_MISSING", { tile: index });
        const pass = draw?.pass ?? new DepthPass(this.depthPassOptions(this.lastTileCasters?.[index] ?? casters, resolve, tile.drawViewProjection, cameraPosition, timeSeconds, tile.scissor, false, tile.lightIndex));
        if (draw) pass.executePrepared(draw.context, draw.plan);
        else pass.execute({ device: this.device, width: this.lastAtlasSize, height: this.lastAtlasSize });
        this.tileDrawCounts[index] = pass.drawCount;
      }
    } finally {
      this.device.setRenderTarget(prevTarget);
    }
  }

  private filterVariance(
    skip?: ReadonlySet<number>,
    dirtyLights?: ReadonlySet<number>,
    previousFilteredAtlas?: Texture,
    previousAtlasTarget?: RenderTarget | null
  ): void {
    if (this.config.filter === "vsm" && this.lastClipmap) {
      // Virtual levels keep their moment maps between frames: only the redrawn pages (grown by the blur radius) are
      // re-filtered; an invalidated level is filtered whole once.
      const radius = ((this.config.variance ?? DEFAULT_VARIANCE_SETTINGS).blurSamples - 1) / 2;
      this.variancePass ??= new VarianceShadowPass(this.device);
      for (const level of this.lastClipmap.levels) {
        const index = level.fit.index;
        const targetIndex = level.slot.target;
        const source = this.cascadeTargets[targetIndex]!;
        const size = source.height;
        const settings = sunVarianceSettings(this.config.variance, level.fit.viewProjection, size);
        // The level's own square: the whole target, or its half of a packed target.
        const x0 = level.slot.half === 1 ? size : 0;
        const full = { x: x0, y: 0, width: size, height: size };
        const grow = (r: { x: number; y: number; width: number; height: number }, gx: number, gy: number) => {
          const x = Math.max(x0, r.x - gx), y = Math.max(0, r.y - gy);
          return { x, y, width: Math.min(x0 + size, r.x + r.width + gx) - x, height: Math.min(size, r.y + r.height + gy) - y };
        };
        // A redrawn page changes the blur up to `radius` texels around it; the vertical pass then reads `radius` more rows
        // of the horizontal result. Taps clamp to the whole level (its half when packed), never to the page rectangle.
        const views = level.invalidated || !this.virtualVarianceReady.has(index)
          ? [{ rect: full, settings }]
          : level.rects.map(({ scissor }) => {
              const rect = grow(scissor, radius, radius);
              return { rect, settings, bounds: full, horizontalRect: grow(rect, 0, radius) };
            });
        this.filteredCascades.set(targetIndex, this.variancePass.filter(source, "cascade-" + targetIndex, views));
        const rects = views;
        this.virtualVarianceReady.add(index);
        this.variancePassCount += 2 * rects.length;
      }
    } else if (this.config.filter === "vsm") {
      for (const { index, viewProjection } of this.lastFits) {
        if (skip?.has(index)) continue;
        const source = this.cascadeTargets[index]!;
        const rect = { x: 0, y: 0, width: source.width, height: source.height };
        const settings = sunVarianceSettings(this.config.variance, viewProjection, source.width);
        this.variancePass ??= new VarianceShadowPass(this.device);
        this.filteredCascades.set(index, this.variancePass.filter(source, "cascade-" + index, [{ rect, settings }]));
        this.variancePassCount += 2;
      }
    }
    if (this.atlasTarget && this.lastTiles.some(tile => this.localVariance.has(tile.lightIndex))) {
      const canReuseAtlas = dirtyLights !== undefined
        && previousAtlasTarget === this.atlasTarget
        && previousFilteredAtlas !== undefined
        && !previousFilteredAtlas.disposed
        && previousFilteredAtlas.width === this.atlasTarget.width
        && previousFilteredAtlas.height === this.atlasTarget.height;
      if (canReuseAtlas) {
        if (dirtyLights.size === 0) {
          this.filteredAtlas = previousFilteredAtlas;
          return;
        }
        const dirtyViews = this.lastTiles
          .filter(tile => dirtyLights.has(tile.lightIndex))
          .map(tile => ({ rect: tile.scissor, settings: this.localVariance.get(tile.lightIndex) }));
        if (dirtyViews.length === 0) {
          this.filteredAtlas = previousFilteredAtlas;
          return;
        }
        this.variancePass ??= new VarianceShadowPass(this.device);
        this.filteredAtlas = this.variancePass.filter(this.atlasTarget, "atlas", dirtyViews);
        this.variancePassCount += 2 * dirtyViews.filter(view => view.settings).length;
        return;
      }
      this.variancePass ??= new VarianceShadowPass(this.device);
      const views = this.lastTiles.map(tile => ({ rect: tile.scissor, settings: this.localVariance.get(tile.lightIndex) }));
      this.filteredAtlas = this.variancePass.filter(this.atlasTarget, "atlas", views);
      this.variancePassCount += 2 * views.filter(view => view.settings).length;
    }
  }

  private frameUniforms(): Prd02ShadowFrameUniforms {
    const cascadeMatrices = new Float32Array(MAX_CASCADE_TEXTURES * 16);
    const cascadeSplits = new Float32Array(4).fill(1);
    const cascadeTexelWorld = new Float32Array(4);
    // Packed clipmap (5..8 levels): levels 4..7 go to `packedCascades` (the lookup chunk's `u_prd02Cascade*2`).
    const packed = this.lastFitSlots.some((slot) => slot.half !== undefined);
    const packedMatrices = packed ? new Float32Array(MAX_CASCADE_TEXTURES * 16) : undefined;
    const packedSplits = packed ? new Float32Array(4).fill(1) : undefined;
    const packedTexelWorld = packed ? new Float32Array(4) : undefined;
    for (const fit of this.lastFits.slice(0, packed ? 2 * MAX_CASCADE_TEXTURES : MAX_CASCADE_TEXTURES)) {
      const lane = fit.index & 3;
      const [matrices, splits, texels] = fit.index < 4 ? [cascadeMatrices, cascadeSplits, cascadeTexelWorld] : [packedMatrices!, packedSplits!, packedTexelWorld!];
      matrices.set(fit.viewProjection, lane * 16);
      splits[lane] = fit.splitFar;
      texels[lane] = fit.texelWorld;
    }
    // localShadowData packs 6 slots × vec4: [u0, v0, du, dv] atlas rect (1-texel
    // guard included) — the fragment shader offsets tile-space UVs by it.
    const localShadowData = new Float32Array(MAX_LOCAL_TILES * 4);
    const localShadowMatrices = new Float32Array(MAX_LOCAL_TILES * 16);
    const localShadowIndexData = new Float32Array(MAX_LOCAL_TILES * 4);
    const slots = this.lastSlots;
    const perLightShadowIndex = new Int32Array((slots ?? this.lastTiles).length * 2);
    for (const [i, slot] of (slots ?? []).entries()) {
      const size = this.lastAtlasSize;
      localShadowData.set([slot.rect.x / size, slot.rect.y / size, slot.rect.width / size, slot.rect.height / size], i * 4);
      localShadowMatrices.set(slot.matrix, i * 16);
      perLightShadowIndex.set([slot.lightIndex, i], i * 2);
      localShadowIndexData.set([slot.lightIndex, i, 0, 0], i * 4);
    }
    for (const [i, tile] of (slots ? [] : this.lastTiles).entries()) {
      const atlas = tile.allocation;
      localShadowData.set(
        [atlas.x / this.lastAtlasSize, atlas.y / this.lastAtlasSize, atlas.width / this.lastAtlasSize, atlas.height / this.lastAtlasSize],
        i * 4
      );
      localShadowMatrices.set(tile.viewProjection, i * 16);
      perLightShadowIndex.set([tile.lightIndex, i], i * 2);
      localShadowIndexData.set([tile.lightIndex, i, 0, 0], i * 4);
    }
    const cascadeTextures: (Texture | null)[] = [];
    for (let i = 0; i < MAX_CASCADE_TEXTURES; i += 1) {
      const target = this.cascadeTargets[i];
      cascadeTextures.push(this.filteredCascades.get(i) ?? (target ? (this.device.kind === "webgpu" ? target.colorTexture : target.depthTexture ?? null) : null));
    }
    return {
      cascadeTexture: cascadeTextures[0] ?? null,
      cascadeTextures,
      cascadeMatrices,
      cascadeSplits,
      cascadeTexelWorld,
      atlasTexture: this.filteredAtlas ?? (this.atlasTarget ? (this.device.kind === "webgpu" ? this.atlasTarget.colorTexture : this.atlasTarget.depthTexture ?? null) : null),
      localShadowData,
      localShadowMatrices,
      localShadowIndexData,
      perLightShadowIndex,
      mapSize: this.config.mapSize,
      ...(slots ? { localShadowSlots: slots } : {}),
      ...(packed ? { packedCascades: { levels: this.lastFits.length, matrices: packedMatrices!, splits: packedSplits!, texelWorld: packedTexelWorld! } } : {})
    };
  }
}

export function createShadowSystem(device: RenderDevice, config: ShadowSystemConfigInput): Prd02ShadowSystem {
  return new Prd02ShadowSystem(device, config);
}

interface CascadeCasterCullEntry {
  readonly caster: RenderItem;
  readonly alwaysKeep: boolean;
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
  readonly hx: number;
  readonly hy: number;
  readonly hz: number;
  readonly footprintRadius: number;
  /** The depth program bends it with the wind every frame. */
  readonly wind?: true;
}

/**
 * Quality-tier sub-texel shadow caster diameter threshold `k`:
 * casters with `2 * r_world < k * fit.texelWorld` sub-sample below ~1.5–3 texels
 * and cause shimmering shadow acne without contributing coherent silhouettes.
 */
export function cascadeSubTexelThreshold(
  tier: AuraQualityTierSettings | "pcf2" | "pcf3" | "pcf5" | "low" | "medium" | "high" | "ultra" | undefined
): number {
  const key = typeof tier === "string" ? tier : tier?.shadow?.filter;
  if (key === "pcf2" || key === "low") return 3.0; // low
  if (key === "pcf3" || key === "medium") return 2.25; // medium
  return 1.5; // high / ultra / pcf5
}

const staticBatchMaxInstScaleCache = new WeakMap<object, { readonly revision: number; readonly maxScale: number }>();

function maxInstanceWorldRadius(caster: RenderItem): number {
  const lb = caster.geometry?.bounds;
  if (!lb) return NaN;
  const localR = 0.5 * Math.hypot(lb.max[0] - lb.min[0], lb.max[1] - lb.min[1], lb.max[2] - lb.min[2]);
  if (!(localR > 0) || !Number.isFinite(localR)) return localR;
  const m = caster.modelMatrix;
  let modelScale = 1;
  if (m && m.length >= 16) {
    modelScale = Math.max(
      Math.hypot(m[0]!, m[1]!, m[2]!),
      Math.hypot(m[4]!, m[5]!, m[6]!),
      Math.hypot(m[8]!, m[9]!, m[10]!)
    );
    if (!Number.isFinite(modelScale)) return NaN;
  }
  const transforms = caster.instanceTransforms;
  if (!transforms || transforms.length < 16) return localR * modelScale;
  const staticBatch = staticInstanceBatchFor(transforms);
  if (staticBatch && !staticBatch.disposed && staticBatch.matrices === transforms) {
    const cached = staticBatchMaxInstScaleCache.get(staticBatch);
    if (cached && cached.revision === staticBatch.sourceRevision) {
      return localR * modelScale * cached.maxScale;
    }
  }
  let maxInstScaleSq = 0;
  const n = Math.floor(transforms.length / 16);
  for (let i = 0; i < n; i += 1) {
    const o = i * 16;
    const s0 = transforms[o]! * transforms[o]! + transforms[o + 1]! * transforms[o + 1]! + transforms[o + 2]! * transforms[o + 2]!;
    const s1 = transforms[o + 4]! * transforms[o + 4]! + transforms[o + 5]! * transforms[o + 5]! + transforms[o + 6]! * transforms[o + 6]!;
    const s2 = transforms[o + 8]! * transforms[o + 8]! + transforms[o + 9]! * transforms[o + 9]! + transforms[o + 10]! * transforms[o + 10]!;
    const smax = s0 > s1 ? (s0 > s2 ? s0 : s2) : (s1 > s2 ? s1 : s2);
    if (!Number.isFinite(smax)) return NaN;
    if (smax > maxInstScaleSq) maxInstScaleSq = smax;
  }
  const maxScale = Math.sqrt(maxInstScaleSq);
  if (staticBatch && !staticBatch.disposed && staticBatch.matrices === transforms) {
    staticBatchMaxInstScaleCache.set(staticBatch, { revision: staticBatch.sourceRevision, maxScale });
  }
  return localR * modelScale * maxScale;
}

const DEFAULT_CASTER_VARIANT_KEY: ShadowCasterVariantKey = {
  skinning: 0,
  skinningTexture: false,
  morphTargets: false,
  instanced: false,
  batched: false,
  alphaTest: false,
  alphaHash: false,
  doubleSided: false,
  features: {}
};

export function buildCascadeCasterCullEntries(
  casters: readonly RenderItem[],
  resolve: (item: RenderItem) => ShadowCasterVariantKey = () => DEFAULT_CASTER_VARIANT_KEY,
  depthFeatures: readonly DepthVariantFeature[] = []
): readonly CascadeCasterCullEntry[] {
  const entries: CascadeCasterCullEntry[] = [];
  for (const caster of casters) {
    const variant = resolve(caster);
    const hasCustomDeform = depthFeatures.some(
      (feature) =>
        variant.features[feature.id] !== undefined &&
        feature.hooks.includes("vertex:deform") &&
        feature.id !== "prd06.deform" &&
        !isRegisteredStockPrd10WindDeform(feature)
    );
    // A `castShadow` custom-material caster draws with the author's own vertex
    // stage, so its geometry bounds say nothing about where it lands.
    if (
      caster.frustumCulled === false ||
      customDepthShaderKeyOf(caster.material) !== undefined ||
      caster.morphTargets !== undefined ||
      caster.morphWeights !== undefined ||
      (caster as { readonly multiDraw?: unknown }).multiDraw !== undefined ||
      hasCustomDeform
    ) {
      entries.push({ caster, alwaysKeep: true, cx: 0, cy: 0, cz: 0, hx: 0, hy: 0, hz: 0, footprintRadius: NaN });
      continue;
    }
    const wb = itemWorldBounds(caster);
    if (!wb) {
      entries.push({ caster, alwaysKeep: true, cx: 0, cy: 0, cz: 0, hx: 0, hy: 0, hz: 0, footprintRadius: NaN });
      continue;
    }
    const hasWind = variant.features["prd10.wind"] !== undefined;
    const inflate = hasWind ? 1.15 : 1.0;
    const windPad = hasWind ? 0.35 : 0;
    const cx = 0.5 * (wb.min[0] + wb.max[0]);
    const cy = 0.5 * (wb.min[1] + wb.max[1]);
    const cz = 0.5 * (wb.min[2] + wb.max[2]);
    const rawHx = 0.5 * (wb.max[0] - wb.min[0]);
    const rawHy = 0.5 * (wb.max[1] - wb.min[1]);
    const rawHz = 0.5 * (wb.max[2] - wb.min[2]);
    const hx = rawHx * inflate + windPad;
    const hy = rawHy * inflate + windPad;
    const hz = rawHz * inflate + windPad;
    const footprintRadius =
      caster.instanceTransforms && caster.instanceTransforms.length >= 32
        ? maxInstanceWorldRadius(caster)
        : Math.hypot(rawHx, rawHy, rawHz);
    entries.push({ caster, alwaysKeep: false, cx, cy, cz, hx, hy, hz, footprintRadius, ...(hasWind ? { wind: true as const } : {}) });
  }
  return entries;
}

/**
 * Block plan: the casters each local tile draws. A caster is left out of a tile when its bounds lie past the light's
 * far plane or wholly outside one of the tile frustum's four side planes; casters without usable bounds are kept.
 */
export function cullCastersPerLocalTile(
  tiles: readonly AtlasTile[],
  lights: readonly ShadowSystemLocalLight[],
  entries: readonly CascadeCasterCullEntry[]
): (readonly RenderItem[])[] {
  const byIndex = new Map(lights.map((light) => [light.shadowIndex, light]));
  return tiles.map((tile) => {
    const light = byIndex.get(tile.lightIndex);
    if (!light) return entries.map((entry) => entry.caster);
    const m = tile.viewProjection;
    const kept: RenderItem[] = [];
    // The shadow far plane is axial, even on a cube face. Only the light's
    // attenuation range is radial. A radial test against far loses seam casters.
    const row = (r: number) => [m[r]!, m[4 + r]!, m[8 + r]!, m[12 + r]!] as const;
    const w = row(3);
    const planes = [row(0), row(1), row(2)].flatMap(axis => [
      axis, [w[0] - axis[0], w[1] - axis[1], w[2] - axis[2], w[3] - axis[3]] as const
    ]);
    for (const entry of entries) {
      if (entry.alwaysKeep) {
        kept.push(entry.caster);
        continue;
      }
      const radius = Math.hypot(entry.hx, entry.hy, entry.hz);
      let outside = light.range > 0 && Math.hypot(entry.cx - light.position[0], entry.cy - light.position[1], entry.cz - light.position[2]) - radius > light.range;
      for (const [x, y, z, offset] of planes) {
        const extent = Math.abs(x) * entry.hx + Math.abs(y) * entry.hy + Math.abs(z) * entry.hz;
        const center = x * entry.cx + y * entry.cy + z * entry.cz + offset;
        if (center + extent < -1e-6 * (1 + Math.abs(offset) + extent)) {
          outside = true;
          break;
        }
      }
      if (!outside || !Number.isFinite(radius)) kept.push(entry.caster);
    }
    return kept;
  });
}

export function filterCastersForCascade(
  entries: readonly CascadeCasterCullEntry[],
  fit: DirectionalCascadeFit,
  subTexelK: number
): readonly RenderItem[] {
  const vp = fit.drawViewProjection;
  const v0 = vp[0]!, v1 = vp[1]!, v2 = vp[2]!;
  const v4 = vp[4]!, v5 = vp[5]!, v6 = vp[6]!;
  const v8 = vp[8]!, v9 = vp[9]!, v10 = vp[10]!;
  const v12 = vp[12]!, v13 = vp[13]!, v14 = vp[14]!;
  const av0 = Math.abs(v0), av1 = Math.abs(v1), av2 = Math.abs(v2);
  const av4 = Math.abs(v4), av5 = Math.abs(v5), av6 = Math.abs(v6);
  const av8 = Math.abs(v8), av9 = Math.abs(v9), av10 = Math.abs(v10);
  const minDiameter = Number.isFinite(fit.texelWorld) && fit.texelWorld > 0 ? subTexelK * fit.texelWorld : 0;
  const kept: RenderItem[] = [];
  for (const entry of entries) {
    if (entry.alwaysKeep) {
      kept.push(entry.caster);
      continue;
    }
    const { caster, cx, cy, cz, hx, hy, hz, footprintRadius } = entry;
    const nx = v0 * cx + v4 * cy + v8 * cz + v12;
    const ny = v1 * cx + v5 * cy + v9 * cz + v13;
    const nz = v2 * cx + v6 * cy + v10 * cz + v14;
    const ex = av0 * hx + av4 * hy + av8 * hz;
    const ey = av1 * hx + av5 * hy + av9 * hz;
    const ez = av2 * hx + av6 * hy + av10 * hz;
    if (Number.isFinite(nx + ny + nz + ex + ey + ez)) {
      if (nx + ex < -1 || nx - ex > 1 || ny + ey < -1 || ny - ey > 1 || nz + ez < -1 || nz - ez > 1) {
        continue;
      }
    }
    if (
      minDiameter > 0 &&
      !(caster.skinning !== undefined && fit.index === 0) &&
      footprintRadius > 0 &&
      Number.isFinite(footprintRadius) &&
      2 * footprintRadius < minDiameter
    ) {
      continue;
    }
    kept.push(caster);
  }
  return kept;
}
