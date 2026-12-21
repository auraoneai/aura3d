// PR 0b-1 carve-out (CONTRACTS.md §3.2) — moved from agent-api/index.ts.
// PRD-07 P3-T4 (§6.5): adds the real `sky` node builders (preetham/gradient/
// hdri) and rewrites `sky.dayNight` to additionally emit one `sky` node
// (spec from `createDayNightSky`), while the legacy sphere primitives are
// emitted — each tagged `runtime.id = "prd07.legacySky.<n>"` so the
// effect system can hide them via their runtime handles when A3D_QR_VFX_SKY
// is on. The legacy discs and key use the same solar angles as the sky pass.
// `AuraSkyNode` isn't yet in the `AuraSceneNode` union (prd15-owned
// index.ts — CCR-07-2); builders cast like the §6.2.9–11 effect builders.

import type { AuraSceneNode } from "./types.js";
import { AuraNodeBuilder } from "./builder.js";
import { primitives } from "./primitives.js";
import type { DayNightSkyOptions } from "@aura3d/rendering";
import { createDayNightSky, sunDirection } from "./skyDayNightPure.js";
import type { AuraSkyCloudsOptions, AuraSkyNode, AuraSkySpec, AuraSkyStarsOptions, AuraSkySunSpec } from "../../contracts/atmosphere";
import { lights } from "./lights.js";
import { material } from "./materialTslBridge.js";
import { auraColorToHex } from "../color.js";
import { createStylisedSkyNode, type AuraStylisedSkyOptions, type AuraStylisedSkyWeather } from "../packs/stylisedSky.js";
import { skyHillaire, type SkyHillaireOptions } from "../world/clouds.js";
import { skyAurora, skyNebula } from "../packs/frontierSystems.js";

export type { AuraStylisedSkyOptions, AuraStylisedSkyWeather, SkyHillaireOptions };

/**
 * GU47 (WP-7 / E-B): typed `stars` / `clouds` on `sky.preetham` /
 * `sky.gradient` are the E-B contract types (`contracts/atmosphere.ts`).
 * `stars.count` is the number of stars visible above the horizon (clamped to
 * a full dome; `brightness` multiplies their intensity, default 1; stars fade
 * out as the sun rises past 6 degrees). `clouds.coverage` is 0..1 (0 = no
 * cloud program variant); `speed` is a drift multiplier (1 = the default
 * drift, 0 = still); `color` tints the lit clouds (hex, default white).
 */
export type { AuraSkyCloudsOptions, AuraSkyStarsOptions } from "../../contracts/atmosphere";
export type { AuraSkyGradientHaze, AuraSkyGradientMidBand, AuraSkyGradientSunSpec, AuraSkySunGlowLobe } from "../../contracts/atmosphere";

function deg(rad: number): number {
  return (rad * 180) / Math.PI;
}

function sunSpec(disc: { azimuthRadians: number; elevationRadians: number; intensity: number; color: string; angularRadius: number }): AuraSkySunSpec {
  return {
    elevationDeg: deg(disc.elevationRadians),
    azimuthDeg: deg(disc.azimuthRadians),
    intensity: disc.intensity,
    color: disc.color,
    discSize: disc.angularRadius * 2 // radians ≈ angular diameter
  };
}

/** Sky-node option bag shared by the three real builders. */
export interface AuraSkyNodeOptions {
  readonly name?: string;
  readonly captureEnvironment?: boolean;
  readonly affectsFog?: boolean;
}

// The builders take only the typed forms (the contract also admits the legacy
// `{ density, intensity }` stars spec that `sky.dayNight` emits).
interface AuraSkyTypedFields {
  readonly stars?: AuraSkyStarsOptions;
  readonly clouds?: AuraSkyCloudsOptions;
}

