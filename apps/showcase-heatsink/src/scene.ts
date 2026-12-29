/**
 * Thermal Drift scene: the per-circuit cyber-thermal rig, instanced road, brushed-metal barrier walls & heatsink
 * cooling-fin pylons, plasma thruster plumes, rotor-blur discs, flipbook VFX burst quads, and batched GLB setpieces.
 *
 * WP-07 10/10 Visual Overhaul:
 * - Night-industrial/cyber sky dome (`sky.gradient`) paired with prefiltered HDRI specular IBL (`background: false`,
 *   killing the daytime meadow skybox) and zero `lights.ambient`.
 * - Tightened 2-cascade PCSS directional key (`mapSize: 2048, maxDistance: 65`), zero live `everyNFrames: 6` cubemap
 *   reflection probes, and wet-asphalt `screenSpaceReflections` + `cinematicBloom` + `contactShadows` + `ambientOcclusion`.
 * - GPU `instances.model` batching for repeated trackside arches, tunnel frames, iron towers, and holo billboards
 *   (strictly positive uniform scales so `ForwardPass` draws 1 instanced call per batch), plus instanced anodized
 *   `material.brushedMetal` heatsink cooling-fin pylons and heat-reactive thermal vents.
 * - Multi-lobe `material.carPaint` drone chassis liveries + instanced Mach-cone plasma plumes & quadcopter rotor discs.
 */
import {
  camera,
  effects,
  environments,
  game,
  geometry,
  group,
  instances,
  lights,
  material,
  prefabs,
  primitives,
  scene,
  shadows,
  sky,
  type AuraLutAssetRef,
  type AuraMaterialSpec,
  type AuraModelMaterialOverride,
  type AuraNodeBuilder,
  type AuraSceneNode
} from "@aura3d/engine";
import {
  buildBatchedSceneryNode,
  buildHeatsinkFinSpec,
  buildProximityMineNode,
  buildLaserBoltSpec,
  buildSeekerMissileNode,
  buildShockwaveRingNode,
  buildSingleSceneryNode,
  buildThrusterPlumeSpec,
  buildTrackWallSpec,
  MAT_INSTANCED_FIN_ARRAY,
  MAT_INSTANCED_WALL_ARMOR,
  MAT_LASER_BOLT
} from "./art/proceduralModels";
import { buildIdolBatchedSceneryNode, buildIdolDroneNode, buildIdolMineNode, buildIdolSceneryNode, hasIdolScenery, idolAsset, IDOL_BATCH_KEYS } from "./art/idolModels";
import { ASPHALT_ROUGHNESS_MEAN, HDRI_BY_ID, luts, textures } from "./aura-assets";
import { DRONE_ORDER, DRONE_SPECS, SCENERY_ANCHORS, type CircuitSpec, type SceneryAnchor } from "./data";
import { CIRCUIT_LOOKS, rimPosition, sunPosition, type CircuitLook } from "./look";
import {
  backlitRainMaterial,
  chevronHeatMaterial,
  nearColour,
  contactShadowMaterial,
  moltenMaterial,
  plasmaSparkMaterial,
  rotorBlurMaterial,
  thrusterPlumeMaterial
} from "./shaders";
import { LASER_BOLTS } from "./sim";
import { skylineNodes } from "./skyline";
import { WAKE_BUDGETS, wakeNodes } from "./wake";
import { getPlasmaFlipbookAtlas, getSparksFlipbookAtlas } from "./vfx";
import { labCameraOptions, readLabFlags } from "../../showcase-port-shared/lab-flags";

export const ROAD_TILE_COUNT = 16;
export const ROAD_TILE_SPACING = 12;
/** Tiles overlap so the outer edge of a bend never opens a gap between rotated tiles. */
export const ROAD_TILE_LENGTH = ROAD_TILE_SPACING + 1.1;
export const WALL_SEGMENT_COUNT = 14;
export const WALL_SPACING = 13.5;

/** Runtime ids of the rig nodes E-B drives at runtime (sector cross-fades, HS-16). */
export const RIG_IDS = {
  key: "td-key-light",
  rim: "td-rim-light",
  upFill: "td-vent-up-fill",
  sky: "td-sky",
  skyDome: "td-sky-dome"
} as const;

export interface LocalLightSpec {
  readonly id: string;
  readonly kind: "sodium" | "strip";
  readonly anchorId: string;
  readonly offset: readonly [number, number];
}
const SODIUM_PAIR: readonly LocalLightSpec[] = [
  { id: "td-sodium-gantry-l", kind: "sodium", anchorId: "prop-gantry-start", offset: [-8, 7.5] },
  { id: "td-sodium-gantry-r", kind: "sodium", anchorId: "prop-gantry-start", offset: [8, 7.5] }
];
const SODIUM_CENTRE: readonly LocalLightSpec[] = [
  { id: "td-sodium-gantry", kind: "sodium", anchorId: "prop-gantry-start", offset: [0, 7.5] }
];
const TUNNEL_STRIPS: readonly LocalLightSpec[] = [
  { id: "td-strip-tunnel-a", kind: "strip", anchorId: "prop-tunnel-a", offset: [0, 13] },
  { id: "td-strip-tunnel-b", kind: "strip", anchorId: "prop-tunnel-b", offset: [0, 13] }
];
/** The anchored local lights of a circuit (scene.ts mounts them, main.ts moves them). */
export function localLightSpecs(look: CircuitLook): readonly LocalLightSpec[] {
  return [...(look.upFill ? SODIUM_CENTRE : SODIUM_PAIR), ...TUNNEL_STRIPS];
}
export const HEADLIGHT_ID = "td-drone-headlight";
/** Headlight: offset from the player drone (metres, view space; the drone always faces -Z) and its aim point. */
export const HEADLIGHT = { offset: [0, 0.35, -1.4] as [number, number, number], target: [0, 0, -34] as [number, number, number], angle: 0.42, distance: 46 } as const;
/** Sodium lamp reach and the tunnel strip size (metres). */
export const SODIUM_DISTANCE = 22;
export const STRIP_SIZE = { width: 2.2, height: 14 } as const;
/** Unit headlight direction (offset towards the aim point); set once per mount so the moving spot never re-aims. */
export const HEADLIGHT_DIRECTION: readonly [number, number, number] = (() => {
  const v = [HEADLIGHT.target[0] - HEADLIGHT.offset[0], HEADLIGHT.target[1] - HEADLIGHT.offset[1], HEADLIGHT.target[2] - HEADLIGHT.offset[2]] as const;
  const len = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / len, v[1] / len, v[2] / len];
})();
/** Where the key light aims: the road about 20 m ahead of the drone (the drone stays near the origin). */
export const KEY_TARGET: [number, number, number] = [0, 0, -20];
/** WP-07 / 5.7.2: tightened 2-cascade PCSS directional key with texel-locked road-ahead fit & calibrated PCF softness. */
export const KEY_SHADOW = {
  filter: "pcss",
  cascades: 2,
  mapSize: 2048,
  maxDistance: 65,
  lightSize: 0.3,
  softness: 1.8,
  fit: { center: [0, 0, -20] as const, extent: [24, 16] as const, depth: 44 }
} as const;
/** Screen-space contact shadows from the key (wall feet, props, drone undersides). */
/** 6.0 uplift: full-strength contact shadows with longer rays (0.78 / 0.34 m / 12 -> 1 / 0.6 m / 16) so hovering drones sit on the deck. */
export const CONTACT_SHADOWS = { intensity: 1, length: 0.6, thickness: 0.1, steps: 16 } as const;

