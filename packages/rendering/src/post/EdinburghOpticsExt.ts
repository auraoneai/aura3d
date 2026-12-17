/**
 * Aura3D 6.4.0 — Edinburgh Optics Extension & `sunfall-cinema` Depth-Aware
 * Polarized Daylight Film Print Grade:
 *
 * - Dual-HDRI camera/IBL sky split (independent camera backdrop vs diffuse/specular IBL)
 * - 11 Edinburgh rain-clearing presets (`after-rain-white`, `after-rain-haar`,
 *   `after-rain-silver`, `after-rain-firth`, `after-rain-gilt`, `after-rain-loch`,
 *   `after-rain-calton`, `after-rain-slate`, `after-rain-amber`, `after-rain-squall`,
 *   `after-rain-dusk`)
 * - `sunfall-cinema`: depth-aware polarized daylight film print grade separating
 *   zenith sky cobalt polarization, far-valley cool teal aerial depth, warm sunlit
 *   foliage/metals, chroma-preserving log2-sigmoid shoulder & split-tone shadows
 * - 180° foreground-discontinuity-safe shutter blur (depth-aware velocity blur)
 * - Convex-edge `material.chippedPaint` (curvature-driven paint chips over primer & metal)
 *
 * All shaders are dual GLSL ES 3.00 + WebGPU WGSL with zero top-level side effects,
 * zero stubs, and zero Three.js.
 */

export type EdinburghAfterRainPresetId =
  | "after-rain-white"
  | "after-rain-haar"
  | "after-rain-silver"
  | "after-rain-firth"
  | "after-rain-gilt"
  | "after-rain-loch"
  | "after-rain-calton"
  | "after-rain-slate"
  | "after-rain-amber"
  | "after-rain-squall"
  | "after-rain-dusk";

export type EdinburghOpticsPresetId = EdinburghAfterRainPresetId | "sunfall-cinema";

export interface DualHdriSkySplitConfig {
  /** Exposure EV offset for the camera-visible sky plate (dramatic clouds / zenith contrast). */
  readonly cameraSkyExposureEv: number;
  /** Exposure EV offset for diffuse & specular IBL lighting probe. */
  readonly iblExposureEv: number;
  /** Sky azimuth rotation in degrees shared or split between camera plate and IBL. */
  readonly skyRotationDeg: number;
  /** Horizon desaturation amount in `[0, 1]` on IBL to avoid tinted specular wash. */
  readonly iblHorizonDesaturation: number;
  /** Blend between camera sky and IBL tint on grazing wet reflections in `[0, 1]`. */
  readonly splitReflectionBalance: number;
}

export interface EdinburghOpticsGradeParams {
  /** Zenith sky cobalt polarizer strength in `[0, 1]`. */
  readonly zenithCobaltPolarization: number;
  /** Far-valley cool teal aerial perspective strength in `[0, 1]`. */
  readonly farValleyTealStrength: number;
  /** Linear depth (meters) where far-valley aerial depth reaches 50% mix. */
  readonly aerialDepthMeters: number;
  /** Warm sunlit foliage & metallic highlight separation boost in `[0, 1]`. */
  readonly warmSunlitBoost: number;
  /** Chroma-preserving log2-sigmoid highlight shoulder knee. */
  readonly shoulderKnee: number;
  /** Log2-sigmoid contrast slope. */
  readonly sigmoidContrast: number;
  /** Cool split-tone shadow tint RGB offset. */
  readonly shadowSplitTint: readonly [number, number, number];
  /** Warm highlight print tint RGB multiplier. */
  readonly highlightPrintTint: readonly [number, number, number];
  /** Far-valley cool air RGB color. */
  readonly farAirColor: readonly [number, number, number];
  /** Polarized zenith cobalt RGB target. */
  readonly zenithCobaltColor: readonly [number, number, number];
  /** Global saturation multiplier. */
  readonly saturation: number;
}

export interface EdinburghOpticsPresetDescriptor {
  readonly id: EdinburghOpticsPresetId;
  readonly label: string;
  readonly category: "rain-clearing" | "polarized-daylight-cinema";
  readonly skySplit: DualHdriSkySplitConfig;
  readonly grade: EdinburghOpticsGradeParams;
  readonly sunDirection: readonly [number, number, number];
  readonly keyColor: readonly [number, number, number];
  readonly keyIntensity: number;
  readonly fogColor: readonly [number, number, number];
  readonly fogDensity: number;
}

export interface EdinburghOpticsPassOptions {
  /** Override zenith polarization strength in `[0, 1]`. */
  readonly polarization?: number;
  /** Override aerial depth distance in meters (`> 0`). */
  readonly aerialDepthMeters?: number;
  /** Override warm sunlit foliage/metals boost in `[0, 1]`. */
  readonly warmSunlitBoost?: number;
  /** Override dual-HDRI split exposure balance. */
  readonly skySplit?: Partial<DualHdriSkySplitConfig>;
}

export interface EdinburghOpticsPassDescriptor {
  readonly id: "edinburgh-optics-grade";
  readonly preset: EdinburghOpticsPresetId;
  readonly order: "after-tonemap" | "before-tonemap";
  readonly inputs: readonly ["color", "depth"];
  readonly glsl: string;
  readonly fragmentBodyGlsl: string;
  readonly wgsl: string;
  readonly uniforms: Readonly<Record<string, readonly number[]>>;
  readonly descriptor: EdinburghOpticsPresetDescriptor;
}

export interface ShutterBlurOptions {
  /** Rotary shutter angle in degrees in `(0, 360]` (default 180 = classic cinema 180° shutter). */
  readonly shutterAngleDeg?: number;
  /** Number of symmetric blur taps along motion vector in `[4, 16]` (default 8). */
  readonly samples?: number;
  /** Depth-discontinuity tolerance controlling foreground silhouette protection (default 0.04, `> 0`). */
  readonly depthThreshold?: number;
  /** Maximum motion blur radius in pixels (default 24, `> 0`). */
  readonly maxBlurPixels?: number;
}

export interface ShutterBlurPassDescriptor {
  readonly id: "shutter-blur-180";
  readonly order: "before-tonemap";
  readonly inputs: readonly ["color", "depth", "velocity"];
  readonly glsl: string;
  readonly fragmentBodyGlsl: string;
  readonly wgsl: string;
  readonly uniforms: Readonly<Record<string, readonly number[]>>;
  readonly shutterAngleDeg: number;
  readonly samples: number;
}

export interface ChippedPaintOptions {
  /** Outer topcoat lacquer linear RGB (default `[0.18, 0.34, 0.28]`). */
  readonly baseColor?: readonly [number, number, number];
  /** Undercoat primer ring linear RGB (default `[0.58, 0.56, 0.52]`). */
  readonly primerColor?: readonly [number, number, number];
  /** Exposed bare substrate metal linear RGB (default `[0.66, 0.68, 0.72]`). */
  readonly metalColor?: readonly [number, number, number];
  /** Overall convex-edge paint chipping intensity in `[0, 1]` (default 0.55). */
  readonly chipAmount?: number;
  /** General surface scuff / weathering amount in `[0, 1]` (default 0.35). */
  readonly wear?: number;
  /** Edge curvature sharpness gain in `[0.5, 8]` (default 2.4). */
  readonly edgeSharpness?: number;
  /** Topcoat roughness in `[0.04, 1]` (default 0.28). */
  readonly coatRoughness?: number;
  /** Bare metal roughness in `[0.04, 1]` (default 0.32). */
  readonly metalRoughness?: number;
}

export type OpticsUniformType = "f32" | "i32" | "u32" | "bool" | "vec2" | "vec3" | "vec4";

