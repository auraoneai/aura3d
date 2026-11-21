import {
  defineAuraAssets,
  effects,
  groups,
  lights,
  looks,
  sky,
  type AuraAssetRef,
  type AuraColor,
  type AuraCreateAppOptions,
  type AuraHdriId,
  type AuraLookId,
  type AuraLookOverrides,
  type AuraNodeBuilder,
  type AuraSceneNode,
  type AuraSkyGradientHaze,
  type AuraSkyGradientMidBand,
  type AuraSkyGradientSunSpec
} from "@aura3d/engine";
import { createGradingLut, type GradingLut } from "@aura3d/engine/game";
import type { WorldId } from "../types.js";

export type { WorldId };

export const WORLD_IDS: readonly WorldId[] = [
  "meadow",
  "music-garden",
  "peekaboo-barn",
  "station",
  "learning-cloud",
  "home-nook",
  "moonlit-nursery",
  "starlight-cloud"
];

export interface WorldSkyGradientSpec {
  readonly style: "stylized";
  readonly zenith: AuraColor;
  readonly horizon: AuraColor;
  readonly ground: AuraColor;
  readonly mid?: AuraSkyGradientMidBand | readonly AuraSkyGradientMidBand[];
  readonly zenithBlend?: readonly [number, number];
  readonly groundBlend?: readonly [number, number];
  readonly horizonHeight?: number;
  readonly horizonSharpness?: number;
  readonly haze?: AuraSkyGradientHaze;
  readonly dither?: boolean;
  readonly sun?: AuraSkyGradientSunSpec;
}

export interface WorldHemisphereSpec {
  readonly skyColor: AuraColor;
  readonly groundColor: AuraColor;
  readonly intensity: number;
}

export interface WorldLook {
  readonly world: WorldId;
  /** Real Aura3D 5.7.2 look preset id. */
  readonly look: AuraLookId;
  readonly hdri: AuraHdriId;
  readonly overrides: AuraLookOverrides;
  /** Scene clear colour matched to the horizon / room plaster. */
  readonly background: string;
  readonly contactShadows: { readonly intensity: number; readonly length: number };
  readonly sky: WorldSkyGradientSpec | null;
  readonly hemisphere: WorldHemisphereSpec;
}

export type WorldLookSpec = WorldLook;

export interface WorldLookOptions {
  readonly reducedMotion?: boolean;
  readonly qualityTier?: "low" | "medium" | "high" | "ultra";
  readonly softwareRenderer?: boolean;
  readonly mobile?: boolean;
}

export type WorldLookNodeOptions = WorldLookOptions;

export interface MobileProbeWindow {
  readonly navigator?: {
    readonly userAgent?: string;
    readonly maxTouchPoints?: number;
  };
  readonly matchMedia?: (query: string) => { readonly matches: boolean } | null;
  readonly innerWidth?: number;
  readonly innerHeight?: number;
  readonly screen?: {
    readonly width?: number;
    readonly height?: number;
  };
}

/**
 * Deterministic handheld / mobile Safari & Android thermal profile detector.
 * Returns `false` in headless Node tests (`win` null/undefined) so desktop
 * art-direction audits remain deterministic.
 */
export function detectMobileThermalProfile(win?: MobileProbeWindow | null): boolean {
  if (!win) return false;
  const ua = win.navigator?.userAgent ?? "";
  const touchPoints = win.navigator?.maxTouchPoints ?? 0;
  if (/iPhone|iPod|Android/i.test(ua)) return true;
  if (/iPad|Macintosh/i.test(ua) && touchPoints > 1) return true;
  const coarsePointer = win.matchMedia?.("(pointer: coarse)")?.matches === true;
  if (coarsePointer && touchPoints > 0) {
    const sw = win.screen?.width || win.innerWidth || 9999;
    const sh = win.screen?.height || win.innerHeight || 9999;
    if (Math.min(sw, sh) <= 1024) return true;
  }
  return false;
}

/**
 * Fixed light-space shadow box pinned around the 3.65 m diorama island so
 * texel density and penumbra width stay rock-steady across `wide`, `medium`,
 * and `close` camera presets (zero shadow swimming or shimmer).
 */
export const DIORAMA_SHADOW_FIT = {
  center: [0, 0.9, -0.4] as const,
  extent: [6.8, 5.2] as const,
  depth: 20
} as const;

