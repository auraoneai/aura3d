/**
 * Splat Turf world on `@aura3d/engine` 5.5.1 (WP-17):
 * - Sunlit urban skate-arena lighting: shadowed 2-cascade directional sun + softbox studio IBL (zero ambient),
 *   contact shadows, SSAO, wet-ink SSR, extent fog, cinematic bloom, and broadcast-crisp color grading.
 * - Single-draw RGBA8 GPU splat coverage ribbon (`createTurfSplatSurface` + `wetInkRibbonSpec` paired GLSL+WGSL)
 *   replacing the former 7,200-quad dynamic paint batch (0 dynamic paint vertex uploads).
 * - Articulated PBR clearcoat & chrome hero paint-roller yoke, 32-frame `createFlipbookAtlas("ink")` bursts, and Idol
 *   image-to-3D GLBs (`art/idol.ts`) for the kid-driven hero kart, rival scrubber karts, aerosol cans, paint buckets,
 *   arena set pieces, finish gantry and sky islands (instanced, render-only; the splat ribbon is untouched).
 */
import {
  camera,
  effects,
  environments,
  geometry,
  lights,
  material,
  prefabs,
  primitives,
  scene,
  sky,
  text,
  text3D,
  world,
  type AuraApp,
  type AuraMaterialSpec,
  type AuraSceneBuilder
} from "@aura3d/engine";
import { labCameraOptions, readLabFlags } from "../../../examples/shared/lab-flags";
import {
  Batch,
  flatSpec,
  toonSpec,
  type CustomSpec
} from "../../../examples/shared/runner-kit/index";
import { CONFIG, coverageGrade, type SplatTurfSim } from "./sim";
import { LOOK, hexToRgba8, linear, paintColorFor } from "./look";
import {
  BALL_RADIUS,
  ballMesh,
  quadMesh,
  roadMesh,
  cylinderMesh,
  translateMesh,
  teardropMesh,
  stripMesh,
  type MeshData
} from "./meshes";
import {
  turfArenaCurbWallMesh,
  turfRollerCapsMesh,
  turfRollerYokeMesh
} from "./art/proceduralModels";
import {
  HERO_BODY_LOCAL,
  HERO_KART_LAYOUT,
  IDOL_DIMS,
  IdolPool,
  RIVAL_BRUSH_LOCAL,
  RIVAL_KART_LAYOUT,
  DRIVER_RIG_SCALE,
  HERO_DRIVER_ID,
  HERO_SEAT,
  RIVAL_SEAT,
  rivalDriverId,
  rivalDriverNodes,
  PAINT_BUCKET_KEYS,
  PAINT_BUCKET_NODE_IDS,
  TURF_IDOL_ASSETS,
  finishGantryNode,
  heroRoverNode,
  idolInstancedNode
} from "./art/idol";
import type { CameraPose, Shown } from "./presentation";
import { glowSpec, hazed, sunShadowedDeck, sunsetSkyOptions, type Haze } from "./art/haze";
import { ISLET_FOLD, RUN_FRAME_BOUNDS, addScenery, standing } from "./scenery";
import { thrownPaint, type PaintBox } from "./comfort";
import { createRoadPaint } from "../../../examples/shared/road-fx";
import { detectSplashTier } from "../../../examples/shared/liquid-splash";
import { ballSquash, contactShadowSpec, glossyBallSpec } from "./art/ball";
import {
  createTurfSplatSurface,
  dualWetInkSurfaceSpec,
  eraserHazardRingSpec,
  inkFlipbookSpec,
  packInkBurstTone,
  paintRibbonMesh,
  solventFoamSpec,
  wetDropletSpec,
  wetInkRibbonSpec
} from "./art/wet-ink";

export const CAMERA_FAR = 400;
export const ROAD_WIDTH = 6.4;
export const EDGE_X = 3.35;
export const CELL_Y = 0.022;
export const GRID_CELLS = CONFIG.RUN_LENGTH * CONFIG.GRID_COLS;
/** 6.0 uplift: raised gesso deck tiles per 6.4 x 1 m road row (4 across, 1 along). */
export const DECK_CELLS = [4, 1] as const;

export const BATCH_IDS = [
  "road",
  "edges",
  "paint",
  "strips",
  "can-halos",
  "can-beacons",
  "eraser-rings",
  "particles"
] as const;

/** Idol GLB pools in the scrolling road frame (instanced `setInstanceMatrices` nodes; see `art/idol.ts`). */
export const IDOL_POOL_IDS = ["cans", "bots", ...PAINT_BUCKET_NODE_IDS] as const;

import { MatrixWriter, decompose, multiply, transformPoint, trs, wheelLocal, type KartLayout, type Mat4 } from "./art/kartRig";
import { driverPose, seatedHips } from "./art/riders";
import { loadIdolHumanoid, type HumanoidDriver } from "@aura3d/engine/animation";

/** Every kart wheel (hero + rivals) is one instanced Idol draw in world space; rival scrub brushes are another. */
export const KART_WHEEL_CAPACITY = 4 * (1 + CONFIG.POOL_BOTS);
const WHEEL_GLB = { dims: IDOL_DIMS.turfKartWheel };
/** Rival scrub brush spin (rad/s), the old procedural hydro-scrubber rate. */
export const BRUSH_SPIN_RATE = 9.5;

/** Aerosol-can pickup display scale (the 0.69 m GLB reads at ~8 px at chase distance otherwise). */
export const CAN_SCALE = 1.7;

/**
 * A rammed rival eraser kart is bumped off the causeway instead of being driven through: from the contact frame it
 * slides sideways away from the rover (never across it), hops, spins and drops off the deck edge into the cloud sea.
 * `s` = metres the rover has travelled since contact; `side` = +1/-1 away from the rover. Presentation only (the sim
 * keeps the bot where it was; the hit is already resolved). Clears the rover's 1.24 m summed half-width within ~0.9 m.
 */
export function eraserKnock(s: number, side: number, reduced: boolean, clear = 0): { dx: number; dy: number; spin: number } {
  const t = Math.max(0, s);
  return { dx: side * (clear + 1.4 * t), dy: Math.max(-12, t * 0.9 - 0.12 * t * t), spin: reduced ? 0 : side * t * 0.8 };
}

/**
 * Bump pop for a kart the rover just hit: the lateral overlap at contact (summed half-widths minus the centre gap), so
 * from the first drawn frame of the knock the two karts only touch, never interpenetrate.
 */
export function knockClearance(botX: number, laneOffset: number): number {
  return Math.max(0, CONFIG.ROVER_HALF_WIDTH + CONFIG.ERASER_HALF_WIDTH - Math.abs(botX - laneOffset));
}

/** Rival karts yaw their nose this far (rad) into their lateral slide (the brush swings with it; sim footprint covers it). */
export const BOT_STEER_YAW = 0.16;

/** Rival kart instance tints: crisp cool-obsidian contrast while active, muted slate once knocked off. */
const BOT_ACTIVE_TINT = [0.76, 0.80, 0.88] as const;
const BOT_HIT_TINT = [0.36, 0.36, 0.44] as const;

/** Roadside paint pots: one every PROP_SPACING m on each side, sized and tinted from the row (no RNG). */
export const PROP_SPACING = 10;
/** Live roadside paint buckets never exceed one per PROP_SPACING rows per side across the pooled segments. */
const PROP_POOL_CAPACITY = Math.ceil(CONFIG.POOL_SEGMENTS / PROP_SPACING) * 2 + 2;
/**
 * Segment-side slot (`segment * 2 + side`) -> dense bucket-pool slot. A segment's row keeps its residue mod PROP_SPACING
 * (POOL_SEGMENTS is a multiple of it), so the at most one prop per PROP_SPACING segments per side never collide.
 */
const propSlot = (slot: number): number => (slot & 1) * Math.ceil(CONFIG.POOL_SEGMENTS / PROP_SPACING) + Math.floor((slot >> 1) / PROP_SPACING);

function propHash(row: number, side: number): number {
  const h = Math.sin(row * 12.9898 + side * 78.233) * 43758.5453;
  return h - Math.floor(h);
}

/** Roadside paint buckets sit at least this far outside the curb line (EDGE_X), plus up to PROP_SETBACK_JITTER more. */
export const PROP_SETBACK = 2.2;
export const PROP_SETBACK_JITTER = 3.6;

/** Roadside paint-bucket pose for `row`/`side` (0 left, 1 right), or null when that row carries no bucket (pure, no RNG). */
export function roadsidePropPose(row: number, side: number): { x: number; sc: number; sy: number; yaw: number; variant: number } | null {
  if (row < 0 || ((row + side * 3) % PROP_SPACING) !== 0) return null;
  const h = propHash(row, side);
  const sc = 0.6 + h * 0.45;
  return {
    x: (side === 0 ? -1 : 1) * (EDGE_X + PROP_SETBACK + h * PROP_SETBACK_JITTER),
    sc,
    sy: sc * (0.9 + propHash(row + 7, side) * 0.35),
    yaw: h * 6.28,
    variant: Math.floor(propHash(row + 3, side) * PAINT_BUCKET_KEYS.length) % PAINT_BUCKET_KEYS.length
  };
}