export const IDS = {
  deckEven: "road-deck-even",
  deckOdd: "road-deck-odd",
  spineA: "road-spine-a",
  spineB: "road-spine-b",
  lanes: "road-lanes",
  walls: "track-walls",
  fins: "track-heatsink-fins",
  vents: "track-thermal-vents",
  chevA: "wall-chevrons-a",
  chevB: "wall-chevrons-b",
  gutters: "slag-gutters",
  bolts: "laser-bolts",
  thrusters: "drone-thruster-plumes",
  rotors: "drone-rotor-discs",
  floor: "megacity-abyss-floor",
  ring: "player-shockwave-ring",
  missile: "homing-missile-active",
  incoming: "incoming-missile",
  mine: "weapon-mine-active",
  shadows: "drone-contact-shadows",
  plasmaBurst: "vfx-plasma-flipbook",
  sparksBurst: "vfx-sparks-flipbook",
  thrusterJetL: "drone-thruster-jet-l",
  thrusterJetR: "drone-thruster-jet-r",
  backlitRain: "td-backlit-rain",
  plasmaSparks: "td-plasma-sparks",
  carbonApron: "td-carbon-hex-apron",
  apexWearCurbs: "td-apex-wear-curbs",
  thermalCrustStrips: "td-thermal-crust-strips",
  tireTrails: "td-tire-trails"
} as const;

/** HS-20: anchors drawn without a shadow caster (far side towers, emissive holo, checkpoint ring, lava curtain, pickups & hazards). */
export const UNSHADOWED_ANCHOR_ASSETS: ReadonlySet<string> = new Set([
  "heatsink_thermalTowerLIron",
  "heatsink_thermalTowerTIron",
  "heatsinkTowerX",
  "heatsink_thermalCoolingTower",
  "heatsink_thermalSmokestacks",
  "heatsink_thermalWaterTower",
  "heatsink_thermalReactorRing",
  "heatsink_thermalLadleCrane",
  "heatsinkHoloBillboard",
  "heatsinkCheckpointRing",
  "heatsinkLavaFall",
  "heatsinkWaterEmitter",
  "heatsinkBarrierA",
  "heatsinkCoolingCanister",
  "heatsinkShieldPickup",
  "heatsinkBoostPad",
  "heatsinkExplosiveBarrel",
  "heatsinkWeaponShockwave"
]);

/** Repeated `SCENERY_ANCHORS` consolidated into GPU `instances.model` pools (1 draw call per repeated GLB, positive scales only). */
export interface SceneryBatchSpec {
  readonly id: string;
  readonly assetKey: string;
  readonly baseMaxDim: number;
  readonly castShadow: boolean;
  readonly anchors: readonly SceneryAnchor[];
}

const BATCHED_ASSET_KEYS = [
  "heatsink_thermalArchIron",
  "heatsinkTunnelFrame",
  "heatsink_thermalTowerLIron",
  "heatsinkHoloBillboard"
] as const;

const BATCHED_ASSET_SET: ReadonlySet<string> = new Set(BATCHED_ASSET_KEYS);

export const SCENERY_BATCHES: readonly SceneryBatchSpec[] = BATCHED_ASSET_KEYS.map((assetKey) => {
  const anchors = SCENERY_ANCHORS.filter((a) => a.assetKey === assetKey);
  return {
    id: `batch-${assetKey}`,
    assetKey,
    baseMaxDim: anchors[0]!.maxDim,
    castShadow: !UNSHADOWED_ANCHOR_ASSETS.has(assetKey),
    anchors
  };
});

export const SINGLE_SCENERY_ANCHORS: readonly SceneryAnchor[] = SCENERY_ANCHORS.filter(
  (a) => !BATCHED_ASSET_SET.has(a.assetKey)
);

/** Instance counts per instanced node (primitives + batched `instances.model` scenery pools). */
export const INSTANCE_COUNTS = {
  deckEven: ROAD_TILE_COUNT / 2,
  deckOdd: ROAD_TILE_COUNT / 2,
  spineA: Math.ceil(ROAD_TILE_COUNT / 3),
  spineB: ROAD_TILE_COUNT - Math.floor(ROAD_TILE_COUNT / 3),
  lanes: ROAD_TILE_COUNT * 2,
  walls: WALL_SEGMENT_COUNT * 2,
  fins: WALL_SEGMENT_COUNT * 2,
  vents: WALL_SEGMENT_COUNT * 2,
  chevA: WALL_SEGMENT_COUNT,
  chevB: WALL_SEGMENT_COUNT,
  gutters: WALL_SEGMENT_COUNT * 2 + 1,
  bolts: LASER_BOLTS,
  shadows: DRONE_ORDER.length,
  thrusters: DRONE_ORDER.length * 2,
  rotors: DRONE_ORDER.length * 4,
  archBatch: 2,
  tunnelBatch: 2,
  towerLBatch: 2,
  billboardBatch: 2,
  backlitRain: 44,
  plasmaSparks: 28,
  carbonApron: ROAD_TILE_COUNT * 2,
  apexWearCurbs: ROAD_TILE_COUNT * 2,
  thermalCrustStrips: WALL_SEGMENT_COUNT * 2,
  wakeSpray: WAKE_BUDGETS.full.spray
} as const;

