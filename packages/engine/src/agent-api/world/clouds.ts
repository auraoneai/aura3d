/**
 * Volumetric cloud layer (`worldClouds`, root `world.clouds`) and Hillaire physical sky (`skyHillaire`, root
 * `sky.hillaire`) node builders following Aura3D's `nodes/sky.ts` and `world/*` builder conventions. Both decks are
 * drawn by the prd07 sky pass on WebGL2 and WebGPU (`@aura3d/rendering` `atmosphere/SkyClouds.ts`).
 *
 * Pure, side-effect-free builders (0 B startup impact when unused).
 */

import { AuraNodeBuilder } from "../nodes/builder.js";
import type { AuraColor, AuraSceneNode, AuraVec3 } from "../nodes/types.js";
import { auraColorToHex } from "../color.js";
import type { AuraWorldNodeBase, AuraWorldQualityTier } from "./types.js";
import { AuraWorldNodeBuilder } from "./worldNodeBuilder.js";

export type WorldCloudStyle = "cumulus" | "stratus" | "anvil" | "stylised";
export type HillaireSkyPlanet = "earth" | "mars" | "titan";
export type HillaireSkyPreset = "earth" | "mars" | "titan" | "dusk" | "golden-hour";

export interface WorldCloudsOptions extends AuraWorldNodeBase {
  /** Stable node id for diagnostics/runtime handles; auto-assigned when omitted. */
  readonly id?: string;
  /** Cloud coverage in [0, 1] (0 = clear sky, 1 = overcast). */
  readonly coverage?: number;
  /** Procedural cloud preset: cumulus, stratus, anvil, or stylised. */
  readonly style?: WorldCloudStyle;
  /** Cloud deck base altitude in world metres above Y = 0. */
  readonly altitude?: number;
  /** Cloud deck vertical thickness in metres. */
  readonly thickness?: number;
  /** Wind velocity in m/s [x, y, z]. */
  readonly wind?: AuraVec3;
  /**
   * Darken opaque scene geometry under the deck (default true): an after-opaque pass marches the same density field
   * along the sun direction from each pixel's depth-reconstructed position (no shadow map). Needs the scene-depth
   * copy; without it the frame reports `cloudShadows: "depth-unavailable"` in `diagnostics().atmosphere.clouds`.
   */
  readonly cloudShadows?: boolean;
  /** Crepuscular light shafts (default true): sunbeams through cloud gaps, integrated in the cloud raymarch toward the sun. */
  readonly lightShafts?: boolean;
  /** Distance haze over far clouds toward the horizon colour (default true). */
  readonly aerialHaze?: boolean;
  /** Extinction density multiplier (defaults to style preset). */
  readonly density?: number;
  /** Forward Henyey-Greenstein silver-lining boost (defaults to style preset). */
  readonly silverLining?: number;
  /** Analytical cloud shadow strength multiplier (defaults to style preset). */
  readonly shadowStrength?: number;
  /** Optional cloud tint colour (any valid Aura3D CSS/hex colour). */
  readonly color?: AuraColor;
  /**
   * Raymarch budget (default "high"), capped by the renderer's live quality tier: low = quarter resolution, 24
   * view steps / 3 light steps; medium = half, 32/4; high = half, 44/6; ultra = half, 64/6. The reduced-resolution
   * result is bilinearly upsampled over the sky.
   */
  readonly quality?: AuraWorldQualityTier;
}

export interface ResolvedWorldCloudsSpec {
  readonly style: WorldCloudStyle;
  readonly coverage: number;
  readonly altitude: number;
  readonly thickness: number;
  readonly wind: AuraVec3;
  readonly cloudShadows: boolean;
  readonly lightShafts: boolean;
  readonly aerialHaze: boolean;
  readonly density: number;
  readonly silverLining: number;
  readonly shadowStrength: number;
  readonly color: string;
  readonly quality: AuraWorldQualityTier;
}

export interface AuraWorldCloudsNode extends AuraWorldNodeBase {
  readonly kind: "world-clouds";
  readonly id: string;
  readonly name: string;
  readonly spec: ResolvedWorldCloudsSpec;
  readonly position?: AuraVec3;
  readonly rotation?: AuraVec3;
  readonly scale?: number | AuraVec3;
}

export interface SkyHillaireStarsOptions {
  readonly count?: number;
  readonly brightness?: number;
}

