import { DirectionalLight, HemisphereLight, Light, PointLight, RectAreaLight, Scene, SpotLight, type SceneNode } from "@aura3d/scene";
import type { PhotometricProfileTable } from "./lighting/PhotometricProfileAtlas";
import type { ProjectedSpotImage } from "./lighting/ProjectedSpotBindings";

export type CollectedLightKind = "directional" | "point" | "spot" | "rect-area";

/** Measured absolute candela distribution for a point or spot light. */
export interface CollectedPhotometricProfile {
  readonly profile: PhotometricProfileTable;
  readonly scale?: number;
  readonly rotation?: number;
}

/**
 * A light reduced to world-space numbers for one frame. The renderer collects these from the `Light`
 * nodes of a scene; a source without a scene can pass them in `RenderSource.collectedLights`. `direction`
 * is the unit vector the light travels along, `range` is in world units (0 for a directional light),
 * `spotAngle` is in radians, and `source` is the light node the entry was made from.
 *
 * @example
 * ```ts
 * import { DirectionalLight } from "@aura3d/engine/renderer";
 * import type { CollectedLight, RenderItem, RenderSource } from "@aura3d/engine/renderer";
 *
 * const sun: CollectedLight = {
 *   kind: "directional", color: [1, 0.95, 0.9], intensity: 3, position: [0, 10, 0], direction: [0, -1, 0],
 *   range: 0, spotAngle: 0, penumbra: 0, castsShadow: true, layerMask: 1, source: new DirectionalLight("sun")
 * };
 * function litBySun(items: readonly RenderItem[]): RenderSource {
 *   return { renderItems: items, collectedLights: [sun] };
 * }
 * ```
 */
export interface CollectedLight {
  readonly kind: CollectedLightKind;
  readonly color: readonly [number, number, number];
  readonly intensity: number;
  readonly position: readonly [number, number, number];
  readonly direction: readonly [number, number, number];
  readonly right?: readonly [number, number, number];
  readonly up?: readonly [number, number, number];
  readonly range: number;
  readonly width?: number;
  readonly height?: number;
  /** Both faces of a rect, or both cones of its legacy spot proxy. */
  readonly twoSided?: boolean;
  /** Rect area lights: the per-pixel sample cap (`RectAreaLight.sampleBudget`); absent is the full adaptive budget. */
  readonly sampleBudget?: number;
  /**
   * Rect area lights: the emitter shape (`lights.area({ shape })`). Absent is `"rect"`. `width` / `height` are the
   * shape's bounding rectangle in the light's `right` / `up` plane: a disc of radii `rx, ry` packs `2rx, 2ry`; a sphere
   * of radius `r` packs `2r, 2r`; a tube (capsule along `right`) of segment length `L` and radius `r` packs `L, 2r`.
   * The generated forward programs integrate each shape with the adaptive emitter quadrature (see
   * `AREA_LIGHT_SHAPES_FEATURE`).
   */
  readonly areaShape?: CollectedAreaLightShape;
  /**
   * Rect area lights: anisotropy in `[-0.95, 0.95]` of this light's specular lobe along the light's `right` axis
   * projected onto the surface (positive stretches the highlight along `right`). Absent or 0 is isotropic.
   */
  readonly anisotropy?: number;
  /**
   * Rect area lights: an emission texture multiplied into the radiance at each emitter sample (top-left origin over
   * the shape's bounding rectangle). One textured area light per frame is sampled per pixel; any other textured area
   * light is shaded with `averageColor` instead and a one-time `AREA_LIGHT_TEXTURE_LIMIT` warning names it.
   */
  readonly areaTexture?: CollectedAreaLightTexture;
  readonly spotAngle: number;
  readonly penumbra: number;
  /** Point and spot lights use this inverse-power exponent. The default is 2. */
  readonly decay?: number;
  /** Enumerable profile metadata retained across per-frame light copies. */
  readonly photometricProfile?: CollectedPhotometricProfile;
  /** Effective visibility when known. Omission does not authorize profile rendering. */
  readonly photometricVisible?: boolean;
  /** Independent dimensionless profile dimmer; scalar intensity is not its denominator. */
  readonly photometricDimmer?: number;
  /** Live authored image metadata; the renderer resolves its owned resource per frame. */
  readonly projectedImage?: ProjectedSpotImage<unknown>;
  readonly castsShadow: boolean;
  readonly layerMask: number;
  readonly source: Light;
  /**
   * Per-light shadow settings of a spot or point caster (three.js `light.shadow`). Present only when the app asked for
   * per-light local shadows; the shadow bridge then plans one atlas block per light (`shadows/LocalShadowBlocks.ts`).
   */
  readonly localShadow?: CollectedLocalShadow;
}

/** Emitter shapes of a rect area light (`CollectedLight.areaShape`). */
export type CollectedAreaLightShape = "rect" | "disc" | "sphere" | "tube";

