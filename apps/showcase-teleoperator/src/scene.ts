import { camera, defineAuraAssets, effects, environments, game, geometry, instances, lights, material, model, primitives, scene, sky, surfaces, text3D, type AuraModelMaterialOverride, type AuraTransformSpec } from "@aura3d/engine";
import { MESHY_ASSETS } from "./meshy-assets";
import type { GridAssetKey } from "./aura-assets";
import {
  beaconDiscGeometrySpec,
  beaconRingGeometrySpec,
  buildCoitTowerLandmarkNode,
  buildSkylineTowerNode,
  buildStreetBuildingNode,
  buildSuspensionBridgeSpanNode,
  buildSuspensionBridgeTowerNode,
  curbBollardGeometrySpec,
  INSTANCED_STREET_MATERIALS,
  podSensorHousingGeometrySpec,
  podSensorLaserGeometrySpec,
  podTurretMaterial,
  signalArmGeometrySpec,
  signalLightGeometrySpec,
  signalPoleGeometrySpec,
  streetLampGlobeGeometrySpec,
  streetLampPoleGeometrySpec,
  streetTreeCrownGeometrySpec
} from "./art/proceduralModels";
import { wheelPoolNode } from "./wheels";
import { walkerNodes } from "./walkers";
import { buildIdolCommuterNode, buildIdolFerryTerminalNode, buildIdolPyramidTowerNode, buildIdolParkedPool, buildIdolStreetTreePool, buildIdolPlayableCarNode, buildIdolRivalCarNode, buildIdolTrafficCarNode } from "./art/idolModels";
import { BRAKE_RED, KEY_SHADOW, SODIUM, SKY_LOOKS, hdriUrl, keyLightPosition, type HdriId, type SkyLook } from "./look";
import { RIVALS, TRAFFIC_SPECS } from "./sim";
import { MANHOLES, createBeaconRippleAtlas, createBeaconRippleTexture } from "./vfx";
import { TAIL_TRAIL_CAPACITY, TAIL_TRAIL_ID, tailTrailMaterial } from "./tailTrails";
import { CATENARY, CURB_BOLLARD_OFFSETS, DISTRICTS, PARKED, SIGN, SIGN_SLOTS, TREE_CROWN_LOBES, crossStreetName, signNodeId } from "./dressing";
import { CAR_DRAW_Z, CURB_BEACON_X, PLAYABLE_FLEET, PLAYABLE_IDS, SCENE_CAM_FOV_DEG, SCENE_CAM_POS, SCENE_CAM_TARGET, type PlayableCarId, type Vec3, type WeatherPreset } from "./rules";
import { labCameraOptions, readLabFlags } from "../../showcase-port-shared/lab-flags";
import { dualEnergyFieldSpec } from "../../showcase-port-shared/dual-shaders";
import { WGSL_CLIP, WGSL_MATH, wgslStage } from "../../showcase-port-shared/wgsl-twins";

export const HIDDEN_SCALE: Vec3 = [0.0001, 0.0001, 0.0001];
/** GD-16 waiting passenger (rigged): node id, the one clip it ships and its kerb facing (toward the avenue and the approaching car). */
export const PASSENGER_NODE = "taxi-passenger";
export const PASSENGER_CLIP = "wave";
export const PASSENGER_YAW = -0.55;
export const PASSENGER_HEIGHT = 1.72;
export const HIDDEN_POS: Vec3 = [0, -90, 140];
export const DASH_ROWS = 14;
export const DASH_STRIDE_Z = 14;
export const DASH_LINES_X = [-5.4, 5.4] as const;
export const INTERSECTION_COUNT = 3;
export const BUILDING_PAIRS = 8;
export const BUILDING_STRIDE_Z = 34;
export const LAMP_PAIRS = 6;
export const LAMP_STRIDE_Z = 38;
export const PATH_RIBBON_COUNT = 9;

/** Road strips: long boxes that run the length of the avenue. Their world x goes through `viewX` every frame (C2). */
export const ROAD_STRIPS: ReadonlyArray<{ readonly id: string; readonly x: number; readonly y: number }> = [
  { id: "sf-avenue-asphalt", x: 0, y: -0.06 },
  { id: "sf-wet-gutter-l", x: -9.45, y: 0.006 },
  { id: "sf-wet-gutter-r", x: 9.45, y: 0.006 },
  { id: "sf-center-yellow-l", x: -0.18, y: 0.014 },
  { id: "sf-center-yellow-r", x: 0.18, y: 0.014 },
  { id: "sf-cable-rail-1", x: -3.8, y: 0.016 },
  { id: "sf-cable-rail-2", x: -2.6, y: 0.016 },
  { id: "sf-cable-rail-3", x: 2.8, y: 0.016 },
  { id: "sf-cable-rail-4", x: 4.0, y: 0.016 },
  { id: "sf-curb-left", x: -10.8, y: 0.11 },
  { id: "sf-curb-right", x: 10.8, y: 0.11 },
  { id: "sf-sidewalk-left", x: -15.2, y: 0.09 },
  { id: "sf-sidewalk-right", x: 15.2, y: 0.09 }
];

// Street-front building models (facade on +Z in the file). Left blocks are yawed +90 degrees and right blocks -90 degrees so
// the facade faces the road; "depth" runs along the file's z axis (away from the road) and "frontage" along its x axis.
export const BUILDING_SPECS = [
  { key: "gridBldgVictorian", x: 0.951, y: 1.812, z: 2 },
  { key: "gridBldgGlassTower", x: 0.844, y: 1.902, z: 0.87 },
  { key: "gridBldgMidrise", x: 1.85, y: 1.893, z: 1.641 },
  { key: "gridBldgArtDeco", x: 0.952, y: 1.902, z: 0.951 },
  { key: "gridBldgNew1", x: 1.8926, y: 1.4001, z: 1.8972 },
  { key: "gridBldgNew2", x: 1.7699, y: 1.8896, z: 0.7724 }
] as const satisfies ReadonlyArray<{ key: GridAssetKey; x: number; y: number; z: number }>;
const BUILDING_ROAD_EDGE_X = 19.5;
const BUILDING_MAX_DEPTH = 24;
const BUILDING_MAX_FRONTAGE = 30;

export function buildingLayout(spec: (typeof BUILDING_SPECS)[number], targetHeight: number): { scale: number; maxDim: number; centerX: number; height: number } {
  const scale = Math.min(targetHeight / spec.y, BUILDING_MAX_DEPTH / spec.z, BUILDING_MAX_FRONTAGE / spec.x);
  return { scale, maxDim: Math.max(spec.x, spec.y, spec.z) * scale, centerX: BUILDING_ROAD_EDGE_X + (spec.z * scale) / 2, height: spec.y * scale };
}
export const buildingLayoutLeft = (i: number) => buildingLayout(BUILDING_SPECS[i % BUILDING_SPECS.length]!, 18 + ((i * 7) % 22));
export const buildingLayoutRight = (i: number) => buildingLayout(BUILDING_SPECS[(i + 1) % BUILDING_SPECS.length]!, 20 + ((i * 11) % 24));