// The segment window slides for the entire course. Warm the largest draw of
// each colour so the renderer can retain its instance matrix and tint buffers.
function peakBucketCounts(): number[] {
  const counts = PAINT_BUCKET_KEYS.map(() => 0);
  const peaks = counts.slice();
  for (let row = 0; row < CONFIG.RUN_LENGTH + CONFIG.POOL_SEGMENTS; row++) {
    for (const side of [0, 1]) {
      const leaving = roadsidePropPose(row - CONFIG.POOL_SEGMENTS, side);
      if (leaving) counts[leaving.variant] = counts[leaving.variant]! - 1;
      const entering = roadsidePropPose(row, side);
      if (entering) {
        const index = entering.variant;
        counts[index] = counts[index]! + 1;
        peaks[index] = Math.max(peaks[index]!, counts[index]!);
      }
    }
  }
  return peaks;
}

/* ------------------------------------------------------------------ ink-burst billboard quad */

/** Vertical XY quad facing +Z for camera-facing 32-frame ink-droplet flipbook bursts. */
function billboardQuadMesh(size = 1): MeshData {
  const h = size * 0.5;
  return {
    positions: [-h, -h, 0, h, -h, 0, h, h, 0, -h, h, 0],
    normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
    uvs: [0, 1, 1, 1, 1, 0, 0, 0],
    indices: [0, 1, 2, 0, 2, 3]
  };
}

export type InkBurstKind = "can" | "solvent" | "eraser" | "stretch" | "finish";

export interface WorldOptions {
  sim: SplatTurfSim;
  aspect: number;
  /** Rigged-driver skeleton loader (default: fetch the GLB and map it; tests inject a file-backed loader). */
  loadHumanoid?: (url: string) => Promise<HumanoidDriver>;
}

export interface WorldView {
  shown?: Shown;
  camera?: CameraPose;
  reducedMotion?: boolean;
  impactShake?: readonly [number, number, number];
  impactRoll?: number;
  impactFov?: number;
}

export interface WorldRuntime {
  update(sim: SplatTurfSim, aspect: number, view?: WorldView): void;
  warm(on: boolean): void;
  spawnInkBurst(kind: InkBurstKind): void;
  /** The box round the paint in the air on the last drawn frame, or null (kept sharp by comfort.ts). */
  readonly thrown: Readonly<PaintBox> | null;
  readonly nodeCount: number;
  readonly uploadedVertices: number;
}

export interface World {
  scene: AuraSceneBuilder;
  bind(app: AuraApp): WorldRuntime;
}

/* Sunlit atmospheric horizon haze tiers — pushed well beyond active corridor so foreground & sky stay crisp. */
// 6.0 pass 2: near-tier haze cap 0.42 -> 0.3 so the mid-distance islands keep their paint.
const NEAR_HAZE: Haze = { color: linear(LOOK.haze), near: 98, far: 320, max: 0.3 };
const CLOUD_HAZE: Haze = { color: linear(LOOK.haze), near: 90, far: 310, max: 0.36 };
const FAR_HAZE: Haze = { color: linear(LOOK.haze), near: 120, far: 380, max: 0.44 };

const PROGRAMS = {
  toon: (hex: string) => hazed(toonSpec(linear(hex)), NEAR_HAZE),
  toonTone: () => hazed(toonSpec([1, 1, 1], undefined, [0, 0, 0], true), NEAR_HAZE),
  cloud: () => hazed(toonSpec([1, 1, 1], undefined, linear("#7ba6cc"), true), CLOUD_HAZE),
  far: () => hazed(toonSpec([1, 1, 1], undefined, linear("#8bb4d8"), true), FAR_HAZE),
  glow: () => glowSpec(2.1),
  /** Glossy clearcoat paint roller ball: vivid magenta pigment, sunlit sky window, warm rim, crisp silhouette ink. */
  ball: () => glossyBallSpec({ color: LOOK.ball, skyWindow: "#eef7ff", rim: "#ffe3b3", ink: LOOK.ink })
};

/** Every distinct `material.custom` program the game draws with (verified by `shaders-compile.test.ts`). */
export function allProgramSpecs(): readonly { readonly name: string; readonly spec: CustomSpec }[] {
  const sampleSplat = createTurfSplatSurface(8, CONFIG.GRID_COLS);
  return [
    { name: "toon", spec: PROGRAMS.toon(LOOK.road) },
    { name: "toon-tone", spec: PROGRAMS.toonTone() },
    {
      name: "wet-ink-ribbon",
      spec: wetInkRibbonSpec({
        splatMap: sampleSplat.texture,
        wetnessMap: sampleSplat.wetnessTexture,
        rippleMap: sampleSplat.rippleTexture,
        gradingLut: sampleSplat.gradingLut,
        gessoColor: linear("#f7f4ec"),
        sunDir: LOOK.sun,
        haze: NEAR_HAZE,
        lanes: CONFIG.GRID_COLS,
        runLength: 8,
        meniscusStrength: 1.45
      })
    },
    {
      name: "dual-wet-ink",
      spec: dualWetInkSurfaceSpec({
        baseColor: linear("#f7f4ec"),
        splatMap: sampleSplat.texture,
        sunDir: LOOK.sun
      }) as CustomSpec
    },
    { name: "ink-flipbook", spec: inkFlipbookSpec(sampleSplat.inkAtlas) },
    { name: "wet-droplet", spec: wetDropletSpec(LOOK.sun, linear(LOOK.ink), NEAR_HAZE) },
    { name: "eraser-hazard-ring", spec: eraserHazardRingSpec(NEAR_HAZE) },
    { name: "ball", spec: PROGRAMS.ball() },
    { name: "contact-shadow", spec: contactShadowSpec() },
    { name: "cloud", spec: PROGRAMS.cloud() },
    { name: "far", spec: PROGRAMS.far() },
    { name: "glow", spec: PROGRAMS.glow() },
    { name: "solvent-foam", spec: solventFoamSpec(linear(LOOK.solvent), NEAR_HAZE) },
    { name: "flat", spec: flatSpec(linear(LOOK.solvent), 0.58) }
  ];
}

const f32 = (a: readonly number[]): Float32Array => Float32Array.from(a);

function staticGeometryFrom(m: MeshData, bounds?: { readonly min: [number, number, number]; readonly max: [number, number, number] }) {
  return geometry.define({
    positions: f32(m.positions),
    normals: f32(m.normals),
    uvs: f32(m.uvs),
    indices: Uint32Array.from(m.indices),
    ...(bounds ? { bounds } : {})
  });
}

const PARTICLE_COLORS: Record<number, string> = { 1: LOOK.ball, 2: LOOK.can, 3: LOOK.solvent, 4: LOOK.eraser };
const INK_BURST_POOL = 18;
const SPLASH_DROPLET_POOL = 36;

interface InkBurstState {
  active: boolean;
  age: number;
  duration: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  rgb: readonly [number, number, number];
}

interface SplashDropletState {
  active: boolean;
  age: number;
  duration: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  radius: number;
  bounces: number;
  squash: number;
  rgb: readonly [number, number, number];
}

