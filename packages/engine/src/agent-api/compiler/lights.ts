// PR 0b-1 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts; 0 changed logic lines.

import type { AuraColor, AuraLightNode, AuraRuntimeNodeHandle, AuraRuntimeNodeRegistry, AuraSceneNode, AuraSceneSnapshot, AuraVec3, ProductionRuntimeLightDescriptor } from "../nodes/types.js";
import type { AuraLightPatch, AuraLightTransitionOptions } from "../nodes/types/runtime.js";
import { resolveLocalShadowSettings } from "./localShadowSettings.js";
import type { AuraDirectionalShadowOptions, AuraLightingModel, AuraLocalShadowOptions } from "../../contracts/lighting.js";
import { resolveQrFlags } from "../../contracts/flags.js";
import { parseHrefCached } from "../../contracts/urlCache.js";
import { colorToLinearRgb, multiplyRgb } from "../colorUtils.js";
import { parseAuraColor } from "../color.js";
import { clampNumber, normalizedDirection, productionRuntimeLightDirection, quaternionFromForwardDirection } from "../compiler/observations.js";
import { normalize3, rectBasisFromDirection, rotationQuaternion, rotationXYZ } from "../sceneMath.js";
import { runtimeNodeEffectiveVisibility, runtimeNodeHandleForSceneNode } from "../app/runtimeNodes.js";
import { sourceSceneNodeOf } from "./sceneGraph.js";
import { setLiveLightReader } from "./liveLines.js";
import { groups } from "../nodes/groups.js";
import type { CollectedLight } from "@aura3d/rendering";
import { DirectionalLight, PointLight, RectAreaLight, SpotLight, type Light } from "@aura3d/scene";
import type { AuraQualityTier } from "@aura3d/rendering/contracts";
// Deep import (lane-15 package export map untouched; FlagshipFoundation pattern).
import type { AuraLightData } from "@aura3d/rendering";
import type { PhotometricProfileTable } from "@aura3d/rendering";
import { sumProbeSH } from "./probeSH.js";
import { authoredAreaAnisotropy, authoredAreaBasis, authoredAreaShape, authoredAreaTexture } from "./areaLights.js";


export function createProductionRuntimeFallbackLights(flags?: { on(name: string): boolean }): readonly CollectedLight[] {
  // PRD-02: under A3D_QR_LIGHTING the authored-defaults fallback light rig is
  // replaced by the C-09 `prd02.neutral-room` environment source plus authored
  // light collection — no implicit directionals (F-02-01).
  // T0-28: callers with an app-resolved QrFlags pass it; the ambient
  // URL/env resolution below stays the fallback for flag-less callers.
  if (prd02LightingOn(flags)) return [];
  if (cachedProductionRuntimeFallbackLights) return cachedProductionRuntimeFallbackLights;
  const descriptors: readonly ProductionRuntimeLightDescriptor[] = [
    {
      kind: "directional",
      name: "aura3d-root-production-fallback-key-shadow",
      color: [1, 0.94, 0.82],
      intensity: 2.6,
      position: [0, 0, 0],
      direction: [0.44, -0.64, -0.63],
      range: 0,
      spotAngle: 0,
      penumbra: 0,
      shadowPriority: 3,
      shadowRequested: false,
      authoredLight: "fallback"
    },
    {
      kind: "directional",
      name: "aura3d-root-production-fallback-fill",
      color: [0.52, 0.64, 0.9],
      intensity: 0.64,
      position: [0, 0, 0],
      direction: [-0.5, -0.28, -0.82],
      range: 0,
      spotAngle: 0,
      penumbra: 0,
      shadowPriority: 0,
      shadowRequested: false,
      authoredLight: "fallback"
    },
    {
      kind: "directional",
      name: "aura3d-root-production-fallback-rim",
      color: [0.88, 0.94, 1],
      intensity: 0.88,
      position: [0, 0, 0],
      direction: [-0.24, -0.36, 0.9],
      range: 0,
      spotAngle: 0,
      penumbra: 0,
      shadowPriority: 0,
      shadowRequested: false,
      authoredLight: "fallback"
    }
  ];
  cachedProductionRuntimeFallbackLights = descriptors.map((descriptor, index) =>
    createProductionRuntimeCollectedLight(descriptor, index === 0)
  );
  return cachedProductionRuntimeFallbackLights;
}

let cachedProductionRuntimeFallbackLights: readonly CollectedLight[] | undefined;

export function createProductionRuntimeStudioLightDescriptors(
  node: AuraLightNode,
  name: string,
  color: readonly [number, number, number],
  intensity: number,
  position: AuraVec3
): readonly ProductionRuntimeLightDescriptor[] {
  const target = node.lookAt ?? [0, 0.75, 0] as const;
  const fillPosition: AuraVec3 = [
    position[0] === 0 ? 3.2 : -position[0],
    Math.max(1, position[1] * 0.72),
    position[2] * 0.58
  ];
  const rimPosition: AuraVec3 = [
    position[0] * 0.2,
    Math.max(1, position[1] * 0.88),
    position[2] === 0 ? -3.6 : -Math.abs(position[2])
  ];
  return [
    {
      kind: "directional",
      name: `${name}-key`,
      color,
      intensity,
      position,
      direction: productionRuntimeLightDirection(node, position),
      range: 0,
      spotAngle: 0,
      penumbra: 0,
      shadowPriority: 3,
      shadowRequested: false,
      authoredLight: node.light
    },
    {
      kind: "directional",
      name: `${name}-fill`,
      color: multiplyRgb(color, [0.62, 0.72, 1]),
      intensity: intensity * 0.32,
      position: fillPosition,
      direction: normalizedDirection(fillPosition, target),
      range: 0,
      spotAngle: 0,
      penumbra: 0,
      shadowPriority: 0,
      shadowRequested: false,
      authoredLight: node.light
    },
    {
      kind: "directional",
      name: `${name}-rim`,
      color: multiplyRgb(color, [0.84, 0.92, 1]),
      intensity: intensity * 0.54,
      position: rimPosition,
      direction: normalizedDirection(rimPosition, target),
      range: 0,
      spotAngle: 0,
      penumbra: 0,
      shadowPriority: 0,
      shadowRequested: false,
      authoredLight: node.light
    }
  ];
}

export function createProductionRuntimeCollectedLight(
  descriptor: ProductionRuntimeLightDescriptor & AreaLightDescriptorFields & { readonly decay?: number; readonly rectBasis?: ReturnType<typeof rectBasisFromDirection> },
  castsShadow: boolean
): CollectedLight {
  const rect = descriptor.kind === "rect-area";
  // Physical rect-area emitters cast through the local atlas; the legacy spot proxies of rect/softbox have no shadow map.
  const supportedShadow = castsShadow && (rect ? descriptor.twoSided !== true : descriptor.authoredLight !== "rect" && descriptor.authoredLight !== "softbox");
  const source: Light = descriptor.kind === "directional"
    ? new DirectionalLight(descriptor.name)
    : descriptor.kind === "point"
      ? new PointLight(descriptor.name)
      : rect
        ? new RectAreaLight(descriptor.name)
        : new SpotLight(descriptor.name);
  source.color = [...descriptor.color];
  source.intensity = descriptor.intensity;
  source.castsShadow = supportedShadow;
  source.layerMask = 0xffffffff;
  source.userData.aura3dAuthoredLight = descriptor.authoredLight;
  if (descriptor.authoredWidth !== undefined) source.userData.aura3dAuthoredWidth = descriptor.authoredWidth;
  if (descriptor.authoredHeight !== undefined) source.userData.aura3dAuthoredHeight = descriptor.authoredHeight;
  source.transform.setPosition(...descriptor.position);
  if (source instanceof PointLight || source instanceof SpotLight) {
    source.range = Math.max(0.001, descriptor.range);
    const decay = descriptor.decay ?? 2;
    if (Number.isFinite(Math.fround(decay))) source.decay = decay;
  }
  if (source instanceof RectAreaLight) {
    source.width = descriptor.authoredWidth ?? 1;
    source.height = descriptor.authoredHeight ?? 1;
    source.twoSided = descriptor.twoSided === true;
    if (descriptor.range > 0) source.range = descriptor.range;
  }
  if (source instanceof SpotLight) {
    source.angle = clampNumber(descriptor.spotAngle, 0.001, Math.PI / 2 - 0.001);
    source.penumbra = clampNumber(descriptor.penumbra, 0, 1);
  }
  if (!(source instanceof PointLight)) {
    const rotation = quaternionFromForwardDirection(descriptor.direction);
    source.transform.setRotation(rotation[0], rotation[1], rotation[2], rotation[3]);
  }
  source.updateWorldTransform(true);
  // E3: rect-area descriptors (physical path) carry their basis + size into
  // the collected light so the legacy packer's rect slots stop defaulting.
  const basis = rect ? descriptor.rectBasis ?? rectBasisFromDirection(descriptor.direction) : undefined;
  return {
    kind: descriptor.kind,
    color: descriptor.color,
    intensity: descriptor.intensity,
    position: descriptor.position,
    direction: normalize3(descriptor.direction),
    ...(basis ? { right: basis.right, up: basis.up } : {}),
    range: descriptor.range,
    ...(rect ? { width: descriptor.authoredWidth ?? 1, height: descriptor.authoredHeight ?? 1 } : {}),
    ...(descriptor.twoSided === true ? { twoSided: true } : {}),
    ...(rect && descriptor.areaShape ? { areaShape: descriptor.areaShape } : {}),
    ...(rect && descriptor.anisotropy !== undefined ? { anisotropy: descriptor.anisotropy } : {}),
    ...(rect && descriptor.areaTexture ? { areaTexture: descriptor.areaTexture } : {}),
    spotAngle: descriptor.spotAngle,
    penumbra: descriptor.penumbra,
    ...(descriptor.decay !== undefined ? { decay: descriptor.decay } : {}),
    castsShadow: supportedShadow,
    layerMask: 0xffffffff,
    source
  };
}

