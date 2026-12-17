// Pip's Big Leap: per-world look table (GU47 WP-16 "felt-and-clay woodland diorama").
//
// One row per world. Each world is a closed miniature diorama with its own hour, seen
// through a macro lens with Pip acorn-sized: never an open sky or a wide vista. A row
// carries everything the presentation needs: the PBL-L1 rig (catalogue HDRI, one PCSS key,
// cool rim, hemisphere, background), the PBL-E1 diorama base and height fog, the PBL-E2
// sky, the PBL-E3 ambient emitter, the PBL-P1 post preset and grade, the PBL-L2
// practicals and the PBL-P3 sun shafts. `diorama.ts` lowers it; gameplay data stays in
// `worlds.ts` and nothing here feeds the simulation (PRD D8).
//
// The numbers are first-pass values; phase 2 tunes them into the WP-16 luma bands from
// remote steady-state captures (software WebGL2).

import type { AuraHdriId, AuraHeightFogSpec, AuraLookId, AuraLookOverrides, AuraPostPresetId } from "@aura3d/engine";
import type { Framing } from "./framing";
import type { WorldId, WorldSpec } from "./types";

/** `?look=original` restores the pre-GU47 presentation (PRD section 8, reversibility). */
export type PipLookMode = "diorama" | "original";

export type PipAmbientKind = "petals" | "spores" | "motes" | "fluff" | "embers" | "dust" | "fireflies";

export type Vec3 = readonly [number, number, number];

export interface PipPractical {
  /** Scene node name and runtime id (the flicker drives it through `handle.setLight`). */
  readonly name: string;
  readonly type: "point" | "spot";
  readonly position: Vec3;
  readonly target?: Vec3;
  readonly color: string;
  readonly intensity: number;
  readonly distance: number;
  readonly angle?: number;
  readonly penumbra?: number;
  /** 0 = steady; otherwise the flicker depth (fraction of intensity), driven with `setLight`. */
  readonly flicker: number;
}

export type PipSkySpec =
  | { readonly model: "preetham"; readonly turbidity: number; readonly rayleigh: number; readonly exposure: number; readonly groundColor: string }
  | {
      readonly model: "gradient";
      readonly zenith: string;
      readonly horizon: string;
      readonly ground: string;
      readonly exponent: number;
      readonly horizonGlow: number;
      readonly haze?: { readonly intensity: number; readonly height?: number; readonly color?: string };
      readonly sun?: { readonly glow?: { readonly inner?: number; readonly outer?: number }; readonly color?: string };
      readonly dither?: boolean;
      readonly stars?: { readonly count: number; readonly brightness: number };
    };

