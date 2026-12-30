/**
 * Ion Circuit world on the public `@aura3d/engine` surface: carbon-anodized mag-lev road ribbon (`geometry.dynamic` +
 * author attributes + `material.custom`), split-lane dividers, rock massifs, neon crystals, seamless 3D aurora sky dome,
 * checkpoint veils, cooling/boost pads, holographic gantry banners, pickups, barrels, articulated player ion craft,
 * plasma flipbooks, chase camera, SSR, contact shadows, AgX bloom and vignette.
 */
import { createCameraShake, createImpactRig } from "@aura3d/engine/game";
import { steadyCraft } from "./art/comfort";
import { camera, cameras, defineAuraAssets, effects, environments, geometry, lights, material, prefabs, primitives, scene, sky, world, type AuraApp } from "@aura3d/engine";
import { CFG } from "../../../examples/heatsink-port/config";
import { buildArchEdgeStrips, buildArches, buildDividers, buildGantryBanners, buildMedianCliff, buildProps, buildRails, buildRoad, buildShards, buildShoulders, groundQuad, hexLinear, padQuad, veilQuad, type MeshData } from "../../../examples/heatsink-port/meshes";
import { NEAR_GLOW, PLASMA_ATLAS, SPARKS_ATLAS, beaconSpec, blobSpec, flipbookBurstSpec, hologramBannerSpec, plasmaSparksSpec, pointsSpec, roadSpec, setShading, skySpec, solidSpec, streakSpec, terrainSpec, thermalHazeSpec, veilSpec, wakeSpec } from "./materials";
import { bankRoll, createIonWake, createSporeField, sporeField } from "../../../examples/heatsink-port/art/wake";
import { districtFog, fogApproach } from "./art/look";
import { afterburnerKick, directCamera, HEAT_STEPS, heatStep, ION_IDLE, SWEEP, VIGNETTE_PULSE, vignettePulse } from "../../../examples/heatsink-port/art/director";
import { buildBeacons } from "../../../examples/heatsink-port/art/beacons";
import { createPoolUniforms, glowEmitters, nearestPools } from "../../../examples/heatsink-port/art/pools";
import { HEATSINK_VFX, registerHeatsinkVfx, vfxScale } from "../../../examples/heatsink-port/art/vfx";
import { axisRotation, droneEuler, matrixToEulerZYX, multiplyMat3 } from "../../../examples/heatsink-port/orient";
import type { Race } from "../../../examples/heatsink-port/race";
import { droneFlap, droneNozzle, droneRotor, modelSet } from "../../../examples/heatsink-port/models";
import { IDOL_HULL_BELLY_Y, TARGET_FANS, idolBarrel, idolDroneHull, idolGatePylonNodes, idolHeavy, idolPickup, idolSceneryNodes, idolSentry } from "./art/idolModels";
import { Operation, STRIKE } from "../../../examples/heatsink-port/operation";
import { rotorStep, stepCraftArticulation, type CraftArticulationState } from "../../../examples/heatsink-port/presentation";
import { seededRandom } from "../../../examples/heatsink-port/rng";
import { pointQuadArrays, quadUpdater } from "../../../examples/heatsink-port/point-quads";
import { labCameraOptions, readLabFlags, resolveLabBackend } from "../../../examples/shared/lab-flags";
import { Track, type Frame } from "../../../examples/heatsink-port/track";
import type { CameraPoseInput, HudValues } from "../../../examples/heatsink-port/hud";
import { lookFromSearch, lowTier, SHADER_SUN_DIR, type HeatsinkLookRow } from "./art/look";
import { createHeatsinkV64Pack, type HeatsinkV64Pack } from "./v640-world";
import { buildGantryFrames, buildGantryPaint } from "./art/gantryFrames";
import { createWreckage, type Wreckage } from "./art/wreckage";
import { detectSplashTier } from "../../../examples/shared/liquid-splash";

type Scene = ReturnType<typeof scene>;
const f32 = (a: readonly number[]): Float32Array => Float32Array.from(a);

function dynamicFrom(m: MeshData) {
  const attributes: Record<string, { itemSize: 1 | 2 | 3 | 4; data: Float32Array }> = {};
  for (const [k, v] of Object.entries(m.attrs)) if (v.length) attributes[k] = { itemSize: k === "roadUv" ? 2 : 3, data: f32(v) };
  return geometry.dynamic({ positions: f32(m.positions), normals: f32(m.normals), uvs: f32(m.uvs), indices: Uint32Array.from(m.indices), attributes });
}