// ---------- PRD-02 §6.3 / §6.4 — physical units + caster selection (flag path) ----------

/**
 * Physical-light descriptor: what an authored `lights.*` node means in
 * three-r185 units (PRD-02 §6.3). Ambient/hemisphere are non-punctual and
 * resolve through the environment path, so they return `null`.
 */
export interface PhysicalLightDescriptor extends ProductionRuntimeLightDescriptor, AreaLightDescriptorFields {
  readonly rectBasis?: ReturnType<typeof rectBasisFromDirection>;
  /** Inverse-power exponent (PRD-02 §6.3); 0 = no falloff (directional/ambient). */
  readonly decay: number;
  readonly shadowOptions?: AuraDirectionalShadowOptions | AuraLocalShadowOptions;
}

/** `lights.area` extras a rect-area descriptor carries into its collected light (`compiler/areaLights.ts`). */
export interface AreaLightDescriptorFields {
  readonly areaShape?: CollectedLight["areaShape"];
  readonly anisotropy?: number;
  readonly areaTexture?: CollectedLight["areaTexture"];
}

/** Shape, anisotropy, emission texture and explicit emitter frame of a `lights.area` rect node (empty for a plain rect). */
function authoredAreaFields(node: AuraLightNode, direction: AuraVec3): AreaLightDescriptorFields & { readonly rectBasis?: ReturnType<typeof rectBasisFromDirection> } {
  const areaShape = authoredAreaShape(node);
  const anisotropy = authoredAreaAnisotropy(node);
  const areaTexture = authoredAreaTexture(node);
  const basis = areaShape || anisotropy !== undefined || areaTexture ? authoredAreaBasis(node, authoredRectFrame(node, direction).direction) : undefined;
  return {
    ...(areaShape ? { areaShape } : {}),
    ...(anisotropy !== undefined ? { anisotropy } : {}),
    ...(areaTexture ? { areaTexture } : {}),
    ...(basis ? { rectBasis: basis } : {})
  };
}

const FOUR_PI = 4 * Math.PI;

/** Validate raw scene nodes too, not only values passed through the builders. */
export function authoredRectTwoSided(node: AuraLightNode): boolean {
  if (node.twoSided !== undefined && typeof node.twoSided !== "boolean") {
    throw new TypeError("rect/softbox twoSided must be a boolean");
  }
  if (node.twoSided === true && (node.shadow === true || (typeof node.shadow === "object" && node.shadow !== null))) {
    throw new Error("TWO_SIDED_RECT_SHADOW_UNSUPPORTED: rect/softbox lights do not support two-sided shadow maps");
  }
  return node.twoSided === true;
}

function authoredRectFrame(node: AuraLightNode, direction: AuraVec3) {
  const rotation = node.quaternion ? rotationQuaternion(node.quaternion) : node.rotation ? rotationXYZ(node.rotation) : undefined;
  const forward: AuraVec3 = rotation && !node.target && !node.lookAt ? [-rotation[8]!, -rotation[9]!, -rotation[10]!] : direction;
  return { direction: forward, rectBasis: rectBasisFromDirection(forward, rotation) };
}

export function physicalLightDescriptor(node: AuraLightNode, name: string): PhysicalLightDescriptor | null {
  // E3: node.color is an AuraColor (usually "#hex"), not a linear tuple —
  // the raw cast shipped strings into shader color slots.
  const color = colorToLinearRgb(node.color ?? "#ffffff");
  const position = (node.position ?? [0, 0, 0]) as AuraVec3;
  const direction = productionRuntimeLightDirection(node, position);
  const shadowRequested = node.shadow === true || (typeof node.shadow === "object" && node.shadow !== null);
  const shadowDisabled = node.shadow === false;
  const shadowOptions = typeof node.shadow === "object" && node.shadow !== null ? node.shadow : undefined;
  switch (node.light) {
    case "directional":
    case "studio":
      return {
        kind: "directional",
        name,
        color,
        intensity: node.intensity ?? 3,
        position,
        direction,
        range: 0,
        spotAngle: 0,
        penumbra: 0,
        decay: 0,
        shadowPriority: 3,
        shadowRequested,
        shadowDisabled,
        shadowOptions,
        authoredLight: node.light
      };
    case "point": {
      const cd = node.power !== undefined ? node.power / FOUR_PI : (node.intensity ?? 8);
      return {
        kind: "point",
        name,
        color,
        intensity: cd,
        position,
        direction,
        range: node.distance ?? 0,
        spotAngle: 0,
        penumbra: 0,
        decay: node.decay ?? 2,
        shadowPriority: 1,
        shadowRequested,
        shadowDisabled,
        shadowOptions,
        authoredLight: "point"
      };
    }
    case "spot": {
      const cd = node.power !== undefined ? node.power / Math.PI : (node.intensity ?? 30);
      return {
        kind: "spot",
        name,
        color,
        intensity: cd,
        position,
        direction,
        range: node.distance ?? 0,
        spotAngle: node.angle ?? Math.PI / 6,
        penumbra: node.penumbra ?? 0,
        decay: node.decay ?? 2,
        shadowPriority: 2,
        shadowRequested,
        shadowDisabled,
        shadowOptions,
        authoredLight: "spot"
      };
    }
    case "rect":
    case "softbox": {
      return {
        kind: "rect-area",
        name,
        color,
        intensity: node.intensity ?? 1.4,
        position,
        ...authoredRectFrame(node, direction),
        range: 0,
        spotAngle: 0,
        penumbra: 0,
        decay: 0,
        shadowPriority: 1,
        // Rect / softbox lights cast through the local shadow atlas when `shadow` is set (observations.ts rectShadowSettings).
        shadowRequested,
        shadowDisabled: !shadowRequested,
        shadowOptions,
        authoredLight: node.light,
        authoredWidth: node.width ?? 1,
        authoredHeight: node.height ?? 1,
        ...(authoredRectTwoSided(node) ? { twoSided: true } : {}),
        ...authoredAreaFields(node, direction)
      };
    }
    default:
      return null; // ambient / hemisphere resolve through the environment path
  }
}

export interface ShadowedLightSelection {
  /** Descriptors that get shadow maps this frame, in atlas order. */
  readonly casters: readonly PhysicalLightDescriptor[];
  /** Names of shadow-requesting lights dropped by the tier cap (diagnostic). */
  readonly droppedNames: readonly string[];
}

/**
 * Caster selection (PRD-02 §6.4): explicit `shadow: true` first (priority,
 * then authored order), then `autoSunShadow` promotes the brightest
 * directional **only when no directional carries an explicit shadow
 * setting** (requested or disabled). Point/spot/rect never cast implicitly.
 */
export function selectShadowedLights(
  descriptors: readonly PhysicalLightDescriptor[],
  options: { readonly autoSunShadow?: boolean; readonly max?: number } = {}
): ShadowedLightSelection {
  const max = options.max ?? 4;
  const autoSun = options.autoSunShadow ?? true;
  const requested = descriptors.filter((d) => d.shadowRequested && !d.shadowDisabled);
  const casters: PhysicalLightDescriptor[] = [...requested].sort((a, b) =>
    b.shadowPriority - a.shadowPriority || a.name.localeCompare(b.name)
  );
  const anyDirectionalExplicit = descriptors.some((d) => d.kind === "directional" && (d.shadowRequested || d.shadowDisabled));
  if (autoSun && !anyDirectionalExplicit && casters.length < max) {
    const sun = descriptors
      .filter((d) => d.kind === "directional" && !d.shadowDisabled)
      .sort((a, b) => b.intensity - a.intensity || a.name.localeCompare(b.name))[0];
    if (sun) casters.push({ ...sun, shadowRequested: true });
  }
  const kept = casters.slice(0, Math.max(0, max));
  const dropped = casters.slice(Math.max(0, max)).map((d) => d.name);
  return { casters: kept, droppedNames: dropped };
}

/** lighting.quality "auto" → the C-27-resolved tier from the compile context (PRD-02 §6.8). */
export function resolveLightingTier(
  requested: AuraQualityTier | "auto" | undefined,
  ctx: { readonly quality: { readonly tier: AuraQualityTier } }
): AuraQualityTier {
  return !requested || requested === "auto" ? ctx.quality.tier : requested;
}