export const STORYBOOK_PCSS_SHADOW = {
  mapSize: 2048,
  cascades: 2,
  maxDistance: 26,
  filter: "pcss",
  softness: 2.2,
  bias: 0.0015,
  normalBias: 0.02,
  fit: DIORAMA_SHADOW_FIT
} as const;

/**
 * Handheld thermal shadow tier: single-cascade 1024x1024 PCF pinned to the
 * 3.65 m diorama stage with calibrated 5.7.0 texel softness (`1.6`).
 */
export const MOBILE_STORYBOOK_SHADOW = {
  mapSize: 1024,
  cascades: 1,
  maxDistance: 14,
  filter: "pcf",
  softness: 1.6,
  bias: 0.0016,
  normalBias: 0.02,
  fit: DIORAMA_SHADOW_FIT
} as const;

const SOFTWARE_GL_SHADOW = {
  mapSize: 512,
  cascades: 1,
  maxDistance: 24,
  filter: "pcf",
  softness: 1.2,
  bias: 0.002,
  normalBias: 0.02,
  fit: DIORAMA_SHADOW_FIT
} as const;

/** Gentle bedtime grading LUT intensity (scoped strictly to `moonlit-nursery` & `starlight-cloud`). */
export const BEDTIME_LUT_INTENSITY = 0.14;

let cachedBedtimeLut: GradingLut | null = null;
let cachedBedtimeCubeAsset: AuraAssetRef<"lut"> | null = null;

/** Deterministic 16^3 warm bedtime strip LUT from `@aura3d/engine/game` (`createGradingLut("cinema-warm", 16)`). */
export function getBedtimeGradingLut(): GradingLut {
  if (!cachedBedtimeLut) {
    cachedBedtimeLut = createGradingLut("cinema-warm", 16);
    cachedBedtimeLut.texture.wrapS = "clamp";
    cachedBedtimeLut.texture.wrapT = "clamp";
    cachedBedtimeLut.texture.minFilter = "linear";
    cachedBedtimeLut.texture.magFilter = "linear";
  }
  return cachedBedtimeLut;
}

function isUint8ArrayData(value: unknown): value is Uint8Array {
  return value instanceof Uint8Array;
}

function readTextureBytes(tex: unknown): Uint8Array | null {
  if (typeof tex !== "object" || tex === null) return null;
  if ("data" in tex && isUint8ArrayData(tex.data)) return tex.data;
  if ("texture" in tex && typeof tex.texture === "object" && tex.texture !== null && "data" in tex.texture) {
    return isUint8ArrayData(tex.texture.data) ? tex.texture.data : null;
  }
  return null;
}

/**
 * Serializes `createGradingLut("cinema-warm", 16)` into an inline `.cube` 3D LUT
 * asset for `effects.colorGrade({ lut, lutIntensity: 0.14 })` on bedtime worlds
 * (zero network requests; skipped in headless Node where `window` is absent).
 */
export function getBedtimeCubeLutAsset(): AuraAssetRef<"lut"> | undefined {
  if (typeof window === "undefined") return undefined;
  if (cachedBedtimeCubeAsset) return cachedBedtimeCubeAsset;
  const lut = getBedtimeGradingLut();
  const size = lut.size;
  const raw = readTextureBytes(lut.texture);
  const width = size * size;
  const lines: string[] = [
    'TITLE "Wonder World Bedtime Cinema Warm"',
    `LUT_3D_SIZE ${size}`,
    "DOMAIN_MIN 0.0 0.0 0.0",
    "DOMAIN_MAX 1.0 1.0 1.0"
  ];
  for (let b = 0; b < size; b += 1) {
    for (let g = 0; g < size; g += 1) {
      for (let r = 0; r < size; r += 1) {
        if (raw && raw.length >= width * size * 4) {
          const idx = (g * width + (b * size + r)) * 4;
          const cr = (raw[idx] ?? 0) / 255;
          const cg = (raw[idx + 1] ?? 0) / 255;
          const cb = (raw[idx + 2] ?? 0) / 255;
          lines.push(`${cr.toFixed(5)} ${cg.toFixed(5)} ${cb.toFixed(5)}`);
        } else {
          const nr = r / (size - 1);
          const ng = g / (size - 1);
          const nb = b / (size - 1);
          lines.push(`${nr.toFixed(5)} ${ng.toFixed(5)} ${nb.toFixed(5)}`);
        }
      }
    }
  }
  const url = `data:text/plain;charset=utf-8,${encodeURIComponent(lines.join("\n"))}`;
  cachedBedtimeCubeAsset = defineAuraAssets({
    bedtimeCinemaWarm: { type: "lut", format: "cube", url }
  }).bedtimeCinemaWarm;
  return cachedBedtimeCubeAsset;
}

