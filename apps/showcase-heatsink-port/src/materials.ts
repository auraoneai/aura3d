/**
 * `material.custom` specs for the port, kept apart from the scene so a unit test can bake and compile exactly what the
 * app draws with. Lighting values come from the Vesper Heights `lighting` block.
 */
import type { material } from "@aura3d/engine";
import { createFlipbookAtlas, createGradingLut, type FlipbookAtlasSpec } from "@aura3d/engine/game";
import { LOOKS, type HeatsinkLookRow } from "./art/look";
import { VESPER } from "../../../examples/heatsink-port/map";
import { POINT_QUAD_SHADERS } from "../../../examples/heatsink-port/point-quads";
import { BLOB_FRAGMENT, BLOB_VERTEX, FLIPBOOK_FRAGMENT, HOLO_FRAGMENT, HOLO_VERTEX, PLASMA_SPARKS_FRAGMENT, PLASMA_SPARKS_VERTEX, POINTS_FRAGMENT, POINTS_VERTEX, ROAD_FRAGMENT, ROAD_VERTEX, SKY_FRAGMENT, SKY_VERTEX, SOLID_FRAGMENT, SOLID_VERTEX, STREAK_FRAGMENT, STREAK_VERTEX, BEACON_FRAGMENT, BEACON_VERTEX, TERRAIN_FRAGMENT, THERMAL_HAZE_FRAGMENT, THERMAL_HAZE_VERTEX, VEIL_FRAGMENT, VEIL_VERTEX, WAKE_FRAGMENT, WAKE_VERTEX } from "./shaders";
import { BEACON_FRAGMENT_WGSL, BEACON_VERTEX_WGSL, BLOB_FRAGMENT_WGSL, FLIPBOOK_FRAGMENT_WGSL, HOLO_FRAGMENT_WGSL, HOLO_VERTEX_WGSL, PLASMA_SPARKS_FRAGMENT_WGSL, PLASMA_SPARKS_VERTEX_WGSL, ROAD_FRAGMENT_WGSL, ROAD_VERTEX_WGSL, SKY_FRAGMENT_WGSL, SKY_VERTEX_WGSL, SOLID_FRAGMENT_WGSL, SOLID_VERTEX_WGSL, STREAK_FRAGMENT_WGSL, TERRAIN_FRAGMENT_WGSL, THERMAL_HAZE_FRAGMENT_WGSL, THERMAL_HAZE_VERTEX_WGSL, UV_VERTEX_WGSL, VEIL_FRAGMENT_WGSL, VEIL_VERTEX_WGSL, WAKE_FRAGMENT_WGSL, WAKE_VERTEX_WGSL } from "./shaders-wgsl";

export type CustomSpec = Parameters<typeof material.custom>[0];
export type Rgb = readonly [number, number, number];

const srgbToLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
/** 0xRRGGBB integer (how the map stores its colours) to linear RGB */
export const intLinear = (n: number): Rgb => [srgbToLinear(((n >> 16) & 255) / 255), srgbToLinear(((n >> 8) & 255) / 255), srgbToLinear((n & 255) / 255)];

const L = VESPER.lighting;
export const SUN_DIR: Rgb = L.sky.sunDir as unknown as Rgb;
export const SUN_COLOR: Rgb = L.sky.sunColor as unknown as Rgb;
const hemi = L.hemi as unknown as { sky: number; ground: number; intensity: number };
export const SKY_AMBIENT: Rgb = intLinear(hemi.sky).map((c) => c * hemi.intensity) as unknown as Rgb;
export const GROUND_AMBIENT: Rgb = intLinear(hemi.ground).map((c) => c * hemi.intensity) as unknown as Rgb;

/** the five uniforms every shader built on COMMON (fog + hemisphere/sun lighting) must author */
/** the map's `atmosphere.low` is the haze colour seen near the ground (teal grey); the per-district `fog` ints are lighter lavender tints the original does not show at ground level */
export const FOG_LOW: Rgb = (VESPER.atmosphere as unknown as { low: Rgb }).low;