// ---------- PRD-02 Phase 2 — lighting model / flag resolution ----------

/**
 * `?aura-lighting=` URL override (C-10): "physical" | "legacy-3.0" | null.
 * `?a3dLighting=0|off|false` is the kill switch — it wins over every flag
 * source and forces the legacy path.
 */
export function readLightingModelFromUrl(url?: URL | string): { readonly model: AuraLightingModel | null; readonly disabled: boolean } {
  const href = url !== undefined
    ? (typeof url === "string" ? url : url.href)
    : (typeof location !== "undefined" ? location.href : undefined);
  if (!href) return { model: null, disabled: false };
  const params = parseHrefCached(href).searchParams;
  const kill = params.get("a3dLighting");
  if (kill !== null && (kill === "0" || kill === "off" || kill === "false" || kill === "")) {
    return { model: null, disabled: true };
  }
  const model = params.get("aura-lighting");
  if (model === "physical" || model === "legacy-3.0") return { model, disabled: false };
  return { model: null, disabled: false };
}

// ---------- PRD-02 §6.5 — `?a3dLighting=` surgical kill switches ----------

/** Internal kill switches (PRD-02 §6.5, parsed here — not QrFlags):
 *  `pmrem=cpu`, `atlas=off`, `shadowFilter=legacy-grid`, `shadows=off`,
 *  `background=off` — plus `csm=off`/`probes=off`/`contact=off` URL aliases
 *  for the real `A3D_QR_LIGHTING_*` sub-flags. */
export interface Prd02LightingKillSwitches {
  readonly pmrem: "cpu" | null;
  readonly atlas: boolean;          // false = sun-only shadows
  readonly shadowFilter: "legacy-grid" | null;
  readonly shadows: boolean;        // false = no shadow passes at all
  readonly background: boolean;     // false = prd02 background contributor off
  readonly csm: boolean;            // false = single fitted map
  readonly probes: boolean;
  readonly contact: boolean;
}

const KILL_SWITCH_DEFAULT: Prd02LightingKillSwitches = {
  pmrem: null, atlas: true, shadowFilter: null,
  shadows: true, background: true, csm: true, probes: true, contact: true
};

/** Parse `?a3dLighting=` (comma-separated `k=v` pairs; `a3dLighting=0|off`
 *  is the lane kill handled by `readLightingModelFromUrl`, not here). */
export function readLightingKillSwitches(url?: URL | string): Prd02LightingKillSwitches {
  const href = url !== undefined
    ? (typeof url === "string" ? url : url.href)
    : (typeof location !== "undefined" ? location.href : undefined);
  if (!href) return KILL_SWITCH_DEFAULT;
  const raw = parseHrefCached(href).searchParams.get("a3dLighting");
  if (!raw || raw === "0" || raw === "off" || raw === "false") return KILL_SWITCH_DEFAULT;
  const out = { ...KILL_SWITCH_DEFAULT } as Record<keyof Prd02LightingKillSwitches, unknown>;
  for (const pair of raw.split(",")) {
    const eq = pair.indexOf("=");
    if (eq < 0) continue;
    const key = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    const off = value === "0" || value === "off" || value === "false";
    switch (key) {
      case "pmrem": out.pmrem = value === "cpu" ? "cpu" : null; break;
      case "atlas": out.atlas = !off; break;
      case "shadowFilter": out.shadowFilter = value === "legacy-grid" ? "legacy-grid" : null; break;
      case "shadows": out.shadows = !off; break;
      case "background": out.background = !off; break;
      case "csm": out.csm = !off; break;
      case "probes": out.probes = !off; break;
      case "contact": out.contact = !off; break;
      default: break;
    }
  }
  return out as Prd02LightingKillSwitches;
}

/**
 * True when A3D_QR_LIGHTING applies for this compile: `ctx.flags` when the
 * C-36 context is available, else the ambient `?a3d-qr=` URL / `A3D_QR=`
 * env resolution — and never when `?a3dLighting=` kills it.
 */
export function prd02LightingOn(flags?: { on(name: string): boolean }, url?: URL | string): boolean {
  if (readLightingModelFromUrl(url).disabled) return false;
  if (flags) return flags.on("A3D_QR_LIGHTING");
  const href = typeof location !== "undefined" ? location.href : undefined;
  // With no `process` (a browser) the ambient resolution is a pure function of the page URL, and it ran on every frame.
  // With `process.env` present the environment can change between calls, so it is resolved each time.
  if (typeof process === "undefined") {
    if (ambientLightingMemo === undefined || ambientLightingMemo.href !== href) {
      ambientLightingMemo = { href, on: resolveQrFlags({ url: href, env: {} }).on("A3D_QR_LIGHTING") };
    }
    return ambientLightingMemo.on;
  }
  // An environment with no flag variables resolves exactly like the browser case above (URL only), so it shares
  // that memo; any A3D flag variable keeps the per-call resolution, since the environment can change between calls.
  const env = process.env;
  if (!hasEnvFlagVariables(env)) {
    if (ambientLightingMemo === undefined || ambientLightingMemo.href !== href) {
      ambientLightingMemo = { href, on: resolveQrFlags({ url: href, env: {} }).on("A3D_QR_LIGHTING") };
    }
    return ambientLightingMemo.on;
  }
  return resolveQrFlags({ url: href, env }).on("A3D_QR_LIGHTING");
}

/** True when `env` sets any variable `resolveQrFlags` reads (`A3D_QR`, `VITE_A3D_QR`, `A3D_QR_*`, `A3D_PARITY_*`). */
function hasEnvFlagVariables(env: Readonly<Record<string, string | undefined>>): boolean {
  for (const name in env) {
    if (name === "A3D_QR" || name === "VITE_A3D_QR" || name.startsWith("A3D_QR_") || name.startsWith("A3D_PARITY_")) return true;
  }
  return false;
}

let ambientLightingMemo: { readonly href: string | undefined; readonly on: boolean } | undefined;

/** C-10: model defaults "physical" under the flag, "legacy-3.0" otherwise;
 *  `?aura-lighting=legacy-3.0` and `options.lighting.model` override. */
export function resolveLightingModel(
  options?: { readonly model?: AuraLightingModel },
  flags?: { on(name: string): boolean },
  url?: URL | string
): AuraLightingModel {
  const fromUrl = readLightingModelFromUrl(url);
  if (fromUrl.disabled) return "legacy-3.0";
  if (options?.model) return options.model;
  if (fromUrl.model) return fromUrl.model;
  return prd02LightingOn(flags, url) ? "physical" : "legacy-3.0";
}

/** Hemisphere contribution: non-punctual irradiance (sky/ground pair). */
export interface HemisphereIrradiance {
  readonly name?: string;
  readonly skyColor: readonly [number, number, number];
  readonly groundColor: readonly [number, number, number];
  readonly intensity: number;
  /** Sky direction (node position normalised; default +Y). */
  readonly direction: readonly [number, number, number];
}

/** C-36 light-handler output under A3D_QR_LIGHTING. */
export interface Prd02CollectedLights {
  readonly probeSH?: Float32Array;
  readonly descriptors: readonly PhysicalLightDescriptor[];
  readonly hemisphere: readonly HemisphereIrradiance[];
  readonly ambientIntensity: number;
}

/** GU47 E-B: the (flattened) authored node each `collectPrd02Lights` descriptor came from (`prd02DescriptorNode`). */
const prd02DescriptorNodes = new WeakMap<PhysicalLightDescriptor, AuraLightNode>();

/**
 * Collects authored lights under the flag: physical units via
 * `physicalLightDescriptor`, ambient summed additively (F-02-01), hemisphere
 * as an irradiance term. No fallback three-light rig — a no-light scene
 * returns zero descriptors and the neutral env supplies IBL (S-items).
 */
export function collectPrd02Lights(snapshot: AuraSceneSnapshot): Prd02CollectedLights {
  const lightNodes = groups.flatten(snapshot.nodes).filter((node): node is AuraLightNode => node.kind === "light");
  const descriptors: PhysicalLightDescriptor[] = [];
  const hemisphere: HemisphereIrradiance[] = [];
  let ambientIntensity = 0;
  lightNodes.forEach((node, index) => {
    if (node.light === "ambient") {
      ambientIntensity += node.intensity ?? 0;
      return;
    }
    if (node.light === "hemisphere") {
      const direction = normalize3((node.position ?? [0, 1, 0]) as AuraVec3);
      hemisphere.push({
        ...(node.name !== undefined ? { name: node.name } : {}),
        skyColor: colorToLinearRgb(node.color ?? "#bcd7ff"),
        groundColor: colorToLinearRgb((node as { groundColor?: AuraColor }).groundColor ?? "#352f28"),
        intensity: node.intensity ?? 1,
        direction: direction as readonly [number, number, number]
      });
      return;
    }
    if (node.light === "probe") {
      if (node.sh) return;
      const direction = normalize3((node.position ?? [0, 1, 0]) as AuraVec3);
      const skyColor = colorToLinearRgb(node.color ?? "#ffffff");
      const groundColor = colorToLinearRgb((node as { groundColor?: AuraColor }).groundColor ?? "#352f28");
      hemisphere.push({
        ...(node.name !== undefined ? { name: node.name } : {}),
        skyColor,
        groundColor,
        intensity: node.intensity ?? 1,
        direction: direction as readonly [number, number, number]
      });
      return;
    }
    const descriptor = physicalLightDescriptor(node, node.name ?? `${node.light}-${index}`);
    if (descriptor) {
      prd02DescriptorNodes.set(descriptor, node);
      descriptors.push(descriptor);
    }
  });
  const probeSH = sumProbeSH(lightNodes);
  return { descriptors, hemisphere, ambientIntensity, ...(probeSH ? { probeSH } : {}) };
}

