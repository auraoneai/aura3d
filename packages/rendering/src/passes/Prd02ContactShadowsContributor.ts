// PRD-02 §6.5 — `prd02.contactShadows` frame contributor (lane flag
// `A3D_QR_LIGHTING`, feature sub-flag `A3D_QR_LIGHTING_CONTACT`). Runs
// ContactShadowPass when the scene opted in (`effects.contactShadows` →
// `source.shadow.prd02Contact`), when the tier allows it (C-27 `shadow.contact`,
// Ultra only in the frozen table — Q-11-3 asks for Medium/High), or when the
// sub-flag forces it. Opt-in works at any tier except Low. Records
// `contactShadows.passExecuted` for C-31 diagnostics.
//
// Two modes, never both in one frame:
//  - feeds shading (explicit opt-in or sub-flag): phase `shadows`, before the forward pass, renders its own half
//    resolution depth, and publishes the mask to the forward store. Every visible shadow-casting light (directional,
//    spot and point; `lights: "sun"` keeps only directional ones) is marched into its own mask channel, toward the
//    light's position for spot and point lights, and forward lighting multiplies each channel into that light's
//    contribution only. With no shadow-casting light the pass does not run and a diagnostic says why.
//  - tier default (Ultra, no opt-in): phase `after-opaque` exactly as before WP-4 (scene depth, no extra depth
//    pass, nothing published), so that path costs and renders what it always did.

import { BaseRenderPass, type RenderPassContext } from "../RenderPass";
import { captureFrameContributor, matchesFrameContributor, type FrameContributorFingerprint, type FrameContributorContext, type FrameContributor } from "../contracts/frameGraph";
import { ContactShadowPass, MAX_CONTACT_SHADOW_LIGHTS, type ContactLightVolume, type ContactShadowLightInput, type ContactShadowOptions, type ContactShadowPassInput, CONTACT_MASK_BLACKBOARD_KEY } from "./ContactShadowPass";
import { contactShadowMaskBelongsToView, contactShadowMaskDrawCounters, resolveContactShadowMask, setContactShadowMask, validContactShadowFrameIdentity } from "../forward/contactShadowMaskStore";
import { RenderDeviceError, type RenderDevice } from "../RenderDevice";
import { collectLight, isLightVisibleInHierarchy, type CollectedLight } from "../LightCollector";
import { sceneFromSource } from "../renderer/RenderShared";
import { registerBenchmarkNonSceneContributor } from "../renderer/FrameGraph";
import { isRegisteredCoreReplaySafeFeature, isRegisteredStockPrd04ReplaySafeFeature, isRegisteredVelocityFeature, registerStockOffscreenContributorVerifier, registerStockPrd02DepthFeatureVerifier } from "../program/StockRegistries";
import { MaterialInstance } from "../MaterialInstance";
import { PortableShaderMaterial } from "../PortableShaderMaterial";
import { customDepthShaderKeyOf } from "../DepthPass";
import { UnlitMaterial } from "../UnlitMaterial";
import { renderStateHasExtendedCommandFields } from "../Material";
import { PBRMaterial } from "../PBRMaterial";
import { TexturedPBRMaterial } from "../TexturedPBRMaterial";
import { InstancedPBRMaterial } from "../InstancedPBRMaterial";
import { SkinnedLitMaterial } from "../SkinnedLitMaterial";
import { blendStateIsTransparent } from "../BlendModes";
import { isStaticForwardShaderFeature, shaderFeaturesFor } from "../contracts/program";
import { identityMat4, multiplyMat4, type Mat4 } from "@aura3d/scene";
import { registerContactShadowShadingPass } from "../shadows/contactPassTrust";
import { createReplayProofMemo, forwardContactGeometrySafe, forwardContactParticipantSafe, hasForwardDrawHooks, ForwardPass, type RenderItem } from "../ForwardPass";
import type { QrFlags } from "../contracts/core";
import { collectShadowSystemLights } from "../shadows/Prd02ShadowsContributor";
import { resolvePrd02ShadowCasterVariant, prd02DepthFeatures, registerPrd02DepthShader, prd02ShadowCasterEligible } from "../shadows/Prd02DepthShaderLibrary";
import { createLeanCoreShaderLibrary, type ShaderLibrary } from "../ShaderLibraryCore";
import { QUALITY_TIERS } from "../contracts/quality";
import type { AuraQualityTier } from "../contracts/quality";
import { prd02SubFlagOff, readPrd02KillSwitches, SUB_FLAG_CONTACT } from "./Prd02SubFlags";
import { itemWorldBounds } from "../shadows/DirectionalCascadeFitter";
import { ContactStaticDepth, type ContactStaticTrack } from "../shadows/ContactStaticDepth";
import { advanceCasterInputEpoch } from "../renderer/CasterInputEpoch";
import { isInstanceColorReplaySafeFeature } from "../shaders/chunks/instance_color_target.glsl";
import { unchangedStockRecord } from "../materials/stockRecord";
import type { RayTracedSunShadowConfig } from "../contracts/shadows";
import { rayTracedSampleCount, recordRayTracedSunShadows, releaseSunShadowScene, sunShadowSceneFor, warnRayTracedPartialOnce } from "../shadows/RayTracedSunShadows";

/** Contact-shadow forward guards attached to `ForwardPass` by its module (internal; see the end of ForwardPass.ts). */
const forwardContactGuards = (): {
  providersSafe(flags: QrFlags): boolean;
  frameUnsafeReason(items: readonly RenderItem[], flags: QrFlags, strict: boolean): string | undefined;
} => (ForwardPass as unknown as Record<symbol, never>)[Symbol.for("@aura3d/rendering:forwardContactGuards")];
const forwardContactProvidersSafe = (flags: QrFlags): boolean => forwardContactGuards().providersSafe(flags);


const PRD06_DEFORM_FEATURE_ID = "prd06.deform";

export const CONTACT_SHADOWS_SUB_FLAG = SUB_FLAG_CONTACT;

interface ContactShadowsDiagnostics {
  readonly contactShadows: {
    readonly passExecuted: boolean;
    readonly depthSource: string;
    /**
     * Set when the scene asked for the mask but nothing can show it this frame: `no-shadow-casting-light` (no visible
     * directional, spot or point light casts shadows), `no-shadow-casting-directional-light` (`lights: "sun"` without a
     * casting sun), `no-drawn-program-samples-the-mask`, `degraded:*` or `producer-failed`. Absent when the mask is
     * working or was not requested.
     */
    readonly unavailable?: string;
    /** Present only when `globalThis.__A3D_CONTACT_PROBE__ === true` (GPU diagnostics runs). */
    readonly probe?: Readonly<Record<string, unknown>>;
    /**
     * Present when the scene carries `shadows.rayTraced` (`source.shadow.prd02RayTraced`). `traced`: this frame's mask
     * was traced against the BVH; `triangles`: distinct traced triangles (all BLASes after LOD); `bvhNodes`: BLAS plus
     * TLAS nodes; `rebuilt`: some BVH data was uploaded this frame (false: everything cached); `excluded`: casters left
     * to the screen-space march; `samples`: rays per mask pixel; `temporal`: the previous frame's mask was blended in;
     * `instances`: TLAS instances (items times instance transforms); `blas`: distinct bottom-level trees; `refitted`:
     * skinned / morphed meshes and point / sprite / line quads refitted this frame; `blasRebuilt`: the BLAS layout was rebuilt (textures recreated);
     * `lod`: casters traced at a reduced triangle count (the BVH LOD under `maxTriangles` or the dynamic budget);
     * `alphaInstances`: instances with a surface test (alpha cut-outs, round points, dashed lines).
     */
    readonly rayTraced?: {
      readonly traced: boolean;
      readonly triangles: number;
      readonly bvhNodes: number;
      readonly rebuilt: boolean;
      readonly excluded: number;
      readonly samples: number;
      readonly temporal: boolean;
      readonly instances: number;
      readonly blas: number;
      readonly refitted: number;
      readonly blasRebuilt: boolean;
      readonly lod: number;
      readonly alphaInstances: number;
    };
  };
}

let latestContactDiagnostics: ContactShadowsDiagnostics = {
  contactShadows: { passExecuted: false, depthSource: "none" }
};