/**
 * GU47: the look row every spec below reads (twilight terms in `lit()`, fog, sky, causeway). `buildWorld` sets it before
 * it builds the scene; the default is `original`, so a spec built outside a world is today's program.
 */
let shading: HeatsinkLookRow = LOOKS.original;
export const setShading = (row: HeatsinkLookRow): void => { shading = row; };
export const currentShading = (): HeatsinkLookRow => shading;

export const lightUniforms = (fog: Rgb = shading.fog.color): NonNullable<CustomSpec["uniforms"]> => ({
  fogColor: { type: "color3", value: [...fog] },
  litScale: { type: "f32", value: shading.lit.scale },
  bounceColor: { type: "color3", value: [...shading.lit.bounce] },
  topFill: { type: "color3", value: [...shading.lit.topFill] },
  sunGain: { type: "f32", value: shading.shade.sunGain },
  ambientGain: { type: "f32", value: shading.shade.ambientGain },
  hazeSun: { type: "color3", value: [...shading.shade.hazeSun] },
  sunDir: { type: "vec3", value: [...SUN_DIR] },
  sunColor: { type: "color3", value: [...SUN_COLOR] },
  skyAmbient: { type: "color3", value: [...SKY_AMBIENT] },
  groundAmbient: { type: "color3", value: [...GROUND_AMBIENT] },
  /* IC-02 glow pools: explicit zeros (the mat4 default is identity, which would light one pool) */
  poolPos: { type: "mat4", value: new Array<number>(16).fill(0) },
  poolCol: { type: "mat4", value: new Array<number>(16).fill(0) }
});

export const roadSpec = (): CustomSpec => ({
  receiveShadow: true,
  glsl: { vertex: ROAD_VERTEX, fragment: ROAD_FRAGMENT },
  wgsl: { vertex: ROAD_VERTEX_WGSL, fragment: ROAD_FRAGMENT_WGSL },
  uniforms: {
    ...lightUniforms(),
    roadAlbedo: { type: "f32", value: shading.lit.roadAlbedo },
    glass: { type: "f32", value: shading.causeway.glass },
    veinHdr: { type: "f32", value: shading.causeway.veinHdr },
    seams: { type: "f32", value: shading.causeway.seams },
    glassShadow: { type: "f32", value: shading.shade.glassShadow },
    neonReflect: { type: "f32", value: shading.shade.neonReflect },
    contact: { type: "vec4", value: [0, -1e4, 0, 0] },
    contactDir: { type: "vec3", value: [0, 0, 1] },
    ionSpeed: { type: "f32", value: 0 }
  },
  side: "double"
});

/**
 * Flash safety (WCAG 2.3.1). Every 240 m a gantry swept its glowing strips, the dark beam between them and a hologram
 * banner across the upper screen in under half a second: up to six bright-dark changes over a third of a viewing window.
 * The strips now dim and the banner clears as the gantry comes close, so it passes as one calm dark beam; from afar it
 * glows as before. `[gone at, full at, share left]`, distances in metres from the camera.
 */
export const NEAR_GLOW = { gantry: [34, 100, 0.03], banner: [45, 120], posts: [16, 70, 0.05], crystals: [30, 110, 0.18] } as const;

export interface SolidExtra {
  /** Dims the glow close to the camera, see `NEAR_GLOW`. Default: no dimming. */
  readonly nearFade?: readonly [number, number, number];
  readonly transparent?: boolean;
  readonly blending?: "additive" | "normal";
  readonly depthWrite?: boolean;
}

export const solidSpec = (base: Rgb, glowColor: Rgb = [0, 0, 0], glowAmount = 0, { nearFade = [0, 1, 1], ...extra }: SolidExtra = {}): CustomSpec => ({
  receiveShadow: true,
  glsl: { vertex: SOLID_VERTEX, fragment: SOLID_FRAGMENT },
  wgsl: { vertex: SOLID_VERTEX_WGSL, fragment: SOLID_FRAGMENT_WGSL },
  uniforms: {
    ...lightUniforms(),
    baseColor: { type: "color3", value: [...base] },
    glowColor: { type: "color3", value: [...glowColor] },
    glow: { type: "f32", value: glowAmount },
    heat: { type: "f32", value: 0 },
    flash: { type: "f32", value: 0 },
    chase: { type: "f32", value: 0 },
    nearFade: { type: "vec3", value: [...nearFade] }
  },
  side: "double",
  ...extra
});

