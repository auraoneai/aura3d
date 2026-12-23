import { qrGeneratedProgramsOn } from "../renderer/qrSubFlags";
import { programCacheSlot } from "../contracts/program";
/**
 * T0-26 — real consumer for the PRD-02 shadow system (flag A3D_QR_LIGHTING).
 *
 * The `a3d_prd02_shadow_lookup` chunk has no forward program yet (it arrives
 * with the C-02 generator path), so binding `u_prd02*` uniforms alone produced
 * no visible shadow while the flag path also disabled the legacy shadow map.
 * Until then this bridge renders the prd02 sun cascades (stable-fit CSM from
 * `Prd02ShadowSystem`) and hands them to the legacy forward shader as
 * `ForwardShadowMapOptions` (`u_shadowMapTexture` + per-cascade light
 * matrices). Cascades are allocated only when a forward consumer exists:
 *   - a material declaring the lookup chunk (`u_prd02CascadeCompare0`) → the
 *     `prd02.shadows` contributor renders and binds (no bridge);
 *   - otherwise shadow-receiving forward items → the bridge renders here.
 *
 * Inputs come from the compiled RenderSource: `source.shadow.prd02Shadows`
 * (compiler/shadows.ts) for the config and `source.collectedLights` for the
 * sun, falling back to the scene graph only when the source carries neither.
 * Flag off never reaches this module (ShadowOrchestration legacy path).
 *
 * GU47 eint (E-B handoff EB-3): the shadowed spot / point lights of
 * `source.collectedLights` (E-B's multi-caster selection) render into the
 * PRD-02 local atlas in the same update and reach the forward pass as
 * `ForwardShadowMapOptions.localShadows`, which the generated forward program
 * samples per light (`program/chunks/shadow_forward.glsl.ts` `shadow_local`).
 */

import type { Camera } from "@aura3d/scene";
import type { ForwardLocalShadowOptions, ForwardShadowMapOptions } from "../ForwardPass";
import { isLightVisibleInHierarchy, type CollectedLight } from "../LightCollector";
import type { RenderDevice } from "../RenderDevice";
import { Sampler } from "../Sampler";
import { createPoissonDiskShadowKernel, createShadowFilterKernel, type ShadowFilterKernel } from "../ShadowMap";
import { localShadowFilter, MAX_SHADOW_SOFTNESS_TEXELS } from "./ReceiverFilter";
import { AREA_SHADOW_PCSS_FLOATS, areaEmitterHalfExtents, areaEmitterKernelShape, areaEmitterTileAxes, areaShadowLimits, areaShadowTapTier, areaShadowUsesPcss } from "./AreaShadowPcss";
import { isShadowPcfTapTier } from "./ShadowFilterTier";
import { TextureBinding } from "../TextureBinding";
import type { QrFlags } from "../contracts/core";
import type { AuraQualityTierSettings } from "../contracts/quality";
import { QUALITY_TIERS } from "../contracts/quality";
import type { RenderItem } from "../contracts/renderItem";
import type { RenderSource } from "../contracts/renderSource";
import { prd02SubFlagOff, readPrd02KillSwitches, SUB_FLAG_CSM } from "../passes/Prd02SubFlags";
import { rayTracedSunShadowsActive } from "./rayTracedActive";
import { sceneFromSource } from "../renderer/RenderShared";
import { Prd02ShadowSystem, type Prd02ShadowFrameUniforms, type ShadowSystemConfigInput, type ShadowSystemLocalLight } from "./ShadowSystem";
import { cameraDepthOf, clipRangeFromViewProjection, type CascadeFitterCameraDepth } from "./DirectionalCascadeFitter";
import { VSM_MAX_SAMPLED_LEVELS } from "./VirtualShadowClipmap";
import { runtimeQualityDeviceStateFor } from "../quality/RuntimeQualityGovernor";
import {
  contactHardeningReceiver,
  DISABLED_CONTACT_HARDENING_RECEIVER,
  type ContactHardeningConfig
} from "./ContactHardening";
import { recordLocalShadowReceivers } from "./Prd02ShadowDiagnostics";
import { frozenShadowKey, recordShadowRender, reusableShadowFrame, shadowUpdateRequestOf, shadowUpdateStats, type ShadowUpdateStats } from "./ShadowUpdatePolicy";
import {
  prd02ShadowSystemDiagnostics,
  recordPrd02ShadowDiagnostics,
  type Prd02ShadowDiagnostics
} from "./Prd02ShadowDiagnostics";

/** Uniform the `a3d_prd02_shadow_lookup` chunk declares (C-11); marks a lookup consumer. */
export const PRD02_SHADOW_LOOKUP_UNIFORM = "u_prd02CascadeCompare0";

const DEFAULT_NORMAL_BIAS_TEXELS = 1.5;
/** Constant depth bias for the legacy compare when no bias is authored. */
const BRIDGE_AUTO_DEPTH_BIAS = 0.001;
// The receiver normal offset (C-11 normalBias) carries most of the acne
// protection, as three's shadow.normalBias does; a 1.5 slope term on top of it
// over-biased grazing receivers and dropped self-shadowing (prd02-15 S3).
const BRIDGE_SLOPE_BIAS = 0.5;

type SourceLike = RenderSource | Iterable<RenderItem> | unknown;

interface Prd02ShadowsConfigLike {
  readonly variance?: ShadowSystemConfigInput["variance"];
  readonly enabled?: boolean;
  readonly mapSize?: number;
  readonly requestedCascadeCount?: number;
  readonly cascadeReductionReason?: string;
  readonly blend?: number;
  readonly cascades?: number;
  readonly maxDistance?: number;
  readonly splitLambda?: number;
  readonly filter?: string;
  readonly strength?: number;
  readonly bias?: number;
  readonly normalBias?: number;
  readonly autoBias?: boolean;
  readonly normalBiasUnits?: "texel" | "world";
  readonly pcfTapTier?: number;
  readonly softness?: number;
  readonly filterQuality?: import("./ReceiverFilter").ShadowFilterQuality;
  readonly fit?: ShadowSystemConfigInput["fit"];
  /** `defaulted`: turned on by the 6.0 visual defaults, not authored, so the runtime governor may step it down. */
  readonly contactHardening?: { readonly lightSize?: number; readonly defaulted?: boolean; readonly maxRadiusTexels?: number; readonly balanced?: boolean; readonly economy?: boolean };
  /** `shadows.vsm`: the sun renders as a virtual-shadow-map clipmap (`VirtualShadowClipmap.ts`). */
  readonly vsm?: ShadowSystemConfigInput["vsm"];
  /** `shadows.atlas`: local atlas edge, tile sizes and budget. */
  readonly atlas?: ShadowSystemConfigInput["atlas"];
}

interface ShadowOptionsLike {
  readonly enabled?: boolean;
  readonly size?: number;
  readonly cascadeCount?: number;
  readonly cascadeLambda?: number;
  readonly filter?: string;
  readonly strength?: number;
  readonly bias?: number;
  readonly prd02Shadows?: Prd02ShadowsConfigLike;
}

function shadowOptionsOf(source: SourceLike): ShadowOptionsLike | undefined {
  if (!source || typeof source !== "object" || Symbol.iterator in (source as object)) return undefined;
  const shadow = (source as { shadow?: unknown }).shadow;
  if (shadow === true) return {};
  return shadow && typeof shadow === "object" ? (shadow as ShadowOptionsLike) : undefined;
}

function clampCascades(value: number, max = 4): ShadowSystemConfigInput["cascades"] {
  return Math.min(max, Math.max(1, Math.round(value))) as ShadowSystemConfigInput["cascades"];
}

/**
 * PRD-02 §6.4 config: the compiler's `prd02Shadows` when present (T0-26),
 * else the legacy RendererShadowOptions mapped onto the tier defaults.
 */