let latestContactDevice: WeakRef<RenderDevice> | undefined;

/** Latest C-31 contact-shadow diagnostics (engine lane reads via rendering barrel). */
export function prd02ContactShadowDiagnostics(): ContactShadowsDiagnostics {
  const probe = latestContactDiagnostics.contactShadows.probe;
  const device = latestContactDevice?.deref();
  if (device && (device.disposed || device.contextLost)) {
    return { contactShadows: { passExecuted: false, depthSource: "none", unavailable: "device-unavailable" } };
  }
  if (!probe || !device) return latestContactDiagnostics;
  // Probing runs only: add the forward pass's draw counters, read live so they cover the whole last frame.
  return {
    contactShadows: { ...latestContactDiagnostics.contactShadows, probe: { ...probe, drawCounters: { ...contactShadowMaskDrawCounters(device) } } }
  };
}

const warnedOnce = new Set<string>();
/** One console warning per distinct message per page: a scene that asks for a mask nothing can show should hear about it once. */
function warnOnce(message: string, key = message): void {
  if (warnedOnce.has(key)) return;
  warnedOnce.add(key);
  console.warn(`[prd02.contactShadows] ${message}`);
}

/** `diagnostics().shadows.contactShadows.unavailable` when the scene has no visible shadow-casting light to march. */
export const CONTACT_SHADOWS_NO_CASTER_REASON = "no-shadow-casting-light";
/** `lights: "sun"` and the scene has no shadow-casting directional light (its spot/point casters are not marched). */
export const CONTACT_SHADOWS_NO_SUN_REASON = "no-shadow-casting-directional-light";

/**
 * March steps for spot and point lights per quality tier (the directional light keeps the requested `steps`). Tiers
 * change step counts only: every shadow-casting light is marched on every tier that runs the pass.
 */
export const CONTACT_SHADOW_LOCAL_STEPS: Readonly<Record<AuraQualityTier, number>> = Object.freeze({ low: 8, medium: 8, high: 12, ultra: 16 });

/** One marched light: its scene identity and the pass input. */
export interface ContactShadowMarchedLight {
  readonly source: object;
  readonly input: ContactShadowLightInput;
  /** Spot and point lights with a bounded volume: where forward lighting can receive this light. Absent: anywhere. */
  readonly volume?: ContactLightVolume;
}

function contactLightVolume(light: CollectedLight): ContactLightVolume | undefined {
  // A photometric profile replaces the cone with its own distribution.
  if (light.photometricProfile) return undefined;
  const range = light.range > 0 ? light.range : Infinity;
  const length = Math.hypot(...light.direction);
  const cone = light.kind === "spot" && light.twoSided !== true && length > 0 && light.spotAngle > 0 && light.spotAngle < Math.PI / 2
    ? { direction: [light.direction[0] / length, light.direction[1] / length, light.direction[2] / length] as const, halfAngle: light.spotAngle } : undefined;
  return cone || Number.isFinite(range) ? { position: [light.position[0], light.position[1], light.position[2]], range, ...(cone ? { cone } : {}) } : undefined;
}

/** Where a blocker can sit relative to a lit receiver (`contactBlockerReach`). */
export interface ContactBlockerReach {
  /** World distance a blocker can sit in front of a march point, along the view ray. */
  readonly toward: number;
  /** World size of two mask texels per unit of distance from the camera: the depth is read from the nearest texel. */
  readonly texel: number;
  readonly eye: readonly [number, number, number];
}

/** True when the box lies wholly outside one side of the view; the same test `contactDepthItemRelevant` starts with. */
function boundsOutsideView({ min, max }: NonNullable<ReturnType<typeof itemWorldBounds>>, m: ArrayLike<number>): boolean {
  let left = 0, right = 0, below = 0, above = 0;
  for (let corner = 0; corner < 8; corner += 1) {
    const x = corner & 1 ? max[0] : min[0], y = corner & 2 ? max[1] : min[1], z = corner & 4 ? max[2] : min[2];
    const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!, cx = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, cy = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
    if (!(w > 0)) return false;
    if (cx < -w) left += 1; else if (cx > w) right += 1;
    if (cy < -w) below += 1; else if (cy > w) above += 1;
  }
  return left === 8 || right === 8 || below === 8 || above === 8;
}

/** Smallest value of `n . (x - o)` over the box. */
function boxSupport(min: readonly number[], max: readonly number[], n: readonly number[], o: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i < 3; i += 1) sum += n[i]! * ((n[i]! > 0 ? min[i]! : max[i]!) - o[i]!);
  return sum;
}

function boxDistance(min: readonly number[], max: readonly number[], p: readonly number[]): number {
  return Math.hypot(Math.max(min[0]! - p[0]!, 0, p[0]! - max[0]!), Math.max(min[1]! - p[1]!, 0, p[1]! - max[1]!), Math.max(min[2]! - p[2]!, 0, p[2]! - max[2]!));
}

/**
 * False when none of the marched lights can use the item in the mask. A light adds nothing to a surface outside its
 * volume, so that surface's own mask value is never read. A march point runs from a lit receiver toward the light, so
 * it stays inside the volume, and its blocker sits in front of it on the same view ray: moving the item away from the
 * camera by at most `reach.toward` must bring it into the volume. The cone test looks for a plane between the two; it
 * keeps an item it cannot separate. Skinned, morphed and unbounded items always count as reached.
 * @internal Exported for unit tests.
 */
export function contactDepthItemReached(item: RenderItem, volumes: readonly ContactLightVolume[], reach: ContactBlockerReach,
  known?: ReturnType<typeof itemWorldBounds>): boolean {
  if (item.skinning || item.morphTargets !== undefined || item.morphWeights !== undefined) return true;
  const bounds = known === undefined ? itemWorldBounds(item) : known;
  if (!bounds) return true;
  const { min, max } = bounds, { eye, toward } = reach;
  const nearest = boxDistance(min, max, eye);
  const slack = reach.texel * (nearest + Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) + toward);
  if (!(nearest > 0) || !Number.isFinite(slack)) return true;
  for (const { position: p, range, cone } of volumes) {
    if (boxDistance(min, max, p) > range + toward + slack) continue;
    if (!cone) return true;
    const d = cone.direction;
    const x = (min[0] + max[0]) / 2 - p[0], y = (min[1] + max[1]) / 2 - p[1], z = (min[2] + max[2]) / 2 - p[2];
    const along = x * d[0] + y * d[1] + z * d[2];
    const ax = x - along * d[0], ay = y - along * d[1], az = z - along * d[2], across = Math.hypot(ax, ay, az);
    if (!(across > 1e-6)) return true;
    // The cone's side plane facing the item: every point of the cone lies on its inner side.
    const cos = Math.cos(cone.halfAngle), sin = Math.sin(cone.halfAngle);
    const n = [ax / across * cos - d[0] * sin, ay / across * cos - d[1] * sin, az / across * cos - d[2] * sin];
    // Moving away from the camera approaches the plane by at most this share of the distance moved.
    const approach = Math.min(0, Math.max(-1, boxSupport(min, max, n, eye) / nearest));
    if (boxSupport(min, max, n, p) + toward * approach <= slack) return true;
  }
  return false;
}

/**
 * A blocker sits less than twice the march length nearer in view depth than the march point it hides.
 * @internal Exported for unit tests.
 */
export function contactBlockerReach(contactLength: number, viewProjection: ArrayLike<number>, eye: readonly number[], maskWidth: number, maskHeight: number): ContactBlockerReach | undefined {
  const m = viewProjection, w = Math.hypot(m[3]!, m[7]!, m[11]!);
  // An orthographic matrix has no view axis in its w row: those cameras keep every participant.
  if (!(w > 1e-6) || !eye.every(Number.isFinite)) return undefined;
  const tanX = w / Math.hypot(m[0]!, m[4]!, m[8]!), tanY = w / Math.hypot(m[1]!, m[5]!, m[9]!);
  const toward = 2 * contactLength * Math.hypot(1, tanX, tanY), texel = 4 * Math.max(tanX / maskWidth, tanY / maskHeight);
  return Number.isFinite(toward + texel) ? { toward, texel, eye: [eye[0]!, eye[1]!, eye[2]!] } : undefined;
}