export interface OpticsUniformSpec {
  readonly type: OpticsUniformType;
  readonly value: number | boolean | readonly number[];
}

export interface ChippedPaintShaderSpec {
  readonly id: "material-chipped-paint";
  readonly glsl: { readonly vertex: string; readonly fragment: string };
  readonly standaloneGlsl: { readonly vertex: string; readonly fragment: string };
  readonly wgsl: { readonly vertex: string; readonly fragment: string };
  readonly uniforms: Readonly<Record<string, OpticsUniformSpec>>;
  readonly metadata: Readonly<Record<string, unknown>>;
}

function makePreset(
  id: EdinburghOpticsPresetId,
  label: string,
  category: "rain-clearing" | "polarized-daylight-cinema",
  skySplit: DualHdriSkySplitConfig,
  grade: EdinburghOpticsGradeParams,
  sunDirection: readonly [number, number, number],
  keyColor: readonly [number, number, number],
  keyIntensity: number,
  fogColor: readonly [number, number, number],
  fogDensity: number
): EdinburghOpticsPresetDescriptor {
  return Object.freeze({
    id,
    label,
    category,
    skySplit: Object.freeze(skySplit),
    grade: Object.freeze(grade),
    sunDirection: Object.freeze(sunDirection),
    keyColor: Object.freeze(keyColor),
    keyIntensity,
    fogColor: Object.freeze(fogColor),
    fogDensity
  });
}