export function prd02DescriptorNode(descriptor: PhysicalLightDescriptor): AuraLightNode | undefined {
  return prd02DescriptorNodes.get(descriptor);
}

/**
 * Descriptor → `AuraLightData` for the std140 AuraLights packer
 * (`packAuraLightsStd140`, u_lightData in the a3d_prd02_lighting_punctual
 * chunk). rect/softbox nodes carry `kind:"rect-area"` with the authored
 * width/height; right/up derive an orthonormal basis from `direction` when
 * the scene transform's basis isn't threaded through the descriptor.
 */
export function descriptorToAuraLightData(
  descriptor: PhysicalLightDescriptor,
  shadowIndex?: number
): AuraLightData {
  const rect = descriptor.kind === "rect-area";
  const basis = rect ? descriptor.rectBasis ?? rectBasisFromDirection(descriptor.direction) : undefined;
  return {
    kind: descriptor.kind as AuraLightData["kind"],
    color: descriptor.color,
    intensity: descriptor.intensity,
    position: descriptor.position,
    direction: descriptor.direction,
    range: descriptor.range,
    spotAngle: descriptor.spotAngle,
    penumbra: descriptor.penumbra,
    decay: descriptor.decay,
    ...(shadowIndex !== undefined ? { shadowIndex } : {}),
    ...(rect
      ? {
          right: basis!.right,
          up: basis!.up,
          width: descriptor.authoredWidth ?? 1,
          height: descriptor.authoredHeight ?? 1,
          ...(descriptor.twoSided === true ? { twoSided: true } : {})
        }
      : {}),
    name: descriptor.name
  };
}

// ---------- GU47 E-B: per-app frame light registry (lighting diagnostics) ----------

/**
 * The collected lights each app submitted on its last frame, keyed by the app's runtime node registry
 * (`app.nodes`, the object the mounted scene's per-frame update receives as `ctx.runtimeNodes`). The PRD-02
 * light handler's per-frame update records them; `app.lighting.diagnostics()` counts them.
 */
const frameLightsByOwner = new WeakMap<object, readonly CollectedLight[]>();

export function recordRuntimeFrameLights(owner: object, lights: readonly CollectedLight[]): void {
  frameLightsByOwner.set(owner, lights);
}

const PUNCTUAL_LIGHT_KINDS: ReadonlySet<string> = new Set(["directional", "point", "spot", "rect-area"]);

/**
 * `punctualLights`: visible authored punctual lights (directional, point, spot, rect/softbox) of the last frame.
 * `localShadowLights`: the visible spot/point/rect lights among them that carry a shadow caster slot.
 * A light hidden with `setVisible(false)` is in neither count.
 */
export function runtimeLightStats(owner: object | null | undefined): { readonly punctualLights: number; readonly localShadowLights: number } {
  const lights = owner ? frameLightsByOwner.get(owner) : undefined;
  if (!lights) return { punctualLights: 0, localShadowLights: 0 };
  let punctualLights = 0;
  let localShadowLights = 0;
  for (const light of lights) {
    if (light.source?.visible === false || !PUNCTUAL_LIGHT_KINDS.has(light.kind)) continue;
    punctualLights += 1;
    if (light.castsShadow && (light.kind === "spot" || light.kind === "point" || light.kind === "rect-area")) localShadowLights += 1;
  }
  return { punctualLights, localShadowLights };
}

// ---------- GU47 E-B: runtime light control (handle.setLight, per-frame position / visibility) ----------

type Rgb = readonly [number, number, number];

type RuntimePhotometricProfile = {
  readonly profile: PhotometricProfileTable;
  readonly scale?: number;
  readonly rotation?: number;
};

/**
 * Snapshot the public, structurally typed light distribution at compilation.
 * The builder validates its input, but its arrays remain caller-owned and may
 * have changed before a mount or runtime addition. Validate the bounded copy
 * again; device-specific float32 and atlas limits are checked at admission.
 */
function snapshotPhotometricProfile(source: NonNullable<AuraLightNode["photometricProfile"]>): RuntimePhotometricProfile {
  const table = source?.profile;
  if (!table || table.format !== "ies-lm63" || table.photometricType !== "C") {
    throw new TypeError("photometricProfile requires a parsed Type-C IES profile");
  }
  const scale = source.scale;
  const rotation = source.rotation;
  if (scale !== undefined && (!Number.isFinite(scale) || scale < 0)) throw new RangeError("photometricProfile scale must be finite and non-negative");
  if (rotation !== undefined && !Number.isFinite(rotation)) throw new RangeError("photometricProfile rotation must be finite");

  const { verticalAngles, horizontalAngles, candela, symmetry } = table;
  if (!Array.isArray(verticalAngles) || !Array.isArray(horizontalAngles) || !Array.isArray(candela)) {
    throw new RangeError("photometricProfile has invalid table dimensions");
  }
  const verticalCount = verticalAngles.length;
  const horizontalCount = horizontalAngles.length;
  const sampleCount = verticalCount * horizontalCount;
  if (verticalCount < 1 || horizontalCount < 1 || verticalCount > 4096 || horizontalCount > 4096 || sampleCount > 1048576 || candela.length !== sampleCount) {
    throw new RangeError("photometricProfile has invalid table dimensions");
  }
  const copyAngles = (input: readonly number[], count: number, max: number): readonly number[] => {
    const copy: number[] = [];
    for (let index = 0; index < count; index += 1) {
      const value = input[index]!;
      if (!Number.isFinite(value) || value < 0 || value > max || (index > 0 && value <= copy[index - 1]!)) {
        throw new RangeError("photometricProfile angles must be finite and strictly increasing");
      }
      copy.push(value);
    }
    if (input.length !== count) throw new RangeError("photometricProfile changed while being copied");
    return Object.freeze(copy);
  };
  const vertical = copyAngles(verticalAngles, verticalCount, 180);
  const horizontal = copyAngles(horizontalAngles, horizontalCount, 360);
  const end = horizontal[horizontalCount - 1];
  const expected = horizontalCount === 1 ? "rotational" : end === 90 ? "quadrant" : end === 180 ? "bilateral" : end === 360 ? "none" : undefined;
  if (horizontal[0] !== 0 || symmetry !== expected) throw new RangeError("photometricProfile has invalid symmetry or candela values");
  const samples: number[] = [];
  for (let index = 0; index < sampleCount; index += 1) {
    const value = candela[index]!;
    if (!Number.isFinite(value) || value < 0) throw new RangeError("photometricProfile has invalid symmetry or candela values");
    samples.push(value);
  }
  if (candela.length !== sampleCount) throw new RangeError("photometricProfile changed while being copied");
  const profile: PhotometricProfileTable = Object.freeze({
    format: "ies-lm63", photometricType: "C", verticalAngles: vertical,
    horizontalAngles: horizontal, candela: Object.freeze(samples), symmetry
  });
  return Object.freeze({ profile, ...(scale !== undefined ? { scale } : {}), ...(rotation !== undefined ? { rotation } : {}) });
}

/**
 * Where a mount-time collected light came from. Recorded by `createProductionRuntimeCollectedLights` so the PRD-02
 * light handler's per-frame update can drive the light from its runtime handle (position, visibility, setLight).
 */
export interface RuntimeLightBinding {
  /** Runtime id of the authored light node (only top-level nodes with `.runtime({ id })` have handles). */
  readonly runtimeId: string | undefined;
  /** The authored light kind (`directional`, `spot`, `studio`, ...). */
  readonly authoredLight: AuraLightNode["light"];
  /** Original source identity, retained across parent flattening. */
  readonly sourceNode: AuraLightNode;
  /** 0 for the light the node maps to; 1, 2 for the fill / rim a legacy `studio` node expands into. */
  readonly part: number;
  /** Mount-time values, which hold until the handle changes something. */
  readonly base: {
    readonly color: Rgb;
    readonly intensity: number;
    readonly range: number;
    readonly position: AuraVec3;
    readonly direction: AuraVec3;
    readonly width: number;
    readonly height: number;
  };
  /** The mount path's aim rule: the light's direction for a world position (re-aims a moved directional / spot). */
  readonly aim: (position: AuraVec3) => AuraVec3;
}