/**
 * Lights marched into the mask, in slot order: shadow-casting directional lights first, then spot and point casters,
 * each group in collection order (stable frame to frame). `lights: "sun"` keeps the directional ones only. At most
 * `MAX_CONTACT_SHADOW_LIGHTS` (the clustered forward per-tile capacity; the forward pass rejects a receiver whose
 * light index is beyond it).
 */
export function contactShadowMarchedLights(ctx: FrameContributorContext, request: ContactShadowOptions): readonly ContactShadowMarchedLight[] {
  const scene = sceneFromSource(ctx.source);
  const collectedSource = (ctx.source as { readonly collectedLights?: Iterable<CollectedLight> }).collectedLights;
  const collected: readonly CollectedLight[] = collectedSource !== undefined
    ? [...collectedSource].filter((light) => isLightVisibleInHierarchy(light.source, scene?.root))
    : (scene?.collectLights().filter((light) => isLightVisibleInHierarchy(light, scene.root) && light.castsShadow && light.kind !== "hemisphere" && light.kind !== "rect-area")
      .map((light) => collectLight(light)) ?? []);
  const directional: ContactShadowMarchedLight[] = [];
  const local: ContactShadowMarchedLight[] = [];
  const seen = new Set<object>();
  for (const light of collected) {
    if (!light.castsShadow || !light.source || seen.has(light.source)) continue;
    if (light.kind === "directional") {
      if (!light.direction.every(Number.isFinite) || Math.hypot(...light.direction) === 0) continue;
      seen.add(light.source);
      // `CollectedLight.direction` is the travel direction; the march wants the direction toward the light.
      directional.push({ source: light.source, input: { kind: "directional", direction: [-light.direction[0], -light.direction[1], -light.direction[2]] } });
    } else if ((light.kind === "spot" || light.kind === "point") && request.lights !== "sun") {
      if (!light.position.every(Number.isFinite)) continue;
      seen.add(light.source);
      const volume = contactLightVolume(light);
      local.push({ source: light.source, input: { kind: "local", position: [light.position[0], light.position[1], light.position[2]] }, ...(volume ? { volume } : {}) });
    }
  }
  return [...directional, ...local].slice(0, MAX_CONTACT_SHADOW_LIGHTS);
}
export const CONTACT_SHADOWS_NO_CONSUMER_REASON = "no-drawn-program-samples-the-mask";

/** `ctx.tier` is a settings object — recover its tier name (the ctx carries
 *  the shared QUALITY_TIERS constants; fall back to shadow-shape matching). */
function tierNameOf(ctx: FrameContributorContext): AuraQualityTier | null {
  for (const [name, settings] of Object.entries(QUALITY_TIERS) as [AuraQualityTier, typeof ctx.tier][]) {
    if (settings === ctx.tier) return name;
  }
  for (const [name, settings] of Object.entries(QUALITY_TIERS) as [AuraQualityTier, typeof ctx.tier][]) {
    if (settings.shadow === ctx.tier.shadow ||
        (settings.shadow.mapSize === ctx.tier.shadow.mapSize &&
         settings.shadow.cascades === ctx.tier.shadow.cascades &&
         settings.shadow.localShadowLights === ctx.tier.shadow.localShadowLights)) return name;
  }
  return null;
}

/** C-27 tier + opt-in + sub-flag resolution. Returns null when the pass must not run. */
export function contactShadowRequest(ctx: FrameContributorContext): ContactShadowOptions | null {
  // `A3D_QR_LIGHTING_CONTACT=off` or `?a3dLighting=contact=off` veto even
  // Ultra/`effects.contactShadows` requests (§6.5 kill switch).
  if (prd02SubFlagOff(ctx.flags, SUB_FLAG_CONTACT) || !readPrd02KillSwitches(ctx.source).contact) return null;
  const optIn = contactShadowOptIn(ctx);
  if (ctx.flags.on(CONTACT_SHADOWS_SUB_FLAG)) {
    return optIn ?? {};
  }
  if (optIn) {
    // effects.contactShadows() forces on at any tier except Low (PRD-02 §6.5).
    if (tierNameOf(ctx) === "low") return null;
    return optIn;
  }
  if (ctx.tier.shadow.contact) return {};
  return null;
}

/** The scene's `effects.contactShadows` opt-in rides `source.shadow` as an
 *  additive member (same convention as `Prd02ShadowOptions.prd02Shadows`). */
function contactShadowOptIn(ctx: FrameContributorContext): ContactShadowOptions | null {
  const shadow = ctx.source.shadow;
  if (!shadow || typeof shadow !== "object") return null;
  const opt = (shadow as { readonly prd02Contact?: ContactShadowOptions }).prd02Contact;
  return opt ?? null;
}

/**
 * `shadows.rayTraced` rides `source.shadow.prd02RayTraced` (compiled by the engine's shadow options). Present: the
 * shading-phase pass traces the sun's visibility against a BVH at every tier, Low included (one ray per pixel there).
 */
export function rayTracedShadowRequest(ctx: Pick<FrameContributorContext, "source">): RayTracedSunShadowConfig | null {
  const shadow = ctx.source.shadow;
  if (!shadow || typeof shadow !== "object") return null;
  const config = (shadow as { readonly prd02RayTraced?: RayTracedSunShadowConfig }).prd02RayTraced;
  return config && typeof config === "object" ? config : null;
}

// One lean depth library per device (registered with the prd02 depth shader).
const contactDepthLibraries = new WeakMap<object, ShaderLibrary>();
function depthLibraryFor(device: object): ShaderLibrary {
  let lib = contactDepthLibraries.get(device);
  if (!lib) {
    lib = createLeanCoreShaderLibrary();
    registerPrd02DepthShader(lib);
    contactDepthLibraries.set(device, lib);
  }
  return lib;
}

/**
 * Depth for the mask is rendered by the pass itself (half resolution, camera space) because the
 * mask must exist BEFORE the forward pass samples it; the C-01 scene-depth copy only exists
 * after the opaque pass. Every opaque item writes depth, including receivers authored with
 * `castShadow: false` (floors): the march needs the receiver surface, not just the casters.
 */
function contactDepthItems(items: readonly RenderItem[]): RenderItem[] {
  // A shadow proxy is allowed for light-space shadow maps, but camera depth
  // needs the actual visible geometry. Never feed the proxy to this pass.
  return items.filter(item => item.instanceTransforms === undefined || item.instanceTransforms.length > 0)
    .map(item => item.shadowGeometry === undefined ? item : { ...item, shadowGeometry: undefined });
}

/** Refuse an entire mask if any visible surface could change its depth. The
 * mask is shared by every receiver, so skipping a problematic item alone is
 * insufficient. Run immediately before depth submission, after clearing any
 * earlier publication, and re-check on every frame. */
/** A stock shader feature whose replay guard still holds: its select is the original one and runs no caller code. */
function stockReplaySafeFeature(feature: ReturnType<typeof shaderFeaturesFor>[number]): boolean {
  return isRegisteredCoreReplaySafeFeature(feature) || isRegisteredStockPrd04ReplaySafeFeature(feature)
    // Skin/morph deform and wind are frozen engine selectors; velocity and instance colour are the engine's own records.
    || isStaticForwardShaderFeature(feature) || isInstanceColorReplaySafeFeature(feature)
    || (isRegisteredVelocityFeature(feature) && unchangedStockRecord(feature));
}

/**
 * Smallest projected contact length, in mask pixels, at which a participant still matters to the mask. The mask is
 * half resolution and marches at most `length` metres toward the sun, so a surface farther than the distance at which
 * `length` covers one mask pixel can neither show a contact shadow nor cast one onto a surface that can.
 */
export const CONTACT_DEPTH_MIN_PROJECTED_PIXELS = 1;
/**
 * Distance culling never applies within this many contact lengths of the camera, whatever the resolution: contact
 * shadows are a near-field effect, and a small or thumbnail viewport keeps the near field it would have at full size.
 */
export const CONTACT_DEPTH_NEAR_FIELD_LENGTHS = 64;