/** Aura3D 6.4.2 `effects.tireTrails` — zero-allocation ring-buffer drift skidmarks ribbon on the thermal asphalt deck. */
export const THERMAL_TIRE_TRAILS = effects.tireTrails({
  maxSegments: 220,
  width: 0.34,
  fadeSeconds: 4.5,
  maxSegmentLength: 18
});

let activeThermalVsm: ReturnType<typeof shadows.vsm> | null = null;
let activeThermalVsmController: ReturnType<ReturnType<typeof shadows.vsm>["createController"]> | null = null;

/** Snap the active circuit's toroidal Virtual Shadow Map clipmap origin to the chase camera. */
export function snapThermalVsm(cameraPosition: readonly [number, number, number]): void {
  if (!activeThermalVsm) return;
  activeThermalVsm.snapOrigin(cameraPosition, 0);
  void activeThermalVsmController;
}

/** Soft contact shadow under each drone: a soft disc on the deck (metres; height above the deck). */
export const CONTACT_SHADOW = { y: 0.035, size: 3.4, opacity: 0.62 } as const;

/** Anodized brushed-metal heatsink cooling-fin pylons & emissive thermal vent cores flanking the barrier walls. */
export const HEATSINK_FIN = { lateral: 12.05, y: 1.45, size: [0.58, 2.75, 2.2] as [number, number, number] } as const;
export const THERMAL_VENT = { lateral: 11.72, y: 1.52, size: [0.16, 1.65, 1.35] as [number, number, number] } as const;

/** Dual plasma Mach-diamond plumes & 4 quadcopter rotor-blur discs per drone. */
export const THRUSTER_PLUME = { lateral: 0.44, y: -0.04, back: 1.32, radius: 0.108, length: 0.68 } as const;
/**
 * Rotor-blur disc instance footprint (`size` = base diameter, metres). Per-drone duct centres and throat radius come from
 * `droneRotorMount` (main.ts scales each instance to fit inside its sculpted lift-fan shroud); `lateral/foreAft/y` are the
 * fallback mount.
 */
export const ROTOR_DISC = { lateral: 1.07, foreAft: 0.88, y: 0.17, size: 0.5 } as const;

/** HS-15 slag gutter: a molten strip on the deck along the foot of each wall (inside the drone's lateral limit + body). */
export const GUTTER = { lateral: 10.25, y: 0.02, size: [0.9, 0.06, WALL_SPACING - 0.1] as [number, number, number] } as const;
/** HS-15 lava pool under the lava curtain (metres; drawn as the last gutter instance, scaled). */
export const LAVA_POOL = { y: 0.05, size: [10, 0.3, 7] as [number, number, number] } as const;
/** Per-axis scale of the gutter box that draws the lava pool. */
export const LAVA_POOL_SCALE: readonly [number, number, number] = [
  LAVA_POOL.size[0] / GUTTER.size[0],
  LAVA_POOL.size[1] / GUTTER.size[1],
  LAVA_POOL.size[2] / GUTTER.size[2]
];
/** Largest scale of the shockwave ring (base radius 1.1 m): it stays well ahead of the camera, 8.2 m behind the drone. */
export const SHOCK_RING_SCALE = 4.4;
/** Wall chevron emissive intensity, before the HS-15 heat gain. */
export const CHEVRON_INTENSITY = 1.75;

/** Initial transforms spread along the road, so every instanced node starts with honest bounds. */
const along = (count: number, x: number, y: number, spacing: number) =>
  Array.from({ length: count }, (_, i) => ({ position: [x, y, 8 - i * spacing] as [number, number, number] }));

export const emissive = (color: string, intensity: number) =>
  material.emissive({ color, emissive: color, emissiveIntensity: intensity, practical: true });
export const spineMaterial = (color: string) => emissive(color, 1.65);

export interface SceneOptions {
  readonly circuit: CircuitSpec;
  /** QA: exposure override for calibration (`?qaEv=`). */
  readonly exposureEv?: number;
  /** QA: drop the explicit ambient-occlusion pass (`?qaAo=off`) for the LIGHT-06 on/off pair. */
  readonly ambientOcclusion?: boolean;
  /** `prefers-reduced-motion`: no weather system (HS-06), molten flow at 30% and no chevron scan (HS-15). */
  readonly reducedMotion?: boolean;
}

const degToRad = (deg: number): number => (deg * Math.PI) / 180;
const add3 = (a: readonly [number, number, number], b: readonly [number, number, number]): [number, number, number] => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

/**
 * HS-01 lighting rig: one shadowed key, the unshadowed counter-rim, the VESPER up-fill. Fill is the HDRI (zero
 * ambient, no hemisphere): the art direction caps non-key lights at 6 practicals and a hemisphere bounce would make 7.
 */
export function circuitLights(look: CircuitLook): AuraNodeBuilder<AuraSceneNode>[] {
  const out: AuraNodeBuilder<AuraSceneNode>[] = [
    lights.directional({
      name: "td key light",
      position: add3(KEY_TARGET, sunPosition(look.key.elevationDeg, look.key.azimuthDeg)),
      target: KEY_TARGET,
      color: look.key.color,
      intensity: look.key.intensity,
      shadow: KEY_SHADOW
    }).runtime(game.runtimeNode(RIG_IDS.key)),
    lights.directional({
      name: "td coolant rim",
      position: add3(KEY_TARGET, rimPosition(look)),
      target: KEY_TARGET,
      color: look.rim.color,
      intensity: look.rim.intensity,
      shadow: false
    }).runtime(game.runtimeNode(RIG_IDS.rim))
  ];
  if (look.upFill) {
    out.push(lights.directional({ name: "td vent up-fill", position: [0, -40, -12], target: KEY_TARGET, color: look.upFill.color, intensity: look.upFill.intensity, shadow: false })
      .runtime(game.runtimeNode(RIG_IDS.upFill)));
  }
  return out;
}