export function prd02ShadowConfig(
  source: SourceLike,
  flags: QrFlags,
  tier: AuraQualityTierSettings,
  cameraFar: number | undefined
): ShadowSystemConfigInput {
  const options = shadowOptionsOf(source);
  const compiled = options?.prd02Shadows;
  const kill = readPrd02KillSwitches(source);
  const csmOn = kill.csm && !prd02SubFlagOff(flags, SUB_FLAG_CSM);
  const requestedFilter = compiled?.filter ?? (options?.filter === "none" ? "hard" : "pcf");
  // `shadowFilter=legacy-grid` keeps the unfiltered single tap (§6.5); every
  // soft filter maps to the filtered compare pipeline.
  const filter: ShadowSystemConfigInput["filter"] =
    kill.shadowFilter === "legacy-grid" || requestedFilter === "hard" ? "hard"
      : requestedFilter === "vsm" ? "vsm" : requestedFilter === "pcss" ? "pcss" : "pcf";
  const fit = fixedShadowBoxOf(compiled?.fit);
  // A fixed `shadow.fit` box is one cascade by definition (5.7.0).
  const request = compiled?.requestedCascadeCount ?? compiled?.cascades ?? options?.cascadeCount ?? tier.shadow.cascades;
  // `shadows.vsm` with a fixed box caches the box's pages (one level); with cascades it is the clipmap of every requested
  // level (1..8, VSM_MAX_SAMPLED_LEVELS; five to eight pack two levels per texture). Split cascades stay at four.
  const vsm = compiled?.vsm && Number.isFinite(compiled.vsm.levels) && compiled.vsm.levels >= 1 ? compiled.vsm : undefined;
  const cascades = fit || !csmOn ? 1 : vsm ? clampCascades(vsm.levels, VSM_MAX_SAMPLED_LEVELS) : clampCascades(compiled?.cascades ?? request);
  const far = cameraFar ?? 200;
  return {
    enabled: (compiled?.enabled ?? true) && options?.enabled !== false,
    mapSize: compiled?.mapSize ?? options?.size ?? tier.shadow.mapSize,
    cascades,
    requestedCascadeCount: request,
    ...(request > cascades ? { cascadeReductionReason: fit ? "fixed-fit" : !csmOn ? "csm-disabled" : compiled?.cascadeReductionReason ?? "cascade-limit" } : {}),
    blend: compiled?.blend ?? 0,
    maxDistance: compiled?.maxDistance !== undefined ? Math.min(far, compiled.maxDistance) : far,
    splitLambda: compiled?.splitLambda ?? options?.cascadeLambda ?? 0.6,
    filter,
    ...(filter === "vsm" && compiled?.variance ? { variance: compiled.variance } : {}),
    strength: compiled?.strength ?? options?.strength ?? 1,
    bias: compiled?.bias ?? options?.bias ?? 0,
    autoBias: compiled?.autoBias ?? (compiled?.bias === undefined && options?.bias === undefined),
    normalBiasUnits: compiled?.normalBiasUnits ?? "texel",
    normalBias: compiled?.normalBias ?? DEFAULT_NORMAL_BIAS_TEXELS,
    ...(compiled?.filterQuality ? { filterQuality: compiled.filterQuality } : {}),
    ...(isShadowPcfTapTier(compiled?.pcfTapTier) ? { pcfTapTier: compiled.pcfTapTier } : {}),
    ...(typeof compiled?.softness === "number" && Number.isFinite(compiled.softness) ? { softness: compiled.softness } : {}),
    ...(fit ? { fit } : {}),
    ...(vsm ? { vsm } : {}),
    ...(compiled?.atlas ? { atlas: compiled.atlas } : {}),
    // Contact hardening needs a soft filter; `softness` is then the radius at the contact point.
    ...(filter !== "hard" && filter !== "vsm" && compiled?.softness !== 0 && (filter === "pcss" || (compiled?.contactHardening?.lightSize ?? 0) > 0)
      ? { contactHardening: {
          lightSize: compiled?.contactHardening?.lightSize ?? 0.05,
          ...(compiled?.contactHardening?.maxRadiusTexels !== undefined ? { maxRadiusTexels: compiled.contactHardening.maxRadiusTexels } : {}),
          ...(compiled?.filterQuality === "balanced" || (!compiled?.filterQuality && compiled?.contactHardening?.balanced)
            ? { balanced: true }
            : compiled?.filterQuality === "economy" || (!compiled?.filterQuality && compiled?.contactHardening?.economy)
              ? { economy: true }
              : {}),
          ...(compiled?.softness !== undefined ? { minRadiusTexels: Math.min(8, compiled.softness) } : {})
        } }
      : {})
  };
}

/** The compiled `shadow.fit` box when it is well formed (the compiler validates authored values), else undefined. */
function fixedShadowBoxOf(fit: Prd02ShadowsConfigLike["fit"]): ShadowSystemConfigInput["fit"] {
  if (!fit || typeof fit !== "object") return undefined;
  const { center, halfExtents, depth } = fit;
  if (!Array.isArray(center) || center.length < 3 || !center.every(Number.isFinite)) return undefined;
  if (!Array.isArray(halfExtents) || !(halfExtents[0]! > 0) || !(halfExtents[1]! > 0) || !halfExtents.every(Number.isFinite)) return undefined;
  if (depth !== undefined && (!(depth > 0) || !Number.isFinite(depth))) return undefined;
  return fit;
}

/** Half-angle of a rect area light's shadow tile: receivers within 60 degrees of the emitter normal are shadowed. */
export const RECT_SHADOW_HALF_ANGLE = Math.PI / 3;
/** Shadow tile depth range of a rect area light without a finite range, metres. */
export const RECT_SHADOW_DEFAULT_RANGE = 40;
/** Local shadow tile edge on the Low tier (the default tile is 256 px). */
export const LOW_TIER_LOCAL_TILE_SIZE = 128;

/**
 * A shadow-casting spot / point / rect light of the compiled source and its PRD-02 shadow-system input. A two-sided
 * rect light yields two entries: its front tile (along the light's direction) and, right after it, its back tile
 * (`back: true`, the opposite direction). Receivers pick the tile by the side of the emitter plane they are on.
 */
export interface Prd02LocalShadowLight {
  readonly input: ShadowSystemLocalLight;
  readonly light: CollectedLight;
  readonly back?: boolean;
}

/**
 * Visible shadow-casting spot / point lights of `source.collectedLights`, in collected order (`shadowIndex` 0, 1, ...).
 * Engine scenes mark them with E-B's multi-caster selection (`resolveProductionShadowCasterIndices`, capped by the
 * tier's `localShadowLights`). Empty for sources without collected lights and with `?a3dLighting=atlas=off`.
 */
export function prd02LocalShadowLights(source: SourceLike): readonly Prd02LocalShadowLight[] {
  if (!source || typeof source !== "object" || Symbol.iterator in (source as object)) return [];
  const collected = (source as { collectedLights?: Iterable<CollectedLight> }).collectedLights;
  if (collected === undefined || !readPrd02KillSwitches(source).atlas) return [];
  const root = sceneFromSource(source as RenderSource)?.root;
  const out: Prd02LocalShadowLight[] = [];
  for (const light of collected) {
    if (!light.castsShadow || !isLightVisibleInHierarchy(light.source, root)) continue;
    if (light.kind !== "spot" && light.kind !== "point" && light.kind !== "rect-area") continue;
    // A rect area light casts from its centre along its normal through a spot-style tile (RECT_SHADOW_HALF_ANGLE); a
    // two-sided panel adds the opposite tile right after it.
    const rect = light.kind === "rect-area";
    const sides = rect && light.twoSided === true ? [false, true] : [false];
    for (const back of sides) out.push({
      light,
      ...(back ? { back: true } : {}),
      input: {
        shadowIndex: out.length,
        kind: light.kind === "point" ? "point" : "spot",
        position: light.position,
        direction: light.kind === "point" ? [0, -1, 0] : back ? [-light.direction[0], -light.direction[1], -light.direction[2]] : light.direction,
        range: rect ? (light.range > 0 ? light.range : RECT_SHADOW_DEFAULT_RANGE) : light.range,
        ...(light.kind === "spot" ? { outerAngleRadians: light.spotAngle } : rect ? { outerAngleRadians: RECT_SHADOW_HALF_ANGLE } : {}),
        ...(light.localShadow?.variance ? { variance: light.localShadow.variance } : {}),
        // Per-light local shadows: one atlas block per light, sized and clipped by the light's own settings.
        ...(light.localShadow && !light.localShadow.sharedTile ? {
          cubeBlock: true,
          ...(light.localShadow.mapSize !== undefined ? { size: light.localShadow.mapSize } : {}),
          ...(light.localShadow.mapHeight !== undefined ? { height: light.localShadow.mapHeight } : {}),
          ...(light.localShadow.near !== undefined ? { near: light.localShadow.near } : {}),
          ...(light.localShadow.far !== undefined ? { far: light.localShadow.far } : {}),
          ...(light.localShadow.focus !== undefined ? { focus: light.localShadow.focus } : {})
        } : {})
      }
    });
  }
  return out;
}