/** `sky.preetham` options. */
export type AuraSkyPreethamOptions = Omit<Extract<AuraSkySpec, { model: "preetham" }>, "model" | "stars" | "clouds"> & AuraSkyTypedFields & AuraSkyNodeOptions;
/** `sky.gradient` options (`clouds` is new on the gradient model). */
export type AuraSkyGradientOptions = Omit<Extract<AuraSkySpec, { model: "gradient" }>, "model" | "stars"> & AuraSkyTypedFields & AuraSkyNodeOptions;

function skyNode(name: string, spec: AuraSkySpec, options: AuraSkyNodeOptions): AuraNodeBuilder<AuraSceneNode> {
  const node: AuraSkyNode = {
    kind: "sky",
    name,
    spec,
    captureEnvironment: options.captureEnvironment ?? true,
    affectsFog: options.affectsFog ?? true
  };
  return new AuraNodeBuilder(node as unknown as AuraSceneNode);
}

/**
 * The sky evaluators read six-digit hex only, so every authored sky colour (any CSS form) is normalised to
 * `#rrggbb` here; `#rrggbb` strings and arrays pass through untouched (existing skies are byte-identical) and an
 * invalid value throws COLOR_INVALID naming the option instead of drawing a white or fallback sky.
 */
function skyColors<T extends Record<string, unknown>>(spec: T, where: string): T {
  const out: Record<string, unknown> = { ...spec };
  const fix = (holder: Record<string, unknown>, key: string, label: string): void => {
    if (holder[key] !== undefined) holder[key] = auraColorToHex(holder[key], `${where}({ ${label} })`);
  };
  for (const key of ["zenith", "horizon", "ground", "groundColor"]) fix(out, key, key);
  for (const key of ["sun", "clouds", "moon", "haze"]) {
    const nested = out[key];
    if (nested && typeof nested === "object" && !Array.isArray(nested) && (nested as Record<string, unknown>).color !== undefined) {
      const copy = { ...(nested as Record<string, unknown>) };
      fix(copy, "color", `${key}.color`);
      out[key] = copy;
    }
  }
  if (out.mid !== undefined) {
    const one = !Array.isArray(out.mid);
    const list = (one ? [out.mid] : out.mid as unknown[]).map((band, index) => {
      if (!band || typeof band !== "object") return band;
      const copy = { ...(band as Record<string, unknown>) };
      fix(copy, "color", one ? "mid.color" : `mid[${index}].color`);
      return copy;
    });
    out.mid = one ? list[0] : list;
  }
  if (Array.isArray(out.bands)) {
    out.bands = (out.bands as unknown[]).map((band, index) => {
      if (!band || typeof band !== "object") return band;
      const copy = { ...(band as Record<string, unknown>) };
      fix(copy, "color", `bands[${index}].color`);
      return copy;
    });
  }
  return out as T;
}

function skyPreetham(options: AuraSkyPreethamOptions): AuraNodeBuilder<AuraSceneNode> {
  const { name, captureEnvironment, affectsFog, ...spec } = options;
  return skyNode(name ?? "sky", { ...skyColors(spec, "sky.preetham"), model: "preetham" }, { captureEnvironment, affectsFog });
}

/** The fields that select the 5.7.0 stylised gradient profile. */
const STYLIZED_FIELDS = ["mid", "zenithBlend", "groundBlend", "horizonHeight", "horizonSharpness", "haze", "dither"] as const;
const STYLIZED_SUN_FIELDS = ["glow", "discIntensity", "discSoftness", "discBlend"] as const;
/** Capacity of the stylised profile's `mid` bands and sun `glow` lobes (shader uniform arrays). */
const SKY_GRADIENT_MID_CAPACITY = 6;
const SKY_GRADIENT_GLOW_CAPACITY = 3;

