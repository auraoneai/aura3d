/**
 * Craterline GP world on the public `@aura3d/engine` surface: sintered lunar-regolith
 * track ribbon (`geometry.dynamic` + author attributes + paired GLSL/WGSL `material.custom`),
 * stratified basalt/anorthosite crater rim, terrain-grounded instanced lunar boulders,
 * sunlit crescent Earthrise + banded ochre gas giant, multi-lobe clearcoat/chrome/studioGlass
 * rovers with articulated cornering poses, low-G regolith dust plumes, and chase camera.
 */
import { camera, effects, environments, geometry, instances, lights, material, primitives, scene, sky, world, type AuraApp } from "@aura3d/engine";
import { MESHY_ASSETS } from "./meshy-assets";
import {
  COURSE_LENGTH,
  GATES,
  RESONANCE_GATES,
  RIDERS,
  SKATE_LOOPS,
  collectibles,
  groundHeight,
  islandHeight,
  meteorLane,
  rampHeightAt,
  trackLane,
  type Route,
  type Vehicle
} from "../../../examples/strange-orbit-port/course";
import { buildCourse, buildIslands, buildIslet, buildLoops, buildRamps, veilQuad, type MeshData } from "../../../examples/strange-orbit-port/meshes";
import { applyMat3, axisRotation, basisMatrix, matrixToEulerZYX, multiplyMat3, type Mat3 } from "../../../examples/strange-orbit-port/orient";
import { COLONY_STATIONS, dressingPlan, lehmer } from "../../../examples/strange-orbit-port/obstacles";
import { hexLinear } from "../../../examples/strange-orbit-port/palette";
import { loopFrame, type RaceState } from "../../../examples/strange-orbit-port/race";
import type { GhostPose } from "../../../examples/strange-orbit-port/progress";
import { atmosphereSpec, boostWarpSpec, lunarDustSpec, mineralSpec, planetRingSpec, ringCalmFor, pointQuadSpec, pointsSpec, riderShadowSpec, skySpec, solidSpec, trackSpec, veilSpec, type SolidExtra } from "./materials";
import { EARTHRISE_RADIUS } from "./shaders";
import { drawnSurfaceNoise, mainFrame, routeFrame } from "../../../examples/strange-orbit-port/track";
import { Vec3 } from "../../../examples/strange-orbit-port/vec3";
import { EARTHRISE_POSITION, GOUACHE_SKY_GRADIENT, LOOKS, SECTOR_LERP_SECONDS, type OrbitLook } from "./art/look";
import type { InView } from "./art/comfort";
import { createRegolith, type Regolith, type RegolithRider } from "./art/regolith";
import { RIM, RIM_UNIT, buildCraterRim, rimScatter } from "../../../examples/strange-orbit-port/art/craterRim";
import { GRID_PAN, countdownShot, createBoostCue, createCameraFeel, createPostDirector, createSectorDirector, RACING_MOTION_BLUR, resultsOrbitAngle, type PostFrame } from "./art/director";
import {
  createBatchedCourseGatesNode,
  createBatchedResonanceCrystalsNode,
  createCourseSideRocksInstancedNodes,
  createGhostRiderNode,
  createLunarLanderNode,
  createLunarObservatoryNode,
  createLunarRiderVehicleNode,
  createMeteorRockNode,
  createRiderSubPartNode,
  createRimScatterInstancedNodes,
  createTrackBeaconInstancedNodes
} from "../../../examples/strange-orbit-port/art/proceduralModels";
import {
  GHOST_MATERIAL,
  HERO_BIKES,
  IDOL_BIKE_CONE_OFFSET,
  IDOL_BIKE_WHEEL_OFFSET,
  RIVAL_BIKES,
  WHEEL_BLUR_RATE,
  WHEEL_SPIN_SHOWN_MAX,
  bikeRiderFrame,
  createCoveredRiderPartNode,
  createIdolBikeBodyNode,
  createIdolBikeWheelNode,
  createIdolRiderNode,
  createWheelBlurNode,
  IDOL_BIKE_CLEARCOAT_OVERRIDES,
  IDOL_RIDER_OVERRIDES,
  PORTRAIT_BIKE_OVERRIDES,
  PORTRAIT_RIDER_OVERRIDES,
  riderKeyFor,
  riderScale,
  riderUrl,
  createIdolDishNode,
  createIdolFuelTankNode,
  createIdolGhostRiderNode,
  createIdolHabitatNode,
  createIdolLanderNode,
  createIdolObservatoryNode,
  createIdolSolarArrayNode,
  createIdolStartGantryNode,
  createIdolTrailerNode,
  SET_PIECE_ISLETS,
  type SetPieceKey
} from "./art/idolModels";
import { createIdolRiderAnimator, riderNodePosition, type RiderKey, type RiderSeatFrame } from "../../../examples/strange-orbit-port/art/idolRider";
import type { IdolBikeKey } from "../../../examples/strange-orbit-port/art/idolFit";
import { loadIdolHumanoid, type HumanoidDriver } from "@aura3d/engine/animation";
import { createFlipbookAtlas } from "@aura3d/engine/game";
import { EXHAUST_FLAME, EXHAUST_SMOKE, ORBIT_VFX, ORBIT_VFX_COLORS, orbitVfxFor, registerOrbitVfx } from "../../../examples/strange-orbit-port/art/vfx";
import { labCameraOptions, readLabFlags, resolveLabBackend } from "../../../examples/shared/lab-flags";
import { quadGeometryInput, quadUpdater } from "../../../examples/strange-orbit-port/point-quads";

/**
 * `effects.flipbook` copies every option onto the effect node and the runtime node handle reads `node.visible`, so a
 * pooled plume can start hidden; `AuraEffectNode` does not declare `visible`, hence this wider option type.
 */
type HiddenFlipbookOptions = NonNullable<Parameters<typeof effects.flipbook>[0]> & { readonly visible?: boolean };
const flipbookWithVisibility = (options: HiddenFlipbookOptions) => effects.flipbook(options);

export { lehmer };

type Rgb = readonly [number, number, number];
type Scene = ReturnType<typeof scene>;

export interface WorldOptions {
  readonly vehicle: Vehicle;
  readonly rider: number;
  readonly quality: "high" | "low";
  /** Time trial: add a translucent ghost rider for the saved best run (SO-E3). */
  readonly ghost?: boolean;
  /** `prefers-reduced-motion`: damp the zero-G spin and bank (SO-E2). */
  readonly reducedMotion?: boolean;
  /** GU47 look variant (`?look=original` keeps the 4.6.1 look); default gouache. */
  readonly look?: OrbitLook;
}

/** Seconds and metres of the rebound after a zero-G crash, so the rider never rests inside the scenery it hit (SO-E5). */
export const IMPACT_REBOUND = { seconds: 0.2, metres: 0.6 } as const;
/** Zero-G spin and bank are scaled by this under reduced motion. */
export const REDUCED_MOTION_SPIN = 0.25;

const f32 = (a: readonly number[]): Float32Array => Float32Array.from(a);

function dynamicFrom(m: MeshData, withPigments: boolean) {
  const attributes: Record<string, { itemSize: 1 | 2 | 3 | 4; data: Float32Array }> = {};
  if (withPigments) {
    attributes.pigmentBase = { itemSize: 3, data: f32(m.pigmentBase) };
    attributes.pigmentVein = { itemSize: 3, data: f32(m.pigmentVein) };
    attributes.pigmentChalk = { itemSize: 3, data: f32(m.pigmentChalk) };
    attributes.paintOriginal = { itemSize: 1, data: f32(m.paintOriginal) };
  }
  return geometry.dynamic({
    positions: f32(m.positions),
    normals: f32(m.normals),
    uvs: f32(m.uvs),
    indices: Uint32Array.from(m.indices),
    attributes
  });
}