/** Normalized direction of the first visible shadow-casting sun. */
export function prd02SunDirection(source: SourceLike): readonly [number, number, number] | null {
  const scene = source && typeof source === "object" ? sceneFromSource(source as RenderSource) : undefined;
  const collected = source && typeof source === "object" && !(Symbol.iterator in (source as object))
    ? (source as { collectedLights?: Iterable<CollectedLight> }).collectedLights
    : undefined;
  let direction: readonly [number, number, number] | null = null;
  if (collected !== undefined) {
    for (const light of collected) {
      if (light.kind !== "directional" || !light.castsShadow) continue;
      if (!isLightVisibleInHierarchy(light.source, scene?.root)) continue;
      direction = light.direction;
      break;
    }
  } else {
    const sun = scene?.collectLights().find(
      (light) => isLightVisibleInHierarchy(light, scene.root) && light.castsShadow && light.kind === "directional"
    ) as { getDirection?: () => readonly [number, number, number] } | undefined;
    direction = sun?.getDirection?.() ?? null;
  }
  if (!direction) return null;
  const length = Math.hypot(direction[0], direction[1], direction[2]);
  if (!Number.isFinite(length) || length === 0) return null;
  return [direction[0] / length, direction[1] / length, direction[2] / length];
}

/** Custom shaders (and every material without generated programs) sample one cascade per item; generated and graph ones choose per fragment. */
function singleLevelReceiver(item: RenderItem): boolean {
  const graph = (baseMaterialOf(item) as { readonly graphMaterial?: boolean } | undefined)?.graphMaterial;
  return graph !== true && (graph === false || !programCacheSlot.provided);
}

function baseMaterialOf(item: RenderItem): { readonly requiredUniforms?: readonly string[] } | undefined {
  const material = item.material as { baseMaterial?: unknown; requiredUniforms?: readonly string[] } | undefined;
  if (!material) return undefined;
  return (material.baseMaterial ?? material) as { readonly requiredUniforms?: readonly string[] };
}

/** True when a forward program samples the prd02 lookup chunk (C-02 generator path). */
export function prd02LookupConsumerExists(items: readonly RenderItem[]): boolean {
  return items.some((item) => baseMaterialOf(item)?.requiredUniforms?.includes(PRD02_SHADOW_LOOKUP_UNIFORM) === true);
}

/**
 * One `Prd02ShadowSystem` per device, shared by the bridge and the contributor;
 * recreated when the resolved config changes (map size / cascades / filter).
 */
const shadowSystems = new WeakMap<RenderDevice, { config: ShadowSystemConfigInput; key: string; system: Prd02ShadowSystem }>();
/**
 * Off-frame captures (live reflection surfaces) render their own maps fitted to the capture camera. They get a
 * separate system so a capture never overwrites, reuses or re-keys the main frame's maps.
 */
const captureShadowSystems = new WeakMap<RenderDevice, { config: ShadowSystemConfigInput; key: string; system: Prd02ShadowSystem }>();

/**
 * The config fields that shape the system's targets, fits and depth programs. Receiver-side sampling values
 * (strength, bias, normalBias, PCF tap tier) only reach the forward shader, and normalBias follows the camera every
 * frame; keying on them rebuilt the system, its shader library and every depth program each frame.
 */
export function shadowSystemStructuralKey(config: ShadowSystemConfigInput): string {
  return `${config.enabled}|${config.maxDistance}|${config.splitLambda}|${config.blend ?? 0}|${config.filter}`;
}

export function shadowSystemForDevice(device: RenderDevice, config: ShadowSystemConfigInput, capture = false): Prd02ShadowSystem {
  const cache = capture ? captureShadowSystems : shadowSystems;
  const existing = cache.get(device);
  const key = shadowSystemStructuralKey(config);
  if (existing && existing.key === key) {
    if (existing.config !== config) {
      try {
        existing.system.retune(config);
        existing.config = config;
        return existing.system;
      } catch (error) {
        if ((error as { code?: string })?.code !== "SHADOW_CONFIG_STRUCTURAL_CHANGE") throw error;
      }
    } else {
      return existing.system;
    }
  }
  existing?.system.dispose();
  const system = new Prd02ShadowSystem(device, config);
  cache.set(device, { config, key, system });
  return system;
}

/** A frame the bridge already rendered; the contributor publishes it instead of re-rendering. */
export interface Prd02BridgedShadowFrame {
  readonly uniforms: Prd02ShadowFrameUniforms;
  readonly config: ShadowSystemConfigInput;
  readonly system: Prd02ShadowSystem;
  readonly reused?: boolean;
}

const bridgedFrames = new WeakMap<RenderDevice, Prd02BridgedShadowFrame>();

interface FrozenViews {
  readonly layout: string;
  readonly sun: string;
  readonly locals: readonly string[];
  readonly lights: readonly object[];
  readonly receivers: string;
}
const frozenViews = new WeakMap<Prd02ShadowSystem, FrozenViews>();
/** Last bridge outcome per device ("rendered" or the bail-out reason) — lane-page GPU evidence. */
const bridgeReasons = new WeakMap<RenderDevice, string>();

/** Device the bridge last ran on (lane pages cannot always reach the renderer). */
let lastBridgeDevice: RenderDevice | null = null;

/** The device the bridge last ran on (lane-page GPU evidence probes). */
export function prd02LastBridgeDevice(): RenderDevice | null {
  return lastBridgeDevice;
}

/** Last bridge outcome for `device` (default: the last bridged device): "rendered", a bail-out reason, or "never-ran". */
export function prd02ShadowBridgeReason(device: RenderDevice | null = lastBridgeDevice): string {
  return device ? bridgeReasons.get(device) ?? "never-ran" : "never-ran";
}

/**
 * GPU evidence probe for the lane page: cascade depth statistics of the
 * bridge's shadow system on `device` (empty before the bridge first runs).
 */
export function prd02ShadowDepthProbe(device: RenderDevice | null = lastBridgeDevice): ReturnType<Prd02ShadowSystem["readCascadeDepthStats"]> {
  return device ? shadowSystems.get(device)?.system.readCascadeDepthStats() ?? [] : [];
}



/** Shadow map draws and reuses of `device` (default: the last bridged device); null before its first shadowed frame. */
export function prd02ShadowUpdateStats(device: RenderDevice | null = lastBridgeDevice): ShadowUpdateStats | null {
  return shadowUpdateStats(device);
}

/** Consume (and clear) the bridged frame for `device`, if the bridge ran this frame. */
export function takePrd02BridgedShadowFrame(device: RenderDevice): Prd02BridgedShadowFrame | null {
  const frame = bridgedFrames.get(device) ?? null;
  bridgedFrames.delete(device);
  return frame;
}