export function buildWorld(options: WorldOptions): World {
  void options.aspect;
  const builder: AuraSceneBuilder = scene()
    .background(LOOK.background)
    .camera(
      camera.perspective({
        ...labCameraOptions(readLabFlags(), "reversed"),
        position: [0, 8, 12],
        target: [0, 0.5, -10],
        fov: 55,
        near: 0.1,
        far: CAMERA_FAR
      })
    );

  // Sunlit outdoor skate-arena rig: 1 shadowed 2-cascade directional sun (48 deg el, -32 deg az) + softbox IBL (zero ambient).
  builder.add(
    lights.directional({
      name: "key",
      position: [-9.2, 18.6, 14.8],
      target: [0, 0, -14],
      intensity: 2.05,
      color: "#fff7e4",
      shadow: { cascades: 2, maxDistance: 88, mapSize: 2048, softness: 2.0 }
    })
  );
  builder.add(environments.studio({ preset: "softbox", name: "environment", intensity: 0.68, background: false }));

  const turfSplat = createTurfSplatSurface(CONFIG.RUN_LENGTH, CONFIG.GRID_COLS);
  const paintColorTable = LOOK.paintColors.map((hex) => hexToRgba8(hex, 255));

  const addMesh = (
    id: string,
    mesh: MeshData,
    mat: AuraMaterialSpec,
    shadow: { cast?: boolean; receive?: boolean; bounds?: { readonly min: [number, number, number]; readonly max: [number, number, number] } } = {}
  ): void => {
    builder.add(
      geometry
        .custom(staticGeometryFrom(mesh, shadow.bounds), {
          name: id,
          material: mat,
          castShadow: shadow.cast ?? false,
          receiveShadow: shadow.receive ?? false
        })
        .runtime({ id })
    );
  };

  const addBatch = (
    id: string,
    batch: Batch,
    spec: CustomSpec,
    shadow: { cast?: boolean; receive?: boolean } = {}
  ): void => {
    builder.add(
      geometry
        .custom(batch.geometry(), {
          name: id,
          material: material.custom(spec),
          castShadow: shadow.cast ?? false,
          receiveShadow: shadow.receive ?? false
        })
        .runtime({ id })
    );
  };

  const addPbrBatch = (
    id: string,
    batch: Batch,
    mat: AuraMaterialSpec,
    shadow: { cast?: boolean; receive?: boolean } = {}
  ): void => {
    builder.add(
      geometry
        .custom(batch.geometry(), {
          name: id,
          material: mat,
          castShadow: shadow.cast ?? false,
          receiveShadow: shadow.receive ?? false
        })
        .runtime({ id })
    );
  };

  // 5.7.0: the sunset gradient sky is the engine `sky.gradient` (it was a radius-380 custom dome).
  builder.add(sky.gradient(sunsetSkyOptions(LOOK.skyStops, LOOK.sunDir, LOOK.sunColor)));
  addMesh("ball", ballMesh(), material.custom(PROGRAMS.ball()), { cast: true, receive: true });
  addMesh(
    "roller-yoke",
    turfRollerYokeMesh(),
    material.turnedMetal({ color: "#e8bb4e", roughness: 0.18, anisotropy: 0.88, envMapIntensity: 1.45 }),
    { cast: true, receive: true }
  );
  addMesh(
    "roller-caps",
    turfRollerCapsMesh(),
    material.powderCoat({ color: LOOK.roadEdge, roughness: 0.34, metallic: 0.28, clearcoat: 0.62, clearcoatRoughness: 0.14 }),
    { cast: true, receive: true }
  );
  builder.add(heroRoverNode());
  for (const n of rivalDriverNodes(CONFIG.POOL_BOTS)) builder.add(n);
  addMesh("ball-shadow", quadMesh(1.42, 1.48), material.custom(contactShadowSpec()));
  builder.add(finishGantryNode());

  // Static 1,200 m wet-ink splat ribbon: 1 draw call, 0 CPU vertex rewrites!
  addMesh(
    "paint",
    paintRibbonMesh(CONFIG.RUN_LENGTH, CONFIG.GRID_COLS, 300),
    material.custom(
      wetInkRibbonSpec({
        splatMap: turfSplat.texture,
        wetnessMap: turfSplat.wetnessTexture,
        rippleMap: turfSplat.rippleTexture,
        gradingLut: turfSplat.gradingLut,
        gessoColor: linear("#eae3d4"),
        sunDir: LOOK.sun,
        haze: NEAR_HAZE,
        lanes: CONFIG.GRID_COLS,
        runLength: CONFIG.RUN_LENGTH,
        meniscusStrength: 1.45
      })
    ),
    {
      cast: false,
      receive: true,
      bounds: { min: [-3.2, -0.2, -CONFIG.RUN_LENGTH - 2], max: [3.2, 0.2, 2] }
    }
  );

  const road = new Batch(roadMesh(), CONFIG.POOL_SEGMENTS, null, RUN_FRAME_BOUNDS);
  const edges = new Batch(turfArenaCurbWallMesh(), CONFIG.POOL_SEGMENTS * 2, null, RUN_FRAME_BOUNDS);
  const strips = new Batch(stripMesh(), CONFIG.POOL_STRIPS, null, RUN_FRAME_BOUNDS);
  // Idol GLB pools: roadside paint buckets (one pool per paint colour), aerosol can pickups, rival eraser karts.
  const propPools = PAINT_BUCKET_KEYS.map(() => new IdolPool(PROP_POOL_CAPACITY));
  const propVariant = new Int8Array(CONFIG.POOL_SEGMENTS * 2).fill(-1);
  /** Drawn size of each bucket (1 full), so only the few that are folding are written again. */
  const propSize = new Float32Array(CONFIG.POOL_SEGMENTS * 2);
  const paintBox: PaintBox = { x: 0, y: 0, z: 0, halfWidth: 0, halfHeight: 0, halfDepth: 0 };
  let paintUp = false;
  const cans = new IdolPool(CONFIG.POOL_CANS);
  // Pickup readability at chase distance: a glowing hot-magenta ring under each can and a tall glowing light beacon
  // above it (unlit, over the bloom threshold), on top of a 1.7x can that spins and bobs.
  const canHalos = new Batch(cylinderMesh(0.78, 0.02, 32), CONFIG.POOL_CANS, linear(LOOK.ball), RUN_FRAME_BOUNDS);
  const canBeacons = new Batch(translateMesh(cylinderMesh(0.07, 2.4, 10), 0, 1.2, 0), CONFIG.POOL_CANS, linear(LOOK.can), RUN_FRAME_BOUNDS);
  const bots = new IdolPool(CONFIG.POOL_BOTS);
  const eraserRings = new Batch(quadMesh(2.05, 2.25), CONFIG.POOL_BOTS, null, RUN_FRAME_BOUNDS);
  const particles = new Batch(teardropMesh(0.085, 0.24, 10, 8), CONFIG.POOL_PARTICLES, [1, 1, 1], RUN_FRAME_BOUNDS);
  const splashDroplets = new Batch(teardropMesh(0.11, 0.28, 10, 8), SPLASH_DROPLET_POOL, [1, 1, 1], {
    min: [-18, -4, -36],
    max: [18, 16, 16]
  });
  const inkBursts = new Batch(billboardQuadMesh(1), INK_BURST_POOL, [1, 1, 1], {
    min: [-16, -8, -48],
    max: [16, 16, 16]
  });

  // Thick paint thrown on every can, solvent, rival and stretch hit.
  const roadPaint = createRoadPaint({ id: "turf-paint", tier: detectSplashTier(false), halfRoad: 3.2, floor: CELL_Y + 0.02, seed: 0x70f1 });
  for (const paint of roadPaint.nodes) builder.add(paint);

  const scenery = addScenery(
    builder,
    (id, batch, spec) => addBatch(id, batch, spec),
    {
      toonTone: PROGRAMS.toonTone(),
      cloud: PROGRAMS.cloud(),
      far: PROGRAMS.far(),
      keel: PROGRAMS.toon(LOOK.keel),
      glow: PROGRAMS.glow()
    },
    CONFIG.POOL_SEGMENTS,
    EDGE_X,
    (id, batch, mat) => addPbrBatch(id, batch, mat)
  );

  // 6.0 uplift (F5): the gesso deck takes the shared sun-shadow include and is laid in raised 1.6 x 1 m tiles.
  addBatch("road", road, sunShadowedDeck(PROGRAMS.toon("#eae3d4"), DECK_CELLS), { cast: false, receive: true });
  addPbrBatch(
    "edges",
    edges,
    material.terrazzo({ color: LOOK.roadEdge, roughness: 0.48, metalness: 0.04, clearcoat: 0, sheen: 0, envMapIntensity: 0.85 }),
    { cast: false, receive: true }
  );
  PAINT_BUCKET_KEYS.forEach((key, v) => builder.add(idolInstancedNode(PAINT_BUCKET_NODE_IDS[v]!, TURF_IDOL_ASSETS[key], PROP_POOL_CAPACITY)));
  addBatch("strips", strips, solventFoamSpec(linear(LOOK.solvent), NEAR_HAZE));
  addBatch("can-halos", canHalos, glowSpec(2.6));
  addBatch("can-beacons", canBeacons, glowSpec(2.4));
  builder.add(idolInstancedNode("cans", TURF_IDOL_ASSETS.turfAerosolCan, CONFIG.POOL_CANS, { cast: true, receive: true }));
  builder.add(idolInstancedNode("bots", TURF_IDOL_ASSETS.turfRivalKartShell, CONFIG.POOL_BOTS, { cast: true, receive: true }));
  addBatch("eraser-rings", eraserRings, eraserHazardRingSpec(NEAR_HAZE));
  builder.add(idolInstancedNode("kart-wheels", TURF_IDOL_ASSETS.turfKartWheel, KART_WHEEL_CAPACITY, { cast: true, receive: true }));
  builder.add(idolInstancedNode("bot-brushes", TURF_IDOL_ASSETS.turfScrubBrush, CONFIG.POOL_BOTS, { cast: true, receive: true }));
  const dropletMat = wetDropletSpec(LOOK.sun, linear(LOOK.ink), NEAR_HAZE);
  addBatch("particles", particles, dropletMat);
  addBatch("splash-droplets", splashDroplets, dropletMat);
  addBatch("ink-bursts", inkBursts, inkFlipbookSpec(turfSplat.inkAtlas));
  // 5.7.0 live-texture flipbook burst emitter (`effects.flipbook({ texture: turfSplat.inkAtlas.texture })`)
  builder.add(
    effects
      .flipbook({
        name: "ink-splash-flipbook",
        texture: turfSplat.inkAtlas.texture,
        spriteColumns: turfSplat.inkAtlas.columns,
        spriteRows: turfSplat.inkAtlas.rows,
        frameRate: 30,
        size: 1.45,
        intensity: 1.15,
        color: LOOK.ball,
        blend: "alpha",
        loop: true,
        position: [0, -60, 0]
      })
      .runtime({ id: "ink-splash-flipbook" })
  );

  // Continuous pressurized paint-mist trailing the roller yoke while painting.
  builder.add(
    effects
      .particles({
        name: "roller-mist",
        position: [0, 0.16, 0.34],
        maxParticles: 30,
        rate: 24,
        speed: 1.55,
        shape: "cone",
        coneAngleDeg: 28,
        size: 0.085,
        lifetime: 0.26,
        color: LOOK.ball,
        lifetimeColorRamp: [LOOK.ball, LOOK.can],
        blend: "alpha"
      })
      .runtime({ id: "roller-mist" })
  );

  // Aura3D 6.4.2 material.slimeGel — glossy wet paint blobs & barriers framing the turf arena shoulders.
  const slimeBlobColors = ["#ff2e88", "#14c9c9", "#ffb400"] as const;
  const slimeBlobMats = slimeBlobColors.map((col) =>
    material.slimeGel({
      wobble: 0.36,
      color: col,
      transmission: 0.56,
      ior: 1.42
    })
  );
  const slimeBlobSpots: readonly { readonly id: string; readonly pos: readonly [number, number, number]; readonly matIdx: number; readonly scale: readonly [number, number, number] }[] = [
    { id: "st-paint-blob-0", pos: [-4.18, 0.34, -6.5], matIdx: 0, scale: [1.18, 0.68, 1.08] },
    { id: "st-paint-blob-1", pos: [4.18, 0.34, -6.5], matIdx: 1, scale: [1.12, 0.66, 1.14] },
    { id: "st-paint-blob-2", pos: [-4.22, 0.38, -16.0], matIdx: 2, scale: [1.24, 0.72, 1.1] },
    { id: "st-paint-blob-3", pos: [4.22, 0.38, -16.0], matIdx: 0, scale: [1.2, 0.7, 1.16] },
    { id: "st-paint-blob-4", pos: [-4.25, 0.4, -26.0], matIdx: 1, scale: [1.28, 0.74, 1.12] },
    { id: "st-paint-blob-5", pos: [4.25, 0.4, -26.0], matIdx: 2, scale: [1.22, 0.72, 1.18] }
  ];
  for (const blob of slimeBlobSpots) {
    builder.add(
      primitives.sphere({
        name: blob.id,
        size: 1.12,
        params: { widthSegments: 22, heightSegments: 16 },
        position: [blob.pos[0], blob.pos[1], blob.pos[2]],
        material: slimeBlobMats[blob.matIdx]!,
        castShadow: false,
        receiveShadow: true
      })
        .scale([blob.scale[0], blob.scale[1], blob.scale[2]])
        .runtime({ id: blob.id })
    );
  }

  // Aura3D 6.4.2 material.soapBubble — iridescent paint splash bubbles rising & bobbing along turf paint vents.
  const paintBubbleMat = material.soapBubble({
    filmThicknessNm: [260, 760],
    swirlSpeed: 1.5,
    filmIor: 1.37,
    baseOpacity: 0.38
  });
  const paintBubbleSpots: readonly { readonly id: string; readonly x: number; readonly z: number; readonly size: number; readonly phase: number }[] = [
    { id: "st-paint-bubble-0", x: -4.28, z: -8.2, size: 0.72, phase: 0.0 },
    { id: "st-paint-bubble-1", x: 4.28, z: -9.8, size: 0.68, phase: 1.1 },
    { id: "st-paint-bubble-2", x: -4.32, z: -17.5, size: 0.84, phase: 2.3 },
    { id: "st-paint-bubble-3", x: 4.32, z: -19.2, size: 0.76, phase: 3.5 },
    { id: "st-paint-bubble-4", x: -4.35, z: -27.5, size: 0.88, phase: 4.7 },
    { id: "st-paint-bubble-5", x: 4.35, z: -29.0, size: 0.82, phase: 5.8 }
  ];
  for (const bub of paintBubbleSpots) {
    builder.add(
      primitives.sphere({
        name: bub.id,
        size: bub.size,
        params: { widthSegments: 20, heightSegments: 14 },
        position: [bub.x, 1.4, bub.z],
        material: paintBubbleMat,
        castShadow: false,
        receiveShadow: false
      }).runtime({ id: bub.id })
    );
  }

  // Aura3D 6.4.2 soaring skyway birds (`world.flock`, zero floating mid-air crowd proxies), frameless "TURF" neon marquee, live `text.gpu` SDF banner & capture shockwave.
  builder.add(
    world.flock({
      id: "st-arena-flock",
      name: "st-arena-flock",
      preset: "birds",
      count: 18,
      bounds: { min: [-24, 9.0, -58], max: [24, 17.0, -12] },
      minSpeed: 4.5,
      maxSpeed: 8.5,
      seed: 6412
    })
  );
  builder.add(
    prefabs.neonSign({
      id: "st-turf-marquee",
      name: "st-turf-marquee",
      text: "TURF",
      color: "#ff3898",
      flicker: "steady",
      emissive: 6.2,
      letterHeight: 1.75,
      tubeRadius: 0.065,
      backingFrame: false,
      tubeLight: false,
      seed: 6412
    }).position(0, 8.8, -28)
  );
  const turfGpuBanner = text.gpu({
    content: "TURF 0%  GRADE C  X1",
    backend: "slug",
    size: 1.0,
    color: "#ff3898",
    outlineColor: "#3b1f47",
    align: "center",
    tabular: true,
    position: [0, 6.2, -26]
  });
  builder.add(
    text3D(turfGpuBanner.layout.content, {
      name: "st-turf-banner",
      backend: "sdf",
      sdfGlyphAtlas: "shared",
      sdfOcclusion: "show",
      size: 0.88,
      depth: 0.02,
      material: material.emissive({
        color: "#ff3898",
        emissive: "#ff2e88",
        emissiveIntensity: 0.85,
        practical: true
      }),
      castShadow: false
    })
      .position(0, 6.2, -26)
      .runtime({ id: "st-turf-banner" })
  );
  const turfShockwave = effects.shockwave({
    name: "st-turf-shockwave",
    origin: [0, -500, 0],
    maxRadius: 5.4,
    distortion: 0.36,
    duration: 0.48,
    ringWidth: 0.14,
    chromaticSplit: 0.22,
    tint: "#ff44aa"
  });
  turfShockwave.update(1.0);
  const stShockJson = turfShockwave.toJSON();
  const stShockMat = stShockJson.material?.kind === "custom" && stShockJson.material.custom
    ? (() => {
        const swU = turfShockwave.shockwave.getUniforms();
        return {
          ...stShockJson.material,
          custom: {
            ...stShockJson.material.custom,
            uniforms: {
              ...stShockJson.material.custom.uniforms,
              u_shockOrigin: { type: "vec3" as const, value: [...(swU.u_shockOrigin!.value as readonly number[])] },
              u_shockParams: { type: "vec4" as const, value: [...(swU.u_shockParams!.value as readonly number[])] }
            }
          }
        };
      })()
    : stShockJson.material;
  builder.add({ ...stShockJson, material: stShockMat, frustumCulled: false, runtime: { id: "st-turf-shockwave" } });

  // Sunlit Eevee wet-paint post stack: contact shadows, SSAO, wet-ink SSR, cinematic bloom, grade & subtle vignette (haze handled per-material in NEAR/CLOUD/FAR_HAZE so sky dome stays 100% crisp).
  builder
    // 6.0 uplift: contact shadow and GTAO at production strength (were 0.52 / 0.38) so the kart, rollers, cans, buckets
    // and lamp posts sit on the deck; wet-ink SSR strong enough to read on fresh paint (was 0.12).
    .add(effects.contactShadows({ length: 0.4, thickness: 0.14, steps: 12, intensity: 0.9 }))
    // 6.0 pass 2: AO 1 -> 2 (an exponent on visibility in 6.0): the kart, cans, buckets and lamp posts ground hard.
    .add(effects.ambientOcclusion({ name: "ao", intensity: 2, radius: 1.4, falloff: 0.75 }))
    .add(effects.screenSpaceReflections({ name: "ssr", intensity: 0.32, roughness: 0.18 }))
    .add(effects.cinematicBloom({ name: "bloom", intensity: LOOK.post.bloom.intensity, threshold: LOOK.post.bloom.threshold }))
    .add(effects.colorGrade({ name: "grade", ...LOOK.post.grade }))
    .add(effects.vignette({ name: "vignette", intensity: LOOK.post.vignette.intensity, smoothness: LOOK.post.vignette.smoothness, color: LOOK.post.vignette.color }));

  return {
    scene: builder,
    bind(app: AuraApp): WorldRuntime {
      const handles = new Map<string, ReturnType<AuraApp["nodes"]["require"]>>();
      const node = (id: string) => {
        let h = handles.get(id);
        if (!h) handles.set(id, (h = app.nodes.require(id)));
        return h;
      };
      const maybeController = app.camera;
      if (!maybeController) throw new Error("splat-turf: the app exposes no camera controller");
      const controller = maybeController;

      // 0 = dry gesso, 1 = glossy painted, 2 = cyan solvent wash; -1 forces initial sync.
      const cellTone = new Int8Array(GRID_CELLS).fill(-1);
      const segRow = new Float64Array(CONFIG.POOL_SEGMENTS).fill(Number.NaN);
      const stripKey = Array.from({ length: CONFIG.POOL_STRIPS }, () => "");
      const canKey = Array.from({ length: CONFIG.POOL_CANS }, () => "");
      const botShown = Array.from({ length: CONFIG.POOL_BOTS }, () => false);
      const botHit = new Int8Array(CONFIG.POOL_BOTS).fill(-1);
      const botKnockFrom = new Float64Array(CONFIG.POOL_BOTS).fill(Number.NaN);
      const botKnockSide = new Int8Array(CONFIG.POOL_BOTS);
      const botKnockClear = new Float64Array(CONFIG.POOL_BOTS);
      const particleShown = Array.from({ length: CONFIG.POOL_PARTICLES }, () => false);
      const particleKind = new Int8Array(CONFIG.POOL_PARTICLES).fill(-1);
      const bursts: InkBurstState[] = Array.from({ length: INK_BURST_POOL }, () => ({
        active: false,
        age: 0,
        duration: 0.42,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        size: 1,
        rgb: [1, 0.2, 0.55]
      }));
      const droplets: SplashDropletState[] = Array.from({ length: SPLASH_DROPLET_POOL }, () => ({
        active: false,
        age: 0,
        duration: 0.72,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        radius: 1,
        bounces: 0,
        squash: 0,
        rgb: [1, 0.2, 0.55]
      }));
      let burstCursor = 0;
      let dropletCursor = 0;
      let burstSerial = 0;
      let lastBurstClock = 0;
      let splashFlipbookLeft = 0;
      let splashFlipbookAt: [number, number, number] = [0, -60, 0];
      let lastDistance = 0;
      let lastRollerRippleDist = -10;
      let lastLane = Number.NaN;
      let lastTime = 0;
      let lateral = 0;
      let lastSquash = "";
      let lastTurfBannerText = turfGpuBanner.layout.content;
      // Rigged drivers: skeletons load once (the GLB is already fetched by the renderer; this reads its glTF JSON).
      const load = options.loadHumanoid ?? ((url: string) => loadIdolHumanoid(url));
      let heroDriver: HumanoidDriver | undefined;
      let rivalDriver: HumanoidDriver | undefined;
      let heroHips: readonly [number, number, number] = [0, 0.5, 0];
      let rivalHips: readonly [number, number, number] = [0, 0.5, 0];
      const driversReady = Promise.all([
        load(TURF_IDOL_ASSETS.turfHeroDriverRig.url).then((d) => { heroDriver = d; heroHips = seatedHips(d); }),
        load(TURF_IDOL_ASSETS.turfRivalDriverRig.url).then((d) => { rivalDriver = d; rivalHips = seatedHips(d); })
      ]).catch((e: unknown) => { console.warn("splat-turf: rigged drivers unavailable", e); });
      void driversReady;
      const wheelWriter = new MatrixWriter(KART_WHEEL_CAPACITY);
      const brushWriter = new MatrixWriter(CONFIG.POOL_BOTS);
      const pushKartWheels = (parent: Mat4, layout: KartLayout, spin: number, steer: number): void => {
        for (let w = 0; w < 4; w++) wheelWriter.push(multiply(parent, wheelLocal(layout, WHEEL_GLB, w, spin, steer)));
      };

      function spawnInkBurst(kind: InkBurstKind): void {
        const count = kind === "finish" ? 4 : kind === "eraser" ? 3 : 2;
        const baseHex =
          kind === "can"
            ? LOOK.can
            : kind === "solvent"
              ? LOOK.solvent
              : kind === "eraser"
                ? "#ff2e6c"
                : kind === "stretch"
                  ? paintColorFor(Math.floor(lastDistance))
                  : LOOK.finish;
        const rgb = linear(baseHex);
        const laneX = Number.isFinite(lastLane) ? lastLane : 0;
        splashFlipbookAt = [laneX, 0.72, -0.35];
        splashFlipbookLeft = kind === "eraser" || kind === "finish" ? 0.44 : 0.34;
        // Expanding GPU wet-paint impact ripple on the turf ribbon for every burst event.
        const rippleRadius =
          kind === "finish" ? 3.4 : kind === "eraser" ? 2.8 : kind === "solvent" ? 2.5 : kind === "stretch" ? 2.4 : 1.9;
        const rippleStrength = kind === "eraser" || kind === "finish" ? 1.35 : 1.05;
        turfSplat.triggerRipple(laneX, -lastDistance, rippleRadius, rippleStrength, lastTime);

        for (let k = 0; k < count; k += 1) {
          const slot = bursts[burstCursor % INK_BURST_POOL]!;
          burstCursor += 1;
          burstSerial += 1;
          const angle = ((burstSerial * 2.39996) % (Math.PI * 2));
          const spread = 0.24 + (k % 3) * 0.16;
          slot.active = true;
          slot.age = 0;
          slot.duration = kind === "eraser" ? 0.46 : 0.38;
          slot.x = laneX + Math.cos(angle) * spread;
          slot.y = 0.48 + (k % 2) * 0.22;
          slot.z = -0.25 - k * 0.18;
          slot.vx = Math.cos(angle) * (1.2 + k * 0.45);
          slot.vy = 1.45 + (k % 2) * 0.65;
          slot.vz = -0.8 - k * 0.35;
          slot.size = kind === "eraser" ? 1.55 : kind === "solvent" ? 1.35 : 1.2;
          slot.rgb = rgb;
        }

        roadPaint.hit({ x: laneX, y: 0.4, road: -lastRoadZ, rgb, speed: lastSpeed, strength: kind === "eraser" || kind === "finish" ? 1.3 : 1 }, lastReduced);

        // Erupt glossy 3D bouncing wet-paint droplets that arc upward and rebound elastically off the turf deck.
        const dropCount = kind === "finish" ? 18 : kind === "eraser" ? 16 : kind === "solvent" ? 13 : 10;
        const altRgb = linear(kind === "eraser" ? LOOK.ball : kind === "solvent" ? "#ffffff" : paintColorFor(Math.floor(lastDistance)));
        for (let d = 0; d < dropCount; d += 1) {
          const drop = droplets[dropletCursor % SPLASH_DROPLET_POOL]!;
          dropletCursor += 1;
          burstSerial += 1;
          const phi = ((burstSerial * 2.39996 + d * 0.41) % (Math.PI * 2));
          const speed = (kind === "eraser" || kind === "finish" ? 2.8 : 2.1) + ((d * 37) % 10) * 0.22;
          drop.active = true;
          drop.age = 0;
          drop.duration = 0.62 + ((d * 19) % 7) * 0.055;
          drop.x = laneX + Math.cos(phi) * 0.24;
          drop.y = 0.36 + (d % 3) * 0.14;
          drop.z = -0.18 + Math.sin(phi) * 0.22;
          drop.vx = Math.cos(phi) * speed;
          drop.vy = 3.6 + ((d * 29) % 9) * 0.38;
          drop.vz = Math.sin(phi) * speed - 1.2;
          drop.radius = 0.85 + ((d * 13) % 6) * 0.16;
          drop.bounces = 0;
          drop.squash = 0;
          drop.rgb = d % 3 === 0 ? altRgb : rgb;
        }
        // Trigger Aura3D 6.4.2 refractive shockwave ring on turf captures / paint splashes.
        if (!lastReduced) {
          turfShockwave.trigger([laneX, 0.16, -0.2]);
          stShockActive = true;
          const swNode = app.nodes.get("st-turf-shockwave");
          const sw = turfShockwave.shockwave;
          swNode?.setPosition(laneX, 0.16, -0.2);
          swNode?.setUniform?.("u_shockTint", [rgb[0], rgb[1], rgb[2]]);
          swNode?.setUniform?.("u_shockOrigin", [laneX, 0.16, -0.2]);
          swNode?.setUniform?.("u_shockParams", [Math.max(0.15, sw.getCurrentRadius()), sw.getProgress(), sw.getCurrentDistortion(), sw.ringWidth]);
        }
      }

      let stShockActive = false;
      let lastReduced = false;
      let lastRoadZ = 0;
      let lastSpeed = 0;
      const paintNodes: Pick<AuraApp["nodes"], "get"> = { get: (id) => app.nodes.get?.(id) };

      function updateInkBursts(dt: number, reduced: boolean): void {
        lastReduced = reduced;
        const stepDt = Math.min(0.05, Math.max(0, dt));
        const safeStep = stepDt > 0 ? stepDt : 1 / 60;
        if (stShockActive) {
          const progress = turfShockwave.update(safeStep);
          const sw = turfShockwave.shockwave;
          const swNode = app.nodes.get("st-turf-shockwave");
          swNode?.setUniform?.("u_shockOrigin", [sw.origin[0], sw.origin[1], sw.origin[2]]);
          swNode?.setUniform?.("u_shockParams", [sw.getCurrentRadius(), progress, sw.getCurrentDistortion(), sw.ringWidth]);
          if (progress >= 1) stShockActive = false;
        }
        for (let i = 0; i < INK_BURST_POOL; i += 1) {
          const b = bursts[i]!;
          if (!b.active) continue;
          b.age += safeStep;
          if (b.age >= b.duration || reduced) {
            b.active = false;
            inkBursts.collapse(i);
            continue;
          }
          const t = b.age / b.duration;
          const x = b.x + b.vx * b.age;
          const y = Math.max(0.18, b.y + b.vy * b.age - 3.6 * b.age * b.age);
          const z = b.z + b.vz * b.age;
          const sc = b.size * (0.65 + 0.75 * Math.sin(Math.min(1, t * 1.35) * Math.PI * 0.5));
          const frame = Math.min(31, Math.floor(t * 32));
          inkBursts.place(i, x, y, z, 0, sc, sc, sc);
          inkBursts.setTone(i, packInkBurstTone(frame, b.rgb));
        }
        inkBursts.flush(node("ink-bursts"), false);

        for (let i = 0; i < SPLASH_DROPLET_POOL; i += 1) {
          const d = droplets[i]!;
          if (!d.active) continue;
          d.age += safeStep;
          if (d.age >= d.duration || reduced) {
            d.active = false;
            splashDroplets.collapse(i);
            continue;
          }
          d.vy -= 15.8 * safeStep;
          d.x += d.vx * safeStep;
          d.y += d.vy * safeStep;
          d.z += d.vz * safeStep;
          d.squash = Math.max(0, d.squash - safeStep * 5.5);
          const floorY = CELL_Y + 0.06;
          if (d.y <= floorY && d.vy < 0) {
            d.y = floorY;
            d.vy = Math.abs(d.vy) * 0.54;
            d.vx *= 0.82;
            d.vz *= 0.82;
            d.squash = 1.0;
            if (d.bounces === 0 && Math.abs(d.x) <= CONFIG.LANE_LIMIT + 0.45) {
              turfSplat.triggerRipple(d.x, -lastDistance + d.z, 0.72, 0.58, lastTime);
            }
            d.bounces += 1;
          }
          const fade = Math.max(0.18, 1 - d.age / d.duration);
          const base = d.radius * fade;
          const stretch = Math.min(1.65, 1 + Math.abs(d.vy) * 0.09);
          const sx = base * (1 + d.squash * 0.52);
          const sy = base * (d.squash > 0.05 ? 1 - d.squash * 0.44 : stretch);
          const yaw = Math.atan2(d.vx, d.vz);
          splashDroplets.place(i, d.x, d.y, d.z, yaw, sx, sy, sx);
          splashDroplets.setTone(i, d.rgb);
        }
        splashDroplets.flush(node("splash-droplets"), false);
        const splashNode = app.nodes.get?.("ink-splash-flipbook");
        if (splashNode) {
          if (splashFlipbookLeft > 0 && !reduced) {
            splashFlipbookLeft = Math.max(0, splashFlipbookLeft - (stepDt > 0 ? stepDt : 1 / 60));
            splashNode.setVisible(true);
            splashNode.setPosition(splashFlipbookAt[0], splashFlipbookAt[1], splashFlipbookAt[2]);
          } else {
            splashFlipbookLeft = 0;
            splashNode.setVisible(false);
            splashNode.setPosition(0, -60, 0);
          }
        }
      }

      function updatePaint(sim: SplatTurfSim, distance: number, laneOffset: number, time: number, dt: number, reduced: boolean): void {
        const full = distance < lastDistance - 5 || (distance < 0.01 && lastDistance > 0.01);
        if (full) {
          turfSplat.clearAll();
          cellTone.fill(0);
          lastRollerRippleDist = -10;
        }
        const from = full ? 0 : Math.max(0, Math.floor(distance) - 25);
        const to = full ? CONFIG.RUN_LENGTH : Math.min(CONFIG.RUN_LENGTH, Math.floor(distance) + 13);
        const washRow = Math.floor(distance);
        const colorCount = paintColorTable.length;
        let paintedFresh = false;
        for (let r = from; r < to; r++) {
          const stretchColor = paintColorTable[Math.floor(r / 25) % colorCount]!;
          for (let c = 0; c < CONFIG.GRID_COLS; c++) {
            const idx = r * CONFIG.GRID_COLS + c;
            const painted = sim.grid[idx] === 1;
            const wash =
              !painted &&
              sim.o.wipeFlash > 0 &&
              r >= washRow - CONFIG.ERASER_WIPE_METERS - 1 &&
              r <= washRow + CONFIG.SOLVENT_LENGTH + 1;
            const state = painted ? 1 : wash ? 2 : 0;
            if (cellTone[idx] === state) continue;
            cellTone[idx] = state;
            turfSplat.writeCell(r, c, state, stretchColor);
            if (state === 1) paintedFresh = true;
          }
        }
        if (paintedFresh && !reduced && distance - lastRollerRippleDist >= 1.35) {
          turfSplat.triggerRipple(laneOffset, -distance, 1.15, 0.78, time);
          lastRollerRippleDist = distance;
        }
        turfSplat.stepWetness(reduced ? 0 : dt, time, -distance);
        turfSplat.flush();
        lastDistance = distance;
      }

      function update(sim: SplatTurfSim, aspect: number, view: WorldView = {}): void {
        const o = sim.o;
        const distance = view.shown?.distance ?? o.distance;
        const back = view.shown?.back ?? 0;
        const laneOffset = view.shown?.laneOffset ?? o.laneOffset;
        const time = view.shown?.time ?? o.time;
        const roadZ = distance - back;
        const reduced = view.reducedMotion === true;

        // Road + clearcoat barriers + roadside props: rewritten only when a segment recycles.
        for (let i = 0; i < o.segments.length; i++) {
          const seg = o.segments[i]!;
          if (segRow[i] === seg.row) continue;
          segRow[i] = seg.row;
          road.place(i, 0, -0.15, -seg.row - 0.5, 0, 1, 1, 1);
          edges.place(i * 2, -EDGE_X, -0.12, -seg.row - 0.5, 0, 1, 1, 1);
          edges.place(i * 2 + 1, EDGE_X, -0.12, -seg.row - 0.5, 0, 1, 1, 1);
          scenery.placeSegment(i, seg.row);
          for (let side = 0; side < 2; side++) {
            const slot = i * 2 + side;
            const prev = propVariant[slot]!;
            if (prev >= 0) {
              propPools[prev]!.collapse(propSlot(slot));
              propVariant[slot] = -1;
            }
            const prop = roadsidePropPose(seg.row, side);
            if (!prop) continue;
            propPools[prop.variant]!.place(propSlot(slot), prop.x, -0.35, -seg.row - 0.5, prop.yaw, prop.sc, 0, 0, prop.sy);
            propVariant[slot] = prop.variant;
            propSize[slot] = 1;
            scenery.placeIslet(seg.row, side, prop.x, prop.sc);
          }
        }
        // The buckets fold away with the islands they stand on.
        for (let slot = 0; slot < propVariant.length; slot++) {
          if (propVariant[slot]! < 0) continue;
          const row = segRow[slot >> 1]!, size = Math.fround(standing(ISLET_FOLD, roadZ - row - 0.5)), pool = propPools[propVariant[slot]!]!;
          if (propSize[slot] === size) continue;
          propSize[slot] = size;
          if (size <= 0.01) { pool.collapse(propSlot(slot)); continue; }
          const prop = roadsidePropPose(row, slot & 1)!;
          pool.place(propSlot(slot), prop.x, -0.35, -row - 0.5, prop.yaw, prop.sc * size, 0, 0, prop.sy * size);
        }

        const paintDt = time >= lastTime && time - lastTime < 0.25 ? time - lastTime : 0;
        if (roadZ < lastRoadZ - 5 || o.phase === "splash") roadPaint.clear();
        lastRoadZ = roadZ; lastSpeed = o.speed;
        roadPaint.frame(paintNodes, paintDt, roadZ);
        paintUp = thrownPaint(roadPaint.blobs.matrices, roadPaint.blobs.live > 0 ? roadPaint.blobs.capacity : 0, roadPaint.crown.active ? roadPaint.crown.sheets : null, paintBox);
        updatePaint(sim, distance, laneOffset, time, paintDt, reduced);

        // Solvent strips and pressurized aerosol cans: written when they spawn / recycle.
        for (let i = 0; i < o.strips.length; i++) {
          const s = o.strips[i]!;
          const key = s.active ? `${s.row}:${s.col}` : "";
          if (stripKey[i] === key) continue;
          stripKey[i] = key;
          if (s.active) strips.place(i, s.col - CONFIG.LANE_LIMIT, 0.04, -s.row - CONFIG.SOLVENT_LENGTH / 2, 0, 1, 1, 1);
          else strips.collapse(i);
        }
        for (let i = 0; i < o.cans.length; i++) {
          const c = o.cans[i]!;
          const key = c.active ? `${c.row}:${c.col}` : "";
          if (canKey[i] === key) continue;
          canKey[i] = key;
          if (c.active) {
            const cx = c.col - CONFIG.LANE_LIMIT;
            const cz = -c.row - 0.5;
            canHalos.place(i, cx, 0.02, cz, 0, 1, 1, 1);
            canBeacons.place(i, cx, 0, cz, 0, 1, 1, 1);
          } else {
            cans.collapse(i);
            canHalos.collapse(i);
            canBeacons.collapse(i);
          }
        }
        // Live cans spin and bob every frame (presentation only; collection is the sim's row/col test).
        for (let i = 0; i < o.cans.length; i++) {
          const c = o.cans[i]!;
          if (!c.active) continue;
          const spin = reduced ? c.row * 0.7 : c.row * 0.7 + time * 2.4;
          const bob = reduced ? 0.05 : 0.05 + 0.08 * (0.5 + 0.5 * Math.sin(time * 4 + c.row));
          cans.place(i, c.col - CONFIG.LANE_LIMIT, bob, -c.row - 0.5, spin, CAN_SCALE);
        }

        const botFrames: { x: number; y: number; z: number; yaw: number; dir: number; slot: number }[] = [];
        // Karts knocked in the same step (a strike) share one bump pop so they fly off in formation.
        let strikeClear = 0;
        for (let i = 0; i < o.bots.length; i++) {
          const b = o.bots[i]!;
          if (b.active && b.hit && Number.isNaN(botKnockFrom[i]!)) strikeClear = Math.max(strikeClear, knockClearance(b.x, laneOffset));
        }
        // Rival eraser karts face the approaching player (+Z) and slide laterally every frame; active karts wear a crisp obsidian/hazard ground halo.
        for (let i = 0; i < o.bots.length; i++) {
          const b = o.bots[i]!;
          if (!b.active) {
            if (botShown[i]) {
              bots.collapse(i);
              eraserRings.collapse(i);
              botShown[i] = false;
            }
            continue;
          }
          const steer = reduced ? 0 : Math.max(-0.22, Math.min(0.22, b.dir * BOT_STEER_YAW));
          if (!b.hit) botKnockFrom[i] = Number.NaN;
          else if (Number.isNaN(botKnockFrom[i]!)) {
            botKnockFrom[i] = distance;
            botKnockSide[i] = b.x > laneOffset ? 1 : b.x < laneOffset ? -1 : b.x >= 0 ? 1 : -1;
            botKnockClear[i] = strikeClear;
          }
          const knock = b.hit ? eraserKnock(distance - botKnockFrom[i]!, botKnockSide[i]!, reduced, botKnockClear[i]!) : { dx: 0, dy: 0, spin: 0 };
          const bx = b.x + knock.dx;
          bots.place(i, bx, knock.dy, -b.row, steer + knock.spin);
          if (!b.hit) {
            eraserRings.place(i, bx, CELL_Y + 0.018, -b.row, steer, 1, 1, 1);
          } else {
            eraserRings.collapse(i);
          }
          botFrames.push({ x: bx, y: knock.dy, z: -b.row, yaw: steer + knock.spin, dir: b.dir, slot: i });
          botShown[i] = true;
          const hitState = b.hit ? 1 : 0;
          if (botHit[i] !== hitState) {
            botHit[i] = hitState;
            bots.setTint(i, b.hit ? BOT_HIT_TINT : BOT_ACTIVE_TINT);
          }
        }

        for (let i = 0; i < o.particles.length; i++) {
          const p = o.particles[i]!;
          if (!p.active) {
            if (particleShown[i]) {
              particles.collapse(i);
              particleShown[i] = false;
            }
            continue;
          }
          const s = Math.max(0.22, p.life * 1.45);
          particles.place(i, p.x, p.y, -p.z, 0, s * 0.85, s * 1.35, s * 0.85);
          particleShown[i] = true;
          if (particleKind[i] !== p.kind) {
            particleKind[i] = p.kind;
            particles.setTone(i, linear(PARTICLE_COLORS[p.kind] ?? LOOK.ball));
          }
        }

        // Scrolling frame: one node transform per corridor layer.
        for (const id of BATCH_IDS) {
          node(id).setPosition(0, id === "paint" ? CELL_Y : 0, roadZ);
        }
        const roadFrame = [0, 0, roadZ] as const;
        node("finish").setPosition(0, 0, roadZ - CONFIG.RUN_LENGTH);
        road.flush(node("road"));
        edges.flush(node("edges"));
        propPools.forEach((pool, v) => pool.flush(node(PAINT_BUCKET_NODE_IDS[v]!), false, roadFrame));
        strips.flush(node("strips"), false);
        node("strips").setUniform?.("foamTime", reduced ? 0 : time);
        node("paint").setUniform?.("corridorMeta", [CONFIG.GRID_COLS, CONFIG.RUN_LENGTH, -distance, 1.45]);
        canHalos.flush(node("can-halos"), false);
        canBeacons.flush(node("can-beacons"), false);
        cans.flush(node("cans"), false, roadFrame);
        bots.flush(node("bots"), false, roadFrame);
        eraserRings.flush(node("eraser-rings"), false);
        node("eraser-rings").setUniform?.("ringClock", reduced ? 0 : time);
        particles.flush(node("particles"));
        scenery.update(node, roadZ, distance, time, reduced);

        // Hero roller ball + gimbaled chrome roller yoke + pressurized mist.
        const bursting = o.phase === "bursting";
        const gone = o.phase === "gameOver";
        const scale = bursting ? 1 + (1 - o.burstTimer / CONFIG.BURST_SECONDS) * 0.6 : 1;
        const dt = time - lastTime;
        if (Number.isFinite(lastLane) && dt > 1e-4 && dt < 0.25) {
          lateral += ((laneOffset - lastLane) / dt - lateral) * Math.min(1, dt * 18);
        } else {
          lateral = 0;
        }
        lastLane = laneOffset;
        lastTime = time;

        const burstDt = time >= lastBurstClock ? time - lastBurstClock : 1 / 60;
        lastBurstClock = time;
        updateInkBursts(burstDt, reduced);

        const [qx, qy, qz] = ballSquash(o.phase === "playing" ? lateral : 0, o.speed, reduced);
        const ball = node("ball");
        ball.setPosition(laneOffset, BALL_RADIUS * scale, 0).setRotation(distance / BALL_RADIUS, 0, 0).setScale(scale).setVisible(!gone);
        const squashKey = `${qx.toFixed(3)},${qy.toFixed(3)},${qz.toFixed(3)},${scale.toFixed(3)}`;
        if (squashKey !== lastSquash) {
          ball.setUniform?.("crSquash", [qx, qy, qz, BALL_RADIUS * scale]);
          lastSquash = squashKey;
        }

        const yokeBank = reduced ? 0 : Math.max(-0.28, Math.min(0.28, -lateral * 0.042));
        const yokePitch = reduced ? -0.14 : -0.14 - Math.min(0.12, Math.max(0, (o.speed - CONFIG.SPEED_INIT) * 0.006));
        const roverPitch = reduced ? 0 : -Math.min(0.08, Math.max(0, (o.speed - CONFIG.SPEED_INIT) * 0.004));
        node("roller-yoke")
          .setPosition(laneOffset, BALL_RADIUS * scale, 0)
          .setRotation(yokePitch, yokeBank * 0.35, yokeBank)
          .setScale(scale)
          .setVisible(!gone);
        node("roller-caps")
          .setPosition(laneOffset, BALL_RADIUS * scale, 0)
          .setRotation(yokePitch, yokeBank * 0.35, yokeBank)
          .setScale(scale)
          .setVisible(!gone);
        node("ink-rover-body")
          .setPosition(laneOffset, BALL_RADIUS * scale, 0)
          .setRotation(roverPitch, yokeBank * 0.42, yokeBank * 0.65)
          .setScale(scale)
          .setVisible(!gone);
        // Moving parts: hero wheels roll by distance / radius and steer with the lateral speed; rival wheels roll with
        // their lateral slide and steer into it; rival scrub brushes spin continuously (world-space instanced draws).
        wheelWriter.begin();
        brushWriter.begin();
        if (!gone) {
          const heroParent = multiply(
            trs([laneOffset, BALL_RADIUS * scale, 0], [roverPitch, yokeBank * 0.42, yokeBank * 0.65], scale),
            HERO_BODY_LOCAL
          );
          const heroSteer = reduced ? 0 : Math.max(-0.4, Math.min(0.4, -lateral * 0.08));
          pushKartWheels(heroParent, HERO_KART_LAYOUT, distance / HERO_KART_LAYOUT.wheelRadius, heroSteer);
        }
        // Hero driver: nested under `ink-rover-body` (5.7.0 parent-local handle) with constant local seat transform so
        // driver tracks kart pitch/roll/scale in lockstep with zero lag.
        const speedRatio = Math.max(0, Math.min(1, (o.speed - CONFIG.SPEED_INIT) / Math.max(1e-6, CONFIG.SPEED_INIT)));
        if (heroDriver) {
          const hs = DRIVER_RIG_SCALE.turfHeroDriverRig;
          const steerIn = reduced ? 0 : Math.max(-1, Math.min(1, -lateral * 0.2));
          const seatLocal = decompose(multiply(
            HERO_BODY_LOCAL,
            trs([HERO_SEAT[0] - hs * heroHips[0], HERO_SEAT[1] - hs * heroHips[1], HERO_SEAT[2] - hs * heroHips[2]], [0, 0, 0], hs)
          ));
          node(HERO_DRIVER_ID)
            .setPosition(seatLocal.t[0], seatLocal.t[1], seatLocal.t[2])
            .setRotation(seatLocal.rot[0], seatLocal.rot[1], seatLocal.rot[2])
            .setScale(seatLocal.s)
            .setVisible(!gone)
            .setAnimationPose?.(driverPose(heroDriver, { steer: steerIn, time, speed: speedRatio, reduced }).pose as never);
        }
        const brushSpin = reduced ? 0 : -time * BRUSH_SPIN_RATE;
        for (const f of botFrames) {
          const parent = trs([f.x, f.y, f.z + roadZ], [0, f.yaw, 0]);
          pushKartWheels(parent, RIVAL_KART_LAYOUT, f.x / RIVAL_KART_LAYOUT.wheelRadius, reduced ? 0 : f.dir * 0.45);
          brushWriter.push(multiply(parent, multiply(trs([0, RIVAL_BRUSH_LOCAL.y, RIVAL_BRUSH_LOCAL.z], [brushSpin, 0, 0]), trs([0, -IDOL_DIMS.turfScrubBrush[1] / 2, 0]))));
          if (rivalDriver) {
            const rs = DRIVER_RIG_SCALE.turfRivalDriverRig;
            const at = transformPoint(parent, [RIVAL_SEAT[0] - rs * rivalHips[0], RIVAL_SEAT[1] - rs * rivalHips[1], RIVAL_SEAT[2] - rs * rivalHips[2]]);
            node(rivalDriverId(f.slot))
              .setPosition(at[0], at[1], at[2])
              .setRotation(0, f.yaw, 0)
              .setVisible(true)
              .setAnimationPose?.(driverPose(rivalDriver, { steer: reduced ? 0 : f.dir * 0.8, time: time + f.slot * 0.7, speed: 0.5, reduced }).pose as never);
          }
        }
        for (let i = 0; i < CONFIG.POOL_BOTS; i++) if (!o.bots[i]!.active) node(rivalDriverId(i)).setVisible(false);
        wheelWriter.end(node("kart-wheels"));
        brushWriter.end(node("bot-brushes"));
        node("roller-mist")
          .setPosition(laneOffset, 0.16, 0.34)
          .setVisible(!gone && !reduced && o.phase === "playing" && o.wipeFlash <= 0);
        node("ball-shadow")
          .setPosition(laneOffset - 0.05, CELL_Y + 0.014, 0.22)
          .setScale([scale * qx, 1, scale * qz])
          .setVisible(!gone);

        // Aura3D 6.4.2 glossy slimeGel paint-blob wobble, rising soapBubble paint splash bubbles & live GPU turf banner.
        for (let i = 0; i < slimeBlobSpots.length; i++) {
          const blob = slimeBlobSpots[i]!;
          const wob = reduced ? 0 : Math.sin(time * 3.2 + i * 1.15) * 0.08;
          node(blob.id).setScale([blob.scale[0] * (1 + wob), blob.scale[1] * (1 - wob * 0.8), blob.scale[2] * (1 + wob * 0.5)]);
        }
        for (let i = 0; i < paintBubbleSpots.length; i++) {
          const bub = paintBubbleSpots[i]!;
          const cycle = reduced ? 0.35 : ((time * 0.32 + bub.phase * 0.17) % 1);
          const y = 0.85 + cycle * 2.55;
          const swayX = reduced ? 0 : Math.sin(time * 2.1 + bub.phase) * 0.22;
          const popScale = Math.sin(Math.PI * Math.min(1, Math.max(0.05, cycle))) * 0.35 + 0.72;
          node(bub.id)
            .setPosition(bub.x + swayX, y, bub.z)
            .setRotation(0, reduced ? 0 : time * 0.7 + bub.phase, 0)
            .setScale(popScale);
        }
        const covPct = Math.round(o.coverage * 100);
        const nextTurfBanner = `TURF ${covPct}%  GRADE ${coverageGrade(covPct)}  X${o.mult}`;
        if (nextTurfBanner !== lastTurfBannerText) {
          lastTurfBannerText = nextTurfBanner;
          turfGpuBanner.reshape(nextTurfBanner);
          (node("st-turf-banner") as ReturnType<typeof node> & { setText?(value: string): void }).setText?.(nextTurfBanner);
        }

        // Chase camera + deterministic sim shake + real-time ImpactRig trauma/roll/FOV kick.
        const c = view.camera ?? { x: 0.5 * laneOffset, y: 5, z: 9, lookX: laneOffset, lookY: 0.5, lookZ: -10 };
        const shake = reduced ? 0 : o.shake * 0.25;
        const impactShake = view.impactShake ?? [0, 0, 0];
        const sx = shake * Math.sin(time * 47) + (reduced ? 0 : impactShake[0]);
        const sy = shake * Math.cos(time * 53) + (reduced ? 0 : impactShake[1]);
        const roll = reduced ? 0 : (view.impactRoll ?? 0);
        const baseFov = aspect >= 1 ? 55 : 55 + 25 * Math.min(1, (1 - aspect) / 0.5);
        const speedFov = reduced || o.phase !== "playing" ? 0 : (o.speed - CONFIG.SPEED_INIT) * 0.5;
        const fov = Math.max(46, Math.min(86, baseFov + speedFov + (reduced ? 0 : (view.impactFov ?? 0))));
        controller.setPose(
          {
            position: [c.x + sx, c.y + sy, c.z],
            target: [c.lookX, c.lookY, c.lookZ],
            up: [Math.sin(roll), Math.cos(roll), 0],
            fov
          },
          { cut: false }
        );
      }

      const batches = [
        road,
        edges,
        strips,
        canHalos,
        canBeacons,
        eraserRings,
        particles,
        splashDroplets,
        inkBursts,
        ...scenery.batches
      ];

      function warm(on: boolean): void {
        // Leave the real bucket pools untouched while warming each colour's
        // peak draw below the deck, inside the chase camera frustum.
        if (on) {
          peakBucketCounts().forEach((count, variant) => {
            const batch = new IdolPool(count);
            for (let i = 0; i < count; i++) batch.place(i, 0, -1, -15, 0, 0.001);
            batch.flush(node(PAINT_BUCKET_NODE_IDS[variant]!));
          });
          strips.place(0, 0, -50, -60, 0, 1, 1, 1);
          cans.place(0, 0, -50, -60, 0);
          bots.place(0, 0, -50, -60, 0);
          eraserRings.place(0, 0, -50, -60, 0, 1, 1, 1);
          particles.place(0, 0, -50, -60, 0, 1, 1, 1);
          splashDroplets.place(0, 0, -50, -60, 0, 1, 1, 1);
          inkBursts.place(0, 0, -50, -60, 0, 1, 1, 1);
        } else {
          propPools.forEach((pool, variant) => pool.flush(node(PAINT_BUCKET_NODE_IDS[variant]!), true, [0, 0, lastDistance]));
          strips.collapse(0);
          cans.collapse(0);
          bots.collapse(0);
          eraserRings.collapse(0);
          particles.collapse(0);
          splashDroplets.collapse(0);
          inkBursts.collapse(0);
          stripKey.fill("");
          canKey.fill("");
          botShown.fill(false);
          botHit.fill(-1);
          particleShown.fill(false);
        }
        strips.flush(node("strips"), false);
        cans.flush(node("cans"), true);
        bots.flush(node("bots"), true);
        eraserRings.flush(node("eraser-rings"), false);
        particles.flush(node("particles"));
        splashDroplets.flush(node("splash-droplets"), false);
        inkBursts.flush(node("ink-bursts"), false);
        roadPaint.warm(paintNodes, on);
      }

      return {
        update,
        warm,
        spawnInkBurst,
        get thrown() { return paintUp ? paintBox : null; },
        get nodeCount() {
          return handles.size;
        },
        get uploadedVertices() {
          return batches.reduce((sum, b) => sum + b.uploadedVertices, 0);
        }
      };
    }
  };
}