export interface SkyHillaireOptions {
  readonly name?: string;
  readonly captureEnvironment?: boolean;
  readonly affectsFog?: boolean;
  /** Solar elevation angle in degrees (-89.9..89.9). */
  readonly sunElevationDeg?: number;
  /** Solar azimuth angle in degrees (0 = +Z, 90 = +X). */
  readonly sunAzimuthDeg?: number;
  /** Planetary optical profile (`"earth" | "mars" | "titan"`). */
  readonly planet?: HillaireSkyPlanet;
  /** Optional atmosphere look preset (`"earth" | "mars" | "titan" | "dusk" | "golden-hour"`). */
  readonly preset?: HillaireSkyPreset;
  /** Aerosol turbidity scale (default 1.0). */
  readonly turbidity?: number;
  /** Ozone optical absorption weight (default 1.0). */
  readonly ozone?: number;
  /** Enable twilight/night procedural starfield (true/false or typed count/brightness). */
  readonly stars?: boolean | SkyHillaireStarsOptions;
  /**
   * Raymarched volumetric cloud layer drawn with this sky (`true` = cumulus defaults, or `world.clouds` options),
   * lit by this sky's sun and atmosphere and moved by `wind`; it also appears in the sky's environment capture.
   * A `world.clouds(...)` node in the same scene replaces it.
   */
  readonly volumetricClouds?: boolean | WorldCloudsOptions;
  /**
   * Scene-linear exposure of the atmosphere radiance before the output tone curve (defaults to the preset: earth
   * 0.35, mars 0.4, titan 0.45, golden-hour 0.4, dusk 0.55). The preset values put the default sky in the same range
   * as `sky.gradient` under the default ACES/AgX output, so no exposure tuning is needed.
   */
  readonly exposure?: number;
  /** Observer altitude above planet surface in km (0.001..2000; supports orbital view). */
  readonly cameraAltitudeKm?: number;
  /**
   * Apply Hillaire aerial perspective to opaque scene geometry: each pixel's colour is attenuated by the
   * atmosphere's transmittance over its view distance and the in-scattered sky light is added, so distant terrain
   * hazes toward the sky colour. Off unless set to `true`. Needs the scene-depth copy (HDR/post frames); otherwise
   * `diagnostics().atmosphere.aerialPerspective` reports `"depth-unavailable"`.
   */
  readonly aerialPerspective?: boolean;
  /** Optional ground albedo tint colour. */
  readonly groundAlbedo?: AuraColor;
}

export interface AuraSkyHillaireSpec {
  readonly model: "hillaire";
  readonly planet: HillaireSkyPlanet;
  readonly preset: HillaireSkyPreset;
  readonly sun: {
    readonly elevationDeg: number;
    readonly azimuthDeg: number;
  };
  readonly turbidity: number;
  readonly ozone: number;
  readonly exposure: number;
  readonly cameraAltitudeKm: number;
  readonly aerialPerspective: boolean;
  readonly groundAlbedo?: string;
  readonly stars: { readonly enabled: boolean; readonly count: number; readonly brightness: number };
  readonly volumetricClouds: ResolvedWorldCloudsSpec | null;
}

export interface AuraSkyHillaireNode {
  readonly kind: "sky";
  readonly name: string;
  readonly spec: AuraSkyHillaireSpec;
  readonly captureEnvironment: boolean;
  readonly affectsFog: boolean;
}

interface CloudStyleDefaults {
  readonly coverage: number;
  readonly altitude: number;
  readonly thickness: number;
  readonly density: number;
  readonly silverLining: number;
  readonly shadowStrength: number;
  readonly wind: AuraVec3;
}

const CLOUD_STYLE_DEFAULTS: Readonly<Record<WorldCloudStyle, CloudStyleDefaults>> = {
  cumulus: {
    coverage: 0.48,
    altitude: 1500,
    thickness: 1400,
    density: 0.048,
    silverLining: 0.85,
    shadowStrength: 0.72,
    wind: [14, 0, 5]
  },
  stratus: {
    coverage: 0.72,
    altitude: 900,
    thickness: 650,
    density: 0.032,
    silverLining: 0.45,
    shadowStrength: 0.58,
    wind: [9, 0, 3]
  },
  anvil: {
    coverage: 0.58,
    altitude: 1200,
    thickness: 3600,
    density: 0.068,
    silverLining: 1.15,
    shadowStrength: 0.88,
    wind: [18, 0, -6]
  },
  stylised: {
    coverage: 0.52,
    altitude: 1300,
    thickness: 1600,
    density: 0.056,
    silverLining: 1.05,
    shadowStrength: 0.65,
    wind: [11, 0, 4]
  }
};

interface HillairePresetDefaults {
  readonly planet: HillaireSkyPlanet;
  readonly sunElevationDeg: number;
  readonly sunAzimuthDeg: number;
  readonly turbidity: number;
  readonly ozone: number;
  readonly exposure: number;
  readonly stars: boolean;
}