/**
 * Screen relevance of one participant to the contact mask, from its world bounds and the raster view-projection.
 * False when the bounds lie wholly outside one side of the view (the mask never samples them) or when even their
 * nearest point is beyond the near field (`CONTACT_DEPTH_NEAR_FIELD_LENGTHS`) and so far that the contact march length
 * projects below `CONTACT_DEPTH_MIN_PROJECTED_PIXELS` mask pixels. Conservative: unknown, morphing or camera-straddling bounds are relevant. The pixel bound uses the largest
 * screen scale of the projection's x and y rows, so it over-estimates the projected length in every direction.
 * @internal Exported for unit tests.
 */
export function contactDepthItemRelevant(
  item: RenderItem,
  viewProjection: ArrayLike<number>,
  maskWidth: number,
  maskHeight: number,
  contactLength: number,
  /** `itemWorldBounds(item)` when the caller has it already. */
  known?: ReturnType<typeof itemWorldBounds>
): boolean {
  if (item.morphTargets !== undefined || item.morphWeights !== undefined) return true;
  const bounds = known === undefined ? itemWorldBounds(item) : known;
  if (!bounds) return true;
  const m = viewProjection;
  let left = 0, right = 0, below = 0, above = 0, minW = Infinity;
  for (let corner = 0; corner < 8; corner += 1) {
    const x = corner & 1 ? bounds.max[0] : bounds.min[0];
    const y = corner & 2 ? bounds.max[1] : bounds.min[1];
    const z = corner & 4 ? bounds.max[2] : bounds.min[2];
    const cw = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
    if (!(cw > 0)) return true;
    const cx = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
    const cy = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
    if (cx < -cw) left += 1; else if (cx > cw) right += 1;
    if (cy < -cw) below += 1; else if (cy > cw) above += 1;
    if (cw < minW) minW = cw;
  }
  if (left === 8 || right === 8 || below === 8 || above === 8) return false;
  if (minW < contactLength * CONTACT_DEPTH_NEAR_FIELD_LENGTHS) return true;
  const scaleX = Math.hypot(m[0]!, m[4]!, m[8]!) * maskWidth / 2;
  const scaleY = Math.hypot(m[1]!, m[5]!, m[9]!) * maskHeight / 2;
  const projected = contactLength * Math.max(scaleX, scaleY) / minW;
  return !(projected < CONTACT_DEPTH_MIN_PROJECTED_PIXELS);
}