export interface WorldLook {
  readonly id: WorldId;
  /** The world's hour, written into the identity sheet. */
  readonly hour: string;
  /** The engine look the overrides retune (it keeps the AO, bloom and grade children). */
  readonly baseLook: AuraLookId;
  readonly hdri: { readonly id: AuraHdriId; readonly intensity: number; readonly rotationDeg: number };
  /**
   * One shadowed key per world (PCSS, 3 cascades at High; the tier table degrades it). GU47 phase 4:
   * the key sits to the side of the course (azimuth 65-110 or 290-300) so tree, prop and Pip shadows
   * fall across the lawn instead of away from the lens, with a small light size for crisp edges.
   */
  readonly key: { readonly elevationDeg: number; readonly azimuthDeg: number; readonly color: string; readonly intensity: number; readonly lightSize: number; readonly softness: number };
  /** Cool rim, an unshadowed directional opposite the key (E-A rim override). */
  readonly rim: { readonly azimuthDeg: number; readonly color: string; readonly intensity: number };
  readonly hemisphere: { readonly skyColor: string; readonly groundColor: string; readonly intensity: number };
  /**
   * The diorama backdrop colour (distinct per world), or "look": the world's HDRI is drawn as
   * the sky (GU47 phase 3, daylight worlds: the 4.6.2 frames won on their real sky; a colour
   * backdrop or gradient dome under the diorama exposure read as a flat grey-white wall).
   */
  readonly background: string;
  /** Phase 3: draw the HDRI behind the diorama instead of the colour backdrop. */
  readonly hdriSky?: boolean;
  readonly exposureEv: number;
  /** Height fog pooled in the diorama base (PBL-E1); pushed out (`near >= 65, far >= 260`) for sunlit meadow clarity. */
  readonly fog: {
    readonly color: string;
    readonly near: number;
    readonly far: number;
    readonly density: number;
    readonly heightDensity: number;
    readonly heightFalloff: number;
    readonly maxOpacity: number;
  };
  /** Diorama base (PBL-E1): felt top, clay plinth, darker skirt, felt mounds. */
  readonly base: { readonly felt: string; readonly clay: string; readonly skirt: string; readonly mound: string };
  /** Real sky (PBL-E2); the catalogue HDRI stays the environment source. */
  readonly sky?: PipSkySpec;
  readonly post: {
    readonly preset: AuraPostPresetId;
    readonly contrast: number;
    readonly saturation: number;
    readonly temperature: number;
    readonly tint: number;
    readonly vignette: { readonly intensity: number; readonly color: string };
  };
  readonly ambient: {
    readonly kind: PipAmbientKind;
    readonly color: string;
    readonly maxParticles: number;
    readonly rate: number;
    readonly size: readonly [number, number];
    readonly lifetime: readonly [number, number];
    readonly speed: readonly [number, number];
    readonly gravity: number;
    readonly drag: number;
    readonly additive: boolean;
  };
  readonly practicals: readonly PipPractical[];
  /** w2: a lens flare on the low sun (PBL-L2). */
  readonly lensFlare?: { readonly intensity: number };
  /**
   * PBL-P3 sun shafts: S4 god rays with their own march density (E-C `godRayDensity`). No world
   * sets it since GU47 phase 2: on software WebGL2 the stage drew no visible shafts and only
   * added extinction (w1/w2 frames 2-3x darker than the backdrop colour), so it is off.
   */
  readonly shafts?: { readonly density: number; readonly intensity: number; readonly color: string };
  /** PBL-V3 (w6): an aurora curtain hung behind the far end of the night garden. */
  readonly aurora?: { readonly color: string; readonly colorTop: string; readonly intensity: number };
  /**
   * PBL-V3 (w4): heat shimmer over the lava cellar, a screen-space ripple of at most
   * `pixels` px that is strongest at the bottom of the frame and gone above `band`.
   */
  readonly heatShimmer?: { readonly pixels: number; readonly band: number; readonly speed: number };
  /** PBL-E4 (w2): the millpond as a horizontal mirror under its tinted glass, with a felt foam ring. */
  readonly millpond?: { readonly tint: string; readonly foam: string; readonly resolution: number };
  /** Screen-space reflections on glossy water, ceramic marble and crystal slabs (w2, w5, w6). */
  readonly ssr?: boolean;
  /** Land-dust felt colour for the VFX pack (PBL-V1). */
  readonly dust: string;
  /**
   * PBL-P2 miniature lens. GU47 phase 3: "none" in the daylight and palace worlds, where the
   * blind panel named the depth-of-field blur over the course as a defect; w4 and w6 (panel
   * better) keep the shallow-focus lens. Absent = "miniature".
   */
  readonly lens?: "miniature" | "none";
}

/** Identity palette (PRD WP-16). Sun-seed gold is reserved for pickups and the Sun-Gate. */
export const PIP_PALETTE = {
  moss: "#4f7a3a",
  toadstool: "#c8432f",
  birch: "#efe3c8",
  sunSeed: "#ffc23d"
} as const;

/** Depth of field shared by every world (PBL-P2): the signature shallow-focus miniature lens. */
// Phase 3: f/4 and a 2 px cap (the rubric judge named the f/2 blur over the near props in w4/w6).
export const MINIATURE_LENS = { fStop: 4.0, focalLength: 50, maxBlur: 2 } as const;

/** Pip's body centre above his feet, for the focus distance (Pip is 1.25 m tall in world units). */
export const PIP_FOCUS_LIFT = 0.6;

/** PBL-C2 miniature framing: the lens sits 1.7 m above Pip's feet (2.25 m in the original look). */
export const MINIATURE_LIFT = 1.7;
export const ORIGINAL_LIFT = 2.25;

export interface MiniatureFraming extends Framing {
  readonly lift: number;
}

const MINIATURE_DESKTOP = { fov: 46, boom: 4.5, lift: MINIATURE_LIFT } as const;
const MINIATURE_PORTRAIT = { fov: 68, boom: 5.56, lift: 1.92 } as const;
const PORTRAIT_ASPECT = 0.46;