/**
 * The renderer hands `executeRendererShadowMap` only a concrete `Camera`;
 * compiled sources render through a structural CameraLike and frame items
 * reach the shadow step pre-filtered to casters. The `prd02.shadows`
 * contributor's collect phase (which runs first, with the C-01 frame context)
 * records the frame camera and whether ANY frame item — casters or not —
 * declares the lookup chunk.
 */
interface Prd02FrameObservation {
  readonly camera: { readonly viewProjectionMatrix: Float32Array | readonly number[]; readonly near?: number; readonly far?: number; readonly position?: readonly [number, number, number]; readonly depth?: CascadeFitterCameraDepth } | null;
  readonly lookupConsumer: boolean;
}

const frameObservations = new WeakMap<RenderDevice, Prd02FrameObservation>();

export function recordPrd02FrameObservation(device: RenderDevice, observation: Prd02FrameObservation): void {
  frameObservations.set(device, observation);
}

function takeFrameObservation(device: RenderDevice): Prd02FrameObservation | undefined {
  const observation = frameObservations.get(device);
  frameObservations.delete(device);
  return observation;
}

const NEAREST_CLAMP = new Sampler({
  minFilter: "nearest",
  magFilter: "nearest",
  addressU: "clamp-to-edge",
  addressV: "clamp-to-edge"
});

export interface Prd02BridgeInput {
  readonly device: RenderDevice;
  readonly source: SourceLike;
  /** Shadow casters (items with `castShadow !== false`). */
  readonly items: readonly RenderItem[];
  readonly camera: Camera | undefined;
  /** Eye selected for the forward pass, including source overrides. */
  readonly cameraPosition?: readonly [number, number, number];
  /** The frame time used by forward and shadow vertex displacement. */
  readonly timeSeconds?: number;
  /**
   * #1141: the renderer's resolved frame camera (VP + eye). Production-runtime
   * frames render through a structural CameraLike, so `camera` is undefined
   * and the contributor observation may be absent; without this the bridge
   * skipped and the flag path rendered no sun shadow map at all.
   */
  readonly frameCamera?: Prd02BridgeFrameCamera;
  /**
   * Every visible item of the frame. With `device.skipUnusedShadowCascades` (set for `quality: "auto"` and `"cinematic"`, never `"production"`)
   * a cascade that none of them can select is not redrawn.
   */
  readonly receivers?: readonly RenderItem[];
  readonly flags: QrFlags;
  readonly tier?: AuraQualityTierSettings;
  /**
   * An off-frame capture (`Renderer.renderProbeFace` with `shadow`): renders the sun cascades and local tiles fitted
   * to the capture camera into a capture-owned system, always fresh, and leaves the main frame's observation,
   * bridged frame, diagnostics, frozen views and light update flags untouched.
   */
  readonly capture?: boolean;
}

/** Structural frame camera handed to the bridge by the renderer (#1141). */
export interface Prd02BridgeFrameCamera {
  readonly viewProjectionMatrix: Float32Array | readonly number[];
  readonly near?: number;
  readonly far?: number;
  /** Depth convention of `viewProjectionMatrix` (reversed cameras; absent means standard). */
  readonly depth?: CascadeFitterCameraDepth;
  /**
   * The `cameraPosition` and `resolvedCamera.viewMatrix` the forward pass will receive. Together they fix the depth the forward path measures to
   * pick a cascade, which is what lets the bridge skip cascades no receiver selects (`shadows/CascadeUse.ts`).
   */
  readonly eye?: readonly [number, number, number];
  readonly viewMatrix?: Float32Array | readonly number[];
}

/**
 * Renderer VP + eye → bridge camera, recovering near/far from the matrix
 * (the cascade fitter lerps the VP's frustum corners by view distance).
 */
export function shadowFrameCamera(
  viewProjection: Float32Array | readonly number[] | undefined,
  eye: readonly [number, number, number] | undefined,
  viewMatrix?: Float32Array | readonly number[],
  depth?: CascadeFitterCameraDepth
): Prd02BridgeFrameCamera | undefined {
  if (!viewProjection || viewProjection.length < 16) return undefined;
  const range = eye ? clipRangeFromViewProjection(viewProjection, eye, depth) : null;
  const extra = { ...(eye ? { eye } : {}), ...(viewMatrix ? { viewMatrix } : {}), ...(depth?.mode === "reversed" ? { depth } : {}) };
  return range ? { viewProjectionMatrix: viewProjection, near: range.near, far: range.far, ...extra } : { viewProjectionMatrix: viewProjection, ...extra };
}

/**
 * Renders the prd02 sun cascades now and returns them as legacy
 * `ForwardShadowMapOptions` (T0-26 bridge). Returns undefined — and allocates
 * nothing — when shadows are off/killed, a lookup-chunk consumer exists (the
 * contributor owns that path), or there is no sun or local caster, no caster
 * item, camera or compatible shadow-target support (depth textures on WebGL,
 * encoded color targets on WebGPU).
 *
 * GU47 eint (E-B handoff EB-3): the explicitly shadowed spot / point lights of
 * the compiled source (`prd02LocalShadowLights`) get PRD-02 atlas tiles in the
 * same update, handed to the forward pass as `localShadows`; a scene whose only
 * casters are local lights binds a strength-0 sun map plus its tiles.
 */