export const veilSpec = (color: Rgb, mode: "gate" | "pad"): CustomSpec => ({
  glsl: { vertex: VEIL_VERTEX, fragment: VEIL_FRAGMENT },
  wgsl: { vertex: VEIL_VERTEX_WGSL, fragment: VEIL_FRAGMENT_WGSL },
  uniforms: {
    veilColor: { type: "color3", value: [...color] },
    veilPulse: { type: "f32", value: 0 },
    veilMode: { type: "f32", value: mode === "gate" ? 1 : 0 }
  },
  transparent: true,
  depthWrite: false,
  side: "double",
  blending: "additive"
});

const sky = L.sky as unknown as { zenith: Rgb; mid: Rgb; horizon: Rgb; glow: Rgb; moon: { dir: Rgb }; alien: { planet: { dir: Rgb } } };
export const skySpec = (): CustomSpec => ({
  glsl: { vertex: SKY_VERTEX, fragment: SKY_FRAGMENT },
  wgsl: { vertex: SKY_VERTEX_WGSL, fragment: SKY_FRAGMENT_WGSL },
  uniforms: {
    ...lightUniforms(),
    zenith: { type: "color3", value: [...sky.zenith] },
    midColor: { type: "color3", value: [...sky.mid] },
    horizon: { type: "color3", value: [...sky.horizon] },
    glowColor: { type: "color3", value: [...sky.glow] },
    planetDir: { type: "vec3", value: [...sky.alien.planet.dir] },
    twilight: { type: "f32", value: shading.sky.twilight },
    planetScale: { type: "f32", value: shading.sky.planetScale },
    auroraGain: { type: "f32", value: shading.sky.aurora },
    bandLow: { type: "color3", value: [...shading.sky.bandLow] },
    bandHigh: { type: "color3", value: [...shading.sky.bandHigh] },
    moonDir: { type: "vec3", value: [...sky.moon.dir] }
  },
  side: "back",
  depthWrite: false
});

/** Hills and plains. `snowLine` is the world height where frost starts on upward faces; `tint` scales the rock colour. */
export const terrainSpec = (snowLine: number, tint: Rgb = [1, 1, 1]): CustomSpec => ({
  receiveShadow: true,
  glsl: { vertex: SOLID_VERTEX, fragment: TERRAIN_FRAGMENT },
  wgsl: { vertex: SOLID_VERTEX_WGSL, fragment: TERRAIN_FRAGMENT_WGSL },
  uniforms: {
    ...lightUniforms(),
    snowLine: { type: "f32", value: snowLine },
    terrainTint: { type: "color3", value: [tint[0] * shading.lit.rockTint[0], tint[1] * shading.lit.rockTint[1], tint[2] * shading.lit.rockTint[2]] }
  },
  side: "double"
});

/** Additive camera-facing speed streaks or plasma bolt tracers (a dynamic quad strip rebuilt every frame). */
export const streakSpec = (color: Rgb = [1, 0.82, 0.55], alpha = 0.5): CustomSpec => ({
  glsl: { vertex: STREAK_VERTEX, fragment: STREAK_FRAGMENT },
  wgsl: { vertex: UV_VERTEX_WGSL, fragment: STREAK_FRAGMENT_WGSL },
  uniforms: {
    streakColor: { type: "color3", value: [...color] },
    streakAlpha: { type: "f32", value: alpha }
  },
  transparent: true,
  depthWrite: false,
  blending: "additive",
  side: "double"
});

/**
 * Additive exhaust / spore sprites. `quads` (a requested WebGPU backend) draws them as screen-aligned quads with a WGSL
 * twin (point-quads.ts); the default is the WebGL2 `gl_PointSize` program, unchanged.
 */