function validateContactDepthItems(ctx: FrameContributorContext, contactLength: number, marched: readonly ContactShadowMarchedLight[], statics?: ContactStaticDepth): readonly RenderItem[] {
  const strict = ctx.flags.on("A3D_QR_STRICT");
  // Outside strict, participants that cannot matter to this frame's mask (off screen, or so far that the march length
  // is below a mask pixel) are left out of its depth before their proof: they cost neither the proof nor a depth draw, and their pixels read the (equally far) surface behind them exactly as an excluded participant does.
  const viewProjection = ctx.rasterViewProjectionMatrix ?? ctx.camera?.viewProjectionMatrix;
  const maskWidth = Math.max(1, Math.floor(ctx.width / 2));
  const maskHeight = Math.max(1, Math.floor(ctx.height / 2));
  const cullIrrelevant = !strict && viewProjection !== undefined && viewProjection.length === 16 && Number.isFinite(contactLength) && contactLength > 0;
  // With only bounded spot and point lights marched, a surface none of them reaches is left out the same way.
  const volumes = cullIrrelevant && marched.every((light) => light.volume !== undefined) ? marched.map((light) => light.volume!) : undefined;
  const reach = volumes && ctx.camera ? contactBlockerReach(contactLength, viewProjection!, ctx.camera.position, maskWidth, maskHeight) : undefined;
  const fail = (item: RenderItem, reason: string): never => {
    throw new RenderDeviceError(`Contact shadow camera depth cannot represent ${reason}`, "CONTACT_SHADOW_DEPTH_UNSUPPORTED", { label: item.label, reason });
  };
  const identity = identityMat4();
  if (hasForwardDrawHooks()) {
    throw new RenderDeviceError("Contact shadow camera depth cannot be used with forward draw hooks", "CONTACT_SHADOW_DEPTH_UNSUPPORTED", { reason: "forward draw hooks" });
  }
  if (!forwardContactProvidersSafe(ctx.flags)) {
    throw new RenderDeviceError("Contact shadow camera depth requires verified forward shader providers", "CONTACT_SHADOW_DEPTH_UNSUPPORTED", { reason: "forward shader providers" });
  }
  const identityMatrix = (matrix: ArrayLike<number>): boolean => {
    if (matrix.length !== 16) return false;
    for (let i = 0; i < 16; i += 1) if (matrix[i] !== identity[i] || !(i in matrix)) return false;
    return true;
  };
  const sameMatrix = (a: ArrayLike<number>, b: ArrayLike<number>): boolean => {
    if (a.length !== 16) return false;
    for (let i = 0; i < 16; i += 1) {
      const value = a[i]!;
      if (!(i in a) || !Number.isFinite(value) || Math.abs(value - b[i]!) > 1e-5 * Math.max(1, Math.abs(b[i]!))) return false;
    }
    return true;
  };
  const relevantFeatures = shaderFeaturesFor(ctx.flags).filter(
    (feature) =>
      !isStockTangentFrameFeature(feature)
      && feature.hooks.some((hook) => hook === "vertex:deform" || hook === "vertex:world" || hook === "vertex:end" || hook === "fragment:alpha"),
  );
  // Strict keeps the all-or-nothing contract. Otherwise a participant whose camera depth the mask cannot reproduce
  // (skinned, morphed, wind-deformed, alpha-tested, blended, custom shader) is left out of the mask depth and receives
  // the mask of the surface behind it, instead of removing the contact shadow from the whole scene.
  const excluded = new Map<string, string[]>();
  const recordExcluded = (item: RenderItem, reason: string): void => {
    if (strict) fail(item, reason);
    const labels = excluded.get(reason) ?? [];
    labels.push(item.label ?? "unlabelled");
    excluded.set(reason, labels);
  };
  // Outside strict, what cannot matter to this frame's mask is dropped before anything is proven about the rest: reading
  // an item here can run a caller's getter, so the proof below starts afterwards.
  statics?.begin();
  const relevant: RenderItem[] = [];
  const tracks = new Map<RenderItem, ContactStaticTrack>();
  for (const item of ctx.items) {
    // A per-draw callback aborts every forward draw while a mask is published, so it cannot be left out.
    if (item.onBeforeRender) fail(item, "a draw callback that may change the scene");
    const track = statics?.track(item);
    if (track) tracks.set(item, track);
    if (cullIrrelevant) {
      const bounds = track ? track.bounds : undefined;
      if (!contactDepthItemRelevant(item, viewProjection!, maskWidth, maskHeight, contactLength, bounds)
        || (volumes !== undefined && reach !== undefined && !contactDepthItemReached(item, volumes, reach, bounds))) {
        statics?.skip(track);
        continue;
      }
    }
    relevant.push(item);
  }
  // Pass 1: pure built-in inspection of the rest (no feature.select callbacks run, so one memo stays sound).
  const initialMemo = createReplayProofMemo({ reuseTextureProofs: true });
  const candidates: RenderItem[] = [];
  for (const item of relevant) {
    const track = tracks.get(item), recent = statics?.provenRecently(track) === true;
    const excludedReason = checkBuiltInItem(item, initialMemo, recent);
    if (!recent && excludedReason === null) statics?.proved(track);
    if (excludedReason === null) candidates.push(item);
    else recordExcluded(item, excludedReason);
  }
  // Pass 2: check active shader deformation/alpha features on surviving items.
  let included: RenderItem[];
  if (relevantFeatures.length === 0) {
    included = candidates;
  } else {
    const afterFeatures: RenderItem[] = [];
    for (const item of candidates) {
      let featureReason: string | null = null;
      for (const feature of relevantFeatures) {
        if (feature.id === PRD06_DEFORM_FEATURE_ID && (item.skinning || item.morphTargets?.length || item.morphWeights?.length)) continue;
        const selected = feature.select({ item, pass: "forward", tier: ctx.tier, flags: ctx.flags, frameContext: ctx });
        if (selected !== undefined) {
          featureReason = `shader feature ${feature.id}`;
          break;
        }
      }
      if (featureReason === null) afterFeatures.push(item);
      else recordExcluded(item, featureReason);
    }
    // Pass 3: re-verify surviving items with a fresh memo in case a custom feature.select mutated an earlier participant.
    // When every relevant feature is a guarded stock feature (its original select, which runs no caller code), pass 2
    // cannot have mutated anything, so pass 1's proof still holds: skipping the second proof halves the per-frame cost.
    if (relevantFeatures.every(stockReplaySafeFeature)) {
      included = afterFeatures;
    } else {
      advanceCasterInputEpoch();
      const postMemo = createReplayProofMemo();
      included = [];
      for (const item of afterFeatures) {
        if (item.onBeforeRender) fail(item, "a draw callback that may change the scene");
        const recheck = checkBuiltInItem(item, postMemo);
        if (recheck === null) included.push(item);
        else recordExcluded(item, recheck);
      }
    }
  }
  if (excluded.size > 0) {
    const reasonKey = `CONTACT_SHADOW_PARTIAL:${[...excluded.keys()].sort().join("|")}`;
    if (!warnedOnce.has(reasonKey)) {
      warnOnce(
        `CONTACT_SHADOW_PARTIAL: participants with ${[...excluded.entries()].sort(([a], [b]) => a < b ? -1 : 1).map(([reason, labels]) => `${reason} (${labels.length}: ${labels.slice(0, 3).join(", ")})`).join("; ")} are outside the contact shadow depth and receive the mask of the surface behind them.`,
        reasonKey
      );
    }
  }
  if (!statics || !viewProjection) return included;
  return statics.resolve(included, included.map((item) => tracks.get(item)), (bounds) => boundsOutsideView(bounds, viewProjection));
  function checkBuiltInItem(item: RenderItem, activeMemo: ReturnType<typeof createReplayProofMemo>, provenRecently = false): string | null {
    // Providers were proven once above for ctx.flags; nothing in this function runs user code.
    if (!provenRecently && !forwardContactGeometrySafe(item, ctx.flags, true, activeMemo)) return "an unverified material or geometry participant";
    if (item.instanceTransforms !== undefined && item.instanceTransforms.length === 0) return null;
    const material = item.material;
    const base = material instanceof MaterialInstance ? material.baseMaterial : material;
    // Custom and graph materials: outside strict, a pristine one is represented in the mask depth either by its own
    // paired depth program (`castShadow: true`: the author's vertex stage, skinning variants included) or, for a graph
    // that does not move vertices, by the position-only depth. Anything else keeps the old refusal.
    const portable = base instanceof PortableShaderMaterial ? base : undefined;
    if (portable && (strict || !portableContactDepthRepresentable(item, portable))) return "an unverified custom or graph material participant";
    if (!portable && !provenRecently && !forwardContactParticipantSafe(item, ctx.flags, true, activeMemo)) return "an unverified material or geometry participant";
    if (item.geometry.topology !== "triangles") return "non-triangle coverage";
    if (item.geometryMatrix && !identityMatrix(item.geometryMatrix)) return "a geometry transform";
    if (item.instanceAttributes?.length || (item.instanceCount !== undefined && item.instanceCount > 1 && !item.instanceTransforms)) return "custom instance attributes";
    // Skinned and morphed participants are drawn by the mask depth with the same deformation the forward pass applies
    // (skinning variant in the depth shader, CPU morph resolve in DepthPass); a malformed deformation contract fails here.
    if ((item.morphTargets === undefined) !== (item.morphWeights === undefined)) return "skinning or morph deformation";
    if ((item.lodFade !== undefined && Math.abs(item.lodFade) < 0.999) || (item.cameraFade !== undefined && item.cameraFade < 0.999)) return "dithered coverage";
    if (item.modelViewProjectionMatrix && ctx.camera) {
      const model = (item.modelMatrix ?? identity) as Mat4;
      const cameraMvp = multiplyMat4(ctx.camera.viewProjectionMatrix as unknown as Mat4, model);
      const rasterMvp = multiplyMat4((ctx.rasterViewProjectionMatrix ?? ctx.camera.viewProjectionMatrix) as unknown as Mat4, model);
      if (!sameMatrix(item.modelViewProjectionMatrix, cameraMvp) && !sameMatrix(item.modelViewProjectionMatrix, rasterMvp)) return "an independent model-view-projection matrix";
    }
    if (base) {
      const state = base.renderState;
      const proto = Object.getPrototypeOf(base);
      if (blendStateIsTransparent(state) || !state.depthTest || !state.depthWrite || (state.depthCompareV2 ?? state.depthCompare) !== "less-equal"
        || state.alphaToCoverage === true || state.polygonOffset != null || state.stencil != null || state.scissor != null || renderStateHasExtendedCommandFields(state)) return "a material depth or blend state";
      const cutoff = material!.getParameter("u_alphaCutoff");
      if (typeof cutoff === "number" && cutoff > 0) return "alpha-tested coverage";
      if (material!.getParameter("u_spriteMode") === 1 || material!.getParameter("u_roundPoints") === 1) return "sprite or point coverage";
      if (!portable && proto !== UnlitMaterial.prototype && proto !== PBRMaterial.prototype && proto !== TexturedPBRMaterial.prototype && proto !== InstancedPBRMaterial.prototype && proto !== SkinnedLitMaterial.prototype) {
        return "an unknown material shader";
      }
    }
    const clipped = item as RenderItem & { readonly globalClipping?: { readonly enabled?: boolean; readonly disposed?: boolean; readonly planes?: readonly unknown[] }; readonly materialClipping?: { readonly enabled?: boolean; readonly disposed?: boolean; readonly planes?: readonly unknown[] } };
    const materialClip = (base as typeof base & { readonly clipping?: typeof clipped.materialClipping })?.clipping;
    const gClip = clipped.globalClipping;
    const mClip = clipped.materialClipping ?? materialClip;
    if (item.inheritedClipping?.some(group => group.enabled !== false && !group.disposed && group.planes.length > 0)
      || (gClip && gClip.enabled !== false && !gClip.disposed && (gClip.planes?.length ?? 0) > 0)
      || (mClip && mClip.enabled !== false && !mClip.disposed && (mClip.planes?.length ?? 0) > 0)) return "clipping coverage";
    return null;
  }
}

const NO_CONSUMER_WARN_FRAMES = 30;
const noConsumerRuns = new WeakMap<object, number>();

/** `prd04.tangentFrame` (hooks vertex:world + fragment:normal) writes a tangent varying only, so camera depth is unchanged. */
function isStockTangentFrameFeature(feature: { readonly id: string; readonly owner?: string; readonly hooks: readonly string[] }): boolean {
  return feature.id === "prd04.tangentFrame" && feature.owner === "prd04"
    && feature.hooks.length === 2 && feature.hooks[0] === "vertex:world" && feature.hooks[1] === "fragment:normal";
}

/** True when the mask depth reproduces a portable (custom or graph) material's clip positions. */
function portableContactDepthRepresentable(item: RenderItem, base: PortableShaderMaterial): boolean {
  if (base.disposed || !base.graphSourcesPristine || base.graphRequiresWebGPU) return false;
  if (customDepthShaderKeyOf(item.material) !== undefined) return true;
  return base.graphMaterial && !base.graphDisplaced && !item.skinning;
}

/**
 * Orthographic cameras do not always say so: the frame camera's `projection` defaults to "perspective" when the scene
 * camera has no such field (OrthographicCamera has none), which on the first GPU orthographic run left the mask at all
 * ones. The combined view-projection settles it: an orthographic matrix leaves clip w at exactly 1 (fourth row 0,0,0,1;
 * column-major elements 3, 7, 11, 15), a perspective one does not.
 */
export function isOrthographicFrameCamera(camera: { readonly projection: string; readonly viewProjectionMatrix: ArrayLike<number> }): boolean {
  if (camera.projection === "orthographic") return true;
  const m = camera.viewProjectionMatrix;
  if (m.length < 16) return false;
  const eps = 1e-6;
  return Math.abs(m[3]!) < eps && Math.abs(m[7]!) < eps && Math.abs(m[11]!) < eps && Math.abs(m[15]! - 1) < eps;
}