export function executePrd02BridgedShadowMap(input: Prd02BridgeInput): ForwardShadowMapOptions | undefined {
  const capture = input.capture === true;
  if (!capture) bridgedFrames.delete(input.device);
  const observed = capture ? undefined : takeFrameObservation(input.device);
  if (!capture) lastBridgeDevice = input.device;
  const bail = (reason: string, diagnostics?: Prd02ShadowDiagnostics): undefined => {
    if (capture) return undefined;
    bridgeReasons.set(input.device, reason);
    if (reason !== "lookup-consumer") {
      recordPrd02ShadowDiagnostics(input.device, diagnostics ?? { shadows: [], droppedFeatures: [] });
    }
    return undefined;
  };
  if (!readPrd02KillSwitches(input.source).shadows) return bail("kill-switch");
  if (input.items.length === 0) return bail("no-caster-items");
  if (observed?.lookupConsumer === true || prd02LookupConsumerExists(input.items)) return bail("lookup-consumer");
  const capabilities = input.device.info.capabilities;
  if (!capabilities?.includes("render-targets") || (input.device.kind !== "webgpu" && !capabilities.includes("depth-textures"))) return bail("capabilities");
  const concrete = input.camera as (Camera & { near?: number; far?: number }) | undefined;
  const camera = concrete?.viewProjectionMatrix ? concrete : observed?.camera ?? input.frameCamera;
  if (!camera?.viewProjectionMatrix) return bail("no-camera");
  // `shadows.rayTraced({ replaceShadowMap: true })`: the traced mask is the sun's whole visibility, so its map is not
  // rendered while the trace publishes (one-frame lag: a frame that fails to trace brings the map back next frame).
  const tracedSun = rayTracedSunShadowsActive(input.device)
    && (shadowOptionsOf(input.source) as { prd02RayTraced?: { replaceShadowMap?: boolean } } | undefined)?.prd02RayTraced?.replaceShadowMap === true;
  const sun = tracedSun ? null : prd02SunDirection(input.source);
  const localLights = prd02LocalShadowLights(input.source);
  if (!sun && localLights.length === 0) return bail(tracedSun ? "ray-traced-sun" : "no-sun");
  const tier = input.tier ?? QUALITY_TIERS.high;
  // Low tier: local casters keep their shadow on a cheaper tile instead of losing it.
  const lowTier = tier === QUALITY_TIERS.low || tier.shadow === QUALITY_TIERS.low.shadow;
  const baseConfig = prd02ShadowConfig(input.source, input.flags, tier, camera.far);
  const collected = (input.source as { collectedLights?: Iterable<CollectedLight> })?.collectedLights;
  const sunLight = sun && collected ? Array.from(collected).find(light => light.kind === "directional" && light.castsShadow && isLightVisibleInHierarchy(light.source, sceneFromSource(input.source as RenderSource)?.root)) : undefined;
  const override = sunLight?.localShadow;
  const rawConfig: ShadowSystemConfigInput = (() => {
    if (!override) return baseConfig;
    const filter = override.filter ?? baseConfig.filter;
    const softness = override.softness ?? baseConfig.softness;
    const filterQuality = override.filterQuality ?? baseConfig.filterQuality;
    const variance = filter === "vsm" ? (override.variance ?? baseConfig.variance) : undefined;
    const allowContactHardening = filter !== "hard" && filter !== "vsm" && softness !== 0
      && (filter === "pcss" || (baseConfig.contactHardening?.lightSize ?? 0) > 0);
    const { contactHardening: _oldContactHardening, variance: _oldVariance, ...baseRest } = baseConfig;
    return {
      ...baseRest,
      filter,
      ...(softness !== undefined ? { softness } : {}),
      ...(filterQuality !== undefined ? { filterQuality } : {}),
      ...(variance !== undefined ? { variance } : {}),
      mapSize: override.mapSize ?? baseConfig.mapSize,
      strength: override.intensity ?? baseConfig.strength,
      bias: override.bias ?? baseConfig.bias,
      autoBias: override.bias === undefined && baseConfig.autoBias,
      normalBias: override.normalBias ?? baseConfig.normalBias,
      normalBiasUnits: override.normalBiasUnits ?? baseConfig.normalBiasUnits,
      ...(allowContactHardening
        ? {
            contactHardening: {
              lightSize: baseConfig.contactHardening?.lightSize ?? 0.05,
              ...(baseConfig.contactHardening?.maxRadiusTexels !== undefined ? { maxRadiusTexels: baseConfig.contactHardening.maxRadiusTexels } : {}),
              ...(filterQuality === "balanced" ? { balanced: true }
                : filterQuality === "economy" ? { economy: true }
                : filterQuality === undefined && baseConfig.contactHardening?.balanced ? { balanced: true }
                : filterQuality === undefined && baseConfig.contactHardening?.economy ? { economy: true } : {}),
              ...(softness !== undefined ? { minRadiusTexels: Math.min(8, softness) } : {})
            }
          }
        : {})
    };
  })();
  const runtimeClamp = runtimeQualityDeviceStateFor(input.device);
  // 6.0 visual defaults: a defaulted (never an authored) contact-hardening sun shadow is the governor's first step down.
  const defaultContactHardening = rawConfig.contactHardening !== undefined
    && override?.filter !== "pcss"
    && shadowOptionsOf(input.source)?.prd02Shadows?.contactHardening?.defaulted === true;
  if (!capture && sun && rawConfig.enabled && defaultContactHardening && runtimeClamp?.eligibleCosts) {
    runtimeClamp.eligibleCosts.shadowTaps = true;
  }
  const contactHardeningSteppedDown = defaultContactHardening && runtimeClamp?.defaultContactHardening === false;
  const steppedConfig: ShadowSystemConfigInput = contactHardeningSteppedDown
    ? (({ contactHardening: _dropped, ...rest }) => rest)(rawConfig)
    : rawConfig;
  // The governor's full-quality rung allows four maps, the split-cascade maximum. A `shadows.vsm` clipmap keeps every
  // requested level there (up to eight, packed); only a stepped-down rung (fewer than four) caps its levels too.
  const runtimeCascades = runtimeClamp?.maxShadowCascades;
  const cascadeCap = runtimeCascades === undefined ? undefined
    : rawConfig.vsm !== undefined && runtimeCascades >= 4 ? VSM_MAX_SAMPLED_LEVELS : runtimeCascades;
  const governed: ShadowSystemConfigInput = runtimeClamp && (runtimeCascades !== undefined || runtimeClamp.maxShadowMapSize !== undefined)
    ? {
      ...steppedConfig,
      ...(cascadeCap !== undefined && cascadeCap < rawConfig.cascades
        ? { cascadeReductionReason: "runtime-budget" } : {}),
      cascades: cascadeCap !== undefined
        ? (Math.max(1, Math.min(rawConfig.cascades, cascadeCap)) as ShadowSystemConfigInput["cascades"])
        : rawConfig.cascades,
      mapSize: runtimeClamp.maxShadowMapSize !== undefined
        ? Math.min(rawConfig.mapSize, runtimeClamp.maxShadowMapSize)
        : rawConfig.mapSize
    }
    : steppedConfig;
  // A packed clipmap (5..8 vsm levels) draws targets twice as wide as `mapSize`; keep that width inside the device limit
  // (reported as a clamped map size, like any other device clamp).
  const packedVsm = governed.vsm !== undefined && governed.fit === undefined && governed.cascades > 4;
  const deviceLimit = Math.floor((input.device.maxShadowAtlasSize ?? 4096) / (packedVsm ? 2 : 1));
  const config: ShadowSystemConfigInput = governed.mapSize > deviceLimit
    ? { ...governed, mapSize: deviceLimit, mapSizeClamped: true }
    : governed;
  if (!config.enabled) return bail("config-disabled");
  if (!capture) bridgeReasons.set(input.device, "rendered");
  const system = shadowSystemForDevice(input.device, config, capture);
  const near = camera.near ?? 0.1;
  // Only legacy per-item receivers may safely ignore the extent of the receiver.
  const cameraWorld = concrete?.transform.worldMatrix;
  const eye = input.cameraPosition ?? input.frameCamera?.eye ?? observed?.camera?.position
    ?? (cameraWorld ? [cameraWorld[12], cameraWorld[13], cameraWorld[14]] as const : undefined);
  const viewMatrix = input.frameCamera?.viewMatrix;
  // `autoUpdate: false` (ShadowUpdatePolicy.ts) or per-light `localShadow.autoUpdate === false`:
  // reuse the maps of the last rendered frame while it still matches.
  // A capture always renders fresh maps for its own camera; update policies govern the main frame's maps only.
  const baseUpdateRequest = capture ? undefined : shadowUpdateRequestOf(input.source);
  const localLightObjects = localLights.map((entry) => entry.light);
  const sunManual = sunLight?.localShadow?.autoUpdate === false || sunLight?.source?.shadow?.autoUpdate === false;
  const anyLocalManual = localLightObjects.some((light) => light.localShadow?.autoUpdate === false || light.source?.shadow?.autoUpdate === false);
  const hasPerLightPolicy = !capture && (sunManual || anyLocalManual);
  const updateRequest = baseUpdateRequest ?? (hasPerLightPolicy ? { autoUpdate: false as const, version: 0 } : undefined);
  const sunKey = updateRequest ? frozenShadowKey({
    generation: (input.device as { readonly generation?: number }).generation,
    mapSize: config.mapSize,
    cascades: config.cascades,
    maxDistance: config.maxDistance,
    fit: config.fit,
    variance: config.variance,
    sunDirection: sun,
    cameraViewProjection: camera.viewProjectionMatrix,
    localLights: []
  }) : "";
  const previous = frozenViews.get(system);
  const revision = (name: string) => updateRequest?.targets?.[name] ?? 0;
  const lightRevision = (light: CollectedLight | undefined) => {
    const manual = light?.localShadow?.autoUpdate === false || light?.source?.shadow?.autoUpdate === false;
    const rev = (light?.localShadow?.updateRevision ?? 0) + (light?.source?.shadow?.updateRevision ?? 0);
    const needs = light?.localShadow?.needsUpdate || light?.source?.shadow?.needsUpdate ? 1 : 0;
    return [manual ? 1 : 0, rev, needs];
  };
  const views: FrozenViews | undefined = updateRequest ? {
    layout: JSON.stringify([updateRequest.version, input.device.generation, localLights.map(({ input: l }) => [l.kind, l.size, l.height, l.cubeBlock])]),
    sun: JSON.stringify([sunKey, revision(sunLight?.source.name ?? "sun"), lightRevision(sunLight)]),
    locals: localLights.map(({ light, input: local }) => JSON.stringify([local, revision(light.source.name), lightRevision(light)])),
    lights: localLightObjects,
    receivers: JSON.stringify([config, localLightObjects.map(light => light.localShadow)])
  } : undefined;
  const frozenKey = views ? JSON.stringify([views.layout, views.sun, views.locals]) : "";
  const anyAutoNeedsLive = !baseUpdateRequest && hasPerLightPolicy && (
    (sunLight && !sunManual) ||
    localLightObjects.some((light) => light.localShadow?.autoUpdate !== false && light.source?.shadow?.autoUpdate !== false)
  );
  const reused = views && updateRequest && previous && !anyAutoNeedsLive ? reusableShadowFrame(input.device, system, updateRequest, frozenKey, localLightObjects) : undefined;
  if (reused && previous?.receivers === views?.receivers) {
    bridgeReasons.set(input.device, "reused");
    bridgedFrames.set(input.device, { ...reused.frame, reused: true });
    recordPrd02ShadowDiagnostics(
      input.device,
      prd02ShadowSystemDiagnostics(reused.frame.config, reused.frame.system, true, true)
    );
    return reused.result;
  }
  // Only repacking or replacing the atlas forces unrelated local views to redraw.
  const partial = views && previous && previous.layout === views.layout && previous.lights.every((light, i) => light === localLightObjects[i])
    ? {
      keepSun: (baseUpdateRequest || sunManual) && previous.sun === views.sun && !(sunLight?.localShadow?.needsUpdate || sunLight?.source?.shadow?.needsUpdate),
      dirtyLights: new Set(views.locals.flatMap((key, i) => {
        const light = localLightObjects[i]!;
        const manual = Boolean(baseUpdateRequest) || light.localShadow?.autoUpdate === false || light.source?.shadow?.autoUpdate === false;
        const needs = Boolean(light.localShadow?.needsUpdate || light.source?.shadow?.needsUpdate);
        return (!manual || needs || previous.locals[i] !== key) ? [i] : [];
      }))
    }
    : undefined;
  frozenViews.delete(system);
  const clearLightNeedsUpdate = () => {
    if (sunLight?.source?.shadow?.needsUpdate) sunLight.source.shadow.needsUpdate = false;
    if (sunLight?.localShadow?.needsUpdate) (sunLight.localShadow as { needsUpdate?: boolean }).needsUpdate = false;
    for (const light of localLightObjects) {
      if (light.source?.shadow?.needsUpdate) light.source.shadow.needsUpdate = false;
      if (light.localShadow?.needsUpdate) (light.localShadow as { needsUpdate?: boolean }).needsUpdate = false;
    }
  };
  const rendered = (result: ForwardShadowMapOptions): ForwardShadowMapOptions => {
    const kept = !!reused || (!sun && !updateRequest && system.reusedLocalAtlas);
    if (capture) return result;
    if (kept) bridgeReasons.set(input.device, "reused");
    clearLightNeedsUpdate();
    if (views) {
      const settledViews: FrozenViews = hasPerLightPolicy ? {
        ...views,
        sun: JSON.stringify([sunKey, revision(sunLight?.source.name ?? "sun"), lightRevision(sunLight)]),
        locals: localLights.map(({ light, input: local }) => JSON.stringify([local, revision(light.source.name), lightRevision(light)]))
      } : views;
      frozenViews.set(system, settledViews);
      const settledKey = hasPerLightPolicy ? JSON.stringify([settledViews.layout, settledViews.sun, settledViews.locals]) : frozenKey;
      recordShadowRender(input.device, system, updateRequest, settledKey, result, { uniforms, config, system }, localLightObjects, kept);
    } else {
      recordShadowRender(input.device, system, updateRequest, frozenKey, result, { uniforms, config, system }, localLightObjects, kept);
    }
    return result;
  };
  // A kept frame is sampled by later frames, whose receivers may select a cascade this frame's receivers do not.
  const cascadeUse = !capture && !updateRequest && (input.device as { skipUnusedShadowCascades?: boolean }).skipUnusedShadowCascades === true
    && (eye !== undefined || viewMatrix !== undefined) && input.receivers !== undefined && !prd02LookupConsumerExists(input.receivers)
    ? { receivers: input.receivers, camera: {
      perFragment: (programCacheSlot.provided && qrGeneratedProgramsOn(input.flags)) || input.receivers.some(item => (baseMaterialOf(item) as { graphMaterial?: boolean } | undefined)?.graphMaterial),
      ...(eye ? { eye } : {}), ...(viewMatrix ? { viewMatrix } : {})
    } }
    : undefined;
  // The fitter lerps between the VP's near/far corners, so it gets the
  // camera's real clip range; `config.maxDistance` caps the cascade splits.
  const uniforms = reused?.frame.uniforms ?? system.update({
    automaticLocalUpdates: !updateRequest,
    partial,
    // A reversed camera's matrix is re-expressed in standard depth by the fitter.
    camera: { viewProjectionMatrix: camera.viewProjectionMatrix, near, far: camera.far ?? 200, ...(cameraDepthOf(camera) ? { depth: cameraDepthOf(camera) } : {}) },
    cameraPosition: eye,
    timeSeconds: input.timeSeconds,
    sun: sun ? { direction: sun } : null,
    casters: input.items,
    // GU47 eint (EB-3): local (spot / point) tiles render here too; the forward pass samples them.
    localLights: localLights.map((light) => lowTier && light.input.size === undefined && !light.input.cubeBlock
      ? { ...light.input, size: LOW_TIER_LOCAL_TILE_SIZE } : light.input),
    ...(config.vsm && input.receivers ? { vsmReceivers: input.receivers, vsmSingleLevelReceiver: singleLevelReceiver } : {}),
    flags: input.flags,
    tier,
    ...(cascadeUse ? { cascadeUse } : {})
  });
  const localShadows = bridgeLocalShadows(uniforms, localLights, tier);
  recordLocalShadowReceivers(system, localLightObjects);
  if (!sun) {
    if (!localShadows.rawTexture && !localShadows.texture) {
      return bail("no-local-tiles", prd02ShadowSystemDiagnostics(config, system, false));
    }
    if (!capture) {
      bridgedFrames.set(input.device, { uniforms, config, system, reused: !!reused || (!updateRequest && system.reusedLocalAtlas) });
      recordPrd02ShadowDiagnostics(input.device, prd02ShadowSystemDiagnostics(config, system, true, !!reused));
    }
    return rendered(localOnlyShadowMap(localShadows));
  }
  const steppedDownContactHardening = contactHardeningSteppedDown ? rawConfig.contactHardening : undefined;
  const fits = system.cascadeFits();
  // A packed clipmap (5..8 levels) draws two levels into one twice-as-wide texture; each map keeps its level-local
  // matrix and texel size and names its half (`packedHalf`) so the receivers sample only that level.
  const slots = system.cascadeSlots();
  const maps = fits.map((fit, i) => {
    const slot = slots[i] ?? { target: fit.index };
    const texture = uniforms.cascadeTextures[slot.target] ?? null;
    if (!texture) return null;
    const map = bridgeShadowMap(texture, fit.drawViewProjection, config, fit.texelWorld, steppedDownContactHardening);
    return { fit, map: slot.half === undefined ? map : { ...map, packedHalf: slot.half } };
  });
  if (maps.length === 0 || maps.some((entry) => entry === null)) {
    return bail(
      maps.length === 0 ? "no-cascade-fits" : "missing-cascade-texture",
      prd02ShadowSystemDiagnostics(config, system, false)
    );
  }
  if (!capture) {
    bridgedFrames.set(input.device, { uniforms, config, system, reused: !!reused });
    recordPrd02ShadowDiagnostics(input.device, prd02ShadowSystemDiagnostics(config, system, true, !!reused));
  }
  const resolved = maps as { fit: (typeof fits)[number]; map: Omit<ForwardShadowMapOptions, "cascades"> }[];
  const first = resolved[0]!.map;
  if (resolved.length === 1) return rendered({ ...first, localShadows });
  let previousFar = 0;
  return rendered({
    ...first,
    cascades: resolved.map(({ fit, map }) => {
      const cascade = { index: fit.index, near: previousFar, far: fit.splitFar, blendStart: fit.blendStart, shadowMap: map };
      previousFar = fit.splitFar;
      return cascade;
    }),
    localShadows
  });
}