/** 6.4.2 Single-draw geometry for flanking thermal heat-haze shimmer columns & depth-bouncing plasma vent sparks. */
function buildCanyonBillboardField(count: number, span: number, seedNum: number, bounds: { readonly min: [number, number, number]; readonly max: [number, number, number] }) {
  const rng = seededRandom(seedNum);
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const corners: readonly (readonly [number, number, number, number])[] = [
    [-1, -1, 0, 0],
    [1, -1, 1, 0],
    [1, 1, 1, 1],
    [-1, 1, 0, 1]
  ];
  for (let i = 0; i < count; i++) {
    const px = (rng() - 0.5) * span;
    const py = rng() * 4;
    const pz = (rng() - 0.5) * span;
    const s = rng();
    const base = i * 4;
    for (const [cx, cy, u, v] of corners) {
      positions.push(px, py, pz);
      normals.push(cx, cy, s);
      uvs.push(u, v);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return geometry.dynamic({ positions: f32(positions), normals: f32(normals), uvs: f32(uvs), indices: Uint32Array.from(indices), bounds });
}

const FOG_NODES: string[] = [];
const fogTracked = <T>(id: string, value: T): T => { FOG_NODES.push(id); return value; };

interface PartSpec {
  readonly id: string;
  readonly prim: "box" | "cyl" | "sphere";
  readonly size: number | readonly [number, number, number];
  readonly offset: readonly [number, number, number];
  readonly yaw?: number;
  /** rad/s about the local Y axis, added to `yaw` */
  readonly spin?: number;
  readonly rollZ?: number;
  readonly base: string;
  readonly glow: string;
  readonly glowAmt: number;
  readonly additive?: boolean;
  /** procedural hull assembly instead of a primitive */
  readonly model?: boolean;
  readonly procedural?: "hull" | "trim" | "canopy";
}
/** the generated hull's camera gimbal (its nose) must point along the track's +X; a +90 degree yaw rendered it backwards, so -90 */
const HULL_YAW = -Math.PI / 2;
/** Idol wow pass: the player craft is the Idol GLB hull (art/idolModels.ts); see DRONE_PARTS. */
const IDOL_CRAFT = true;
/** Quad-rotor drone in the track frame (x forward, y up, z side): copper body, cyan accents, twin thrusters with plumes. */
/**
 * Idol wow pass: one Idol GLB hull (`ioncDrone`, 4.2 m, grounded and facing +Z) replaces the procedural hull, trim and
 * canopy. The extra half turn maps its +Z nose onto the procedural hull's -Z nose, so HULL_YAW still points it along the
 * track's +X; the offset drops its grounded base to the procedural belly (0.21 m under the hull origin at y = 0.1).
 */
const DRONE_PARTS: readonly PartSpec[] = [
  { id: "drone-hull", prim: "box", size: 1, offset: [0, 0.1 + IDOL_HULL_BELLY_Y, 0], yaw: HULL_YAW + Math.PI, base: "#000000", glow: "#000000", glowAmt: 0, model: true, procedural: "hull" }
];

const STREAKS = 110;
/** blob quad corners as (along, lateral) unit offsets, in the uv order of the quad */
const BLOB_CORNERS: readonly (readonly [number, number])[] = [[-1, -1], [-1, 1], [1, 1], [1, -1]];
const BOLTS = STRIKE.boltPool;
const BOLT_LENGTH = CFG.weapons.length;
const BOLT_VISUAL_LENGTH = BOLT_LENGTH * 1.45;
const BOLT_HALF_WIDTH = 0.52;
const SPARK_CARDS = 6;
/** strike-target duct fan spin (rad/s; `rotorStep` keeps each rendered frame's advance alias-free) and the distance along the track within which they are animated */
const TARGET_FAN_RPM = 70;
const TARGET_FAN_RANGE = 420;
/** local-frame (forward x, up y, side z) offsets for twilight craft airbrakes, counter-rotating rotors, nozzles & plumes */
const FLAP_OFFSETS: readonly (readonly [number, number, number])[] = [[-0.55, 0.42, -0.78], [-0.55, 0.42, 0.78]];
/* Idol wow pass: the Idol hull's twin tail nozzles, measured from the GLB (tail at -2.10 m, 0.54 m up, 0.27 m apart either side) */
const NOZZLE_OFFSETS: readonly (readonly [number, number, number])[] = IDOL_CRAFT ? [[-2.08, 0.54, -0.27], [-2.08, 0.54, 0.27]] : [[-2.05, 0.14, -0.44], [-2.05, 0.14, 0.44]];
/* Idol wow pass: the Idol hull's four bladed rotor ducts, measured from the GLB (0.58 m ahead / 0.95 m behind the hull
   centre, 1.30 m either side, lip 0.47 m up); the spinning procedural rotors sit inside them at ROTOR_SCALE */
const ROTOR_OFFSETS: readonly (readonly [number, number, number])[] = IDOL_CRAFT
  ? [[0.58, 0.47, -1.3], [0.58, 0.47, 1.3], [-0.95, 0.47, -1.3], [-0.95, 0.47, 1.3]]
  : [[0.92, 0.26, -1.16], [0.92, 0.26, 1.16], [-0.96, 0.26, -1.16], [-0.96, 0.26, 1.16]];
/** the procedural rotor is 1.12 m across; the Idol ducts' throats are about 0.54 m */
export const ROTOR_SCALE = IDOL_CRAFT ? 0.48 : 1;
const ROTOR_DIRS: readonly [1, -1, -1, 1] = [1, -1, -1, 1];
const PLUME_OFFSETS: readonly (readonly [number, number, number])[] = IDOL_CRAFT ? [[-2.38, 0.54, -0.27], [-2.38, 0.54, 0.27]] : [[-2.38, 0.14, -0.44], [-2.38, 0.14, 0.44]];
/** chase-camera framing of the art pass (lower and closer than `CFG.camera`, matching the original's frames); the sim never reads it */
const FRAMING = { dist: 7.6, height: 2.0 };
/**
 * bloom settings (HP-19). 4.3.7 to 4.5.0 shipped intensity 0.9, threshold 0.85, radius 0.5, which drew the warnings
 * post-field-deprecated:bloom.radius, BLOOM_THRESHOLD_BELOW_HDR_WHITE and bloom-noise-risk (intensity over 0.62).
 * `radius` is no longer authored (the HDR chain uses its default scatter; `effects.bloom` has no typed `scatter`).
 */
export const BLOOM = { intensity: 0.6, threshold: 1.0 } as const;
/** Neutral-room IBL intensity for the lit models (LIGHT-01); see the environment node in `buildWorld`. */
export const NEUTRAL_FILL = 1.0;
/** IC-04: the twilight IBL (E-A catalogue, served at /hdri/sunset-dramatic_1k.hdr); IBL only, never the background */
export const TWILIGHT_HDRI = { type: "texture", format: "hdr", url: "/hdri/sunset-dramatic_1k.hdr" } as const;
const TWILIGHT_HDRI_ASSET = defineAuraAssets({ twilightHdri: TWILIGHT_HDRI }).twilightHdri;

/** HP-13: motion the player can turn down (and `prefers-reduced-motion` turns down by default) */
export interface MotionSettings {
  readonly reduced: boolean;
  /** IC-22 countdown sweep and finish orbit; false under `manual=1` (deterministic capture driving). Default true */
  readonly cinematic?: boolean;
}
/** with reduced motion: no camera shake, the speed FOV kick capped at this many degrees, speed streaks at half alpha */
export const REDUCED_FOV_KICK = 6;

/** the custom-shader nodes whose `fogColor` follows the district (IC-06); models and additive strips are not fogged */
export const DISTRICT_FOG_NODES = ["road", "dividers", "median-cliff", "rocks", "plains", "rails", "rail-posts", "arches", "arch-neon", "shards", "crystals", "abyss"] as const;
/** the QA crop of the drone published to `window.__AURA_QA__.crops` (static: the chase camera keeps the drone there) */
export const DRONE_CROP = { name: "drone", x: 0.38, y: 0.5, w: 0.24, h: 0.24 } as const;

export interface WorldRuntime {
  update(race: Race, hud: HudValues, dt: number, time: number, aspect: number): void;
  /** forget the camera rig and event cursors and clear every per-frame buffer (particles, streaks, bolts), so a new race never inherits bad values (HP-05) */
  resetCamera(): void;
  setMotion(motion: MotionSettings): void;
  /** Latest rendered camera pose for 2D HUD target-lock projection */
  cameraPose(): CameraPoseInput;
  /** Offset the craft is drawn at on an upright screen while the camera shakes (`steadyCraft`); zeros otherwise. */
  craftOffset(): readonly number[];
  /**
   * boot warm-up only: fire one engine VFX burst (its flash point light included) at the camera's look point, so the
   * light-count program variants it needs compile before play instead of on the first hit or kill (engine: transient
   * point lights key programs by light count). False when the look has no engine effects.
   */
  warmBurst(kind: "hit" | "kill" | "barrel"): boolean;
  /** Starts progressive background streaming of Tier-1 deferred GLB batches after Frame 1 lifts `#loading`. */
  startTier1Streaming?(): void;
  readonly nodeCount: number;
}

export interface World {
  readonly scene: Scene;
  readonly track: Track;
  readonly look: HeatsinkLookRow;
  bind(app: AuraApp): WorldRuntime;
}

/** the look row for a URL search string (`?look=original` is today's look) or an explicit row; Low gets `lowTier` */
export function resolveLook(look: HeatsinkLookRow | string | undefined, quality: "high" | "low"): HeatsinkLookRow {
  const row = typeof look === "object" ? look : lookFromSearch(look ?? (typeof location !== "undefined" ? location.search : ""));
  return quality === "low" ? lowTier(row) : row;
}

export interface BuildWorldOptions {
  /**
   * Draw the exhaust and spore sprites as quads with a WGSL twin instead of `gl_PointSize` points (WebGPU has no point
   * size). On whenever the game requests WebGPU, which it does by default (`backend: "auto"`); `?backend=webgl2` keeps points.
   */
  readonly pointQuads?: boolean;
  /** Defer non-hero Tier-1 GLB canyon scenery, targets, pickups, and barrels into progressive post-boot batches. */
  readonly deferTier1?: boolean;
}

export function buildWorld(track: Track, quality: "high" | "low" = "high", lookInput?: HeatsinkLookRow | string, options: BuildWorldOptions = {}): World {
  const high = quality === "high";
  const quads = options.pointQuads ?? resolveLabBackend(readLabFlags(), "auto") !== undefined;
  /* the sprite attributes as quad corners (four per point) or as points */
  const spriteGeometry = (n: number) => {
    const attrs = (count: number) => ({
      size: { itemSize: 1 as const, data: f32(new Array<number>(count).fill(0)) },
      tint: { itemSize: 3 as const, data: f32(new Array<number>(count * 3).fill(1)) },
      fade: { itemSize: 1 as const, data: f32(new Array<number>(count).fill(0)) }
    });
    if (!quads) return geometry.dynamic({ positions: f32(new Array<number>(n * 3).fill(0)), topology: "points", bounds: courseBounds, attributes: attrs(n) });
    const q = pointQuadArrays(n);
    return geometry.dynamic({ positions: q.positions, uvs: q.uvs, indices: q.indices, bounds: courseBounds, attributes: attrs(n * 4) });
  };
  const look = resolveLook(lookInput, quality);
  setShading(look);
  /*
   * GU47 phase 4: the sky dome (3000 m), the abyss plane and the additive strips defaulted to shadow casters, so from the
   * key light the dome covered the whole course and every receiver read as fully shadowed (no cast shadow could show, and
   * phase-4 round 2's glass-shadow term darkened the whole causeway). Twilight turns them off; `?look=original` keeps
   * the 4.6.2 casters value for value.
   */
  const noCast = look.wake.enabled ? { castShadow: false } : {};
  const models = modelSet(quality);
  let minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < track.n; i++) { minY = Math.min(minY, track.py[i] as number); maxY = Math.max(maxY, track.py[i] as number); }
  const snowLine = (minY + maxY) / 2 + 45;
  /*
   * The bolt, streak, exhaust and contact-shadow strips are rebuilt every frame through `updateAttribute`, which does
   * not refresh a node's bounds. Their initial positions are all zero, so without authored bounds they were culled
   * against a point at the origin and drew nothing on most of the lap. Author the whole course as their bounds.
   */
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < track.n; i++) {
    minX = Math.min(minX, track.px[i] as number); maxX = Math.max(maxX, track.px[i] as number);
    minZ = Math.min(minZ, track.pz[i] as number); maxZ = Math.max(maxZ, track.pz[i] as number);
  }
  const PAD = 300;
  const courseBounds = { min: [minX - PAD, minY - PAD, minZ - PAD] as [number, number, number], max: [maxX + PAD, maxY + PAD, maxZ + PAD] as [number, number, number] };
  const b: Scene = scene()
    .background("#02040a")
    .camera(camera.perspective({ position: [0, 40, 0], target: [0, 0, 0], fov: CFG.camera.fovBase, near: 0.3, far: 4200, ...labCameraOptions(readLabFlags(), "reversed") /* A9: reversed depth by default (verified on real GPU); ?depth=standard opts out, ?depth=logarithmic overrides */ }));

  b.add(geometry.custom(dynamicFrom(buildRoad(track, high ? 3 : 5)), { name: "road", material: material.custom(roadSpec()) }).runtime({ id: fogTracked("road", "road") }));
  b.add(geometry.custom(dynamicFrom(buildMedianCliff(track, 3, 3)), { name: "median-cliff", material: material.custom(terrainSpec(1e6, [1.05, 1.1, 1.12])) }).runtime({ id: fogTracked("median-cliff", "median-cliff") }));
  b.add(geometry.custom(dynamicFrom(buildDividers(track, 3, 3, false)), { name: "dividers", material: material.custom(solidSpec(hexLinear("#2a2f3f"), hexLinear("#40e0ff"), 0.25)) }).runtime({ id: fogTracked("dividers", "dividers") }));
  const props = buildProps(track);
  b.add(geometry.custom(dynamicFrom(props.rocks), { name: "rocks", material: material.custom(terrainSpec(snowLine)) }).runtime({ id: fogTracked("rocks", "rocks") }));
  b.add(geometry.custom(dynamicFrom(buildShoulders(track, high ? 6 : 10)), { name: "plains", material: material.custom(terrainSpec(1e6, [1.15, 1.2, 1.2])) }).runtime({ id: fogTracked("plains", "plains") }));
  const rails = buildRails(track);
  /* 6.1.4 Industrial Sci-Fi Reactor: dark anodized rails with molten-amber thermal conduits & electric-cyan cooling pylons */
  const railSpec = look.wake.enabled ? solidSpec(hexLinear("#18151d"), hexLinear("#ff6214"), 3.4) : solidSpec(hexLinear("#aab6c0"), hexLinear("#324047"), 0.08);
  b.add(geometry.custom(dynamicFrom(rails.rails), { name: "rails", material: material.custom(railSpec) }).runtime({ id: fogTracked("rails", "rails") }));
  b.add(geometry.custom(dynamicFrom(rails.posts), { name: "rail-posts", material: material.custom(solidSpec(hexLinear("#142836"), hexLinear("#38f0ff"), 4.2, { nearFade: NEAR_GLOW.posts })) }).runtime({ id: fogTracked("rail-posts", "rail-posts") }));
  const arches = buildArches(track);
  b.add(geometry.custom(look.wake.enabled && high ? buildGantryFrames(track) : dynamicFrom(arches.body), { name: "arches", material: material.custom(look.wake.enabled ? solidSpec(hexLinear("#56637a"), hexLinear("#1e3652"), 0.28) : solidSpec(hexLinear("#2a2a33"), hexLinear("#10141c"), 0.06)) }).runtime({ id: fogTracked("arches", "arches") }));
  if (look.wake.enabled && high) b.add(geometry.custom(buildGantryPaint(track), { name: "gantry-paint", material: material.custom(solidSpec(hexLinear("#ff8a1f"), hexLinear("#ff6a10"), 0.22)) }).runtime({ id: fogTracked("gantry-paint", "gantry-paint") }));
  b.add(geometry.custom(dynamicFrom(arches.neon), { name: "arch-neon", material: material.custom(solidSpec(hexLinear("#c8fbff"), hexLinear("#36f0ff"), look.wake.enabled ? 4.2 : 2.2, { nearFade: NEAR_GLOW.gantry })) }).runtime({ id: fogTracked("arch-neon", "arch-neon") }));
  if (look.wake.enabled) {
    b.add(geometry.custom(dynamicFrom(buildArchEdgeStrips(track)), { name: "arch-edge-strips", material: material.custom(solidSpec(hexLinear("#ffd8a6"), hexLinear("#ff7820"), 3.8, { nearFade: NEAR_GLOW.gantry })), castShadow: false }).runtime({ id: "arch-edge-strips" }));
  }
  if (look.wake.enabled) {
    b.add(geometry.custom(dynamicFrom(buildGantryBanners(track)), { name: "gantry-banners", material: material.custom(hologramBannerSpec([0.22, 0.92, 1.0], 2.2)), castShadow: false }).runtime({ id: "gantry-banners" }));
  }
  b.add(geometry.custom(dynamicFrom(buildShards(track)), { name: "shards", material: material.custom(look.wake.enabled ? solidSpec(hexLinear("#0a0e18"), hexLinear("#ff6a18"), 0.32) : solidSpec(hexLinear("#1a1c26"), hexLinear("#241a3a"), 0.12)) }).runtime({ id: fogTracked("shards", "shards") }));
  b.add(geometry.custom(dynamicFrom(props.crystals), { name: "crystals", material: material.custom(solidSpec(hexLinear("#0e2536"), hexLinear("#18c8ff"), 1.05, { nearFade: NEAR_GLOW.crystals })) }).runtime({ id: fogTracked("crystals", "crystals") }));
  /* IC-24 lane beacons every 44 m on both edges, district-coloured, one merged draw (+1); twilight only */
  if (look.dressing.beacons) b.add(geometry.custom(dynamicFrom(buildBeacons(track)), { name: "beacons", material: material.custom(beaconSpec()), castShadow: false }).runtime({ id: fogTracked("beacons", "beacons") }));
  b.add(geometry.custom(dynamicFrom(groundQuad(5000, minY - 90)), { ...noCast, name: "abyss", material: material.custom(solidSpec(hexLinear("#2a3a40"), hexLinear("#0b1a26"), 0.05)) }).runtime({ id: fogTracked("abyss", "abyss") }));
  /* the earlier black sky was the draw-skip on unused declared uniforms (fixed in 4.0.7); the dome is back-culled again */
  b.add(primitives.sphere({ ...noCast, name: "sky", size: 3000, material: material.custom(skySpec()) }).runtime({ id: "sky" }));
  /* Aura3D 6.4.2 deep-space cosmic nebula sky dome, looming ringed Saturnian planet, aeolian crater regolith & "GP" start gantry neon marquee */
  const startFrame = track.frame(0);
  const startHeading = Math.atan2(startFrame.tx, startFrame.tz);
  b.add(
    sky.nebula({
      name: "craterline-nebula",
      palette: "orion",
      milkyWay: 1.15,
      starDensity: 1.25,
      mode: "raymarched",
      seed: 642
    }).scale(5.6).runtime({ id: "craterline-nebula" })
  );
  b.add(
    world.planet({
      name: "craterline-ringed-planet",
      preset: "saturn",
      radius: 145,
      position: [startFrame.x + startFrame.tx * 820 - startFrame.rx * 280, startFrame.y + 340, startFrame.z + startFrame.tz * 820 - startFrame.rz * 280],
      atmosphere: "bruneton",
      clouds: 0.38,
      cityLights: 0,
      rings: { inner: 1.32, outer: 2.28, divisions: 4, opacity: 0.88 },
      sunDirection: [0.55, 0.32, -0.62]
    }).rotate(0.28, -0.35, 0.36).runtime({ id: "craterline-ringed-planet" })
  );
  b.add(
    world.aeolianSurface({
      id: "craterline-regolith-left",
      name: "craterline-regolith-left",
      biome: "sand",
      glints: true,
      gusts: 0.65,
      wind: [6.4, 0.35, 2.2],
      rippleFrequency: 7.5,
      rippleAmplitude: 0.28,
      glintIntensity: 1.25,
      seed: 6421
    }).position(startFrame.x + startFrame.tx * 95 - startFrame.rx * 56, startFrame.y - 3.6, startFrame.z + startFrame.tz * 95 - startFrame.rz * 56).scale([2.2, 1.35, 2.6])
  );
  b.add(
    world.aeolianSurface({
      id: "craterline-regolith-right",
      name: "craterline-regolith-right",
      biome: "sand",
      glints: true,
      gusts: 0.6,
      wind: [6.4, 0.35, 2.2],
      rippleFrequency: 8.2,
      rippleAmplitude: 0.26,
      glintIntensity: 1.2,
      seed: 6422
    }).position(startFrame.x + startFrame.tx * 115 + startFrame.rx * 56, startFrame.y - 3.6, startFrame.z + startFrame.tz * 115 + startFrame.rz * 56).scale([2.2, 1.35, 2.6])
  );
  b.add(
    prefabs.neonSign({
      id: "craterline-gp-marquee",
      name: "craterline-gp-marquee",
      text: "GP",
      color: "#38f0ff",
      flicker: "buzz",
      emissive: 6.4,
      letterHeight: 2.8,
      tubeRadius: 0.085,
      backingFrame: true,
      tubeLight: false,
      seed: 6423
    })
      .position(startFrame.x + startFrame.tx * 18, startFrame.y + 11.4, startFrame.z + startFrame.tz * 18)
      .rotate(0, startHeading + Math.PI, 0)
  );

  /* the models are lit surfaces: a sky fill and the key; the custom (unlit) road/sky/neon shaders evaluate their own `lit()` */
  b.add(lights.hemisphere({ name: "sky-fill", skyColor: look.hemisphere.sky, groundColor: look.hemisphere.ground, intensity: look.hemisphere.intensity }));
  /*
   * LIGHT-01 / IC-04: the lit models need an image-based light (4.5.0 gives none to a scene with authored lights and no
   * environment). `?look=original` keeps the calibrated neutral room (evidence/audit-fix/g19). The twilight look uses a
   * dusk HDRI from the E-A catalogue, IBL only (background off: the authored dome stays the visible sky), rotated to the
   * shader sun's azimuth so the warm side of the reflections faces the sunset band. environments.capture of the custom
   * dome is unverified on custom-material domes (E-G, phase 2), so the HDRI is the PRD's fallback; `?env=capture` tries it.
   */
  const envParam = typeof location !== "undefined" ? new URLSearchParams(location.search).get("env") : null;
  let deferTwilightEnv = false;
  if (look.environment.kind === "neutral") b.add(environments.neutral({ name: "model-fill", intensity: look.environment.intensity }));
  else if (envParam === "capture") b.add(environments.capture({ name: "model-fill", intensity: look.environment.intensity, background: false, include: "all", resolution: 128, update: "once" }));
  else if (options.deferTier1 === true) {
    b.add(environments.neutral({ name: "model-fill", intensity: look.environment.intensity }));
    deferTwilightEnv = true;
  }
  /* 5.8.0: the URL form loads the HDRI; the earlier plain-object texture cast was never loaded as an asset */
  else b.add(environments.hdri({ name: "model-fill", url: TWILIGHT_HDRI.url, intensity: look.environment.intensity, rotation: (look.environment.rotationDeg * Math.PI) / 180, background: false }));
  /*
   * IC-03: the twilight key sits along the shader sun ([0.55, 0.23, -0.62], ~15 degrees up) with the map's sun colour
   * and intensity, so engine shadows fall the way the custom shaders shade; 3 cascades over 220 m and the drone casts.
   * `?look=original` keeps the 52-degree key, 2 cascades over 160 m and no model casters (blob only). `?shadow=0` turns the
   * cascades off. Low tier: 1 cascade.
   */
  const shadowOff = typeof location !== "undefined" && new URLSearchParams(location.search).get("shadow") === "0";
  const f0 = track.frame(0);
  const trackAheadFit = look.wake.enabled
    ? { center: [f0.x + f0.tx * 24, f0.y, f0.z + f0.tz * 24] as [number, number, number], extent: [28, 18] as [number, number], depth: 64 }
    : undefined;
  b.add(lights.directional({
    name: "key",
    position: [...look.key.position],
    target: [0, 0, 0],
    intensity: look.key.intensity,
    color: look.key.color,
    shadow: (shadowOff
      ? false
      : {
        filter: "pcss",
        cascades: look.key.cascades,
        maxDistance: look.key.maxDistance,
        ...(look.key.softness !== undefined ? { softness: look.key.softness } : {}),
        ...(trackAheadFit ? { fit: trackAheadFit } : {}),
        ...(look.key.mapSize ? { mapSize: look.key.mapSize } : {})
      }) as never
  }));
  /* 6.1.4 Cool-blue vs molten-amber opposing sci-fi rim directional light for razor-sharp alloy/clearcoat separation */
  if (look.wake.enabled) {
    b.add(lights.directional({
      name: "cool-rim",
      position: [-210, 155, 225],
      target: [0, 0, 0],
      intensity: 1.35,
      color: "#44b6ff",
      shadow: false
    }));
  }
  /* IC-02: moving points for the lit GLBs: electric-cyan craft thruster glow & molten-amber reactor pool glow */
  if (look.glow.points > 0) b.add(lights.point({ name: "drone-glow", position: [0, -500, 0], intensity: 5.5, distance: 14, color: "#36eeff" }).runtime({ id: "drone-glow" }));
  if (look.glow.points > 1) b.add(lights.point({ name: "pool-glow", position: [0, -500, 0], intensity: 8.5, distance: 22, color: "#ff7a1c" }).runtime({ id: "pool-glow" }));
  const deferTier1 = options.deferTier1 === true;
  const tier1Batches: unknown[][] = [];
  const deferredScenery = idolSceneryNodes(track, quality === "low");
  if (deferTier1) {
    for (let i = 0; i < deferredScenery.length; i += 2) tier1Batches.push(deferredScenery.slice(i, i + 2));
  } else {
    for (const n of deferredScenery) b.add(n);
  }

  /* checkpoint gates: veil across the road + two pylons */
  track.checkpoints.forEach((s, i) => {
    const fr = track.frame(s);
    const color = hexLinear(fr.sec.hud.color);
    b.add(geometry.custom(dynamicFrom(veilQuad(track, s, 22)), { name: `gate-veil-${i}`, material: material.custom(veilSpec(color, "gate")), castShadow: false }).runtime({ id: `gate-veil-${i}` }));
  });

  for (const n of idolGatePylonNodes(track, (fr) => droneEuler(fr, 0, 0, 0))) b.add(n);

  /* boost pads */
  track.boostPads.forEach((p, i) => {
    b.add(geometry.custom(dynamicFrom(padQuad(track, p.s, p.x)), { name: `pad-${i}`, material: material.custom(veilSpec([1, 0.62, 0.15], "pad")), castShadow: false }).runtime({ id: `pad-${i}` }));
  });

  /* pickups and barrels */
  const deferredShieldPickups: unknown[] = [];
  const deferredRepairPickups: unknown[] = [];
  const deferredBarrels: unknown[] = [];
  track.pickups.forEach((p, i) => {
    const shield = p.kind === "shield";
    const pickupNode = idolPickup(i, shield).runtime({ id: fogTracked(`pickup-${i}`, `pickup-${i}`) });
    if (deferTier1) (shield ? deferredShieldPickups : deferredRepairPickups).push(pickupNode);
    else b.add(pickupNode);
  });
  track.barrels.forEach((_, i) => {
    const barrelNode = idolBarrel(i).runtime({ id: fogTracked(`barrel-${i}`, `barrel-${i}`) });
    if (deferTier1) deferredBarrels.push(barrelNode);
    else b.add(barrelNode);
    b.add(primitives.torus({ name: `barrel-ring-${i}`, size: [1.62, 0.16, 0.16], material: material.custom(solidSpec(hexLinear("#3a0814"), hexLinear("#ff2a55"), 3.2)), castShadow: false }).runtime({ id: `barrel-ring-${i}` }));
  });

  /*
   * strike targets (HP-17): a sentry is a glowing interceptor in one spinning lock halo; a heavy is an armoured gunship in two
   * crossed lock rings, so the two read apart by shape and colour from 180+ m away. Every target also carries a health ring that
   * shrinks with its remaining hit points.
   */
  const strike = new Operation(track);
  const deferredSentries: unknown[] = [];
  const deferredHeavies: unknown[] = [];
  for (const t of strike.targets) {
    const heavy = t.kind === "heavy";
    const r = STRIKE.radius[t.kind];
    const core = material.custom(solidSpec(hexLinear(heavy ? "#5a1414" : "#c82828"), hexLinear("#ff5a3a"), heavy ? 1.8 : 2.5));
    const useModel = heavy ? look.assets.heavyModel : look.assets.sentryModel;
    const targetNode = (heavy
      ? look.assets.heavyModel
        ? idolHeavy(t.id)
        : primitives.box({ name: `target-${t.id}`, size: [r * 1.5, r * 1.5, r * 1.5], material: core, castShadow: false })
      : look.assets.sentryModel
        ? idolSentry(t.id)
        : primitives.sphere({ name: `target-${t.id}`, size: r * 2.3, material: core, castShadow: false })).runtime({ id: `target-${t.id}` });
    if (deferTier1 && useModel) (heavy ? deferredHeavies : deferredSentries).push(targetNode);
    else b.add(targetNode);
    b.add(primitives.torus({ name: `target-ring-${t.id}`, size: [r * 2.65, 0.34, 0.34], material: material.custom(solidSpec(hexLinear("#0b2430"), hexLinear(heavy ? "#ff9a2e" : "#40f4ff"), 3.5)), castShadow: false }).runtime({ id: `target-ring-${t.id}` }));
    if (heavy) b.add(primitives.torus({ name: `target-ring2-${t.id}`, size: [r * 2.35, 0.36, 0.36], material: material.custom(solidSpec(hexLinear("#360818"), hexLinear("#ff2a6d"), 3.5)), castShadow: false }).runtime({ id: `target-ring2-${t.id}` }));
    b.add(primitives.torus({ name: `target-hp-${t.id}`, size: [r * 1.55, 0.15, 0.15], material: material.custom(solidSpec(hexLinear("#0e2a16"), hexLinear("#6dffb0"), 2.8)), castShadow: false }).runtime({ id: `target-hp-${t.id}` }));
  }
  const v64Pack = createHeatsinkV64Pack(track, !high);
  if (deferTier1) {
    if (deferredSentries.length) tier1Batches.push(deferredSentries);
    if (deferredHeavies.length) tier1Batches.push(deferredHeavies);
    if (deferredBarrels.length) tier1Batches.push(deferredBarrels);
    if (deferredShieldPickups.length) tier1Batches.push(deferredShieldPickups);
    if (deferredRepairPickups.length) tier1Batches.push(deferredRepairPickups);
    for (let i = 0; i < v64Pack.tier1Nodes.length; i += 4) {
      tier1Batches.push(v64Pack.tier1Nodes.slice(i, i + 4));
    }
  } else {
    for (const n of v64Pack.tier1Nodes) b.add(n as never);
  }

  /* bolt tracers: a pooled strip of camera-facing quads in bright electric cyan-white plasma, rebuilt every frame */
  {
    const uv: number[] = [], idx: number[] = [];
    for (let k = 0; k < BOLTS; k++) { uv.push(0, 0, 1, 0, 1, 1, 0, 1); idx.push(k * 4, k * 4 + 1, k * 4 + 2, k * 4, k * 4 + 2, k * 4 + 3); }
    b.add(geometry.custom(geometry.dynamic({ positions: f32(new Array<number>(BOLTS * 12).fill(0)), uvs: f32(uv), indices: Uint32Array.from(idx), bounds: courseBounds }), { ...noCast, name: "bolts", material: material.custom(streakSpec([0.42, 0.97, 1.0], 2.8)) }).runtime({ id: "bolts" }));
  }

  /* the drone's contact shadow on the road (HP-08): a quad rebuilt under the drone every frame */
  b.add(geometry.custom(geometry.dynamic({ positions: f32(new Array<number>(12).fill(0)), uvs: f32([0, 0, 1, 0, 1, 1, 0, 1]), indices: Uint32Array.from([0, 1, 2, 0, 2, 3]), bounds: courseBounds }), { name: "drone-blob", material: material.custom(blobSpec()), castShadow: false }).runtime({ id: "drone-blob" }));

  /* player drone + procedural multi-material trim/canopy, vector airbrakes, counter-rotating rotors & twin ion nozzles */
  for (const part of DRONE_PARTS) {
    if (part.model) { b.add(idolDroneHull(look.key.droneCasts).runtime({ id: fogTracked(part.id, part.id) })); continue; }
    const extra = part.additive ? { transparent: true, blending: "additive" as const, depthWrite: false } : {};
    const mat = material.custom(solidSpec(hexLinear(part.base), hexLinear(part.glow), part.glowAmt, extra));
    const handle = part.prim === "box"
      ? primitives.box({ name: part.id, size: part.size as [number, number, number], material: mat })
      : part.prim === "cyl"
        ? primitives.cylinder({ name: part.id, size: part.size as [number, number, number], material: mat })
        : primitives.sphere({ name: part.id, size: part.size as number, material: mat });
    b.add(handle.runtime({ id: fogTracked(part.id, part.id) }));
  }
  if (look.wake.enabled) {
    for (let i = 0; i < 2; i++) {
      if (!IDOL_CRAFT) b.add(droneFlap(i, models).runtime({ id: `drone-flap-${i}` }));
      /* the Idol hull has its own nozzles; the procedural nozzle cans only mount on the procedural hull */
      if (!IDOL_CRAFT) b.add(droneNozzle(i, models).runtime({ id: `drone-nozzle-${i}` }));
    }
    /* Idol wow pass: the Idol hull carries its own airbrake fins, so the procedural flaps only mount without it; the
       spinning procedural rotors sit inside its rotor ducts (ROTOR_OFFSETS, ROTOR_SCALE) */
    for (let i = 0; i < 4; i++) {
      b.add(droneRotor(i, models).runtime({ id: `drone-rotor-${i}` }));
    }
    const thrusterCoreMat = material.glowingEmissive({ color: "#fff0d0", emissive: "#ff8c24", emissiveIntensity: 8.5, roughness: 0.12, practical: true });
    for (let i = 0; i < 2; i++) {
      b.add(primitives.sphere({ name: `drone-core-${i}`, size: 0.27, material: thrusterCoreMat, castShadow: false, receiveShadow: false }).runtime({ id: `drone-core-${i}` }));
    }
    const billboardGeo = () => geometry.dynamic({ positions: f32(new Array<number>(12).fill(0)), uvs: f32([0, 0, 1, 0, 1, 1, 0, 1]), indices: Uint32Array.from([0, 1, 2, 0, 2, 3]), bounds: courseBounds });
    for (let i = 0; i < 2; i++) {
      b.add(geometry.custom(billboardGeo(), { name: `ion-plume-${i}`, material: material.custom(flipbookBurstSpec(PLASMA_ATLAS, [0.22, 0.94, 1.0], 2.5)), castShadow: false }).runtime({ id: `ion-plume-${i}` }));
    }
    for (let i = 0; i < SPARK_CARDS; i++) {
      b.add(geometry.custom(billboardGeo(), { name: `spark-card-${i}`, material: material.custom(flipbookBurstSpec(SPARKS_ATLAS, [1.0, 0.74, 0.28], 2.1)), castShadow: false }).runtime({ id: `spark-card-${i}` }));
    }
  }

  /* speed streaks: a dynamic strip of camera-facing quads, rebuilt every frame */
  {
    const uv: number[] = [], idx: number[] = [];
    for (let k = 0; k < STREAKS; k++) { uv.push(0, 0, 1, 0, 1, 1, 0, 1); idx.push(k * 4, k * 4 + 1, k * 4 + 2, k * 4, k * 4 + 2, k * 4 + 3); }
    b.add(geometry.custom(geometry.dynamic({ positions: f32(new Array<number>(STREAKS * 12).fill(0)), uvs: f32(uv), indices: Uint32Array.from(idx), bounds: courseBounds }), { ...noCast, name: "streaks", material: material.custom(streakSpec()) }).runtime({ id: "streaks" }));
  }

  /* exhaust / dust points */
  const POINTS = 420;
  b.add(geometry.custom(spriteGeometry(POINTS), { ...noCast, name: "exhaust", material: material.custom(pointsSpec(quads)) }).runtime({ id: "exhaust" }));

  /* IC-18 ion wake: one dynamic strip (+1 draw), rebuilt every frame from the drone's last 1.2 s; twilight look only */
  if (look.wake.enabled) {
    const wake = createIonWake(look);
    b.add(geometry.custom(geometry.dynamic({
      positions: f32(new Array<number>(wake.positions.length).fill(0)),
      uvs: wake.uvs,
      indices: wake.indices,
      bounds: courseBounds,
      attributes: { wakeColor: { itemSize: 3, data: f32(new Array<number>(wake.colors.length).fill(0)) }, wakeAlpha: { itemSize: 1, data: f32(new Array<number>(wake.alpha.length).fill(0)) } }
    }), { name: "ion-wake", material: material.custom(wakeSpec()), castShadow: false }).runtime({ id: "ion-wake" }));
  }

  /* IC-20: slow bioluminescent spores in a camera-following 60 m box (one points draw, +1); twilight only, 120 on Low */
  if (look.dressing.spores > 0) {
    const n = look.dressing.spores;
    b.add(geometry.custom(spriteGeometry(n), { ...noCast, name: "spores", material: material.custom(pointsSpec(quads)) }).runtime({ id: "spores" }));
  }

  /* 6.4.2 Subtle rising thermal heat-haze shimmer & depth-bouncing plasma vent sparks (twilight look only). */
  if (look.wake.enabled) {
    b.add(geometry.custom(buildCanyonBillboardField(high ? 22 : 12, 92, 6411, courseBounds), {
      name: "thermal-haze",
      material: material.custom(thermalHazeSpec()),
      castShadow: false,
      receiveShadow: false
    }).runtime({ id: "thermal-haze" }));
    b.add(geometry.custom(buildCanyonBillboardField(high ? 144 : 80, 84, 6419, courseBounds), {
      name: "plasma-sparks",
      material: material.custom(plasmaSparksSpec()),
      castShadow: false,
      receiveShadow: false
    }).runtime({ id: "plasma-sparks" }));
  }

  /* WP-23: deep cosmic dark-indigo #0b0d1c linear fog (near >= 90, far >= 340) on twilight; original keeps exact 3-effect stack */
  if (look.wake.enabled) b.add(effects.fog({ name: "haze", mode: "linear", color: look.fog.hex, near: look.fog.near, far: look.fog.far, maxOpacity: 0.28, affectsBackground: false }));
  /* HP-19: no deprecated `radius`; threshold at HDR white and intensity under the noise-risk line */
  b.add(effects.bloom({ name: "bloom", intensity: look.bloom.intensity, threshold: look.bloom.threshold }));
  /* IC-09: the twilight row adds the E-C split tone; the original row authors exactly today's three fields */
  const g = look.grade;
  const split = g.temperature !== 0 || g.tint !== 0 || g.shadows !== 1 || g.highlights !== 1;
  b.add(effects.colorGrade({ name: "grade", exposure: g.exposure, contrast: g.contrast, saturation: g.saturation, ...(g.vibrance !== undefined ? { vibrance: g.vibrance } : {}), ...(split ? { temperature: g.temperature, tint: g.tint, shadows: [...(typeof g.shadows === "number" ? [g.shadows, g.shadows, g.shadows] : g.shadows)] as [number, number, number], highlights: [...(typeof g.highlights === "number" ? [g.highlights, g.highlights, g.highlights] : g.highlights)] as [number, number, number] } : {}) }));
  /* IC-08 / IC-07: the twilight post stack; Low drops AO, SSR, contact shadows, motion blur, god rays, grain and CA (lowTier); original mounts none */
  if (look.post.vignette !== null) b.add(effects.vignette({ name: "vignette", intensity: look.post.vignette }));
  else b.add(effects.vignette({ name: "vignette" }));
  /* 6.1.4 balanced GTAO (<= 1.15) so rotor ducts, gate feet and canyon creases ground cleanly without crushing alloy details */
  if (look.post.ao) b.add(effects.ambientOcclusion({ name: "gtao", intensity: 1.1, radius: 1.35, multiBounce: true }));
  /* Crisp grounded contact shadows under the hovering reactor craft */
  if (look.post.contactShadows) b.add(effects.contactShadows({ length: 0.65, thickness: 0.1, steps: 16, intensity: 1 }));
  if (look.post.ssr !== null && look.post.ssr !== undefined) b.add(effects.screenSpaceReflections({ name: "ssr", intensity: look.post.ssr, maxDistance: 72, roughness: 0.28, thickness: 0.32 }));
  // No motion blur node: 6.4.2 never drew it here, and its velocity pass draws every moving object a second time.
  if (look.post.chromaticAberration !== null) b.add(effects.chromaticAberration({ name: "chromatic aberration", intensity: look.post.chromaticAberration }));
  if (look.post.grain !== null) b.add(effects.filmGrain({ name: "film grain", intensity: look.post.grain }));
  if (look.post.godRays !== null) b.add(effects.godRays({ name: "god rays", source: "sun", intensity: look.post.godRays, decay: 0.95, samples: 48, color: "#ffb88c" }));

  /* IC-07 sun lens flare, kept on the shader sun's direction from the eye each frame (twilight High only; frustum occlusion) */
  if (look.post.lensFlare !== null) {
    b.add(lights.lensFlare({ name: "sun-flare", position: [...SUN_FLARE_OFFSET], intensity: look.post.lensFlare, edgeFade: 0.25, runtime: { id: "sun-flare" }, elements: [
      { size: 380, distance: 0, color: "#ffb07a" }, { size: 60, distance: 0.45, color: "#ff5ab4" }, { size: 90, distance: 0.7, color: "#9f8cff" }, { size: 40, distance: 1, color: "#40e0ff" }
    ] }));
  }

  /* wreckage of targets and barrels: falls onto the road and lies there (twilight look; nothing on Low) */
  let mounted: AuraApp["nodes"] | undefined;
  const calm = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const wreckage = createWreckage(track, look.wake.enabled && high ? detectSplashTier(calm) : "minimal", () => mounted);
  b.addMany([...wreckage.nodes]);

  return { scene: b, track, look, bind: (app) => { mounted = app.nodes; return bindRuntime(app, track, POINTS, look, quads, tier1Batches, deferTwilightEnv, v64Pack, wreckage); } };
}