const runtimeLightBindings = new WeakMap<CollectedLight, RuntimeLightBinding>();
const photometricWorldPose = new WeakSet<CollectedLight>();
const projectedSpotImages = new WeakMap<CollectedLight, NonNullable<AuraLightNode["projectedImage"]>>();

/** Copy projection controls while retaining the authored texture identity. */
function snapshotProjectedSpotImage(source: NonNullable<AuraLightNode["projectedImage"]>): NonNullable<AuraLightNode["projectedImage"]> {
  if (!source || typeof source !== "object" || !source.texture || source.texture.kind !== "aura-asset-ref" || source.texture.type !== "texture") {
    throw new TypeError("projectedImage requires a typed texture asset");
  }
  const pair = (value: readonly [number, number] | undefined, label: string): readonly [number, number] | undefined => {
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || value.length !== 2 || !Number.isFinite(value[0]) || !Number.isFinite(value[1])) throw new RangeError(`projectedImage ${label} requires two finite values`);
    return Object.freeze([value[0], value[1]] as const);
  };
  const offset = pair(source.offset, "offset"), scale = pair(source.scale, "scale");
  if (scale && (scale[0] === 0 || scale[1] === 0)) throw new RangeError("projectedImage scale must be nonzero");
  if (source.rotation !== undefined && !Number.isFinite(source.rotation)) throw new RangeError("projectedImage rotation must be finite");
  return Object.freeze({ texture: source.texture, ...(offset ? { offset } : {}), ...(scale ? { scale } : {}),
    ...(source.rotation === undefined ? {} : { rotation: source.rotation }) });
}

/** A runtime child must resolve its registered world position after parent linking. */
export function usePhotometricWorldPose(light: CollectedLight): void {
  if (light.photometricProfile || projectedSpotImages.has(light)) photometricWorldPose.add(light);
}

export function bindRuntimeLight(light: CollectedLight, binding: RuntimeLightBinding): CollectedLight {
  runtimeLightBindings.set(light, binding);
  return light;
}

export function runtimeLightBinding(light: CollectedLight): RuntimeLightBinding | undefined {
  return runtimeLightBindings.get(light);
}

/** Bind a mount-time collected light to the authored node it came from (base values = the light as created). */
export function bindAuthoredLight(
  light: CollectedLight,
  node: AuraLightNode,
  part: number,
  aim: (position: AuraVec3) => AuraVec3
): CollectedLight {
  if (light.kind === "rect-area" && (node.rotation || node.quaternion)) {
    const frame = authoredRectFrame(node, light.direction as AuraVec3);
    Object.assign(light, frame.rectBasis, { direction: frame.direction });
  }
  if (node.light === "spot" && node.projectedImage !== undefined) {
    const projection = snapshotProjectedSpotImage(node.projectedImage);
    projectedSpotImages.set(light, projection);
    (light as WritableCollectedLight).projectedImage = projection;
  }
  if ((node.light === "point" || node.light === "spot") && node.photometricProfile !== undefined) {
    const writable = light as WritableCollectedLight;
    writable.photometricProfile = snapshotPhotometricProfile(node.photometricProfile);
    // Profile output is absolute candela: visibility and dimming are separate
    // from the legacy scalar intensity, which may legitimately be zero.
    // The runtime registry establishes effective visibility, including
    // ancestors; until it does, the renderer must not assume visibility.
    writable.photometricVisible = undefined;
    writable.photometricDimmer = 1;
  }
  return bindRuntimeLight(light, {
    runtimeId: (node as { readonly runtime?: { readonly id?: string } }).runtime?.id,
    authoredLight: node.light,
    sourceNode: (sourceSceneNodeOf(node) ?? node) as AuraLightNode,
    part,
    base: {
      color: light.color,
      intensity: light.intensity,
      range: light.range,
      position: light.position as AuraVec3,
      direction: light.direction as AuraVec3,
      width: node.width ?? light.width ?? 1,
      height: node.height ?? light.height ?? 1
    },
    aim
  });
}

interface LightChannel<T> {
  from: T | undefined;
  readonly to: T;
  readonly seconds: number;
  t0: number | undefined;
  /** Set once an evaluation reached the target (the channel then holds `to`). */
  done?: boolean;
}

interface LightTargets {
  basis?: ReturnType<typeof rectBasisFromDirection>;
  spotAngle?: number;
  groundColor?: Rgb;
  color?: Rgb;
  intensity?: number;
  range?: number;
  direction?: AuraVec3;
  position?: AuraVec3;
}

/** Per-handle runtime light state: queued patches, running blends and the values shown last frame. */
interface RuntimeLightControl {
  pending: { readonly patch: AuraLightPatch; readonly seconds: number }[];
  color?: LightChannel<Rgb>;
  groundColor?: LightChannel<Rgb>;
  intensity?: LightChannel<number>;
  range?: LightChannel<number>;
  direction?: LightChannel<AuraVec3>;
  position?: LightChannel<AuraVec3>;
  /** Last value written through `setPosition` by a position blend (a different handle position cancels the blend). */
  lastWrittenPosition?: AuraVec3;
  /** Values shown on the last frame (the `from` of the next blend). */
  shown: LightTargets;
  /** Handle position minus authored world position at first sight (a parent group's offset; 0 for top-level). */
  offset?: AuraVec3;
  /** Preserve the mounted position while following later ancestor transforms for profiled lights. */
  profileWorldOffset?: AuraVec3;
  lastProfileWorldPosition?: AuraVec3;
  lastTargetPosition?: AuraVec3;
  /** Signature of the values last written into each collected light (skips no-op writes). */
  readonly written: WeakMap<CollectedLight, string>;
  /** Node fields of an ambient / hemisphere / probe light before the first write (restored values). */
  nodeBase?: { readonly intensity: number; readonly color: string; readonly groundColor?: string };
  /** `handle.version` after the last applied frame (steady-state skip). */
  lastVersion?: number;
  /** Effective visibility also changes when an ancestor is hidden. */
  lastEffectiveVisible?: boolean;
}

/** True until an evaluation of the channel has reached its target. */
function channelRunning(channel: LightChannel<unknown> | undefined): boolean {
  return channel !== undefined && channel.done !== true;
}

function lightChannelsRunning(control: RuntimeLightControl): boolean {
  return channelRunning(control.color) || channelRunning(control.groundColor) || channelRunning(control.intensity) || channelRunning(control.range)
    || channelRunning(control.direction) || channelRunning(control.position);
}

const runtimeLightControls = new WeakMap<object, RuntimeLightControl>();

function lightControlFor(handle: object): RuntimeLightControl {
  let control = runtimeLightControls.get(handle);
  if (!control) {
    control = { pending: [], shown: {}, written: new WeakMap() };
    runtimeLightControls.set(handle, control);
  }
  return control;
}

// helpers.lightOf reads what the light showed on its last frame (compiler/liveLines.ts).
setLiveLightReader((handle) => runtimeLightControls.get(handle)?.shown);

function assertFiniteVec3(value: unknown, field: string): AuraVec3 {
  if (!Array.isArray(value) || value.length !== 3 || !value.every((v) => typeof v === "number" && Number.isFinite(v))) {
    throw new RangeError(`setLight ${field} expects three finite numbers, got ${JSON.stringify(value)}.`);
  }
  return [value[0], value[1], value[2]] as AuraVec3;
}

function assertNonNegative(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new RangeError(`setLight ${field} expects a finite number >= 0, got ${String(value)}.`);
  }
  return value;
}

/**
 * Queue a `handle.setLight(patch, opts)` call. Input is validated here (errors surface at the call site); the patch
 * starts on the next frame's update, blending from the value shown then.
 */
export function queueRuntimeLightPatch(handle: object, patch: AuraLightPatch, opts?: AuraLightTransitionOptions): void {
  if (patch === null || typeof patch !== "object") throw new TypeError("setLight expects a patch object.");
  const seconds = opts?.transitionSeconds === undefined ? 0 : assertNonNegative(opts.transitionSeconds, "transitionSeconds");
  const checked: { -readonly [K in keyof AuraLightPatch]: AuraLightPatch[K] } = {};
  if (patch.shadow !== undefined) {
    const shadow = patch.shadow;
    if (!shadow || typeof shadow !== "object") throw new TypeError("setLight shadow expects an object");
    resolveLocalShadowSettings(shadow);
    checked.shadow = {
      ...shadow,
      ...(shadow.camera ? { camera: { ...shadow.camera } } : {}),
      ...(typeof shadow.mapSize === "object" ? { mapSize: [shadow.mapSize[0], shadow.mapSize[1]] as const } : {})
    };
  }
  const patchColor = patch.color ?? patch.skyColor;
  if (patchColor !== undefined) {
    parseAuraColor(patchColor); // throws AuraColorParseError on an unparseable colour
    checked.color = patchColor;
  }
  if (patch.groundColor !== undefined) {
    parseAuraColor(patch.groundColor); // throws AuraColorParseError on an unparseable colour
    checked.groundColor = patch.groundColor;
  }
  if (patch.intensity !== undefined) checked.intensity = assertNonNegative(patch.intensity, "intensity");
  if (patch.power !== undefined) checked.power = assertNonNegative(patch.power, "power");
  if (patch.distance !== undefined) checked.distance = assertNonNegative(patch.distance, "distance");
  if (patch.direction !== undefined) {
    const direction = assertFiniteVec3(patch.direction, "direction");
    if (Math.hypot(direction[0], direction[1], direction[2]) < 1e-9) throw new RangeError("setLight direction must be a non-zero vector.");
    checked.direction = normalize3(direction) as AuraVec3;
  }
  if (patch.position !== undefined) checked.position = assertFiniteVec3(patch.position, "position");
  lightControlFor(handle).pending.push({ patch: checked, seconds });
}