/** Local-tile receiver biases in tile texels (GU47 eint EB-3; tuned by the phase-2 local-shadow frames). */
const LOCAL_DEPTH_BIAS_TEXELS = 1;
const LOCAL_NORMAL_BIAS_TEXELS = 1;
/** `shadows/ShadowSystem.ts` ATLAS_SIZE, for a mock atlas texture without a width. */
const LOCAL_ATLAS_FALLBACK_SIZE = 1024;

const LOCAL_NEAREST_COMPARE = new Sampler({
  minFilter: "nearest", magFilter: "nearest", addressU: "clamp-to-edge", addressV: "clamp-to-edge", compare: "less-equal"
});
const LOCAL_COMPARE = new Sampler({
  minFilter: "linear",
  magFilter: "linear",
  addressU: "clamp-to-edge",
  addressV: "clamp-to-edge",
  compare: "less-equal"
});

const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/**
 * Element of `ForwardLocalShadowOptions.texelScale` that is 1 on a block-plan frame (`shadows/LocalShadowBlocks.ts`):
 * each slot is then one light, and a point light's slot is its 3 x 2 cube block. The receivers read it as
 * `u_localShadowTexelScale[1].z`.
 */
export const LOCAL_SHADOW_BLOCK_PLAN_MARKER = 6;