const HILLAIRE_PRESET_DEFAULTS: Readonly<Record<HillaireSkyPreset, HillairePresetDefaults>> = {
  earth: { planet: "earth", sunElevationDeg: 38, sunAzimuthDeg: 30, turbidity: 1.0, ozone: 1.0, exposure: 0.35, stars: false },
  mars: { planet: "mars", sunElevationDeg: 26, sunAzimuthDeg: 40, turbidity: 1.0, ozone: 0.0, exposure: 0.4, stars: false },
  titan: { planet: "titan", sunElevationDeg: 32, sunAzimuthDeg: 20, turbidity: 1.0, ozone: 1.0, exposure: 0.45, stars: false },
  dusk: { planet: "earth", sunElevationDeg: -1.5, sunAzimuthDeg: 15, turbidity: 1.4, ozone: 1.35, exposure: 0.55, stars: true },
  "golden-hour": { planet: "earth", sunElevationDeg: 7.0, sunAzimuthDeg: 25, turbidity: 1.5, ozone: 1.15, exposure: 0.4, stars: false }
};

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const finiteOr = (x: number | undefined, fallback: number): number =>
  typeof x === "number" && Number.isFinite(x) ? x : fallback;

let nextCloudsId = 0;

function resolveStyle(style: WorldCloudStyle | undefined): WorldCloudStyle {
  if (style === undefined) return "cumulus";
  if (style === "cumulus" || style === "stratus" || style === "anvil" || style === "stylised") return style;
  throw new TypeError(`worldClouds({ style }) must be "cumulus", "stratus", "anvil", or "stylised", got ${String(style)}`);
}

function resolveWind(wind: AuraVec3 | undefined, fallback: AuraVec3): AuraVec3 {
  if (wind === undefined) return fallback;
  if (!Array.isArray(wind) || wind.length !== 3 || !wind.every(Number.isFinite)) {
    throw new RangeError("worldClouds({ wind }) must be a finite [x, y, z] triple in m/s");
  }
  return [wind[0], wind[1], wind[2]];
}

/** Normalize WorldCloudsOptions against the selected style preset. */
export function resolveWorldCloudsSpec(options: WorldCloudsOptions = {}): ResolvedWorldCloudsSpec {
  const style = resolveStyle(options.style);
  const preset = CLOUD_STYLE_DEFAULTS[style];
  const color = options.color !== undefined ? auraColorToHex(options.color, "worldClouds({ color })") : "#ffffff";
  return {
    style,
    coverage: clamp(finiteOr(options.coverage, preset.coverage), 0, 1),
    altitude: clamp(finiteOr(options.altitude, preset.altitude), 50, 25000),
    thickness: clamp(finiteOr(options.thickness, preset.thickness), 50, 16000),
    wind: resolveWind(options.wind, preset.wind),
    cloudShadows: options.cloudShadows ?? true,
    lightShafts: options.lightShafts ?? true,
    aerialHaze: options.aerialHaze ?? true,
    density: clamp(finiteOr(options.density, preset.density), 0, 0.5),
    silverLining: clamp(finiteOr(options.silverLining, preset.silverLining), 0, 3),
    shadowStrength: clamp(finiteOr(options.shadowStrength, preset.shadowStrength), 0, 1.5),
    color,
    quality: options.quality ?? "high"
  };
}

/** Builder returned by `worldClouds(...)` (unwrapped by `toSceneNode` via `.toJSON()`). */
export class AuraWorldCloudsBuilder extends AuraWorldNodeBuilder<AuraWorldCloudsNode> {
  readonly id: string;
  readonly spec: ResolvedWorldCloudsSpec;

  constructor(node: AuraWorldCloudsNode) {
    super(node as unknown as Record<string, unknown>);
    this.id = node.id;
    this.spec = node.spec;
  }
}

/**
 * Volumetric cloud layer node (`worldClouds`, root `world.clouds`): `scene().add(world.clouds({...}))` draws a
 * raymarched Perlin-Worley deck over the sky on WebGL2 and WebGPU, lit by the scene's sky (or a neutral daylight
 * sun without one), animated by `wind`, with ground cloud shadows and light shafts. One deck per scene; it replaces
 * a `sky.hillaire({ volumetricClouds })` deck. `diagnostics().atmosphere.clouds` reports the pass.
 *
 * @example
 * worldClouds({ style: "cumulus", coverage: 0.55, altitude: 1400, cloudShadows: true, lightShafts: true })
 */