/** HS-02 local lights for a circuit (positions are rewritten every frame by main.ts). */
export function circuitLocalLights(look: CircuitLook): AuraNodeBuilder<AuraSceneNode>[] {
  const out: AuraNodeBuilder<AuraSceneNode>[] = [
    lights.spot({ name: "td drone headlight", position: HEADLIGHT.offset, target: HEADLIGHT.target, angle: HEADLIGHT.angle, penumbra: 0.55, distance: HEADLIGHT.distance, color: look.local.headlight.color, intensity: look.local.headlight.intensity, shadow: false })
      .runtime(game.runtimeNode(HEADLIGHT_ID))
  ];
  for (const l of localLightSpecs(look)) {
    const base: [number, number, number] = [l.offset[0], l.offset[1], -60];
    out.push(l.kind === "sodium"
      ? lights.point({ name: l.id, position: base, distance: SODIUM_DISTANCE, color: look.local.sodium.color, intensity: look.local.sodium.intensity, shadow: false }).runtime(game.runtimeNode(l.id))
      : lights.rect({ name: l.id, position: base, target: [base[0], 0, base[2]], width: STRIP_SIZE.width, height: STRIP_SIZE.height, color: look.local.strip.color, intensity: look.local.strip.intensity }).runtime(game.runtimeNode(l.id)));
  }
  return out;
}

/** WP-07 IBL fill: prefiltered circuit HDRI specular/diffuse reflections with `background: false` (no daytime meadow backdrop). */
export function circuitSky(look: CircuitLook): AuraNodeBuilder<AuraSceneNode> {
  return environments.hdri({
    name: `td sky ${look.hdri}`,
    texture: HDRI_BY_ID[look.hdri],
    intensity: look.environmentIntensity,
    rotation: degToRad(look.environmentRotationDeg),
    background: false
  }).runtime(game.runtimeNode(RIG_IDS.sky));
}

/** WP-07 / 5.7.0 stylized procedural sky dome per circuit (`mid`, `haze`, `sun.glow`, `dither: true`; `captureEnvironment: false` keeps HDRI IBL). */
export function circuitSkyDome(look: CircuitLook): AuraNodeBuilder<AuraSceneNode> {
  return sky.gradient({
    name: "td sky dome",
    style: "stylized",
    zenith: look.sky.zenith,
    horizon: look.sky.horizon,
    ground: look.sky.ground,
    mid: look.sky.mid,
    zenithBlend: look.sky.zenithBlend,
    groundBlend: look.sky.groundBlend,
    haze: look.sky.haze,
    sun: look.sky.sun,
    dither: look.sky.dither,
    stars: look.sky.stars,
    clouds: look.sky.clouds,
    captureEnvironment: false,
    affectsFog: false
  }).runtime(game.runtimeNode(RIG_IDS.skyDome));
}

/** Texture repeats across one road tile (22.4 x 13.1 m): about 5.6 m of asphalt per repeat. */
export const ROAD_TEXTURE_REPEAT: readonly [number, number] = [4, 2.4];

/** Brightness of the two trackside LED panels: they pass close by, between dark gaps. */
export const LED_PANEL_GLOW = 0.3;

/** Share of the wet deck's highlight that is drawn: the low key light ahead makes one large bright sheen on it. */
export const ROAD_SPECULAR = 0.45;

/** HS-07 road deck: the asphalt set at the circuit's effective roughness (the factor scales the map's 0.745 mean). */
export function roadMaterial(look: CircuitLook, tint: string): AuraMaterialSpec {
  const repeat = { scale: ROAD_TEXTURE_REPEAT };
  return material.pbr({
    color: tint,
    roughness: Math.min(1, look.road.roughness / ASPHALT_ROUGHNESS_MEAN),
    metalness: look.road.metalness,
    texture: textures.heatsinkAsphaltColor,
    normal: textures.heatsinkAsphaltNormal,
    normalScale: 0.85,
    roughnessMap: textures.heatsinkAsphaltRoughness,
    envMapIntensity: 1.35,
    specularIntensity: ROAD_SPECULAR,
    texTransforms: { baseColor: repeat, normal: repeat, metallicRoughness: repeat }
  });
}

/** WP-07 reflections: prefiltered HDRI specular IBL + screen-space reflections on wet asphalt circuits (zero live cubemap probes). */
export function circuitReflections(look: CircuitLook): AuraNodeBuilder<AuraSceneNode>[] {
  if (look.reflections.ssr <= 0) return [];
  return [
    effects.screenSpaceReflections({
      name: "td wet road ssr",
      intensity: look.reflections.ssr,
      // 6.0 uplift: a wet stage, so a sharper hint (0.7x the deck roughness) and longer rays pull the city lights into the deck
      roughness: Math.min(0.35, look.road.roughness * 0.7),
      maxDistance: 64,
      thickness: 0.3
    })
  ];
}

export const EMBER_SPAWN = { position: [0, -2.5, -26] as [number, number, number], radius: 26 } as const;

export function circuitWeather(look: CircuitLook, reducedMotion: boolean): AuraNodeBuilder<AuraSceneNode>[] {
  if (reducedMotion) return [];
  switch (look.weather) {
    case "rain":
      return [effects.rain({ name: "td rain", intensity: 0.5, density: 0.4, color: "#9eb4d4", speed: 1.3, wind: [-0.4, -6, 2.5], particleCount: 900, splashes: true, mist: false })];
    case "dust":
      return [effects.snow({ name: "td dust", intensity: 0.34, density: 0.32, color: "#9c724c", speed: 0.6, wind: [-6, -0.3, 3], particleCount: 520, splashes: false, mist: false })];
    case "embers":
      return [effects.particles({
        name: "td embers",
        position: EMBER_SPAWN.position,
        radius: EMBER_SPAWN.radius,
        rate: 30,
        maxParticles: 90,
        loop: true,
        prewarm: 3,
        lifetime: [2.5, 4.5],
        speed: 1.5,
        gravity: 1.2,
        drag: 0.4,
        size: [0.04, 0.09],
        color: "#ff7a2e",
        intensity: 3.5,
        blend: "additive"
      })];
    default:
      return [];
  }
}