/** The emission texture of a rect area light (`CollectedLight.areaTexture`). */
export interface CollectedAreaLightTexture {
  readonly texture: import("./Texture").Texture;
  /** Linear-RGB mean of the texture, used when this light cannot take the per-frame texture slot. */
  readonly averageColor: readonly [number, number, number];
}

/** Per-light shadow settings of a spot or point caster; see `CollectedLight.localShadow`. */
export interface CollectedLocalShadow {
  readonly filter?: "pcf" | "pcss" | "hard" | "vsm";
  readonly softness?: number;
  readonly filterQuality?: import("./shadows/ReceiverFilter").ShadowFilterQuality;
  /** A receiver-only runtime edit on a shared tile keeps its existing allocation. */
  readonly sharedTile?: boolean;
  readonly mapHeight?: number;
  readonly intensity?: number;
  readonly bias?: number;
  readonly normalBias?: number;
  readonly normalBiasUnits?: "texel" | "world";
  readonly variance?: import("./shadows/VarianceShadow").VarianceSettings;
  /** Edge of the spot's tile or of one cube face, in px. */
  readonly mapSize?: number;
  /** Shadow camera near plane, world units. */
  readonly near?: number;
  /** Shadow camera far plane, world units. */
  readonly far?: number;
  /** Spot lights: shadow camera field of view as a fraction of the cone, 0..1. */
  readonly focus?: number;
  /** Per-light shadow map autoUpdate toggle (default true). */
  readonly autoUpdate?: boolean;
  /** Per-light one-shot shadow map redraw request while autoUpdate is false. */
  readonly needsUpdate?: boolean;
  /** Monotonic per-light shadow update revision counter. */
  readonly updateRevision?: number;
}

export interface LightCollectorOptions {
  readonly maxLights?: number;
  readonly layerMask?: number;
  /** Include locally or ancestrally hidden lights; other filters still apply. */
  readonly includeDisabled?: boolean;
}

/** Check through the scene root when present, without mutating state. Absent compiled sources are eligible. */
export function isLightVisibleInHierarchy(light: Light | null | undefined, root?: SceneNode): boolean {
  let node: SceneNode | null | undefined = light;
  while (node) {
    if (node.visible === false) return false;
    if (node === root) break;
    node = node.parent;
  }
  return true;
}

export class LightCollector {
  collect(scene: Scene, options: LightCollectorOptions = {}): readonly CollectedLight[] {
    const maxLights = options.maxLights ?? Number.POSITIVE_INFINITY;
    if (maxLights !== Number.POSITIVE_INFINITY && (!Number.isInteger(maxLights) || maxLights < 0)) {
      throw new RangeError("LightCollector maxLights must be a non-negative integer");
    }
    scene.updateWorldTransforms();
    return scene
      .collectLights()
      .filter((light) => light.kind !== "hemisphere")
      .filter((light) => (options.includeDisabled ?? false) || isLightVisibleInHierarchy(light, scene.root))
      .filter((light) => ((options.layerMask ?? 0xffffffff) & light.layerMask) !== 0)
      .map((light) => collectLight(light))
      .sort((a, b) => b.intensity - a.intensity)
      .slice(0, maxLights);
  }
}

export interface CollectedHemisphereLight {
  readonly skyColor: readonly [number, number, number];
  readonly groundColor: readonly [number, number, number];
  readonly intensity: number;
  readonly direction: readonly [number, number, number];
  readonly layerMask: number;
  readonly source: HemisphereLight;
}

/** Collect visible HemisphereLight nodes from a `@aura3d/scene` Scene. */
export function collectHemisphereLights(scene: Scene, options: Pick<LightCollectorOptions, "layerMask" | "includeDisabled"> = {}): readonly CollectedHemisphereLight[] {
  scene.updateWorldTransforms();
  return scene
    .collectLights()
    .filter((light): light is HemisphereLight => light instanceof HemisphereLight)
    .filter((light) => (options.includeDisabled ?? false) || isLightVisibleInHierarchy(light, scene.root))
    .filter((light) => ((options.layerMask ?? 0xffffffff) & light.layerMask) !== 0)
    .map((light) => ({
      skyColor: vectorToTuple(light.color),
      groundColor: vectorToTuple(light.groundColor),
      intensity: light.intensity,
      direction: vectorToTuple(light.getDirection()),
      layerMask: light.layerMask,
      source: light
    }));
}