/**
 * PBL-C2: desktop fov 46 (Pip 18-25% of the frame height), portrait keeps fov 68 so a
 * 390x844 phone still sees at least 34 deg horizontally while lifting the lens slightly
 * above the diorama plinth rim so the brown base edge never crowds the bottom of 390x844.
 */
export function miniatureFramingFor(aspect: number): MiniatureFraming {
  if (!(aspect > 0) || aspect >= 1) return { ...MINIATURE_DESKTOP };
  const k = Math.min(1, (1 - aspect) / (1 - PORTRAIT_ASPECT));
  return {
    fov: MINIATURE_DESKTOP.fov + (MINIATURE_PORTRAIT.fov - MINIATURE_DESKTOP.fov) * k,
    boom: MINIATURE_DESKTOP.boom + (MINIATURE_PORTRAIT.boom - MINIATURE_DESKTOP.boom) * k,
    lift: MINIATURE_DESKTOP.lift + (MINIATURE_PORTRAIT.lift - MINIATURE_DESKTOP.lift) * k
  };
}

/**
 * Lens-to-Pip distance for a framing: the boom behind him and the camera lift above his
 * feet. With the miniature framing this is about 4.6 m on desktop and 5.7 m in a 390x844
 * portrait, the PRD numbers.
 */
export function focusDistanceFor(framing: Framing & { readonly lift?: number }, clearance = 1): number {
  const lift = framing.lift ?? ORIGINAL_LIFT;
  return Math.hypot(framing.boom * clearance, lift - PIP_FOCUS_LIFT);
}

/**
 * PBL-E1: the diorama base top sits 3-6 m below the course floor, and at least 1.5 m above
 * the world's fall line so a fall reads as dropping into the fogged base (read-only use of
 * `lowerBound`; the fall line itself is unchanged).
 */
export function baseDepthFor(spec: Pick<WorldSpec, "lowerBound">): number {
  return Math.min(6, Math.max(3, -spec.lowerBound - 1.5));
}

const opposite = (az: number): number => (az + 180) % 360;