/** HS-05 atmosphere and WP-07 post stack (`cinematicBloom`, `colorGrade` foundry LUT, `ambientOcclusion`, `contactShadows`). */
export function circuitPost(look: CircuitLook, options: { readonly exposureEv?: number; readonly ambientOcclusion?: boolean; readonly reducedMotion?: boolean } = {}): AuraNodeBuilder<AuraSceneNode>[] {
  const out: AuraNodeBuilder<AuraSceneNode>[] = [
    effects.fog({
      name: "td fog",
      mode: "linear",
      color: look.fog.color,
      density: look.fog.density,
      near: 140,
      far: 460,
      maxOpacity: 0.32,
      intensity: 0.22,
      affectsBackground: false
    }),
    effects.colorGrade({
      name: "td grade",
      exposure: Math.pow(2, options.exposureEv ?? look.exposureEv),
      contrast: look.grade.contrast,
      saturation: look.grade.saturation,
      vibrance: look.grade.vibrance,
      temperature: look.grade.temperature,
      tint: look.grade.tint,
      lut: luts.heatsinkFoundryLut as unknown as AuraLutAssetRef,
      lutIntensity: look.lutIntensity
    }),
    effects.cinematicBloom({
      name: "td warm bloom",
      intensity: look.bloom.intensity,
      threshold: look.bloom.threshold,
      color: look.bloom.color,
      radius: 0.28,
      antiBlowout: true,
      maxIntensity: 6,
      softKnee: 0.35,
      shoulder: 0.78
    }),
    effects.vignette({ name: "td vignette", intensity: look.vignette, smoothness: 0.65 })
  ];
  // 6.0 uplift: GTAO at production strength (0.52 / 0.72 m -> 0.95 / 1.2 m): gantries, wall feet and drone ducts ground
  if (options.ambientOcclusion !== false) out.push(effects.ambientOcclusion({ name: "td ambient occlusion", intensity: 0.8, radius: 1.1, multiBounce: true }));
  out.push(effects.contactShadows({ ...CONTACT_SHADOWS, lights: "shadowed" }));
  if (look.grain > 0) out.push(effects.filmGrain({ name: "td film grain", intensity: look.grain }));
  // No motion blur node: 6.4.2 never drew it here, and its velocity pass draws every moving object a second time.
  if (look.volumetricFog) {
    const v = look.volumetricFog;
    out.push(effects.volumetricFog({ name: "td dust god rays", color: v.color, density: v.density, intensity: v.intensity, godRayDensity: v.godRayDensity }));
  }
  return out;
}