/** Resolve `style` (explicit, or stylised when any stylised field is set) and reject mixed or out-of-range options. */
function gradientStyle(spec: Record<string, unknown>): "classic" | "stylized" {
  const sun = spec.sun && typeof spec.sun === "object" ? spec.sun as Record<string, unknown> : {};
  const stylizedField = STYLIZED_FIELDS.find((key) => spec[key] !== undefined) ?? STYLIZED_SUN_FIELDS.find((key) => sun[key] !== undefined);
  const style = spec.style ?? (stylizedField ? "stylized" : "classic");
  if (style !== "classic" && style !== "stylized") throw new TypeError(`sky.gradient({ style }) must be "classic" or "stylized", got ${String(style)}`);
  if (style === "classic" && stylizedField) {
    throw new TypeError(`sky.gradient: "${stylizedField}" belongs to the stylised profile; drop style: "classic" or drop "${stylizedField}"`);
  }
  if (style === "stylized") {
    for (const key of ["exponent", "horizonGlow"]) {
      if (spec[key] !== undefined) throw new TypeError(`sky.gradient: "${key}" belongs to the classic profile and is ignored by style "stylized"; remove it`);
    }
    const mid = spec.mid === undefined ? [] : Array.isArray(spec.mid) ? spec.mid : [spec.mid];
    if (mid.length > SKY_GRADIENT_MID_CAPACITY) throw new RangeError(`sky.gradient: at most ${SKY_GRADIENT_MID_CAPACITY} mid bands, got ${mid.length}`);
    if (Array.isArray(sun.glow) && sun.glow.length > SKY_GRADIENT_GLOW_CAPACITY) throw new RangeError(`sky.gradient: at most ${SKY_GRADIENT_GLOW_CAPACITY} sun glow lobes, got ${sun.glow.length}`);
    const ranges: [string, unknown][] = [["zenithBlend", spec.zenithBlend], ["groundBlend", spec.groundBlend], ...mid.map((band, i): [string, unknown] => [`mid[${i}].blend`, (band as { blend?: unknown } | undefined)?.blend])];
    for (const [label, range] of ranges) {
      if (range === undefined) continue;
      if (!Array.isArray(range) || range.length !== 2 || !range.every(Number.isFinite) || !(range[1] > range[0])) {
        throw new RangeError(`sky.gradient: ${label} must be [start, end] with finite start < end`);
      }
    }
  }
  return style;
}

/**
 * `sky.gradient` draws a gradient sky behind the scene on WebGL2 and WebGPU.
 *
 * - Classic profile (pre-5.7, unchanged): `zenith`, `horizon`, `ground`, `exponent`, `horizonGlow`, a bright HDR sun disc.
 * - Stylised profile (5.7.0; any of `mid`, `zenithBlend`, `groundBlend`, `horizonHeight`, `horizonSharpness`, `haze`,
 *   `dither`, `sun.glow`/`discIntensity`/`discSoftness`/`discBlend`, or `style: "stylized"`): the
 *   hand-written game sky. Colours blend with smoothstep over sine of elevation:
 *   `u = (dir.y - horizonHeight) * horizonSharpness`; `c = horizon`, then `ground` over `groundBlend` below the
 *   line, each `mid` band over its `blend`, `zenith` over `zenithBlend`; then `haze`, the sun glow lobes and the
 *   sun disc. Colours decode with the exact sRGB curve.
 *
 * Stars, clouds, moon, `bands` and `intensity` work on both profiles. The sky is tone-mapped with the scene.
 *
 * @example
 * sky.gradient({
 *   zenith: "#1d63b8", horizon: "#d6eaf8", mid: { color: "#58a0dc", blend: [0, 0.09] }, zenithBlend: [0.08, 0.36],
 *   sun: { elevationDeg: 22, azimuthDeg: 60, color: "#fff0d4", glow: [{ exponent: 28, intensity: 0.24 }], discIntensity: 0 },
 *   captureEnvironment: false
 * })
 */
function skyGradient(options: AuraSkyGradientOptions): AuraNodeBuilder<AuraSceneNode> {
  const { name, captureEnvironment, affectsFog, ...spec } = options;
  const style = gradientStyle(spec as Record<string, unknown>);
  const colored = skyColors(spec, "sky.gradient");
  // `clouds` on the gradient model is carried through to `skyFrame`, which
  // reads `clouds` for every model. The classic profile omits `style`, so
  // pre-5.7 specs stay byte-identical.
  const resolved = style === "stylized" ? { ...colored, style } : colored;
  return skyNode(name ?? "sky", { ...resolved, model: "gradient" } as AuraSkySpec, { captureEnvironment, affectsFog });
}