/** The spot tile's field of view (`ShadowAtlas.spotClip`). */
function spotTileFov(outerAngleRadians: number | undefined): number {
  return Math.min(Math.PI - 1e-3, Math.max(1e-3, (outerAngleRadians ?? Math.PI / 4) * 2));
}

/**
 * GU47 eint (EB-3): this frame's atlas tiles as `ForwardShadowMapOptions.localShadows`. A light gets a slot only when
 * all its tiles were kept, in face order (a spot 1, a point 6 consecutive).
 * Graph receivers use the raw binding; depth-texture backends also expose a
 * comparison binding for the existing generated forward shaders. A two-sided rect light's back tile must be the slot
 * right after its front tile; rect lights also get their area-PCSS rows (`pcss`, shadows/AreaShadowPcss.ts).
 * @internal Exported for unit tests.
 */
export function bridgeLocalShadows(
  uniforms: Prd02ShadowFrameUniforms,
  lights: readonly Prd02LocalShadowLight[],
  tier: AuraQualityTierSettings = QUALITY_TIERS.high
): ForwardLocalShadowOptions {
  const tilesByLight = new Map<number, number[]>();
  const pairs = uniforms.perLightShadowIndex;
  for (let i = 0; i + 1 < pairs.length; i += 2) {
    const tiles = tilesByLight.get(pairs[i]!) ?? [];
    tiles.push(pairs[i + 1]!);
    tilesByLight.set(pairs[i]!, tiles);
  }
  const atlas = uniforms.atlasTexture;
  const atlasSize = atlas && atlas.width > 0 ? atlas.width : LOCAL_ATLAS_FALLBACK_SIZE;
  const texelScale = new Float32Array(8);
  const slots = new Map<CollectedLight, number>();
  // A two-sided rect light's back tile (the next slot after its front tile), keyed by the light.
  const backSlots = new Map<CollectedLight, number>();
  const blockSlots = uniforms.localShadowSlots;
  if (blockSlots && atlas) {
    // Block plan: one sampling slot per light. Element 6 marks the plan for the receivers (elements 0..5 are per slot).
    texelScale[LOCAL_SHADOW_BLOCK_PLAN_MARKER] = 1;
    for (const { input, light, back } of lights) {
      const slot = blockSlots.findIndex((entry) => entry.lightIndex === input.shadowIndex);
      if (slot < 0) continue;
      texelScale[slot] = blockSlots[slot]!.texelScale;
      (back ? backSlots : slots).set(light, slot);
    }
  }
  for (const { input, light, back } of atlas && !blockSlots ? lights : []) {
    const tiles = tilesByLight.get(input.shadowIndex) ?? [];
    if (tiles.length !== (input.kind === "point" ? 6 : 1) || tiles.some((tile, face) => tile !== tiles[0]! + face)) continue;
    const tanHalfFov = input.kind === "point" ? 1 : Math.tan(spotTileFov(input.outerAngleRadians) / 2);
    for (const tile of tiles) {
      texelScale[tile] = (2 * tanHalfFov) / Math.max(1, (uniforms.localShadowData[tile * 4 + 2] ?? 0) * atlasSize);
    }
    (back ? backSlots : slots).set(light, tiles[0]!);
  }
  // A back tile counts only right after its front tile (the receivers address it as front + 1).
  for (const [light, slot] of backSlots) if (slots.get(light) !== slot - 1) backSlots.delete(light);
  const receivers = new Float32Array(24);
  const writeReceiver = (light: CollectedLight, slot: number, faces: number) => {
    const options = light.localShadow;
    const code = localShadowFilter(options).code;
    // All slots share one sampler. Use nearest if any slot has an explicit
    // kernel. The last spare scale component tells legacy slots to interpolate.
    if (code !== 0) texelScale[7] = 1;
    const flags = 4 * code + (options?.bias !== undefined ? 1 : 0) + (options?.normalBiasUnits === "world" ? 2 : 0);
    for (let face = 0; face < faces; face++) {
      receivers.set([options?.intensity ?? 1, options?.bias ?? 0, options?.normalBias ?? LOCAL_NORMAL_BIAS_TEXELS, flags], 4 * (slot + face));
    }
  };
  for (const [light, slot] of slots) writeReceiver(light, slot, light.kind === "point" && !blockSlots ? 6 : 1);
  for (const [light, slot] of backSlots) writeReceiver(light, slot, 1);
  // Area-light PCSS (shadows/AreaShadowPcss.ts): the emitter's projected half axes and limits per rect tile.
  let pcss: Float32Array | undefined;
  const lowTier = tier === QUALITY_TIERS.low || tier.shadow === QUALITY_TIERS.low.shadow;
  const mediumTier = tier === QUALITY_TIERS.medium || tier.shadow === QUALITY_TIERS.medium.shadow;
  for (const [light, slot] of slots) {
    if (light.kind !== "rect-area") continue;
    const back = backSlots.get(light);
    const usesPcss = areaShadowUsesPcss(light);
    if (!usesPcss && back === undefined) continue;
    pcss ??= new Float32Array(AREA_SHADOW_PCSS_FLOATS);
    const shape = areaEmitterKernelShape(light);
    const tapTier = areaShadowTapTier(light, lowTier, mediumTier);
    const half = areaEmitterHalfExtents(light);
    const right = light.right ?? [1, 0, 0];
    const up = light.up ?? [0, 1, 0];
    const sides: [number, readonly [number, number, number], boolean][] = [[slot, light.direction, back !== undefined]];
    if (back !== undefined) sides.push([back, [-light.direction[0], -light.direction[1], -light.direction[2]], false]);
    for (const [tile, axis, front] of sides) {
      if (tile < 0 || tile > 5) continue;
      const axes = usesPcss ? areaEmitterTileAxes(uniforms.localShadowMatrices, uniforms.localShadowData, tile, light.position, axis, right, up, half) : [0, 0, 0, 0];
      pcss.set(axes, tile * 8);
      pcss.set(areaShadowLimits(front, shape, tapTier, usesPcss), tile * 8 + 4);
    }
  }
  return {
    receivers,
    slots,
    ...(pcss ? { pcss } : {}),
    ...(atlas && slots.size > 0 ? {
      rawTexture: new TextureBinding({ name: "u_localShadowAtlas", texture: atlas, sampler: NEAREST_CLAMP, required: true }),
      ...(atlas.format === "depth24" ? { texture: new TextureBinding({ name: "u_localShadowAtlas", texture: atlas, sampler: texelScale[7] ? LOCAL_NEAREST_COMPARE : LOCAL_COMPARE, required: true }) } : {})
    } : {}),
    atlasSize,
    matrices: uniforms.localShadowMatrices,
    rects: uniforms.localShadowData,
    texelScale,
    strength: 1,
    biasTexels: LOCAL_DEPTH_BIAS_TEXELS,
    slopeBiasTexels: BRIDGE_SLOPE_BIAS,
    normalBiasTexels: LOCAL_NORMAL_BIAS_TEXELS
  };
}