/** Physical intensity for a `power` patch (three.js r185 conventions; a directional light has no power unit). */
export function lightPowerToIntensity(authoredLight: string, power: number, width = 1, height = 1): number {
  if (authoredLight === "point") return power / FOUR_PI;
  if (authoredLight === "spot") return power / Math.PI;
  if (authoredLight === "rect" || authoredLight === "softbox") return power / (Math.PI * Math.max(1e-6, width * height));
  return power;
}

const lerpNumber = (a: number, b: number, t: number): number => a + (b - a) * t;
const lerpVec3 = (a: readonly number[], b: readonly number[], t: number): [number, number, number] =>
  [lerpNumber(a[0]!, b[0]!, t), lerpNumber(a[1]!, b[1]!, t), lerpNumber(a[2]!, b[2]!, t)];

/** Normalised lerp (directions); falls back to the target when the two are opposite. */
function nlerpDirection(a: AuraVec3, b: AuraVec3, t: number): AuraVec3 {
  const mixed = lerpVec3(a, b, t);
  return Math.hypot(mixed[0], mixed[1], mixed[2]) < 1e-6 ? b : normalize3(mixed) as AuraVec3;
}

/** Linear blend of one channel at `now`; a channel starts (from = the shown value) on its first evaluation. */
export function evaluateLightChannel<T>(
  channel: LightChannel<T>,
  now: number,
  shown: T,
  mix: (a: T, b: T, t: number) => T
): T {
  if (channel.t0 === undefined) {
    channel.t0 = now;
    channel.from = shown;
  }
  const t = channel.seconds <= 0 ? 1 : Math.min(1, Math.max(0, (now - channel.t0) / channel.seconds));
  if (t >= 1) {
    channel.done = true;
    return channel.to;
  }
  return mix(channel.from as T, channel.to, t);
}

function startChannel<T>(to: T, seconds: number): LightChannel<T> {
  return { from: undefined, to, seconds, t0: undefined };
}

/** Turn queued patches into channels (power converted with the light's kind). */
function consumePendingPatches(control: RuntimeLightControl, binding: RuntimeLightBinding | undefined, authoredLight: string): void {
  if (control.pending.length === 0) return;
  for (const { patch, seconds } of control.pending) {
    if (patch.color !== undefined) control.color = startChannel(colorToLinearRgb(patch.color), seconds);
    if (patch.groundColor !== undefined) control.groundColor = startChannel(colorToLinearRgb(patch.groundColor), seconds);
    const intensity = patch.power !== undefined && (authoredLight === "point" || authoredLight === "spot" || patch.intensity === undefined)
      ? lightPowerToIntensity(authoredLight, patch.power, binding?.base.width, binding?.base.height)
      : patch.intensity;
    if (intensity !== undefined) control.intensity = startChannel(intensity, seconds);
    if (patch.distance !== undefined) control.range = startChannel(patch.distance, seconds);
    if (patch.direction !== undefined) control.direction = startChannel(patch.direction, seconds);
    if (patch.position !== undefined) {
      control.position = startChannel(patch.position, seconds);
      control.lastWrittenPosition = undefined;
    }
  }
  control.pending = [];
}

function sameVec3(a: readonly number[] | undefined, b: readonly number[] | undefined, epsilon = 1e-9): boolean {
  if (!a || !b) return a === b;
  return Math.abs(a[0]! - b[0]!) <= epsilon && Math.abs(a[1]! - b[1]!) <= epsilon && Math.abs(a[2]! - b[2]!) <= epsilon;
}

/** The live values of one bound collected light for this frame. */
export interface RuntimeLightFrameValues {
  readonly basis?: ReturnType<typeof rectBasisFromDirection>;
  readonly visible: boolean;
  readonly color: Rgb;
  readonly intensity: number;
  readonly range: number;
  readonly position: AuraVec3;
  readonly direction: AuraVec3;
}

/** Mutable view of a collected light: the per-frame update writes the live values into the mount-time objects. */
type WritableCollectedLight = { -readonly [K in keyof CollectedLight]: CollectedLight[K] };

/**
 * Write the frame values into a collected light and its scene `Light` (the shadow passes read `position`,
 * `direction`, `range` and `source.visible`; the legacy shadow path reads the source transform). A hidden light
 * shades with intensity 0 and `source.visible = false`, so no shadow pass selects it.
 */
export function writeRuntimeLight(light: CollectedLight, values: RuntimeLightFrameValues): void {
  const target = light as WritableCollectedLight;
  target.color = values.color;
  target.intensity = values.visible ? values.intensity : 0;
  target.position = values.position;
  target.direction = values.direction;
  target.range = values.range;
  if (light.kind === "rect-area") {
    const basis = values.basis ?? rectBasisFromDirection(values.direction);
    target.right = basis.right;
    target.up = basis.up;
  }
  const source = light.source;
  if (!source) return;
  source.visible = values.visible;
  source.color = [values.color[0], values.color[1], values.color[2]];
  source.intensity = target.intensity;
  source.transform.setPosition(values.position[0], values.position[1], values.position[2]);
  if (source instanceof PointLight || source instanceof SpotLight) source.range = Math.max(0.001, values.range);
  if (!(source instanceof PointLight)) {
    const rotation = quaternionFromForwardDirection(values.direction);
    source.transform.setRotation(rotation[0], rotation[1], rotation[2], rotation[3]);
  }
  source.updateWorldTransform(true);
}

function frameSignature(values: RuntimeLightFrameValues): string {
  return `${values.visible ? 1 : 0}|${values.color.join(",")}|${values.intensity}|${values.range}|${values.position.join(",")}|${values.direction.join(",")}|${values.basis?.right.join(",") ?? ""}`;
}

/** Collected lights bound to each runtime id, per mount-time light list. */
const lightsByRuntimeId = new WeakMap<readonly CollectedLight[], Map<string, CollectedLight[]>>();
const lightsBySourceNode = new WeakMap<readonly CollectedLight[], WeakMap<AuraSceneNode, CollectedLight[]>>();

function boundLightsFor(lights: readonly CollectedLight[], runtimeId: string): readonly CollectedLight[] {
  let index = lightsByRuntimeId.get(lights);
  if (!index) {
    index = new Map();
    for (const light of lights) {
      const id = runtimeLightBindings.get(light)?.runtimeId;
      if (id === undefined) continue;
      const list = index.get(id);
      if (list) list.push(light);
      else index.set(id, [light]);
    }
    lightsByRuntimeId.set(lights, index);
  }
  return index.get(runtimeId) ?? [];
}

function boundProfileLightsForNode(lights: readonly CollectedLight[], node: AuraLightNode): readonly CollectedLight[] {
  let index = lightsBySourceNode.get(lights);
  if (!index) {
    index = new WeakMap();
    for (const light of lights) {
      const binding = runtimeLightBindings.get(light);
      if (!binding || (!light.photometricProfile && !projectedSpotImages.has(light) && !binding.sourceNode.targetHandle)) continue;
      const list = index.get(binding.sourceNode);
      if (list) list.push(light);
      else index.set(binding.sourceNode, [light]);
    }
    lightsBySourceNode.set(lights, index);
  }
  return index.get(sourceSceneNodeOf(node) ?? node) ?? [];
}