export const pointsSpec = (quads = false): CustomSpec => quads
  ? { glsl: { ...POINT_QUAD_SHADERS.glsl }, wgsl: { ...POINT_QUAD_SHADERS.wgsl }, transparent: true, depthWrite: false, blending: "additive", side: "double" }
  : {
    glsl: { vertex: POINTS_VERTEX, fragment: POINTS_FRAGMENT },
    transparent: true,
    depthWrite: false,
    blending: "additive"
  };

/** the drone's contact shadow: an alpha-blended dark blob drawn over the road (HP-08) */
export const blobSpec = (): CustomSpec => ({
  glsl: { vertex: BLOB_VERTEX, fragment: BLOB_FRAGMENT },
  wgsl: { vertex: UV_VERTEX_WGSL, fragment: BLOB_FRAGMENT_WGSL },
  uniforms: { blobAlpha: { type: "f32", value: 0.5 }, blobCore: { type: "f32", value: shading.shade.blobCore } },
  transparent: true,
  depthWrite: false,
  blending: "normal",
  side: "double"
});

/** GU47 IC-18: the ion wake ribbon (additive, no depth write) */
export const wakeSpec = (): CustomSpec => ({
  glsl: { vertex: WAKE_VERTEX, fragment: WAKE_FRAGMENT },
  wgsl: { vertex: WAKE_VERTEX_WGSL, fragment: WAKE_FRAGMENT_WGSL },
  uniforms: { wakeGain: { type: "f32", value: 1.15 } },
  transparent: true,
  depthWrite: false,
  blending: "additive",
  side: "double"
});

/** GU47 IC-24 lane beacons (HDR glow above the bloom threshold) */
export const beaconSpec = (): CustomSpec => ({
  glsl: { vertex: BEACON_VERTEX, fragment: BEACON_FRAGMENT },
  wgsl: { vertex: BEACON_VERTEX_WGSL, fragment: BEACON_FRAGMENT_WGSL },
  uniforms: { ...lightUniforms(), beaconGlow: { type: "f32", value: 1.8 } },
  side: "double"
});

/** Procedural 16^3 cyber-neon strip LUT and 8x4 RGBA8 flipbooks (plasma exhaust & rail sparks). */
export const CYBER_NEON_LUT = createGradingLut("cyber-neon", 16);
export const PLASMA_ATLAS: FlipbookAtlasSpec = createFlipbookAtlas("plasma", [72, 226, 255]);
export const SPARKS_ATLAS: FlipbookAtlasSpec = createFlipbookAtlas("sparks", [255, 178, 72]);

/** Holographic race gantry banner graded through `CYBER_NEON_LUT`. */
export const hologramBannerSpec = (color: Rgb = [0.25, 0.88, 1.0], gain = 1.65): CustomSpec => ({
  glsl: { vertex: HOLO_VERTEX, fragment: HOLO_FRAGMENT },
  wgsl: { vertex: HOLO_VERTEX_WGSL, fragment: HOLO_FRAGMENT_WGSL },
  uniforms: {
    lutMap: { type: "texture2d", value: CYBER_NEON_LUT.texture },
    bannerColor: { type: "color3", value: [...color] },
    bannerGain: { type: "f32", value: gain },
    bannerNear: { type: "vec2", value: [...NEAR_GLOW.banner] }
  },
  transparent: true,
  depthWrite: false,
  blending: "additive",
  side: "double"
});

/** Dual-backend 8x4 sprite-sheet flipbook burst shader sampling `PLASMA_ATLAS` or `SPARKS_ATLAS`. */
export const flipbookBurstSpec = (atlas: FlipbookAtlasSpec = PLASMA_ATLAS, tint: Rgb = [1, 1, 1], gain = 1.75): CustomSpec => ({
  glsl: { vertex: STREAK_VERTEX, fragment: FLIPBOOK_FRAGMENT },
  wgsl: { vertex: UV_VERTEX_WGSL, fragment: FLIPBOOK_FRAGMENT_WGSL },
  uniforms: {
    atlasMap: { type: "texture2d", value: atlas.texture },
    flipTint: { type: "color3", value: [...tint] },
    flipGain: { type: "f32", value: gain },
    flipProgress: { type: "f32", value: 0.25 }
  },
  transparent: true,
  depthWrite: false,
  blending: "additive",
  side: "double"
});

