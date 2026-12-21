// PR 0b-1 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts; 0 changed logic lines.

import type { AuraColor, AuraLightNode, AuraVec3 } from "./types.js";
import type { AuraDirectionalShadowOptions, AuraLocalShadowOptions, AuraPhotometricProfile, AuraProjectedLightImage } from "../../contracts/lighting.js";
import { solarPosition } from "../solarPosition.js";
import { AuraNodeBuilder } from "./builder.js";
import { createLensFlareNode } from "./lensFlare.js";
import { assertAuraColorOption } from "../color.js";
import { ignoredOptionsNote } from "./optionDiagnostics.js";
import type { lightsArea, lightsFromEnvironment } from "../packs/nextGenLighting.js";

const LIGHTS_EXTENSIONS_KEY = Symbol.for("aura3d.lights.extensions");

interface AuraLightsExtensions {
  readonly area: typeof lightsArea;
  readonly fromEnvironment: typeof lightsFromEnvironment;
}

function requireLightsExtension<K extends keyof AuraLightsExtensions>(key: K): AuraLightsExtensions[K] {
  const ext = (globalThis as Record<symbol, AuraLightsExtensions | undefined>)[LIGHTS_EXTENSIONS_KEY];
  if (!ext?.[key]) {
    throw new Error(`lights.${String(key)} requires the full @aura3d/engine lighting surface.`);
  }
  return ext[key];
}

/** Validate every colour option of a light at its API entry (throws COLOR_INVALID naming `where`); contributes no fields. */
function checkedColors(where: string, options: { readonly color?: unknown; readonly skyColor?: unknown; readonly groundColor?: unknown }): Record<string, never> {
  for (const key of ["color", "skyColor", "groundColor"] as const) assertAuraColorOption(options[key], `${where}({ ${key} })`);
  return {};
}

function lightTargetHandle(options: Pick<AuraLightNode, "target" | "targetHandle">): Pick<AuraLightNode, "targetHandle"> {
  if (options.targetHandle === undefined) return {};
  if (options.target !== undefined) throw new TypeError("Specify either target or targetHandle.");
  const id = options.targetHandle?.id;
  if (typeof id !== "string" || !id.trim()) throw new TypeError("A light targetHandle requires a runtime id.");
  // Snapshot just the ID so serializing the light never captures a live hierarchy.
  return { targetHandle: { id } };
}

// E3-06: option names each builder reads (including the three.js aliases `castShadow` and hemisphere `color`).
// Anything else is reported once as OPTION_IGNORED with a "did you mean" suggestion (warn-only; strict mounts throw).
const AMBIENT_KEYS = ["name", "intensity", "color"] as const;
const HEMISPHERE_KEYS = ["name", "skyColor", "groundColor", "intensity", "position", "color"] as const;
const DIRECTIONAL_KEYS = ["name", "position", "targetHandle", "target", "intensity", "color", "shadow", "castShadow"] as const;
const POINT_KEYS = ["name", "position", "target", "intensity", "power", "distance", "decay", "color", "shadow", "castShadow", "photometricProfile"] as const;
const SPOT_KEYS = ["name", "position", "targetHandle", "target", "angle", "penumbra", "distance", "decay", "intensity", "power", "color", "shadow", "castShadow", "photometricProfile", "projectedImage"] as const;

/** `lights.key` shadow: a constant depth bias of 0.002 clears acne on wide receivers at any scene scale (bias 0 stripes walls). */
const KEY_SHADOW: AuraDirectionalShadowOptions = { bias: 0.002 };

/** three.js `light.castShadow = true`: `castShadow: true` is `shadow: true`; an explicit `shadow` wins. */
function resolveShadow<T>(shadow: T | undefined, castShadow: boolean | undefined): T | boolean | undefined {
  return shadow !== undefined ? shadow : castShadow === true ? true : undefined;
}