// Procedural multi-material SF facades (`art/proceduralModels.ts`) need zero network GLB probes; kept as an async no-op for `main.ts`.
export async function probeBuildingModels(): Promise<void> {}

const MESHY_SF_BUILDINGS = [
  MESHY_ASSETS.gdSfVictorian,
  MESHY_ASSETS.gdSfBrownstone,
  MESHY_ASSETS.gdSfOfficeTower
] as const;

function buildingNode(_spec: (typeof BUILDING_SPECS)[number], name: string, lay: ReturnType<typeof buildingLayout>, _look: SkyLook, x: number, z: number, seed: number) {
  const asset = MESHY_SF_BUILDINGS[Math.abs(seed) % MESHY_SF_BUILDINGS.length]!;
  return model(asset, {
    name,
    targetHeight: lay.height,
    role: "setDressing",
    castShadow: false,
    receiveShadow: true
  })
    .position(x, 0, z)
    .rotate(0, x < 0 ? Math.PI / 2 : -Math.PI / 2, 0)
    .runtime(game.runtimeNode(name));
}

export const PLAYER_ASSET: Readonly<Record<PlayableCarId, GridAssetKey>> = {
  cruiser: "gridCruiser",
  coupe: "gridCoupe",
  truck: "gridTruck",
  gt: "gridGt",
  interceptor: "gridInterceptor"
};

interface WeatherLook {
  /** Clear colour behind the sky node (shown only if the sky node does not draw). */
  readonly sky: string;
  readonly label: string;
}

/**
 * Clear colour per sky. GU47 GD-01/GD-04/GD-08: the lights (IBL, key, hemisphere), the sky and the post stack come from
 * the look table (`SKY_LOOKS` in look.ts), not from a `looks.preset`, a box sky or a sun sphere.
 */
export const WEATHER: Readonly<Record<WeatherPreset, WeatherLook>> = {
  noon: { sky: "#69abe0", label: "Sunny noon" },
  golden: { sky: "#c98a5a", label: "Marine dusk" },
  fog: { sky: "#94a3b8", label: "Marine fog" },
  night: { sky: "#0d1424", label: "Sodium night" }
};

/** Image-based fill per sky (E-A catalogue HDRIs, `/hdri/<id>_1k.hdr`); never the visible background (GD-01). */
export const SKY_HDRI = defineAuraAssets({
  gridHdriDusk: { type: "texture", format: "hdr", url: hdriUrl("belfast_sunset_puresky") },
  gridHdriNoon: { type: "texture", format: "hdr", url: hdriUrl("outdoor-midday") },
  gridHdriFog: { type: "texture", format: "hdr", url: hdriUrl("autumn_field_puresky") },
  gridHdriNight: { type: "texture", format: "hdr", url: hdriUrl("cobblestone_street_night") }
});
const HDRI_BY_ID: Readonly<Record<HdriId, keyof typeof SKY_HDRI>> = {
  belfast_sunset_puresky: "gridHdriDusk",
  "outdoor-midday": "gridHdriNoon",
  autumn_field_puresky: "gridHdriFog",
  cobblestone_street_night: "gridHdriNight"
};

/**
 * GD-01: the explicit rig of one sky in place of `looks.preset`: the sky's own HDRI as IBL fill, one shadowed key on the
 * visible sun's ray (2048 map, 3 cascades, PCSS) and a hemisphere. No ambient light and no coloured fill point (the old
 * teal fill leaked the objective colour into the noon light).
 */
export function skyRig(look: SkyLook) {
  return [
    environments.hdri({ name: `grid ibl ${look.hdri.id}`, texture: SKY_HDRI[HDRI_BY_ID[look.hdri.id]], intensity: look.hdri.intensity, rotation: (look.hdri.rotationDeg * Math.PI) / 180, background: false }),
    lights.hemisphere({ name: "grid hemisphere", skyColor: look.hemisphere.sky, groundColor: look.hemisphere.ground, intensity: look.hemisphere.intensity }),
    lights.directional({ name: "grid key light", color: look.key.color, intensity: look.key.intensity, position: keyLightPosition(look), target: [0, 0, 0], shadow: KEY_SHADOW })
  ] as const;
}

/**
 * GD-04: the real sky of one row (E-G sky node, A3D_QR_VFX_SKY): a dusk gradient `#2b3a55` to `#f2a65e` with the low sun,
 * a Preetham noon (turbidity 3), a grey fog gradient, a dark night gradient with a sodium horizon band and typed stars.
 * The sun disc sits on the key light's ray. The HDRI stays the IBL (`captureEnvironment: false`).
 */
export function skyNode(look: SkyLook) {
  const baseSun = { elevationDeg: look.sun.elevationDeg, azimuthDeg: look.sun.azimuthDeg, color: look.sun.color, intensity: look.sun.intensity, discSize: look.sun.discSize };
  const spec = look.sky;
  if (spec.model === "preetham") {
    return sky.preetham({ name: "grid sky", sun: baseSun, turbidity: spec.turbidity, rayleigh: spec.rayleigh, mieCoefficient: spec.mieCoefficient, mieDirectionalG: spec.mieDirectionalG, groundColor: spec.groundColor, captureEnvironment: false, affectsFog: true });
  }
  const sun = {
    ...baseSun,
    ...(spec.sunGlow ? { glow: spec.sunGlow } : {}),
    ...(spec.sunDiscIntensity !== undefined ? { discIntensity: spec.sunDiscIntensity } : {})
  };
  return sky.gradient({
    name: "grid sky",
    style: spec.style,
    zenith: spec.zenith,
    horizon: spec.horizon,
    ground: spec.ground,
    mid: spec.mid,
    zenithBlend: spec.zenithBlend,
    groundBlend: spec.groundBlend,
    haze: spec.haze,
    dither: spec.dither,
    ...(look.sun.intensity > 0 ? { sun } : {}),
    ...(spec.bands ? { bands: spec.bands } : {}),
    ...(spec.stars ? { stars: spec.stars } : {}),
    captureEnvironment: false,
    affectsFog: true
  });
}

/**
 * GD-05: crisp linear distance fog (`near >= 150, far >= 520, maxOpacity <= 0.28`, A3D_QR_VFX_FOG) with zero
 * uniform height-fog wash over the foreground or midground street. The marine deck aloft is drawn separately by
 * the sensor pass (`scanPulse.ts`).
 */
export function marineHaze(look: SkyLook) {
  const f = look.fog;
  const spec: Record<string, unknown> = {
    name: "grid marine haze",
    mode: "linear",
    color: f.color,
    near: f.near,
    far: f.far,
    maxOpacity: f.maxOpacity,
    affectsBackground: false
  };
  return effects.fog(spec as Parameters<typeof effects.fog>[0]);
}