export const EDINBURGH_OPTICS_PRESETS: Readonly<Record<EdinburghOpticsPresetId, EdinburghOpticsPresetDescriptor>> =
  Object.freeze({
    "after-rain-white": makePreset(
      "after-rain-white",
      "After-Rain White Break",
      "rain-clearing",
      { cameraSkyExposureEv: -0.15, iblExposureEv: 0.35, skyRotationDeg: 18, iblHorizonDesaturation: 0.28, splitReflectionBalance: 0.65 },
      {
        zenithCobaltPolarization: 0.16,
        farValleyTealStrength: 0.20,
        aerialDepthMeters: 160,
        warmSunlitBoost: 0.18,
        shoulderKnee: 0.72,
        sigmoidContrast: 1.08,
        shadowSplitTint: [-0.012, 0.004, 0.016],
        highlightPrintTint: [1.01, 1.01, 1.00],
        farAirColor: [0.64, 0.71, 0.78],
        zenithCobaltColor: [0.22, 0.42, 0.74],
        saturation: 0.96
      },
      [0.42, 0.74, 0.52],
      [0.98, 0.99, 1.0],
      2.35,
      [0.72, 0.77, 0.82],
      0.0038
    ),
    "after-rain-haar": makePreset(
      "after-rain-haar",
      "After-Rain North Sea Haar",
      "rain-clearing",
      { cameraSkyExposureEv: -0.25, iblExposureEv: 0.28, skyRotationDeg: 45, iblHorizonDesaturation: 0.48, splitReflectionBalance: 0.55 },
      {
        zenithCobaltPolarization: 0.12,
        farValleyTealStrength: 0.36,
        aerialDepthMeters: 90,
        warmSunlitBoost: 0.10,
        shoulderKnee: 0.74,
        sigmoidContrast: 1.04,
        shadowSplitTint: [-0.016, 0.009, 0.018],
        highlightPrintTint: [0.99, 1.01, 1.02],
        farAirColor: [0.58, 0.67, 0.70],
        zenithCobaltColor: [0.24, 0.40, 0.58],
        saturation: 0.86
      },
      [0.34, 0.62, 0.71],
      [0.88, 0.93, 0.96],
      1.85,
      [0.64, 0.71, 0.74],
      0.0072
    ),
    "after-rain-silver": makePreset(
      "after-rain-silver",
      "After-Rain Silver Cobble",
      "rain-clearing",
      { cameraSkyExposureEv: -0.10, iblExposureEv: 0.42, skyRotationDeg: 72, iblHorizonDesaturation: 0.35, splitReflectionBalance: 0.72 },
      {
        zenithCobaltPolarization: 0.22,
        farValleyTealStrength: 0.24,
        aerialDepthMeters: 145,
        warmSunlitBoost: 0.14,
        shoulderKnee: 0.70,
        sigmoidContrast: 1.14,
        shadowSplitTint: [-0.015, 0.005, 0.020],
        highlightPrintTint: [1.02, 1.02, 1.03],
        farAirColor: [0.54, 0.63, 0.74],
        zenithCobaltColor: [0.18, 0.38, 0.72],
        saturation: 0.90
      },
      [0.52, 0.68, 0.51],
      [0.95, 0.97, 1.0],
      2.45,
      [0.60, 0.67, 0.74],
      0.0042
    ),
    "after-rain-firth": makePreset(
      "after-rain-firth",
      "After-Rain Firth Horizon",
      "rain-clearing",
      { cameraSkyExposureEv: -0.18, iblExposureEv: 0.38, skyRotationDeg: 110, iblHorizonDesaturation: 0.26, splitReflectionBalance: 0.68 },
      {
        zenithCobaltPolarization: 0.34,
        farValleyTealStrength: 0.32,
        aerialDepthMeters: 130,
        warmSunlitBoost: 0.22,
        shoulderKnee: 0.69,
        sigmoidContrast: 1.15,
        shadowSplitTint: [-0.020, 0.008, 0.024],
        highlightPrintTint: [1.02, 1.01, 0.98],
        farAirColor: [0.38, 0.59, 0.70],
        zenithCobaltColor: [0.11, 0.33, 0.76],
        saturation: 0.98
      },
      [0.62, 0.54, 0.57],
      [1.0, 0.96, 0.90],
      2.55,
      [0.48, 0.62, 0.71],
      0.0045
    ),
    "after-rain-gilt": makePreset(
      "after-rain-gilt",
      "After-Rain Gilt Sandstone",
      "rain-clearing",
      { cameraSkyExposureEv: -0.22, iblExposureEv: 0.30, skyRotationDeg: 150, iblHorizonDesaturation: 0.22, splitReflectionBalance: 0.62 },
      {
        zenithCobaltPolarization: 0.26,
        farValleyTealStrength: 0.26,
        aerialDepthMeters: 155,
        warmSunlitBoost: 0.44,
        shoulderKnee: 0.67,
        sigmoidContrast: 1.16,
        shadowSplitTint: [-0.018, 0.006, 0.024],
        highlightPrintTint: [1.07, 1.01, 0.91],
        farAirColor: [0.46, 0.58, 0.68],
        zenithCobaltColor: [0.14, 0.34, 0.72],
        saturation: 1.04
      },
      [0.78, 0.34, 0.52],
      [1.0, 0.86, 0.68],
      2.85,
      [0.58, 0.62, 0.68],
      0.0036
    ),
    "after-rain-loch": makePreset(
      "after-rain-loch",
      "After-Rain Highland Loch",
      "rain-clearing",
      { cameraSkyExposureEv: -0.28, iblExposureEv: 0.25, skyRotationDeg: 195, iblHorizonDesaturation: 0.30, splitReflectionBalance: 0.74 },
      {
        zenithCobaltPolarization: 0.30,
        farValleyTealStrength: 0.40,
        aerialDepthMeters: 120,
        warmSunlitBoost: 0.24,
        shoulderKnee: 0.70,
        sigmoidContrast: 1.14,
        shadowSplitTint: [-0.022, 0.012, 0.022],
        highlightPrintTint: [1.00, 1.02, 0.97],
        farAirColor: [0.30, 0.52, 0.58],
        zenithCobaltColor: [0.12, 0.30, 0.64],
        saturation: 0.96
      },
      [0.48, 0.58, 0.66],
      [0.94, 0.97, 0.95],
      2.20,
      [0.40, 0.54, 0.59],
      0.0052
    ),
    "after-rain-calton": makePreset(
      "after-rain-calton",
      "After-Rain Calton Hill",
      "rain-clearing",
      { cameraSkyExposureEv: -0.20, iblExposureEv: 0.34, skyRotationDeg: 225, iblHorizonDesaturation: 0.25, splitReflectionBalance: 0.66 },
      {
        zenithCobaltPolarization: 0.24,
        farValleyTealStrength: 0.28,
        aerialDepthMeters: 140,
        warmSunlitBoost: 0.32,
        shoulderKnee: 0.70,
        sigmoidContrast: 1.13,
        shadowSplitTint: [-0.018, 0.008, 0.024],
        highlightPrintTint: [1.03, 1.01, 0.96],
        farAirColor: [0.46, 0.58, 0.69],
        zenithCobaltColor: [0.15, 0.36, 0.74],
        saturation: 0.97
      },
      [0.64, 0.46, 0.61],
      [1.0, 0.92, 0.80],
      2.60,
      [0.54, 0.61, 0.68],
      0.0040
    ),
    "after-rain-slate": makePreset(
      "after-rain-slate",
      "After-Rain Slate Roofs",
      "rain-clearing",
      { cameraSkyExposureEv: -0.32, iblExposureEv: 0.22, skyRotationDeg: 255, iblHorizonDesaturation: 0.42, splitReflectionBalance: 0.60 },
      {
        zenithCobaltPolarization: 0.18,
        farValleyTealStrength: 0.28,
        aerialDepthMeters: 135,
        warmSunlitBoost: 0.12,
        shoulderKnee: 0.73,
        sigmoidContrast: 1.16,
        shadowSplitTint: [-0.018, 0.006, 0.022],
        highlightPrintTint: [0.98, 1.00, 1.02],
        farAirColor: [0.44, 0.52, 0.62],
        zenithCobaltColor: [0.16, 0.28, 0.52],
        saturation: 0.84
      },
      [0.36, 0.68, 0.64],
      [0.86, 0.91, 0.97],
      1.95,
      [0.48, 0.55, 0.63],
      0.0050
    ),
    "after-rain-amber": makePreset(
      "after-rain-amber",
      "After-Rain Low Amber",
      "rain-clearing",
      { cameraSkyExposureEv: -0.24, iblExposureEv: 0.26, skyRotationDeg: 285, iblHorizonDesaturation: 0.20, splitReflectionBalance: 0.64 },
      {
        zenithCobaltPolarization: 0.20,
        farValleyTealStrength: 0.24,
        aerialDepthMeters: 165,
        warmSunlitBoost: 0.48,
        shoulderKnee: 0.66,
        sigmoidContrast: 1.17,
        shadowSplitTint: [-0.020, 0.004, 0.028],
        highlightPrintTint: [1.09, 1.00, 0.88],
        farAirColor: [0.44, 0.55, 0.66],
        zenithCobaltColor: [0.14, 0.28, 0.66],
        saturation: 1.06
      },
      [0.84, 0.26, 0.47],
      [1.0, 0.80, 0.58],
      2.75,
      [0.54, 0.58, 0.65],
      0.0038
    ),
    "after-rain-squall": makePreset(
      "after-rain-squall",
      "After-Rain Passing Squall",
      "rain-clearing",
      { cameraSkyExposureEv: -0.40, iblExposureEv: 0.18, skyRotationDeg: 315, iblHorizonDesaturation: 0.46, splitReflectionBalance: 0.58 },
      {
        zenithCobaltPolarization: 0.24,
        farValleyTealStrength: 0.34,
        aerialDepthMeters: 105,
        warmSunlitBoost: 0.16,
        shoulderKnee: 0.72,
        sigmoidContrast: 1.20,
        shadowSplitTint: [-0.022, 0.007, 0.026],
        highlightPrintTint: [0.99, 1.00, 1.03],
        farAirColor: [0.36, 0.48, 0.58],
        zenithCobaltColor: [0.12, 0.26, 0.54],
        saturation: 0.88
      },
      [0.44, 0.56, 0.70],
      [0.84, 0.90, 0.98],
      1.90,
      [0.42, 0.50, 0.58],
      0.0064
    ),
    "after-rain-dusk": makePreset(
      "after-rain-dusk",
      "After-Rain Blue-Hour Dusk",
      "rain-clearing",
      { cameraSkyExposureEv: -0.45, iblExposureEv: 0.15, skyRotationDeg: 340, iblHorizonDesaturation: 0.32, splitReflectionBalance: 0.70 },
      {
        zenithCobaltPolarization: 0.38,
        farValleyTealStrength: 0.35,
        aerialDepthMeters: 125,
        warmSunlitBoost: 0.28,
        shoulderKnee: 0.68,
        sigmoidContrast: 1.18,
        shadowSplitTint: [-0.024, 0.006, 0.034],
        highlightPrintTint: [1.06, 0.96, 0.89],
        farAirColor: [0.24, 0.38, 0.56],
        zenithCobaltColor: [0.08, 0.20, 0.58],
        saturation: 1.02
      },
      [0.86, 0.18, 0.48],
      [0.98, 0.74, 0.56],
      1.75,
      [0.26, 0.36, 0.50],
      0.0055
    ),
    "sunfall-cinema": makePreset(
      "sunfall-cinema",
      "Sunfall Polarized Daylight Cinema Print",
      "polarized-daylight-cinema",
      {
        cameraSkyExposureEv: -0.35,
        iblExposureEv: 0.40,
        skyRotationDeg: 32,
        iblHorizonDesaturation: 0.18,
        splitReflectionBalance: 0.76
      },
      {
        // Depth-aware polarized daylight film print grade:
        // 1) Zenith sky cobalt polarization
        // 2) Far-valley cool teal aerial depth
        // 3) Warm sunlit foliage/metals separation
        // 4) Chroma-preserving log2-sigmoid shoulder & cool split-tone shadows
        zenithCobaltPolarization: 0.58,
        farValleyTealStrength: 0.46,
        aerialDepthMeters: 110,
        warmSunlitBoost: 0.52,
        shoulderKnee: 0.68,
        sigmoidContrast: 1.18,
        shadowSplitTint: [-0.020, 0.011, 0.026],
        highlightPrintTint: [1.065, 1.015, 0.925],
        farAirColor: [0.24, 0.56, 0.66],
        zenithCobaltColor: [0.06, 0.28, 0.78],
        saturation: 1.08
      },
      [0.68, 0.52, 0.52],
      [1.0, 0.94, 0.82],
      3.1,
      [0.34, 0.58, 0.68],
      0.0032
    )
  });

export const EDINBURGH_AFTER_RAIN_PRESET_IDS: readonly EdinburghAfterRainPresetId[] = Object.freeze([
  "after-rain-white",
  "after-rain-haar",
  "after-rain-silver",
  "after-rain-firth",
  "after-rain-gilt",
  "after-rain-loch",
  "after-rain-calton",
  "after-rain-slate",
  "after-rain-amber",
  "after-rain-squall",
  "after-rain-dusk"
]);

const VALID_PRESET_IDS = new Set<string>(Object.keys(EDINBURGH_OPTICS_PRESETS));