export function buildThermalDriftScene(options: SceneOptions) {
  const circuit = options.circuit;
  const look = CIRCUIT_LOOKS[circuit.id];
  const reducedMotion = options.reducedMotion === true;
  const s = scene()
    .background(look.sky.zenith)
    .camera(camera.perspective({ ...labCameraOptions(readLabFlags(), "reversed"), fov: 68, near: 0.25, far: 650, position: [0, 4.2, 9.5], target: [0, 1.8, -18] }))
    .add(circuitSky(look))
    .add(circuitSkyDome(look))
    .addMany(circuitLights(look))
    .addMany(circuitPost(look, {
      reducedMotion,
      ...(options.exposureEv !== undefined ? { exposureEv: options.exposureEv } : {}),
      ...(options.ambientOcclusion === false ? { ambientOcclusion: false } : {})
    }))
    .addMany(circuitLocalLights(look))
    .addMany(circuitReflections(look))
    .addMany(circuitWeather(look, reducedMotion));

  // Aura3D 6.4.2 `shadows.vsm` — track toroidal Virtual Shadow Maps + live controller snapped to chase camera
  const sunVec = sunPosition(look.key.elevationDeg, look.key.azimuthDeg);
  const sunLen = Math.hypot(sunVec[0], sunVec[1], sunVec[2]) || 1;
  activeThermalVsm = shadows.vsm({
    // Off: the sun keeps its ordinary cascades.
    enabled: false,
    name: "td-track-vsm",
    sunDirection: [-sunVec[0] / sunLen, -sunVec[1] / sunLen, -sunVec[2] / sunLen],
    intensity: 0.38,
    poolProfile: "desktop"
  });
  activeThermalVsmController = activeThermalVsm.createController();
  s.add(activeThermalVsm);

  // Aura3D 6.4.2 `material.hexTile`, `material.wearLayer` — crisp dark carbon service shoulders,
  // scuffed apex heat-wear curbing plates, and superheated thermal-vent edge strips (preserving clean asphalt & drone palette)
  const carbonApronMat = material.hexTile(
    material.pbr({ color: "#1d222b", roughness: 0.44, metalness: 0.34 }),
    {
      scale: 4.5,
      blend: 0.35,
      rotation: true,
      histogramPreserve: true,
      seed: 19,
      baseColor: "#1d222b",
      roughness: 0.44,
      metallic: 0.34
    }
  );
  const apexWearCurbMat = material.wearLayer(
    material.pbr({ color: "#2b303a", roughness: 0.46, metalness: 0.28 }),
    {
      kind: "scuff",
      amount: 0.52,
      seed: 31,
      scale: 3.2,
      color: "#14161b",
      baseColor: "#2b303a",
      baseRoughness: 0.46,
      baseMetallic: 0.28
    }
  );
  // Near the camera both strip colours become the same steady glow, and dashes sink to about the wet deck's own brightness.
  const stripNear = nearColour(look.accents.primary, look.accents.secondary, 0.04);
  const dashNear = nearColour(look.accents.primary, look.accents.secondary, 0.03);

  // Abyssal foundry plain far below the elevated causeway.
  s.add(
    primitives.box({ name: IDS.floor, size: [520, 0.5, 460], material: material.pbr({ color: look.ground, roughness: 0.88, metalness: 0.18 }), castShadow: false })
      .position(0, -8.5, -150).runtime(game.runtimeNode(IDS.floor))
  );
  // HS-04: three parallax curtain-wall skyline layers (6 instanced draws, unshadowed).
  s.addMany(skylineNodes(circuit, look));

  // Road, lanes, brushed-metal barriers, anodized heatsink fins, thermal vents, chevrons, molten gutters, drone plumes & rotors.
  const unshadowed = { castShadow: false, frustumCulled: false } as const;
  // The arches, tunnels and gantry pass 4 to 7 times a second, and their shadows switched the bright sheen of the wet deck off
  // and on (WCAG 2.3.1). The deck takes no sun shadow; the drones stand on their contact discs.
  const steady = { ...unshadowed, receiveShadow: false } as const;
  s.addMany([
    instances.box({ name: IDS.deckEven, size: [22.4, 0.36, ROAD_TILE_LENGTH], material: roadMaterial(look, look.road.color), transforms: along(INSTANCE_COUNTS.deckEven, 0, -0.18, ROAD_TILE_SPACING * 2), ...steady })
      .runtime(game.runtimeNode(IDS.deckEven)),
    instances.box({ name: IDS.deckOdd, size: [22.4, 0.36, ROAD_TILE_LENGTH], material: roadMaterial(look, look.road.colorAlt), transforms: along(INSTANCE_COUNTS.deckOdd, 0, -0.186, ROAD_TILE_SPACING * 2), ...steady })
      .runtime(game.runtimeNode(IDS.deckOdd)),
    instances.box({ name: IDS.spineA, size: [0.42, 0.05, ROAD_TILE_SPACING * 0.58], material: chevronHeatMaterial(look.accents.secondary, 1.65, true, dashNear), transforms: along(INSTANCE_COUNTS.spineA, 0, 0.03, ROAD_TILE_SPACING * 3), ...unshadowed })
      .runtime(game.runtimeNode(IDS.spineA)),
    instances.box({ name: IDS.spineB, size: [0.42, 0.05, ROAD_TILE_SPACING * 0.58], material: chevronHeatMaterial(look.accents.primary, 1.65, true, dashNear), transforms: along(INSTANCE_COUNTS.spineB, 0, 0.03, ROAD_TILE_SPACING), ...unshadowed })
      .runtime(game.runtimeNode(IDS.spineB)),
    instances.box({ name: IDS.lanes, size: [0.18, 0.04, ROAD_TILE_SPACING * 0.45], material: chevronHeatMaterial(look.accents.lanes, 0.45, true, nearColour(look.accents.lanes, look.accents.lanes, 0.1)), transforms: along(INSTANCE_COUNTS.lanes, 5.2, 0.025, ROAD_TILE_SPACING / 2), ...unshadowed })
      .runtime(game.runtimeNode(IDS.lanes)),
    instances.custom(buildTrackWallSpec(), { name: IDS.walls, material: MAT_INSTANCED_WALL_ARMOR, transforms: along(INSTANCE_COUNTS.walls, 11.3, 0.55, WALL_SPACING / 2), ...unshadowed })
      .runtime(game.runtimeNode(IDS.walls)),
    instances.custom(buildHeatsinkFinSpec(), { name: IDS.fins, material: MAT_INSTANCED_FIN_ARRAY, transforms: along(INSTANCE_COUNTS.fins, HEATSINK_FIN.lateral, HEATSINK_FIN.y, WALL_SPACING / 2), ...unshadowed })
      .runtime(game.runtimeNode(IDS.fins)),
    instances.box({ name: IDS.vents, size: THERMAL_VENT.size, material: chevronHeatMaterial(look.accents.primary, 2.2, reducedMotion), transforms: along(INSTANCE_COUNTS.vents, THERMAL_VENT.lateral, THERMAL_VENT.y, WALL_SPACING / 2), ...unshadowed })
      .runtime(game.runtimeNode(IDS.vents)),
    instances.box({ name: IDS.chevA, size: [0.22, 0.36, WALL_SPACING - 0.1], material: chevronHeatMaterial(look.accents.primary, CHEVRON_INTENSITY, reducedMotion, stripNear), transforms: along(INSTANCE_COUNTS.chevA, 10.72, 0.72, WALL_SPACING), ...unshadowed })
      .runtime(game.runtimeNode(IDS.chevA)),
    instances.box({ name: IDS.chevB, size: [0.22, 0.36, WALL_SPACING - 0.1], material: chevronHeatMaterial(look.accents.secondary, CHEVRON_INTENSITY, reducedMotion, stripNear), transforms: along(INSTANCE_COUNTS.chevB, -10.72, 0.72, WALL_SPACING), ...unshadowed })
      .runtime(game.runtimeNode(IDS.chevB)),
    instances.box({ name: IDS.gutters, size: GUTTER.size, material: moltenMaterial({ ...look.molten, reducedMotion }), transforms: along(INSTANCE_COUNTS.gutters, GUTTER.lateral, GUTTER.y, WALL_SPACING / 2), ...unshadowed })
      .runtime(game.runtimeNode(IDS.gutters)),
    instances.box({ name: IDS.carbonApron, size: [1.85, 0.12, ROAD_TILE_LENGTH], material: carbonApronMat, transforms: along(INSTANCE_COUNTS.carbonApron, 9.7, -0.04, ROAD_TILE_SPACING / 2), ...steady })
      .runtime(game.runtimeNode(IDS.carbonApron)),
    instances.box({ name: IDS.apexWearCurbs, size: [0.68, 0.08, ROAD_TILE_SPACING * 0.78], material: apexWearCurbMat, transforms: along(INSTANCE_COUNTS.apexWearCurbs, 8.65, 0.02, ROAD_TILE_SPACING / 2), ...steady })
      .runtime(game.runtimeNode(IDS.apexWearCurbs)),
    instances.box({ name: IDS.thermalCrustStrips, size: [0.46, 0.075, WALL_SPACING - 0.1], material: moltenMaterial({ ...look.molten, reducedMotion }), transforms: along(INSTANCE_COUNTS.thermalCrustStrips, 9.55, 0.04, WALL_SPACING / 2), ...unshadowed })
      .runtime(game.runtimeNode(IDS.thermalCrustStrips)),
    instances.box({ name: IDS.shadows, size: [CONTACT_SHADOW.size, 0.01, CONTACT_SHADOW.size], material: contactShadowMaterial(CONTACT_SHADOW.opacity, CONTACT_SHADOW.size / 2), transforms: along(INSTANCE_COUNTS.shadows, 0, -60, 4), ...unshadowed })
      .runtime(game.runtimeNode(IDS.shadows)),
    instances.custom(buildLaserBoltSpec(), { name: IDS.bolts, material: MAT_LASER_BOLT, transforms: along(INSTANCE_COUNTS.bolts, 0, 1.4, 20), ...unshadowed })
      .runtime(game.runtimeNode(IDS.bolts)),
    instances.custom(buildThrusterPlumeSpec(THRUSTER_PLUME.length / 2, THRUSTER_PLUME.radius), { name: IDS.thrusters, material: thrusterPlumeMaterial(THRUSTER_PLUME.length / 2, reducedMotion), transforms: along(INSTANCE_COUNTS.thrusters, 0, -60, 2), ...unshadowed })
      .runtime(game.runtimeNode(IDS.thrusters)),
    instances.box({ name: IDS.rotors, size: [ROTOR_DISC.size, 0.015, ROTOR_DISC.size], material: rotorBlurMaterial(ROTOR_DISC.size / 2, reducedMotion), transforms: along(INSTANCE_COUNTS.rotors, 0, -60, 2), ...unshadowed })
      .runtime(game.runtimeNode(IDS.rotors)),
    // 6.4.2: slanted backlit falling rain curtains (active on wet Megacity rain) + depth-bouncing plasma thruster sparks
    instances.plane({
      name: IDS.backlitRain,
      size: [0.06, 1, 2.2],
      material: backlitRainMaterial(look.weather === "rain" ? 0.34 : 0, reducedMotion),
      transforms: Array.from({ length: INSTANCE_COUNTS.backlitRain }, (_, i) => {
        const lane = ((i * 7) % 11) - 5;
        const depth = -4 - ((i * 13) % 72);
        const sideJitter = ((i * 3) % 5) * 0.42 - 0.84;
        return { position: [lane * 2.1 + sideJitter, 6, depth] as [number, number, number], rotation: [0, 0, -0.14] as [number, number, number] };
      }),
      ...unshadowed
    }).runtime(game.runtimeNode(IDS.backlitRain)),
    instances.box({
      name: IDS.plasmaSparks,
      size: [0.045, 0.045, 0.48],
      material: plasmaSparkMaterial(),
      transforms: along(INSTANCE_COUNTS.plasmaSparks, 0, -60, 1),
      ...unshadowed
    }).runtime(game.runtimeNode(IDS.plasmaSparks))
  ]);

  s.addMany(wakeNodes(look));

  // Repeated track-side arches, tunnels, iron towers, and holo billboards batched into GPU `instances.custom` pools (always visible -> stable UniformArena slots).
  // Batched arches, tunnel portals, L towers and holo billboards stay procedural (Idol batches would mount via `instances.model`).
  for (const batch of SCENERY_BATCHES) {
    s.add(buildIdolBatchedSceneryNode(batch) ?? buildBatchedSceneryNode(batch));
  }
  // Idol foundry megastructures, hazards and pickups; lava curtain, spillway, overpass and boost pad stay procedural.
  for (const anchor of SINGLE_SCENERY_ANCHORS) {
    const castShadow = !UNSHADOWED_ANCHOR_ASSETS.has(anchor.assetKey);
    s.add(hasIdolScenery(anchor) ? buildIdolSceneryNode(anchor, castShadow) : buildSingleSceneryNode(anchor, castShadow));
  }
  // Playable & rival Idol hover-drones (nose along -Z), with instanced `+Z` afterburner plumes written by main.ts.
  for (const id of DRONE_ORDER) {
    s.add(buildIdolDroneNode(id, DRONE_SPECS[id]));
  }
  // 6.4.2 prefabs.neonSign ("HEAT" / "PIT") tunnel & pit-gantry neon tube signage + material.ledBillboard pit/tunnel displays
  const foundryNeons = [
    { id: "td-neon-heat", text: "HEAT", color: "#ff7a24", flicker: "buzz" as const, seed: 301 },
    { id: "td-neon-pit", text: "PIT", color: "#38d9ff", flicker: "steady" as const, seed: 302 }
  ] as const;
  for (const cfg of foundryNeons) {
    const neon = prefabs.neonSign({
      text: cfg.text,
      color: cfg.color,
      flicker: cfg.flicker,
      emissive: 4.2,
      letterHeight: 1.15,
      tubeRadius: 0.036,
      backingFrame: true,
      tubeLight: false,
      seed: cfg.seed
    });
    const { tubeGeometry, backingGeometry } = neon.spec;
    const signParts = [
      ...(backingGeometry
        ? [
            geometry.custom(
              geometry.define({
                positions: backingGeometry.positions,
                normals: backingGeometry.normals,
                uvs: backingGeometry.uvs,
                indices: backingGeometry.indices
              }),
              {
                name: `${cfg.id}-backing`,
                material: material.pbr({ color: "#12151d", roughness: 0.65, metalness: 0.6 }),
                castShadow: false,
                receiveShadow: false
              }
            )
          ]
        : []),
      geometry.custom(
        geometry.define({
          positions: tubeGeometry.positions,
          normals: tubeGeometry.normals,
          uvs: tubeGeometry.uvs,
          indices: tubeGeometry.indices
        }),
        {
          name: `${cfg.id}-tubes`,
          material: material.emissive({ color: cfg.color, emissive: cfg.color, emissiveIntensity: 3.6, practical: true }),
          castShadow: false,
          receiveShadow: false
        }
      )
    ];
    s.add(group(cfg.id, signParts, { position: [0, -60, 0] }).runtime(game.runtimeNode(cfg.id)));
  }
  s.addMany([
    primitives
      .box({
        name: "td-led-billboard-l",
        size: [7.6, 3.4, 0.16],
        position: [0, -60, 0],
        material: material.ledBillboard({
          scanlines: 0.36,
          pixelPitch: 6.0,
          glitch: 0.16,
          emissiveIntensity: LED_PANEL_GLOW,
          accentColor: "#ff7a24",
          seed: 511
        }),
        castShadow: false,
        receiveShadow: false
      })
      .runtime(game.runtimeNode("td-led-billboard-l")),
    primitives
      .box({
        name: "td-led-billboard-r",
        size: [7.6, 3.4, 0.16],
        position: [0, -60, 0],
        material: material.ledBillboard({
          scanlines: 0.36,
          pixelPitch: 6.0,
          glitch: 0.16,
          emissiveIntensity: LED_PANEL_GLOW,
          accentColor: "#38d9ff",
          seed: 523
        }),
        castShadow: false,
        receiveShadow: false
      })
      .runtime(game.runtimeNode("td-led-billboard-r"))
  ]);
  // Transient visibility-toggling ordnance & VFX quads placed last so toggling `.setVisible()` never shifts UniformArena offsets of steady draws.
  s.add(buildIdolMineNode(IDS.mine) ?? buildProximityMineNode(IDS.mine));
  const plasmaAtlas = getPlasmaFlipbookAtlas();
  const sparksAtlas = getSparksFlipbookAtlas();
  s.addMany([
    buildShockwaveRingNode(IDS.ring),
    buildSeekerMissileNode(IDS.missile, false),
    buildSeekerMissileNode(IDS.incoming, true),
    effects.flipbook({
      name: IDS.plasmaBurst,
      texture: plasmaAtlas.texture,
      spriteColumns: plasmaAtlas.columns,
      spriteRows: plasmaAtlas.rows,
      size: 3.2,
      frameRate: 48,
      intensity: 2.2,
      color: "#5ce0ff",
      blend: "additive",
      loop: true,
      position: [0, -60, 0]
    }).runtime(game.runtimeNode(IDS.plasmaBurst)),
    effects.flipbook({
      name: IDS.sparksBurst,
      texture: sparksAtlas.texture,
      spriteColumns: sparksAtlas.columns,
      spriteRows: sparksAtlas.rows,
      size: 2.2,
      frameRate: 48,
      intensity: 2.4,
      color: "#ffa848",
      blend: "additive",
      loop: true,
      position: [0, -60, 0]
    }).runtime(game.runtimeNode(IDS.sparksBurst)),
    // 6.3.0: volumetric raymarched thruster exhaust jets (`light: false` keeps point lights strictly to HS-02 sodium lamps).
    effects.fire({
      name: IDS.thrusterJetL,
      kind: "jet",
      position: [0, -60, 0],
      scale: 0.44,
      intensity: 1.35,
      smoke: 0.12,
      light: false
    }).rotate(Math.PI / 2, 0, 0).runtime(game.runtimeNode(IDS.thrusterJetL)),
    effects.fire({
      name: IDS.thrusterJetR,
      kind: "jet",
      position: [0, -60, 0],
      scale: 0.44,
      intensity: 1.35,
      smoke: 0.12,
      light: false
    }).rotate(Math.PI / 2, 0, 0).runtime(game.runtimeNode(IDS.thrusterJetR)),
    // Aura3D 6.4.2 `effects.tireTrails` — live drift tire skidmarks ribbon synced per frame
    (() => {
      const tireTrailBuf = THERMAL_TIRE_TRAILS.handle.geometryBuffers();
      return geometry
        .custom(
          geometry.dynamic({
            positions: tireTrailBuf.positions,
            normals: tireTrailBuf.normals,
            uvs: tireTrailBuf.uvs,
            colors: tireTrailBuf.colors,
            indices: tireTrailBuf.indices,
            bounds: { min: [-2000, -100, -500000], max: [2000, 100, 500000] }
          }),
          {
            name: IDS.tireTrails,
            material: material.custom(THERMAL_TIRE_TRAILS.handle.shaderSpec({ treadContrast: 0.6, opacity: 0.88 })),
            castShadow: false,
            receiveShadow: false,
            frustumCulled: false
          }
        )
        .runtime(game.runtimeNode(IDS.tireTrails));
    })()
  ]);
  return s;
}