function collectShadowSettings(light: Light): CollectedLocalShadow | undefined {
  if (!light.castsShadow || !light.shadow) return undefined;
  const shadow = light.shadow;
  const isSpot = light instanceof SpotLight;
  const isLocal = isSpot || light instanceof PointLight;
  const isDir = light instanceof DirectionalLight;
  if (!isLocal && !isDir) return undefined;
  const focus = isSpot ? light.shadow.focus : 1;
  const cam = shadow.camera as { near?: number; far?: number };
  const camNear = cam.near ?? 0.5;
  const camFar = cam.far ?? 500;
  const hasCustom =
    shadow.filter !== undefined ||
    shadow.filterQuality !== undefined ||
    shadow.radius !== 1 ||
    shadow.bias !== 0 ||
    shadow.normalBias !== 0 ||
    shadow.normalBiasUnits !== "texel" ||
    shadow.intensity !== 1 ||
    shadow.mapSize.width !== 512 ||
    shadow.mapSize.height !== 512 ||
    camNear !== 0.5 ||
    camFar !== 500 ||
    focus !== 1 ||
    shadow.autoUpdate === false ||
    shadow.needsUpdate === true;
  if (!hasCustom) return undefined;
  return {
    ...(shadow.filter !== undefined ? { filter: shadow.filter } : {}),
    ...(shadow.radius !== 1 ? { softness: shadow.radius } : {}),
    ...(shadow.filterQuality !== undefined ? { filterQuality: shadow.filterQuality } : {}),
    ...(shadow.intensity !== 1 ? { intensity: shadow.intensity } : {}),
    ...(shadow.bias !== 0 ? { bias: shadow.bias } : {}),
    ...(shadow.normalBias !== 0 ? { normalBias: shadow.normalBias } : {}),
    ...(shadow.normalBiasUnits !== "texel" ? { normalBiasUnits: shadow.normalBiasUnits } : {}),
    ...(shadow.mapSize.width !== 512 ? { mapSize: shadow.mapSize.width } : {}),
    ...(shadow.mapSize.height !== 512 ? { mapHeight: shadow.mapSize.height } : {}),
    ...(isLocal && camNear !== 0.5 ? { near: camNear } : {}),
    ...(isLocal && camFar !== 500 ? { far: camFar } : {}),
    ...(isSpot && focus !== 1 ? { focus } : {}),
    ...(shadow.autoUpdate === false ? { autoUpdate: false } : {}),
    ...(shadow.needsUpdate ? { needsUpdate: true } : {}),
    ...(shadow.updateRevision > 0 ? { updateRevision: shadow.updateRevision } : {})
  };
}

export function collectLight(light: Light): CollectedLight {
  if (light.kind === "hemisphere") {
    throw new Error("HEMISPHERE_NOT_PUNCTUAL: HemisphereLight is collected through collectHemisphereLights(), not punctual collectLight()");
  }
  if (light instanceof RectAreaLight && light.twoSided && light.castsShadow) {
    throw new Error("TWO_SIDED_RECT_SHADOW_UNSUPPORTED: rectangular lights do not support two-sided shadow maps");
  }
  const matrix = matrixElements(light.transform.worldMatrix);
  const position: [number, number, number] = [matrix[12], matrix[13], matrix[14]];
  const direction = light instanceof DirectionalLight
    ? vectorToTuple(light.getDirection())
    : normalize([-matrix[8], -matrix[9], -matrix[10]]);
  const right = normalize([matrix[0], matrix[1], matrix[2]]);
  const up = normalize([matrix[4], matrix[5], matrix[6]]);
  const range = light instanceof PointLight || light instanceof SpotLight || light instanceof RectAreaLight ? light.range : 0;
  const width = light instanceof RectAreaLight ? light.width : 0;
  const height = light instanceof RectAreaLight ? light.height : 0;
  const spotAngle = light instanceof SpotLight ? light.angle : 0;
  const penumbra = light instanceof SpotLight ? light.penumbra : 0;
  const localShadow = collectShadowSettings(light);
  return {
    kind: light.kind as CollectedLightKind,
    color: vectorToTuple(light.color),
    intensity: light.intensity,
    position,
    direction,
    right,
    up,
    range,
    ...(light instanceof PointLight || light instanceof SpotLight ? { decay: light.decay } : {}),
    width,
    height,
    ...(light instanceof RectAreaLight && light.twoSided ? { twoSided: true } : {}),
    ...(light instanceof RectAreaLight && light.sampleBudget !== undefined ? { sampleBudget: light.sampleBudget } : {}),
    spotAngle,
    penumbra,
    castsShadow: light.castsShadow,
    layerMask: light.layerMask,
    source: light,
    ...(localShadow ? { localShadow } : {})
  };
}

function vectorToTuple(value: unknown): readonly [number, number, number] {
  if (Array.isArray(value)) {
    return [value[0] ?? 0, value[1] ?? 0, value[2] ?? 0];
  }
  const vector = value as { readonly x?: number; readonly y?: number; readonly z?: number };
  return [vector.x ?? 0, vector.y ?? 0, vector.z ?? 0];
}

function matrixElements(value: unknown): readonly number[] {
  const elements = (value as { readonly elements?: readonly number[] }).elements;
  return elements ?? (value as readonly number[]);
}

function normalize(value: readonly [number, number, number]): readonly [number, number, number] {
  const length = Math.hypot(value[0], value[1], value[2]);
  return length === 0
    ? [0, 0, -1]
    : [canonicalZero(value[0] / length), canonicalZero(value[1] / length), canonicalZero(value[2] / length)];
}

function canonicalZero(value: number): number {
  return value === 0 ? 0 : value;
}