export function isBedtimeWorld(world: WorldId): boolean {
  return world === "moonlit-nursery" || world === "starlight-cloud";
}

const BEDTIME_BLOOM = {
  intensity: 0.06,
  threshold: 1.85,
  knee: 0.3,
  clampLuminance: 2.8
} as const;

/**
 * `"product-studio"` post preset keeps ONLY ambient-occlusion — stripping
 * `"cinematic-film"`'s implicit depth-of-field, chromatic-aberration, film-grain,
 * and vignette so every character at every stage depth renders tack-sharp.
 */
const STORYBOOK_POST = "product-studio" as const;

/**
 * Eight storybook diorama looks: six crisp, neutral morning/daylight sets with
 * zero indoor haze and clean sky-blue daylight separation, plus two cozy warm
 * bedtime worlds (`moonlit-nursery`, `starlight-cloud`) where gentle amber warmth
 * is intentionally scoped to sleep/wind-down episodes.
 *
 * `effects.vignette` is omitted across every world.
 */
export const WORLD_LOOKS: Readonly<Record<WorldId, WorldLook>> = {
  meadow: {
    world: "meadow",
    look: "outdoor-day",
    hdri: "autumn_field_puresky",
    background: "#BCE2FA",
    overrides: {
      hdri: "autumn_field_puresky",
      sun: { azimuthDeg: 40, elevationDeg: 50 },
      exposureEv: -0.08,
      environmentIntensity: 0.88,
      environmentRotationDeg: 28,
      background: "#BCE2FA",
      key: {
        color: "#FFFCF5",
        intensity: 1.84,
        shadow: STORYBOOK_PCSS_SHADOW
      },
      rim: {
        color: "#E6F3FF",
        intensity: 0.42,
        azimuthDeg: 218
      },
      fog: {
        color: "#E4F3FC",
        near: 78,
        far: 260
      },
      grade: {
        contrast: 1.09,
        saturation: 1.18,
        temperature: 0
      },
      post: STORYBOOK_POST
    },
    contactShadows: { intensity: 0.56, length: 0.22 },
    sky: {
      style: "stylized",
      zenith: "#2F8FE8",
      mid: { color: "#6DC0FA", blend: [0.02, 0.2] },
      horizon: "#C8EAFF",
      ground: "#78BD65",
      zenithBlend: [0.16, 0.56],
      groundBlend: [0, 0.24],
      haze: { color: "#E4F4FF", intensity: 0.22, falloff: 10 },
      sun: {
        elevationDeg: 42,
        azimuthDeg: 40,
        color: "#FFF4D6",
        glow: [{ exponent: 18, intensity: 0.16 }],
        discIntensity: 0
      },
      dither: true
    },
    hemisphere: {
      skyColor: "#D0EBFF",
      groundColor: "#8CC472",
      intensity: 0.5
    }
  },
  "music-garden": {
    world: "music-garden",
    look: "outdoor-day",
    hdri: "autumn_field_puresky",
    background: "#B8E4FA",
    overrides: {
      hdri: "autumn_field_puresky",
      sun: { azimuthDeg: 52, elevationDeg: 50 },
      exposureEv: -0.08,
      environmentIntensity: 0.88,
      environmentRotationDeg: 40,
      background: "#B8E4FA",
      key: {
        color: "#FFFCF6",
        intensity: 1.82,
        shadow: STORYBOOK_PCSS_SHADOW
      },
      rim: {
        color: "#E4F4FF",
        intensity: 0.42,
        azimuthDeg: 232
      },
      fog: {
        color: "#E0F4FC",
        near: 78,
        far: 260
      },
      grade: {
        contrast: 1.1,
        saturation: 1.24,
        temperature: 0
      },
      post: STORYBOOK_POST
    },
    contactShadows: { intensity: 0.54, length: 0.22 },
    sky: {
      style: "stylized",
      zenith: "#2A92DF",
      mid: { color: "#68C4E8", blend: [0.02, 0.22] },
      horizon: "#CCF2F4",
      ground: "#72BE94",
      zenithBlend: [0.18, 0.58],
      groundBlend: [0, 0.24],
      haze: { color: "#DFF7F8", intensity: 0.2, falloff: 10 },
      sun: {
        elevationDeg: 44,
        azimuthDeg: 52,
        color: "#FFF5DA",
        glow: [{ exponent: 20, intensity: 0.15 }],
        discIntensity: 0
      },
      dither: true
    },
    hemisphere: {
      skyColor: "#CEEEFF",
      groundColor: "#8AD0AF",
      intensity: 0.5
    }
  },
  "peekaboo-barn": {
    world: "peekaboo-barn",
    look: "outdoor-day",
    hdri: "autumn_field_puresky",
    background: "#C2E4FA",
    overrides: {
      hdri: "autumn_field_puresky",
      sun: { azimuthDeg: -36, elevationDeg: 48 },
      exposureEv: -0.08,
      environmentIntensity: 0.88,
      environmentRotationDeg: 322,
      background: "#C2E4FA",
      key: {
        color: "#FFFDF6",
        intensity: 1.84,
        shadow: STORYBOOK_PCSS_SHADOW
      },
      rim: {
        color: "#E6F2FF",
        intensity: 0.42,
        azimuthDeg: 142
      },
      fog: {
        color: "#E4F2FC",
        near: 78,
        far: 260
      },
      grade: {
        contrast: 1.09,
        saturation: 1.18,
        temperature: 0
      },
      post: STORYBOOK_POST
    },
    contactShadows: { intensity: 0.58, length: 0.22 },
    sky: {
      style: "stylized",
      zenith: "#3694E8",
      mid: { color: "#78C2F5", blend: [0.02, 0.22] },
      horizon: "#D8EEFF",
      ground: "#92BC64",
      zenithBlend: [0.18, 0.56],
      groundBlend: [0, 0.24],
      haze: { color: "#EEF5EB", intensity: 0.22, falloff: 9.5 },
      sun: {
        elevationDeg: 40,
        azimuthDeg: -36,
        color: "#FFF0C8",
        glow: [{ exponent: 16, intensity: 0.18 }],
        discIntensity: 0
      },
      dither: true
    },
    hemisphere: {
      skyColor: "#D0EAFF",
      groundColor: "#A6BE72",
      intensity: 0.5
    }
  },
  station: {
    world: "station",
    look: "outdoor-day",
    hdri: "autumn_field_puresky",
    background: "#BCDFFA",
    overrides: {
      hdri: "autumn_field_puresky",
      sun: { azimuthDeg: 28, elevationDeg: 48 },
      exposureEv: -0.08,
      environmentIntensity: 0.88,
      environmentRotationDeg: 18,
      background: "#BCDFFA",
      key: {
        color: "#FFFCF5",
        intensity: 1.82,
        shadow: STORYBOOK_PCSS_SHADOW
      },
      rim: {
        color: "#E6F2FF",
        intensity: 0.42,
        azimuthDeg: 208
      },
      fog: {
        color: "#E2F1FC",
        near: 78,
        far: 260
      },
      grade: {
        contrast: 1.09,
        saturation: 1.18,
        temperature: 0
      },
      post: STORYBOOK_POST
    },
    contactShadows: { intensity: 0.58, length: 0.22 },
    sky: {
      style: "stylized",
      zenith: "#2D8AE0",
      mid: { color: "#6BB8EE", blend: [0.02, 0.22] },
      horizon: "#CFEAFF",
      ground: "#82AA74",
      zenithBlend: [0.18, 0.56],
      groundBlend: [0, 0.24],
      haze: { color: "#E4F2FC", intensity: 0.2, falloff: 10 },
      sun: {
        elevationDeg: 42,
        azimuthDeg: 28,
        color: "#FFF2D2",
        glow: [{ exponent: 18, intensity: 0.16 }],
        discIntensity: 0
      },
      dither: true
    },
    hemisphere: {
      skyColor: "#CEE9FF",
      groundColor: "#96B684",
      intensity: 0.5
    }
  },
  "learning-cloud": {
    world: "learning-cloud",
    look: "outdoor-day",
    hdri: "kloppenheim_02",
    background: "#9EC2FA",
    overrides: {
      hdri: "kloppenheim_02",
      sun: { azimuthDeg: 18, elevationDeg: 52 },
      exposureEv: -0.06,
      environmentIntensity: 0.86,
      environmentRotationDeg: 12,
      background: "#9EC2FA",
      key: {
        color: "#FFFAFE",
        intensity: 1.76,
        shadow: STORYBOOK_PCSS_SHADOW
      },
      rim: {
        color: "#EAF2FF",
        intensity: 0.44,
        azimuthDeg: 198
      },
      fog: {
        color: "#C4DCFE",
        near: 78,
        far: 260
      },
      grade: {
        contrast: 1.1,
        saturation: 1.32,
        temperature: 0
      },
      post: STORYBOOK_POST
    },
    contactShadows: { intensity: 0.54, length: 0.22 },
    sky: {
      style: "stylized",
      zenith: "#3678EE",
      mid: [
        { color: "#7AAFF9", blend: [0.01, 0.18] },
        { color: "#5692F4", blend: [0.16, 0.38] }
      ],
      horizon: "#D4E6FF",
      ground: "#89AEFA",
      zenithBlend: [0.3, 0.66],
      groundBlend: [0, 0.26],
      haze: { color: "#E9E8FF", intensity: 0.24, falloff: 9 },
      sun: {
        elevationDeg: 46,
        azimuthDeg: 18,
        color: "#FFF4E8",
        glow: [{ exponent: 18, intensity: 0.15 }],
        discIntensity: 0
      },
      dither: true
    },
    hemisphere: {
      skyColor: "#C2DBFF",
      groundColor: "#E8C6EC",
      intensity: 0.52
    }
  },
  "home-nook": {
    world: "home-nook",
    look: "interior-neutral",
    hdri: "studio_small_08",
    background: "#F7F3EC",
    overrides: {
      hdri: "studio_small_08",
      sun: { azimuthDeg: -28, elevationDeg: 46 },
      exposureEv: -0.04,
      environmentIntensity: 0.9,
      environmentRotationDeg: 14,
      background: "#F7F3EC",
      key: {
        color: "#FFFDF9",
        intensity: 1.76,
        shadow: STORYBOOK_PCSS_SHADOW
      },
      rim: {
        color: "#EEF6FF",
        intensity: 0.42,
        azimuthDeg: 152
      },
      fogDensityScale: 0,
      grade: {
        contrast: 1.08,
        saturation: 1.15,
        temperature: 0
      },
      post: STORYBOOK_POST
    },
    contactShadows: { intensity: 0.56, length: 0.22 },
    sky: null,
    hemisphere: {
      skyColor: "#F7FAFF",
      groundColor: "#EAE2D8",
      intensity: 0.54
    }
  },
  "moonlit-nursery": {
    world: "moonlit-nursery",
    look: "interior-warm",
    hdri: "warm_bar",
    background: "#261D30",
    overrides: {
      hdri: "warm_bar",
      sun: { azimuthDeg: -28, elevationDeg: 24 },
      exposureEv: -0.62,
      environmentIntensity: 0.6,
      environmentRotationDeg: 22,
      background: "#261D30",
      key: {
        color: "#FFD89E",
        intensity: 1.34,
        shadow: STORYBOOK_PCSS_SHADOW
      },
      rim: {
        color: "#F5C794",
        intensity: 0.4,
        azimuthDeg: 154
      },
      fogDensityScale: 0,
      grade: {
        contrast: 1.06,
        saturation: 1.08,
        temperature: 0.1
      },
      post: STORYBOOK_POST
    },
    contactShadows: { intensity: 0.58, length: 0.22 },
    sky: null,
    hemisphere: {
      skyColor: "#F5CFA8",
      groundColor: "#5A3D4C",
      intensity: 0.4
    }
  },
  "starlight-cloud": {
    world: "starlight-cloud",
    look: "golden-hour",
    hdri: "kloppenheim_02",
    background: "#241B38",
    overrides: {
      hdri: "kloppenheim_02",
      sun: { azimuthDeg: -24, elevationDeg: 18 },
      exposureEv: -0.58,
      environmentIntensity: 0.62,
      environmentRotationDeg: 315,
      background: "#241B38",
      key: {
        color: "#FFE0A8",
        intensity: 1.38,
        shadow: STORYBOOK_PCSS_SHADOW
      },
      rim: {
        color: "#F6C89F",
        intensity: 0.44,
        azimuthDeg: 162
      },
      fog: {
        color: "#2B2042",
        near: 78,
        far: 260
      },
      grade: {
        contrast: 1.06,
        saturation: 1.12,
        temperature: 0.08
      },
      post: STORYBOOK_POST
    },
    contactShadows: { intensity: 0.56, length: 0.22 },
    sky: {
      style: "stylized",
      zenith: "#16102C",
      mid: { color: "#2D214A", blend: [0.02, 0.26] },
      horizon: "#4C3766",
      ground: "#22183A",
      zenithBlend: [0.22, 0.62],
      groundBlend: [0, 0.24],
      haze: { color: "#5E4373", intensity: 0.18, falloff: 10 },
      sun: {
        elevationDeg: 18,
        azimuthDeg: -24,
        color: "#FFE2B0",
        glow: [{ exponent: 24, intensity: 0.14 }],
        discIntensity: 0
      },
      dither: true
    },
    hemisphere: {
      skyColor: "#E8C8AE",
      groundColor: "#563D64",
      intensity: 0.42
    }
  }
};