/** sRGB mix of a hex colour towards white (keeps the hue, lifts the value so a multiply tint keeps texture detail). */
export function liftTowardsWhite(hex: string, amount: number): string {
  const n = Number.parseInt(hex.replace("#", ""), 16);
  const ch = (shift: number) => Math.round(((n >> shift) & 255) + (255 - ((n >> shift) & 255)) * amount);
  return `#${[ch(16), ch(8), ch(0)].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

export const DRONE_HEAT_RIM = { color: "#ffd8b0", power: 4.5, intensity: 0.14 } as const;
export const PLAYER_IRON = { towardsSoot: 0.45, metallic: 0.74, roughness: 0.26, rimIntensity: 0.18 } as const;

export function playerFoundryLivery(color: string): AuraModelMaterialOverride {
  const n = Number.parseInt(color.replace("#", ""), 16);
  const soot = Number.parseInt("14110f", 16);
  const ch = (shift: number) => Math.round(((n >> shift) & 255) * (1 - PLAYER_IRON.towardsSoot) + ((soot >> shift) & 255) * PLAYER_IRON.towardsSoot);
  const iron = `#${[ch(16), ch(8), ch(0)].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  const paint = material.carPaint({ color: iron, metallic: PLAYER_IRON.metallic, roughness: PLAYER_IRON.roughness, clearcoat: 0.85, clearcoatRoughness: 0.08, envMapIntensity: 1.05 });
  return { color: iron, colorMode: "multiply", clearcoat: paint.clearcoat ?? 0.85, clearcoatRoughness: paint.clearcoatRoughness ?? 0.08, metallic: paint.metallic ?? PLAYER_IRON.metallic, roughness: paint.roughness ?? PLAYER_IRON.roughness, envMapIntensity: paint.envMapIntensity ?? 1.05, rim: { ...DRONE_HEAT_RIM, intensity: PLAYER_IRON.rimIntensity } };
}