/** Refresh profiled and projected lights, including anonymous children. */
export function updateRuntimePhotometricLights(
  nodes: readonly AuraSceneNode[],
  runtime: AuraRuntimeNodeRegistry | undefined,
  lights: readonly CollectedLight[],
  timeSeconds: number
): void {
  // Defer aiming until all regular handle writes (including animated lamps)
  // have been applied. Validate the dependency graph before writing any aim.
  let aims: Map<string, { node: AuraLightNode; lamp: AuraRuntimeNodeHandle; target: AuraRuntimeNodeHandle }> | undefined;
  const lightNodesByHandle = new Map<AuraRuntimeNodeHandle, AuraLightNode>();
  for (const node of nodes) {
    if (node.kind !== "light") continue;
    const bound = boundProfileLightsForNode(lights, node);
    if (bound.length === 0) continue;
    const handle = runtimeNodeHandleForSceneNode(runtime, sourceSceneNodeOf(node) ?? node)
      ?? (node.runtime?.id ? runtime?.get(node.runtime.id) : undefined);
    if (handle) lightNodesByHandle.set(handle, node);
    if (node.targetHandle) {
      const target = runtime?.get(node.targetHandle.id);
      if (!target) throw new Error("Missing light target: " + node.targetHandle.id);
      if (!handle || bound.length !== 1) throw new Error("Cannot resolve unique lamp for target " + target.id);
      aims ??= new Map();
      aims.set(handle.id, { node, lamp: handle, target });
      continue;
    }
    // A reused source object or missing handle cannot establish one instance's
    // effective ancestry, so leave profile rendering explicitly unavailable.
    if (!handle || bound.length !== 1) {
      for (const light of bound) {
        if (light.photometricProfile) (light as WritableCollectedLight).photometricVisible = undefined;
        if (projectedSpotImages.has(light)) (light as WritableCollectedLight).projectedImage = undefined;
      }
      continue;
    }
    updateRuntimeLight(node, handle, lights, timeSeconds);
  }
  if (!aims) return;
  const resolved = new Set<string>();
  for (const id of aims.keys()) {
    const chain = new Set<string>();
    let cursor = id;
    while (aims.has(cursor) && !resolved.has(cursor)) {
      if (chain.has(cursor)) throw new Error("Cyclic light target: " + cursor);
      chain.add(cursor);
      cursor = aims.get(cursor)!.target.id;
    }
    for (const seen of chain) resolved.add(seen);
  }
  // In the legacy renderer no compiler update runs first. Flush any pending
  // lamp position channels (both aimed lamps and lamp targets) before reading targets.
  for (const { node, lamp, target } of aims.values()) {
    const state = runtimeLightControls.get(lamp);
    if (state?.pending.length || state?.position) updateRuntimeLight(node, lamp, lights, timeSeconds);
    const targetState = runtimeLightControls.get(target);
    if (targetState?.pending.length || targetState?.position) {
      const targetNode = lightNodesByHandle.get(target) ?? boundLightsFor(lights, target.id).map((light) => runtimeLightBindings.get(light)?.sourceNode).find(Boolean);
      if (targetNode) updateRuntimeLight(targetNode, target, lights, timeSeconds);
    }
  }
  for (const { node, lamp, target } of aims.values()) {
    const position = target.getWorldPosition();
    if (!position.every(Number.isFinite)) throw new RangeError("Invalid world position for light target " + target.id);
    updateRuntimeLight(node, lamp, lights, timeSeconds, position);
  }
}

function rgbToHex(rgb: Rgb): string {
  const channel = (v: number) => Math.round(Math.min(1, Math.max(0, linearToSrgb(v))) * 255).toString(16).padStart(2, "0");
  return `#${channel(rgb[0])}${channel(rgb[1])}${channel(rgb[2])}`;
}