export function worldLook(world: WorldId): WorldLook {
  return WORLD_LOOKS[world];
}

export function lookAppOptions(
  world: WorldId = "meadow",
  options: { readonly mobile?: boolean; readonly softwareRenderer?: boolean } = {}
): Pick<AuraCreateAppOptions, "pixelRatio" | "renderer"> {
  if (options.softwareRenderer === true) {
    const dpr =
      typeof globalThis.devicePixelRatio === "number" && globalThis.devicePixelRatio > 0
        ? globalThis.devicePixelRatio
        : 1;
    return {
      renderer: { qualityProfile: "production" },
      pixelRatio: Math.min(dpr, 1)
    };
  }
  if (options.mobile === true) {
    const dpr =
      typeof globalThis.devicePixelRatio === "number" && globalThis.devicePixelRatio > 0
        ? globalThis.devicePixelRatio
        : 1;
    return {
      renderer: { qualityProfile: "production" },
      pixelRatio: Math.min(dpr, 1.5)
    };
  }
  return looks.appOptions(WORLD_LOOKS[world].look);
}

function buildStorybookSkyNode(
  world: WorldId,
  skySpec: WorldSkyGradientSpec
): AuraNodeBuilder<AuraSceneNode> {
  return sky.gradient({
    name: `${world} stylized sky`,
    style: skySpec.style,
    zenith: skySpec.zenith,
    horizon: skySpec.horizon,
    ground: skySpec.ground,
    ...(skySpec.mid !== undefined ? { mid: skySpec.mid } : {}),
    ...(skySpec.zenithBlend !== undefined ? { zenithBlend: skySpec.zenithBlend } : {}),
    ...(skySpec.groundBlend !== undefined ? { groundBlend: skySpec.groundBlend } : {}),
    ...(skySpec.horizonHeight !== undefined ? { horizonHeight: skySpec.horizonHeight } : {}),
    ...(skySpec.horizonSharpness !== undefined ? { horizonSharpness: skySpec.horizonSharpness } : {}),
    ...(skySpec.haze !== undefined ? { haze: skySpec.haze } : {}),
    ...(skySpec.sun !== undefined ? { sun: skySpec.sun } : {}),
    dither: skySpec.dither ?? true,
    captureEnvironment: false,
    affectsFog: false
  });
}