export function worldClouds(options: WorldCloudsOptions = {}): AuraWorldCloudsBuilder {
  const spec = resolveWorldCloudsSpec(options);
  const id = options.id ?? `world-clouds-${++nextCloudsId}`;
  const name = options.name ?? "world-clouds";
  const node: AuraWorldCloudsNode = {
    kind: "world-clouds",
    id,
    name,
    spec,
    ...(options.diagnosticsLabel ? { diagnosticsLabel: options.diagnosticsLabel } : {})
  };
  return new AuraWorldCloudsBuilder(node);
}

function resolvePlanet(planet: HillaireSkyPlanet | undefined, fallback: HillaireSkyPlanet): HillaireSkyPlanet {
  if (planet === undefined) return fallback;
  if (planet === "earth" || planet === "mars" || planet === "titan") return planet;
  throw new TypeError(`skyHillaire({ planet }) must be "earth", "mars", or "titan", got ${String(planet)}`);
}

function resolvePreset(preset: HillaireSkyPreset | undefined, planet: HillaireSkyPlanet | undefined): HillaireSkyPreset {
  if (preset === undefined) return planet ?? "earth";
  if (preset === "earth" || preset === "mars" || preset === "titan" || preset === "dusk" || preset === "golden-hour") {
    return preset;
  }
  throw new TypeError(`skyHillaire({ preset }) must be "earth", "mars", "titan", "dusk", or "golden-hour", got ${String(preset)}`);
}

/**
 * Physically based Hillaire (EGSR 2020) multi-scattering sky builder (`skyHillaire`, root `sky.hillaire`).
 * Follows Aura3D's `sky.preetham` / `sky.gradient` node contract (`AuraNodeBuilder<AuraSceneNode>`).
 *
 * @example
 * skyHillaire({ sunElevationDeg: 14, sunAzimuthDeg: 35, planet: "earth" })
 */
export function skyHillaire(options: SkyHillaireOptions = {}): AuraNodeBuilder<AuraSceneNode> {
  const preset = resolvePreset(options.preset, options.planet);
  const presetDefaults = HILLAIRE_PRESET_DEFAULTS[preset];
  const planet = resolvePlanet(options.planet, presetDefaults.planet);

  const sunElevationDeg = clamp(finiteOr(options.sunElevationDeg, presetDefaults.sunElevationDeg), -89.9, 89.9);
  const sunAzimuthDeg = finiteOr(options.sunAzimuthDeg, presetDefaults.sunAzimuthDeg);
  const turbidity = clamp(finiteOr(options.turbidity, presetDefaults.turbidity), 0.1, 10.0);
  const ozone = clamp(finiteOr(options.ozone, presetDefaults.ozone), 0.0, 5.0);
  const exposure = clamp(finiteOr(options.exposure, presetDefaults.exposure), 0.001, 10.0);
  const cameraAltitudeKm = clamp(finiteOr(options.cameraAltitudeKm, 0.05), 0.001, 2000.0);

  const starsInput = options.stars;
  const starsEnabled = starsInput === undefined ? presetDefaults.stars : starsInput !== false;
  const starCount = typeof starsInput === "object" && starsInput !== null ? Math.max(0, finiteOr(starsInput.count, 900)) : starsEnabled ? 900 : 0;
  const starBrightness = typeof starsInput === "object" && starsInput !== null ? Math.max(0, finiteOr(starsInput.brightness, 1.0)) : starsEnabled ? 1.0 : 0;

  let volumetricClouds: ResolvedWorldCloudsSpec | null = null;
  if (options.volumetricClouds === true) {
    volumetricClouds = resolveWorldCloudsSpec();
  } else if (options.volumetricClouds && typeof options.volumetricClouds === "object") {
    volumetricClouds = resolveWorldCloudsSpec(options.volumetricClouds);
  }

  const groundAlbedo = options.groundAlbedo !== undefined
    ? auraColorToHex(options.groundAlbedo, "skyHillaire({ groundAlbedo })")
    : undefined;

  const spec: AuraSkyHillaireSpec = {
    model: "hillaire",
    planet,
    preset,
    sun: {
      elevationDeg: sunElevationDeg,
      azimuthDeg: sunAzimuthDeg
    },
    turbidity,
    ozone,
    exposure,
    cameraAltitudeKm,
    aerialPerspective: options.aerialPerspective === true,
    ...(groundAlbedo !== undefined ? { groundAlbedo } : {}),
    stars: {
      enabled: starsEnabled,
      count: starCount,
      brightness: starBrightness
    },
    volumetricClouds
  };

  const node: AuraSkyHillaireNode = {
    kind: "sky",
    name: options.name ?? "sky",
    spec,
    captureEnvironment: options.captureEnvironment ?? true,
    affectsFog: options.affectsFog ?? true
  };

  return new AuraNodeBuilder(node as unknown as AuraSceneNode);
}