/**
 * A frame whose only casters are local lights: the forward programs still declare the sun map, so it is bound to the
 * atlas at strength 0 (no light is gated onto it: `forwardShadedLights` clears every local caster's gate).
 */
function localOnlyShadowMap(localShadows: ForwardLocalShadowOptions): ForwardShadowMapOptions {
  const texel = 1 / localShadows.atlasSize;
  return {
    texture: new TextureBinding({ name: "u_shadowMapTexture", texture: (localShadows.rawTexture ?? localShadows.texture)!.texture, sampler: NEAREST_CLAMP, required: true }),
    lightMatrix: IDENTITY,
    strength: 0,
    bias: BRIDGE_AUTO_DEPTH_BIAS,
    slopeBias: BRIDGE_SLOPE_BIAS,
    normalBias: 0,
    texelSize: [texel, texel],
    filterKernel: createShadowFilterKernel({ filter: "none" }),
    localShadows
  };
}

function bridgeShadowMap(
  texture: NonNullable<Prd02ShadowFrameUniforms["cascadeTexture"]>,
  lightMatrix: Float32Array,
  config: ShadowSystemConfigInput,
  texelWorld: number,
  steppedDownContactHardening?: ContactHardeningConfig
): Omit<ForwardShadowMapOptions, "cascades"> {
  const texel = 1 / Math.max(1, config.mapSize);
  const pcss = config.contactHardening
    ? contactHardeningReceiver(lightMatrix, texelWorld, config.contactHardening)
    : steppedDownContactHardening && contactHardeningReceiver(lightMatrix, texelWorld, steppedDownContactHardening)
      ? DISABLED_CONTACT_HARDENING_RECEIVER
      : undefined;
  return {
    // Unbiased draw VP: the legacy shader maps NDC → [0,1] itself.
    texture: new TextureBinding({ name: "u_shadowMapTexture", texture, sampler: NEAREST_CLAMP, required: true }),
    lightMatrix,
    strength: config.strength,
    bias: config.autoBias ? BRIDGE_AUTO_DEPTH_BIAS : config.bias,
    slopeBias: BRIDGE_SLOPE_BIAS,
    // Convert the authored offset once, using this cascade’s world-space texel size.
    normalBias: Math.max(0, config.normalBias) * (config.normalBiasUnits === "world" ? 1 : texelWorld),
    texelSize: [texel, texel],
    filterKernel: prd02BridgeShadowFilterKernel(config.filter, config.softness, config.filterQuality),
    ...(config.pcfTapTier === undefined ? {} : { pcfTapTier: config.pcfTapTier }),
    ...(pcss ? { pcss } : {})
  };
}

/** Largest `shadow.softness` the bridged forward kernel honours, in shadow-map texels; larger values clamp to it. */
export { MAX_SHADOW_SOFTNESS_TEXELS } from "./ReceiverFilter";

const HARD_BRIDGE_KERNEL = createShadowFilterKernel({ filter: "none" });
/** The bridge's kernel before `shadow.softness` existed: 3 x 3 nearest taps one texel apart. `softness` unset or 1 returns it. */
const DEFAULT_BRIDGE_KERNEL = createShadowFilterKernel({ filter: "pcf", pcfRadius: 1, pcfSamples: 9 });
const softBridgeKernels = new Map<number, ShadowFilterKernel>();
const SOFT_KERNEL_CACHE_LIMIT = 64;

function rms(samples: readonly { readonly x: number; readonly y: number }[]): number {
  let sum = 0;
  for (const sample of samples) sum += sample.x * sample.x + sample.y * sample.y;
  return Math.sqrt(sum / Math.max(1, samples.length));
}

function softBridgeKernel(softness: number): ShadowFilterKernel {
  if (softness <= 1) return createShadowFilterKernel({ filter: "pcf", pcfRadius: softness, pcfSamples: 9 });
  if (softness <= 2) return createShadowFilterKernel({ filter: "pcf", pcfRadius: softness / 2, pcfSamples: 25 });
  // Past 2 texels a 5 x 5 grid steps visibly (taps 2+ texels apart); 32 Poisson taps with the same RMS reach as the
  // ±softness grid read as one smooth penumbra.
  const unit = createPoissonDiskShadowKernel(32, 1);
  const scale = softness / rms(unit);
  return {
    mode: "pcf",
    distribution: "poisson",
    radius: softness,
    samples: unit.map((sample) => ({ x: sample.x * scale, y: sample.y * scale, weight: sample.weight }))
  };
}

/**
 * The sun's forward PCF kernel for the bridged map (every stock receiver: generated and legacy PBR, `material.shadow`
 * catchers, toon / visual / custom `a3d_shadow` shaders, GLSL and WGSL), as tap offsets in shadow-map texels that reach
 * the shaders through `u_shadowPcfSamples`. No shader source changes with softness.
 *
 * - `filter: "hard"` or `softness: 0`: one tap.
 * - `softness` unset or 1: the 3 x 3 grid one texel apart (the kernel every release before 5.7.0 drew).
 * - `0 < softness <= 1`: 3 x 3 grid, taps `softness` texels apart (±softness).
 * - `1 < softness <= 2`: 5 x 5 grid over ±softness.
 * - `softness > 2`: 32-tap Poisson disk with the RMS reach of that grid; clamps at `MAX_SHADOW_SOFTNESS_TEXELS`.
 *
 * `"pcf"`, `"pcss"` and the tier filters (`"castano"`, `"vogel"`) share this kernel on the bridge: the receiver shaders
 * sample raw depth with nearest filtering. PBR receivers replace it with PCSS when requested.
 */
export function prd02BridgeShadowFilterKernel(filter: string, softness: number | undefined, quality?: import("./ReceiverFilter").ShadowFilterQuality): ShadowFilterKernel {
  if (filter === "hard" || filter === "vsm") return HARD_BRIDGE_KERNEL;
  if (!quality && (softness === undefined || softness === 1 || !Number.isFinite(softness))) return DEFAULT_BRIDGE_KERNEL;
  if (softness !== undefined && softness <= 0) return HARD_BRIDGE_KERNEL;
  const clamped = Math.min(MAX_SHADOW_SOFTNESS_TEXELS, softness ?? 1);
  // Non-overlapping ranges for automatic, 3x3 and 5x5 grids.
  const key = clamped + (quality === "quality" ? 18 : quality ? 9 : 0);
  const cached = softBridgeKernels.get(key);
  if (cached) return cached;
  // An animated softness would otherwise grow the cache without bound.
  if (softBridgeKernels.size >= SOFT_KERNEL_CACHE_LIMIT) softBridgeKernels.clear();
  const kernel = quality
    ? createShadowFilterKernel({ filter: "pcf", pcfRadius: clamped / (quality === "quality" ? 2 : 1), pcfSamples: quality === "quality" ? 25 : 9 })
    : softBridgeKernel(clamped);
  softBridgeKernels.set(key, kernel);
  return kernel;
}