export const WORLD_LOOKS: Readonly<Record<WorldId, WorldLook>> = {
  academy: {
    id: "academy",
    hour: "garden mid-morning",
    baseLook: "outdoor-day",
    hdri: { id: "autumn_field_puresky", intensity: 1.0, rotationDeg: 0 },
    key: { elevationDeg: 38, azimuthDeg: 100, color: "#fff2dc", intensity: 3.6, lightSize: 0.45, softness: 0.42 },
    rim: { azimuthDeg: opposite(100), color: "#d6e2f2", intensity: 0.22 },
    hemisphere: { skyColor: "#d6e8f6", groundColor: "#5a6a34", intensity: 0.16 },
    background: "#cfe3f1",
    hdriSky: true,
    exposureEv: 0,
    fog: { color: "#c4d6e4", near: 140, far: 430, density: 0.00018, heightDensity: 0.0045, heightFalloff: 0.85, maxOpacity: 0.09 },
    base: { felt: "#5f8a3e", clay: "#7a5a3e", skirt: "#3e2c1e", mound: "#6a9a48" },
    post: { preset: "daylight-outdoor", contrast: 1.22, saturation: 1.16, temperature: 0.04, tint: 0, vignette: { intensity: 0.05, color: "#1c140b" } },
    ambient: { kind: "petals", color: "#f4d4d8", maxParticles: 260, rate: 34, size: [0.035, 0.07], lifetime: [6, 9], speed: [0.1, 0.32], gravity: -0.05, drag: 0.4, additive: false },
    practicals: [],
    dust: "#c9b48a",
    lens: "none"
  },
  w1: {
    id: "w1",
    hour: "canopy dawn shafts",
    baseLook: "outdoor-day",
    hdri: { id: "autumn_field_puresky", intensity: 0.95, rotationDeg: 70 },
    key: { elevationDeg: 34, azimuthDeg: 80, color: "#ffe2b8", intensity: 3.6, lightSize: 0.45, softness: 0.42 },
    rim: { azimuthDeg: opposite(80), color: "#cfdcf0", intensity: 0.22 },
    hemisphere: { skyColor: "#d2e4ee", groundColor: "#4a5a2a", intensity: 0.15 },
    background: "#e6e4d2",
    hdriSky: true,
    exposureEv: 0,
    fog: { color: "#cdd8dc", near: 140, far: 430, density: 0.00018, heightDensity: 0.0045, heightFalloff: 0.85, maxOpacity: 0.09 },
    base: { felt: "#4f7a36", clay: "#5c4129", skirt: "#2a1d12", mound: "#5f8a40" },
    post: { preset: "daylight-outdoor", contrast: 1.22, saturation: 1.14, temperature: 0.08, tint: 0.01, vignette: { intensity: 0.06, color: "#120d07" } },
    ambient: { kind: "spores", color: "#e6eeb0", maxParticles: 320, rate: 40, size: [0.025, 0.05], lifetime: [7, 10], speed: [0.06, 0.2], gravity: 0.02, drag: 0.5, additive: true },
    practicals: [],
    dust: "#a08a62",
    lens: "none"
  },
  w2: {
    id: "w2",
    hour: "millpond golden hour",
    baseLook: "golden-hour",
    hdri: { id: "industrial_sunset_puresky", intensity: 0.95, rotationDeg: 250 },
    key: { elevationDeg: 24, azimuthDeg: 290, color: "#ffc489", intensity: 3.4, lightSize: 0.45, softness: 0.42 },
    rim: { azimuthDeg: opposite(290), color: "#e0d6e8", intensity: 0.22 },
    hemisphere: { skyColor: "#f4d6b4", groundColor: "#4a3a20", intensity: 0.15 },
    background: "#f6d4a8",
    hdriSky: true,
    exposureEv: 0,
    fog: { color: "#e8c8a4", near: 145, far: 440, density: 0.00016, heightDensity: 0.004, heightFalloff: 0.85, maxOpacity: 0.08 },
    base: { felt: "#6b7d3c", clay: "#8a5c38", skirt: "#3a2616", mound: "#5d7a38" },
    post: { preset: "daylight-outdoor", contrast: 1.22, saturation: 1.16, temperature: 0.14, tint: 0.01, vignette: { intensity: 0.06, color: "#1e1208" } },
    ambient: { kind: "motes", color: "#f6cf8e", maxParticles: 280, rate: 34, size: [0.02, 0.045], lifetime: [6, 9], speed: [0.05, 0.18], gravity: 0.01, drag: 0.5, additive: true },
    practicals: [],
    lensFlare: { intensity: 0.55 },
    millpond: { tint: "#b8d8c8", foam: "#f2ead8", resolution: 256 },
    ssr: true,
    dust: "#b99a6a",
    lens: "none"
  },
  w3: {
    id: "w3",
    hour: "dandelion-fluff dawn",
    baseLook: "alpine-snow",
    hdri: { id: "autumn_field_puresky", intensity: 0.96, rotationDeg: 200 },
    key: { elevationDeg: 36, azimuthDeg: 110, color: "#fff0e0", intensity: 3.4, lightSize: 0.45, softness: 0.42 },
    rim: { azimuthDeg: opposite(110), color: "#dcd4ee", intensity: 0.22 },
    hemisphere: { skyColor: "#e4e6fa", groundColor: "#7a6a86", intensity: 0.15 },
    background: "#f4dcd2",
    hdriSky: true,
    exposureEv: 0,
    fog: { color: "#d8e2ec", near: 150, far: 450, density: 0.00018, heightDensity: 0.0042, heightFalloff: 0.85, maxOpacity: 0.09 },
    base: { felt: "#9a8a9a", clay: "#7a6476", skirt: "#3a2c3c", mound: "#b8a6b0" },
    post: { preset: "daylight-outdoor", contrast: 1.2, saturation: 1.14, temperature: 0.04, tint: 0.02, vignette: { intensity: 0.05, color: "#2a1c24" } },
    ambient: { kind: "fluff", color: "#fff4e4", maxParticles: 300, rate: 32, size: [0.04, 0.085], lifetime: [7, 10], speed: [0.12, 0.34], gravity: 0.03, drag: 0.45, additive: false },
    practicals: [],
    dust: "#e6d6c0",
    lens: "none"
  },
  w4: {
    id: "w4",
    hour: "lava-lit basalt cellar",
    baseLook: "interior-industrial",
    hdri: { id: "hangar_interior", intensity: 0.6, rotationDeg: 30 },
    key: { elevationDeg: 42, azimuthDeg: 70, color: "#ffb48a", intensity: 1.4, lightSize: 0.5, softness: 0.35 },
    rim: { azimuthDeg: 200, color: "#a8b4d8", intensity: 0.22 },
    hemisphere: { skyColor: "#3a2a2a", groundColor: "#ff6a2a", intensity: 0.5 },
    background: "#3a1c12",
    exposureEv: 0.28,
    fog: { color: "#3a1a10", near: 135, far: 420, density: 0.00028, heightDensity: 0.006, heightFalloff: 0.85, maxOpacity: 0.10 },
    base: { felt: "#2a1f1c", clay: "#3a2a24", skirt: "#120a08", mound: "#4a2a1e" },
    post: { preset: "arena-fight", contrast: 1.06, saturation: 1.08, temperature: 0.18, tint: -0.02, vignette: { intensity: 0.14, color: "#0a0503" } },
    ambient: { kind: "embers", color: "#ff8a3d", maxParticles: 300, rate: 44, size: [0.02, 0.045], lifetime: [2.5, 4.5], speed: [0.3, 0.8], gravity: 0.35, drag: 0.3, additive: true },
    practicals: [
      { name: "pbl-lava-glow-a", type: "point", position: [-3.2, 1.9, -28.5], color: "#ff6a2a", intensity: 14, distance: 7, flicker: 0.25 },
      { name: "pbl-lava-glow-b", type: "point", position: [3.2, 1.9, -28.5], color: "#ff7a32", intensity: 14, distance: 7, flicker: 0.25 },
      { name: "pbl-lava-glow-c", type: "point", position: [-2.6, 1.7, -40], color: "#ff5a22", intensity: 12, distance: 7, flicker: 0.3 },
      { name: "pbl-lava-glow-d", type: "point", position: [2.6, 1.7, -40], color: "#ff8a3a", intensity: 12, distance: 7, flicker: 0.3 }
    ],
    heatShimmer: { pixels: 1.6, band: 0.55, speed: 1 },
    dust: "#5a4038",
  },
  w5: {
    id: "w5",
    hour: "amber hollow-tree palace",
    baseLook: "interior-warm",
    hdri: { id: "warm_bar", intensity: 0.6, rotationDeg: 200 },
    key: { elevationDeg: 44, azimuthDeg: 65, color: "#ffe6c8", intensity: 1.4, lightSize: 0.5, softness: 0.35 },
    rim: { azimuthDeg: 205, color: "#c0cde4", intensity: 0.22 },
    hemisphere: { skyColor: "#f0d6b0", groundColor: "#4a301a", intensity: 0.45 },
    background: "#2e1c10",
    exposureEv: 0.22,
    fog: { color: "#3a2614", near: 138, far: 425, density: 0.00022, heightDensity: 0.005, heightFalloff: 0.85, maxOpacity: 0.10 },
    base: { felt: "#4a3218", clay: "#5a3a1e", skirt: "#1e1208", mound: "#6a4a24" },
    post: { preset: "daylight-outdoor", contrast: 1.1, saturation: 1.04, temperature: 0.08, tint: 0.01, vignette: { intensity: 0.1, color: "#0e0804" } },
    ambient: { kind: "dust", color: "#ecc68a", maxParticles: 240, rate: 28, size: [0.015, 0.035], lifetime: [7, 10], speed: [0.04, 0.14], gravity: 0.005, drag: 0.6, additive: true },
    practicals: [
      { name: "pbl-lantern-left", type: "point", position: [-2.6, 4.2, -48], color: "#ffb45a", intensity: 10, distance: 8, flicker: 0.08 },
      { name: "pbl-lantern-right", type: "point", position: [2.6, 4.2, -48], color: "#ffb45a", intensity: 10, distance: 8, flicker: 0.08 },
      { name: "pbl-throne-spot", type: "spot", position: [0, 10.5, -64], target: [0, 2.6, -69], color: "#ffd49a", intensity: 60, distance: 16, angle: 0.5, penumbra: 0.45, flicker: 0 }
    ],
    ssr: true,
    dust: "#8a6a44",
    lens: "none"
  },
  w6: {
    id: "w6",
    hour: "firefly night garden",
    baseLook: "polar-night",
    hdri: { id: "rooftop_night", intensity: 0.55, rotationDeg: 300 },
    key: { elevationDeg: 30, azimuthDeg: 300, color: "#b8ccff", intensity: 1.3, lightSize: 0.45, softness: 0.32 },
    rim: { azimuthDeg: opposite(300), color: "#a6dfd8", intensity: 0.24 },
    hemisphere: { skyColor: "#2a3a6a", groundColor: "#141a2a", intensity: 0.35 },
    background: "#0b1230",
    // Calibrated for AgX tone-mapping so amethyst/starlight slabs gleam without highlight washout.
    exposureEv: 0.25,
    fog: { color: "#18224a", near: 140, far: 430, density: 0.00025, heightDensity: 0.0055, heightFalloff: 0.85, maxOpacity: 0.10 },
    base: { felt: "#1e2a4a", clay: "#2a2a4a", skirt: "#0a0c1a", mound: "#24365a" },
    sky: {
      model: "gradient",
      zenith: "#060a1e",
      horizon: "#1c2a5a",
      ground: "#0a0c1a",
      exponent: 1.2,
      horizonGlow: 0.2,
      haze: { intensity: 0.16, height: 0.24, color: "#283c78" },
      sun: { glow: { inner: 0.28, outer: 0.12 }, color: "#c8dcff" },
      dither: true,
      stars: { count: 900, brightness: 1.2 }
    },
    post: { preset: "space", contrast: 1.04, saturation: 1.02, temperature: -0.12, tint: 0.02, vignette: { intensity: 0.12, color: "#03040a" } },
    ambient: { kind: "fireflies", color: "#d8ff7a", maxParticles: 160, rate: 18, size: [0.03, 0.06], lifetime: [4, 7], speed: [0.08, 0.26], gravity: 0, drag: 0.35, additive: true },
    practicals: [
      { name: "pbl-crystal-glow-a", type: "point", position: [-3.4, 2.0, 0.5], color: "#6fe8ff", intensity: 14, distance: 7, flicker: 0.12 },
      { name: "pbl-crystal-glow-b", type: "point", position: [-4.6, 3.3, -21], color: "#7af0ff", intensity: 14, distance: 7, flicker: 0.12 },
      { name: "pbl-crystal-glow-c", type: "point", position: [4.6, 4.4, -42], color: "#5fd8ff", intensity: 14, distance: 7, flicker: 0.12 }
    ],
    aurora: { color: "#5fe8c0", colorTop: "#7a6ad8", intensity: 0.55 },
    ssr: true,
    dust: "#5a6a9a",
  }
};