/** `shading`: phase `shadows`, own depth, published to forward. `tier-default`: phase `after-opaque`, scene depth, not published. */
type ContactMode = "shading" | "tier-default";
interface ContactPassCache {
  readonly passes: WeakMap<object, ContactShadowPass>;
  readonly refs: Set<WeakRef<ContactShadowPass>>;
  /** Merged unmoving depth per device and renderer (two renderers on one device draw different scenes). */
  readonly statics: WeakMap<object, WeakMap<object, ContactStaticDepth>>;
  readonly staticRefs: Set<WeakRef<ContactStaticDepth>>;
}

function staticDepthFor(cache: ContactPassCache, ctx: FrameContributorContext): ContactStaticDepth | undefined {
  const scope = ctx.postScopeId;
  if (typeof scope !== "object" || scope === null) return undefined;
  let scopes = cache.statics.get(ctx.device);
  if (!scopes) cache.statics.set(ctx.device, scopes = new WeakMap());
  let statics = scopes.get(scope);
  if (!statics) {
    scopes.set(scope, statics = new ContactStaticDepth());
    for (const ref of cache.staticRefs) if (!ref.deref()) cache.staticRefs.delete(ref);
    cache.staticRefs.add(new WeakRef(statics));
  }
  return statics;
}

// Camera-depth shading accepts only rigid opaque participants. Its variant
// key encodes instancing directly; registered shadow-feature callbacks are
// unnecessary and could mutate a different participant during depth draws.
const SHADING_DEPTH_FEATURES = Object.freeze([]) as ReturnType<typeof prd02DepthFeatures>;

class Prd02ContactShadowsRenderPass extends BaseRenderPass {
  private readonly pass: ContactShadowPass;
  private readonly input: ContactShadowPassInput;
  private readonly sunTowardLight: readonly number[];
  private readonly casterCount: number;
  private readonly statics: ContactStaticDepth | undefined;

  constructor(
    private readonly ctx: FrameContributorContext,
    private readonly request: ContactShadowOptions,
    private readonly mode: ContactMode,
    sunDirection: readonly [number, number, number] | null,
    private readonly marched: readonly ContactShadowMarchedLight[],
    cache: ContactPassCache,
    private readonly rayTraced: RayTracedSunShadowConfig | null = null
  ) {
    super("prd02.contactShadows", [], mode === "shading" ? [CONTACT_MASK_BLACKBOARD_KEY] : []);
    if (mode === "shading") registerContactShadowShadingPass(this, Prd02ContactShadowsRenderPass.prototype, originalShadingPassExecute);
    const shading = mode === "shading";
    const depthFeatures = shading ? SHADING_DEPTH_FEATURES : prd02DepthFeatures();
    // `CollectedLight.direction` is the direction the light travels; the march wants the direction
    // TOWARD the light (the forward shaders use `lightDirection = -direction` the same way).
    const input = {
      sunDirection: sunDirection ? ([-sunDirection[0], -sunDirection[1], -sunDirection[2]] as const) : ([0, 1, 0] as const),
      ...(shading ? { lights: marched.map((light) => light.input), lightVolumes: marched.map((light) => light.volume), localSteps: Math.min(request.steps ?? 12, CONTACT_SHADOW_LOCAL_STEPS[tierNameOf(ctx) ?? "high"]) } : {}),
      camera: ctx.camera
        ? {
            viewMatrix: ctx.camera.viewMatrix,
            projectionMatrix: ctx.camera.projectionMatrix,
            // The frame camera's separate view/projection can be identity (the production renderer resolves
            // cameras that expose only a combined matrix), so the march works from the combined one.
            // Renderer updates this shared f32 matrix in place after temporal
            // jitter is chosen, before the graph executes.
            viewProjectionMatrix: ctx.rasterViewProjectionMatrix ?? ctx.camera.viewProjectionMatrix,
            near: ctx.camera.near,
            far: ctx.camera.far,
            ...(ctx.camera.depth ? { depth: ctx.camera.depth } : {}),
            orthographic: isOrthographicFrameCamera(ctx.camera)
          }
        : {
            viewMatrix: new Float32Array(16).fill(0),
            projectionMatrix: new Float32Array(16).fill(0),
            near: 0.1,
            far: 100
          },
      // Shading mode: forward has not run yet in the `shadows` phase, so the pass renders its own depth.
      // Tier-default mode: the C-01 scene depth copy exists after the opaque pass, as before WP-4.
      ...(shading ? {} : { sceneDepth: ctx.sceneDepth }),
      // Shading participants are checked at execute time before inspecting or copying any item.
      casters: shading ? [] : ctx.items.filter(prd02ShadowCasterEligible),
      depthPassOptions: {
        shaderLibrary: depthLibraryFor(ctx.device),
        checkedSubmission: ctx.device.kind === "webgpu",
        timeSeconds: ctx.timeSeconds,
        ...(ctx.camera ? { cameraPosition: ctx.camera.position } : {}),
        ...(ctx.camera?.depth ? { depthConvention: ctx.camera.depth } : {}),
        // A logarithmic camera prepass encodes against the frame view and range.
        ...(ctx.camera?.depth?.mode === "logarithmic" ? { depthViewMatrix: ctx.camera.viewMatrix, depthRange: { near: ctx.camera.near, far: ctx.camera.far } } : {}),
        variantResolver: (item: RenderItem) =>
          resolvePrd02ShadowCasterVariant(item, ctx.flags, ctx.tier, depthFeatures),
        depthVariantFeatures: depthFeatures
      },
      options: request
    } satisfies ContactShadowPassInput;
    let pass = cache.passes.get(ctx.device);
    if (!pass) {
      pass = new ContactShadowPass(input);
      cache.passes.set(ctx.device, pass);
      // The lane is registered globally. Do not retain dead devices merely so
      // an explicitly disposed contributor can release its remaining passes.
      for (const ref of cache.refs) if (!ref.deref()) cache.refs.delete(ref);
      cache.refs.add(new WeakRef(pass));
    }
    this.pass = pass;
    this.statics = shading ? staticDepthFor(cache, ctx) : undefined;
    this.input = input;
    this.sunTowardLight = input.sunDirection;
    this.casterCount = shading ? ctx.items.length : input.casters.length;
  }