/** 6.4.2 Single-draw peripheral radial boost warp speed-line tunnel geometry (68 streaks around local +Z). */
function buildBoostWarpGeometry(count = 68) {
  const rng = lehmer(6401);
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.08;
    const radius = 3.2 + rng() * 4.4;
    const cx = Math.cos(angle) * radius;
    const cy = Math.sin(angle) * radius * 0.72;
    const halfW = 0.022 + rng() * 0.032;
    const tx = -Math.sin(angle) * halfW;
    const ty = Math.cos(angle) * halfW;
    const seed = rng();
    const speedSeed = rng();
    const base = i * 4;
    const corners: readonly (readonly [number, number, number, number])[] = [
      [cx - tx, cy - ty, 0, 0],
      [cx + tx, cy + ty, 0, 1],
      [cx + tx, cy + ty, 1, 1],
      [cx - tx, cy - ty, 1, 0]
    ];
    for (const [x, y, u, v] of corners) {
      positions.push(x, y, 0);
      normals.push(seed, speedSeed, 0);
      uvs.push(u, v);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return geometry.dynamic({
    positions: f32(positions),
    normals: f32(normals),
    uvs: f32(uvs),
    indices: Uint32Array.from(indices)
  });
}

/** 6.4.2 Single-draw low-G sunlit lunar regolith dust field wrapping around the player bike. */
function buildLunarDustGeometry(count = 160) {
  const rng = lehmer(6407);
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const quad: readonly (readonly [number, number, number, number])[] = [
    [-1, -1, 0, 0],
    [1, -1, 1, 0],
    [1, 1, 1, 1],
    [-1, 1, 0, 1]
  ];
  for (let i = 0; i < count; i++) {
    const px = (rng() - 0.5) * 32;
    const py = rng() * 11;
    const pz = (rng() - 0.5) * 32;
    const seed = rng();
    const base = i * 4;
    for (const [cx, cy, u, v] of quad) {
      positions.push(px, py, pz);
      normals.push(cx, cy, seed);
      uvs.push(u, v);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return geometry.dynamic({
    positions: f32(positions),
    normals: f32(normals),
    uvs: f32(uvs),
    indices: Uint32Array.from(indices)
  });
}

/** The look `buildWorld` is building (set once at its start; the material helpers below bake the matching shader variant). */
let activeLook: OrbitLook = "gouache";
const trackMaterial = () => material.custom(trackSpec(activeLook));
/** GU47 phase 3: rider shadow quads (player + 5 rivals), length and width in metres at scale 1. */
const RIDER_SHADOWS = 6;
const SHADOW_LENGTH = 4.2;
const SHADOW_WIDTH = 1.5;
const solidMaterial = (base: Rgb, glow: Rgb = [0, 0, 0], glowAmount = 0, banding = 0, extra: SolidExtra = {}) => material.custom(solidSpec(base, glow, glowAmount, banding, extra, activeLook));
const mineralMaterial = (base: Rgb, opal: boolean) => material.custom(mineralSpec(base, opal, activeLook));
const pointsMaterial = (additive: boolean) => material.custom(pointsSpec(additive));
/**
 * Sprite draws (stars, stardust, exhaust): `gl_PointSize` points by default; with a lab backend requested
 * (`?backend=webgpu|auto`) the same sprites as screen-aligned quads (point-quads.ts), since WebGPU has no point size.
 * Set once per `buildWorld`; the default scene is unchanged.
 */
let spriteQuads = false;
const spriteGeometry = (input: Parameters<typeof geometry.dynamic>[0] & { positions: Float32Array; attributes: Record<string, { itemSize: 1 | 2 | 3 | 4; data: Float32Array }> }) =>
  spriteQuads ? geometry.dynamic(quadGeometryInput(input.positions, input.attributes)) : geometry.dynamic(input);
const spriteMaterial = (additive: boolean) => spriteQuads ? material.custom(pointQuadSpec(additive)) : pointsMaterial(additive);

function hslToRgb(h: number, s: number, l: number): Rgb {
  const k = (n: number): number => (n + h * 12) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number): number => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const lin = (c: number): number => (c < 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return [lin(f(0)), lin(f(8)), lin(f(4))];
}

function mixHex(a: string, b: string, t: number): string {
  const ch = (h: string, i: number): number => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
  const out = [0, 1, 2].map((i) => Math.round(ch(a, i) * (1 - t) + ch(b, i) * t).toString(16).padStart(2, "0"));
  return `#${out.join("")}`;
}

const euler = (m: Mat3): [number, number, number] => [...matrixToEulerZYX(m)];

export const RIVAL_COLORS: readonly (readonly [string, string])[] = [
  ["#6aa8c9", "#efd7a0"], ["#d6a24b", "#4e697b"], ["#8d7bc4", "#f0dcb4"], ["#6fbf8e", "#d86a43"], ["#c96a6a", "#ead8a0"]
];

/** GU47 SO47-M2: gouache rival liveries (cobalt, vermilion, violet, chalk, deep teal); none uses the amber/jade objective colours. */
/** SO47-L4: tail points on the nearest rivals (the art direction caps practicals at 6). */
export const TAIL_LIGHTS = 3;

/** SO47-N1: drawn-lean gain (0.24 rad sim lean -> ~25 degrees), landing squash depth, planet spin in rad/s. */
export const LEAN_GAIN = 1.8;
/** Drawn bike lean cap (rad, 20 degrees): owner QA Nov 18 saw the bike rolled 30 degrees over with the rider hanging off. */
export const DRAWN_LEAN_MAX = 0.35;
export const drawnLean = (lean: number): number => Math.max(-DRAWN_LEAN_MAX, Math.min(DRAWN_LEAN_MAX, lean));
/** Drawn lean slew limit (rad/s): about 1.15 degrees per 60 Hz frame, so a respawn or landing never snaps the bike's roll. */
export const DRAWN_LEAN_RATE = 1.2;
/** Next drawn lean: follows the capped target at most DRAWN_LEAN_RATE * dt per frame (dt 0 = hold). */
export function slewLean(prev: number, target: number, dt: number): number {
  const goal = drawnLean(target);
  const step = DRAWN_LEAN_RATE * Math.max(0, dt);
  return prev + Math.max(-step, Math.min(step, goal - prev));
}
/** Lunar colony outposts: defined with their colliders in obstacles.ts (pass-through QA, Nov 18), re-exported here. */
export { COLONY_STATIONS };
/** Idol model of each colony station kind (for its footprint islet). */
const COLONY_KEYS = { habitat: "cgHabitat", dish: "cgDish", solar: "cgSolarArray", trailer: "cgTrailer", fuel: "cgFuelTank" } as const;
/** Local turn of the wheel blur disc: the cylinder's +Y axis onto +X, the Idol wheel's axle (then `idolWheel` like the wheel). */
/** Checkpoint curtain opacity vs the chase eye's signed distance to the curtain plane (m): 0 inside ~2.5 m, 1 beyond 12 m. */
export const VEIL_FADE_NEAR = 2.5;
export const VEIL_FADE_FAR = 12;
export function veilCameraFade(planeDistance: number): number {
  const t = Math.max(0, Math.min(1, (Math.abs(planeDistance) - VEIL_FADE_NEAR) / (VEIL_FADE_FAR - VEIL_FADE_NEAR)));
  return t * t * (3 - 2 * t);
}
export const BLUR_DISC_AXIS: Mat3 = axisRotation("z", -Math.PI / 2);
export const LANDING_SQUASH = 0.09;
const PLANET_SPIN = 0.01;

/** SO47-W2: beacon lamp glow steps (rest, then the leader pulse); quantised so the material is rewritten only on a step. */
export const BEACON_GLOW: readonly number[] = [7, 9, 11, 14];
const beaconLampMaterial = (glow: number) => material.glowingEmissive({ color: "#58e8ff", emissive: "#32d8ff", emissiveIntensity: glow, roughness: 0.14, clearcoat: 0, sheen: 0, practical: true });
const BEACON_LAMP_MATERIALS = BEACON_GLOW.map((glow) => beaconLampMaterial(glow));

/** SO47-W2: metres between amber beacon posts. */
export const BEACON_SPACING = 40;

/**
 * Crisp Lunar GP factory racing liveries for Sol (Pearl-Alabaster Ceramic), Ciel (Lunar Cobalt), and Ember (Solar Crimson).
 * Matches `evidence/strange-orbit-port/screens/final/boost-1280.jpg` while keeping pairwise RGB distance >= 205 (>> 40 gate).
 */
const HERO_RACING_LIVERIES: readonly string[] = ["#ede8df", "#3c84c4", "#cf4836"];

export function riderSuitTint(rider: number): string {
  const clamped = Math.max(0, Math.min(RIDERS.length - 1, rider));
  return HERO_RACING_LIVERIES[clamped] ?? mixHex(RIDERS[clamped]!.color, "#ede8df", 0.65);
}

/** Transforms a rider sub-part's local `[dx, dy, dz]` offset through the full pitched/rolled `base` basis. */
export function computeRiderPartWorldOffset(
  base: Mat3,
  [dx, dy, dz]: readonly [number, number, number],
  scale: number | readonly [number, number, number]
): [number, number, number] {
  const [sx, sy, sz] = typeof scale === "number" ? [scale, scale, scale] : scale;
  return applyMat3(base, [dx * sx, dy * sy, dz * sz]);
}

export const GOUACHE_LIVERIES: readonly string[] = ["#3f78c0", "#c4503c", "#8a62cc", "#e2d6bb", "#2f7464"];

const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

interface PartSpec {
  readonly id: string;
  readonly kind: string;
  readonly offset: readonly [number, number, number];
  /** Local rotation applied after the rider basis. */
  readonly local: Mat3;
  /** Wheels: the local axis the roll angle turns about (procedural wheels "y", Idol wheels "x"). */
  readonly spinAxis?: "x" | "y";
}

interface Riderrig {
  readonly root: string;
  readonly parts: readonly PartSpec[];
}

/** Idol pass: rig parts the Idol bike+rider body already shows (kept as empty nodes so every rig id still exists). */
const IDOL_COVERED_PARTS: ReadonlySet<string> = new Set(["fairing", "torso", "visor", "nozzleL", "nozzleR"]);

/** Local yaw that turns each procedural lunar rider vehicle (`-Z` nose -> `+X` rig forward, `+Z` rear bells -> `-X` aft). */
const MODEL_YAW: Record<Vehicle, Mat3> = { bike: axisRotation("y", -Math.PI / 2), skate: axisRotation("y", -Math.PI / 2) };

export function riderRig(index: number, vehicle: Vehicle, look: OrbitLook): Riderrig {
  const root = `rider-${index}`;
  const wheel = multiplyMat3(IDENTITY, axisRotation("x", Math.PI / 2));
  const bikeLean = axisRotation("z", -0.66); // ~37.8 deg MotoGP tuck aligning gloved hands onto enclosed clip-on grips
  const bikeHelmetPitch = axisRotation("z", -0.18); // forward-tilted racing gaze down the track
  const skateLean = axisRotation("z", -0.22);
  const skateHelmetPitch = axisRotation("z", -0.10);
  const alongForward = axisRotation("z", Math.PI / 2); // cylinder/cone axis +Y -> -X (aft exhaust)
  const part = (kind: string, offset: readonly [number, number, number], local: Mat3 = IDENTITY, spinAxis?: "x" | "y"): PartSpec => ({ id: `${root}-${kind}`, kind, offset, local, ...(spinAxis ? { spinAxis } : {}) });
  if (look !== "gouache") {
    return { root, parts: [part("model", [0, 0, 0], MODEL_YAW[vehicle])] };
  }
  if (vehicle === "skate") {
    return {
      root,
      parts: [
        part("model", [0, 0, 0], MODEL_YAW.skate),
        part("fairing", [0.02, 0.13, 0]),
        part("wheelF", [0.33, 0.09, 0], wheel),
        part("wheelR", [-0.33, 0.09, 0], wheel),
        part("nozzleL", [-0.43, 0.16, 0.11], alongForward),
        part("nozzleR", [-0.43, 0.16, -0.11], alongForward),
        part("coneL", [-0.54, 0.16, 0.11], alongForward),
        part("coneR", [-0.54, 0.16, -0.11], alongForward),
        part("torso", [0.02, 1.04, 0], skateLean),
        part("visor", [0.14, 1.29, 0], skateHelmetPitch)
      ]
    };
  }
  // Idol pass: the gouache bike is a wheel-less, rider-less Idol body (art/idolModels.ts); its axle hubs sit 0.78 m fore
  // and aft and its stacked tail pipes higher than the procedural bike's, so the wheels and boost cones follow them. The
  // Idol wheels have their axle on local X (turned onto the rig's lateral +Z) and roll about it; a translucent blur disc
  // covers each above WHEEL_BLUR_RATE; `rider` is the rigged Idol racer (offset set at runtime from its hip height).
  const W = IDOL_BIKE_WHEEL_OFFSET, C = IDOL_BIKE_CONE_OFFSET;
  const idolWheel = axisRotation("y", -Math.PI / 2);
  const blurDisc = multiplyMat3(idolWheel, BLUR_DISC_AXIS);
  return {
    root,
    parts: [
      part("model", [0, 0, 0], MODEL_YAW.bike),
      part("fairing", [0.48, 0.79, 0]),
      part("wheelF", [W.front, W.y, 0], idolWheel, "x"),
      part("wheelR", [W.rear, W.y, 0], idolWheel, "x"),
      // the blur disc is a cylinder (axis +Y): turn its axis onto X first, then onto the lateral axle like the wheel. The
      // runtime pose replaces the node's authored rotation, so without this the disc lay flat under the bike (GPU QA F2)
      part("blurF", [W.front, W.y, 0], blurDisc),
      part("blurR", [W.rear, W.y, 0], blurDisc),
      part("rider", [0, 0.4, 0], axisRotation("y", Math.PI / 2)),
      part("nozzleL", [-0.64, 0.57, 0.195], alongForward),
      part("nozzleR", [-0.64, 0.57, -0.195], alongForward),
      part("coneL", [C.forward, C.up, C.side], alongForward),
      part("coneR", [C.forward, C.up, -C.side], alongForward),
      part("torso", [-0.02, 0.84, 0], bikeLean),
      part("visor", [0.16, 1.03, 0], bikeHelmetPitch)
    ]
  };
}

export interface WorldRuntime {
  warmRace(state: RaceState, aspect: number, signal: AbortSignal): Promise<void>;
  streamDeferredProps?(): void;
  update(state: RaceState, dt: number, time: number, view: "chase" | "wide", aspect: number, shake?: { readonly x: number; readonly y: number; readonly roll: number; readonly fovDelta?: number }, ghost?: GhostPose | null): void;
  resetCamera(): void;
  /** A zero-G crash along `normal`: push the drawn rider out along it for `IMPACT_REBOUND.seconds`. */
  impact(normal: readonly [number, number, number]): void;
  /** GU47 SO47-V1 / C1: a race event for the VFX pack and the camera kicks (presentation only). */
  event(ev: { readonly type: string; readonly point?: readonly [number, number, number] }): void;
  /** QA: where the rider at `index` (6 = trial ghost) would land on screen with the last camera pose (x, y in 0..1 from top left). */
  projectRider(index: number, aspect: number): { x: number; y: number; depth: number } | null;
  /** The player as this frame's camera sees it (metres right, up, ahead); null before the first frame. */
  riderInView(): InView | null;
  readonly nodeCount: number;
}

export interface World {
  readonly scene: Scene;
  bind(app: AuraApp): WorldRuntime;
}

/** Neutral-room environment intensity, calibrated on the remote runner against the 4.3.7 rider-region luma (docs/audits/lanes/g15.md). */
export const ENVIRONMENT_INTENSITY = 0.9;

function environmentIntensity(fallback: number = ENVIRONMENT_INTENSITY): number {
  const raw = typeof location !== "undefined" ? new URLSearchParams(location.search).get("env") : null;
  const parsed = raw === null ? Number.NaN : Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 4 ? parsed : fallback;
}

/** `?env=neutral` (SO47-E1): the neutral room instead of the captured nebula probe. */
function neutralEnvironment(): boolean {
  return typeof location !== "undefined" && new URLSearchParams(location.search).get("env") === "neutral";
}

export function buildWorld(options: WorldOptions): World {
  const { vehicle, rider } = options;
  const high = options.quality === "high";
  const look: OrbitLook = options.look ?? "gouache";
  activeLook = look;
  const labBackend = resolveLabBackend(readLabFlags(), "auto");
  const webgpuActive = typeof navigator !== "undefined" && "gpu" in navigator && Boolean((navigator as { gpu?: unknown }).gpu);
  spriteQuads = labBackend === "webgpu" || (labBackend === "auto" && webgpuActive);
  /** Debug switch: `?off=lights,bloom,grade,vignette,sky,atmo,stars2,rocks,lintel` disables individual look upgrades (bisecting a render problem). */
  const off = new Set((typeof location !== "undefined" ? new URLSearchParams(location.search).get("off") ?? "" : "").split(",").filter(Boolean));
  const builder: Scene = scene()
    .background("#05060d")
    .camera(camera.perspective({ ...labCameraOptions(readLabFlags(), "reversed"), position: [0, 40, 0], target: [0, 0, 0], fov: 72, near: 0.15, far: 2400 }));
  // GU47 SO47-L1/L2: the rig comes from the look table. The custom shaders read these same lights (a3d_lights/a3d_scene),
  // so the GLBs and the painted surfaces share one key. Gouache: raking 18-degree white key from the left of the start
  // grid with 3 PCSS cascades, warm unshadowed planetshine from the gas giant, cool hemisphere ground. `?look=original`
  // keeps the 4.6.1 rig (53-degree warm key, 2 cascades, cool fill).
  const row = LOOKS[look];
  const shadowOff = typeof location !== "undefined" && new URLSearchParams(location.search).get("shadow") === "0";
  if (!off.has("lights")) {
    builder
      .add(lights.hemisphere({ name: "hemisphere", skyColor: row.hemisphere.sky, groundColor: row.hemisphere.ground, intensity: row.hemisphere.intensity }))
      .add(lights.directional({
        name: "key",
        position: [...row.key.position],
        target: [0, 0, 0],
        intensity: row.key.intensity,
        color: row.key.color,
        shadow: shadowOff ? false : {
          cascades: high ? row.key.cascades : 1,
          maxDistance: row.key.maxDistance,
          filter: high ? row.key.filter : "pcf",
          softness: high ? row.key.softness : Math.min(row.key.softness, 0.8),
          // Since 6.1 `filter: "pcss"` turns contact hardening on (5.9.1 drew the fixed kernel). Its default quality tier
          // (16 search + 32 filter taps on every lit pixel, custom track shaders included) held the route at ~50 fps
          // against 58.6 on 5.9.1 (M4 Pro, WebGPU); the balanced tier keeps the hardening penumbra and runs at ~55-57.
          filterQuality: "balanced"
        }
      }).runtime({ id: "key" }));
    if (row.fill) builder.add(lights.directional({ name: "fill", position: [...row.fill.position], target: [0, 0, 0], intensity: row.fill.intensity, color: row.fill.color, shadow: false }));
    if (row.planetshine) builder.add(lights.directional({ name: "planetshine", position: [...row.planetshine.position], target: [0, 0, 0], intensity: row.planetshine.intensity, color: row.planetshine.color, shadow: false }));
    // SO47-L4 (gouache, `?off=headlight` removes them): an unshadowed headlight spot on the player and red tail points
    // on the three nearest rivals (re-assigned every frame), so the art direction's 6-practical cap holds.
    if (look === "gouache" && !off.has("headlight")) {
      builder.add(lights.spot({ name: "headlight", position: [0, 1, 0], target: [0, 0, 6], angle: 0.45, penumbra: 0.5, distance: 34, intensity: 5, color: "#fff2d8", shadow: false }).runtime({ id: "headlight" }));
      for (let k = 0; k < TAIL_LIGHTS; k++) builder.add(lights.point({ name: `tail-${k}`, position: [0, -500, 0], distance: 7, intensity: 2.2, color: "#ff3b2a", shadow: false }).runtime({ id: `tail-${k}` }));
    }
  }
  // 6.1.4 Deep-space starfield HDRI for crisp metallic/clearcoat spacecraft & station reflections (zero studio softbox glare).
  if (!off.has("env")) {
    builder.add(row.environment.kind === "capture" && !neutralEnvironment()
      ? environments.hdri({ name: "fill-environment", url: "/hdri/deep_space_starfield_1k.hdr", intensity: environmentIntensity(row.environment.intensity), background: false })
      : environments.neutral({ name: "fill-environment", intensity: environmentIntensity(look === "original" ? ENVIRONMENT_INTENSITY : row.environment.intensity), background: false }));
  }
  // Scene fog (SO47-E3): the custom shaders read its colour and density (u_a3dFogColor / u_a3dFogDensity) and add the
  // height mist; the engine fogs procedural nodes with the same values, so a rider and the island behind it match.
  if (row.fog && !off.has("fog")) builder.add(effects.fog({ name: "haze", color: row.fog.color, density: row.fog.density, intensity: Math.max(0, (row.fog.maxOpacity - 0.25) / 0.55) }).runtime({ id: "haze" }));
  if (!off.has("bloom")) {
    builder.add(look === "gouache"
      ? effects.cinematicBloom({ name: "bloom", ...row.post.bloom, color: "#e8f4ff" })
      : effects.bloom({ name: "bloom", ...row.post.bloom }));
  }
  if (!off.has("grade")) builder.add(effects.colorGrade({ name: "grade", ...row.post.grade }));
  if (!off.has("vignette")) builder.add(effects.vignette({ name: "vignette", ...row.post.vignette }));
  // 6.1.4 grounding & surface-response post stack: PCSS contact shadows, balanced GTAO (<= 1.15), and sleek orbital SSR.
  if (look === "gouache" && !off.has("shadows")) {
    builder.add(effects.contactShadows({ length: 0.72, thickness: 0.16, steps: high ? 16 : 12, intensity: 1, lights: "sun" }));
  }
  if (look === "gouache" && !off.has("ao")) {
    builder.add(effects.ambientOcclusion({ name: "ssao", intensity: 1.05, radius: 1.35, multiBounce: true }));
  }
  if (look === "gouache" && high && !off.has("ssr")) {
    builder.add(effects.screenSpaceReflections({ name: "track-ssr", intensity: 0.76, roughness: 0.34, maxDistance: 44, thickness: 0.32 }));
  }
  // SO47-P1 grain on every tier but Low (PRD §6.4).
  if (row.post.grain && high && !off.has("grain")) builder.add(effects.filmGrain({ name: "grain", intensity: row.post.grain.intensity, size: row.post.grain.size }));
  // SO47-P2 (High gouache only): boost chromatic aberration starts at 0 and is driven at runtime through app.post.setEffect.
  // High gouache only; depth of field stays off.
  if (look === "gouache" && high && !options.reducedMotion && !off.has("boostpost")) {
    builder.add(effects.chromaticAberration({ name: "boost-ca", intensity: 0 }));
  }
  // No motion blur node: 6.4.2 never drew it here, and its velocity pass draws every moving object a second time.

  /* ---- track, rails, islands, ramps, loops ---- */
  const course = buildCourse(high ? 1.3 : 2.1);
  builder.add(geometry.custom(dynamicFrom(course.track, true), { name: "track", material: trackMaterial() }).runtime({ id: "track" }));
  // Luminous orbital energy guard rails framing the sleek sintered-basalt track ribbon.
  builder.add(geometry.custom(dynamicFrom(course.rails, false), { name: "rails", material: solidMaterial(hexLinear("#162840"), hexLinear(look === "gouache" ? "#2cd8ff" : "#9ebdae"), 1.65) }));
  builder.add(geometry.custom(dynamicFrom(buildIslands(), true), { name: "islands", material: mineralMaterial(hexLinear("#b9c5e1"), true) }));
  builder.add(geometry.custom(dynamicFrom(buildRamps(vehicle), true), { name: "ramps", material: trackMaterial() }).runtime({ id: "ramps" }));
  if (vehicle === "skate") builder.add(geometry.custom(dynamicFrom(buildLoops(SKATE_LOOPS), true), { name: "loops", material: trackMaterial() }));

  /* ---- sky: painted gradient, v6.4.2 cosmic nebula, Bruneton planet, relativistic black hole, gas giant, star layers ---- */
  if (!off.has("sky")) {
    if (look === "gouache") builder.add(sky.gradient(GOUACHE_SKY_GRADIENT));
    builder.add(
      sky.nebula({
        name: "orbital-nebula",
        palette: "carina",
        milkyWay: 1.15,
        starDensity: 1.15,
        mode: "raymarched",
        seed: 641
      }).scale(7.2).runtime({ id: "orbital-nebula" })
    );
    // No negative renderOrder: a blended dome ordered before the opaque phase is promoted into it, which conflicts
    // with the gradient's after-opaque sky pass (RENDER_ORDER_PHASE_CONFLICT). The additive gouache dome draws in the
    // transparent phase, after that pass, so it still layers over the painted gradient.
    builder.add(primitives.sphere({
      name: "sky-dome",
      size: 3700,
      material: material.custom(skySpec(0, look)),
      castShadow: false,
      receiveShadow: false
    }).runtime({ id: "sky-dome" }));
  }
  const planet = row.planet;
  builder.add(primitives.sphere({
    name: "planet",
    position: [...planet.position],
    rotation: [0.1, 0.4, 1.12],
    size: planet.size,
    material: look === "original"
      ? solidMaterial(hexLinear("#f9ece3"), hexLinear("#c98a68"), 0, 0.045)
      : solidMaterial(hexLinear("#f7c08c"), hexLinear("#c4521f"), 0.07, 12)
  }).runtime({ id: "planet" }));
  if (!off.has("atmo")) builder.add(primitives.sphere({
    name: "planet-atmosphere",
    position: [...planet.position],
    size: planet.size * 1.06,
    material: material.custom(atmosphereSpec(hexLinear("#ffb48c")))
  }));
  // Aura3D 6.4.2 atmospheric Bruneton Rayleigh/Mie/Ozone planet in the forward-east orbital vista.
  if (look === "gouache" && !off.has("earthrise")) {
    builder.add(
      world.planet({
        name: "orbital-bruneton-planet",
        preset: "earth",
        radius: EARTHRISE_RADIUS,
        position: [...EARTHRISE_POSITION],
        atmosphere: "bruneton",
        clouds: 0.54,
        cityLights: 0.75,
        rings: false,
        sunDirection: [0.68, 0.34, 0.64]
      }).rotate(0.22, -0.68, 0.16)
    );
  }
  // Aura3D 6.4.2 relativistic Kerr black hole with Doppler-beamed accretion disk in the deep-space quadrant.
  if (!off.has("sky")) {
    builder.add(
      world.blackHole({
        name: "orbital-black-hole",
        radius: 13.5,
        position: [220, 265, -720],
        spin: 0.82,
        mode: "kerr",
        accretionDisk: { inner: 2.1, outer: 10.5, tempK: 7600, doppler: true }
      })
    );
  }
  if (planet.ring) {
    // 6.4.2 Translucent icy Saturnian ring with Cassini/Encke divisions & analytic planet shadow (+ additive rim on High).
    const ringRot: [number, number, number] = [1.2, 0.35, 0.18];
    const ringInner = planet.size * 0.64;
    const ringOuter = planet.size * 1.02;
    builder.add(primitives.ring({
      name: "planet-ring",
      position: [...planet.position],
      rotation: ringRot,
      params: { innerRadius: ringInner, outerRadius: ringOuter, thetaSegments: 96 },
      material: look === "gouache"
        ? material.custom(planetRingSpec(planet.position, planet.size * 0.5, ringInner, ringOuter))
        : solidMaterial(hexLinear("#e8c7a4"), hexLinear("#a8705a"), 0, 0.05)
    }).runtime({ id: "planet-ring" }));
    if (high) builder.add(primitives.ring({
      name: "planet-ring-edge",
      position: [...planet.position],
      rotation: ringRot,
      params: { innerRadius: ringOuter * 0.99, outerRadius: ringOuter * 1.045, thetaSegments: 96 },
      material: solidMaterial(hexLinear("#ffd9b4"), hexLinear("#ffcf9e"), 0.9, 0, { transparent: true, blending: "additive", depthWrite: false })
    }));
  }
  if (planet.moon && high) builder.add(primitives.sphere({
    name: "second-moon",
    position: [planet.position[0] + 260, planet.position[1] + 250, planet.position[2] - 340],
    size: 60,
    material: solidMaterial(hexLinear("#c9c3d8"), hexLinear("#7f7898"), 0, 0.08)
  }));
  const rand = lehmer(77);
  const starCount = high ? 8000 : 3000;
  const starPositions: number[] = [];
  const starTints: number[] = [];
  for (let i = 0; i < starCount; i++) {
    const y = rand() * 2 - 1, a = rand() * Math.PI * 2, r = 1000 + rand() * 700, k = Math.sqrt(1 - y * y);
    const c = hslToRgb(0.09 + rand() * 0.12, 0.12 + rand() * 0.25, 0.35 + rand() * 0.55);
    starPositions.push(r * k * Math.cos(a), r * y, r * k * Math.sin(a));
    starTints.push(...c);
  }
  builder.add(geometry.custom(spriteGeometry({
    positions: f32(starPositions),
    topology: "points",
    attributes: {
      size: { itemSize: 1, data: f32(Array.from({ length: starCount }, () => 1.65)) },
      tint: { itemSize: 3, data: f32(starTints) },
      fade: { itemSize: 1, data: f32(Array.from({ length: starCount }, () => 1)) }
    }
  }), { name: "stars", material: spriteMaterial(false) }));

  /* bright foreground stars with a warm/cool spread (picked up by bloom) */
  const rand2 = lehmer(991);
  const brightCount = high ? 360 : 120;
  const brightPositions: number[] = [];
  const brightTints: number[] = [];
  const brightSizes: number[] = [];
  for (let i = 0; i < brightCount; i++) {
    const y = rand2() * 2 - 1, a = rand2() * Math.PI * 2, r = 900 + rand2() * 600, k = Math.sqrt(1 - y * y);
    const warm = rand2() > 0.5;
    brightPositions.push(r * k * Math.cos(a), r * y, r * k * Math.sin(a));
    brightTints.push(...(warm ? hexLinear("#ffd9ae") : hexLinear("#b8d4ff")).map((v) => v * (1.3 + rand2() * 1.2)));
    brightSizes.push(2.6 + rand2() * 3.4);
  }
  if (!off.has("stars2")) builder.add(geometry.custom(spriteGeometry({
    positions: f32(brightPositions),
    topology: "points",
    attributes: {
      size: { itemSize: 1, data: f32(brightSizes) },
      tint: { itemSize: 3, data: f32(brightTints) },
      fade: { itemSize: 1, data: f32(Array.from({ length: brightCount }, () => 1)) }
    }
  }), { name: "stars-bright", material: spriteMaterial(true) }));

  /* Idol set pieces stand beside the floating ribbon (|lateral| > 11.5 m) with nothing under them: each sits embedded
   * 0.35 m into a grounded lunar contact plinth (`groundHeight(x, z) - 0.35`) so bases never float on title or race frames. */
  const isletMaterial = mineralMaterial(hexLinear("#b9c5e1"), true);
  const groundedDropFor = (s: number, lateral: number, drop: number): number => {
    const g = groundHeight(s, lateral, "main") ?? 0;
    return Math.min(drop, g - 0.35);
  };
  const deferredNodes: Parameters<typeof builder.add>[0][] = [];
  const addIslets = (key: SetPieceKey, name: string, position: [number, number, number], rotation: [number, number, number], scale: number, s: number, target?: Parameters<typeof builder.add>[0][]): void => {
    const collar = key === "cgGantry" ? -0.03 : 0.35 / Math.max(0.5, scale);
    SET_PIECE_ISLETS[key].forEach((islet, k) => {
      const node = geometry.custom(dynamicFrom(buildIslet(islet.x, islet.z, islet.r, islet.r * 1.6, s, k + name.length, collar), true), {
        name: `${name}-islet-${k}`, position, rotation, scale, material: isletMaterial, castShadow: false, receiveShadow: true
      });
      if (target) target.push(node);
      else builder.add(node);
    });
  };

  /* ---- checkpoints: veils + procedural lattice gate pylons + lintels + start/finish truss gantry ---- */
  if (look === "gouache" && !off.has("lintel")) {
    const sf = mainFrame(72);
    // Idol pass: the image-to-3D gantry replaces the procedural lattice truss (same name, placement and span).
    const gantryAt: [number, number, number] = [sf.p.x - sf.up.x * 0.1, sf.p.y - sf.up.y * 0.1, sf.p.z - sf.up.z * 0.1];
    const gantryRot = euler(basisMatrix(sf.tangent, sf.up, sf.side));
    builder.add(createIdolStartGantryNode({ name: "start-finish-gantry", position: gantryAt, rotation: gantryRot }));
    addIslets("cgGantry", "start-finish-gantry", gantryAt, gantryRot, 1, 72);
  }
  const gatePlacements: {
    pillarLeftPos: [number, number, number];
    pillarRightPos: [number, number, number];
    lintelPos: [number, number, number];
    rotation: [number, number, number];
    gateIndex: number;
  }[] = [];
  GATES.forEach((gate, i) => {
    builder.add(geometry.custom(dynamicFrom(veilQuad(gate.s), false), {
      name: `gate-veil-${i}`,
      material: material.custom(veilSpec())
    }).runtime({ id: `gate-veil-${i}` }));
    const f = mainFrame(gate.s);
    const rot = euler(basisMatrix(f.tangent, f.up, f.side));
    const pLeft = f.p.clone().addScaledVector(f.side, -11.1).addScaledVector(f.up, -0.1);
    const pRight = f.p.clone().addScaledVector(f.side, 11.1).addScaledVector(f.up, -0.1);
    const top = f.p.clone().addScaledVector(f.up, 13.1);
    gatePlacements.push({
      pillarLeftPos: [pLeft.x, pLeft.y, pLeft.z],
      pillarRightPos: [pRight.x, pRight.y, pRight.z],
      lintelPos: [top.x, top.y, top.z],
      rotation: rot,
      gateIndex: i
    });
  });
  builder.add(createBatchedCourseGatesNode(gatePlacements, !off.has("lintel")));

  /* ---- stratified basalt/anorthosite crater rim + terrain-grounded instanced lunar boulders ---- */
  if (look === "gouache" && !off.has("rim")) {
    const rim = buildCraterRim(high ? RIM.segments : 128);
    builder.add(geometry.custom(geometry.dynamic({
      positions: f32(rim.positions),
      normals: f32(rim.normals),
      uvs: f32(rim.uvs),
      indices: Uint32Array.from(rim.indices)
    }), { name: "crater-rim", scale: RIM_UNIT, material: mineralMaterial(hexLinear("#323c54"), false) }));
    const scatter = rimScatter(high);
    const rimNodes = createRimScatterInstancedNodes(scatter);
    builder.add(rimNodes.rocks).add(rimNodes.spires);
    if (!off.has("rocks")) {
      builder.add(rimNodes.moonRocks);
    }
  }
  /* ---- chamfered lunar pylon beacons + hooded amber practical lenses every 40 m ---- */
  if (look === "gouache" && !off.has("beacons")) {
    const posts: { position: [number, number, number]; rotation: [number, number, number] }[] = [];
    const hoods: { position: [number, number, number]; rotation: [number, number, number] }[] = [];
    const lamps: { position: [number, number, number]; rotation: [number, number, number] }[] = [];
    for (let s = 20; s < COURSE_LENGTH; s += BEACON_SPACING) {
      const f = mainFrame(s);
      const side = (Math.floor(s / BEACON_SPACING) % 2 === 0 ? 1 : -1) * 13.5;
      const p = f.p.clone().addScaledVector(f.side, side).addScaledVector(f.up, 1.15);
      const rot = euler(basisMatrix(f.tangent, f.up, f.side));
      posts.push({ position: [p.x, p.y, p.z], rotation: rot });
      lamps.push({ position: [p.x + f.up.x * 1.18, p.y + f.up.y * 1.18, p.z + f.up.z * 1.18], rotation: rot });
      hoods.push({ position: [p.x + f.up.x * 1.4, p.y + f.up.y * 1.4, p.z + f.up.z * 1.4], rotation: rot });
    }
    const beaconNodes = createTrackBeaconInstancedNodes(posts, hoods, lamps, BEACON_LAMP_MATERIALS[0]!);
    builder.add(beaconNodes.postsNode).add(beaconNodes.hoodsNode).add(beaconNodes.lampsNode);
  }
  // SO47-P3: sun lens flare on the key (High gouache); frustum occlusion drops it when the sun is off screen.
  if (look === "gouache" && high && !off.has("flare")) builder.add(lights.lensFlare({ name: "sun-flare", light: "key", position: [...row.key.position], intensity: 0.55, occlusion: "frustum" }));

  /* ---- crystal resonance clusters (batched world-space multi-material geometry) ---- */
  const crystalPlacements: {
    position: [number, number, number];
    rotation: [number, number, number];
    height: number;
  }[] = [];
  RESONANCE_GATES.forEach((gate) => {
    const f = mainFrame(gate.s);
    [0, 1, 2].forEach((k) => {
      const lane = gate.lane + (k - 1) * 0.55;
      const p = f.p.clone().addScaledVector(f.side, lane).addScaledVector(f.up, 0.9 + k * 0.15);
      crystalPlacements.push({
        position: [p.x, p.y, p.z],
        rotation: euler(multiplyMat3(basisMatrix(f.tangent, f.up, f.side), axisRotation("z", (k - 1) * 0.25))),
        height: 1.8 + k * 0.4
      });
    });
  });
  builder.add(createBatchedResonanceCrystalsNode(crystalPlacements));

  /* ---- procedural course-side boulders, spires, Apollo lander, crater observatories & lunar colony outposts ---- */
  const dressBoulders: { position: [number, number, number]; rotation: [number, number, number]; size: number }[] = [];
  const dressSpires: { position: [number, number, number]; rotation: [number, number, number]; size: number }[] = [];
  dressingPlan().forEach((d) => {
    const f = mainFrame(d.s);
    const drop = (d.kind === "lander" || d.kind === "observatory") && look === "gouache"
      ? groundedDropFor(d.s, d.lateral, d.drop)
      : d.drop;
    const p = f.p.clone().addScaledVector(f.side, d.lateral).addScaledVector(f.up, drop);
    const base = multiplyMat3(basisMatrix(f.tangent, f.up, f.side), axisRotation("y", d.spin));
    if (d.kind === "lander") {
      const o = { name: d.name, position: [p.x, p.y, p.z] as [number, number, number], rotation: euler(base), size: d.size };
      if (look === "gouache") {
        deferredNodes.push(createIdolLanderNode(o));
        addIslets("cgLander", d.name, o.position, o.rotation, d.size, d.s, deferredNodes);
      } else {
        builder.add(createLunarLanderNode(o));
      }
    } else if (d.kind === "observatory") {
      const o = { name: d.name, position: [p.x, p.y, p.z] as [number, number, number], rotation: euler(base), size: d.size };
      if (look === "gouache") {
        deferredNodes.push(createIdolObservatoryNode(o));
        addIslets("cgObservatory", d.name, o.position, o.rotation, d.size, d.s, deferredNodes);
      } else {
        builder.add(createLunarObservatoryNode(o));
      }
    } else if (!off.has("rocks")) {
      const item = {
        position: [p.x, p.y, p.z] as [number, number, number],
        rotation: euler(multiplyMat3(base, axisRotation("z", d.tilt))),
        size: d.size
      };
      if (d.kind === "spire") dressSpires.push(item);
      else dressBoulders.push(item);
    }
  });
  if (!off.has("rocks")) {
    const sideRockNodes = createCourseSideRocksInstancedNodes(dressBoulders, dressSpires);
    if (dressBoulders.length > 0) {
      builder.add(
        instances.model(MESHY_ASSETS.cgMoonBoulder, {
          name: "course-side-boulders-meshy",
          scaleMode: "world",
          role: "setDressing",
          castShadow: false,
          receiveShadow: true,
          transforms: dressBoulders.map((b) => ({
            position: b.position,
            rotation: b.rotation,
            scale: [b.size * 0.72, b.size * 0.72, b.size * 0.72] as [number, number, number]
          }))
        })
      );
    }
    if (dressSpires.length > 0) builder.add(sideRockNodes.spiresNode);
  }
  if (look === "gouache" && !off.has("colony")) {
    for (const c of COLONY_STATIONS) {
      const f = mainFrame(c.s);
      const drop = groundedDropFor(c.s, c.lateral, c.drop);
      const p = f.p.clone().addScaledVector(f.side, c.lateral).addScaledVector(f.up, drop);
      const rot = euler(multiplyMat3(basisMatrix(f.tangent, f.up, f.side), axisRotation("y", c.yaw)));
      const opts = { name: c.name, position: [p.x, p.y, p.z] as [number, number, number], rotation: rot, scale: c.scale };
      // Tier-0: keep title-visible start-grid habitat & trailer upfront; stream down-track colony stations post-first-frame.
      const defer = c.s > 45;
      const stationNode =
        c.kind === "habitat" ? createIdolHabitatNode(opts)
        : c.kind === "dish" ? createIdolDishNode(opts)
        : c.kind === "solar" ? createIdolSolarArrayNode(opts)
        : c.kind === "trailer" ? createIdolTrailerNode(opts)
        : createIdolFuelTankNode(opts);
      if (defer) {
        deferredNodes.push(stationNode);
        addIslets(COLONY_KEYS[c.kind], c.name, opts.position, rot, c.scale, c.s, deferredNodes);
      } else {
        builder.add(stationNode);
        addIslets(COLONY_KEYS[c.kind], c.name, opts.position, rot, c.scale, c.s);
      }
    }
  }

  /* ---- meteors (procedural chondrite moon rocks) ---- */
  const meteors = collectibles("painted").filter((c) => c.kind === "meteor");
  meteors.forEach((c) => {
    builder.add(off.has("rocks")
      ? primitives.sphere({
        name: `rock-${c.id}`,
        size: 1.7,
        scale: [1, 0.8, 1.1],
        material: solidMaterial(hexLinear("#6b6470"), hexLinear("#2a2630"), 0.05)
      }).runtime({ id: `rock-${c.id}` })
      : createMeteorRockNode(c.id));
  });

  /* ---- stardust ---- */
  const dustItems = collectibles("painted").filter((c) => c.kind === "dust");
  const dustFrames = dustItems.map((c) => routeFrame(c.s, c.route));
  const dustBase = dustItems.map((c, i) => {
    const f = dustFrames[i]!;
    return f.p.clone().addScaledVector(f.side, c.lane).addScaledVector(f.up, 1 + (islandHeight(c.s, c.route) ?? 0));
  });
  /** Each item's bob axis, computed once here instead of a `routeFrame` per item per frame (SO-E1). */
  const dustUp = Float32Array.from(dustFrames.flatMap((f) => [f.up.x, f.up.y, f.up.z]));
  builder.add(geometry.custom(spriteGeometry({
    positions: f32(dustBase.flatMap((p) => [p.x, p.y, p.z])),
    topology: "points",
    attributes: {
      size: { itemSize: 1, data: f32(dustItems.map(() => 9)) },
      tint: { itemSize: 3, data: f32(dustItems.flatMap(() => [...hexLinear("#ffd9a0")])) },
      fade: { itemSize: 1, data: f32(dustItems.map(() => 1)) }
    }
  }), { name: "stardust", material: spriteMaterial(true) }).runtime({ id: "stardust" }));

  /* ---- low-G regolith dust flipbook plume (5.7.0 live texture handle) ---- */
  const regolith = look === "gouache" && !off.has("regolith") ? createRegolith({ high, reducedMotion: Boolean(options.reducedMotion) }) : null;
  if (regolith) for (const node of regolith.nodes) builder.add(node);
  // dust cannot billow without air: the old plume only remains for `?off=regolith`
  const dustPlumeEnabled = look === "gouache" && !regolith && !off.has("dustplume");
  if (dustPlumeEnabled) {
    const regolithDustAtlas = createFlipbookAtlas("dust", [219, 156, 114]);
    builder.add(flipbookWithVisibility({
      name: "regolith-dust-plume",
      texture: regolithDustAtlas.texture,
      spriteColumns: regolithDustAtlas.columns,
      spriteRows: regolithDustAtlas.rows,
      frameRate: 24,
      size: 1.55,
      color: "#dba078",
      blend: "alpha",
      visible: false,
      position: [0, -500, 0]
    }).runtime({ id: "regolith-dust-plume" }));
  }

  /* ---- exhaust ---- */
  const EXHAUST = look === "original" ? 160 : 0;
  if (EXHAUST > 0) {
    builder.add(geometry.custom(spriteGeometry({
      positions: f32(Array.from({ length: EXHAUST * 3 }, () => 0)),
      topology: "points",
      attributes: {
        size: { itemSize: 1, data: f32(Array.from({ length: EXHAUST }, () => 0)) },
        tint: { itemSize: 3, data: f32(Array.from({ length: EXHAUST }, () => [...hexLinear("#ffe1a1")]).flat()) },
        fade: { itemSize: 1, data: f32(Array.from({ length: EXHAUST }, () => 0)) }
      }
    }), { name: "exhaust", material: spriteMaterial(true) }).runtime({ id: "exhaust" }));
  }

  /* ---- riders: multi-material procedural Lunar GP motorcycles/skates + tucked racing rider sub-parts ---- */
  const riders = Array.from({ length: 6 }, (_, i) => riderRig(i, vehicle, look));
  /** Idol pass: gouache bikes are wheel-less image-to-3D bike+rider bodies on the procedural spinning wheels (art/idolModels.ts). */
  const idolBikes = vehicle === "bike" && look === "gouache";
  const plasmaHeroAtlas = idolBikes ? createFlipbookAtlas("plasma", [62, 232, 255]) : null;
  const plasmaRivalAtlas = idolBikes ? createFlipbookAtlas("plasma", [255, 152, 56]) : null;
  const idolRiders: { bike: IdolBikeKey; rider: RiderKey }[] = [];
  riders.forEach((rig, i) => {
    const [bodyHex, accentHex] = i === 0 ? [RIDERS[rider]!.color, RIDERS[rider]!.accent] : RIVAL_COLORS[i - 1]!;
    const primaryColor = look === "gouache"
      ? (i === 0 ? riderSuitTint(rider) : GOUACHE_LIVERIES[i - 1]!)
      : bodyHex;
    const suitColor = i === 0 ? "#ebe7de" : mixHex(primaryColor, "#dfe5ee", 0.72);
    if (idolBikes) {
      const key = i === 0 ? HERO_BIKES[Math.max(0, Math.min(HERO_BIKES.length - 1, rider))]! : RIVAL_BIKES[i - 1]!;
      builder.add(createIdolBikeBodyNode({ id: rig.parts[0]!.id, key, castShadow: i === 0 }));
      idolRiders[i] = { bike: key, rider: riderKeyFor(key) };
      const plumeAtlas = i === 0 ? plasmaHeroAtlas! : plasmaRivalAtlas!;
      for (const sub of rig.parts.slice(1)) {
        if (IDOL_COVERED_PARTS.has(sub.kind)) builder.add(createCoveredRiderPartNode(sub.id));
        else if (sub.kind === "wheelF" || sub.kind === "wheelR") builder.add(createIdolBikeWheelNode(sub.id));
        else if (sub.kind === "blurF" || sub.kind === "blurR") builder.add(createWheelBlurNode(sub.id));
        else if (sub.kind === "rider") builder.add(createIdolRiderNode(sub.id, idolRiders[i]!.rider, { castShadow: i === 0 }));
        else if (sub.kind === "coneL" || sub.kind === "coneR") {
          builder.add(flipbookWithVisibility({
            name: sub.id,
            texture: plumeAtlas.texture,
            spriteColumns: plumeAtlas.columns,
            spriteRows: plumeAtlas.rows,
            frameRate: 28,
            size: i === 0 ? 1.05 : 0.82,
            color: i === 0 ? "#36ecff" : "#ff962e",
            intensity: i === 0 ? 4.8 : 4.2,
            blend: "additive",
            visible: false,
            prewarm: sub.kind === "coneL" ? 0 : 0.35
          }).runtime({ id: sub.id }));
        } else builder.add(createRiderSubPartNode({ id: sub.id, kind: sub.kind, vehicle, liveryColor: primaryColor, accentColor: accentHex, suitColor, isHero: i === 0 }));
      }
      return;
    }
    builder.add(createLunarRiderVehicleNode({
      id: rig.parts[0]!.id,
      vehicle,
      primaryColor,
      accentColor: accentHex,
      suitColor,
      isHero: i === 0,
      castShadow: look === "gouache" && i === 0,
      look
    }));
    for (const sub of rig.parts.slice(1)) {
      builder.add(createRiderSubPartNode({
        id: sub.id,
        kind: sub.kind,
        vehicle,
        liveryColor: primaryColor,
        accentColor: accentHex,
        suitColor,
        isHero: i === 0
      }));
    }
  });

  /* ---- time-trial ghost: translucent cyan procedural hologram ---- */
  if (options.ghost) {
    builder.add(idolBikes ? createIdolGhostRiderNode(HERO_BIKES[Math.max(0, Math.min(HERO_BIKES.length - 1, rider))]!, GHOST_MATERIAL) : createGhostRiderNode(vehicle));
    if (idolBikes) builder.add(createIdolRiderNode("ghost-rider-rider", idolRiders[0]!.rider, { castShadow: false, material: GHOST_MATERIAL }));
  }

  /* ---- legacy shadow quads disabled on gouache (replaced by real PCSS key + effects.contactShadows + SSAO) ---- */
  const riderShadows = typeof location !== "undefined" && new URLSearchParams(location.search).get("shadows") === "quads";
  if (riderShadows) {
    for (let i = 0; i < RIDER_SHADOWS; i++) {
      builder.add(geometry.custom(geometry.dynamic({
        positions: f32([-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5]),
        normals: f32([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
        uvs: f32([0, 0, 1, 0, 1, 1, 0, 1]),
        indices: Uint32Array.from([0, 2, 1, 0, 3, 2])
      }), { name: `rider-shadow-${i}`, position: [0, -500, 0], material: material.custom(riderShadowSpec(i === 0 ? 0.95 : 0.8)) }).runtime({ id: `rider-shadow-${i}` }));
    }
  }

  /* ---- gravity halo ---- */
  builder.add(primitives.ring({
    name: "gravity-halo",
    params: { innerRadius: 1.54, outerRadius: 1.66, thetaSegments: 48 },
    material: solidMaterial(hexLinear("#93ead5"), hexLinear("#93ead5"), 1, 0, { transparent: true, blending: "additive", depthWrite: false })
  }).runtime({ id: "gravity-halo" }));

  /* ---- 6.4.2 boost warp speed-lines & sunlit low-G lunar regolith dust particles (gouache) ---- */
  if (look === "gouache") {
    builder.add(geometry.custom(buildBoostWarpGeometry(high ? 68 : 40), {
      name: "boost-warp-lines",
      material: material.custom(boostWarpSpec()),
      castShadow: false,
      receiveShadow: false
    }).runtime({ id: "boost-warp-lines" }));
    builder.add(geometry.custom(buildLunarDustGeometry(high ? 160 : 96), {
      name: "lunar-dust-field",
      material: material.custom(lunarDustSpec()),
      castShadow: false,
      receiveShadow: false
    }).runtime({ id: "lunar-dust-field" }));
  }

  /* ---- 6.4.2 refractive shockwave ring for orbital boosts, gate crossings & sling pulses ---- */
  const boostShockwave = effects.shockwave({
    name: "orbital-boost-shockwave",
    origin: [0, -500, 0],
    // It used to stay behind on the road and sweep past the lens at full brightness. Now it rides with the bike, inside the
    // 4.5 m to the camera, and dimmer (WCAG 2.3.1).
    maxRadius: 3.2,
    distortion: 0.42,
    duration: 0.65,
    ringWidth: 0.14,
    chromaticSplit: 0.22,
    tint: "#2f7f8e"
  });
  boostShockwave.update(1.0);
  const boostShockNode = boostShockwave.toJSON();
  const boostShockMat = boostShockNode.material?.kind === "custom" && boostShockNode.material.custom
    ? (() => {
        const swU = boostShockwave.shockwave.getUniforms();
        return {
          ...boostShockNode.material,
          custom: {
            ...boostShockNode.material.custom,
            uniforms: {
              ...boostShockNode.material.custom.uniforms,
              u_shockOrigin: { type: "vec3" as const, value: [...(swU.u_shockOrigin!.value as readonly number[])] },
              u_shockParams: { type: "vec4" as const, value: [...(swU.u_shockParams!.value as readonly number[])] }
            }
          }
        };
      })()
    : boostShockNode.material;
  builder.add({ ...boostShockNode, material: boostShockMat, frustumCulled: false, runtime: { id: "orbital-boost-shockwave" } });

  return {
    scene: builder,
    bind(app: AuraApp): WorldRuntime {
      return bindRuntime(app, { vehicle, riders, idolRiders: idolBikes ? idolRiders : null, meteors, dustBase, dustUp, dustItems, exhaust: EXHAUST, quads: spriteQuads, ghost: Boolean(options.ghost), reducedMotion: Boolean(options.reducedMotion), motionBlur: false, look, high, headlight: look === "gouache" && !off.has("headlight") && !off.has("lights"), riderShadows, dustPlume: dustPlumeEnabled, regolith, boostShockwave, deferredNodes });
    }
  };
}

interface BindInput {
  readonly vehicle: Vehicle;
  readonly riders: readonly Riderrig[];
  /** Idol bikes: per rider index, its bike and rigged racer keys (null on procedural looks/vehicles). */
  readonly idolRiders: readonly { readonly bike: IdolBikeKey; readonly rider: RiderKey }[] | null;
  readonly meteors: ReturnType<typeof collectibles>;
  readonly dustBase: readonly Vec3[];
  readonly dustUp: Float32Array;
  readonly ghost: boolean;
  readonly reducedMotion: boolean;
  /** 6.0: the scene carries a motion-blur stage. */
  readonly motionBlur: boolean;
  readonly dustItems: ReturnType<typeof collectibles>;
  readonly exhaust: number;
  /** The sprites are quads (lab backend): point attribute writes go to the four corners. */
  readonly quads: boolean;
  readonly look: OrbitLook;
  readonly high: boolean;
  readonly headlight: boolean;
  readonly riderShadows: boolean;
  readonly dustPlume: boolean;
  readonly regolith: Regolith | null;
  readonly boostShockwave: ReturnType<typeof effects.shockwave>;
  readonly deferredNodes: readonly unknown[];
}

interface Pose { position: Vec3; forward: Vec3; up: Vec3 }

interface RiderMotion {
  readonly lean: number;
  readonly speed: number;
  readonly boosting: boolean;
  readonly dt: number;
  readonly time: number;
  readonly menu: boolean;
  /** Heading offset from the track tangent (rad), for the rider's head turn. */
  readonly steer?: number;
}

function bindRuntime(app: AuraApp, input: BindInput): WorldRuntime {
  const maybeCamera = app.camera;
  if (!maybeCamera) throw new Error("strange-orbit-port: the app exposes no camera controller");
  const cameraController: NonNullable<typeof maybeCamera> = maybeCamera;
  const handles = new Map<string, ReturnType<AuraApp["nodes"]["require"]>>();
  const node = (id: string) => {
    let h = handles.get(id);
    if (!h) handles.set(id, h = app.nodes.require(id));
    return h;
  };
  const spriteUpdaters = new Map<string, ReturnType<typeof quadUpdater>>();
  const spriteNode = (id: string) => {
    if (!input.quads) return node(id);
    let u = spriteUpdaters.get(id);
    if (!u) spriteUpdaters.set(id, u = quadUpdater(node(id), { position: 3, tint: 3, size: 1, fade: 1 }));
    return u;
  };
  const gateVeils = GATES.map((_, i) => node(`gate-veil-${i}`));
  const gatePositions = GATES.map((g) => mainFrame(g.s).p);
  const gateNormals = GATES.map((g) => mainFrame(g.s).tangent);
  const lastVeilFade = GATES.map(() => 1);
  const gatePulse = GATES.map(() => 0);
  const lastVeilTime = GATES.map(() => -1);
  const lastVeilPulse = GATES.map(() => 0);
  const veilShown = GATES.map(() => true);
  let rig: { forward: Vec3; up: Vec3 } | null = null;
  const exhaustPos = new Float32Array(input.exhaust * 3);
  const exhaustSize = new Float32Array(input.exhaust);
  const exhaustFade = new Float32Array(input.exhaust);
  const exhaustAge = new Float32Array(input.exhaust).fill(1);
  const exhaustVel = new Float32Array(input.exhaust * 3);
  let exhaustHead = 0;
  let exhaustBudget = 0;
  let exhaustClock = 0;
  let exhaustSeed = 0;
  let exhaustKind = "";
  let exhaustEffects: { readonly alive: boolean; stop(options?: { immediate?: boolean }): void }[] = [];
  const rng = lehmer(4242);
  let dustLap = -1;
  const dustSize = new Float32Array(input.dustItems.length);
  const dustPositions = new Float32Array(input.dustBase.length * 3);
  let lastSizeKey = "";
  const rebound = { t: 0, x: 0, y: 0, z: 0 };
  let lastCamera: { eye: Vec3; look: Vec3; up: Vec3; fov: number } | null = null;
  /** Drawn (slew-limited) lean per racer: 0 player, 1..5 rivals. */
  const shownLean = new Float64Array(6);
  /** Smoothed chase-camera height (world y of the followed pose); null after a camera reset. */
  let camY: number | null = null;
  /** `?qaTrace=1`: per-frame rider root / camera heights to the console for the first 360 racing frames (QA only). */
  const qaTrace = typeof location !== "undefined" && new URLSearchParams(location.search).get("qaTrace") === "1";
  let qaTraceFrames = 0;
  const riderAt: Vec3[] = Array.from({ length: 7 }, () => new Vec3()); // 0 player, 1..5 rivals, 6 ghost
  const riderFwd: Vec3[] = Array.from({ length: 7 }, () => new Vec3(1, 0, 0));
  const riderUp: Vec3[] = Array.from({ length: 7 }, () => new Vec3(0, 1, 0));
  const riderShown: boolean[] = Array.from({ length: 6 }, () => true);
  const wheelSpin = new Float32Array(6);
  /* Idol riders: one humanoid driver per racer GLB + one createHumanoidAnimator per racer (cross-fades menu/cruise/boost). */
  const riderDrivers = new Map<RiderKey, HumanoidDriver>();
  const riderAnimators = Array.from({ length: 7 }, () => createIdolRiderAnimator());
  const riderSeat: (RiderSeatFrame | null)[] = (input.idolRiders ?? []).map((r) => (r ? bikeRiderFrame(r.bike) : null));
  const riderKeys = new Set((input.idolRiders ?? []).map((r) => r.rider));
  const ridersReady = Promise.all([...riderKeys].map(key =>
    loadIdolHumanoid(riderUrl(key)).then((d) => { riderDrivers.set(key, d); }, (e: unknown) => console.warn(`[craterline] rider skeleton ${key}`, e))
  ));
  /** Pose rider `index`'s racer node (rig frame); returns its rig-frame node offset and the extra node scale, or null. */
  const poseIdolRider = (h: ReturnType<typeof node>, index: number, motion: RiderMotion, animSlot = index): { offset: [number, number, number]; scale: number } | null => {
    const ir = input.idolRiders?.[index], frame = riderSeat[index];
    const driver = ir ? riderDrivers.get(ir.rider) : undefined;
    if (!ir || !frame || !driver) return null;
    const rs = riderScale(ir.rider);
    const hip = driver.map.hipHeight;
    const pose = riderAnimators[animSlot]!.update(motion.dt, { lean: motion.lean, steer: motion.steer ?? 0, boosting: motion.boosting, speed: motion.speed, time: motion.time, menu: motion.menu }, hip, rs, frame);
    h.setAnimationPose?.(driver.pose(pose) as never);
    const o = riderNodePosition(hip, rs, frame);
    return { offset: [o[0], o[1], o[2]], scale: rs };
  };
  /** SO47-N1 landing squash (vertical scale drop, decays in ~0.3 s; 30% amplitude on reduced motion). */
  let squash = 0;
  let dustPlumeTimer = 0;
  /** What the regolith layer reads of each rider, rewritten every frame: the contact point sits 0.8 m under `riderAt`. */
  const tracks = Array.from({ length: 6 }, (_, i) => ({ at: new Vec3(), up: riderUp[i]!, forward: riderFwd[i]!, grounded: false, speed: 0, lean: 0, boosting: false }));
  const readTracks = (state: RaceState, scale: number): readonly RegolithRider[] => {
    for (let i = 0; i < tracks.length; i++) {
      const t = tracks[i]!, r = i === 0 ? state : state.rivals[i - 1];
      t.at.copy(riderAt[i]!).addScaledVector(t.up, -0.8 * scale);
      t.grounded = Boolean(r) && riderGrounded[i]! && (i === 0 || state.mode !== "trial");
      t.speed = r?.speed ?? 0; t.lean = r?.lean ?? 0; t.boosting = Boolean(r?.boosting);
    }
    return tracks;
  };
  /** SO47-E4 meteor streaks: next streak time and a presentation-only RNG (the sim RNG is untouched). */
  const skyRng = lehmer(5309);
  let nextMeteor = 4 + skyRng() * 4;
  /* GU47 WP-25 presentation directors (read-only race values; art/director.ts). */
  const row = LOOKS[input.look];
  const feel = createCameraFeel(input.look, input.reducedMotion);
  const sectors = createSectorDirector(input.look);
  const postDirector = createPostDirector(row, input.high, input.reducedMotion);
  const keyLight = app.nodes.get("key");
  const skyDome = app.nodes.get("sky-dome");
  const orbitalNebulaNode = app.nodes.get("orbital-nebula");
  const boostShockwaveNode = app.nodes.get("orbital-boost-shockwave");
  const planetNode = app.nodes.get("planet");
  const ringNode = input.look === "gouache" ? app.nodes.get("planet-ring") : undefined;
  let ringCalm = 0, satinShown = false;
  /** The player's finish for the frame's shape. False while the models are still loading: they take it only once they are there. */
  const finishPlayer = (satin: boolean): boolean => {
    const parts = input.riders[0]!.parts, bike = app.nodes.get(`${parts[0]!.id}-idol`)?.materials, suit = app.nodes.get(parts.find((p) => p.kind === "rider")?.id ?? "")?.materials;
    if (!bike || !suit || bike.inspectMaterials().length === 0 || suit.inspectMaterials().length === 0) return false;
    bike.setMaterialOverrides(satin ? PORTRAIT_BIKE_OVERRIDES : IDOL_BIKE_CLEARCOAT_OVERRIDES);
    suit.setMaterialOverrides(satin ? PORTRAIT_RIDER_OVERRIDES : IDOL_RIDER_OVERRIDES);
    return true;
  };
  const beaconLamps = app.nodes.get("beacon-lamps");
  const boostWarpNode = app.nodes.get("boost-warp-lines");
  const lunarDustNode = app.nodes.get("lunar-dust-field");
  const boostCue = createBoostCue();
  let shockwaveActive = false;
  const triggerOrbitalShockwave = (ox: number, oy: number, oz: number): void => {
    if (input.reducedMotion) return;
    input.boostShockwave.trigger([ox, oy, oz]);
    shockwaveActive = true;
    const sw = input.boostShockwave.shockwave;
    boostShockwaveNode?.setPosition(ox, oy, oz);
    boostShockwaveNode?.setUniform?.("u_shockOrigin", [ox, oy, oz]);
    boostShockwaveNode?.setUniform?.("u_shockParams", [Math.max(0.15, sw.getCurrentRadius()), sw.getProgress(), sw.getCurrentDistortion(), sw.ringWidth]);
  };
  let warpClock = 0;
  let lastWarpShown = false;
  let beaconStep = 0;
  let lastPost = "";
  let lastShift = Number.NaN;
  let leanScuffCooldown = 0;
  if (input.look === "gouache") registerOrbitVfx(app.effects ?? { registerPreset: () => undefined });
  // SO47-V2: amber player ribbon (jade while the gravity grip is on) and livery-coloured rival trails (High), widening
  // with speed so they show on boost. One ribbon per rider; the engine batches them.
  const trailColor = { amber: "#ecb75f", jade: "#93ead5" } as const;
  let playerTrailColor: keyof typeof trailColor = "amber";
  const riderNode = (i: number): string => input.riders[i]!.parts[0]!.id;
  const makePlayerTrail = () => app.effects?.trail(riderNode(0), { width: 0.35, life: 0.5, color: trailColor[playerTrailColor], widthOverSpeed: [18, 34] });
  let playerTrail = input.look === "gouache" ? makePlayerTrail() : undefined;
  const rivalTrails = input.look === "gouache" && input.high
    ? Array.from({ length: 5 }, (_, i) => app.effects?.trail(riderNode(i + 1), { width: 0.22, life: 0.35, color: GOUACHE_LIVERIES[i]!, widthOverSpeed: [20, 34] }))
    : [];
  /** QA crops for E-I's capture (normalised 0..1, updated as the camera moves): rider, sky band, planet. */
  const publishCrops = (aspect: number): void => {
    // GU47 phase 2: nothing else creates `__AURA_QA__` on this page, so the old `if (!qa) return` never published the
    // crops and the luma capture saw no `rider` crop. Create the hook object on first use (QA only, no gameplay read).
    const g = globalThis as { __AURA_QA__?: { crops?: unknown } };
    const qa = (g.__AURA_QA__ ??= {});
    const crops: { name: string; x: number; y: number; w: number; h: number }[] = [{ name: "sky", x: 0, y: 0, w: 1, h: 0.3 }];
    const rider = projectPoint(riderAt[0]!, aspect);
    if (rider) crops.push(boxAround("rider", rider, 0.22 / Math.max(0.6, aspect), 0.24));
    const planet = projectPoint(new Vec3(...row.planet.position), aspect);
    if (planet) crops.push(boxAround("planet", planet, (row.planet.size / Math.max(1, planet.depth)) / Math.max(0.6, aspect), row.planet.size / Math.max(1, planet.depth)));
    qa.crops = crops;
  };
  const projectPoint = (p: Vec3, aspect: number): { x: number; y: number; depth: number } | null => {
    const c = lastCamera;
    if (!c) return null;
    const f = c.look.clone().sub(c.eye).normalize();
    const r = new Vec3().crossVectors(f, c.up).normalize();
    const u = new Vec3().crossVectors(r, f).normalize();
    const d = p.clone().sub(c.eye);
    const depth = d.dot(f);
    if (depth <= 0) return null;
    const t = Math.tan((c.fov * Math.PI) / 360);
    return { x: 0.5 + (d.dot(r) / (depth * t * aspect)) / 2, y: 0.5 - (d.dot(u) / (depth * t)) / 2, depth };
  };
  const applyPost = (frame: PostFrame): void => {
    const blur = Math.round(frame.motionBlur * 20) / 20;
    const key = `${frame.chromaticAberration}|${blur}`;
    if (key === lastPost || !app.post) return;
    lastPost = key;
    if (input.high && input.look === "gouache" && !input.reducedMotion) {
      app.post.setEffectEnabled("chromatic-aberration", frame.chromaticAberration > 0);
      app.post.setEffect("chromatic-aberration", { intensity: frame.chromaticAberration });
      if (input.motionBlur) {
        app.post.setEffectEnabled("motionBlur", blur > 0);
        if (blur > 0) app.post.setEffect("motionBlur", { shutter: blur * RACING_MOTION_BLUR.shutter });
      }
    }
  };

  /** Group pose for a rider standing at (`s`, `lane`) on `route`. */
  const poseAt = (s: number, lane: number, route: Route, height: number, heading: number, lean: number): Pose => {
    const f = routeFrame(s, route);
    const noise = drawnSurfaceNoise(s, trackLane(s, lane, route));
    const position = f.p.clone().addScaledVector(f.side, lane).addScaledVector(f.up, height + noise);
    const forward = f.tangent.clone().multiplyScalar(Math.cos(heading)).addScaledVector(f.side, Math.sin(heading));
    const up = f.up.clone();
    if (lean) up.applyAxisAngle(forward, -lean);
    return { position, forward, up };
  };

  const IDLE_MOTION: RiderMotion = { lean: 0, speed: 0, boosting: false, dt: 0, time: 0, menu: true };

  const placeRider = (index: number, pose: Pose, scale: number, extraPitch = 0, extraRoll = 0, motion: RiderMotion = IDLE_MOTION): void => {
    const fwd = pose.forward.clone().normalize();
    const side = new Vec3().crossVectors(fwd, pose.up).normalize();
    const up = new Vec3().crossVectors(side, fwd).normalize();
    const aeroPitch = motion.boosting && !motion.menu ? -0.04 : 0;
    let base = basisMatrix(fwd, up, side);
    if (extraPitch || aeroPitch) base = multiplyMat3(base, axisRotation("z", extraPitch + aeroPitch));
    if (extraRoll) base = multiplyMat3(base, axisRotation("x", extraRoll));

    // Landing compression translates the unified bike+rider assembly cleanly along suspension `up` (zero non-uniform axis shearing!).
    const squashDip = index === 0 && squash > 0.001 ? squash * 0.12 * scale : 0;
    const rootX = pose.position.x - up.x * squashDip;
    const rootY = pose.position.y - up.y * squashDip;
    const rootZ = pose.position.z - up.z * squashDip;

    riderAt[index]!.set(rootX + up.x * 0.8 * scale, rootY + up.y * 0.8 * scale, rootZ + up.z * 0.8 * scale);
    riderFwd[index]!.copy(fwd);
    riderUp[index]!.copy(up);
    if (!input.reducedMotion && motion.dt > 0 && motion.speed > 0.05) {
      const wheelRadius = input.vehicle === "skate" ? 0.14 : 0.315;
      wheelSpin[index] = (wheelSpin[index]! + Math.min(motion.speed / wheelRadius, WHEEL_SPIN_SHOWN_MAX) * motion.dt) % (Math.PI * 2);
    }
    const spin = wheelSpin[index]!;
    const rigDef = input.riders[index]!;
    for (const part of rigDef.parts) {
      const [dx, dy, dz] = part.offset;
      let local = part.local;
      let partScale: number | [number, number, number] = scale;
      const h = node(part.id);

      let [ox0, oy0, oz0] = [dx, dy, dz];
      if (part.kind === "wheelF" || part.kind === "wheelR") {
        // `wheel` maps the wheel's local axle (+Y procedural, +X Idol) onto the rig's lateral +Z; `-spin` rolls the top of the tyre forward (+X)
        local = multiplyMat3(local, axisRotation(part.spinAxis ?? "y", -spin));
      } else if (part.kind === "blurF" || part.kind === "blurR") {
        // a translucent radial-blur disc over the rim once spoke steps alias (presentation only)
        const rate = motion.dt > 0 ? motion.speed / 0.315 : 0;
        const blur = riderShown[index]! && !input.reducedMotion && !motion.menu && rate > WHEEL_BLUR_RATE;
        h.setVisible(blur);
        if (!blur) continue;
      } else if (part.kind === "rider") {
        const placed = poseIdolRider(h, index, motion);
        h.setVisible(Boolean(placed) && riderShown[index]!);
        if (!placed) continue;
        [ox0, oy0, oz0] = placed.offset;
        partScale = scale * placed.scale;
      } else if (part.kind === "coneL" || part.kind === "coneR") {
        const coneVisible = riderShown[index]! && !motion.menu && (motion.speed > 1.5 || motion.boosting);
        h.setVisible(coneVisible);
        if (!coneVisible) continue;
        const flutter = input.reducedMotion ? 0 : 0.12 * Math.sin(motion.time * 44 + (part.kind === "coneL" ? 0 : 1.9));
        if (input.idolRiders) {
          const plumeScale = Math.max(0.45, Math.min(1, motion.speed / 32) * 0.72 + (motion.boosting ? 0.52 + flutter : 0));
          partScale = scale * plumeScale;
        } else {
          const lenScale = Math.max(0.24, Math.min(1, motion.speed / 32) * 0.56 + (motion.boosting ? 0.82 + flutter : 0));
          const radScale = motion.boosting ? 1.12 : 0.80;
          partScale = [scale * radScale, scale * lenScale, scale * radScale];
        }
      }

      const [ox, oy, oz] = computeRiderPartWorldOffset(base, [ox0, oy0, oz0], scale);
      const e = euler(multiplyMat3(base, local));
      h.setPosition(rootX + ox, rootY + oy, rootZ + oz);
      h.setRotation(e[0], e[1], e[2]);
      h.setScale(partScale);
    }
  };

  const hideRider = (index: number): void => {
    riderShown[index] = false;
    for (const part of input.riders[index]!.parts) node(part.id).setVisible(false);
  };
  const showRider = (index: number): void => {
    riderShown[index] = true;
    for (const part of input.riders[index]!.parts) node(part.id).setVisible(true);
  };
  /**
   * GU47 phase 3 (gouache): a soft shadow quad under each shown rider, its long axis laid away from the key along the
   * road (presentation only; the quads never touch the sim).
   */
  const sunDir = new Vec3(...row.key.position).normalize();
  const shadowShown: boolean[] = Array.from({ length: RIDER_SHADOWS }, () => true);
  /** Riders on the road this frame (airborne, zero-G and loop riders drop their shadow quad). */
  const riderGrounded: boolean[] = Array.from({ length: RIDER_SHADOWS }, () => true);
  const updateRiderShadows = (scale: number): void => {
    if (!input.riderShadows) return;
    for (let i = 0; i < RIDER_SHADOWS; i++) {
      const h = node(`rider-shadow-${i}`);
      const show = riderShown[i]! && riderGrounded[i]!;
      if (show !== shadowShown[i]) { h.setVisible(show); shadowShown[i] = show; }
      if (!show) continue;
      const up = riderUp[i]!;
      const ground = riderAt[i]!.clone().addScaledVector(up, -0.8 * scale);
      const away = sunDir.clone().multiplyScalar(-1);
      away.addScaledVector(up, -away.dot(up));
      if (away.lengthSq() < 1e-6) away.copy(riderFwd[i]!);
      away.normalize();
      const across = new Vec3().crossVectors(away, up).normalize();
      const len = SHADOW_LENGTH * scale;
      // uv.x 0.3 (the blob) sits under the bike: the quad starts 0.3 of its length behind the ground point.
      const centre = ground.addScaledVector(away, len * 0.2).addScaledVector(up, 0.045);
      const e = euler(basisMatrix(away, up, across));
      h.setPosition(centre.x, centre.y, centre.z);
      h.setRotation(e[0], e[1], e[2]);
      h.setScale([len, 1, SHADOW_WIDTH * scale]);
    }
  };
  /** SO47-L4: headlight 0.6 m ahead aimed 6 m down the road; tail points behind the nearest visible rivals. */
  let lastAimX = Number.NaN, lastAimY = Number.NaN, lastAimZ = Number.NaN;
  const updateRiderLights = (menu: boolean): void => {
    if (!input.headlight) return;
    const p = riderAt[0]!, f = riderFwd[0]!, u = riderUp[0]!;
    const head = node("headlight");
    head.setPosition(p.x + f.x * 0.6 - u.x * 0.1, p.y + f.y * 0.6 - u.y * 0.1, p.z + f.z * 0.6 - u.z * 0.1);
    const aim = f.clone().multiplyScalar(6).addScaledVector(u, -0.9).normalize();
    if (Math.abs(aim.x - lastAimX) + Math.abs(aim.y - lastAimY) + Math.abs(aim.z - lastAimZ) > 1e-4 || Number.isNaN(lastAimX)) {
      lastAimX = aim.x; lastAimY = aim.y; lastAimZ = aim.z;
      head.setLight?.({ direction: [aim.x, aim.y, aim.z] });
    }
    const near = [1, 2, 3, 4, 5].filter((i) => riderShown[i]).sort((a, b) => riderAt[a]!.distanceToSquared(p) - riderAt[b]!.distanceToSquared(p));
    for (let k = 0; k < TAIL_LIGHTS; k++) {
      const i = near[k];
      const tail = node(`tail-${k}`);
      if (i === undefined || menu) { tail.setPosition(0, -500, 0); continue; }
      const r = riderAt[i]!, rf = riderFwd[i]!, ru = riderUp[i]!;
      tail.setPosition(r.x - rf.x * 1.0 - ru.x * 0.2, r.y - rf.y * 1.0 - ru.y * 0.2, r.z - rf.z * 1.0 - ru.z * 0.2);
    }
  };

  function update(state: RaceState, dt: number, time: number, view: "chase" | "wide", aspect: number, shake?: { readonly x: number; readonly y: number; readonly roll: number; readonly fovDelta?: number }, ghost?: GhostPose | null, preview?: PostFrame): void {
    const menu = state.phase === "menu";
    // GU47 phase 3 (gouache): the parked grid idles on its hover pads (a few cm, none on reduced motion; presentation only).
    const menuHover = (i: number): number => (input.look === "gouache" && !input.reducedMotion ? 0.07 * (1 + Math.sin(time * 2.1 + i * 1.7)) : 0);
    const sForPlayer = menu ? 35 : state.s;
    const scale = menu ? 1.3 : 1.15;

    /* player */
    let playerPose: Pose;
    if (state.flight) {
      const f = state.flight;
      playerPose = { position: f.position.clone(), forward: f.forward.clone(), up: f.up.clone() };
    } else if (state.loop) {
      playerPose = loopFramePose(state);
    } else {
      const ground = menu ? menuHover(0) : state.air?.height ?? ((groundHeight(state.s, state.lane, state.route, state.vehicle) ?? 0) + (state.route === "main" ? rampHeightAt(state.s, state.lane, state.vehicle) : 0));
      // SO47-N1 (gouache): the drawn rider leans up to ~25 degrees (1.8x the sim's 0.24 rad lean; presentation only).
      playerPose = poseAt(sForPlayer, menu ? 0 : state.lane, menu ? "main" : state.route, ground, menu ? 0 : state.heading || 0, menu ? 0 : (shownLean[0] = slewLean(shownLean[0]!, state.lean * (input.look === "gouache" ? LEAN_GAIN : 1), dt)));
    }
    let pitch = 0, roll = 0;
    if (!state.flight && !state.loop && !menu) {
      pitch = state.air
        ? Math.max(-0.28, Math.min(0.28, state.air.vy * 0.025))
        : state.route === "main"
          ? Math.atan((rampHeightAt(state.s + 0.05, state.lane, state.vehicle) - rampHeightAt(state.s, state.lane, state.vehicle)) / 0.05)
          : 0;
      if (state.air) roll = Math.sin(state.air.age * 3) * 0.22;
    }
    if (state.flight) {
      const damp = input.reducedMotion ? REDUCED_MOTION_SPIN : 1;
      const spin = state.flight.mode === "drift" ? Math.sin(state.flight.age * 0.5) * 0.45 * damp : 0;
      const bank = state.flight.mode === "drift" ? Math.sin(state.flight.age * 0.3) * 0.3 * damp : 0;
      roll = spin;
      pitch = bank;
    }
    if (rebound.t > 0) {
      const k = (rebound.t / IMPACT_REBOUND.seconds) * IMPACT_REBOUND.metres;
      playerPose.position.x += rebound.x * k;
      playerPose.position.y += rebound.y * k;
      playerPose.position.z += rebound.z * k;
      rebound.t = Math.max(0, rebound.t - dt);
    }
    placeRider(0, playerPose, scale, pitch, roll, {
      lean: menu ? 0 : state.lean,
      speed: menu ? 0 : state.speed,
      boosting: !menu && Boolean(state.boosting),
      dt,
      time,
      menu,
      steer: menu ? 0 : state.heading || 0
    });
    riderGrounded[0] = !state.flight && !state.loop && !state.air;

    /* time-trial ghost */
    if (input.ghost) {
      const g = node("ghost-rider");
      g.setVisible(Boolean(ghost) && !menu);
      if (ghost && !menu) {
        const pose = poseAt(ghost.s, ghost.lane, ghost.route, ghost.height, 0, 0);
        const side = new Vec3().crossVectors(pose.forward, pose.up).normalize();
        const up = new Vec3().crossVectors(side, pose.forward).normalize();
        const e = euler(multiplyMat3(basisMatrix(pose.forward, up, side), MODEL_YAW[input.vehicle]));
        g.setPosition(pose.position.x, pose.position.y, pose.position.z);
        riderAt[6]!.copy(pose.position).addScaledVector(up, 0.8 * scale);
        g.setRotation(e[0], e[1], e[2]);
        g.setScale(scale);
      }
      // the ghost's rigged racer: same seat and pose code as the live riders, under the hologram material
      if (input.idolRiders) {
        const gr = node("ghost-rider-rider");
        const placed = ghost && !menu ? poseIdolRider(gr, 0, { lean: 0, speed: 30, boosting: false, dt, time, menu: false }, 6) : null;
        gr.setVisible(Boolean(placed));
        if (ghost && placed) {
          const pose = poseAt(ghost.s, ghost.lane, ghost.route, ghost.height, 0, 0);
          const side = new Vec3().crossVectors(pose.forward, pose.up).normalize();
          const up = new Vec3().crossVectors(side, pose.forward).normalize();
          const b = basisMatrix(pose.forward, up, side);
          const [ox, oy, oz] = computeRiderPartWorldOffset(b, placed.offset, scale);
          const e = euler(multiplyMat3(b, axisRotation("y", Math.PI / 2)));
          gr.setPosition(pose.position.x + ox, pose.position.y + oy, pose.position.z + oz);
          gr.setRotation(e[0], e[1], e[2]);
          gr.setScale(scale * placed.scale);
        }
      }
    }

    /* rivals */
    for (let i = 0; i < 5; i++) {
      const rival = state.rivals[i];
      if (!rival || state.mode === "trial") { hideRider(i + 1); continue; }
      showRider(i + 1);
      const s = menu ? 35 + 10 + i * 5 : rival.s;
      const lane = menu ? (i % 3 - 1) * 3 : rival.lane;
      const ground = menu ? menuHover(i + 1) : rival.air?.height ?? (islandHeight(rival.s, rival.route) ?? 0);
      placeRider(i + 1, poseAt(s, lane, menu ? "main" : rival.route, ground, 0, menu ? 0 : (shownLean[i + 1] = slewLean(shownLean[i + 1]!, (rival.lean ?? 0) * (input.look === "gouache" ? LEAN_GAIN * 0.85 : 1), dt))), scale, 0, 0, {
        lean: menu ? 0 : rival.lean ?? 0,
        speed: menu ? 0 : rival.speed,
        boosting: !menu && Boolean(rival.boosting),
        dt,
        time: time + i * 0.7,
        menu
      });
      riderGrounded[i + 1] = menu || !rival.air;
    }

    /* low-G regolith dust plume behind player rear wheel during hard cornering / crater landings */
    dustPlumeTimer = Math.max(0, dustPlumeTimer - Math.max(0, dt));
    if (input.dustPlume) {
      const plume = node("regolith-dust-plume");
      const plumeActive = !menu && riderGrounded[0]! && state.phase === "racing" && ((Math.abs(state.lean) >= 0.16 && state.speed > 5) || dustPlumeTimer > 0);
      if (plumeActive) {
        const rear = playerPose.position.clone().addScaledVector(playerPose.forward, -0.88 * scale).addScaledVector(playerPose.up, 0.28 * scale);
        plume.setPosition(rear.x, rear.y, rear.z);
        plume.setVisible(true);
      } else {
        plume.setPosition(0, -500, 0);
        plume.setVisible(false);
      }
    }

    input.regolith?.update(app, readTracks(state, scale), !menu && state.phase === "racing", dt);

    updateRiderLights(menu);
    updateRiderShadows(scale);

    /* camera */
    const frame = routeFrame(sForPlayer, menu ? "main" : state.route);
    const fwd = state.flight ? state.flight.forward : state.loop ? playerPose.forward : poseAt(sForPlayer, menu ? 0 : state.lane, menu ? "main" : state.route, 0, menu ? 0 : state.heading || 0, 0).forward;
    const up0 = state.flight ? state.flight.up : frame.up;
    const side = new Vec3().crossVectors(fwd, up0).normalize();
    const up = new Vec3().crossVectors(side, fwd).normalize();
    if (!rig) rig = { forward: fwd.clone(), up: up.clone() };
    else {
      const k = 1 - Math.exp(-dt * 12);
      rig.forward.lerp(fwd, k).normalize();
      rig.up.lerp(up, k).normalize();
    }
    const cs = new Vec3().crossVectors(rig.forward, rig.up).normalize();
    const cu = new Vec3().crossVectors(cs, rig.forward).normalize();
    // SO47-C1: chase base fov from the look table (gouache 64, original 72) plus the boost/landing kicks and lean roll.
    const kick = feel.update(dt, { boosting: Boolean(state.boosting), lean: state.lean, racing: state.phase === "racing" && !state.flight });
    const params = view === "wide" ? { back: 4.5, height: 4, fov: 82, portraitFov: 82 } : { back: 4.5, height: 3, fov: feel.baseFov, portraitFov: feel.baseFov + 4 };
    // Owner QA (Nov 18, rider "shaking up and down" from the start): the chase camera rode the drawn pose rigidly, surface
    // ripple included, so every bump moved the whole frame. Its height now follows a critically damped smoothing of the
    // pose's world y (about 0.1 s; a jump or a drop still reads); flight, loops and the menu keep the exact pose.
    const rawOrigin = playerPose.position;
    const smoothCam = !menu && !state.flight && !state.loop;
    if (!smoothCam || camY === null || dt <= 0 || Math.abs(rawOrigin.y - camY) > 6) camY = rawOrigin.y;
    else camY += (rawOrigin.y - camY) * (1 - Math.exp(-dt * 10));
    const origin = smoothCam ? new Vec3(rawOrigin.x, camY, rawOrigin.z) : rawOrigin;
    let eye: Vec3, look: Vec3, fov: number;
    if (menu && aspect < 0.85) {
      // Portrait (SO-5): the menu panel takes the top of the screen, so the camera stands further back and aims above
      // the riders, which puts them in the lower third.
      const m = menuPortraitCamera(aspect);
      eye = frame.p.clone().addScaledVector(fwd, m.forward).addScaledVector(frame.side, m.side).addScaledVector(frame.up, m.height);
      look = frame.p.clone().addScaledVector(fwd, m.lookForward).addScaledVector(frame.side, m.lookSide).addScaledVector(frame.up, m.lookHeight);
      fov = m.fov;
    } else if (menu && input.look === "gouache") {
      // GU47 phase 3 (rubric composition/camera): a lower, slowly drifting grid shot. The eye sits nearer the road so the
      // crater rim, the planet and the course fill the top half instead of empty road; the drift (none under reduced
      // motion) keeps the menu a moving painting.
      const m = menuLandscapeCamera(time, input.reducedMotion);
      eye = frame.p.clone().addScaledVector(fwd, m.forward).addScaledVector(frame.side, m.side).addScaledVector(frame.up, m.height);
      look = frame.p.clone().addScaledVector(fwd, m.lookForward).addScaledVector(frame.side, m.lookSide).addScaledVector(frame.up, m.lookHeight);
      fov = m.fov;
    } else if (menu) {
      eye = frame.p.clone().addScaledVector(fwd, 4.5).addScaledVector(frame.side, -7).addScaledVector(frame.up, 2.7);
      look = frame.p.clone().addScaledVector(frame.side, 3.8).addScaledVector(frame.up, 1.1);
      fov = 48;
    } else if (input.look === "gouache" && view === "chase" && state.phase === "countdown" && countdownShot(state.countdown, input.reducedMotion).shot !== "chase") {
      // SO47-C2 countdown sequence: planet wide, then a pan across the grid.
      const c = countdownShot(state.countdown, input.reducedMotion);
      if (c.shot === "planet") {
        eye = origin.clone().addScaledVector(fwd, 9 - c.progress * 2).addScaledVector(side, 5).addScaledVector(up, 2.2);
        look = origin.clone().lerp(new Vec3(...row.planet.position), 0.06).addScaledVector(up, 6);
        fov = 70;
      } else {
        eye = frame.p.clone().addScaledVector(fwd, 8).addScaledVector(side, GRID_PAN.from - GRID_PAN.slide * c.progress).addScaledVector(up, 2.4);
        look = origin.clone().addScaledVector(fwd, 6).addScaledVector(up, 0.8);
        fov = 58;
      }
    } else if (input.look === "gouache" && state.phase === "finished") {
      // SO47-C2 results orbit around the player, held well off the chase axis.
      const a = resultsOrbitAngle(time, input.reducedMotion);
      // GU47 phase 3: portrait stands further back and wider (at 390x844 the 7 m / fov 50 orbit filled the screen with
      // a cropped wheel behind the results card).
      const portrait = aspect < 0.85;
      // The results card sits mid-screen, so the aim point rides above the bike and the bike lands in the lower third.
      const r = portrait ? 12 : 7.5;
      eye = origin.clone().addScaledVector(rig.forward, Math.cos(a) * r).addScaledVector(cs, Math.sin(a) * r).addScaledVector(cu, portrait ? 3.4 : 1.8);
      look = origin.clone().addScaledVector(cu, portrait ? 4.2 : 2.6);
      fov = portrait ? 64 : 50;
    } else {
      eye = origin.clone().addScaledVector(rig.forward, -params.back).addScaledVector(cu, params.height - kick.punch);
      if (shake) eye.addScaledVector(cs, shake.x).addScaledVector(cu, shake.y);
      look = origin.clone().addScaledVector(rig.forward, 3).addScaledVector(cu, 1.4);
      fov = (aspect < 0.85 ? params.portraitFov : params.fov) + kick.fovOffset + (shake?.fovDelta ?? 0);
    }
    const camRoll = (shake?.roll ?? 0) + kick.roll;
    lastCamera = { eye: eye.clone(), look: look.clone(), up: menu ? frame.up.clone() : cu.clone(), fov };
    if (qaTrace && !menu && qaTraceFrames < 360) {
      qaTraceFrames++;
      console.log(`[qaTrace] t=${time.toFixed(3)} dt=${dt.toFixed(4)} ${state.phase} v=${state.speed.toFixed(2)} root=${riderAt[0]!.y.toFixed(4)} pose=${rawOrigin.y.toFixed(4)} eye=${eye.y.toFixed(4)} look=${look.y.toFixed(4)}`);
    }
    cameraController.setPose({
      position: [eye.x, eye.y, eye.z],
      target: [look.x, look.y, look.z],
      up: menu ? [frame.up.x, frame.up.y, frame.up.z] : [cu.x + cs.x * camRoll, cu.y + cs.y * camRoll, cu.z + cs.z * camRoll],
      fov
    }, { cut: false });

    /* meteors */
    const lap = Math.floor(state.s / COURSE_LENGTH);
    for (const c of input.meteors) {
      const h = node(`rock-${c.id}`);
      const collected = state.collected.has(lap + ":" + c.id);
      h.setVisible(!collected);
      if (collected) continue;
      const f = routeFrame(c.s, c.route);
      const p = f.p.clone().addScaledVector(f.side, meteorLane(c, state.time)).addScaledVector(f.up, 1 + (islandHeight(c.s, c.route) ?? 0));
      const base = multiplyMat3(multiplyMat3(basisMatrix(f.tangent, f.up, f.side), axisRotation("x", state.time * 0.3 + c.id)), axisRotation("z", Math.sin(state.time * 0.48 + c.id * 0.9) * 0.8));
      const e = euler(base);
      h.setPosition(p.x, p.y, p.z);
      h.setRotation(e[0], e[1], e[2]);
    }

    /* stardust: hide collected, bob the rest */
    const dust = spriteNode("stardust");
    const positions = dustPositions;
    const ups = input.dustUp;
    for (let i = 0; i < input.dustBase.length; i++) {
      const c = input.dustItems[i]!;
      const p = input.dustBase[i]!;
      const bob = Math.sin(time * 2 + c.id) * 0.22;
      positions[i * 3] = p.x + ups[i * 3]! * bob;
      positions[i * 3 + 1] = p.y + ups[i * 3 + 1]! * bob;
      positions[i * 3 + 2] = p.z + ups[i * 3 + 2]! * bob;
      dustSize[i] = state.collected.has(lap + ":" + c.id) ? 0 : 9;
    }
    dust.updateAttribute?.("position", { array: positions, offset: 0 });
    const sizeKey = lap + ":" + state.dust;
    if (sizeKey !== lastSizeKey || dustLap !== lap) {
      dust.updateAttribute?.("size", { array: dustSize, offset: 0 });
      lastSizeKey = sizeKey;
      dustLap = lap;
    }

    /* checkpoint veils (distance-culled & quantized so WebGPU bind groups are not recreated 10x/frame) */
    let gateTriggered = false;
    state.events.forEach((e) => {
      if (e.type === "gate") {
        const i = GATES.findIndex((g) => g.s === e.gate);
        if (i >= 0) gatePulse[i] = 1;
        gateTriggered = true;
      }
    });
    const isBoostingNow = !menu && Boolean(state.boosting);
    const isSlingNow = !menu && (state.gravityTime > 0 || state.flight?.mode === "sling");
    const warpWanted = Math.min(1, Math.max(0, Math.min(1, (state.speed - 24) / 34)) * 0.42 + (state.boosting ? 0.68 : 0) + (state.flight ? 0.35 : 0));
    const cue = boostCue.update(dt, { boosting: isBoostingNow, sling: isSlingNow, gate: gateTriggered, racing: !menu && state.phase !== "finished", warp: warpWanted });
    if (cue.ring) triggerOrbitalShockwave(playerPose.position.x, playerPose.position.y + 0.35, playerPose.position.z);
    if (shockwaveActive) {
      const progress = input.boostShockwave.update(Math.max(0, Math.min(0.1, dt)));
      const sw = input.boostShockwave.shockwave;
      const at: [number, number, number] = [playerPose.position.x, playerPose.position.y + 0.35, playerPose.position.z];
      boostShockwaveNode?.setPosition(at[0], at[1], at[2]);
      boostShockwaveNode?.setUniform?.("u_shockOrigin", at);
      boostShockwaveNode?.setUniform?.("u_shockParams", [sw.getCurrentRadius(), progress, sw.getCurrentDistortion(), sw.ringWidth]);
      if (progress >= 1) shockwaveActive = false;
    }
    orbitalNebulaNode?.setPosition(eye.x, eye.y, eye.z);
    const quantizedVeilTime = Math.floor(time * 8) * 0.125;
    gateVeils.forEach((veil, i) => {
      const nextPulse = Math.max(0, gatePulse[i]! - dt * 0.65);
      gatePulse[i] = nextPulse;
      const gp = gatePositions[i]!;
      const near = eye.distanceToSquared(gp) <= 250 * 250;
      if (near !== veilShown[i]) {
        veil.setVisible(near);
        veilShown[i] = near;
      }
      if (!near) return;
      if (quantizedVeilTime !== lastVeilTime[i]) {
        lastVeilTime[i] = quantizedVeilTime;
        veil.setUniform?.("veilTime", quantizedVeilTime);
      }
      if (Math.abs(nextPulse - lastVeilPulse[i]!) > 0.015 || (nextPulse === 0 && lastVeilPulse[i]! !== 0)) {
        lastVeilPulse[i] = nextPulse;
        veil.setUniform?.("veilPulse", nextPulse);
      }
      // Owner QA (Nov 18): the chase eye crosses every curtain a beat after the rider, and from ~1 m the streams and
      // the arched rim filled the frame as giant grey bars. Fade the curtain out as the eye nears its plane.
      const fade = veilCameraFade(eye.clone().sub(gp).dot(gateNormals[i]!));
      if (Math.abs(fade - lastVeilFade[i]!) > 0.02 || (fade === 1 && lastVeilFade[i] !== 1) || (fade === 0 && lastVeilFade[i] !== 0)) {
        lastVeilFade[i] = fade;
        veil.setUniform?.("veilFade", fade);
      }
    });

    /* gravity halo */
    const halo = node("gravity-halo");
    const haloOn = !menu && (state.gravityTime > 0 || state.flight?.mode === "sling");
    halo.setVisible(haloOn);
    if (haloOn) {
      const side2 = new Vec3().crossVectors(playerPose.forward, playerPose.up).normalize();
      const up2 = new Vec3().crossVectors(side2, playerPose.forward).normalize();
      const m = multiplyMat3(multiplyMat3(basisMatrix(playerPose.forward, up2, side2), axisRotation("y", Math.PI / 2)), axisRotation("z", time * 2));
      const e = euler(m);
      halo.setPosition(playerPose.position.x + up2.x, playerPose.position.y + up2.y, playerPose.position.z + up2.z);
      halo.setRotation(e[0], e[1], e[2]);
    }

    squash *= Math.exp(-dt * 10);
    if (input.look === "gouache" && input.high && !menu && time >= nextMeteor && app.effects) {
      // SO47-E4 meteor streak high in the sky every 4-8 s (High only; +0 authored draws, runtime particles).
      nextMeteor = time + 4 + skyRng() * 4;
      const a = skyRng() * Math.PI * 2;
      app.effects.burst("streak", [Math.cos(a) * 700, 260 + skyRng() * 200, Math.sin(a) * 700], { count: 6, speed: 60, scale: 6, color: "#ffe6c4", camera: false });
    }
    if (input.look === "gouache") planetNode?.setRotation(0.1, 0.4 + time * PLANET_SPIN, 1.12);
    if (ringNode && ringCalm !== ringCalmFor(aspect)) ringNode.setUniform?.("ringCalm", ringCalm = ringCalmFor(aspect));
    if (input.idolRiders && satinShown !== aspect < 1 && finishPlayer(aspect < 1)) satinShown = aspect < 1;
    /* 6.4.2 boost warp speed-lines & sunlit low-G lunar regolith dust */
    if (boostWarpNode) {
      const strength = input.reducedMotion ? cue.warp * 0.25 : cue.warp;
      const showWarp = strength > 0.03;
      if (showWarp !== lastWarpShown) {
        boostWarpNode.setVisible(showWarp);
        lastWarpShown = showWarp;
      }
      if (showWarp) {
        warpClock += Math.max(0, dt) * (1.2 + strength * 2.4);
        const fCam = look.clone().sub(eye).normalize();
        const rCam = new Vec3().crossVectors(fCam, cu).normalize();
        const uCam = new Vec3().crossVectors(rCam, fCam).normalize();
        const we = euler(basisMatrix(rCam.negate(), uCam, fCam));
        boostWarpNode.setPosition(eye.x, eye.y, eye.z);
        boostWarpNode.setRotation(we[0], we[1], we[2]);
        boostWarpNode.setUniform?.("warpTime", warpClock);
        boostWarpNode.setUniform?.("warpStrength", strength);
      }
    }
    if (lunarDustNode) {
      lunarDustNode.setUniform?.("dustTime", time);
      lunarDustNode.setUniform?.("dustCenter", [playerPose.position.x, playerPose.position.y, playerPose.position.z]);
      lunarDustNode.setUniform?.("dustSpeed", menu ? 6 : state.speed);
    }
    // SO47-W2: the beacons pulse while the player leads (a steady glow under reduced flash/motion).
    if (beaconLamps) {
      const leading = state.phase === "racing" && state.mode !== "trial" && state.place === 1 && !input.reducedMotion;
      const step = leading ? 1 + Math.floor((Math.sin(time * 5) * 0.5 + 0.5) * (BEACON_GLOW.length - 1.001)) : 0;
      if (step !== beaconStep) { beaconStep = step; beaconLamps.setMaterial(BEACON_LAMP_MATERIALS[step]!); }
    }

    /* GU47 SO47-L3 / E2: sector key tint, haze and nebula hue; SO47-P2 / P3 boost and menu post */
    const sector = sectors.update(sForPlayer, dt);
    if (sector.changed) {
      keyLight?.setLight?.({ color: sector.changed.keyColor, intensity: sector.changed.keyIntensity }, { transitionSeconds: SECTOR_LERP_SECONDS });
      app.atmosphere?.setFog({ color: sector.changed.fogColor, density: sector.changed.fogDensity }, { transitionSeconds: SECTOR_LERP_SECONDS, overrideSceneFog: true });
    }
    if (Math.abs(sector.nebulaShift - lastShift) > 0.002 || Number.isNaN(lastShift)) {
      skyDome?.setUniform?.("nebulaShift", sector.nebulaShift);
      lastShift = sector.nebulaShift;
    }
    // SO47-V3: use the same merged decal path as landing scuffs. Rate-limit
    // continuous hard turns and never mark the road while airborne.
    leanScuffCooldown = Math.max(0, leanScuffCooldown - Math.max(0, dt));
    if (input.look === "gouache" && input.high && app.effects?.runtime === "on" &&
        state.phase === "racing" && !state.air && !state.flight && !state.loop &&
        state.speed > 4 && Math.abs(state.lean) >= 0.18 && leanScuffCooldown === 0) {
      const ground = playerPose.position;
      const up = routeFrame(state.s, state.route).up;
      app.effects.decal(
        { position: [ground.x + up.x * 0.02, ground.y + up.y * 0.02, ground.z + up.z * 0.02], normal: [up.x, up.y, up.z] },
        { kind: "scuff", size: 1.4, lifetime: 6, color: "#3a2626", opacity: 0.55 }
      );
      leanScuffCooldown = 0.65;
    }
    const wantTrail: keyof typeof trailColor = state.gravityTime > 0 || state.flight?.mode === "sling" ? "jade" : "amber";
    if (playerTrail && wantTrail !== playerTrailColor) {
      playerTrail.stop({ immediate: false });
      playerTrailColor = wantTrail;
      playerTrail = makePlayerTrail();
    }
    applyPost(preview ?? postDirector.update(dt, { boosting: Boolean(state.boosting), zeroG: Boolean(state.flight), phase: state.phase }));
    publishCrops(aspect);

    /* SO47-V2: at most one atlas sequence is live at a time, keeping the
     * replacement within the old point exhaust's single-draw allowance. */
    if (input.look === "gouache") {
      const active = !state.flight && !state.air && !menu && state.phase === "racing" && state.speed > 4 && app.effects?.runtime === "on";
      const kind = active ? (state.boosting ? EXHAUST_FLAME : EXHAUST_SMOKE) : "";
      exhaustEffects = exhaustEffects.filter((effect) => effect.alive);
      if (kind !== exhaustKind) {
        for (const effect of exhaustEffects) effect.stop({ immediate: true });
        exhaustEffects = [];
        exhaustKind = kind;
        exhaustClock = 0;
      }
      exhaustClock -= Math.max(0, dt);
      if (kind && exhaustClock <= 0 && app.effects) {
        const p = playerPose.position.clone().addScaledVector(playerPose.forward, -0.75).addScaledVector(playerPose.up, 0.25);
        exhaustEffects.push(app.effects.burst(kind, [p.x, p.y, p.z], { seed: (0x5b0a0000 + exhaustSeed++) >>> 0, camera: false }));
        exhaustClock = input.reducedMotion ? 0.26 : 0.13;
      }
    } else if (!state.flight && !state.air && !menu && state.phase === "racing" && state.speed > 4) {
      exhaustBudget += Math.min(0.1, dt) * (state.boosting ? 600 : 110 + state.speed * 3);
      let spawned = 0;
      const pf = poseAt(state.s, state.lane, state.route, 0, state.heading || 0, 0);
      const fr = routeFrame(state.s, state.route);
      while (exhaustBudget >= 1 && spawned < 14) {
        exhaustBudget -= 1;
        spawned++;
        const k = exhaustHead++ % input.exhaust;
        const p = pf.position.clone().addScaledVector(fr.tangent, -0.75 - rng() * 0.3).addScaledVector(fr.side, (rng() - 0.5) * 0.7).addScaledVector(fr.up, 0.25);
        exhaustPos[k * 3] = p.x; exhaustPos[k * 3 + 1] = p.y; exhaustPos[k * 3 + 2] = p.z;
        exhaustVel[k * 3] = fr.up.x * 0.6; exhaustVel[k * 3 + 1] = fr.up.y * 0.6; exhaustVel[k * 3 + 2] = fr.up.z * 0.6;
        exhaustAge[k] = 0;
      }
    }
    for (let k = 0; k < input.exhaust; k++) {
      exhaustAge[k]! += dt / 0.6;
      const alive = exhaustAge[k]! < 1;
      exhaustPos[k * 3]! += exhaustVel[k * 3]! * dt;
      exhaustPos[k * 3 + 1]! += exhaustVel[k * 3 + 1]! * dt;
      exhaustPos[k * 3 + 2]! += exhaustVel[k * 3 + 2]! * dt;
      exhaustSize[k] = alive ? 7 * (1 - exhaustAge[k]! * 0.5) : 0;
      exhaustFade[k] = alive ? (1 - exhaustAge[k]!) * 0.7 : 0;
    }
    if (input.exhaust > 0) {
      const ex = spriteNode("exhaust");
      ex.updateAttribute?.("position", { array: exhaustPos, offset: 0 });
      ex.updateAttribute?.("size", { array: exhaustSize, offset: 0 });
      ex.updateAttribute?.("fade", { array: exhaustFade, offset: 0 });
    }
  }

  function landingScuff() {
    const p = riderAt[0]!, u = riderUp[0]!;
    return app.effects?.decal(
      { position: [p.x - u.x * 0.78, p.y - u.y * 0.78, p.z - u.z * 0.78], normal: [u.x, u.y, u.z] },
      { kind: "scuff", size: 1.4, lifetime: 6, color: "#3a2626", opacity: 0.55 }
    );
  }

  // The menu never draws a checkpoint light, exhaust or boost post pass. Warm
  // those variants behind the loading screen without stepping the real race.
  async function warmRace(state: RaceState, aspect: number, signal: AbortSignal): Promise<void> {
    await ridersReady;
    if (signal.aborted || input.look !== "gouache") return;
    const gate = GATES[0]!.s;
    const savedLean = shownLean.slice();
    const savedPlume = dustPlumeTimer;
    const previewPost = createPostDirector(row, input.high, input.reducedMotion);
    const pose = (s: number, boosting: boolean): void => {
      rig = null;
      const post = previewPost.update(1, { boosting, zeroG: false, phase: "racing" });
      update({ ...state, phase: "racing", s, speed: 30, boosting }, 1 / 60, 0, "chase", aspect, undefined, null, post);
    };
    let scuff: ReturnType<typeof landingScuff>;
    let ring: (typeof exhaustEffects)[number] | undefined;
    try {
      // Wheel blur requires a positive presentation delta. Land before the
      // checkpoint so the plume and road decal also render without its light.
      dustPlumeTimer = 0.22;
      pose(gate - 15, false);
      scuff = landingScuff();
      await app.stepAsync(1 / 60);
      if (signal.aborted) return;
      pose(gate, false);
      const p = riderAt[0]!;
      ring = app.effects?.burst(ORBIT_VFX.gateRing, [p.x, p.y, p.z], { camera: false });
      await app.stepAsync(1 / 60);
      if (signal.aborted) return;
      pose(gate + 15, true);
      await app.stepAsync(1 / 60);
    } finally {
      if (!signal.aborted) {
        ring?.stop({ immediate: true });
        scuff?.stop({ immediate: true });
        shownLean.set(savedLean);
        dustPlumeTimer = savedPlume;
        rig = null;
        camY = null;
        exhaustSeed = 0;
        playerTrail?.clear();
        for (const trail of rivalTrails) trail?.clear();
        input.regolith?.reset();
        update(state, 0, 0, "chase", aspect);
        // The checkpoint's 350 ms light is separate from its ring emitter.
        for (let i = 0; i < 4; i++) app.step(0.1);
      }
    }
  }

  let deferredStreamed = false;
  function streamDeferredProps(): void {
    if (deferredStreamed || !app.nodes.add || input.deferredNodes.length === 0) return;
    deferredStreamed = true;
    const queue = input.deferredNodes.slice();
    const pump = (): void => {
      if (!app.nodes.add || queue.length === 0) return;
      const batch = queue.splice(0, 4);
      for (const n of batch) {
        try { app.nodes.add(n as Parameters<NonNullable<typeof app.nodes.add>>[0]); } catch { /* disposed */ }
      }
      if (queue.length > 0 && typeof requestAnimationFrame === "function") requestAnimationFrame(pump);
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(pump);
    else pump();
  }

  return {
    update,
    warmRace,
    streamDeferredProps,
    resetCamera() { input.regolith?.reset(); rig = null; rebound.t = 0; camY = null; },
    riderInView() {
      const c = lastCamera;
      if (!c) return null;
      const f = c.look.clone().sub(c.eye).normalize(), r = new Vec3().crossVectors(f, c.up).normalize(), d = riderAt[0]!.clone().sub(c.eye);
      return { right: d.dot(r), up: d.dot(new Vec3().crossVectors(r, f)), depth: d.dot(f) };
    },
    projectRider(index, aspect) {
      const p = riderAt[index];
      return p ? projectPoint(p, aspect) : null;
    },
    event(ev) {
      if (ev.type === "land" || ev.type === "stunt") {
        feel.landing(ev.type === "stunt");
        if (input.look === "gouache") {
          squash = LANDING_SQUASH * (input.reducedMotion ? 0.3 : 1);
          dustPlumeTimer = input.reducedMotion ? 0.22 : 0.45;
          // SO47-V3: a tyre scuff on the road under the rider, fading over 6 s.
          landingScuff();
          input.regolith?.land(tracks[0]!);
        }
      }
      if (input.look !== "gouache" || !app.effects) return;
      const vfx = orbitVfxFor(ev.type, input.reducedMotion);
      if (!vfx) return;
      const p0 = riderAt[0]!;
      const at = ev.point ?? [p0.x, p0.y, p0.z];
      app.effects.burst(vfx.kind, [at[0], at[1], at[2]], { count: vfx.count, color: ORBIT_VFX_COLORS[vfx.kind], camera: false });
    },
    impact(normal) {
      const len = Math.hypot(normal[0], normal[1], normal[2]) || 1;
      rebound.x = normal[0] / len; rebound.y = normal[1] / len; rebound.z = normal[2] / len;
      rebound.t = IMPACT_REBOUND.seconds;
    },
    get nodeCount() { return handles.size; }
  };
}

/**
 * GU47 phase 3: gouache menu camera for landscape screens, in the menu frame's axes (metres along the track, across it
 * and up from it). The 4.6.1 shot (4.5 / -7 / 2.7 looking at 0 / 3.8 / 1.1, fov 48) spent the lower half on bare road;
 * this one is lower and a little wider and drifts +-0.6 m sideways and +-0.15 m up over ~21 s (still on reduced motion).
 */
export function menuLandscapeCamera(time: number, reducedMotion: boolean): { forward: number; side: number; height: number; lookForward: number; lookSide: number; lookHeight: number; fov: number } {
  const drift = reducedMotion ? 0 : Math.sin(time * 0.3);
  const bob = reducedMotion ? 0 : Math.sin(time * 0.47 + 1.1);
  return { forward: 4.2 + drift * 0.5, side: -6.6 + drift * 0.6, height: 1.75 + bob * 0.15, lookForward: 0.6, lookSide: 3.8, lookHeight: 1.45, fov: 50 };
}

/**
 * Menu camera for portrait screens, in the menu frame's axes (metres along the track, across it and up from it).
 * Chosen by projecting the rider positions for a 390x844 screen; the remote capture checks it (`riderScreen`).
 */
export function menuPortraitCamera(_aspect: number): { forward: number; side: number; height: number; lookForward: number; lookSide: number; lookHeight: number; fov: number } {
  // Behind the grid, aimed 8 m above the track 14 m ahead: at 390x844 this projects the player to (0.50, 0.84) and the
  // rivals to y 0.71 to 0.75 (fractions of the screen from the top left), below the menu panel.
  return { forward: -12, side: 0, height: 3.4, lookForward: 14, lookSide: 0, lookHeight: 8, fov: 60 };
}

function boxAround(name: string, p: { x: number; y: number }, w: number, h: number): { name: string; x: number; y: number; w: number; h: number } {
  const x = Math.max(0, Math.min(1, p.x - w / 2));
  const y = Math.max(0, Math.min(1, p.y - h / 2));
  return { name, x, y, w: Math.max(0, Math.min(1 - x, w)), h: Math.max(0, Math.min(1 - y, h)) };
}

function loopFramePose(state: RaceState): Pose {
  const l = loopFrame(state.loop!.def, state.loop!.t, state.loop!.lane);
  return { position: l.p.clone().addScaledVector(l.up, 0.06), forward: l.tangent, up: l.up };
}