export function droneLivery(color: string): AuraModelMaterialOverride {
  const lifted = liftTowardsWhite(color, 0.22);
  const paint = material.carPaint({ color: lifted, metallic: 0.52, roughness: 0.3, clearcoat: 0.85, clearcoatRoughness: 0.08, envMapIntensity: 1.05 });
  return { color: lifted, colorMode: "multiply", clearcoat: paint.clearcoat ?? 0.85, clearcoatRoughness: paint.clearcoatRoughness ?? 0.08, metallic: paint.metallic ?? 0.52, roughness: paint.roughness ?? 0.3, envMapIntensity: paint.envMapIntensity ?? 1.05, rim: DRONE_HEAT_RIM };
}

/**
 * Idol GLB model nodes in the foundry scene (Idol wow pass): 7 drones, the mine, the Idol single anchors and the instanced
 * Idol batches (one `instances.model` node each).
 */
export const MODEL_NODE_COUNT =
  DRONE_ORDER.length + (idolAsset("tdMine") ? 1 : 0) + SINGLE_SCENERY_ANCHORS.filter(hasIdolScenery).length +
  SCENERY_BATCHES.filter((b) => { const key = IDOL_BATCH_KEYS[b.assetKey]; return key !== undefined && idolAsset(key) !== undefined; }).length;