  execute(context: RenderPassContext): void {
    latestContactDevice = new WeakRef(this.ctx.device);
    if (this.rayTraced) recordRayTracedSunShadows(this.ctx.device, false);
    let rayTracedDiagnostics: NonNullable<ContactShadowsDiagnostics["contactShadows"]["rayTraced"]> | undefined;
    let unavailable: string | undefined;
    if (this.mode === "shading") {
      // The forward counters still hold the PREVIOUS frame's draws here (they reset on publish): a mask that
      // was published but that no drawn program sampled means the effect is silently doing nothing.
      const last = contactShadowMaskDrawCounters(this.ctx.device);
      if (contactShadowMaskBelongsToView(this.ctx) && last.calls > 0 && last.maskedDraws === 0) {
        unavailable = CONTACT_SHADOWS_NO_CONSUMER_REASON;
        // Programs compile asynchronously, so the first frames after a mount draw only the programs that are ready (often
        // none of the lit ones): warn only once the mask has gone unsampled for a sustained run of frames.
        const run = (noConsumerRuns.get(this.ctx.device) ?? 0) + 1;
        noConsumerRuns.set(this.ctx.device, run);
        if (run >= NO_CONSUMER_WARN_FRAMES) warnOnce("effects.contactShadows() has no visible effect: no drawn program samples the mask. The mask affects only shadow-casting lights on eligible opaque receivers.");
      } else if (last.maskedDraws > 0) {
        noConsumerRuns.delete(this.ctx.device);
      }
      setContactShadowMask(this.ctx.device, undefined);
    }
    this.ctx.blackboard.delete(CONTACT_MASK_BLACKBOARD_KEY);
    try {
      if (context.device !== this.ctx.device || context.width !== this.ctx.width || context.height !== this.ctx.height) {
        throw new RenderDeviceError("Contact shadow pass frame context does not match its target", "CONTACT_SHADOW_FRAME_MISMATCH");
      }
      if (this.mode === "shading" && !validContactShadowFrameIdentity(this.ctx)) {
        throw new RenderDeviceError("Contact shadows require a renderer, view and frame identity", "CONTACT_SHADOW_FRAME_IDENTITY_REQUIRED");
      }
      if (this.mode === "shading" && this.ctx.rasterViewportIsFull !== true) {
        throw new RenderDeviceError("Contact shadows require a verified full raster viewport", "CONTACT_SHADOW_VIEWPORT_UNSUPPORTED");
      }
      if (this.mode === "shading" && this.marched.length === 0) {
        throw new RenderDeviceError("Contact shadows require an identifiable shadow-casting light", "CONTACT_SHADOW_LIGHT_IDENTITY_REQUIRED");
      }
      let depthItems: readonly RenderItem[] = this.ctx.items;
      if (this.mode === "shading") {
        const strict = this.ctx.flags.on("A3D_QR_STRICT");
        // The renderer already decided this frame's graph cannot carry a verified mask: publish nothing.
        const degraded = this.ctx.blackboard.get(CONTACT_SHADOW_DEGRADED_KEY);
        if (!strict && typeof degraded === "string") {
          recordUnavailable(this.ctx, `degraded:${degraded}`, `CONTACT_SHADOW_DEGRADED: ${degraded}. The contact shadow mask is skipped; the scene still draws.`);
          return;
        }
        try { depthItems = validateContactDepthItems(this.ctx, this.request.length ?? 0.25, this.marched, strict ? undefined : this.statics); }
        catch (error) {
          if (strict || !(error instanceof RenderDeviceError) || error.code !== "CONTACT_SHADOW_DEPTH_UNSUPPORTED") throw error;
          // A participant the mask's camera depth cannot represent: degrade to no mask for the frame instead of failing the mount.
          recordUnavailable(this.ctx, "degraded:depth-participants", `CONTACT_SHADOW_DEGRADED: ${error.message}. The contact shadow mask is skipped; the scene still draws.`);
          return;
        }
      }
      let trace: ContactShadowPassInput["trace"];
      if (this.rayTraced) {
        // Every eligible caster goes into the BVH (not only the depth participants): a caster outside the camera view
        // still shadows what the camera sees.
        const camera = this.ctx.camera!;
        const projection = camera.projectionMatrix;
        const scene = sunShadowSceneFor(this.ctx.device, this.ctx.items, this.rayTraced.maxTriangles, this.ctx.frameIndex, {
          sun: unitSun(this.sunTowardLight),
          view: { viewMatrix: camera.viewMatrix, orthographic: isOrthographicFrameCamera(camera), halfHeight: 1 / (projection[5] || 1), viewportHeight: this.ctx.height }
        });
        warnRayTracedPartialOnce(scene.excluded);
        const samples = tierNameOf(this.ctx) === "low" ? 1 : rayTracedSampleCount(this.rayTraced, tierNameOf(this.ctx));
        trace = {
          scene, samples, frameIndex: this.ctx.frameIndex,
          sunAngularRadius: this.rayTraced.sunAngularRadius, normalBias: this.rayTraced.normalBias,
          maxRayDistance: this.rayTraced.maxRayDistance, temporalAlpha: this.rayTraced.temporalAlpha
        };
        rayTracedDiagnostics = {
          traced: false, triangles: scene.triangleCount, bvhNodes: scene.nodeCount, rebuilt: scene.rebuilt, excluded: scene.excluded.length, samples, temporal: false,
          instances: scene.instanceCount, blas: scene.blasCount, refitted: scene.refitted, blasRebuilt: scene.blasRebuilt,
          lod: scene.lod.length, alphaInstances: scene.alphaInstances
        };
      }
      // The reusable pass may have been referenced by another queued graph;
      // select this particular graph's camera and items immediately before use.
      this.pass.configure(this.mode === "shading" ? {
        ...this.input,
        casters: contactDepthItems(depthItems),
        depthPassOptions: { ...this.input.depthPassOptions, timeSeconds: this.ctx.timeSeconds, cameraPosition: this.ctx.camera!.position },
        ...(trace ? { trace } : {})
      } : this.input);
      this.pass.execute(context);
      const mask = this.pass.maskTexture();
      this.ctx.blackboard.set(CONTACT_MASK_BLACKBOARD_KEY, mask);
      // The white fallback is useful for diagnostics but was not marched and is
      // never published to shading. A checked successful draw is required.
      if (this.mode === "shading" && mask && this.pass.passExecuted()) {
        const intensity = this.request.intensity ?? 1;
        const position = this.ctx.camera?.position ?? [0, 0, 0];
        if (intensity > 0) {
          setContactShadowMask(this.ctx.device,
            { texture: mask, width: context.width, height: context.height, strength: intensity, cameraPosition: [position[0], position[1], position[2]],
              sourceLight: this.marched[0]!.source, sourceLights: this.marched.map((light) => light.source), layout: this.pass.maskLayout() },
            this.ctx, this.pass.maskTarget() ?? undefined);
          if (!resolveContactShadowMask({ device: context.device, width: context.width, height: context.height, frame: this.ctx })) {
            throw new RenderDeviceError("Contact shadow mask could not be published for this frame", "CONTACT_SHADOW_PUBLICATION_FAILED");
          }
          if (this.rayTraced && rayTracedDiagnostics) {
            rayTracedDiagnostics = { ...rayTracedDiagnostics, traced: true, temporal: this.pass.traceTemporal() };
            recordRayTracedSunShadows(this.ctx.device, this.rayTraced.replaceShadowMap);
          }
        }
      }
    } catch (error) {
      setContactShadowMask(this.ctx.device, undefined);
      this.ctx.blackboard.delete(CONTACT_MASK_BLACKBOARD_KEY);
      latestContactDiagnostics = { contactShadows: { passExecuted: false, depthSource: this.pass.depthSource(), unavailable: "producer-failed",
        ...(rayTracedDiagnostics ? { rayTraced: rayTracedDiagnostics } : {}) } };
      throw error;
    }
    const probing = (globalThis as { __A3D_CONTACT_PROBE__?: boolean }).__A3D_CONTACT_PROBE__ === true;
    latestContactDiagnostics = {
      contactShadows: {
        passExecuted: this.pass.passExecuted(),
        depthSource: this.pass.depthSource(),
        ...(unavailable ? { unavailable } : {}),
        ...(probing ? { probe: this.collectProbe(context) } : {}),
        ...(rayTracedDiagnostics ? { rayTraced: rayTracedDiagnostics } : {})
      }
    };
  }

  private collectProbe(context: RenderPassContext): Readonly<Record<string, unknown>> {
    const camera = this.ctx.camera;
    return {
      ...this.pass.probe(context.device),
      publishedToShading: this.mode === "shading",
      request: this.request,
      sunTowardLight: this.sunTowardLight,
      frameSize: [context.width, context.height],
      camera: camera
        ? { view: Array.from(camera.viewMatrix), projection: Array.from(camera.projectionMatrix), viewProjection: Array.from(camera.viewProjectionMatrix), near: camera.near, far: camera.far }
        : null,
      casterCount: this.casterCount
    };
  }
}

const CONTACT_SHADOW_DEGRADED_KEY = "prd02.contactShadowDegraded";

const originalShadingPassExecute = Prd02ContactShadowsRenderPass.prototype.execute;

/** Records that the scene asked for the mask but this frame cannot produce one, and says so once. */
function recordUnavailable(ctx: FrameContributorContext, reason: string, detail: string): void {
  latestContactDevice = new WeakRef(ctx.device);
  latestContactDiagnostics = { contactShadows: { passExecuted: false, depthSource: "none", unavailable: reason } };
  warnOnce(detail);
}

const selectiveContributors = new WeakMap<FrameContributor, FrameContributorFingerprint>();
const stockDepthFeatures = new WeakMap<object, { descriptors: PropertyDescriptorMap; arrays: Map<string, readonly unknown[]> }>();

/** Snapshot the lane's built-ins at factory registration, before frame use. */
function captureStockDepthFeatures(): void {
  for (const feature of prd02DepthFeatures()) {
    if (stockDepthFeatures.has(feature)) continue;
    const descriptors = Object.getOwnPropertyDescriptors(feature);
    const arrays = new Map<string, readonly unknown[]>();
    for (const key of ["passes", "chunks", "hooks"] as const) {
      const value = descriptors[key]?.value;
      if (Array.isArray(value)) arrays.set(key, [...value]);
    }
    stockDepthFeatures.set(feature, { descriptors, arrays });
  }
}