/** IC-07: the flare source sits this far along the shader sun from the eye (inside the 4200 m far plane) */
const SUN_FLARE_DISTANCE = 2000;
const SUN_FLARE_OFFSET = ((): [number, number, number] => {
  const l = Math.hypot(SHADER_SUN_DIR[0], SHADER_SUN_DIR[1], SHADER_SUN_DIR[2]);
  return [SHADER_SUN_DIR[0] / l * SUN_FLARE_DISTANCE, SHADER_SUN_DIR[1] / l * SUN_FLARE_DISTANCE, SHADER_SUN_DIR[2] / l * SUN_FLARE_DISTANCE];
})();

/** linear rgb to an sRGB hex string (for `setLight`) */
function rgbHex(c: readonly [number, number, number]): string {
  const enc = (v: number): number => Math.round(255 * Math.max(0, Math.min(1, v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055)));
  return `#${((1 << 24) | (enc(c[0]) << 16) | (enc(c[1]) << 8) | enc(c[2])).toString(16).slice(1)}`;
}

function bindRuntime(
  app: AuraApp,
  track: Track,
  points: number,
  row: HeatsinkLookRow,
  quads = false,
  tier1Batches: readonly (readonly unknown[])[] = [],
  deferTwilightEnv = false,
  v64Pack?: HeatsinkV64Pack,
  wreckage?: Wreckage
): WorldRuntime {
  const twilight = row.wake.enabled;
  if (twilight) { try { if (app.effects) registerHeatsinkVfx(app as { effects: NonNullable<AuraApp["effects"]> }); } catch { /* effects runtime unavailable: the game's own points still burst */ } }
  const wake = twilight ? createIonWake(row) : null;
  const spores = row.dressing.spores > 0 ? createSporeField(row.dressing.spores) : null;
  const fogNow: [number, number, number] = [...row.fog.color];
  let fogReady = false;
  const glowNow: [number, number, number] = [0.376, 0.957, 1];
  const fogValue = [0, 0, 0];
  /* IC-02 glow pools: the 4 emitters nearest the drone, written into every lit() node's poolPos / poolCol */
  const emitters = row.glow.pools > 0 ? glowEmitters(track) : [];
  const pools = createPoolUniforms();
  let poolSlot0 = -2;
  let droneGlowHot = -1;
  const engineBurst = (kind: string, x: number, y: number, z: number, scale = 1): void => {
    if (!twilight) return;
    try { app.effects?.burst(kind, [x, y, z], { camera: false, scale: scale * vfxScale(motion.reduced) }); } catch { /* runtime effects off */ }
  };
  const cam = app.camera;
  if (!cam) throw new Error("heatsink-port: the app exposes no camera controller");
  const cameraController: NonNullable<typeof cam> = cam;
  const chase = cameras.chase({ lag: { fov: 7.5 } });
  const shake = createCameraShake({ maxOffset: 0.45, maxRoll: 0.016 });
  const impactRig = createImpactRig({ reducedMotion: false });
  const craftArticulation: CraftArticulationState = { rotorAngle: 0, flapPitch: 0, flapRoll: 0 };
  /* parts of the craft placed before the camera of the frame is known: their node and place, to be moved by craftOffset */
  const craftParts: { node: ReturnType<typeof node> | null; x: number; y: number; z: number }[] = [];
  let craftPlaced = 0;
  const craftOffset = [0, 0, 0], camShake = [0, 0, 0];
  const placeCraft = (h: ReturnType<typeof node>, x: number, y: number, z: number): void => {
    h.setPosition(x, y, z);
    const part = craftParts[craftPlaced++] ??= { node: null, x: 0, y: 0, z: 0 };
    part.node = h; part.x = x; part.y = y; part.z = z;
  };
  /* shared spin of the strike targets' duct fans (per-target phase offsets in the update) */
  let targetFanAngle = 0;
  let prevCrashes = 0;
  let railGrazeCooldown = 0;
  let grazes = 0;
  let camHoverGap: number = CFG.vehicle.hover;
  let camDist: number = FRAMING.dist;
  let camLookSlope = 0;
  let ionTravel = 0;
  let plumePhase = 0;
  const plumeGeo = [new Float32Array(12), new Float32Array(12)] as const;
  const plumeTintHot = [1.0, 0.62, 0.22];
  const plumeTintCool = [0.28, 0.92, 1.0];
  const plumeTintNow = [0.28, 0.92, 1.0];
  const sparkGeo = Array.from({ length: SPARK_CARDS }, () => new Float32Array(12));
  const sparkAge = new Float32Array(SPARK_CARDS).fill(1);
  const sparkPos = new Float32Array(SPARK_CARDS * 3);
  const sparkVel = new Float32Array(SPARK_CARDS * 3);
  const sparkRadius = new Float32Array(SPARK_CARDS).fill(1.6);
  const sparkTint = Array.from({ length: SPARK_CARDS }, () => [1.0, 0.74, 0.28]);
  let sparkHead = 0;

  function spawnSparkCard(x: number, y: number, z: number, vx: number, vy: number, vz: number, radius: number, r: number, g: number, bl: number): void {
    if (!twilight) return;
    const idx = sparkHead++ % SPARK_CARDS;
    sparkAge[idx] = 0;
    sparkPos[idx * 3] = x; sparkPos[idx * 3 + 1] = y; sparkPos[idx * 3 + 2] = z;
    sparkVel[idx * 3] = vx; sparkVel[idx * 3 + 1] = vy; sparkVel[idx * 3 + 2] = vz;
    sparkRadius[idx] = radius * vfxScale(motion.reduced);
    const t = sparkTint[idx]!;
    t[0] = r; t[1] = g; t[2] = bl;
  }

  function writeBillboardQuad(out: Float32Array, cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, ux: number, uy: number, uz: number, halfW: number, halfH: number): void {
    const rwx = rx * halfW, rwy = ry * halfW, rwz = rz * halfW;
    const uhx = ux * halfH, uhy = uy * halfH, uhz = uz * halfH;
    out[0] = cx - rwx - uhx; out[1] = cy - rwy - uhy; out[2] = cz - rwz - uhz;
    out[3] = cx + rwx - uhx; out[4] = cy + rwy - uhy; out[5] = cz + rwz - uhz;
    out[6] = cx + rwx + uhx; out[7] = cy + rwy + uhy; out[8] = cz + rwz + uhz;
    out[9] = cx - rwx + uhx; out[10] = cy - rwy + uhy; out[11] = cz - rwz + uhz;
  }
  const handles = new Map<string, ReturnType<AuraApp["nodes"]["require"]>>();
  const node = (id: string) => {
    let h = handles.get(id);
    if (!h) handles.set(id, h = app.nodes.require(id));
    return h;
  };
  const optNode = (id: string) => {
    let h = handles.get(id);
    if (!h) {
      const found = app.nodes.get?.(id);
      if (found) handles.set(id, (h = found));
    }
    return h;
  };
  let tier1Started = false;
  let tier1Disposed = false;
  app.onRenderTermination?.(({ state }) => {
    if (state === "disposed") {
      tier1Disposed = true;
      v64Pack?.dispose();
      wreckage?.dispose();
    }
  });
  const startTier1Streaming = (): void => {
    if (tier1Started) return;
    tier1Started = true;
    const addNode = app.nodes.add?.bind(app.nodes);
    if (!addNode || tier1Batches.length === 0) {
      v64Pack?.activateTier1(app);
      return;
    }
    void (async () => {
      const yieldBatch = () => new Promise<void>((resolve) => {
        let done = false;
        const finish = () => { if (!done) { done = true; resolve(); } };
        const t = setTimeout(finish, 120);
        if (typeof requestAnimationFrame === "function") {
          requestAnimationFrame(() => setTimeout(() => { clearTimeout(t); finish(); }, 40));
        } else {
          clearTimeout(t);
          setTimeout(finish, 40);
        }
      });
      await yieldBatch();
      for (let bi = 0; bi < tier1Batches.length; bi++) {
        if (tier1Disposed) return;
        for (const n of tier1Batches[bi]!) {
          if (tier1Disposed) return;
          try { addNode(n as never); } catch { /* node optional */ }
        }
        if (bi + 1 < tier1Batches.length) await yieldBatch();
      }
      if (!tier1Disposed) {
        v64Pack?.activateTier1(app);
      }
      if (!tier1Disposed && deferTwilightEnv && row.environment.kind === "hdri") {
        await yieldBatch();
        if (!tier1Disposed) {
          try {
            app.lighting?.setEnvironment?.(TWILIGHT_HDRI_ASSET, {
              intensity: row.environment.intensity,
              rotationDeg: row.environment.rotationDeg,
              background: false,
              crossfadeSeconds: 0.4
            });
          } catch { /* optional */ }
        }
      }
    })();
  };
  /* the exhaust / spore handles: point arrays, written to the quad corners when the sprites are quads */
  const spriteUpdaters = new Map<string, ReturnType<typeof quadUpdater>>();
  const spriteNode = (id: string) => {
    if (!quads) return node(id);
    let u = spriteUpdaters.get(id);
    if (!u) spriteUpdaters.set(id, u = quadUpdater(node(id), { position: 3, tint: 3, size: 1, fade: 1 }));
    return u;
  };
  const gatePulse = track.checkpoints.map(() => 0);
  const targetFlash = new Array<number>(STRIKE.perLap).fill(0);
  const boltGeo = new Float32Array(BOLTS * 12);
  let opsSeen = 0;
  const padPulse = track.boostPads.map(() => 0);
  let seen = 0;
  const pos = new Float32Array(points * 3);
  const size = new Float32Array(points);
  const fade = new Float32Array(points);
  const tint = new Float32Array(points * 3);
  const age = new Float32Array(points).fill(1);
  const scale = new Float32Array(points).fill(1);
  const vel = new Float32Array(points * 3);
  let head = 0;
  let budget = 0;
  const rng = seededRandom(4242);
  const sPos = new Float32Array(STREAKS * 3);
  const sLen = new Float32Array(STREAKS);
  const sGeo = new Float32Array(STREAKS * 12);
  let streaksReady = false;
  /* chase-camera heading (x, z); rigReady false means snap on the next update */
  const rig = [0, 0];
  let rigReady = false;
  const frame: Partial<Frame> = {};
  const scratchFrame: Partial<Frame> = {};
  const scratchWorld = { x: 0, y: 0, z: 0 };
  const eye = [0, 0, 0] as [number, number, number];
  const look = [0, 0, 0] as [number, number, number];
  const chaseIn = { wantEye: eye, wantLook: look, fovTarget: 0 };
  const blobGeo = new Float32Array(12);
  const contactVec: [number, number, number, number] = [0, -1e4, 0, 0];
  const contactDir: [number, number, number] = [0, 0, 1];
  let motion: MotionSettings = { reduced: false };
  let rollNow = 0;
  let finishedFor = 0;
  let vigEnv = 0;
  let heatShown = row.wake.enabled ? -1 : 0; // twilight applies ION_IDLE on the first frame; original keeps the 4.6.2 start
  let chaseShown = -1;
  let vigShown = -1;

  function burst(x: number, y: number, z: number, count: number, r: number, g: number, bl: number, speed: number): void {
    for (let i = 0; i < count; i++) {
      const k = head++ % points;
      const a = rng() * Math.PI * 2, e = (rng() - 0.3) * 1.4;
      const sp = speed * (0.35 + rng() * 0.65);
      pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z;
      vel[k * 3] = Math.cos(a) * Math.cos(e) * sp; vel[k * 3 + 1] = Math.sin(e) * sp; vel[k * 3 + 2] = Math.sin(a) * Math.cos(e) * sp;
      tint[k * 3] = r; tint[k * 3 + 1] = g; tint[k * 3 + 2] = bl;
      age[k] = 0;
      scale[k] = 2.4;
    }
  }

  /*
   * GU47 phase 3: before the first sim step the drone's visual position is still (0, 0, 0) (`Vehicle.updateVisual` runs
   * only inside `race.frame`), so the menu backdrop drew the drone and the chase camera at the world origin, under a
   * gantry arch beside a centre dash, not on the grid. The twilight look draws the menu from the grid slot instead; a
   * read-only view, the sim's own player is untouched (PRD D8). `?look=original` keeps the 4.6.2 menu frame.
   */
  const menuView = { player: null as Race["player"] | null, position: { x: 0, y: 0, z: 0 } };
  function menuPlayer(race: Race): Race["player"] {
    const p = race.player;
    if (!twilight || race.frames > 0) return p;
    const g = track.frame(p.s, scratchFrame);
    menuView.position.x = g.x + g.rx * p.x; menuView.position.y = p.yW; menuView.position.z = g.z + g.rz * p.x;
    if (!menuView.player || Object.getPrototypeOf(menuView.player) !== p) menuView.player = Object.create(p, { position: { value: menuView.position } }) as Race["player"];
    return menuView.player;
  }

  const rotationOf = (e: readonly [number, number, number]) => multiplyMat3(multiplyMat3(axisRotation("z", e[2]), axisRotation("y", e[1])), axisRotation("x", e[0]));

  function update(race: Race, hud: HudValues, dt: number, time: number, aspect: number): void {
    const p = menuPlayer(race);
    const fr = track.frame(p.s, frame);
    /* drone */
    const euler = droneEuler(fr, p.theta, p.pitch, p.lean);
    const R = rotationOf(euler);
    const heatGlow = Math.min(1, p.heat);
    craftPlaced = 0;
    for (const part of DRONE_PARTS) {
      const h = node(part.id);
      h.setVisible(!p.crashed);
      if (p.crashed) continue;
      const [ox, oy, oz] = part.offset;
      placeCraft(
        h,
        p.position.x + R[0] * ox + R[1] * oy + R[2] * oz,
        p.position.y + R[3] * ox + R[4] * oy + R[5] * oz,
        p.position.z + R[6] * ox + R[7] * oy + R[8] * oz
      );
      const yawNow = (part.yaw ?? 0) + (part.spin ?? 0) * time;
      const local = yawNow || part.rollZ ? multiplyMat3(axisRotation("y", yawNow), axisRotation("z", part.rollZ ?? 0)) : null;
      const e = local ? matrixToEulerZYX(multiplyMat3(R, local)) : euler;
      h.setRotation(e[0], e[1], e[2]);
      if (part.model) {
        /* IC-12: heat glows on the hull in 8 steps (one setEmissive per step change, so no per-frame material churn) */
        const step = heatStep(row, heatGlow);
        if (step !== heatShown) {
          heatShown = step;
          const [hex, k] = step === 0 && row.wake.enabled ? ION_IDLE : HEAT_STEPS[step]!;
          try {
            if (typeof h.setEmissive === "function") h.setEmissive(hex, k);
            else (h as { materials?: { setEmissive(t: string, c: string, i: number): void } }).materials?.setEmissive("*", hex, k);
          } catch { /* materials runtime off */ }
        }
        continue;
      }
      if (part.procedural) continue;
      h.setUniform?.("heat", heatGlow);
      h.setUniform?.("flash", p.invuln > 0 ? 0.5 + 0.5 * Math.sin(time * 12) : 0); // under 2 a second (WCAG 2.3.1; it was 5)
    }

    const speed01 = Math.min(1, p.v / CFG.vehicle.maxSpeed);
    const abEnv = p.abEnv ?? (p.abActive ? 1 : 0);
    const rjEnv = p.rjEnv ?? (p.rjActive ? 1 : 0);
    const burstEnv = p.burstEnv ?? (p.burstT > 0 ? 1 : 0);
    const boostEnv = Math.min(1, abEnv + rjEnv * 0.85 + burstEnv * 0.7);
    if (twilight) {
      const art = stepCraftArticulation(
        craftArticulation,
        dt,
        speed01,
        boostEnv,
        Math.abs(p.steerVal) > 0.45,
        p.steerVal
      );
      for (let i = 0; i < 2; i++) {
        const fh = IDOL_CRAFT ? null : node(`drone-flap-${i}`);
        fh?.setVisible(!p.crashed);
        if (fh && !p.crashed) {
          const [ox, oy, oz] = FLAP_OFFSETS[i]!;
          placeCraft(fh, p.position.x + R[0] * ox + R[1] * oy + R[2] * oz, p.position.y + R[3] * ox + R[4] * oy + R[5] * oz, p.position.z + R[6] * ox + R[7] * oy + R[8] * oz);
          const pitch = art.flapPitch + (i === 0 ? -art.flapRoll : art.flapRoll);
          const bank = (i === 0 ? -0.14 : 0.14) - p.steerVal * 0.16;
          const fe = matrixToEulerZYX(multiplyMat3(R, multiplyMat3(axisRotation("z", pitch), axisRotation("x", bank))));
          fh.setRotation(fe[0], fe[1], fe[2]);
        }
        const nh = IDOL_CRAFT ? null : node(`drone-nozzle-${i}`);
        nh?.setVisible(!p.crashed);
        if (nh && !p.crashed) {
          const [nx, ny, nz] = NOZZLE_OFFSETS[i]!;
          placeCraft(nh, p.position.x + R[0] * nx + R[1] * ny + R[2] * nz, p.position.y + R[3] * nx + R[4] * ny + R[5] * nz, p.position.z + R[6] * nx + R[7] * ny + R[8] * nz);
          const ne = matrixToEulerZYX(multiplyMat3(R, axisRotation("z", Math.PI / 2)));
          nh.setRotation(ne[0], ne[1], ne[2]);
          nh.setScale(art.nozzleScale);
        }
      }
      for (let i = 0; i < 4; i++) {
        const rh = node(`drone-rotor-${i}`);
        rh.setVisible(!p.crashed);
        if (!p.crashed) {
          const [rx0, ry0, rz0] = ROTOR_OFFSETS[i]!;
          placeCraft(rh, p.position.x + R[0] * rx0 + R[1] * ry0 + R[2] * rz0, p.position.y + R[3] * rx0 + R[4] * ry0 + R[5] * rz0, p.position.z + R[6] * rx0 + R[7] * ry0 + R[8] * rz0);
          const re = matrixToEulerZYX(multiplyMat3(R, axisRotation("y", craftArticulation.rotorAngle * ROTOR_DIRS[i]! + i * 0.785)));
          rh.setRotation(re[0], re[1], re[2]);
          rh.setScale(ROTOR_SCALE);
        }
      }
      if (p.crashes > prevCrashes) {
        if (!motion.reduced) impactRig.trigger({ trauma: 0.85, fovKickDeg: -3.2 });
        spawnSparkCard(p.position.x, p.position.y + 0.4, p.position.z, 0, 2.6, 0, 3.6, 1.0, 0.48, 0.16);
      }
      prevCrashes = p.crashes;
      /* Only emit rail sparks & micro-trauma on actual wall/divider scrape, never during clean outer-lane driving */
      if (!p.crashed && p.v > 25 && p.scrape > 0.05) {
        railGrazeCooldown -= dt;
        if (railGrazeCooldown <= 0) {
          railGrazeCooldown = 0.16;
          const side = p.x >= 0 ? 1 : -1;
          // one flare in three: at every graze they flashed 6 times a second (WCAG 2.3.1)
          if (grazes++ % 3 === 0) spawnSparkCard(p.position.x + fr.rx * side * 1.45, p.position.y + 0.12, p.position.z + fr.rz * side * 1.45, -fr.tx * p.v * 0.18, 2.2, -fr.tz * p.v * 0.18, 1.75, 1.0, 0.78, 0.32);
          if (!motion.reduced) impactRig.trigger({ trauma: 0.05, fovKickDeg: 0 });
        }
      } else {
        railGrazeCooldown = 0;
      }
    }

    /* camera: phase-locked to interpolated `(p.s, p.x)` & C1 road elevation, decoupled from visual hover bob */
    const impact = impactRig.step(dt);
    const hd = Math.cos(p.theta), hs = Math.sin(p.theta);
    const dirX = fr.tx * hd + fr.rx * hs, dirZ = fr.tz * hd + fr.rz * hs;
    const roadY = track.smoothGroundY(p.s, p.x);
    const rawGap = Math.max(0.35, p.yW - roadY);
    const wantDist = FRAMING.dist + 0.42 * speed01 * speed01 + 0.34 * boostEnv;
    const slopeTarget = track.smoothSlope(p.s) * Math.min(1, p.v / 25);
    if (!rigReady) {
      rig[0] = dirX; rig[1] = dirZ;
      camHoverGap = rawGap;
      camDist = wantDist;
      camLookSlope = slopeTarget;
      rigReady = true;
    } else {
      const k = 1 - Math.exp(-dt * 7);
      rig[0] = rig[0]! + (dirX - rig[0]!) * k;
      rig[1] = rig[1]! + (dirZ - rig[1]!) * k;
      camHoverGap += (rawGap - camHoverGap) * (1 - Math.exp(-dt * 10));
      camDist += (wantDist - camDist) * (1 - Math.exp(-dt * 6.5));
      camLookSlope += (slopeTarget - camLookSlope) * (1 - Math.exp(-dt * 8));
    }
    const rl = Math.hypot(rig[0]!, rig[1]!) || 1;
    const fx = rig[0]! / rl, fz = rig[1]! / rl;
    const c = CFG.camera;
    const anchorY = roadY + camHoverGap;
    eye[0] = p.position.x - fx * camDist; eye[1] = anchorY + FRAMING.height; eye[2] = p.position.z - fz * camDist;
    look[0] = p.position.x + fx * c.lookAhead; look[1] = anchorY + 0.8 + camLookSlope * c.lookAhead * 0.35; look[2] = p.position.z + fz * c.lookAhead;
    const kick = (c.fovMax - c.fovBase) * speed01 * speed01 + c.fovRamjet * 0.35 * rjEnv + afterburnerKick(row, abEnv) + 2.4 * burstEnv + (twilight && !motion.reduced ? impact.fovDeltaDeg : 0);
    const fovBase = Math.max(c.fovBase - 4, c.fovBase + (motion.reduced ? Math.min(REDUCED_FOV_KICK, kick) : kick));
    chaseIn.fovTarget = Math.min(c.fovMax + 4, aspect < 0.85 ? fovBase + 8 : fovBase);
    const pose = chase.step(chaseIn, dt);
    const sh = shake.update(dt);
    const shx = motion.reduced ? 0 : sh.x + (twilight ? impact.shakeOffset[0] : 0);
    const shy = motion.reduced ? 0 : sh.y + (twilight ? impact.shakeOffset[1] : 0);
    /* IC-22 bank roll: the up vector tilts about the heading with the steer (±6 deg cap); none on reduced motion or ?look=original */
    const roll = motion.reduced ? 0 : bankRoll(row, p.steerVal, speed01) + (twilight ? impact.shakeRoll : 0);
    rollNow += (roll - rollNow) * (1 - Math.exp(-dt * 5));
    const up: [number, number, number] = [-fz * Math.sin(rollNow), Math.cos(rollNow), fx * Math.sin(rollNow)];
    /* IC-22 countdown sweep into the chase pose and the finish orbit (twilight, full motion, not manual) */
    finishedFor = race.state === "finished" ? finishedFor + dt : 0;
    const dEye: [number, number, number] = [0, 0, 0], dLook: [number, number, number] = [0, 0, 0];
    /* GU47 phase 2: before the countdown ticks (the menu) the camera holds the chase pose; the sweep runs once the countdown starts */
    const directorState = race.state === "countdown" && race.countdown >= SWEEP.seconds ? "menu" : race.state;
    directCamera(row, !motion.reduced && motion.cinematic !== false, { state: directorState, countdown: race.countdown, finishedFor, target: [p.position.x, anchorY, p.position.z], eye: pose.eye, look: pose.look }, dEye, dLook);
    const camEyeFinal: [number, number, number] = [dEye[0] + fz * shx, dEye[1] + shy, dEye[2] - fx * shx];
    camShake[0] = fz * shx; camShake[1] = shy; camShake[2] = -fx * shx;
    steadyCraft(craftOffset, aspect, camShake, dEye, dLook, p.position);
    const [steadyX, steadyY, steadyZ] = craftOffset as [number, number, number];
    if (steadyX !== 0 || steadyY !== 0 || steadyZ !== 0) for (let i = 0; i < craftPlaced; i++) { const part = craftParts[i]!; part.node!.setPosition(part.x + steadyX, part.y + steadyY, part.z + steadyZ); }
    lastCamPose.eye[0] = camEyeFinal[0]; lastCamPose.eye[1] = camEyeFinal[1]; lastCamPose.eye[2] = camEyeFinal[2];
    lastCamPose.look[0] = dLook[0]; lastCamPose.look[1] = dLook[1]; lastCamPose.look[2] = dLook[2];
    lastCamPose.up[0] = up[0]; lastCamPose.up[1] = up[1]; lastCamPose.up[2] = up[2];
    lastCamPose.fovDeg = pose.fov;
    lastCamPose.aspect = aspect;
    /* fresh arrays here on purpose: the controller keeps the override object by reference */
    cameraController.setPose({ position: camEyeFinal, target: dLook, up, fov: pose.fov }, { cut: false });
    node("sky").setPosition(dEye[0], dEye[1], dEye[2]);
    app.nodes.get("craterline-nebula")?.setPosition(dEye[0], dEye[1], dEye[2]);
    if (row.post.lensFlare !== null) node("sun-flare").setPosition(dEye[0] + SUN_FLARE_OFFSET[0], dEye[1] + SUN_FLARE_OFFSET[1], dEye[2] + SUN_FLARE_OFFSET[2]);

    /* speed streaks radiate from the vanishing point: world-fixed lines along the heading, respawned ahead once passed */
    {
      let fdx = look[0] - eye[0], fdy = look[1] - eye[1], fdz = look[2] - eye[2];
      const fl = Math.hypot(fdx, fdy, fdz) || 1;
      fdx /= fl; fdy /= fl; fdz /= fl;
      let rx = fdz, rz = -fdx;
      const rlen = Math.hypot(rx, rz) || 1;
      rx /= rlen; rz /= rlen;
      // camera up = right x forward
      const upx = 0 * fdz - rz * fdy, upy = rz * fdx - rx * fdz, upz = rx * fdy - 0 * fdx;
      for (let k = 0; k < STREAKS; k++) {
        const dx = sPos[k * 3]! - eye[0], dy = sPos[k * 3 + 1]! - eye[1], dz = sPos[k * 3 + 2]! - eye[2];
        if (!streaksReady || dx * fdx + dy * fdy + dz * fdz < 4) {
          // Keep streaks outside the central reticle cone (min radius 5.4 m) so aim clarity stays unobstructed.
          const depth = 28 + rng() * 80, ang = rng() * Math.PI * 2, rad = 5.4 + Math.pow(rng(), 0.7) * 14;
          sPos[k * 3] = eye[0] + fdx * depth + (rx * Math.cos(ang) + upx * Math.sin(ang) * 0.8) * rad;
          sPos[k * 3 + 1] = eye[1] + fdy * depth + (upy * Math.sin(ang) * 0.8) * rad;
          sPos[k * 3 + 2] = eye[2] + fdz * depth + (rz * Math.cos(ang) + upz * Math.sin(ang) * 0.8) * rad;
          sLen[k] = 10 + rng() * 20;
        }
        const px = sPos[k * 3]!, py = sPos[k * 3 + 1]!, pz = sPos[k * 3 + 2]!;
        const vx = px - eye[0], vy = py - eye[1], vz = pz - eye[2];
        // width axis: perpendicular to both the streak direction and the view ray, so the quad always faces the camera
        let wx = fdy * vz - fdz * vy, wy = fdz * vx - fdx * vz, wz = fdx * vy - fdy * vx;
        const wl = Math.hypot(wx, wy, wz) || 1;
        const depthNow = Math.max(4, vx * fdx + vy * fdy + vz * fdz);
        const half = (0.0024 * depthNow + 0.05) / wl;
        wx *= half; wy *= half; wz *= half;
        const ex = px + fdx * sLen[k]!, ey = py + fdy * sLen[k]!, ez = pz + fdz * sLen[k]!;
        const o = k * 12;
        sGeo[o] = px - wx; sGeo[o + 1] = py - wy; sGeo[o + 2] = pz - wz;
        sGeo[o + 3] = px + wx; sGeo[o + 4] = py + wy; sGeo[o + 5] = pz + wz;
        sGeo[o + 6] = ex + wx; sGeo[o + 7] = ey + wy; sGeo[o + 8] = ez + wz;
        sGeo[o + 9] = ex - wx; sGeo[o + 10] = ey - wy; sGeo[o + 11] = ez - wz;
      }
      streaksReady = true;
      const sn = node("streaks");
      sn.updateAttribute?.("position", { array: sGeo, offset: 0 });
      sn.setUniform?.("streakAlpha", (0.1 + 0.65 * Math.min(1, Math.max(0, (p.v - 34) / 84))) * (motion.reduced ? 0.5 : 1));
    }

    /* checkpoint, pad pulses from the sim's events */
    for (; seen < race.events.length; seen++) {
      const e = race.events[seen]!;
      if (e.type === "checkpoint") {
        const i = track.checkpoints.indexOf(e.detail as number);
        if (i >= 0) gatePulse[i] = 1;
        engineBurst(HEATSINK_VFX.checkpoint, p.position.x, p.position.y + 1, p.position.z);
      }
      if (e.type === "boostPad") {
        const i = track.boostPads.findIndex((q) => q.s === e.detail);
        if (i >= 0) padPulse[i] = 1;
        engineBurst(HEATSINK_VFX.boost, p.position.x, p.position.y, p.position.z);
        if (twilight && !motion.reduced) impactRig.trigger({ trauma: 0.05, fovKickDeg: 0 });
        spawnSparkCard(p.position.x, p.position.y + 0.2, p.position.z, -fx * 6, 1.8, -fz * 6, 2.5, 0.35, 0.95, 1.0);
      }
    }
    if (seen > race.events.length) seen = race.events.length;
    for (let i = 0; i < gatePulse.length; i++) { gatePulse[i] = Math.max(0, gatePulse[i]! - dt * 0.8); node(`gate-veil-${i}`).setUniform?.("veilPulse", gatePulse[i]!); }
    for (let i = 0; i < padPulse.length; i++) { padPulse[i] = Math.max(0, padPulse[i]! - dt * 1.2); node(`pad-${i}`).setUniform?.("veilPulse", padPulse[i]!); }

    /* pickups and barrels (positions written into one scratch object: no per-frame allocation, HP-18) */
    for (let i = 0; i < race.pickups.length; i++) {
      const pk = race.pickups[i]!;
      const h = optNode(`pickup-${i}`);
      if (!h) continue;
      h.setVisible(pk.respawn <= 0);
      if (pk.respawn > 0) continue;
      const w = track.toWorld(pk.s, pk.x, track.frame(pk.s, scratchFrame).y + 1.6 + Math.sin(time * 2 + i) * 0.25, scratchWorld);
      h.setPosition(w.x, w.y, w.z);
      h.setRotation(0, time * 1.6 + i, 0);
      /* IC-21 pickup pulse (twilight, full motion) */
      if (row.dressing.archChase && !motion.reduced) h.setScale(1 + 0.08 * Math.sin(time * 4 + i));
    }
    for (let i = 0; i < race.barrels.length; i++) {
      const bar = race.barrels[i]!;
      const h = optNode(`barrel-${i}`);
      const hr = node(`barrel-ring-${i}`);
      h?.setVisible(bar.alive);
      hr.setVisible(bar.alive);
      if (!bar.alive) continue;
      const w = track.toWorld(bar.s, bar.x, bar.y + 1.1, scratchWorld);
      h?.setPosition(w.x, w.y, w.z);
      hr.setPosition(w.x, w.y + 0.45 + Math.sin(time * 3.2 + i) * 0.14, w.z);
      hr.setRotation(Math.PI / 2 + Math.sin(time * 1.8 + i) * 0.18, time * 2.4 + i, 0);
    }

    /* contact shadow: original look uses drone-blob; twilight uses smooth road shader contact + effects.contactShadows */
    {
      const blob = node("drone-blob");
      const ground = roadY;
      const gap = Math.max(0, p.position.y - ground);
      const showBlob = !twilight && !p.crashed && gap < 40;
      blob.setVisible(showBlob);
      if (showBlob) {
        const half = 2.1 + gap * 0.12;
        const fade = Math.max(0, Math.min(1, 1 - (gap - CFG.vehicle.hover) / 14));
        const sx = fr.tx, sz = fr.tz, rx = fr.rx, rz = fr.rz;
        let o = 0;
        for (const [a, l] of BLOB_CORNERS) {
          const lat = p.x + l * half;
          const cx = p.position.x + sx * a * half * 1.3 + rx * l * half;
          const cz = p.position.z + sz * a * half * 1.3 + rz * l * half;
          blobGeo[o++] = cx; blobGeo[o++] = track.smoothGroundY(p.s, lat) + 0.12; blobGeo[o++] = cz;
        }
        blob.updateAttribute?.("position", { array: blobGeo, offset: 0 });
        blob.setUniform?.("blobAlpha", row.shade.blob * (0.25 + 0.75 * fade));
      }
    }

    /* strike targets, bolt tracers, hit flashes and bursts */
    {
      const ops = race.ops;
      targetFanAngle = (targetFanAngle + rotorStep(TARGET_FAN_RPM, dt)) % (Math.PI * 200);
      if (opsSeen > ops.events.length) opsSeen = 0;
      const dropWreck = (kind: "sentry" | "heavy" | "barrel", at: { x: number; y: number; z: number }, s: number): void => {
        if (!motion.reduced) wreckage?.wreck(kind, at, s, [dirX, dirZ], p.v);
      };
      const dropTarget = (id: unknown, at: { x: number; y: number; z: number }): void => {
        const t = ops.targets.find((q) => q.id === id);
        if (t) dropWreck(t.kind, at, t.s);
      };
      for (; opsSeen < ops.events.length; opsSeen++) {
        const ev = ops.events[opsSeen]!;
        if (ev.type === "fire" && !p.crashed) {
          const mx = p.position.x + dirX * 3.2;
          const my = p.position.y + 0.16;
          const mz = p.position.z + dirZ * 3.2;
          burst(mx, my, mz, 6, 0.42, 0.97, 1.0, 14);
          spawnSparkCard(mx, my, mz, dirX * p.v * 0.45, 0.5, dirZ * p.v * 0.45, 2.15, 0.42, 0.98, 1.0);
          continue;
        }
        if (!ev.world) continue;
        if (ev.type === "hit") {
          targetFlash[ev.detail as number] = 1;
          burst(ev.world.x, ev.world.y, ev.world.z, 8, 1, 0.92, 0.42, 11);
          engineBurst(HEATSINK_VFX.hit, ev.world.x, ev.world.y, ev.world.z);
          spawnSparkCard(ev.world.x, ev.world.y, ev.world.z, 0, 1.6, 0, 2.2, 1.0, 0.88, 0.38);
        } else if (ev.type === "kill") {
          if (!motion.reduced) { shake.add(0.45); if (twilight) impactRig.trigger({ trauma: 0.42, fovKickDeg: 2.2 }); }
          burst(ev.world.x, ev.world.y, ev.world.z, 36, 1, 0.45, 0.12, 22);
          engineBurst(HEATSINK_VFX.kill, ev.world.x, ev.world.y, ev.world.z);
          spawnSparkCard(ev.world.x, ev.world.y, ev.world.z, 0, 2.5, 0, 3.2, 1.0, 0.56, 0.18);
          dropTarget(ev.detail, ev.world);
        } else if (ev.type === "ram") {
          /* the craft flew into a live target: it shatters around the craft (debris thrown forward with the drone) */
          if (!motion.reduced) { shake.add(0.7); if (twilight) impactRig.trigger({ trauma: 0.6, fovKickDeg: 3 }); }
          burst(ev.world.x, ev.world.y, ev.world.z, 84, 1, 0.5, 0.14, 30);
          engineBurst(HEATSINK_VFX.barrel, ev.world.x, ev.world.y, ev.world.z, 1.3);
          engineBurst(HEATSINK_VFX.kill, ev.world.x, ev.world.y, ev.world.z, 1.2);
          spawnSparkCard(ev.world.x, ev.world.y, ev.world.z, dirX * p.v * 0.35, 2.8, dirZ * p.v * 0.35, 4.8, 1.0, 0.58, 0.2);
          spawnSparkCard(ev.world.x, ev.world.y + 0.6, ev.world.z, dirX * p.v * 0.6, 4, dirZ * p.v * 0.6, 3.4, 1.0, 0.8, 0.4);
          dropTarget(ev.detail, ev.world);
        } else if (ev.type === "barrel") {
          if (!motion.reduced) { shake.add(0.8); if (twilight) impactRig.trigger({ trauma: 0.72, fovKickDeg: 3.6 }); }
          burst(ev.world.x, ev.world.y, ev.world.z, 60, 1, 0.6, 0.15, 30);
          engineBurst(HEATSINK_VFX.barrel, ev.world.x, ev.world.y, ev.world.z);
          spawnSparkCard(ev.world.x, ev.world.y, ev.world.z, 0, 3.2, 0, 4.4, 1.0, 0.64, 0.2);
          dropWreck("barrel", ev.world, race.barrels[ev.detail as number]?.s ?? p.s);
        }
      }
      for (const t of ops.targets) {
        const core = optNode(`target-${t.id}`), ring = node(`target-ring-${t.id}`), hp = node(`target-hp-${t.id}`);
        const ring2 = t.kind === "heavy" ? node(`target-ring2-${t.id}`) : null;
        core?.setVisible(t.alive);
        ring.setVisible(t.alive);
        ring2?.setVisible(t.alive);
        /* the health ring shows only once the target is damaged, shrinking with its hit points */
        const damaged = t.alive && t.hp < t.maxHp;
        hp.setVisible(damaged);
        targetFlash[t.id] = Math.max(0, (targetFlash[t.id] ?? 0) - dt * 4);
        if (!t.alive) continue;
        const bob = Math.sin(time * 1.7 + t.id) * 0.35;
        const flashAmt = targetFlash[t.id] ?? 0;
        core?.setPosition(t.world.x, t.world.y + bob, t.world.z);
        const modelCore = t.kind === "heavy" ? row.assets.heavyModel : row.assets.sentryModel;
        if (!modelCore) core?.setUniform?.("flash", flashAmt);
        if (t.kind === "heavy" && !modelCore) core?.setRotation(time * 0.7 + t.id, Math.PI / 4 + time * 0.5, Math.PI / 4);
        /* WP-36 sentry and heavy models: face back down the track toward the oncoming drone, with a slow scan sway */
        else if (modelCore) {
          const tf = track.frame(t.s, scratchFrame);
          core?.setRotation(0, Math.atan2(-tf.tx, -tf.tz) + Math.sin(time * 0.9 + t.id) * 0.35, 0);
          /* the wingtip duct fans spin (counter-rotating pair); only targets near the drone, the rest are fogged out */
          if (core && Math.abs(track.wrapDelta(t.s, p.s)) < TARGET_FAN_RANGE) {
            for (let j = 0; j < TARGET_FANS; j++) optNode(`target-${t.id}-fan-${j}`)?.setRotation(0, (j === 0 ? 1 : -1) * targetFanAngle + t.id * 0.6, 0);
          }
        }
        ring.setPosition(t.world.x, t.world.y + bob, t.world.z);
        ring.setRotation(Math.PI / 2 + Math.sin(time + t.id) * 0.32, time * 2.4 + t.id, 0);
        ring.setScale(1 + 0.18 * flashAmt);
        if (ring2) {
          ring2.setPosition(t.world.x, t.world.y + bob, t.world.z);
          ring2.setRotation(Math.sin(time * 0.8 + t.id) * 0.32, -time * 1.8 - t.id, Math.PI / 2);
          ring2.setScale(1 + 0.18 * flashAmt);
        }
        if (damaged) {
          hp.setPosition(t.world.x, t.world.y + bob + STRIKE.radius[t.kind] * 1.45, t.world.z);
          hp.setRotation(Math.PI / 2, 0, 0);
          hp.setScale(Math.max(0.15, t.hp / t.maxHp));
        }
      }
      for (let k = 0; k < BOLTS; k++) {
        const bolt = ops.bolts[k]!;
        const o = k * 12;
        if (!bolt.alive) { boltGeo.fill(0, o, o + 12); continue; }
        const vx = bolt.x - dEye[0], vy = bolt.y - dEye[1], vz = bolt.z - dEye[2];
        let wx = bolt.dy * vz - bolt.dz * vy, wy = bolt.dz * vx - bolt.dx * vz, wz = bolt.dx * vy - bolt.dy * vx;
        const wl = Math.hypot(wx, wy, wz) || 1;
        wx = (wx / wl) * BOLT_HALF_WIDTH; wy = (wy / wl) * BOLT_HALF_WIDTH; wz = (wz / wl) * BOLT_HALF_WIDTH;
        const ex = bolt.x + bolt.dx * BOLT_VISUAL_LENGTH, ey = bolt.y + bolt.dy * BOLT_VISUAL_LENGTH, ez = bolt.z + bolt.dz * BOLT_VISUAL_LENGTH;
        boltGeo[o] = bolt.x - wx; boltGeo[o + 1] = bolt.y - wy; boltGeo[o + 2] = bolt.z - wz;
        boltGeo[o + 3] = bolt.x + wx; boltGeo[o + 4] = bolt.y + wy; boltGeo[o + 5] = bolt.z + wz;
        boltGeo[o + 6] = ex + wx; boltGeo[o + 7] = ey + wy; boltGeo[o + 8] = ez + wz;
        boltGeo[o + 9] = ex - wx; boltGeo[o + 10] = ey - wy; boltGeo[o + 11] = ez - wz;
      }
      const bn = node("bolts");
      bn.updateAttribute?.("position", { array: boltGeo, offset: 0 });
      bn.setUniform?.("streakAlpha", 2.8);
    }

    /* IC-06 district atmosphere: fog drifts 30% toward the district HUD colour over ~120 m; rail posts take its neon */
    if (row.fog.districtMix > 0) {
      const target = districtFog(row, fr.sec.hud.color);
      const k = fogReady ? fogApproach(row, Math.abs(p.v) * dt) : 1;
      fogReady = true;
      for (let c = 0; c < 3; c++) fogNow[c] = fogNow[c]! + (target[c]! - fogNow[c]!) * k;
      fogValue[0] = fogNow[0]; fogValue[1] = fogNow[1]; fogValue[2] = fogNow[2];
      for (const id of DISTRICT_FOG_NODES) node(id).setUniform?.("fogColor", fogValue);
      if (row.dressing.beacons) node("beacons").setUniform?.("fogColor", fogValue);
      const hud = hexLinear(fr.sec.hud.color);
      for (let c = 0; c < 3; c++) glowNow[c] = glowNow[c]! + ((0.5 * hud[c]! + 0.5 * [0.376, 0.957, 1][c]!) - glowNow[c]!) * k;
      node("rail-posts").setUniform?.("glowColor", glowNow);
      /* IC-10: integrate road travel phase on the CPU so acceleration never causes `u_time * speed` phase reversal */
      if (!motion.reduced && !p.crashed) ionTravel += dt * p.v;
      node("road").setUniform?.("ionSpeed", motion.reduced ? 0 : ionTravel);
      /* GU47 phase 4: contact shadow in the road shader under the drone (fainter the higher it hovers) */
      if (row.shade.contact > 0) {
        const ground = roadY;
        const fadeC = p.crashed ? 0 : Math.max(0, Math.min(1, 1 - (p.position.y - ground - CFG.vehicle.hover) / 14));
        contactVec[0] = p.position.x; contactVec[1] = ground; contactVec[2] = p.position.z; contactVec[3] = row.shade.contact * fadeC;
        contactDir[0] = rig[0]!; contactDir[2] = rig[1]!;
        node("road").setUniform?.("contact", contactVec);
        node("road").setUniform?.("contactDir", contactDir);
      }
    }

    /* IC-21 arch light chase (twilight, off on reduced motion): written only when it changes */
    if (row.dressing.archChase) {
      const ch = motion.reduced ? 0 : 1;
      if (ch !== chaseShown) { chaseShown = ch; node("arch-neon").setUniform?.("chase", ch); }
    }

    /* IC-08 afterburner vignette pulse (none on reduced motion or ?look=original); written only when it changes */
    if (row.post.vignette !== null) {
      vigEnv = vignettePulse(row, motion.reduced, p.crashed ? 0 : abEnv, vigEnv, dt);
      const v = Math.round((row.post.vignette + VIGNETTE_PULSE.gain * vigEnv) * 200) / 200;
      if (v !== vigShown) { vigShown = v; try { app.post?.setEffect("vignette", { intensity: v }); } catch { /* post runtime unavailable */ } }
    }

    /* IC-02 glow pools (+0 draws) and the two moving points */
    if (emitters.length > 0) {
      const pulseGain = motion.reduced ? 0.5 : 1;
      nearestPools(emitters, p.position.x, p.position.z, pools, row.glow.pools, (kind, i) => (kind === "pad" ? padPulse[i]! : gatePulse[i]!) * pulseGain);
      for (const id of DISTRICT_FOG_NODES) { const h = node(id); h.setUniform?.("poolPos", pools.pos); h.setUniform?.("poolCol", pools.col); }
      if (row.dressing.beacons) { const h = node("beacons"); h.setUniform?.("poolPos", pools.pos); h.setUniform?.("poolCol", pools.col); }
      if (row.glow.points > 0) {
        const dg = node("drone-glow");
        dg.setVisible(!p.crashed);
        dg.setPosition(p.position.x - fx * 2.6, p.position.y - 0.2, p.position.z - fz * 2.6);
        const hotMix = Math.round(Math.min(1, abEnv + burstEnv) * 8) / 8;
        if (hotMix !== droneGlowHot) {
          droneGlowHot = hotMix;
          const glowHex = rgbHex([0.251 + 0.749 * hotMix, 0.878 - 0.188 * hotMix, 1.0 - 0.82 * hotMix]);
          dg.setLight?.({ color: glowHex, intensity: 2.1 + 1.1 * hotMix });
        }
      }
      if (row.glow.points > 1) {
        const first = pools.slot[0]!;
        if (first !== poolSlot0) {
          poolSlot0 = first;
          const e = first >= 0 ? emitters[first]! : null;
          const pg = node("pool-glow");
          pg.setVisible(e !== null);
          if (e) { pg.setPosition(e.x, e.y + 1.5, e.z); pg.setLight?.({ color: rgbHex(e.color) }); }
        }
      }
    }

    const hotBoostMix = Math.min(1, abEnv + burstEnv);
    /* IC-18 ion wake: cyan to violet at cruise, amber under the afterburner (and the drift burst) */
    if (wake) {
      if (!p.crashed) wake.push({ t: time, x: p.position.x - fx * 2.2, y: p.position.y + 0.15, z: p.position.z - fz * 2.2 });
      else wake.clear();
      wake.build(time, dEye, p.v, hotBoostMix, p.crashed ? 0 : 1);
      const wn = node("ion-wake");
      wn.updateAttribute?.("position", { array: wake.positions, offset: 0 });
      wn.updateAttribute?.("wakeColor", { array: wake.colors, offset: 0 });
      wn.updateAttribute?.("wakeAlpha", { array: wake.alpha, offset: 0 });
    }

    /* IC-20 spores: positions are a pure function of the seed, time and eye (wrapped into the box); reduced motion shows half */
    if (spores) {
      const live = motion.reduced ? Math.floor(spores.n / 2) : spores.n;
      sporeField(spores, time, dEye, live);
      const sn = spriteNode("spores");
      sn.updateAttribute?.("position", { array: spores.pos, offset: 0 });
      sn.updateAttribute?.("fade", { array: spores.fade, offset: 0 });
      if (!spores.tinted) {
        sn.updateAttribute?.("size", { array: spores.size, offset: 0 });
        sn.updateAttribute?.("tint", { array: spores.tint, offset: 0 });
        spores.tinted = true;
      }
    }

    /* exhaust */
    if (!p.crashed && p.v > 4) {
      budget += Math.min(0.1, dt) * (90 + p.v * 1.4 + 430 * abEnv);
      let spawned = 0;
      while (budget >= 1 && spawned < 14) {
        budget -= 1;
        spawned++;
        const k = head++ % points;
        const back = 2.9 + rng() * 0.4;
        pos[k * 3] = p.position.x - fx * back + (rng() - 0.5) * 0.9;
        pos[k * 3 + 1] = p.position.y + (rng() - 0.5) * 0.5;
        pos[k * 3 + 2] = p.position.z - fz * back + (rng() - 0.5) * 0.9;
        vel[k * 3] = -fx * 4; vel[k * 3 + 1] = 0.4; vel[k * 3 + 2] = -fz * 4;
        tint[k * 3] = 0.25 + 0.75 * hotBoostMix;
        tint[k * 3 + 1] = 0.8 - 0.25 * hotBoostMix;
        tint[k * 3 + 2] = 1 - 0.85 * hotBoostMix;
        age[k] = 0;
        scale[k] = 1;
      }
    }
    for (let k = 0; k < points; k++) {
      age[k]! += dt / 0.5;
      const alive = age[k]! < 1;
      pos[k * 3]! += vel[k * 3]! * dt; pos[k * 3 + 1]! += vel[k * 3 + 1]! * dt; pos[k * 3 + 2]! += vel[k * 3 + 2]! * dt;
      size[k] = alive ? 7 * scale[k]! * (1 - age[k]! * 0.5) : 0;
      fade[k] = alive ? (1 - age[k]!) * 0.8 : 0;
    }
    const ex = spriteNode("exhaust");
    ex.updateAttribute?.("position", { array: pos, offset: 0 });
    ex.updateAttribute?.("size", { array: size, offset: 0 });
    ex.updateAttribute?.("fade", { array: fade, offset: 0 });
    ex.updateAttribute?.("tint", { array: tint, offset: 0 });

    /* WP-22 plasma nozzle plumes & rail/impact spark flipbook billboards */
    if (twilight) {
      const thNode = app.nodes.get("thermal-haze");
      if (thNode) {
        thNode.setUniform?.("hazeCenter", [p.position.x, roadY, p.position.z]);
        thNode.setUniform?.("hazeIntensity", motion.reduced ? 0.25 : 0.62 + 0.28 * hotBoostMix);
      }
      const spNode = app.nodes.get("plasma-sparks");
      if (spNode) {
        spNode.setUniform?.("sparkCenter", [p.position.x, roadY, p.position.z]);
        spNode.setUniform?.("sparkBoost", motion.reduced ? 0.2 : hotBoostMix);
      }
      let cdx = dLook[0] - dEye[0], cdy = dLook[1] - dEye[1], cdz = dLook[2] - dEye[2];
      const clen = Math.hypot(cdx, cdy, cdz) || 1;
      cdx /= clen; cdy /= clen; cdz /= clen;
      let crx = cdz, crz = -cdx;
      const crlen = Math.hypot(crx, crz) || 1;
      crx /= crlen; crz /= crlen;
      const cux = -crz * cdy, cuy = crz * cdx - crx * cdz, cuz = crx * cdy;

      const plumeVisible = !p.crashed && p.v > 2;
      if (plumeVisible) plumePhase = (plumePhase + dt * (15 + 9 * hotBoostMix)) % 1000;
      const plumeHalf = (0.19 + 0.15 * speed01 + 0.11 * hotBoostMix) * vfxScale(motion.reduced);
      plumeTintNow[0] = plumeTintCool[0]! + (plumeTintHot[0]! - plumeTintCool[0]!) * hotBoostMix;
      plumeTintNow[1] = plumeTintCool[1]! + (plumeTintHot[1]! - plumeTintCool[1]!) * hotBoostMix;
      plumeTintNow[2] = plumeTintCool[2]! + (plumeTintHot[2]! - plumeTintCool[2]!) * hotBoostMix;
      const basePlumeGain = 1.05 + 0.45 * speed01;
      const plumeGain = basePlumeGain + (1.75 - basePlumeGain) * hotBoostMix;
      for (let i = 0; i < 2; i++) {
        const cn = node(`drone-core-${i}`);
        cn.setVisible(!p.crashed);
        if (!p.crashed) {
          const [nx0, ny0, nz0] = NOZZLE_OFFSETS[i]!;
          cn.setPosition(
            p.position.x + R[0] * nx0 + R[1] * ny0 + R[2] * nz0 + steadyX,
            p.position.y + R[3] * nx0 + R[4] * ny0 + R[5] * nz0 + steadyY,
            p.position.z + R[6] * nx0 + R[7] * ny0 + R[8] * nz0 + steadyZ
          );
          const coreScale = 0.88 + 0.34 * speed01 + 0.28 * hotBoostMix;
          cn.setScale(coreScale);
        }
        const pn = node(`ion-plume-${i}`);
        pn.setVisible(plumeVisible);
        if (!plumeVisible) continue;
        const [px0, py0, pz0] = PLUME_OFFSETS[i]!;
        const wx = p.position.x + R[0] * px0 + R[1] * py0 + R[2] * pz0 + steadyX;
        const wy = p.position.y + R[3] * px0 + R[4] * py0 + R[5] * pz0 + steadyY;
        const wz = p.position.z + R[6] * px0 + R[7] * py0 + R[8] * pz0 + steadyZ;
        writeBillboardQuad(plumeGeo[i]!, wx, wy, wz, crx, 0, crz, cux, cuy, cuz, plumeHalf, plumeHalf * 0.86);
        pn.updateAttribute?.("position", { array: plumeGeo[i]!, offset: 0 });
        pn.setUniform?.("flipProgress", (plumePhase + i * 0.5) % 0.999);
        pn.setUniform?.("flipTint", plumeTintNow);
        pn.setUniform?.("flipGain", plumeGain);
      }

      for (let i = 0; i < SPARK_CARDS; i++) {
        const sn = node(`spark-card-${i}`);
        if (sparkAge[i]! >= 1) { sn.setVisible(false); continue; }
        sparkAge[i]! += dt / 0.36;
        if (sparkAge[i]! >= 1) { sn.setVisible(false); continue; }
        sn.setVisible(true);
        sparkPos[i * 3]! += sparkVel[i * 3]! * dt;
        sparkPos[i * 3 + 1]! += sparkVel[i * 3 + 1]! * dt;
        sparkPos[i * 3 + 2]! += sparkVel[i * 3 + 2]! * dt;
        const rNow = sparkRadius[i]! * (0.65 + 0.65 * sparkAge[i]!);
        writeBillboardQuad(sparkGeo[i]!, sparkPos[i * 3]!, sparkPos[i * 3 + 1]!, sparkPos[i * 3 + 2]!, crx, 0, crz, cux, cuy, cuz, rNow, rNow);
        sn.updateAttribute?.("position", { array: sparkGeo[i]!, offset: 0 });
        sn.setUniform?.("flipProgress", sparkAge[i]!);
        sn.setUniform?.("flipTint", sparkTint[i]!);
        sn.setUniform?.("flipGain", 2.3);
      }
    }
    wreckage?.step(dt * race.timeScale);
    v64Pack?.update({
      dt,
      eye: dEye,
      fovDeg: lastCamPose.fovDeg,
      droneSpeed: p.v,
      forwardX: fx,
      forwardZ: fz
    });
    void hud;
  }

  function resetCamera(): void {
    wreckage?.clear();
    rigReady = false;
    chase.reset();
    camHoverGap = CFG.vehicle.hover;
    camDist = FRAMING.dist;
    camLookSlope = 0;
    ionTravel = 0;
    plumePhase = 0;
    rollNow = 0;
    finishedFor = 0;
    vigEnv = 0;
    vigShown = -1;
    heatShown = -1;
    chaseShown = -1;
    fogReady = false;
    poolSlot0 = -2;
    droneGlowHot = -1;
    prevCrashes = 0;
    railGrazeCooldown = 0;
    grazes = 0;
    impactRig.reset();
    craftArticulation.rotorAngle = 0;
    craftArticulation.flapPitch = 0;
    craftArticulation.flapRoll = 0;
    craftArticulation.nozzleScale = undefined;
    sparkAge.fill(1);
    sparkHead = 0;
    wake?.clear();
    if (spores) spores.tinted = false;
    seen = 0;
    opsSeen = 0;
    head = 0;
    budget = 0;
    streaksReady = false;
    pos.fill(0); vel.fill(0); size.fill(0); fade.fill(0); tint.fill(1); age.fill(1); scale.fill(1);
    sPos.fill(0); sLen.fill(0); sGeo.fill(0); boltGeo.fill(0); blobGeo.fill(0);
    gatePulse.fill(0); padPulse.fill(0); targetFlash.fill(0);
  }

  const lastCamPose: {
    eye: [number, number, number];
    look: [number, number, number];
    up: [number, number, number];
    fovDeg: number;
    aspect: number;
  } = { eye: [0, 40, 0], look: [0, 0, 0], up: [0, 1, 0], fovDeg: CFG.camera.fovBase, aspect: 16 / 9 };

  return {
    update,
    resetCamera,
    setMotion(m) { motion = m; },
    cameraPose: () => lastCamPose,
    craftOffset: () => craftOffset,
    warmBurst(kind) {
      if (!twilight || !app.effects) return false;
      engineBurst(HEATSINK_VFX[kind], lastCamPose.look[0], lastCamPose.look[1], lastCamPose.look[2]);
      return true;
    },
    startTier1Streaming,
    get nodeCount() { return handles.size; }
  };
}