/** 6.4.2 Subtle rising thermal heat-haze shimmer flanking the outer canyon thermal rails. */
export const thermalHazeSpec = (): CustomSpec => ({
  glsl: { vertex: THERMAL_HAZE_VERTEX, fragment: THERMAL_HAZE_FRAGMENT },
  wgsl: { vertex: THERMAL_HAZE_VERTEX_WGSL, fragment: THERMAL_HAZE_FRAGMENT_WGSL },
  uniforms: {
    hazeCenter: { type: "vec3", value: [0, 0, 0] },
    hazeIntensity: { type: "f32", value: 0.65 }
  },
  transparent: true,
  depthWrite: false,
  blending: "additive",
  side: "double"
});

/** 6.4.2 Depth-bouncing incandescent plasma vent sparks erupting along canyon thermal vents. */
export const plasmaSparksSpec = (): CustomSpec => ({
  glsl: { vertex: PLASMA_SPARKS_VERTEX, fragment: PLASMA_SPARKS_FRAGMENT },
  wgsl: { vertex: PLASMA_SPARKS_VERTEX_WGSL, fragment: PLASMA_SPARKS_FRAGMENT_WGSL },
  uniforms: {
    sparkCenter: { type: "vec3", value: [0, 0, 0] },
    sparkBoost: { type: "f32", value: 0 }
  },
  transparent: true,
  depthWrite: false,
  blending: "additive",
  side: "double"
});

export const allProgramSpecs = (): readonly { readonly name: string; readonly spec: CustomSpec }[] => [
  ...withShading(LOOKS.twilight, () => [{ name: "road-twilight", spec: roadSpec() }, { name: "sky-twilight", spec: skySpec() }, { name: "terrain-twilight", spec: terrainSpec(80) }]),
  { name: "road", spec: roadSpec() },
  { name: "solid", spec: solidSpec([0.5, 0.5, 0.5]) },
  { name: "solid-glow", spec: solidSpec([0.5, 0.5, 0.5], [1, 0.8, 0.4], 1.4) },
  { name: "solid-additive", spec: solidSpec([0.5, 0.9, 0.8], [0.5, 0.9, 0.8], 1, { transparent: true, blending: "additive", depthWrite: false }) },
  { name: "veil-gate", spec: veilSpec([0.6, 0.9, 1], "gate") },
  { name: "veil-pad", spec: veilSpec([1, 0.7, 0.2], "pad") },
  { name: "sky", spec: skySpec() },
  { name: "terrain", spec: terrainSpec(80, [1, 1, 1]) },
  { name: "streak", spec: streakSpec() },
  { name: "points", spec: pointsSpec() },
  { name: "points-quads", spec: pointsSpec(true) },
  { name: "blob", spec: blobSpec() },
  { name: "wake", spec: wakeSpec() },
  { name: "hologram-banner", spec: hologramBannerSpec() },
  { name: "flipbook-plasma", spec: flipbookBurstSpec(PLASMA_ATLAS) },
  { name: "flipbook-sparks", spec: flipbookBurstSpec(SPARKS_ATLAS) },
  { name: "thermal-haze", spec: thermalHazeSpec() },
  { name: "plasma-sparks", spec: plasmaSparksSpec() },
  ...withShading(LOOKS.twilight, () => [{ name: "beacon-twilight", spec: beaconSpec() }])
];

/** builds specs under one look row and restores the previous one (tests bake both looks) */
export function withShading<T>(row: HeatsinkLookRow, build: () => T): T {
  const prev = shading;
  shading = row;
  try { return build(); } finally { shading = prev; }
}