/**
 * GD-06: god rays down the avenue on Marine dusk and Marine fog (`look.godRays`; none at noon or night): the E-C
 * volumetric-fog inscatter (the bridge aims the shafts along the key light) with `godRayDensity` 0.08. The post tiers drop it below
 * High (PRD 6.4). +2 draws max (inscatter + composite).
 */
export function godRayNodes(look: SkyLook) {
  if (!look.godRays) return [];
  return [
    effects.volumetricFog({ name: "grid god rays", density: look.godRays.density, color: look.godRays.color, intensity: look.godRays.intensity, godRayDensity: look.godRays.density })
  ];
}

/**
 * GD-10: contact shadows under the cars and an explicit SSAO (the old look preset's AO went with looks.preset). Low tier
 * drops AO (PRD 6.4); contact shadows follow the shadowed key.
 */
export function groundingNodes() {
  return [
    // 6.0 uplift: production-strength grounding: longer contact shadows and full-strength GTAO over a 2.6 m radius so cars,
    // kerbs, lamp posts and facade reveals sit in the street instead of floating on it.
    effects.contactShadows({ length: 0.9, thickness: 0.14, steps: 16, intensity: 1, lights: "shadowed" }),
    // 6.0 pass 2: AO intensity above 1 is an exponent on visibility in 6.0 (pass 1 was capped at 1): 2 deepens the kerbs,
    // wheel arches, doorways and facade reveals without greying the open asphalt.
    effects.ambientOcclusion({ name: "grid ao", intensity: 2, radius: 2.6, falloff: 0.8, density: 0.64, color: "#05080d", multiBounce: false })
  ];
}

/**
 * GD-07: a thin drizzle over Sodium night (`street.drizzle`) so the wet asphalt (roughness 0.22 from the look table)
 * has a cause. Secondary on purpose: Lamplight Line owns rain. Reduced motion halves the particles (PRD 6.3).
 */
export const DRIZZLE = { intensity: 0.16, density: 0.22, particles: 900, color: "#c8d2dc" } as const;
export function drizzleNodes(look: SkyLook, motionOk = true) {
  if (!look.street.drizzle) return [];
  return [effects.rain({ name: "grid drizzle", intensity: DRIZZLE.intensity, density: DRIZZLE.density, color: DRIZZLE.color, particleCount: Math.round(DRIZZLE.particles * (motionOk ? 1 : 0.5)), splashes: false, mist: false })];
}

/**
 * GD-07: screen-space reflections on the wet Sodium night asphalt (eint EC-6), in place of the box probe: a probe
 * rendered once would freeze the lamp reflections while the street scrolls past the fixed camera, and one refreshed
 * every few frames costs six scene renders. The asphalt roughness (0.22) sits under the 0.4 fade so the road reflects;
 * cars and facades stay matte. One post stage, no scene draws; the post tiers drop it below High (PRD 6.4).
 */
// 6.0 pass 2: 0.62 -> 0.85; SSR now reads per-pixel roughness, so only the damp asphalt (0.2 dusk, 0.22 night) mirrors.
export const WET_SSR = { maxDistance: 32, roughness: 0.42, thickness: 0.28, intensity: 0.85 } as const;
export function wetReflectionNodes(look: SkyLook) {
  // Marine dusk (asphalt roughness 0.30) and Sodium night (0.22 + drizzle) reflect sunset, sodium pools and beacons via SSR.
  if (!look.street.drizzle && look.street.asphalt.roughness >= 0.4) return [];
  return [effects.screenSpaceReflections({ name: "grid wet ssr", ...WET_SSR })];
}

/**
 * GD-08: the post stack of one row: cinematic bloom (noon threshold 0.95 keeps the white pod out of it, fog low, night 0.55),
 * linear HDR grade (contrast, saturation, white balance) and subtle remote-feed vignette + grain.
 */
export function skyPost(look: SkyLook) {
  const g = look.grade;
  return [
    effects.bloom({ name: "grid bloom", intensity: look.bloom.intensity, threshold: look.bloom.threshold, radius: look.bloom.radius, knee: 0.55, clampLuminance: 18 }),
    effects.colorGrade({ name: "grid grade", contrast: g.contrast, saturation: g.saturation, temperature: g.temperature, tint: g.tint, ...(g.lift === undefined ? {} : { lift: g.lift }) }),
    effects.vignette({ name: "grid vignette", intensity: look.vignette, smoothness: 2 }),
    effects.filmGrain({ name: "grid feed grain", intensity: look.grain, size: 1.4 })
  ] as const;
}

/**
 * GD-08: output settings of one row for `app.setOutput`. `supported` lists the operators the renderer reported; Marine
 * dusk asks for AgX and falls back to ACES where AgX is not available.
 */
export function skyOutput(look: SkyLook, supported?: readonly string[]): { readonly toneMapping: "agx" | "aces"; readonly exposure: number } {
  const wanted = look.output.toneMapping;
  const toneMapping = supported === undefined || supported.includes(wanted) ? wanted : look.output.fallback;
  return { toneMapping, exposure: look.output.exposure };
}

/** GD-03 headlight spots: the pair of spots ahead of the player car (2 of the GD-20 cap of 2 spots). */
export const HEADLIGHT = { color: "#fff1d6", intensity: 34, angle: 0.42, penumbra: 0.55, distance: 34, aheadM: 18, heightM: 0.7, spreadM: 0.62 } as const;
export const HEADLIGHT_IDS = ["player-headlight-l", "player-headlight-r"] as const;

/** Headlight spot position and aim for a car whose nose sits at view (x, z). */
export function headlightPose(side: -1 | 1, carX: number, noseZ: number, y = 0): { position: [number, number, number]; target: [number, number, number] } {
  const x = carX + side * HEADLIGHT.spreadM;
  return { position: [x, y + HEADLIGHT.heightM, noseZ], target: [x + side * 0.6, y, noseZ - HEADLIGHT.aheadM] };
}

/**
 * GD-03 tail and brake lamps. The car GLBs carry no lamp material (`assets inspect`: veh-body/trim/glass/... or one
 * BakedMaterial), so the lamps are an instanced pair of emissive bars at the rear corners (+1 draw) until WP-36 retextures
 * the rear lamps; the material changes only when the sim's read-only `brakeLamp` flag flips.
 * GU47(WP-36): swap to `materials.setEmissive("<rear-lamp material>", BRAKE_RED, ...)` on the retextured cars.
 */
export const TAIL_LAMP = { size: [0.3, 0.08, 0.04] as [number, number, number], heightFrac: 0.52, spreadFrac: 0.36, tail: 1.0, brake: 3.8 } as const;
export function tailLampMaterial(look: SkyLook, braking: boolean) {
  const lit = braking ? TAIL_LAMP.brake : TAIL_LAMP.tail * Math.max(0.35, look.street.headlights);
  return material.emissive({ color: "#b81812", emissive: BRAKE_RED, emissiveIntensity: lit, roughness: 0.12, practical: true });
}