function assertFinite(v: number, name: string): number {
  if (typeof v !== "number" || !Number.isFinite(v)) {
    throw new RangeError(`${name} must be a finite number.`);
  }
  return v;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Chroma-preserving log2-sigmoid film print curve (prevents hue skewing under
 * bright sunlit highlights by applying the sigmoid to luminance and scaling RGB
 * with controlled high-end desaturation).
 */
function chromaPreservingLog2Sigmoid(
  r: number,
  g: number,
  b: number,
  knee: number,
  contrast: number
): [number, number, number] {
  const cr = Math.max(0, r);
  const cg = Math.max(0, g);
  const cb = Math.max(0, b);
  const luma = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
  if (luma <= 1e-6) return [0, 0, 0];

  // Log2-domain sigmoid pivoted around 18% middle grey
  const logL = Math.log2(luma / 0.18 + 1e-5);
  const sig = 1 / (1 + Math.exp(-logL * contrast * 0.92));
  const targetL = luma <= knee
    ? luma * (1 - 0.15) + sig * 0.15
    : knee + (1 - knee) * ((sig - 0.5) * 1.65 / (1 + Math.abs(sig - 0.5) * 0.65) + 0.5) * 0.65;
  const clampedL = clamp(targetL, 0, 1);
  const ratio = clampedL / luma;
  // Gently roll off extreme highlight chroma while preserving midtone/foliage richness
  const hiDesat = smoothstep(0.75, 1.8, luma) * 0.28;
  const outR = (cr * ratio) * (1 - hiDesat) + clampedL * hiDesat;
  const outG = (cg * ratio) * (1 - hiDesat) + clampedL * hiDesat;
  const outB = (cb * ratio) * (1 - hiDesat) + clampedL * hiDesat;
  return [clamp(outR, 0, 1), clamp(outG, 0, 1), clamp(outB, 0, 1)];
}

/**
 * CPU reference evaluator for `sunfall-cinema` and all Edinburgh rain-clearing
 * presets, matching the dual GLSL ES 3.00 / WGSL shader math.
 *
 * @param rgb Linear HDR scene color `[r, g, b]`.
 * @param presetId Preset id (default `"sunfall-cinema"`).
 * @param linearDepthMeters Linear view depth in meters (`>= 1e4` indicates sky).
 * @param screenY Normalized screen vertical coordinate (`0` = bottom, `1` = zenith top).
 */
export function evaluateEdinburghPresetGrade(
  rgb: readonly [number, number, number],
  presetId: EdinburghOpticsPresetId = "sunfall-cinema",
  linearDepthMeters = 25,
  screenY = 0.5
): [number, number, number] {
  if (!VALID_PRESET_IDS.has(presetId)) {
    throw new RangeError(`evaluateEdinburghPresetGrade: unknown preset "${String(presetId)}".`);
  }
  assertFinite(rgb[0], "rgb[0]");
  assertFinite(rgb[1], "rgb[1]");
  assertFinite(rgb[2], "rgb[2]");
  assertFinite(linearDepthMeters, "linearDepthMeters");
  assertFinite(screenY, "screenY");

  const g = EDINBURGH_OPTICS_PRESETS[presetId].grade;
  let r = Math.max(0, rgb[0]);
  let gr = Math.max(0, rgb[1]);
  let b = Math.max(0, rgb[2]);

  // 1. Sky zenith cobalt polarization (stronger on upper-hemisphere sky pixels)
  const isSky = smoothstep(500, 1500, linearDepthMeters);
  const zenithWeight = smoothstep(0.35, 0.98, clamp(screenY, 0, 1)) * isSky * g.zenithCobaltPolarization;
  const blueDominance = clamp((b - Math.min(r, gr)) * 1.4 + 0.35, 0, 1);
  const polarW = zenithWeight * blueDominance;
  r = r * (1 - polarW) + (r * 0.45 + g.zenithCobaltColor[0] * 0.55) * polarW;
  gr = gr * (1 - polarW) + (gr * 0.65 + g.zenithCobaltColor[1] * 0.35) * polarW;
  b = b * (1 - polarW) + Math.max(b, g.zenithCobaltColor[2]) * polarW;

  // 2. Far-valley cool teal aerial perspective (non-sky distant geometry)
  const depthFactor = (1 - Math.exp(-Math.max(0, linearDepthMeters) / Math.max(1, g.aerialDepthMeters))) * (1 - isSky);
  const airW = clamp(depthFactor * g.farValleyTealStrength, 0, 0.85);
  r = r * (1 - airW) + g.farAirColor[0] * airW;
  gr = gr * (1 - airW) + g.farAirColor[1] * airW;
  b = b * (1 - airW) + g.farAirColor[2] * airW;

  // 3. Warm sunlit foliage & metallic highlight separation (foreground / midground)
  const luma = 0.2126 * r + 0.7152 * gr + 0.0722 * b;
  const warmMask = smoothstep(0.18, 0.75, luma) * (1 - isSky) * (1 - airW * 0.75);
  const foliageOrGold = clamp((r + gr - 1.6 * b) * 0.85 + 0.25, 0, 1);
  const sunW = warmMask * foliageOrGold * g.warmSunlitBoost * 0.35;
  r *= 1 + sunW * 0.42;
  gr *= 1 + sunW * 0.22;
  b *= Math.max(0.75, 1 - sunW * 0.18);

  // 4. Saturation + chroma-preserving log2-sigmoid film print shoulder + split-tone shadows
  const l2 = 0.2126 * r + 0.7152 * gr + 0.0722 * b;
  r = Math.max(0, l2 + (r - l2) * g.saturation);
  gr = Math.max(0, l2 + (gr - l2) * g.saturation);
  b = Math.max(0, l2 + (b - l2) * g.saturation);

  const [sr, sg, sb] = chromaPreservingLog2Sigmoid(r, gr, b, g.shoulderKnee, g.sigmoidContrast);
  const lOut = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
  const shadowW = Math.pow(clamp(1 - lOut * 2.2, 0, 1), 2);
  const hiW = clamp((lOut - 0.42) / 0.58, 0, 1);

  return [
    clamp(sr * (1 + (g.highlightPrintTint[0] - 1) * hiW) + g.shadowSplitTint[0] * shadowW, 0, 1),
    clamp(sg * (1 + (g.highlightPrintTint[1] - 1) * hiW) + g.shadowSplitTint[1] * shadowW, 0, 1),
    clamp(sb * (1 + (g.highlightPrintTint[2] - 1) * hiW) + g.shadowSplitTint[2] * shadowW, 0, 1)
  ];
}

/** Direct convenience reference evaluator for the `"sunfall-cinema"` depth-aware polarized daylight film print grade. */
export function evaluateSunfallCinemaGrade(
  rgb: readonly [number, number, number],
  linearDepthMeters = 25,
  screenY = 0.5
): [number, number, number] {
  return evaluateEdinburghPresetGrade(rgb, "sunfall-cinema", linearDepthMeters, screenY);
}

const EDINBURGH_GRADE_GLSL_BODY = /* glsl */ `
uniform vec4 u_eoParams0;   // x: zenithPolar, y: farTealStrength, z: aerialDepthM, w: warmSunlitBoost
uniform vec4 u_eoParams1;   // x: shoulderKnee, y: sigmoidContrast, z: saturation, w: skyExposureScale
uniform vec4 u_eoShadow;    // xyz: shadowSplitTint, w: reserved
uniform vec4 u_eoHighlight; // xyz: highlightPrintTint, w: reserved
uniform vec4 u_eoFarAir;    // xyz: farAirColor, w: reserved
uniform vec4 u_eoZenith;    // xyz: zenithCobaltColor, w: reserved

vec3 eoChromaSigmoid(vec3 c, float knee, float contrast) {
  vec3 pos = max(c, vec3(0.0));
  float luma = dot(pos, vec3(0.2126, 0.7152, 0.0722));
  if (luma <= 1e-6) return vec3(0.0);
  float logL = log2(luma / 0.18 + 1e-5);
  float sig = 1.0 / (1.0 + exp(-logL * contrast * 0.92));
  float hiSig = knee + (1.0 - knee) * (((sig - 0.5) * 1.65) / (1.0 + abs(sig - 0.5) * 0.65) + 0.5) * 0.65;
  float targetL = (luma <= knee) ? mix(luma, sig, 0.15) : hiSig;
  float clampedL = clamp(targetL, 0.0, 1.0);
  float ratio = clampedL / luma;
  float hiDesat = smoothstep(0.75, 1.8, luma) * 0.28;
  return clamp(mix(pos * ratio, vec3(clampedL), hiDesat), vec3(0.0), vec3(1.0));
}

void main() {
  vec4 src = texture(u_color, v_uv);
  float depthM = texture(u_depthLinear, v_uv).r;
  vec3 c = max(src.rgb, vec3(0.0));

  float isSky = smoothstep(500.0, 1500.0, depthM);
  float zenithW = smoothstep(0.35, 0.98, clamp(v_uv.y, 0.0, 1.0)) * isSky * u_eoParams0.x;
  float blueDom = clamp((c.b - min(c.r, c.g)) * 1.4 + 0.35, 0.0, 1.0);
  float polarW = zenithW * blueDom;
  vec3 skyPol = vec3(c.r * 0.45 + u_eoZenith.r * 0.55, c.g * 0.65 + u_eoZenith.g * 0.35, max(c.b, u_eoZenith.b));
  c = mix(c, skyPol, polarW);

  float depthFactor = (1.0 - exp(-max(depthM, 0.0) / max(u_eoParams0.z, 1.0))) * (1.0 - isSky);
  float airW = clamp(depthFactor * u_eoParams0.y, 0.0, 0.85);
  c = mix(c, u_eoFarAir.rgb, airW);

  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float warmMask = smoothstep(0.18, 0.75, luma) * (1.0 - isSky) * (1.0 - airW * 0.75);
  float foliageOrGold = clamp((c.r + c.g - 1.6 * c.b) * 0.85 + 0.25, 0.0, 1.0);
  float sunW = warmMask * foliageOrGold * u_eoParams0.w * 0.35;
  c *= vec3(1.0 + sunW * 0.42, 1.0 + sunW * 0.22, max(0.75, 1.0 - sunW * 0.18));

  float l2 = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = max(vec3(l2) + (c - vec3(l2)) * u_eoParams1.z, vec3(0.0));
  vec3 curved = eoChromaSigmoid(c, u_eoParams1.x, u_eoParams1.y);

  float lOut = dot(curved, vec3(0.2126, 0.7152, 0.0722));
  float shadowW = pow(clamp(1.0 - lOut * 2.2, 0.0, 1.0), 2.0);
  float hiW = clamp((lOut - 0.42) / 0.58, 0.0, 1.0);
  vec3 graded = curved * mix(vec3(1.0), u_eoHighlight.rgb, hiW) + u_eoShadow.rgb * shadowW;
  outColor = vec4(clamp(graded, vec3(0.0), vec3(1.0)), src.a);
}
`;

export const EDINBURGH_OPTICS_GLSL = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D u_color;
uniform sampler2D u_depthLinear;
uniform vec2 u_texelSize;
uniform float u_time;
in vec2 v_uv;
out vec4 outColor;
${EDINBURGH_GRADE_GLSL_BODY}`;

export const EDINBURGH_OPTICS_WGSL = /* wgsl */ `
struct EdinburghOpticsUniforms {
  values: array<vec4<f32>, 7>, // [0]=texel/time, [1]=params0, [2]=params1, [3]=shadow, [4]=highlight, [5]=farAir, [6]=zenith
};
@group(0) @binding(0) var<uniform> u_pass: EdinburghOpticsUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;

fn eoChromaSigmoid(c: vec3<f32>, knee: f32, contrast: f32) -> vec3<f32> {
  let pos = max(c, vec3<f32>(0.0));
  let luma = dot(pos, vec3<f32>(0.2126, 0.7152, 0.0722));
  if (luma <= 1e-6) {
    return vec3<f32>(0.0);
  }
  let logL = log2(luma / 0.18 + 1e-5);
  let sig = 1.0 / (1.0 + exp(-logL * contrast * 0.92));
  let hiSig = knee + (1.0 - knee) * (((sig - 0.5) * 1.65) / (1.0 + abs(sig - 0.5) * 0.65) + 0.5) * 0.65;
  let targetL = select(hiSig, mix(luma, sig, 0.15), luma <= knee);
  let clampedL = clamp(targetL, 0.0, 1.0);
  let ratio = clampedL / luma;
  let hiDesat = smoothstep(0.75, 1.8, luma) * 0.28;
  return clamp(mix(pos * ratio, vec3<f32>(clampedL), hiDesat), vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let p0 = u_pass.values[1];
  let p1 = u_pass.values[2];
  let shadowTint = u_pass.values[3];
  let hiTint = u_pass.values[4];
  let farAir = u_pass.values[5];
  let zenith = u_pass.values[6];

  let src = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let depthM = textureSampleLevel(u_depthLinear, u_sampler, uv, 0.0).r;
  var c = max(src.rgb, vec3<f32>(0.0));

  let isSky = smoothstep(500.0, 1500.0, depthM);
  let zenithW = smoothstep(0.35, 0.98, clamp(uv.y, 0.0, 1.0)) * isSky * p0.x;
  let blueDom = clamp((c.b - min(c.r, c.g)) * 1.4 + 0.35, 0.0, 1.0);
  let polarW = zenithW * blueDom;
  let skyPol = vec3<f32>(c.r * 0.45 + zenith.r * 0.55, c.g * 0.65 + zenith.g * 0.35, max(c.b, zenith.b));
  c = mix(c, skyPol, polarW);

  let depthFactor = (1.0 - exp(-max(depthM, 0.0) / max(p0.z, 1.0))) * (1.0 - isSky);
  let airW = clamp(depthFactor * p0.y, 0.0, 0.85);
  c = mix(c, farAir.rgb, airW);

  let luma = dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
  let warmMask = smoothstep(0.18, 0.75, luma) * (1.0 - isSky) * (1.0 - airW * 0.75);
  let foliageOrGold = clamp((c.r + c.g - 1.6 * c.b) * 0.85 + 0.25, 0.0, 1.0);
  let sunW = warmMask * foliageOrGold * p0.w * 0.35;
  c = c * vec3<f32>(1.0 + sunW * 0.42, 1.0 + sunW * 0.22, max(0.75, 1.0 - sunW * 0.18));

  let l2 = dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
  c = max(vec3<f32>(l2) + (c - vec3<f32>(l2)) * p1.z, vec3<f32>(0.0));
  let curved = eoChromaSigmoid(c, p1.x, p1.y);

  let lOut = dot(curved, vec3<f32>(0.2126, 0.7152, 0.0722));
  let sBase = clamp(1.0 - lOut * 2.2, 0.0, 1.0);
  let shadowW = sBase * sBase;
  let hiW = clamp((lOut - 0.42) / 0.58, 0.0, 1.0);
  let graded = curved * mix(vec3<f32>(1.0), hiTint.rgb, hiW) + shadowTint.rgb * shadowW;
  return vec4<f32>(clamp(graded, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
}
`;

/** Builds the dual GLSL ES 3.00 + WGSL post-processing pass descriptor for Edinburgh rain-clearing or `sunfall-cinema`. */
export function createEdinburghOpticsPass(
  presetId: EdinburghOpticsPresetId,
  options: EdinburghOpticsPassOptions = {}
): EdinburghOpticsPassDescriptor {
  if (!VALID_PRESET_IDS.has(presetId)) {
    throw new RangeError(
      `createEdinburghOpticsPass: unknown preset "${String(presetId)}". Expected one of ${[...VALID_PRESET_IDS].join(" | ")}.`
    );
  }
  const base = EDINBURGH_OPTICS_PRESETS[presetId];
  const polarization = options.polarization === undefined
    ? base.grade.zenithCobaltPolarization
    : assertFinite(options.polarization, "polarization");
  if (polarization < 0 || polarization > 1) {
    throw new RangeError("createEdinburghOpticsPass: polarization must be in [0, 1].");
  }
  const aerialDepthMeters = options.aerialDepthMeters === undefined
    ? base.grade.aerialDepthMeters
    : assertFinite(options.aerialDepthMeters, "aerialDepthMeters");
  if (aerialDepthMeters <= 0) {
    throw new RangeError("createEdinburghOpticsPass: aerialDepthMeters must be > 0.");
  }
  const warmSunlitBoost = options.warmSunlitBoost === undefined
    ? base.grade.warmSunlitBoost
    : assertFinite(options.warmSunlitBoost, "warmSunlitBoost");
  if (warmSunlitBoost < 0 || warmSunlitBoost > 1.5) {
    throw new RangeError("createEdinburghOpticsPass: warmSunlitBoost must be in [0, 1.5].");
  }

  const skySplit: DualHdriSkySplitConfig = Object.freeze({
    ...base.skySplit,
    ...(options.skySplit ?? {})
  });
  const skyExposureScale = Math.pow(2, skySplit.cameraSkyExposureEv);

  const uniforms: Readonly<Record<string, readonly number[]>> = Object.freeze({
    u_eoParams0: Object.freeze([polarization, base.grade.farValleyTealStrength, aerialDepthMeters, warmSunlitBoost]),
    u_eoParams1: Object.freeze([base.grade.shoulderKnee, base.grade.sigmoidContrast, base.grade.saturation, skyExposureScale]),
    u_eoShadow: Object.freeze([base.grade.shadowSplitTint[0], base.grade.shadowSplitTint[1], base.grade.shadowSplitTint[2], 0]),
    u_eoHighlight: Object.freeze([base.grade.highlightPrintTint[0], base.grade.highlightPrintTint[1], base.grade.highlightPrintTint[2], 0]),
    u_eoFarAir: Object.freeze([base.grade.farAirColor[0], base.grade.farAirColor[1], base.grade.farAirColor[2], 0]),
    u_eoZenith: Object.freeze([base.grade.zenithCobaltColor[0], base.grade.zenithCobaltColor[1], base.grade.zenithCobaltColor[2], 0])
  });

  const descriptor: EdinburghOpticsPresetDescriptor = Object.freeze({
    ...base,
    skySplit,
    grade: Object.freeze({
      ...base.grade,
      zenithCobaltPolarization: polarization,
      aerialDepthMeters,
      warmSunlitBoost
    })
  });

  return Object.freeze({
    id: "edinburgh-optics-grade",
    preset: presetId,
    order: "before-tonemap",
    inputs: Object.freeze(["color", "depth"] as const),
    glsl: EDINBURGH_OPTICS_GLSL,
    fragmentBodyGlsl: EDINBURGH_GRADE_GLSL_BODY,
    wgsl: EDINBURGH_OPTICS_WGSL,
    uniforms,
    descriptor
  });
}

/* -------------------------------------------------------------------------- */
/* 180° Foreground-Discontinuity-Safe Shutter Blur (Dual GLSL + WGSL)         */
/* -------------------------------------------------------------------------- */

const SHUTTER_BLUR_GLSL_BODY = /* glsl */ `
uniform vec4 u_sbParams; // x: shutterScale (angle/360), y: sampleCount, z: depthThresh, w: maxBlurPx

float sbSoftDepthCompare(float za, float zb, float thresh) {
  return clamp(1.0 - (za - zb) / max(thresh * max(min(za, zb), 0.1), 1e-4), 0.0, 1.0);
}

void main() {
  vec4 centerCol = texture(u_color, v_uv);
  float centerD = texture(u_depthLinear, v_uv).r;
  vec2 vel = texture(u_velocity, v_uv).xy * u_sbParams.x;

  float maxUv = u_sbParams.w * max(u_texelSize.x, u_texelSize.y);
  float vLen = length(vel);
  if (vLen < 1e-5) {
    outColor = centerCol;
    return;
  }
  vec2 clampedVel = vel * min(1.0, maxUv / vLen);
  int taps = clamp(int(u_sbParams.y), 4, 16);
  float thresh = u_sbParams.z;

  vec3 accum = centerCol.rgb;
  float totalW = 1.0;

  for (int i = 0; i < 16; i++) {
    if (i >= taps) break;
    float t = ((float(i) + 0.5) / float(taps)) - 0.5;
    vec2 suv = clamp(v_uv + clampedVel * t, vec2(0.0), vec2(1.0));
    vec3 sCol = texture(u_color, suv).rgb;
    float sD = texture(u_depthLinear, suv).r;
    vec2 sVel = texture(u_velocity, suv).xy * u_sbParams.x;

    // Foreground-discontinuity protection: reject background bleeding onto crisp foreground
    // and reject static foreground smearing onto fast background.
    float fg = sbSoftDepthCompare(centerD, sD, thresh);
    float bg = sbSoftDepthCompare(sD, centerD, thresh);
    float velMatch = clamp(length(sVel) / max(vLen, 1e-4), 0.0, 1.0);
    float w = fg * velMatch + bg * 0.85;
    accum += sCol * w;
    totalW += w;
  }

  outColor = vec4(accum / max(totalW, 1e-4), centerCol.a);
}
`;

export const SHUTTER_BLUR_GLSL = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D u_color;
uniform sampler2D u_depthLinear;
uniform highp sampler2D u_velocity;
uniform vec2 u_texelSize;
uniform float u_time;
in vec2 v_uv;
out vec4 outColor;
${SHUTTER_BLUR_GLSL_BODY}`;

export const SHUTTER_BLUR_WGSL = /* wgsl */ `
struct ShutterBlurUniforms {
  values: array<vec4<f32>, 2>, // [0]=texel/time, [1]=u_sbParams
};
@group(0) @binding(0) var<uniform> u_pass: ShutterBlurUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;
@group(0) @binding(4) var u_velocity: texture_2d<f32>;

fn sbSoftDepthCompare(za: f32, zb: f32, thresh: f32) -> f32 {
  return clamp(1.0 - (za - zb) / max(thresh * max(min(za, zb), 0.1), 1e-4), 0.0, 1.0);
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let texel = u_pass.values[0].xy;
  let sb = u_pass.values[1];
  let centerCol = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let centerD = textureSampleLevel(u_depthLinear, u_sampler, uv, 0.0).r;
  let vel = textureSampleLevel(u_velocity, u_sampler, uv, 0.0).xy * sb.x;

  let maxUv = sb.w * max(texel.x, texel.y);
  let vLen = length(vel);
  if (vLen < 1e-5) {
    return centerCol;
  }
  let clampedVel = vel * min(1.0, maxUv / vLen);
  let taps = clamp(i32(sb.y), 4, 16);
  let thresh = sb.z;

  var accum = centerCol.rgb;
  var totalW = 1.0;

  for (var i: i32 = 0; i < 16; i = i + 1) {
    if (i >= taps) {
      break;
    }
    let t = ((f32(i) + 0.5) / f32(taps)) - 0.5;
    let suv = clamp(uv + clampedVel * t, vec2<f32>(0.0), vec2<f32>(1.0));
    let sCol = textureSampleLevel(u_color, u_sampler, suv, 0.0).rgb;
    let sD = textureSampleLevel(u_depthLinear, u_sampler, suv, 0.0).r;
    let sVel = textureSampleLevel(u_velocity, u_sampler, suv, 0.0).xy * sb.x;

    let fg = sbSoftDepthCompare(centerD, sD, thresh);
    let bg = sbSoftDepthCompare(sD, centerD, thresh);
    let velMatch = clamp(length(sVel) / max(vLen, 1e-4), 0.0, 1.0);
    let w = fg * velMatch + bg * 0.85;
    accum = accum + sCol * w;
    totalW = totalW + w;
  }

  return vec4<f32>(accum / max(totalW, 1e-4), centerCol.a);
}
`;

/** Builds the dual GLSL ES 3.00 + WGSL 180° foreground-discontinuity-safe shutter blur pass. */
export function createShutterBlurPass(options: ShutterBlurOptions = {}): ShutterBlurPassDescriptor {
  const shutterAngleDeg = options.shutterAngleDeg ?? 180;
  const samples = options.samples ?? 8;
  const depthThreshold = options.depthThreshold ?? 0.04;
  const maxBlurPixels = options.maxBlurPixels ?? 24;

  assertFinite(shutterAngleDeg, "shutterAngleDeg");
  if (shutterAngleDeg <= 0 || shutterAngleDeg > 360) {
    throw new RangeError(`createShutterBlurPass: shutterAngleDeg must be in (0, 360] (got ${shutterAngleDeg}).`);
  }
  if (!Number.isInteger(samples) || samples < 4 || samples > 16) {
    throw new RangeError(`createShutterBlurPass: samples must be an integer in [4, 16] (got ${samples}).`);
  }
  assertFinite(depthThreshold, "depthThreshold");
  assertFinite(maxBlurPixels, "maxBlurPixels");
  if (depthThreshold <= 0) throw new RangeError("createShutterBlurPass: depthThreshold must be > 0.");
  if (maxBlurPixels <= 0) throw new RangeError("createShutterBlurPass: maxBlurPixels must be > 0.");

  return Object.freeze({
    id: "shutter-blur-180",
    order: "before-tonemap",
    inputs: Object.freeze(["color", "depth", "velocity"] as const),
    glsl: SHUTTER_BLUR_GLSL,
    fragmentBodyGlsl: SHUTTER_BLUR_GLSL_BODY,
    wgsl: SHUTTER_BLUR_WGSL,
    uniforms: Object.freeze({
      u_sbParams: Object.freeze([shutterAngleDeg / 360, samples, depthThreshold, maxBlurPixels])
    }),
    shutterAngleDeg,
    samples
  });
}

/* -------------------------------------------------------------------------- */
/* Convex-Edge `material.chippedPaint` (Dual GLSL ES 3.00 + WGSL)             */
/* -------------------------------------------------------------------------- */

const CHIPPED_VERT_GLSL = /* glsl */ `
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec3 vLocalPos;
out vec2 vUv;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vWorldNormal = normalize(normalMatrix * normal);
  vLocalPos = position;
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const CHIPPED_VERT_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
struct ChippedPaintVertOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> ChippedPaintVertOut {
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  var out: ChippedPaintVertOut;
  out.vWorldPos = world.xyz;
  out.vWorldNormal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.vLocalPos = a_position;
  out.vUv = a_uv;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}
`;

const CHIPPED_FRAG_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec2 vUv;
out vec4 outColor;

float cpHash31(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}

float cpNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(cpHash31(i), cpHash31(i + vec3(1.0, 0.0, 0.0)), u.x),
      mix(cpHash31(i + vec3(0.0, 1.0, 0.0)), cpHash31(i + vec3(1.0, 1.0, 0.0)), u.x),
      u.y
    ),
    mix(
      mix(cpHash31(i + vec3(0.0, 0.0, 1.0)), cpHash31(i + vec3(1.0, 0.0, 1.0)), u.x),
      mix(cpHash31(i + vec3(0.0, 1.0, 1.0)), cpHash31(i + vec3(1.0, 1.0, 1.0)), u.x),
      u.y
    ),
    u.z
  );
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float chipAmount = u_chipParams.x;
  float wear = u_chipParams.y;
  float edgeSharp = u_chipParams.z;
  float coatRough = u_chipParams.w;
  float metalRough = u_chipMetalColor.w;

  // Screen-space geometric convex-edge curvature proxy via normal/position derivatives
  vec3 dNdx = dFdx(N);
  vec3 dNdy = dFdy(N);
  vec3 dPdx = dFdx(vWorldPos);
  vec3 dPdy = dFdy(vWorldPos);
  float curv = clamp((dot(dNdx, dPdx) + dot(dNdy, dPdy)) / max(dot(dPdx, dPdx) + dot(dPdy, dPdy), 1e-4) * 0.25 * edgeSharp, 0.0, 1.0);
  float edgeMetric = clamp(length(fwidth(N)) * edgeSharp * 0.85 + curv * 0.65, 0.0, 1.0);

  // Flake break-up noise along convex ridges
  float flakeMacro = cpNoise3(vWorldPos * 9.5);
  float flakeMicro = cpNoise3(vWorldPos * 34.0);
  float chipSignal = edgeMetric * (0.45 + 0.55 * flakeMacro) + wear * 0.28 * flakeMicro;

  float primerMask = smoothstep(0.62 - chipAmount * 0.45, 0.72 - chipAmount * 0.42, chipSignal);
  float metalMask = smoothstep(0.74 - chipAmount * 0.42, 0.82 - chipAmount * 0.38, chipSignal);

  vec3 baseCol = u_chipBaseColor.rgb * (0.90 + 0.16 * flakeMicro);
  vec3 albedo = mix(baseCol, u_chipPrimerColor.rgb, primerMask);
  albedo = mix(albedo, u_chipMetalColor.rgb, metalMask);

  float rough = mix(mix(coatRough, 0.68, primerMask), metalRough, metalMask);
  float metallic = metalMask * 0.94;

  // Micro-lip normal perturbation along paint chip boundary
  float chipLip = primerMask * (1.0 - metalMask);
  vec3 litN = normalize(N + vec3(flakeMicro - 0.5, 0.0, flakeMacro - 0.5) * chipLip * 0.22);

  vec3 L = normalize(vec3(0.54, 0.76, 0.36));
  vec3 H = normalize(L + V);
  float ndotl = max(dot(litN, L), 0.0);
  float ndoth = max(dot(litN, H), 0.0);
  float ndotv = max(dot(litN, V), 0.0);

  vec3 f0 = mix(vec3(0.04), albedo, metallic);
  vec3 fresnel = f0 + (vec3(1.0) - f0) * pow(1.0 - ndotv, 5.0);
  float specPow = mix(180.0, 12.0, rough * rough);
  vec3 spec = fresnel * pow(ndoth, specPow) * (0.4 + 1.4 * metallic);
  vec3 hemi = mix(vec3(0.10, 0.12, 0.14), vec3(0.38, 0.44, 0.52), litN.y * 0.5 + 0.5);
  vec3 diffuse = albedo * (1.0 - metallic) * (hemi + vec3(1.0, 0.95, 0.88) * ndotl * 0.95);

  outColor = vec4(max(diffuse + spec, vec3(0.0)), 1.0);
}
`;

const CHIPPED_FRAG_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct ChippedPaintVertOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};

fn cpHash31(p0: vec3<f32>) -> f32 {
  var p = fract(p0 * vec3<f32>(0.1031, 0.1030, 0.0973));
  p = p + vec3<f32>(dot(p, p.yxz + vec3<f32>(33.33)));
  return fract((p.x + p.y) * p.z);
}

fn cpNoise3(p: vec3<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec3<f32>(3.0) - 2.0 * f);
  return mix(
    mix(
      mix(cpHash31(i), cpHash31(i + vec3<f32>(1.0, 0.0, 0.0)), u.x),
      mix(cpHash31(i + vec3<f32>(0.0, 1.0, 0.0)), cpHash31(i + vec3<f32>(1.0, 1.0, 0.0)), u.x),
      u.y
    ),
    mix(
      mix(cpHash31(i + vec3<f32>(0.0, 0.0, 1.0)), cpHash31(i + vec3<f32>(1.0, 0.0, 1.0)), u.x),
      mix(cpHash31(i + vec3<f32>(0.0, 1.0, 1.0)), cpHash31(i + vec3<f32>(1.0, 1.0, 1.0)), u.x),
      u.y
    ),
    u.z
  );
}

@fragment fn fs_main(input: ChippedPaintVertOut) -> @location(0) vec4<f32> {
  let N = normalize(input.vWorldNormal);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);
  let chipAmount = aura.u_chipParams.x;
  let wear = aura.u_chipParams.y;
  let edgeSharp = aura.u_chipParams.z;
  let coatRough = aura.u_chipParams.w;
  let metalRough = aura.u_chipMetalColor.w;

  let dNdx = dpdx(N);
  let dNdy = dpdy(N);
  let dPdx = dpdx(input.vWorldPos);
  let dPdy = dpdy(input.vWorldPos);
  let curv = clamp((dot(dNdx, dPdx) + dot(dNdy, dPdy)) / max(dot(dPdx, dPdx) + dot(dPdy, dPdy), 1e-4) * 0.25 * edgeSharp, 0.0, 1.0);
  let edgeMetric = clamp(length(fwidth(N)) * edgeSharp * 0.85 + curv * 0.65, 0.0, 1.0);

  let flakeMacro = cpNoise3(input.vWorldPos * 9.5);
  let flakeMicro = cpNoise3(input.vWorldPos * 34.0);
  let chipSignal = edgeMetric * (0.45 + 0.55 * flakeMacro) + wear * 0.28 * flakeMicro;

  let primerMask = smoothstep(0.62 - chipAmount * 0.45, 0.72 - chipAmount * 0.42, chipSignal);
  let metalMask = smoothstep(0.74 - chipAmount * 0.42, 0.82 - chipAmount * 0.38, chipSignal);

  let baseCol = aura.u_chipBaseColor.rgb * (0.90 + 0.16 * flakeMicro);
  var albedo = mix(baseCol, aura.u_chipPrimerColor.rgb, primerMask);
  albedo = mix(albedo, aura.u_chipMetalColor.rgb, metalMask);

  let rough = mix(mix(coatRough, 0.68, primerMask), metalRough, metalMask);
  let metallic = metalMask * 0.94;

  let chipLip = primerMask * (1.0 - metalMask);
  let litN = normalize(N + vec3<f32>(flakeMicro - 0.5, 0.0, flakeMacro - 0.5) * chipLip * 0.22);

  let L = normalize(vec3<f32>(0.54, 0.76, 0.36));
  let H = normalize(L + V);
  let ndotl = max(dot(litN, L), 0.0);
  let ndoth = max(dot(litN, H), 0.0);
  let ndotv = max(dot(litN, V), 0.0);

  let f0 = mix(vec3<f32>(0.04), albedo, metallic);
  let fresnel = f0 + (vec3<f32>(1.0) - f0) * pow(1.0 - ndotv, 5.0);
  let specPow = mix(180.0, 12.0, rough * rough);
  let spec = fresnel * pow(ndoth, specPow) * (0.4 + 1.4 * metallic);
  let hemi = mix(vec3<f32>(0.10, 0.12, 0.14), vec3<f32>(0.38, 0.44, 0.52), litN.y * 0.5 + 0.5);
  let diffuse = albedo * (1.0 - metallic) * (hemi + vec3<f32>(1.0, 0.95, 0.88) * ndotl * 0.95);

  return vec4<f32>(max(diffuse + spec, vec3<f32>(0.0)), 1.0);
}
`;

/** Builds the dual GLSL ES 3.00 + WGSL shader specification for convex-edge `material.chippedPaint(...)`. */
export function createChippedPaintShaderSpec(options: ChippedPaintOptions = {}): ChippedPaintShaderSpec {
  const chipAmount = options.chipAmount ?? 0.55;
  const wear = options.wear ?? 0.35;
  const edgeSharpness = options.edgeSharpness ?? 2.4;
  const coatRoughness = options.coatRoughness ?? 0.28;
  const metalRoughness = options.metalRoughness ?? 0.32;

  assertFinite(chipAmount, "chipAmount");
  assertFinite(wear, "wear");
  assertFinite(edgeSharpness, "edgeSharpness");
  assertFinite(coatRoughness, "coatRoughness");
  assertFinite(metalRoughness, "metalRoughness");
  if (chipAmount < 0 || chipAmount > 1) throw new RangeError("createChippedPaintShaderSpec: chipAmount must be in [0, 1].");
  if (wear < 0 || wear > 1) throw new RangeError("createChippedPaintShaderSpec: wear must be in [0, 1].");
  if (edgeSharpness < 0.5 || edgeSharpness > 8) throw new RangeError("createChippedPaintShaderSpec: edgeSharpness must be in [0.5, 8].");
  if (coatRoughness < 0.04 || coatRoughness > 1) throw new RangeError("createChippedPaintShaderSpec: coatRoughness must be in [0.04, 1].");
  if (metalRoughness < 0.04 || metalRoughness > 1) throw new RangeError("createChippedPaintShaderSpec: metalRoughness must be in [0.04, 1].");

  const baseColor = options.baseColor ?? [0.18, 0.34, 0.28];
  const primerColor = options.primerColor ?? [0.58, 0.56, 0.52];
  const metalColor = options.metalColor ?? [0.66, 0.68, 0.72];

  const uniforms: Readonly<Record<string, OpticsUniformSpec>> = Object.freeze({
    u_chipParams: Object.freeze({ type: "vec4", value: [chipAmount, wear, edgeSharpness, coatRoughness] }),
    u_chipBaseColor: Object.freeze({ type: "vec4", value: [baseColor[0], baseColor[1], baseColor[2], 1.0] }),
    u_chipPrimerColor: Object.freeze({ type: "vec4", value: [primerColor[0], primerColor[1], primerColor[2], 1.0] }),
    u_chipMetalColor: Object.freeze({ type: "vec4", value: [metalColor[0], metalColor[1], metalColor[2], metalRoughness] })
  });

  const decls = [
    "uniform vec4 u_chipParams;",
    "uniform vec4 u_chipBaseColor;",
    "uniform vec4 u_chipPrimerColor;",
    "uniform vec4 u_chipMetalColor;"
  ].join("\n");

  const standaloneGlsl = Object.freeze({
    vertex: `#version 300 es
precision highp float;
in vec3 position;
in vec3 normal;
in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform float uTime;
${decls}
${CHIPPED_VERT_GLSL}`,
    fragment: `#version 300 es
precision highp float;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform float uTime;
${decls}
${CHIPPED_FRAG_GLSL}`
  });

  return Object.freeze({
    id: "material-chipped-paint",
    glsl: Object.freeze({ vertex: CHIPPED_VERT_GLSL, fragment: CHIPPED_FRAG_GLSL }),
    standaloneGlsl,
    wgsl: Object.freeze({ vertex: CHIPPED_VERT_WGSL, fragment: CHIPPED_FRAG_WGSL }),
    uniforms,
    metadata: Object.freeze({ chipAmount, wear, edgeSharpness, coatRoughness, metalRoughness })
  });
}