export function isStockPrd02DepthFeature(feature: object): boolean {
  const snapshot = stockDepthFeatures.get(feature);
  if (!snapshot || Object.getPrototypeOf(feature) !== Object.prototype) return false;
  const current = Object.getOwnPropertyDescriptors(feature);
  const keys = Reflect.ownKeys(snapshot.descriptors);
  if (Reflect.ownKeys(current).length !== keys.length) return false;
  for (const key of keys) {
    const a = Reflect.get(current, key) as PropertyDescriptor | undefined;
    const b = Reflect.get(snapshot.descriptors, key) as PropertyDescriptor | undefined;
    if (!a || !b || a.value !== b.value || a.get !== undefined || a.set !== undefined ||
        a.writable !== b.writable || a.configurable !== b.configurable || a.enumerable !== b.enumerable) return false;
  }
  for (const [key, expected] of snapshot.arrays) {
    const actual = current[key]?.value;
    if (!Array.isArray(actual) || Object.getPrototypeOf(actual) !== Array.prototype ||
        actual.length !== expected.length || Reflect.ownKeys(actual).length !== expected.length + 1 ||
        !expected.every((value, index) => Object.getOwnPropertyDescriptor(actual, index)?.value === value)) return false;
  }
  return true;
}

export function isStockPrd02ContactShadowsContributor(contributor: FrameContributor): boolean {
  const fingerprint = selectiveContributors.get(contributor);
  return fingerprint !== undefined && matchesFrameContributor(contributor, fingerprint);
}

registerStockOffscreenContributorVerifier(isStockPrd02ContactShadowsContributor);
registerStockPrd02DepthFeatureVerifier(isStockPrd02DepthFeature);

export function createPrd02ContactShadowsContributor(): FrameContributor {
  prd02DepthFeatures();
  captureStockDepthFeatures();
  // One reusable pass per device for this contributor, released on disposal or loss.
  let cache: ContactPassCache = { passes: new WeakMap(), refs: new Set(), statics: new WeakMap(), staticRefs: new Set() };
  // Devices that traced: their cached BVH textures are released with the contributor.
  const rayTracedDevices = new Set<RenderDevice>();
  const contributor: FrameContributor = {
    id: "prd02.contactShadows",
    owner: "prd02",
    flag: "A3D_QR_LIGHTING",
    // Feeding shading runs in `shadows`, before the forward pass is queued, so the mask exists when forward
    // shading samples it (u_contactShadowMask). The tier-default path keeps its pre-WP-4 `after-opaque` slot.
    phases: ["shadows", "after-opaque"],
    passes: (phase, ctx) => {
      const rayTraced = readPrd02KillSwitches(ctx.source).shadows ? rayTracedShadowRequest(ctx) : null;
      if (rayTraced) {
        if (phase !== "shadows") return [];
        rayTracedDevices.add(ctx.device);
        if (!ctx.camera) {
          recordRayTracedSunShadows(ctx.device, false);
          setContactShadowMask(ctx.device, undefined);
          ctx.blackboard.delete(CONTACT_MASK_BLACKBOARD_KEY);
          return [];
        }
        const { sunDirection } = collectShadowSystemLights(ctx);
        if (!sunDirection) {
          recordRayTracedSunShadows(ctx.device, false);
          setContactShadowMask(ctx.device, undefined);
          ctx.blackboard.delete(CONTACT_MASK_BLACKBOARD_KEY);
          recordUnavailable(ctx, CONTACT_SHADOWS_NO_SUN_REASON,
            "shadows.rayTraced() has no visible effect: the scene has no shadow-casting directional light. Add a directional light with shadow: true.");
          return [];
        }
        // An authored effects.contactShadows() still tunes the march that covers casters outside the BVH.
        const request: ContactShadowOptions = { ...(contactShadowOptIn(ctx) ?? {}), intensity: rayTraced.intensity };
        // The trace covers the sun (the first visible shadow-casting directional light, as collectShadowSystemLights
        // picks it); spot and point casters keep their shadow maps in this mode.
        const sun = contactShadowMarchedLights(ctx, { ...request, lights: "sun" }).slice(0, 1);
        if (sun.length === 0) {
          recordRayTracedSunShadows(ctx.device, false);
          setContactShadowMask(ctx.device, undefined);
          ctx.blackboard.delete(CONTACT_MASK_BLACKBOARD_KEY);
          recordUnavailable(ctx, CONTACT_SHADOWS_NO_SUN_REASON,
            "shadows.rayTraced() has no visible effect: the scene has no shadow-casting directional light. Add a directional light with shadow: true.");
          return [];
        }
        return [new Prd02ContactShadowsRenderPass(ctx, request, "shading", sunDirection, sun, cache, rayTraced)];
      }
      const request = contactShadowRequest(ctx);
      const feedsShading = contactShadowOptIn(ctx) !== null || ctx.flags.on(CONTACT_SHADOWS_SUB_FLAG);
      if (phase === "shadows") {
        // A frame that does not build a mask clears the previous one; the shading branch publishes in execute()
        // and leaves the previous frame's mask and draw counters in place until then, so it can check them.
        if (!request || !ctx.camera || !feedsShading) {
          setContactShadowMask(ctx.device, undefined);
          ctx.blackboard.delete(CONTACT_MASK_BLACKBOARD_KEY);
          return [];
        }
        // Every shadow-casting light is marched toward itself; with none there is nothing to march and no consumer.
        const marched = contactShadowMarchedLights(ctx, request);
        if (marched.length === 0) {
          setContactShadowMask(ctx.device, undefined);
          ctx.blackboard.delete(CONTACT_MASK_BLACKBOARD_KEY);
          const sunOnly = request.lights === "sun";
          recordUnavailable(
            ctx,
            sunOnly ? CONTACT_SHADOWS_NO_SUN_REASON : CONTACT_SHADOWS_NO_CASTER_REASON,
            sunOnly
              ? "effects.contactShadows({ lights: \"sun\" }) has no visible effect: the scene has no shadow-casting directional light. Add one with shadow: true, or use lights: \"shadowed\" to march spot and point casters."
              : "effects.contactShadows() has no visible effect: the scene has no shadow-casting light. Give a directional, spot or point light shadow: true."
          );
          return [];
        }
        return [new Prd02ContactShadowsRenderPass(ctx, request, "shading", null, marched, cache)];
      }
      if (phase !== "after-opaque") return [];
      if (!request || !ctx.camera || feedsShading) return [];
      const { sunDirection } = collectShadowSystemLights(ctx);
      return [new Prd02ContactShadowsRenderPass(ctx, request, "tier-default", sunDirection, [], cache)];
    },
    dispose: () => {
      const failures: unknown[] = [];
      for (const device of rayTracedDevices) {
        try { releaseSunShadowScene(device); recordRayTracedSunShadows(device, false); } catch (error) { failures.push(error); }
      }
      rayTracedDevices.clear();
      for (const ref of cache.refs) {
        try { ref.deref()?.dispose(); } catch (error) { failures.push(error); }
      }
      cache.refs.clear();
      for (const ref of cache.staticRefs) {
        try { ref.deref()?.dispose(); } catch (error) { failures.push(error); }
      }
      cache.staticRefs.clear();
      cache = { passes: new WeakMap(), refs: new Set(), statics: new WeakMap(), staticRefs: new Set() };
      if (failures.length) throw new AggregateError(failures, "Contact shadow contributor disposal failed");
    }
  };
  // The shadows hook can only render depth and visibility to its own targets;
  // it restores the caller's target even on failure and never writes scene color.
  registerBenchmarkNonSceneContributor(contributor, ["shadows"]);
  selectiveContributors.set(contributor, captureFrameContributor(contributor));
  return contributor;
}

/** The unit vector toward the sun the trace jitters around (the trace normalizes the same input). */
function unitSun(direction: readonly number[]): readonly [number, number, number] {
  const x = direction[0] ?? 0, y = direction[1] ?? 1, z = direction[2] ?? 0;
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
}