/** GD-03: the two headlight spots of one sky (none at noon: `street.headlights` is 0). */
export function headlightNodes(look: SkyLook) {
  if (look.street.headlights <= 0) return [];
  return HEADLIGHT_IDS.map((id, i) => {
    const pose = headlightPose(i === 0 ? -1 : 1, 0, CAR_DRAW_Z - 2.3);
    return lights
      .spot({ name: id, position: pose.position, target: pose.target, angle: HEADLIGHT.angle, penumbra: HEADLIGHT.penumbra, distance: HEADLIGHT.distance, intensity: HEADLIGHT.intensity * look.street.headlights, color: HEADLIGHT.color })
      .runtime(game.runtimeNode(id));
  });
}

/**
 * GD-02/GD-20: sodium point lights on the nearest street lamps. The art direction caps non-key lights at 6
 * (defineArtDirection): hemisphere + 2 headlight spots leave 3 sodium points (night 3, dusk and fog 2).
 */
export const SODIUM_POINT_MAX = 3;
export const SODIUM_RANGE_M = 18;
export const sodiumPointIds = (look: SkyLook): string[] => Array.from({ length: Math.min(SODIUM_POINT_MAX, look.street.sodiumPoints) }, (_, i) => `sf-sodium-${i}`);
export function sodiumPointNodes(look: SkyLook) {
  return sodiumPointIds(look).map((id, i) =>
    lights.point({ name: id, position: [i % 2 === 0 ? -10.8 : 10.8, 6.1, -20 - i * LAMP_STRIDE_Z], power: look.street.sodiumPower, distance: SODIUM_RANGE_M, decay: 2, color: SODIUM }).runtime(game.runtimeNode(id))
  );
}

/**
 * GD-02: the lamps a sodium point should sit on this frame: the nearest lamp globes in front of the camera (view z), both
 * sides, nearest first. `lampZ` are the view z of the lamp rows, `x` the globe offset from the avenue centre.
 */
export function nearestLamps(lampZ: readonly number[], count: number, x = 10.8, maxZ = 6): [number, number][] {
  const lamps = lampZ.filter((z) => z <= maxZ).flatMap((z) => [[-x, z], [x, z]] as [number, number][]);
  return lamps.sort((a, b) => b[1] - a[1]).slice(0, count);
}

/**
 * GD-02 window glow, interim: every facade GLB has one baked material and no window mask, so the glow is a warm emissive
 * lift of the whole facade (`street.windowGlow`, 0 at noon). GU47(WP-36): an emissive window map on the 4 retextured
 * facades replaces it.
 */
export const WINDOW_GLOW = { color: SODIUM, intensity: 0.16 } as const;
export const windowGlowOverride = (look: SkyLook) => ({ emissive: WINDOW_GLOW.color, emissiveIntensity: WINDOW_GLOW.intensity * look.street.windowGlow }) as const;

type CarOverrides = readonly AuraModelMaterialOverride[];
/**
 * GD-11 vehicle materials as per-material overrides (no whole-model `setMaterial`). The robotaxi pod (`veh-*` materials
 * from `assets inspect`): pearl clearcoat body, dark glass, black trim and sensor dome; tyres and rims keep their paint.
 * The baked single-material cars get a muted clearcoat; the truck is brushed steel and Kaya's coupe champagne (both used
 * to be whole-model swaps). The fare-lit teal strip needs a strip material on the pod: GU47(WP-36) pod retexture.
 */
export const POD_MATERIALS: CarOverrides = [
  // Aura3D 5.7.1 clearcoat dielectric pearl body + clean studioGlass roof (roughness: 0.08) so sky reflections stay sharp without IBL mottling.
  { target: "veh-body", color: "#e4e8ec", colorMode: "replace", roughness: 0.2, metallic: 0.05, clearcoat: 1, clearcoatRoughness: 0.07, envMapIntensity: 0.72 },
  { target: "veh-glass", color: "#0d1218", colorMode: "replace", roughness: 0.08, metallic: 0.04, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 0.62 },
  { target: ["veh-trim", "veh-cabin"], color: "#14171c", colorMode: "replace", roughness: 0.36, metallic: 0.12 }
];
/**
 * Aura3D 5.7.1: dielectric clearcoat parity on `gdCruiserPodW3` (clears 0.99 metallic darkening & mottled roof sheen).
 */
export const POD_LIVERY: CarOverrides = [{ roughness: 0.22, metallic: 0.06, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 0.7 }];
export const MUTED_CLEARCOAT: CarOverrides = [{ metallic: 0.06, clearcoat: 0.75, clearcoatRoughness: 0.1, roughness: 0.34 }];
export const TRUCK_STEEL: CarOverrides = [{ color: "#cbd5e1", colorMode: "multiply", metallic: 0.72, roughness: 0.24, clearcoat: 0.45, clearcoatRoughness: 0.14 }];
export const RIVAL_CHAMPAGNE: CarOverrides = [{ color: "#e8c27a", colorMode: "multiply", metallic: 0.18, roughness: 0.24, clearcoat: 0.95, clearcoatRoughness: 0.07 }];

/** GD-11: overrides for one model asset key (`undefined`: leave the GLB as authored, e.g. the cable car). */
export function carMaterialOverrides(asset: GridAssetKey, role: "player" | "rival" | "traffic", rivalIndex = -1): CarOverrides | undefined {
  if (asset === "gridCruiser") return POD_LIVERY;
  if (asset === "gridRivalCruiser") return POD_MATERIALS;
  if (asset === "gridTruck") return TRUCK_STEEL;
  if (role === "rival" && rivalIndex === 1) return RIVAL_CHAMPAGNE;
  if (asset === "gridCablecar") return undefined;
  return MUTED_CLEARCOAT;
}

/**
 * GD-13 road tiles (interim, no textures): the avenue reads as 14 m concrete-and-asphalt bays recycled on the dash stride,
 * so the street visibly moves under the car. Two instanced nodes (+2 draws): repair patches in a second asphalt tone on
 * alternating bays and lanes, and tar-sealed expansion joints across the full width at every bay. The CC0 asphalt, paver
 * and granite texture sets are an asset need (ambientcg Road/Asphalt/PavingStones at 1k) for the admission pass.
 */