function skyHdri(
  options: Omit<Extract<AuraSkySpec, { model: "hdri" }>, "model"> & AuraSkyNodeOptions
): AuraNodeBuilder<AuraSceneNode> {
  const { name, captureEnvironment, affectsFog, ...spec } = options;
  return skyNode(name ?? "sky", { ...spec, model: "hdri" }, { captureEnvironment, affectsFog });
}

export const sky = {
  preetham: skyPreetham,
  gradient: skyGradient,
  hdri: skyHdri,
  /**
   * Zero-asset procedural 24-hour painted cumulus sky dome (MIT `patch/stylised-sky` & Eanpa Sky)
   * on dual WebGL2 GLSL ES 3.00 + WebGPU WGSL with smooth weather morphing (`clear | fair | overcast | rain | storm`).
   */
  stylised: (options: AuraStylisedSkyOptions = {}) => createStylisedSkyNode(options),
  /**
   * Physically-based Hillaire EGSR 2020 multi-scattering atmosphere (`earth | mars | titan`)
   * with optional 3D volumetric clouds and Beer Shadow Maps (`pmndrs/sky`, `patch/clouds`, MIT).
   */
  hillaire: (options: SkyHillaireOptions = {}) => skyHillaire(options),
  /** Aura3D 6.4.2 — Procedural volumetric aurora borealis/australis curtain sky dome. */
  aurora: skyAurora,
  /** Aura3D 6.4.2 — Multi-octave procedural deep-space emission nebula & starfield sky dome. */
  nebula: skyNebula,

  /**
   * Time-of-day sky: with `A3D_QR_VFX_SKY` off, emits the legacy
   * sphere sun/moon/stars/clouds + background colour; with
   * the flag on those same primitives are runtime-tagged `prd07.legacySky.*`
   * and hidden by the effect system, and the extra `sky` node draws the real
   * sky (model = `options.model`, default "preetham"; sun/moon directions
   * from `createDayNightSky` — the E31 keyframes keep only colour
   * temperature). Return shape preserved, plus `sky`.
   */
  dayNight: (options: DayNightSkyOptions & {
    /** Set false to supply a separate key. Shadow overrides apply during daylight only. */
    readonly keyLight?: false | Pick<NonNullable<Parameters<typeof lights.sun>[0]>, "shadow" | "color" | "intensity">;
    readonly starLimit?: number;
    readonly cloudLimit?: number;
    readonly model?: "preetham" | "gradient";
  } = {}): {
    readonly nodes: readonly AuraSceneNode[];
    readonly background: string;
    readonly dayFactor: number;
    readonly visibleStarCount: number;
    readonly sky: AuraSkySpec;
  } => {
    const state = createDayNightSky(options);
    const nodes: AuraSceneNode[] = [];
    const sunUp = state.sun.elevationRadians > 0;
    const solar = sunSpec(state.sun);
    const lunar = { elevationDeg: deg(state.moon.elevationRadians), azimuthDeg: deg(state.moon.azimuthRadians) };
    const discPosition = (spec: typeof lunar): [number, number, number] => {
      const [x, y, z] = sunDirection(spec);
      return [8 * x, 8 * y, 8 * z];
    };
    const moonUp = state.moon.elevationRadians > -0.05;
    let legacyIndex = 0;
    const tag = <T extends AuraSceneNode>(builder: AuraNodeBuilder<T>): AuraSceneNode =>
      builder.runtime({ id: `prd07.legacySky.${legacyIndex++}`, tags: ["prd07.legacySky"] }).toJSON() as AuraSceneNode;
    if (sunUp) {
      nodes.push(tag(primitives.sphere({ name: "d3 sun disc", material: material.emissive({ color: state.sun.color, emissive: state.sun.color, emissiveIntensity: 2.2, roughness: 0.8 }) })
        .position(...discPosition(solar)).scale(0.85)));
    }
    if (moonUp) {
      nodes.push(tag(primitives.sphere({ name: "d3 moon disc", material: material.emissive({ color: state.moon.color, emissive: state.moon.color, emissiveIntensity: 1.4, roughness: 0.8 }) })
        .position(...discPosition(lunar)).scale(0.6)));
    }
    const starLimit = Math.max(0, Math.min(120, options.starLimit ?? 48));
    const visibleStars = state.stars.filter((star) => star.brightness > 0.05 && star.y > 0).slice(0, starLimit);
    for (const [index, star] of visibleStars.entries()) {
      nodes.push(tag(primitives.sphere({ name: `d3 night star ${index}`, material: material.emissive({ color: "#dbeafe", emissive: "#bfdbfe", emissiveIntensity: 1.8, roughness: 0.9 }) })
        .position(star.x * 7, star.y * 4 + 0.6, -6.5).scale(0.028 + star.size * 2)));
    }
    const cloudLimit = Math.max(0, Math.min(48, options.cloudLimit ?? 12));
    const cloudTint = state.dayFactor > 0.5 ? "#f1f5f9" : state.dayFactor > 0.2 ? "#b6a6a6" : "#1e293b";
    for (const [index, cell] of state.clouds.slice(0, cloudLimit).entries()) {
      nodes.push(tag(primitives.sphere({ name: `d3 noise cloud ${index}`, material: material.pbr({ color: cloudTint, roughness: 1, metallic: 0 }) })
        .position(cell.x * 6, cell.y * 3 + 1.4, -5.5).scale([cell.radius * 1.7, cell.radius * 0.5, cell.radius * 0.8])));
    }
    // The real sky node: model defaults to preetham; sun/moon directions come
    // straight from the day-night state; `groundColor` carries the horizon
    // colour as the fog "sky" hint.
    const skySpec: AuraSkySpec = options.model === "gradient"
      ? {
          model: "gradient",
          zenith: state.zenithColor,
          horizon: state.horizonColor,
          ground: "#2a2d33",
          sun: solar,
          stars: { density: Math.min(1, visibleStars.length / 240), intensity: 1 },
          moon: { elevationDeg: deg(state.moon.elevationRadians), azimuthDeg: deg(state.moon.azimuthRadians), phase: state.moon.phase, color: state.moon.color, intensity: state.moon.intensity }
        }
      : {
          model: "preetham",
          sun: solar,
          groundColor: state.horizonColor,
          stars: { density: Math.min(1, visibleStars.length / 240), intensity: 1 },
          clouds: { coverage: state.averageCloudCoverage },
          moon: { elevationDeg: deg(state.moon.elevationRadians), azimuthDeg: deg(state.moon.azimuthRadians), phase: state.moon.phase, color: state.moon.color, intensity: state.moon.intensity }
        };
    nodes.push(skyNode("sky", skySpec, { captureEnvironment: true, affectsFog: true }).toJSON());
    // A custom scene key can suppress this one. The moon never inherits a solar shadow map.
    if (options.keyLight !== false) nodes.push(lights.sun({
      name: sunUp ? "d3 sun key light" : "d3 moon key light",
      elevationDeg: sunUp ? solar.elevationDeg : lunar.elevationDeg,
      azimuthDeg: sunUp ? solar.azimuthDeg : lunar.azimuthDeg,
      color: sunUp ? state.sun.color : state.moon.color,
      intensity: sunUp ? 0.6 + state.dayFactor * 1.2 : 0.35,
      ...options.keyLight,
      shadow: sunUp ? options.keyLight?.shadow : false
    }).toJSON());
    return { nodes, background: state.dayFactor > 0.5 ? state.horizonColor : state.nightFactor > 0.6 ? "#020617" : state.horizonColor, dayFactor: state.dayFactor, visibleStarCount: visibleStars.length, sky: skySpec };
  }
} as const;