function shouldKeepLookChild(child: AuraSceneNode, stripOutputPreset: boolean): boolean {
  if (child.kind === "effect" && (child.effect === "bloom" || child.effect === "ambient-occlusion")) {
    return false;
  }
  if (stripOutputPreset && child.kind === "group" && child.name === "look output preset") {
    return false;
  }
  return true;
}

/**
 * Scene nodes emitted for a world's look:
 * - Desktop (`!mobile && !softwareRenderer`): HDRI IBL, stage-pinned 2048 PCSS key shadow
 *   (`softness: 2.2`, `fit: DIORAMA_SHADOW_FIT`), neutral sky rim, far-only linear fog
 *   (zero indoor fog), GPU stylized `sky.gradient`, hemisphere bounce, single clean AO node,
 *   contact shadows, and bedtime-only soft bloom + gentle `cinema-warm` grading LUT (`0.14`).
 * - Mobile (`mobile === true`): HDRI IBL, stage-pinned 1024 PCF shadow (`softness: 1.6`),
 *   GPU stylized `sky.gradient`, hemisphere bounce, and single-pass Khronos Neutral tonemap/grade —
 *   skipping 6-pass float GTAO, 4th-geometry-pass contact shadows, and multi-mip bloom.
 */
export function worldLookNodes(
  world: WorldId,
  options: WorldLookNodeOptions = {}
): readonly AuraNodeBuilder<AuraSceneNode>[] {
  const spec = WORLD_LOOKS[world];
  const isMobile = options.mobile === true;
  const isSoftware = options.softwareRenderer === true;
  const skipHeavyPost = isMobile || isSoftware;
  const shadowSpec = isSoftware
    ? SOFTWARE_GL_SHADOW
    : isMobile
      ? MOBILE_STORYBOOK_SHADOW
      : STORYBOOK_PCSS_SHADOW;

  const overrides: AuraLookOverrides = spec.overrides.key
    ? {
        ...spec.overrides,
        key: { ...spec.overrides.key, shadow: shadowSpec }
      }
    : spec.overrides;

  const rawLookGroup = looks.preset(spec.look, overrides).toJSON();
  const filteredChildren = rawLookGroup.children.filter((child) =>
    shouldKeepLookChild(child, skipHeavyPost)
  );
  const lookGroup = groups.create(
    rawLookGroup.name ?? `aura-look:${spec.look}`,
    filteredChildren
  );

  const nodes: AuraNodeBuilder<AuraSceneNode>[] = [
    lookGroup,
    lights.hemisphere({
      name: `${world} bounce fill`,
      skyColor: spec.hemisphere.skyColor,
      groundColor: spec.hemisphere.groundColor,
      intensity: spec.hemisphere.intensity
    })
  ];

  if (!isSoftware && spec.sky !== null) {
    nodes.push(buildStorybookSkyNode(world, spec.sky));
  }

  if (!skipHeavyPost) {
    nodes.push(
      effects.ambientOcclusion({
        name: `${world} clay ambient occlusion`,
        radius: 0.36,
        intensity: 0.48,
        falloff: 0.45,
        multiBounce: false
      }),
      effects.contactShadows({
        length: spec.contactShadows.length,
        thickness: 0.05,
        steps: options.qualityTier === "medium" || options.qualityTier === "low" ? 8 : 12,
        intensity: spec.contactShadows.intensity,
        lights: "sun"
      })
    );
    if (isBedtimeWorld(world)) {
      nodes.push(
        effects.bloom({
          name: `${world} bedtime bloom`,
          ...BEDTIME_BLOOM
        })
      );
      const bedtimeLut = getBedtimeCubeLutAsset();
      if (bedtimeLut) {
        nodes.push(
          effects.colorGrade({
            name: `${world} bedtime cinema-warm lut`,
            lut: bedtimeLut,
            lutIntensity: BEDTIME_LUT_INTENSITY
          })
        );
      }
    }
  }

  return nodes;
}

/** The HDRI file (`<name>.hdr`, served from `/hdri/`) a world's look loads, or null for a look without one. */
export function lookHdriFile(world: WorldId): string | null {
  const spec = WORLD_LOOKS[world];
  if (typeof spec.overrides.hdri === "string") {
    return `${spec.overrides.hdri}_1k.hdr`;
  }
  const hdri = looks.describe(spec.look).v0.hdri;
  return hdri === null ? null : `${hdri}.hdr`;
}

/** True when the world's look brings image-based light (an HDRI or a procedural environment fill). */
export function lookHasEnvironment(world: WorldId): boolean {
  const spec = WORLD_LOOKS[world];
  if (spec.overrides.hdri !== undefined) return true;
  const v0 = looks.describe(spec.look).v0;
  return v0.hdri !== null || v0.fill !== undefined;
}

/** Every HDRI file the worlds load; the app serves them at `/hdri/<file>`. */
export const LOOK_HDRI_FILES: readonly string[] = [
  ...new Set(WORLD_IDS.map(lookHdriFile).filter((file): file is string => file !== null))
].sort();