export const ROAD_TILE = { strideZ: DASH_STRIDE_Z, rows: DASH_ROWS, patch: [4.6, 0.006, 6.2] as [number, number, number], joint: [21.4, 0.006, 0.14] as [number, number, number] } as const;
/** Lane centres (x) that carry patches, in an order that never repeats on two neighbouring bays. */
export const PATCH_LANES = [-7.6, 3.2, -2.9, 7.8] as const;
/** Patch and joint transforms (sim world space: x, z) for the bays starting at `baseZ`. Deterministic in the bay index. */
export function roadTileLayout(baseZ: number): { patches: [number, number][]; joints: number[] } {
  const patches: [number, number][] = [];
  const joints: number[] = [];
  for (let i = 0; i < ROAD_TILE.rows; i++) {
    const z = baseZ - i * ROAD_TILE.strideZ;
    joints.push(z);
    const bay = Math.round(z / ROAD_TILE.strideZ);
    if (bay % 2 === 0) patches.push([PATCH_LANES[((bay / 2) % PATCH_LANES.length + PATCH_LANES.length) % PATCH_LANES.length]!, z - ROAD_TILE.strideZ / 2]);
  }
  return { patches, joints };
}
export function roadTileMaterials(look: SkyLook) {
  const wet = look.street.asphalt.roughness < 0.4;
  return {
    patch: material.pbr({ color: "#2b3038", roughness: wet ? 0.3 : 0.9, metalness: 0.04 }),
    joint: material.pbr({ color: "#0e1014", roughness: wet ? 0.2 : 0.6, metalness: 0.02 })
  };
}

/**
 * Renderer options for the mount. The game is tuned and captured at the "high" tier on every device,
 * so it asks for that tier explicitly in object form: same tier as the old `quality: "high"` string,
 * without the engine's RENDERER_QUALITY_STRING diagnostic warning.
 */
export const GRID_DISPATCH_RENDERER = { quality: { tier: "high" } } as const;

/**
 * GD-00: quality-rebuild flags in record form. A3D_QR_GAME stays on as before; the sky and fog node handlers
 * (A3D_QR_VFX_SKY, A3D_QR_VFX_FOG) are named explicitly so the marine-layer sky and height fog never depend on a
 * registry default. Both are default-on today, so the resolved flag set equals the old `["game"]` list
 * (tests/unit/teleoperator/look.test.ts).
 */
export const GRID_DISPATCH_FLAGS = { A3D_QR_GAME: true, A3D_QR_VFX_SKY: true, A3D_QR_VFX_FOG: true } as const;

const placed = (items: ReadonlyArray<readonly [number, number, number]>): AuraTransformSpec[] => items.map(([x, y, z]) => ({ position: [x, y, z] }));

/** Paired GLSL + WGSL holographic scanline energy material for the kerb beacon column (`dualEnergyFieldSpec`). */
export function beaconEnergyMaterial(mode: "pickup" | "dropoff", opacity = 0.72) {
  const pickup = mode === "pickup";
  return material.custom(
    dualEnergyFieldSpec({
      coreColor: pickup ? [0.06, 0.62, 0.56] : [0.85, 0.45, 0.08],
      edgeColor: pickup ? [0.42, 0.96, 0.89] : [1.0, 0.82, 0.36],
      pulseSpeed: 3.1,
      scanScale: 0.95,
      opacity
    })
  );
}

let ripplePickupTex: ReturnType<typeof createBeaconRippleTexture> | null = null;
let rippleDropoffTex: ReturnType<typeof createBeaconRippleTexture> | null = null;