function linearToSrgb(v: number): number {
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

/** The handle surface the per-frame light update reads and writes. */
export interface RuntimeLightHandleLike {
  readonly id: string;
  /** C-37 per-node version (bumped by every handle mutator); lets an unchanged light skip the frame. */
  readonly version?: number;
  readonly visible: boolean;
  readonly position: AuraVec3;
  setPosition(x: number, y: number, z: number): unknown;
  getWorldPosition?(): AuraVec3;
  getWorldQuaternion?(): readonly [number,number,number,number];
}

/**
 * GU47 E-B per-frame light update (PRD-02 light handler `update`): drives the collected light(s) of one authored light
 * node from its runtime handle. Position follows `handle.position` every frame (plus the node's parent offset),
 * `setVisible(false)` zeroes the light and drops it from every shadow pass, and `setLight` patches blend linearly over
 * their `transitionSeconds`. Lights without a handle are untouched (their mount values stand). Ambient / hemisphere /
 * probe lights have no collected light: their `color` / `intensity` are written onto the flattened node, which the
 * environment resolution reads every frame.
 */
export function updateRuntimeLight(
  node: AuraLightNode,
  handle: RuntimeLightHandleLike | undefined,
  lights: readonly CollectedLight[],
  timeSeconds: number,
  targetPosition?: AuraVec3
): void {
  if (!handle) return;
  const bySource = boundProfileLightsForNode(lights, node);
  if (bySource.length > 1) {
    for (const light of bySource) {
      if (light.photometricProfile) (light as WritableCollectedLight).photometricVisible = undefined;
      if (projectedSpotImages.has(light)) (light as WritableCollectedLight).projectedImage = undefined;
    }
    return;
  }
  const bound = bySource.length ? bySource : boundLightsFor(lights, handle.id);
  if (bound.length === 0) {
    if (node.light === "ambient" || node.light === "hemisphere" || node.light === "probe") updateEnvironmentLightNode(node, handle, runtimeLightControls.get(handle), timeSeconds);
    return;
  }
  const rect = node.light === "rect" || node.light === "softbox";
  const effectiveVisible = bySource.length === 1 ? runtimeNodeEffectiveVisibility(handle as AuraRuntimeNodeHandle) : handle.visible !== false;
  if (bySource.length === 1) {
    const light = bySource[0]!;
    if (light.photometricProfile) (light as WritableCollectedLight).photometricVisible = effectiveVisible;
    const projection = projectedSpotImages.get(light);
    if (projection) (light as WritableCollectedLight).projectedImage = effectiveVisible ? projection : undefined;
  }
  const state = lightControlFor(handle);
  let profileWorldPosition: AuraVec3 | undefined;
  if (handle.getWorldPosition) {
    try { profileWorldPosition = handle.getWorldPosition(); } catch { /* An unknown pose cannot be admitted. */ }
    if (!profileWorldPosition || profileWorldPosition.length !== 3 || !profileWorldPosition.every(Number.isFinite)) {
      if (bySource[0]?.photometricProfile) (bySource[0] as WritableCollectedLight).photometricVisible = undefined;
      if (bySource[0] && projectedSpotImages.has(bySource[0])) (bySource[0] as WritableCollectedLight).projectedImage = undefined;
      return;
    }
  }
  // Steady state: nothing queued, no blend running and the handle unchanged since the last frame.
  if (!rect && state.pending.length === 0 && typeof handle.version === "number" && handle.version === state.lastVersion && !lightChannelsRunning(state)
      && (!targetPosition || sameVec3(targetPosition, state.lastTargetPosition, 0))
      && sameVec3(profileWorldPosition, state.lastProfileWorldPosition) && state.lastEffectiveVisible === effectiveVisible
      && (node.light !== "spot" || state.shown.spotAngle === bound[0]?.spotAngle)) return;
  const primary = bound.find((light) => runtimeLightBindings.get(light)?.part === 0) ?? bound[0]!;
  const binding = runtimeLightBindings.get(primary)!;
  const base = binding.base;
  // Drain queued patches before validation so a rejected patch throws once
  // rather than remaining in `state.pending` and breaking every future frame.
  const pendingPatches = state.pending;
  state.pending = [];
  for (const { patch } of pendingPatches) {
    if (!patch.shadow) continue;
    const { camera, mapSize } = patch.shadow;
    if (primary.kind === "directional" && (camera || typeof mapSize === "object")) throw new RangeError("Directional shadows require a square map and use fit instead of camera.");
    if (primary.kind !== "spot" && camera?.focus !== undefined) throw new RangeError("Shadow focus requires a spot light.");
    const prior = primary.localShadow;
    const settings = resolveLocalShadowSettings({ ...patch.shadow, ...(camera ? { camera: { near: prior?.near, far: prior?.far, ...camera } } : {}) });
    const sharedTile = (!prior || prior.sharedTile) && !camera && mapSize === undefined;
    const nextRevision = (prior?.updateRevision ?? 0) + (settings.needsUpdate ? 1 : 0);
    (primary as WritableCollectedLight).localShadow = {
      ...prior, ...settings, sharedTile: !!sharedTile,
      ...(typeof mapSize === "number" ? { mapHeight: mapSize } : {}),
      ...(nextRevision > 0 ? { updateRevision: nextRevision } : {})
    };
    const sourceShadow = primary.source?.shadow;
    if (sourceShadow) {
      if (settings.bias !== undefined) sourceShadow.bias = settings.bias;
      if (settings.normalBias !== undefined) sourceShadow.normalBias = settings.normalBias;
      if (settings.normalBiasUnits !== undefined) sourceShadow.normalBiasUnits = settings.normalBiasUnits;
      if (settings.intensity !== undefined) sourceShadow.intensity = settings.intensity;
      if (settings.filter !== undefined) sourceShadow.filter = settings.filter;
      if (settings.softness !== undefined) sourceShadow.softness = settings.softness;
      if (settings.filterQuality !== undefined) sourceShadow.filterQuality = settings.filterQuality;
      if (settings.autoUpdate !== undefined) sourceShadow.autoUpdate = settings.autoUpdate;
      if (settings.needsUpdate !== undefined) sourceShadow.needsUpdate = settings.needsUpdate;
      if (settings.mapSize !== undefined) sourceShadow.setMapSize(settings.mapSize, settings.mapHeight ?? settings.mapSize);
      const shadowCam = sourceShadow.camera as { near?: number; far?: number };
      if (settings.near !== undefined) shadowCam.near = settings.near;
      if (settings.far !== undefined) shadowCam.far = settings.far;
      if (settings.focus !== undefined && "focus" in sourceShadow) (sourceShadow as { focus: number }).focus = settings.focus;
    }
  }
  state.pending = pendingPatches;
  consumePendingPatches(state, binding, binding.authoredLight);
  // Parent-group offset, captured at the first update (mount, before any handle write); 0 for top-level nodes.
  state.offset ??= [base.position[0] - handle.position[0], base.position[1] - handle.position[1], base.position[2] - handle.position[2]];
  if (profileWorldPosition) {
    state.profileWorldOffset ??= (node.targetHandle || photometricWorldPose.has(primary) || projectedSpotImages.has(primary))
      ? [0, 0, 0]
      : [base.position[0] - profileWorldPosition[0], base.position[1] - profileWorldPosition[1], base.position[2] - profileWorldPosition[2]];
  }

  // Position: a running position blend writes through setPosition; any other handle position cancels it.
  if (state.position) {
    if (state.lastWrittenPosition && !sameVec3(state.lastWrittenPosition, handle.position)) {
      state.position = undefined;
    } else {
      const next = evaluateLightChannel(state.position, timeSeconds, [...handle.position] as AuraVec3, (a, b, t) => lerpVec3(a, b, t) as AuraVec3);
      if (!sameVec3(next, handle.position)) handle.setPosition(next[0], next[1], next[2]);
      state.lastWrittenPosition = [...handle.position] as AuraVec3;
      if (!channelRunning(state.position)) state.position = undefined;
    }
  }
  if (profileWorldPosition && handle.getWorldPosition) {
    try { profileWorldPosition = handle.getWorldPosition(); } catch { profileWorldPosition = undefined; }
    if (!profileWorldPosition || !profileWorldPosition.every(Number.isFinite)) {
      if (bySource[0]?.photometricProfile) (bySource[0] as WritableCollectedLight).photometricVisible = undefined;
      if (bySource[0] && projectedSpotImages.has(bySource[0])) (bySource[0] as WritableCollectedLight).projectedImage = undefined;
      return;
    }
  }
  state.lastProfileWorldPosition = profileWorldPosition;
  const offset = profileWorldPosition ? state.profileWorldOffset! : state.offset;
  const current = profileWorldPosition ?? handle.position;
  const position: AuraVec3 = [current[0] + offset[0], current[1] + offset[1], current[2] + offset[2]];
  const moved = !sameVec3(position, base.position);

  const shown = state.shown;
  const color = state.color ? evaluateLightChannel(state.color, timeSeconds, shown.color ?? base.color, (a, b, t) => lerpVec3(a, b, t) as Rgb) : base.color;
  const intensity = state.intensity ? evaluateLightChannel(state.intensity, timeSeconds, shown.intensity ?? base.intensity, lerpNumber) : base.intensity;
  const range = state.range ? evaluateLightChannel(state.range, timeSeconds, shown.range ?? base.range, lerpNumber) : base.range;
  // Direction: an explicit setLight direction stays fixed while the light moves (a carried torch); without one, a moved
  // directional / spot re-aims at its authored target by the mount path's own rule.
  const orientation = rect ? handle.getWorldQuaternion?.() : undefined;
  const rotation = orientation && (node.rotation || node.quaternion || orientation[0] || orientation[1] || orientation[2])
    ? rotationQuaternion(orientation) : undefined;
  if (targetPosition) state.lastTargetPosition = [...targetPosition] as AuraVec3;
  const aimPoint = targetPosition ?? state.lastTargetPosition;
  const aimed: AuraVec3 = aimPoint
    ? (sameVec3(position, aimPoint, 1e-9) ? base.direction : normalizedDirection(position, aimPoint))
    : rotation && !node.target && !node.lookAt ? [-rotation[8]!, -rotation[9]!, -rotation[10]!]
    : moved ? binding.aim(position) : base.direction;
  const direction = state.direction
    ? evaluateLightChannel(state.direction, timeSeconds, shown.direction ?? aimed, nlerpDirection)
    : aimed;
  // A `lights.area` node's authored right axis (tube axis, anisotropy axis) survives per-frame re-aiming.
  const basis = rect ? (rotation ? undefined : authoredAreaBasis(node, direction)) ?? rectBasisFromDirection(direction, rotation) : undefined;
  state.shown = { basis, color, intensity, range, direction, position, spotAngle: primary.spotAngle };
  state.lastVersion = handle.version;

  const visible = effectiveVisible;
  state.lastEffectiveVisible = visible;
  for (const light of bound) {
    const lightBinding = runtimeLightBindings.get(light)!;
    const values: RuntimeLightFrameValues = light === primary
      ? { visible, color, intensity, range, position, direction, basis }
      : secondaryLightValues(lightBinding, base, visible, color, intensity, position);
    const signature = frameSignature(values);
    if (state.written.get(light) === signature) continue;
    // Untouched lights keep their exact mount objects (no write while the values equal the base).
    if (!values.basis && !state.written.has(light) && sameAsBase(values, lightBinding.base)) {
      state.written.set(light, signature);
      continue;
    }
    writeRuntimeLight(light, values);
    state.written.set(light, signature);
  }
}

function sameAsBase(values: RuntimeLightFrameValues, base: RuntimeLightBinding["base"]): boolean {
  return values.visible && values.intensity === base.intensity && values.range === base.range
    && sameVec3(values.color, base.color, 0) && sameVec3(values.position, base.position, 0) && sameVec3(values.direction, base.direction, 0);
}

/** A legacy `studio` node's fill / rim follow the key: same visibility, intensity and colour ratios, same move. */
function secondaryLightValues(
  binding: RuntimeLightBinding,
  primaryBase: RuntimeLightBinding["base"],
  visible: boolean,
  color: Rgb,
  intensity: number,
  position: AuraVec3
): RuntimeLightFrameValues {
  const ratio = (value: number, baseValue: number) => (baseValue > 0 ? value / baseValue : 1);
  const delta: AuraVec3 = [position[0] - primaryBase.position[0], position[1] - primaryBase.position[1], position[2] - primaryBase.position[2]];
  const moved: AuraVec3 = [binding.base.position[0] + delta[0], binding.base.position[1] + delta[1], binding.base.position[2] + delta[2]];
  return {
    visible,
    color: [
      binding.base.color[0] * ratio(color[0], primaryBase.color[0]),
      binding.base.color[1] * ratio(color[1], primaryBase.color[1]),
      binding.base.color[2] * ratio(color[2], primaryBase.color[2])
    ],
    intensity: binding.base.intensity * ratio(intensity, primaryBase.intensity),
    range: binding.base.range,
    position: moved,
    direction: sameVec3(delta, [0, 0, 0]) ? binding.base.direction : binding.aim(moved)
  };
}

/** Ambient / hemisphere / probe: `color` / `intensity` (and visibility) written onto the flattened node. */
function updateEnvironmentLightNode(
  node: AuraLightNode,
  handle: RuntimeLightHandleLike,
  control: RuntimeLightControl | undefined,
  timeSeconds: number
): void {
  if (!control && handle.visible !== false && node.light !== "hemisphere") return;
  const state = control ?? lightControlFor(handle);
  consumePendingPatches(state, undefined, node.light);
  const mutable = node as { -readonly [K in keyof AuraLightNode]: AuraLightNode[K] };
  state.nodeBase ??= {
    intensity: node.intensity ?? (node.light === "hemisphere" ? 1 : 0),
    color: node.color ?? (node.light === "hemisphere" ? "#bcd7ff" : "#ffffff"),
    ...(node.light === "hemisphere" ? { groundColor: (node as { groundColor?: AuraColor }).groundColor ?? "#352f28" } : {})
  };
  const baseColor = colorToLinearRgb(state.nodeBase.color);
  const color = state.color ? evaluateLightChannel(state.color, timeSeconds, state.shown.color ?? baseColor, (a, b, t) => lerpVec3(a, b, t) as Rgb) : baseColor;
  const intensity = state.intensity ? evaluateLightChannel(state.intensity, timeSeconds, state.shown.intensity ?? state.nodeBase.intensity, lerpNumber) : state.nodeBase.intensity;
  state.shown = { ...state.shown, color, intensity };
  if (node.light === "hemisphere") {
    const position = handle.getWorldPosition?.() ?? node.position ?? [0, 1, 0];
    if (Math.hypot(...position) > 1e-12) mutable.position = position;
    state.shown.position = position;
    state.shown.direction = normalize3(mutable.position ?? [0, 1, 0]);
    const baseGroundHex = state.nodeBase.groundColor ?? "#352f28";
    const baseGround = colorToLinearRgb(baseGroundHex);
    const groundColor = state.groundColor
      ? evaluateLightChannel(state.groundColor, timeSeconds, state.shown.groundColor ?? baseGround, (a, b, t) => lerpVec3(a, b, t) as Rgb)
      : baseGround;
    state.shown.groundColor = groundColor;
    (mutable as { groundColor?: AuraColor }).groundColor = state.groundColor ? rgbToHex(groundColor) : baseGroundHex;
  }
  mutable.intensity = handle.visible === false ? 0 : intensity;
  mutable.color = state.color ? rgbToHex(color) : state.nodeBase.color;
}