function validateProfile(profile: AuraPhotometricProfile | undefined): void {
  if (!profile) return;
  if (profile.profile?.format !== "ies-lm63" || profile.profile.photometricType !== "C") throw new TypeError("photometricProfile requires a parsed Type-C IES profile");
  if (profile.scale !== undefined && (!Number.isFinite(profile.scale) || profile.scale < 0)) throw new RangeError("photometricProfile scale must be finite and non-negative");
  if (profile.rotation !== undefined && !Number.isFinite(profile.rotation)) throw new RangeError("photometricProfile rotation must be finite");
  const { verticalAngles, horizontalAngles, candela, symmetry } = profile.profile;
  if (!Array.isArray(verticalAngles) || !Array.isArray(horizontalAngles) || !Array.isArray(candela) || verticalAngles.length < 1 || horizontalAngles.length < 1 || verticalAngles.length > 4096 || horizontalAngles.length > 4096 || verticalAngles.length * horizontalAngles.length > 1048576 || candela.length !== verticalAngles.length * horizontalAngles.length) throw new RangeError("photometricProfile has invalid table dimensions");
  for (const [angles, max] of [[verticalAngles, 180], [horizontalAngles, 360]] as const) {
    for (let i = 0; i < angles.length; i++) {
      if (!Number.isFinite(angles[i]) || angles[i]! < 0 || angles[i]! > max || (i > 0 && angles[i]! <= angles[i - 1]!)) throw new RangeError("photometricProfile angles must be finite and strictly increasing");
    }
  }
  const end = horizontalAngles[horizontalAngles.length - 1];
  const expected = horizontalAngles.length === 1 ? "rotational" : end === 90 ? "quadrant" : end === 180 ? "bilateral" : end === 360 ? "none" : undefined;
  if (horizontalAngles[0] !== 0 || symmetry !== expected || candela.some((v) => !Number.isFinite(v) || v < 0)) throw new RangeError("photometricProfile has invalid symmetry or candela values");
}

function validateProjection(projection: AuraProjectedLightImage | undefined): void {
  if (!projection) return;
  if (projection.texture?.kind !== "aura-asset-ref" || projection.texture.type !== "texture") throw new TypeError("projectedImage requires an admitted texture asset");
  if (projection.rotation !== undefined && !Number.isFinite(projection.rotation)) throw new RangeError("projectedImage rotation must be finite");
  if (projection.offset && (!Array.isArray(projection.offset) || projection.offset.length !== 2 || projection.offset.some((n) => !Number.isFinite(n)))) throw new RangeError("projectedImage offset must contain two finite values");
  if (projection.scale && (!Array.isArray(projection.scale) || projection.scale.length !== 2 || projection.scale.some((n) => !Number.isFinite(n) || n === 0))) throw new RangeError("projectedImage scale must contain two finite non-zero values");
}

function validateTwoSided(value: boolean | undefined): void {
  if (value !== undefined && typeof value !== "boolean") throw new TypeError("twoSided must be a boolean");
}

/** Options of `lights.rect`, `lights.rectArea` and `lights.softbox`. */
export interface AuraRectLightOptions {
  readonly name?: string;
  readonly position?: AuraVec3;
  readonly target?: AuraVec3;
  readonly intensity?: number;
  readonly color?: AuraColor;
  readonly width?: number;
  readonly height?: number;
  readonly twoSided?: boolean;
  /**
   * Cast a soft shadow through the local shadow atlas (physical lighting path): a 120 degree tile from the panel centre
   * along its normal, filtered with area-light PCSS (blocker search over the panel's projected size, then a penumbra
   * that grows with the occluder-to-receiver distance) on WebGL2 and WebGPU. `filter: "pcf"` with `softness` keeps a
   * fixed kernel; `filter: "hard"` one tap. A `twoSided` panel renders two opposite tiles and each receiver samples the
   * one on its side. Counts toward the local shadow budget (a two-sided panel uses two of the six atlas tiles).
   */
  readonly shadow?: boolean | AuraLocalShadowOptions;
  /** three.js `castShadow`: alias of `shadow: true`. */
  readonly castShadow?: boolean;
}