/** Paired GLSL + WGSL 8x4 procedural ripple flipbook decal on the damp kerb asphalt (`createBeaconRippleTexture`). */
export function beaconRippleMaterial(mode: "pickup" | "dropoff") {
  const atlasTex =
    mode === "pickup"
      ? (ripplePickupTex ??= createBeaconRippleTexture([63, 214, 198]))
      : (rippleDropoffTex ??= createBeaconRippleTexture([255, 179, 71]));
  const tint: [number, number, number] = mode === "pickup" ? [0.25, 0.88, 0.8] : [1.0, 0.7, 0.28];
  const glslVertex = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;
  const glslFragment = /* glsl */ `
in vec2 vUv;
out vec4 outColor;
void main() {
  float f = mod(floor(uTime * 18.0), 32.0);
  vec2 cell = vec2(mod(f, 8.0), floor(f / 8.0));
  vec2 uvCell = (cell + clamp(vUv, 0.02, 0.98)) * vec2(0.125, 0.25);
  vec4 s = texture(rippleAtlas, uvCell);
  float edge = 1.0 - smoothstep(0.42, 0.5, length(vUv - vec2(0.5)));
  float a = clamp(s.a * edge * 0.92, 0.0, 0.95);
  outColor = vec4(rippleTint * (1.35 + s.rgb * 0.9) * a, a);
}`;
  const wgslVertex = wgslStage([WGSL_CLIP], /* wgsl */ `
struct RippleVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vUv: vec2<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(2) a_uv: vec2<f32>) -> RippleVarying {
  var out: RippleVarying;
  out.vUv = a_uv;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);
  const wgslFragment = wgslStage([WGSL_MATH], /* wgsl */ `
@fragment fn fs_main(@location(0) vUv: vec2<f32>) -> @location(0) vec4<f32> {
  let f = floor(aura.u_time * 18.0) % 32.0;
  let colIdx = f - floor(f / 8.0) * 8.0;
  let rowIdx = floor(f / 8.0);
  let uvCell = (vec2<f32>(colIdx, rowIdx) + clamp(vUv, vec2<f32>(0.02), vec2<f32>(0.98))) * vec2<f32>(0.125, 0.25);
  let s = textureSample(u_rippleAtlasTexture, u_rippleAtlasSampler, uvCell);
  let edge = 1.0 - smoothstep(0.42, 0.5, length(vUv - vec2<f32>(0.5)));
  let a = clamp(s.a * edge * 0.92, 0.0, 0.95);
  return vec4<f32>(aura.u_rippleTint * (1.35 + s.rgb * 0.9) * a, a);
}`);
  return material.custom({
    glsl: { vertex: glslVertex, fragment: glslFragment },
    wgsl: { vertex: wgslVertex, fragment: wgslFragment },
    uniforms: {
      rippleTint: { type: "color3", value: tint },
      rippleAtlas: { type: "texture2d", value: atlasTex }
    },
    transparent: true,
    depthWrite: false,
    side: "double"
  });
}

/** Calibrated subtle horizontal anamorphic streaks for Sodium Avenue street lamps. */
export function createSodiumAnamorphicFlare() {
  return effects.anamorphicFlare({
    name: "sodium avenue anamorphic flare",
    intensity: 0.12,
    threshold: 1.85,
    streakLength: 0.2,
    ghostIntensity: 0.06,
    haloIntensity: 0.04,
    chromaticFringe: 0.003
  });
}

export function buildGridDispatchScene(weather: WeatherPreset, opts: { readonly motionOk?: boolean } = {}): ReturnType<typeof scene> {
  const w = WEATHER[weather];
  const look = SKY_LOOKS[weather];
  const s = scene()
    .background(w.sky)
    .camera(camera.perspective({ ...labCameraOptions(readLabFlags(), "reversed"), fov: SCENE_CAM_FOV_DEG, near: 0.25, far: 620, position: SCENE_CAM_POS, target: SCENE_CAM_TARGET }))
    // No ambient light: the sky's HDRI fills the shadows, and an extra ambient blew out the white hero car (C14).
    .addMany([...skyRig(look)])
    .add(marineHaze(look))
    .addMany([...godRayNodes(look)])
    .addMany([...drizzleNodes(look, opts.motionOk ?? true), ...wetReflectionNodes(look)])
    .addMany([...groundingNodes()])
    .addMany([...skyPost(look)]);

  // 1. Ground, bay, avenue asphalt, centre line, cable-car rails, kerbs and pavements
  const brassRailMat = material.pbr({ color: "#b59449", metalness: 0.82, roughness: 0.28 });
  const graniteCurbMat = material.pbr({ color: "#94a3b8", roughness: 0.72, metalness: 0.08 });
  const sidewalkMat = material.pbr({ color: "#475569", roughness: 0.85, metalness: 0.05 });
  const yellowMat = material.emissive({ color: "#fbbf24", emissive: "#f59e0b", emissiveIntensity: 0.42 });
  const wetGutterMat = surfaces.wetPavement({
    substrate: "asphalt",
    wetness: 0.65,
    puddleCoverage: 0.4,
    rainRipples: true
  });
  const stripSize: Record<string, [number, number, number]> = {
    "sf-avenue-asphalt": [21.6, 0.12, 420],
    "sf-wet-gutter-l": [2.2, 0.012, 420],
    "sf-wet-gutter-r": [2.2, 0.012, 420],
    "sf-center-yellow-l": [0.12, 0.02, 420],
    "sf-center-yellow-r": [0.12, 0.02, 420],
    "sf-curb-left": [0.45, 0.22, 420],
    "sf-curb-right": [0.45, 0.22, 420],
    "sf-sidewalk-left": [8.5, 0.18, 420],
    "sf-sidewalk-right": [8.5, 0.18, 420]
  };
  const stripMat = (id: string) =>
    id === "sf-avenue-asphalt" ? material.pbr({ color: look.street.asphalt.color, roughness: look.street.asphalt.roughness, metalness: 0.08 })
      : id.startsWith("sf-wet-gutter") ? wetGutterMat
        : id.startsWith("sf-center-yellow") ? yellowMat
          : id.startsWith("sf-cable-rail") ? brassRailMat
            : id.startsWith("sf-curb") ? graniteCurbMat
              : sidewalkMat;
  s.addMany([
    primitives.box({ name: "sf-peninsula-ground", size: [1400, 0.2, 620], material: material.pbr({ color: look.street.ground, roughness: 0.94 }), castShadow: false, receiveShadow: true }).position(0, -0.25, -180).runtime(game.runtimeNode("sf-peninsula-ground")),
    primitives.box({ name: "sf-bay-water", size: [1400, 0.08, 220], material: material.pbr({ color: look.street.water, roughness: 0.22, metalness: 0.45 }), castShadow: false, receiveShadow: false }).position(0, -0.1, -330).runtime(game.runtimeNode("sf-bay-water")),
    ...ROAD_STRIPS.map((strip) =>
      primitives.box({ name: strip.id, size: stripSize[strip.id] ?? [0.09, 0.025, 420], material: stripMat(strip.id), castShadow: false, receiveShadow: true }).position(strip.x, strip.y, -160).runtime(game.runtimeNode(strip.id))
    ),
    // GD-04: the emissive box sky and the sun sphere are gone; the sky node below draws the sky and the sun disc.
    skyNode(look)
  ]);

  // 2. Skyline landmarks (WP-04 procedural multi-material SF bay panorama): tapered quartz spire, torqued diagrid tower,
  // International-Orange suspension bridge towers + parabolic catenary span, Embarcadero Ferry clocktower, and Coit fluted tower.
  const BRIDGE_Z = -315;
  const BRIDGE_TOWER_X = 88;
  s.addMany([
    buildIdolPyramidTowerNode([44, 0, -210]),
    buildSkylineTowerNode("glass", "sf-glass-landmark", look, [-70, 0, -235], 110),
    buildSuspensionBridgeTowerNode("sf-bridge-tower-l", [-BRIDGE_TOWER_X, 0, BRIDGE_Z], Math.PI / 2),
    buildSuspensionBridgeTowerNode("sf-bridge-tower-r", [BRIDGE_TOWER_X, 0, BRIDGE_Z], -Math.PI / 2),
    buildSuspensionBridgeSpanNode([0, 30.2, BRIDGE_Z], BRIDGE_TOWER_X),
    buildIdolFerryTerminalNode([0, 0, -268]),
    buildCoitTowerLandmarkNode(look, [-48, 0, -222])
  ]);

  // 3. Skyline towers: procedural diagrid glass and stepped terracotta Art Deco towers swallowed by the marine layer aloft.
  s.addMany([
    buildSkylineTowerNode("glass", "sf-skyline-tower-l", look, [-58, 0, -145], 72),
    buildSkylineTowerNode("artDeco", "sf-skyline-tower-t", look, [58, 0, -135], 68),
    buildSkylineTowerNode("glass", "sf-skyline-tower-x", look, [-128, 0, -250], 74)
  ]);

  // 4. Repeated street furniture as instanced nodes (C12): lane dashes, intersections, fluted signal gantries, Path-of-Gold lamps, and multi-canopy trees.
  const dashMat = material.emissive({ color: "#f8fafc", emissive: "#e2e8f0", emissiveIntensity: 0.45 });
  const zebraMat = material.emissive({ color: "#f8fafc", emissive: "#e2e8f0", emissiveIntensity: 0.4 });
  const signalHeadMat = material.emissive({ color: "#43d17a", emissive: "#43d17a", emissiveIntensity: 2.1 });
  // GD-02: lamp globes from the look table (night 3.0, dusk 2.5, fog 1.6, noon unlit 0.25).
  const lampMat = material.emissive({ color: "#fef3c7", emissive: SODIUM, emissiveIntensity: look.street.lampEmissive });
  const pool = (n: number): AuraTransformSpec[] => Array.from({ length: n }, (_, i) => ({ position: [0, -50, 200 + i] }));
  s.addMany([
    instances.box({ name: "sf-road-patches", size: ROAD_TILE.patch, material: roadTileMaterials(look).patch, castShadow: false, receiveShadow: true, transforms: pool(ROAD_TILE.rows) }).runtime(game.runtimeNode("sf-road-patches")),
    instances.box({ name: "sf-road-joints", size: ROAD_TILE.joint, material: roadTileMaterials(look).joint, castShadow: false, receiveShadow: true, transforms: pool(ROAD_TILE.rows) }).runtime(game.runtimeNode("sf-road-joints")),
    instances.box({ name: "sf-dashes", size: [0.14, 0.02, 4.2], material: dashMat, castShadow: false, receiveShadow: false, transforms: pool(DASH_ROWS * DASH_LINES_X.length) }).runtime(game.runtimeNode("sf-dashes")),
    instances.box({ name: "sf-cross-roads", size: [140, 0.03, 14], material: material.pbr({ color: "#222834", roughness: 0.84, clearcoat: 0, sheen: 0 }), castShadow: false, receiveShadow: true, transforms: pool(INTERSECTION_COUNT) }).runtime(game.runtimeNode("sf-cross-roads")),
    // GD-15: cast-iron manhole covers past each crossing (steam source); +1 draw.
    instances.cylinder({ name: "sf-manholes", size: MANHOLES.size, material: material.pbr({ color: "#2b2f33", metalness: 0.6, roughness: look.street.drizzle ? 0.3 : 0.55, clearcoat: 0, sheen: 0 }), castShadow: false, receiveShadow: true, transforms: pool(INTERSECTION_COUNT * MANHOLES.offsets.length) }).runtime(game.runtimeNode("sf-manholes")),
    instances.box({ name: "sf-crosswalks", size: [19.6, 0.035, 2.2], material: zebraMat, castShadow: false, receiveShadow: false, transforms: pool(INTERSECTION_COUNT * 2) }).runtime(game.runtimeNode("sf-crosswalks")),
    instances.custom(signalPoleGeometrySpec(), { name: "sf-signal-poles", material: INSTANCED_STREET_MATERIALS.gantrySteel, castShadow: false, receiveShadow: false, transforms: pool(INTERSECTION_COUNT * 2) }).runtime(game.runtimeNode("sf-signal-poles")),
    instances.custom(signalArmGeometrySpec(), { name: "sf-signal-arms", material: INSTANCED_STREET_MATERIALS.gantrySteel, castShadow: false, receiveShadow: false, transforms: pool(INTERSECTION_COUNT * 2) }).runtime(game.runtimeNode("sf-signal-arms")),
    instances.custom(signalLightGeometrySpec(), { name: "sf-signal-lights", material: signalHeadMat, castShadow: false, receiveShadow: false, transforms: pool(INTERSECTION_COUNT * 2) }).runtime(game.runtimeNode("sf-signal-lights")),
    instances.custom(streetLampPoleGeometrySpec(), { name: "sf-lamp-poles", material: INSTANCED_STREET_MATERIALS.castIronPole, castShadow: false, receiveShadow: false, transforms: pool(LAMP_PAIRS * 2) }).runtime(game.runtimeNode("sf-lamp-poles")),
    instances.custom(streetLampGlobeGeometrySpec(), { name: "sf-lamp-globes", material: lampMat, castShadow: false, receiveShadow: false, transforms: pool(LAMP_PAIRS * 2) }).runtime(game.runtimeNode("sf-lamp-globes")),
    instances.custom(curbBollardGeometrySpec(), { name: "sf-curb-bollards", material: INSTANCED_STREET_MATERIALS.castIronPole, castShadow: false, receiveShadow: false, transforms: pool(INTERSECTION_COUNT * CURB_BOLLARD_OFFSETS.length) }).runtime(game.runtimeNode("sf-curb-bollards")),
    // Idol wow pass: one instanced Idol plane tree (trunk + leaf canopy) per sidewalk tree; the procedural crown pool stays mounted but hidden.
    buildIdolStreetTreePool(pool(LAMP_PAIRS * 2)).runtime(game.runtimeNode("sf-tree-trunks")),
    instances.custom(streetTreeCrownGeometrySpec(), {
      name: "sf-tree-crowns",
      material: INSTANCED_STREET_MATERIALS.treeFoliage,
      castShadow: true,
      receiveShadow: true,
      ...(opts.motionOk === false ? {} : { wind: { strength: 0.2, assetHeight: 2.0 } }),
      transforms: pool(LAMP_PAIRS * 2 * TREE_CROWN_LOBES.length),
      colors: Array.from({ length: LAMP_PAIRS * 2 * TREE_CROWN_LOBES.length }, (_, idx) => (["#ffffff", "#eef9e5", "#f5fcea", "#e5f4dc"] as const)[idx % 4]!)
    }).runtime(game.runtimeNode("sf-tree-crowns"))
  ]);

  // 5. Street-front buildings (Painted Lady Victorian bay-window rowhouses, Art Deco towers, Financial District glass & storefront midrises)
  for (let i = 0; i < BUILDING_PAIRS; i++) {
    const bz = -18 - i * BUILDING_STRIDE_Z;
    const spec = BUILDING_SPECS[i % BUILDING_SPECS.length]!;
    const specR = BUILDING_SPECS[(i + 1) % BUILDING_SPECS.length]!;
    const lay = buildingLayoutLeft(i);
    const layR = buildingLayoutRight(i);
    s.addMany([
      buildingNode(spec, `sf-bldg-l-${i}`, lay, look, -lay.centerX, bz, i * 2),
      buildingNode(specR, `sf-bldg-r-${i}`, layR, look, layR.centerX, bz, i * 2 + 1)
    ]);
  }

  // 5b. GD-19 dressing: trolley catenary, procedural parked cars on the cross streets, SDF street-name signs (text = HUD cross street).
  const wireMat = material.pbr({ color: "#15181c", metalness: 0.4, roughness: 0.6, clearcoat: 0, sheen: 0 });
  const parkedPalette = ["#cbd5e1", "#64748b", "#93c5fd", "#d6d3d1", "#78909c", "#b0bec5"] as const;
  s.addMany([
    instances.box({ name: "sf-catenary-wires", size: CATENARY.wire, material: wireMat, castShadow: false, receiveShadow: false, transforms: pool(CATENARY.wiresX.length) }).runtime(game.runtimeNode("sf-catenary-wires")),
    instances.box({ name: "sf-catenary-spans", size: CATENARY.span, material: wireMat, castShadow: false, receiveShadow: false, transforms: pool(LAMP_PAIRS) }).runtime(game.runtimeNode("sf-catenary-spans")),
    ...PARKED.map((p, k) => {
      const count = INTERSECTION_COUNT * p.slots.length;
      // Idol wow pass: instanced Idol pearl sedan / white hatch, tinted per instance by the same palette.
      return buildIdolParkedPool(k, count, Array.from({ length: count }, (_, idx) => parkedPalette[(idx + k * 2) % parkedPalette.length]!), pool)
        .runtime(game.runtimeNode(`sf-parked-${k}`));
    }),
    instances.box({ name: "sf-sign-plates", size: SIGN.plate, material: material.pbr({ color: SIGN.plateColor, roughness: 0.45, metalness: 0.18, clearcoat: 0, sheen: 0 }), castShadow: false, receiveShadow: false, transforms: pool(INTERSECTION_COUNT) }).runtime(game.runtimeNode("sf-sign-plates")),
    instances.box({ name: "sf-sign-brackets", size: [0.08, 0.36, 0.08], material: INSTANCED_STREET_MATERIALS.gantrySteel, castShadow: false, receiveShadow: false, transforms: pool(INTERSECTION_COUNT) }).runtime(game.runtimeNode("sf-sign-brackets"))
  ]);
  const signMat = material.emissive({ color: SIGN.textColor, emissive: SIGN.textColor, emissiveIntensity: look.street.headlights > 0 ? 0.65 : 0.22 });
  for (let d = 0; d < DISTRICTS.length; d++) {
    for (let slot = 0; slot < SIGN_SLOTS; slot++) {
      const id = signNodeId(d, slot);
      s.add(text3D(crossStreetName(d), { name: id, size: SIGN.size, depth: 0.02, backend: "sdf", material: signMat }).position(0, -50, 200).runtime(game.runtimeNode(id)));
    }
  }

  // 6. Kerb beacon (ring, floor disc, holographic energy beam, core, 5.7.2 ripple flipbooks), preserved rigged passenger and route ribbon
  const beaconTealMat = material.emissive({ color: "#3fd6c6", emissive: "#3fd6c6", emissiveIntensity: 2.1 });
  const beaconDiscMat = material.emissive({ color: "#3fd6c6", emissive: "#3fd6c6", emissiveIntensity: 1.35 });
  const pickupRippleAtlas = createBeaconRippleAtlas([63, 214, 198]);
  const dropoffRippleAtlas = createBeaconRippleAtlas([255, 179, 71]);
  s.addMany([
    instances.box({ name: "route-ribbons", size: [1.35, 0.03, 3.2], material: beaconTealMat, castShadow: false, receiveShadow: false, transforms: pool(PATH_RIBBON_COUNT) }).runtime(game.runtimeNode("route-ribbons")),
    geometry.custom(beaconRingGeometrySpec(), { name: "taxi-beacon-ring", material: beaconTealMat, castShadow: false, receiveShadow: false }).position(CURB_BEACON_X, 0.08, -38).runtime(game.runtimeNode("taxi-beacon-ring")),
    geometry.custom(beaconDiscGeometrySpec(), { name: "taxi-beacon-disc", material: beaconDiscMat, castShadow: false, receiveShadow: false }).position(CURB_BEACON_X, 0.04, -38).runtime(game.runtimeNode("taxi-beacon-disc")),
    effects.flipbook({
      name: "taxi-beacon-ripple",
      texture: pickupRippleAtlas.texture,
      spriteColumns: pickupRippleAtlas.columns,
      spriteRows: pickupRippleAtlas.rows,
      size: 3.6,
      frameRate: 18,
      intensity: 1.45,
      color: "#3fd6c6",
      blend: "additive",
      loop: true,
      position: [CURB_BEACON_X, 0.24, -38]
    }).runtime(game.runtimeNode("taxi-beacon-ripple")),
    effects.flipbook({
      name: "taxi-beacon-ripple-drop",
      texture: dropoffRippleAtlas.texture,
      spriteColumns: dropoffRippleAtlas.columns,
      spriteRows: dropoffRippleAtlas.rows,
      size: 3.6,
      frameRate: 18,
      intensity: 1.45,
      color: "#ffb347",
      blend: "additive",
      loop: true,
      position: [CURB_BEACON_X, -90, 140]
    }).runtime(game.runtimeNode("taxi-beacon-ripple-drop")),
    primitives.cylinder({ name: "taxi-beacon-beam", size: [0.56, 34, 0.56], material: beaconEnergyMaterial("pickup", 0.72), castShadow: false, receiveShadow: false }).position(CURB_BEACON_X, 17, -38).runtime(game.runtimeNode("taxi-beacon-beam")),
    primitives.cylinder({ name: "taxi-beacon-core", size: [0.16, 36, 0.16], material: material.emissive({ color: "#ffffff", emissive: "#8ff0e6", emissiveIntensity: 2.4 }), castShadow: false, receiveShadow: false }).position(CURB_BEACON_X, 18, -38).runtime(game.runtimeNode("taxi-beacon-core")),
    // GD-16: sculpted multi-material procedural Urban Commuter Rig grounded on the sidewalk (`y = 0.18`), waving & boarding cleanly.
    // Idol wow pass: rigged Idol commuter (idle / walk clips + a code-driven hail-wave overlay), same kerb transform.
    buildIdolCommuterNode({
      id: PASSENGER_NODE,
      position: [11.35, 0.18, -38],
      rotation: [0, PASSENGER_YAW, 0]
    })
  ]);

  // 7. Five sculpted playable AV fleet cars + WebGPU-safe spinning 10 Hz roof LiDAR crown + conformal rear LED lightbars.
  s.addMany([
    ...PLAYABLE_IDS.map((id, i) =>
      buildIdolPlayableCarNode(id, {
        nodeId: `player-car-${id}`,
        position: [i === 0 ? 0 : HIDDEN_POS[0], i === 0 ? 0 : HIDDEN_POS[1], i === 0 ? -0.8 : HIDDEN_POS[2]],
        scale: i === 0 ? [1, 1, 1] : HIDDEN_SCALE,
        tags: i === 0 ? ["primarySubject", "primaryVehicle", "player"] : undefined
      })
    ),
    geometry
      .custom(podSensorHousingGeometrySpec(), {
        name: "pod-sensor-housing",
        material: podTurretMaterial(),
        castShadow: false,
        receiveShadow: false
      })
      .position(0, 1.89, -0.956)
      .runtime(game.runtimeNode("pod-sensor-housing")),
    geometry
      .custom(podSensorLaserGeometrySpec(), {
        name: "pod-sensor-laser",
        material: material.emissive({ color: "#3fd6c6", emissive: "#3fd6c6", emissiveIntensity: 2.6, practical: true }),
        castShadow: false,
        receiveShadow: false
      })
      .position(0, 1.9, -0.956)
      .runtime(game.runtimeNode("pod-sensor-laser")),
    ...sodiumPointNodes(look),
    instances.box({ name: "player-tail-lamps", size: TAIL_LAMP.size, material: tailLampMaterial(look, false), castShadow: false, receiveShadow: false, transforms: pool(2) }).runtime(game.runtimeNode("player-tail-lamps")),
    instances.plane({ name: TAIL_TRAIL_ID, material: material.custom(tailTrailMaterial()), castShadow: false, receiveShadow: false, frustumCulled: false, transforms: pool(TAIL_TRAIL_CAPACITY) }).runtime(game.runtimeNode(TAIL_TRAIL_ID)),
    ...headlightNodes(look),
    // Idol wow pass: spinning road wheels for every Idol body (one instanced draw, placed per frame in main.ts)
    wheelPoolNode(pool),
    // Idol wow pass: 12 rigged sidewalk walkers (walk / idle clips), placed per frame in main.ts
    ...walkerNodes()
  ]);

  // 8. Five sculpted AI rivals (including SF Powell-Mason Cable Car) and ten traffic cars across 6 SF traffic classes.
  RIVALS.forEach((r, k) => {
    s.add(buildIdolRivalCarNode(k, [r.laneX, 0, r.z]));
  });
  TRAFFIC_SPECS.forEach((t, i) => {
    s.add(buildIdolTrafficCarNode(i, t.asset, [0, 0, -80]));
  });
  return s;
}