export const WORLD_IDS: readonly WorldId[] = ["academy", "w1", "w2", "w3", "w4", "w5", "w6"];

export function worldLook(id: WorldId): WorldLook {
  return WORLD_LOOKS[id];
}

/** PBL-E1 height fog for a world: pooled in the diorama base, thinning above the course. */
export function heightFogFor(look: WorldLook, baseTop: number): AuraHeightFogSpec {
  return {
    mode: "height",
    color: look.fog.color,
    near: look.fog.near,
    far: look.fog.far,
    density: look.fog.density,
    heightDensity: look.fog.heightDensity,
    heightFalloff: look.fog.heightFalloff,
    heightReference: baseTop,
    maxOpacity: look.fog.maxOpacity
  };
}

export interface WorldShadowFitBox {
  readonly center: readonly [number, number, number];
  readonly extent: number | readonly [number, number];
  readonly depth?: number;
}

/**
 * PBL-L1/E1/P1 as E-A look overrides: the world's catalogue HDRI (IBL only; the colour
 * background keeps it out of the backdrop), the calibrated 5.7.2 PCSS key with `softness`
 * and optional world-fitted `shadow.fit` box, cool rim, base height fog, per-world grade,
 * and post preset.
 */
export function lookOverridesFor(look: WorldLook, baseTop: number, shadowFit?: WorldShadowFitBox): AuraLookOverrides {
  return {
    sun: { elevationDeg: look.key.elevationDeg, azimuthDeg: look.key.azimuthDeg },
    exposureEv: look.exposureEv,
    ...(look.hdriSky ? {} : { background: look.background }),
    hdri: look.hdri.id,
    environmentIntensity: look.hdri.intensity,
    environmentRotationDeg: look.hdri.rotationDeg,
    key: {
      color: look.key.color,
      intensity: look.key.intensity,
      // 5.7.2: calibrated PCF/PCSS penumbra (`softness: 1.6`) + optional light-space `shadow.fit` box
      // so diorama shadows stay crisp and shimmer-free across desktop/portrait zoom and pan.
      shadow: {
        filter: "pcss",
        cascades: 2,
        maxDistance: 42,
        lightSize: look.key.lightSize,
        softness: 1.6,
        ...(shadowFit ? { fit: shadowFit } : {}),
        mapSize: 2048,
        bias: 0.0032,
        normalBias: 0.2
      }
    },
    rim: { color: look.rim.color, intensity: look.rim.intensity, azimuthDeg: look.rim.azimuthDeg },
    fog: { color: look.fog.color, height: heightFogFor(look, baseTop) },
    grade: { contrast: look.post.contrast, saturation: look.post.saturation, temperature: look.post.temperature, tint: look.post.tint },
    post: look.post.preset
  };
}