export const lights = {
  /** Solar key. An authored position overrides the sky angles. Explicit shadow settings override the camera-fit defaults. */
  sun: (options: {
    readonly name?: string; readonly position?: AuraVec3; readonly target?: AuraVec3;
    readonly elevationDeg?: number; readonly azimuthDeg?: number;
    readonly color?: AuraColor; readonly intensity?: number;
    readonly shadow?: boolean | AuraDirectionalShadowOptions; readonly castShadow?: boolean;
  } = {}): AuraNodeBuilder<AuraLightNode> => {
    const { elevationDeg = 45, azimuthDeg = 0, target = [0, 0, 0], shadow, castShadow, ...rest } = options;
    if (!rest.position && (!Number.isFinite(elevationDeg) || !Number.isFinite(azimuthDeg))) {
      throw new RangeError("Solar angles must be finite");
    }
    const position = rest.position ?? solarPosition(target, elevationDeg, azimuthDeg);
    if (!position.every(Number.isFinite) || !target.every(Number.isFinite) || position.every((v, i) => v === target[i])) {
      throw new RangeError("Sun position and target must be distinct finite points");
    }
    const enabled = shadow ?? castShadow ?? true;
    return lights.directional({
      ...rest, position, target,
      shadow: enabled === false || position[1] <= target[1] ? false
        : { cascades: 2, blend: 0.1, ...(typeof enabled === "object" ? enabled : {}) }
    });
  },
  /**
   * threejs-parity AD-15 (P2): three's `Lensflare` — additive flare sprites
   * placed along the line from `position`/`light` through the screen centre.
   * See `nodes/lensFlare.ts` for placement rules and the occlusion caveat.
   *
   * Returns a node builder. Give either a world `position` or the `name` of a light node as `light`. Sizes are in
   * device pixels. Throws `AuraRuntimeError` (`invalid-lens-flare`) for an empty `elements` list or more than 64.
   *
   * @example
   * ```ts
   * import { lights, scene } from "@aura3d/engine";
   *
   * const sun = lights.directional({ name: "sun", position: [20, 30, -40], intensity: 3 });
   * const flare = lights.lensFlare({
   *   light: "sun",
   *   elements: [{ size: 500, distance: 0 }, { size: 80, distance: 0.6, color: "#ffd9b0" }]
   * });
   * const world = scene().addMany([sun, flare]);
   * ```
   */
  lensFlare: createLensFlareNode,
  /**
   * Uniform light that reaches every surface equally, from no direction, and casts no shadow. `intensity` defaults
   * to 0.28 and `color` to white. Several ambient lights add up: their intensities are summed and their colours
   * averaged by intensity. An invalid `color` throws `AuraColorParseError`.
   *
   * @example
   * ```ts
   * import { lights, primitives, scene } from "@aura3d/engine";
   *
   * const world = scene()
   *   .add(lights.ambient({ intensity: 0.4, color: "#dbe7ff" }))
   *   .add(lights.key())
   *   .add(primitives.sphere({ position: [0, 0.5, 0] }));
   * ```
   */
  ambient: (options: { readonly name?: string; readonly intensity?: number; readonly color?: AuraColor } = {}) =>
    new AuraNodeBuilder<AuraLightNode>({
      kind: "light",
      light: "ambient",
      ...checkedColors("lights.ambient", options),
      ...ignoredOptionsNote("lights.ambient", options, AMBIENT_KEYS),
      name: options.name,
      intensity: options.intensity ?? 0.28,
      color: options.color ?? "#ffffff"
    }),
  /**
   * Sky-and-ground fill light: surfaces facing up take `skyColor` (default `#bcd7ff`), surfaces facing down take
   * `groundColor` (default `#352f28`), blended in between. `position` is the up direction of the gradient, not a
   * place in the world (default `[0, 1, 0]`). `intensity` defaults to 1. It casts no shadow.
   *
   * @example
   * ```ts
   * import { lights, primitives, scene } from "@aura3d/engine";
   *
   * const sky = lights.hemisphere({ skyColor: "#9cc7ff", groundColor: "#4a3b2a", intensity: 0.8 });
   * const world = scene()
   *   .add(sky)
   *   .add(lights.key({ intensity: 2 }))
   *   .add(primitives.plane({ size: [20, 20] }));
   * ```
   */
  hemisphere: (options: { readonly name?: string; readonly skyColor?: AuraColor; readonly groundColor?: AuraColor; readonly intensity?: number; readonly position?: AuraVec3; /** three.js-style alias of `skyColor`; `skyColor` wins. */ readonly color?: AuraColor } = {}) =>
    new AuraNodeBuilder<AuraLightNode>({
      kind: "light",
      light: "hemisphere",
      ...checkedColors("lights.hemisphere", options),
      ...ignoredOptionsNote("lights.hemisphere", options, HEMISPHERE_KEYS),
      name: options.name ?? "hemisphere light",
      position: options.position ?? [0, 1, 0],
      intensity: options.intensity ?? 1,
      color: options.skyColor ?? options.color ?? "#bcd7ff",
      // CCR-02-2 additive field: the C-36 handler reads groundColor.
      ...(options.groundColor !== undefined ? { groundColor: options.groundColor } : {})
    } as AuraLightNode),
  /**
   * threejs-parity AD-16: three's `LightProbe` — ambient irradiance authored
   * as 27 SH9 coefficients (e.g. from `LightProbeGenerator`) or as plain
   * sky/ground colours. shSpace defaults to incident radiance. Use irradiance for preconvolved SH9.
   */
  lightProbe: (options: { readonly name?: string; readonly sh?: readonly number[] | Float32Array; readonly shSpace?: "radiance" | "irradiance"; readonly skyColor?: AuraColor; readonly groundColor?: AuraColor; readonly intensity?: number; readonly position?: AuraVec3 } = {}) =>
    new AuraNodeBuilder<AuraLightNode>({
      kind: "light",
      light: "probe",
      name: options.name ?? "light probe",
      position: options.position ?? [0, 1, 0],
      intensity: options.intensity ?? 1,
      color: options.skyColor ?? "#ffffff",
      ...(options.groundColor !== undefined ? { groundColor: options.groundColor } : {}),
      ...(options.sh !== undefined ? { sh: Array.from(options.sh), shSpace: options.shSpace ?? "radiance" } : {})
    } as AuraLightNode),
  /**
   * Parallel light from far away, such as the sun. Only the direction from `position` (default `[3, 4, 3]`) to
   * `target` matters; without a `target` it points at the world origin. `intensity` defaults to 1.5. `shadow: true`
   * (or the alias `castShadow: true`) requests a shadow map and an options object tunes it. When no directional light
   * sets `shadow`, the brightest one casts a shadow anyway; `shadow: false` turns that off.
   *
   * @example
   * ```ts
   * import { lights, primitives, scene } from "@aura3d/engine";
   *
   * const sun = lights.directional({
   *   name: "sun",
   *   position: [10, 14, 6],
   *   target: [0, 0, 0],
   *   intensity: 2.5,
   *   color: "#fff1d6",
   *   shadow: { mapSize: 2048, softness: 2 }
   * });
   * const world = scene().add(sun).add(primitives.plane({ size: [30, 30] }));
   * ```
   */
  directional: (options: { readonly name?: string; readonly position?: AuraVec3; readonly targetHandle?: AuraLightNode["targetHandle"]; readonly target?: AuraVec3; readonly intensity?: number; readonly color?: AuraColor; readonly shadow?: boolean | AuraDirectionalShadowOptions; /** three.js `castShadow`: alias of `shadow: true`. */ readonly castShadow?: boolean } = {}) =>
    new AuraNodeBuilder<AuraLightNode>({
      kind: "light",
      light: "directional",
      ...lightTargetHandle(options),
      ...checkedColors("lights.directional", options),
      ...ignoredOptionsNote("lights.directional", options, DIRECTIONAL_KEYS),
      name: options.name,
      position: options.position ?? [3, 4, 3],
      ...(options.target !== undefined ? { target: options.target } : {}),
      intensity: options.intensity ?? 1.5,
      color: options.color ?? "#ffffff",
      shadow: resolveShadow(options.shadow, options.castShadow)
    }),
  /**
   * N4 (5.4.0): the key light of the standard creation path. A directional
   * light that casts a shadow by default, lit from a three-quarter angle above
   * `target` (default `[0, 0, 0]`), with a small depth bias so wide receivers
   * (floors, walls) show a clean shadow instead of acne. Primitives and models
   * receive shadows by default, so a ground plane under the subject shows it.
   * Every option of `lights.directional` is accepted; `shadow: false` turns the
   * shadow off and a `shadow` object replaces the default one.
   *
   * Defaults: `intensity` 3, position 3 units to the side, 5 above and 3.5 in front of `target`.
   *
   * @example
   * ```ts
   * import { lights, primitives, scene } from "@aura3d/engine";
   *
   * // Light a subject standing at x = 4 and let it cast a shadow on the ground.
   * const key = lights.key({ target: [4, 0, 0], intensity: 2.5, color: "#ffe9c9" });
   * const world = scene()
   *   .add(key)
   *   .add(primitives.box({ position: [4, 0.5, 0] }))
   *   .add(primitives.plane({ size: [20, 20] }));
   * ```
   */
  key: (options: { readonly name?: string; readonly position?: AuraVec3; readonly target?: AuraVec3; readonly intensity?: number; readonly color?: AuraColor; readonly shadow?: boolean | AuraDirectionalShadowOptions } = {}) => {
    const target = options.target ?? [0, 0, 0];
    return lights.directional({
      name: options.name ?? "key light",
      position: options.position ?? [target[0] + 3, target[1] + 5, target[2] + 3.5],
      target,
      intensity: options.intensity ?? 3,
      ...(options.color !== undefined ? { color: options.color } : {}),
      shadow: options.shadow === undefined || options.shadow === true ? KEY_SHADOW : options.shadow
    });
  },
  /**
   * Light that shines in every direction from `position` (default `[2, 2.5, 1.5]`), such as a bulb. `intensity` is
   * in candela (default 8); `power` in lumens replaces it (`intensity = power / (4 * PI)`). Brightness falls off with
   * distance by `decay` (default 2, inverse square) and is cut to zero at `distance` (unset or 0: no cut-off).
   * `shadow: true` or an options object requests a cube shadow map.
   *
   * @example
   * ```ts
   * import { lights, primitives, scene } from "@aura3d/engine";
   *
   * const lamp = lights.point({ name: "lamp", position: [0, 2.4, 0], power: 800, distance: 12, color: "#ffd9a0" });
   * const candle = lights.point({ position: [2, 1, 1], intensity: 2, shadow: true });
   * const world = scene().addMany([lamp, candle, primitives.plane({ size: [12, 12] })]);
   * ```
   */
  point: (options: { readonly name?: string; readonly position?: AuraVec3; readonly target?: AuraVec3; readonly intensity?: number; readonly power?: number; readonly distance?: number; readonly decay?: number; readonly color?: AuraColor; readonly shadow?: boolean | AuraLocalShadowOptions; /** three.js `castShadow`: alias of `shadow: true`. */ readonly castShadow?: boolean; readonly photometricProfile?: AuraPhotometricProfile } = {}) => {
    validateProfile(options.photometricProfile);
    return new AuraNodeBuilder<AuraLightNode>({
      kind: "light",
      light: "point",
      ...checkedColors("lights.point", options),
      ...ignoredOptionsNote("lights.point", options, POINT_KEYS),
      name: options.name,
      position: options.position ?? [2, 2.5, 1.5],
      ...(options.target !== undefined ? { target: options.target } : {}),
      intensity: options.intensity ?? 8,
      ...(options.power !== undefined ? { power: options.power } : {}),
      ...(options.distance !== undefined ? { distance: options.distance } : {}),
      ...(options.decay !== undefined ? { decay: options.decay } : {}),
      ...(resolveShadow(options.shadow, options.castShadow) !== undefined ? { shadow: resolveShadow(options.shadow, options.castShadow) } : {}),
      ...(options.photometricProfile !== undefined ? { photometricProfile: options.photometricProfile } : {}),
      color: options.color ?? "#ffffff"
    });
  },
  /**
   * A cone of light from `position` (default `[0, 4, 0]`) toward `target`. `angle` is the half-angle of the cone in
   * radians (default `PI / 6`) and `penumbra` the soft fraction of its edge, 0 to 1 (default 0.4). `intensity` is in
   * candela (default 30); `power` in lumens replaces it (`intensity = power / PI`). `distance` (default 12) is the
   * reach and `decay` (default 2) the falloff. `shadow: true` or an options object requests a shadow map.
   *
   * @example
   * ```ts
   * import { lights, primitives, scene } from "@aura3d/engine";
   *
   * const stage = lights.spot({
   *   name: "stage spot",
   *   position: [0, 6, 2],
   *   target: [0, 0, 0],
   *   angle: Math.PI / 8,
   *   penumbra: 0.6,
   *   intensity: 60,
   *   shadow: { mapSize: 1024 }
   * });
   * const world = scene().add(stage).add(primitives.plane({ size: [16, 16] }));
   * ```
   */
  spot: (options: { readonly name?: string; readonly position?: AuraVec3; readonly targetHandle?: AuraLightNode["targetHandle"]; readonly target?: AuraVec3; readonly angle?: number; readonly penumbra?: number; readonly distance?: number; readonly decay?: number; readonly intensity?: number; readonly power?: number; readonly color?: AuraColor; readonly shadow?: boolean | AuraLocalShadowOptions; /** three.js `castShadow`: alias of `shadow: true`. */ readonly castShadow?: boolean; readonly photometricProfile?: AuraPhotometricProfile; readonly projectedImage?: AuraProjectedLightImage } = {}) => {
    validateProfile(options.photometricProfile);
    validateProjection(options.projectedImage);
    return new AuraNodeBuilder<AuraLightNode>({
      kind: "light",
      light: "spot",
      ...lightTargetHandle(options),
      ...checkedColors("lights.spot", options),
      ...ignoredOptionsNote("lights.spot", options, SPOT_KEYS),
      name: options.name ?? "spot light",
      position: options.position ?? [0, 4, 0],
      target: options.target,
      angle: options.angle ?? Math.PI / 6,
      penumbra: options.penumbra ?? 0.4,
      distance: options.distance ?? 12,
      decay: options.decay,
      intensity: options.intensity ?? 30,
      ...(options.power !== undefined ? { power: options.power } : {}),
      ...(options.photometricProfile !== undefined ? { photometricProfile: options.photometricProfile } : {}),
      ...(options.projectedImage !== undefined ? { projectedImage: options.projectedImage } : {}),
      color: options.color ?? "#ffffff",
      shadow: resolveShadow(options.shadow, options.castShadow)
    });
  },
  /**
   * A ready-made white directional light from above and in front of the subject (position `[0, 3, 4]`, aimed at
   * the world origin). Only `intensity` can be set (default 1). Use `lights.directional` when you need to place it.
   *
   * @example
   * ```ts
   * import { lights, primitives, scene } from "@aura3d/engine";
   *
   * const world = scene()
   *   .add(lights.studio({ intensity: 1.4 }))
   *   .add(lights.ambient({ intensity: 0.2 }))
   *   .add(primitives.sphere({ position: [0, 0.5, 0] }));
   * ```
   */
  studio: (options: { readonly intensity?: number } = {}) =>
    new AuraNodeBuilder<AuraLightNode>({
      kind: "light",
      light: "studio",
      name: "studio-key-fill-rim",
      intensity: options.intensity ?? 1,
      color: "#ffffff",
      position: [0, 3, 4]
    }),
  /**
   * A rectangular area light, such as a window or a light panel: `width` by `height` in world units (default 2.2 by
   * 1.2), at `position` (default `[0, 2.6, 1.8]`), facing `target` (the world origin when unset). `intensity`
   * defaults to 1.4. It lights one side unless `twoSided: true`. A non-boolean `twoSided` throws `TypeError`.
   *
   * @example
   * ```ts
   * import { lights, primitives, scene } from "@aura3d/engine";
   *
   * const panel = lights.rect({
   *   name: "window",
   *   position: [-3, 2, 0],
   *   target: [0, 1, 0],
   *   width: 2,
   *   height: 3,
   *   intensity: 4,
   *   color: "#dcebff"
   * });
   * const world = scene().add(panel).add(primitives.box({ position: [0, 0.5, 0] }));
   * ```
   */
  /**
   * Rectangular area light. `shadow: true` (or local shadow options) casts a soft shadow through the local shadow atlas:
   * a 120 degree tile from the panel centre along its normal, filtered with area-light PCSS (contact-hardening penumbra
   * sized by the panel), on the physical lighting path. A `twoSided` panel casts on both sides through two opposite tiles.
   */
  rect: (options: AuraRectLightOptions = {}) => {
    validateTwoSided(options.twoSided);
    const shadow = options.shadow ?? (options.castShadow === true ? true : undefined);
    return new AuraNodeBuilder<AuraLightNode>({
      kind: "light",
      light: "rect",
      name: options.name ?? "rect area light",
      position: options.position ?? [0, 2.6, 1.8],
      ...(options.target !== undefined ? { target: options.target } : {}),
      intensity: options.intensity ?? 1.4,
      color: options.color ?? "#ffffff",
      width: options.width ?? 2.2,
      height: options.height ?? 1.2,
      ...(options.twoSided !== undefined ? { twoSided: options.twoSided } : {}),
      ...(shadow !== undefined ? { shadow } : {})
    });
  },
  /**
   * threejs-parity L7/AD-16 (P2): three's `RectAreaLight` — an alias over the
   * `rect` area light (width × height, position + target, twoSided).
   *
   * Same options, defaults and result as `lights.rect`.
   *
   * @example
   * ```ts
   * import { lights, scene } from "@aura3d/engine";
   *
   * const strip = lights.rectArea({ position: [0, 3, 0], target: [0, 0, 0], width: 4, height: 0.3, intensity: 6 });
   * const world = scene().add(strip);
   * ```
   */
  rectArea: (options: AuraRectLightOptions = {}) =>
    lights.rect(options),
  /**
   * A rectangular area light with the defaults of a photographer's softbox: 2.4 by 1.6, cool white (`#f7fbff`),
   * `intensity` 1.75, placed up and to the left of the subject at `[-2.2, 2.4, 2.2]`. It takes the same options as
   * `lights.rect`.
   *
   * @example
   * ```ts
   * import { lights, primitives, scene } from "@aura3d/engine";
   *
   * const main = lights.softbox({ target: [0, 0.5, 0] });
   * const fill = lights.softbox({ name: "fill", position: [2.5, 1.6, 2], target: [0, 0.5, 0], intensity: 0.6 });
   * const world = scene().addMany([main, fill, primitives.sphere({ position: [0, 0.5, 0] })]);
   * ```
   */
  softbox: (options: AuraRectLightOptions = {}) => {
    validateTwoSided(options.twoSided);
    const shadow = options.shadow ?? (options.castShadow === true ? true : undefined);
    return new AuraNodeBuilder<AuraLightNode>({
      kind: "light",
      light: "softbox",
      name: options.name ?? "large softbox light",
      position: options.position ?? [-2.2, 2.4, 2.2],
      ...(options.target !== undefined ? { target: options.target } : {}),
      intensity: options.intensity ?? 1.75,
      color: options.color ?? "#f7fbff",
      width: options.width ?? 2.4,
      height: options.height ?? 1.6,
      ...(options.twoSided !== undefined ? { twoSided: options.twoSided } : {}),
      ...(shadow !== undefined ? { shadow } : {})
    });
  },
  /**
   * A fixed softbox for product shots: 2.5 by 1.6, cool white, at `[-2.25, 2.45, 2.35]`, facing the world origin.
   * Only `intensity` can be set (default 1.7). Use `lights.softbox` when you need to move or resize it.
   *
   * @example
   * ```ts
   * import { lights, primitives, scene } from "@aura3d/engine";
   *
   * const world = scene()
   *   .add(lights.productStudio({ intensity: 2 }))
   *   .add(primitives.roundedBox({ position: [0, 0.5, 0] }));
   * ```
   */
  productStudio: (options: { readonly intensity?: number } = {}) =>
    new AuraNodeBuilder<AuraLightNode>({
      kind: "light",
      light: "softbox",
      name: "product-studio-softbox-rig",
      position: [-2.25, 2.45, 2.35],
      intensity: options.intensity ?? 1.7,
      color: "#f7fbff",
      width: 2.5,
      height: 1.6
    }),
  /**
   * A fixed wide softbox above and in front of the subject for comparing materials: 3.2 by 1.2, white, at
   * `[0, 2.55, 1.8]`, facing the world origin. Only `intensity` can be set (default 1.9).
   *
   * @example
   * ```ts
   * import { lights, material, primitives, scene } from "@aura3d/engine";
   *
   * const world = scene()
   *   .add(lights.materialLab())
   *   .add(primitives.sphere({ position: [-0.7, 0.5, 0], material: material.pbr({ metalness: 1, roughness: 0.2 }) }))
   *   .add(primitives.sphere({ position: [0.7, 0.5, 0], material: material.pbr({ roughness: 0.9 }) }));
   * ```
   */
  materialLab: (options: { readonly intensity?: number } = {}) =>
    new AuraNodeBuilder<AuraLightNode>({
      kind: "light",
      light: "softbox",
      name: "material-lab-rect-softbox-rig",
      position: [0, 2.55, 1.8],
      intensity: options.intensity ?? 1.9,
      color: "#ffffff",
      width: 3.2,
      height: 1.2
    }),
  /** Aura3D 6.4.2 — Analytic Heitz LTC area light (`rect | tube | disc | sphere`, optional textured/anisotropic). */
  area: (...args: Parameters<typeof lightsArea>): ReturnType<typeof lightsArea> =>
    requireLightsExtension("area")(...args),
  /** Aura3D 6.4.2 — HDRI importance-sampled shadow-light extraction (+ residual SH9). */
  fromEnvironment: (...args: Parameters<typeof lightsFromEnvironment>): ReturnType<typeof lightsFromEnvironment> =>
    requireLightsExtension("fromEnvironment")(...args)
} as const;