/**
 * GU47 blind-panel fix pass (2026-10-31): the 4.6.2 look became the default because three
 * blind judges rated the diorama worse than 4.6.2 in academy, w1, w2, w3 and w5. GU47 phase 3
 * (4.7.1) chooses the look per world: `WORLD_DEFAULT_LOOK` opens each world in the look that
 * won its blind panel against the 4.6.2 frame. After the phase-3 fixes every world won 3/0/0
 * (panel g06p3r2), so every world opens in the diorama; a world that loses later flips here. `?look=diorama` / `?look=original` force one
 * look for every world (both switches keep working).
 */
export const DEFAULT_LOOK_MODE: PipLookMode = "original";

export const WORLD_DEFAULT_LOOK: Readonly<Record<WorldId, PipLookMode>> = {
  academy: "diorama",
  w1: "diorama",
  w2: "diorama",
  w3: "diorama",
  w4: "diorama",
  w5: "diorama",
  w6: "diorama"
};

/** The forced look (`?look=diorama|original`), or null when each world opens in its own default. */
export function forcedLookFromSearch(search: string): PipLookMode | null {
  const value = new URLSearchParams(search).get("look");
  return value === "diorama" || value === "original" ? value : null;
}

/** Optional Wave-3 stylized art-direction post pass triggered via `?look=painted-valley`. */
export function stylizedLookFromSearch(search: string): "painted-valley" | null {
  return new URLSearchParams(search).get("look") === "painted-valley" ? "painted-valley" : null;
}

/** The look a world opens in: the forced look if the URL names one, else the world's default. */
export function worldLookMode(world: WorldId, search: string): PipLookMode {
  return forcedLookFromSearch(search) ?? WORLD_DEFAULT_LOOK[world];
}

/** The boot-time look (HUD theme, fonts): the forced look, else the boot world's default. */
export function lookModeFromSearch(search: string, bootWorld: WorldId = "w1"): PipLookMode {
  return worldLookMode(bootWorld, search);
}

/** `?world=<id>` boots straight into a world (capture convenience; the atlas cards stay the E-I path). */
export function worldFromSearch(search: string): WorldId | null {
  const value = new URLSearchParams(search).get("world");
  return value !== null && (WORLD_IDS as readonly string[]).includes(value) ? (value as WorldId) : null;
}

/** Directional key position from sun angles (distance 24, Y up, azimuth clockwise from +Z), as the look presets use. */
export function sunPosition(elevationDeg: number, azimuthDeg: number, distance = 24): Vec3 {
  const el = (elevationDeg * Math.PI) / 180;
  const az = (azimuthDeg * Math.PI) / 180;
  return [
    Number((distance * Math.cos(el) * Math.sin(az)).toFixed(3)),
    Number((distance * Math.sin(el)).toFixed(3)),
    Number((distance * Math.cos(el) * Math.cos(az)).toFixed(3))
  ];
}

/**
 * PRD 6.3/6.4 presentation scales: reduced motion halves particle emission and caps
 * secondary motion at 30%; Low tier keeps the palette, sky, fog and vignette and drops
 * the expensive post (the engine tier table drops DOF and god rays below High).
 */
export interface PresentationScale {
  readonly emission: number;
  readonly motion: number;
  readonly flicker: boolean;
  readonly cameraSequences: boolean;
}

export function presentationScale(reducedMotion: boolean): PresentationScale {
  return reducedMotion
    ? { emission: 0.5, motion: 0.3, flicker: false, cameraSequences: false }
    : { emission: 1, motion: 1, flicker: true, cameraSequences: true };
}
