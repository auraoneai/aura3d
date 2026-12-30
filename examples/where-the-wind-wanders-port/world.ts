/**
 * The Bellkeeper's Walk — highland meadow sanctuary on the public `@aura3d/engine` surface.
 *
 * Painterly gouache terrain with baked canopy shadows, wind-rippled grass/wildflower/heather/fern/reed
 * foliage, mossy stone shrines and limewash cottages, patinated bronze bell with harmonic resonance,
 * mountain tarn water with shoreline feathering and boat wake, catenary linen kite thread, and
 * golden-hour to moonlit-night atmosphere. Gameplay state comes from `sim.ts`; this module only draws it.
 */
import { IDOL_MODELS, idolBellkeeperRightHand, idolSailsNode, syncIdolBellkeeperBody } from "./art/idolModels";
import { buildSceneColliders } from "./colliders";
import { camera, effects, environments, geometry, lights, material, scene, type AuraActorAnimationApi, type AuraApp } from "@aura3d/engine";
import { createFlipbookAtlas, createImpactRig } from "@aura3d/engine/game";
import { VALLEY_IBL_INTENSITY, VALLEY_IBL_URL } from "./env-assets";
import { createWindVfx } from "./vfx";
import { FOLLOW_ZOOM, FOLLOW_ZOOM_Y, createCameraSequencer, type SequenceId } from "./camera-seq";
import { CLEARANCE_CHEST, VOYAGE_SAIL_KEEP_OUT, aimForLift, canopyObstacles, crownClearance, raiseLensKeepingDistance, clearedFollowPose, easeBoom, followCameraClearance, liftLensOverGround, sailObstacles, structureObstacles, voyageLens } from "./camera-clearance";
import { WIND_DIR, gustAt } from "./wind";
import { BELL, CAMERA_OFFSET, LETTERS, START, nearbyInteraction, type Vec2, type WindState } from "./sim";
import { GLOW_FRAGMENT, GLOW_VERTEX, HAZE_FRAGMENT, HAZE_VERTEX, MOTE_FRAGMENT, MOTE_VERTEX, PAINT_FRAGMENT, PAINT_VERTEX, PROP_FRAGMENT, PROP_VERTEX, RIPPLE_FRAGMENT, SEA_FRAGMENT, SHAFT_FRAGMENT, SKY_FRAGMENT, STREAM_FRAGMENT, SKY_VERTEX, THREAD_FRAGMENT, THREAD_VERTEX, TRAVELLER_VERTEX, WIND_FRAGMENT, WIND_VERTEX, BLOB_FRAGMENT, BLOB_VERTEX } from "./shaders";
import {
  BLOB_FRAGMENT_WGSL, BLOB_VERTEX_WGSL, GLOW_FRAGMENT_WGSL, GLOW_VERTEX_WGSL, HAZE_FRAGMENT_WGSL, HAZE_VERTEX_WGSL, MOTE_FRAGMENT_WGSL, MOTE_VERTEX_WGSL, PAINT_VERTEX_WGSL, PROP_VERTEX_WGSL,
  RIPPLE_FRAGMENT_WGSL, SHAFT_FRAGMENT_WGSL, SKY_FRAGMENT_WGSL, SKY_VERTEX_WGSL, STREAM_FRAGMENT_WGSL, THREAD_FRAGMENT_WGSL, THREAD_VERTEX_WGSL, TRAVELLER_VERTEX_WGSL, WIND_VERTEX_WGSL, paintFragmentWgsl, propFragmentWgsl, seaFragmentWgsl, windFragmentWgsl
} from "./shaders-wgsl";
import { DAYLIGHT_KEYS, ORIGINAL_KEY, TRAVELLER_FILL, createDaylightDriver, daylightKeyFor, frameOfKey, isDuskKey, linearToHex, lookPostFor, type DaylightFrame, type LookPost } from "./daylight";
import { lin, toGeometryInput, type Mesh, type Rgb } from "./meshkit";
import { buildScenery } from "./scenery";
import { NO_MOTION, bodyMotion, followDrive } from "./gait-motion";
import { STRIDE_SPEED, footstepCell } from "./locomotion";
import { KITE_FLIGHT, addAnimatedModels, addStaticModels, availableModels, createHeroAnimator, type ModelSet } from "./models";
import { computeBellkeeperRightHandLocal, createWindmillSailsNode } from "./art/proceduralModels";
import {
  buildHillsideGroveNodes,
  createBellkeeperLivingWorlds,
  createHighlandBirdFlock,
  createMeadowInteractiveGrass,
  syncBotanicalTreeDaylight
} from "./art/wave3Meadow";
import { SEA_LEVEL, STREAM_POINTS, blobOcclusion, buildTerrain, lehmer, pathZ, streamInfo, streamRibbon, terrainHeight } from "./terrain";
import { PRINTS_ID, addStreamStones, createWaterTrail } from "./waterTrail";
import { MeadowKick } from "./meadowKick";
import { COTTAGE_TINT, PETAL_SHADE, PORTRAIT_SAIL_SCALE, TREE_CLEAR_REACH, TURF_CALM, isPortrait } from "./phoneView";
import { createValleyV64Enhancements } from "./valleyV64";
import { labCameraOptions, readLabFlags } from "../shared/lab-flags";

type CustomSpec = Parameters<typeof material.custom>[0];
type Scene = ReturnType<typeof scene>;

const f32 = (a: readonly number[]): Float32Array => Float32Array.from(a);

/**
 * Decomposes `R = Ry(yaw) * Rx(pitch) * Rz(roll)` (local pitch & roll in the heading frame) into exact `"ZYX"`
 * Euler angles `[rx, ry, rz]` (`Rz(rz) * Ry(ry) * Rx(rx)`) for `@aura3d/engine` `setRotation(rx, ry, rz)`.
 */
export function eulerZYXFromYawPitchRoll(yaw: number, pitch: number, roll: number): [number, number, number] {
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cr = Math.cos(roll), sr = Math.sin(roll);
  const r00 = cy * cr + sy * sp * sr;
  const r10 = cp * sr;
  const r20 = Math.max(-1, Math.min(1, -sy * cr + cy * sp * sr));
  const ry = Math.asin(-r20);
  if (Math.abs(r20) >= 0.999999) {
    const r01 = -cy * sr + sy * sp * cr;
    const r11 = cp * cr;
    return [0, ry, Math.atan2(-r01, r11)];
  }
  const r21 = sy * sr + cy * sp * cr;
  const r22 = cy * cp;
  return [Math.atan2(r21, r22), ry, Math.atan2(r10, r00)];
}

/**
 * WW47-L1: the uniforms every COMMON-based program reads, written each frame from the daylight driver (daylight.ts).
 * The defaults are the 4.6 constants, so a program drawn before the first write looks as it did.
 */
const ORIGINAL = frameOfKey(ORIGINAL_KEY);
export const daylightUniforms = (): NonNullable<CustomSpec["uniforms"]> => ({
  sunDir: { type: "vec3", value: [...ORIGINAL.sunDir] },
  sunCol: { type: "vec3", value: [...ORIGINAL.sunColor] },
  sunGain: { type: "f32", value: ORIGINAL.sunIntensity },
  skyCol: { type: "vec3", value: [...ORIGINAL.hemiSky] },
  gndCol: { type: "vec3", value: [...ORIGINAL.hemiGround] },
  fogCol: { type: "vec3", value: [...ORIGINAL.fogColor] },
  fogDensity: { type: "f32", value: ORIGINAL.fogDensity },
  fogHeight: { type: "f32", value: 0 },
  cloudShadowAmt: { type: "f32", value: 0 },
  /** WW47-M2: the GU47 painted detail (wind-aligned strokes, ochre path, prop grain); 0 keeps the 4.6 surfaces. */
  paintAmt: { type: "f32", value: 0 }
});
/** Writes one daylight frame into a COMMON-based program's uniforms. */
export function writeDaylightUniforms(handle: { setUniform?(name: string, value: number | readonly number[]): unknown }, f: DaylightFrame): void {
  handle.setUniform?.("sunDir", f.sunDir);
  handle.setUniform?.("sunCol", f.sunColor);
  handle.setUniform?.("sunGain", f.sunIntensity);
  handle.setUniform?.("skyCol", f.hemiSky);
  handle.setUniform?.("gndCol", f.hemiGround);
  handle.setUniform?.("fogCol", f.fogColor);
  handle.setUniform?.("fogDensity", f.fogDensity);
  handle.setUniform?.("fogHeight", f.fogHeight);
  handle.setUniform?.("cloudShadowAmt", f.cloudShadow);
}

/**
 * GU47 phase 4: the receive switches go through `defines`. The engine's shader preprocessor resolves `#ifdef` against the
 * spec's `defines` only, so the `#define WIND_SUN_SHADOW 1` lines in the sources never enabled the shadow lookup and the
 * meadow, ground and scenery received no sun shadow at all through 4.7.1.
 */
const RECEIVE_DEFINES = { WIND_SUN_SHADOW: 1, WIND_HERO_SHADOW: 1 } as const;
export const windSpec = (receive = true): CustomSpec => ({
  glsl: { vertex: WIND_VERTEX, fragment: WIND_FRAGMENT },
  wgsl: { vertex: WIND_VERTEX_WGSL, fragment: windFragmentWgsl(receive) },
  ...(receive ? { defines: RECEIVE_DEFINES } : {}),
  uniforms: { ...daylightUniforms(), turfCalm: { type: "f32", value: 0 }, windTime: { type: "f32", value: 0 }, windStrength: { type: "f32", value: 1 }, playerPos: { type: "vec3", value: [1e4, 0, 1e4] }, gustAmt: { type: "f32", value: 0 }, heroShadowAmt: { type: "f32", value: 0 } },
  side: "double"
});
export const paintSpec = (receive = true): CustomSpec => ({
  glsl: { vertex: PAINT_VERTEX, fragment: PAINT_FRAGMENT },
  wgsl: { vertex: PAINT_VERTEX_WGSL, fragment: paintFragmentWgsl(receive) },
  ...(receive ? { defines: RECEIVE_DEFINES } : {}),
  uniforms: { ...daylightUniforms(), windTime: { type: "f32", value: 0 }, playerPos: { type: "vec3", value: [1e4, 0, 1e4] }, heroShadowAmt: { type: "f32", value: 0 } }
});
export const seaSpec = (shoreReflection = true): CustomSpec => ({
  glsl: { vertex: PAINT_VERTEX, fragment: SEA_FRAGMENT },
  wgsl: { vertex: PAINT_VERTEX_WGSL, fragment: seaFragmentWgsl(shoreReflection) },
  ...(shoreReflection ? { defines: { SHORE_REFLECTION: 1 } } : {}),
  uniforms: {
    ...daylightUniforms(),
    windTime: { type: "f32", value: 0 },
    boatWake: { type: "vec4", value: [0, 0, 0, 0] },
    skyHorizon: { type: "vec3", value: [...ORIGINAL.skyHorizon] },
    skyMid: { type: "vec3", value: [...ORIGINAL.skyMid] },
    skyZenith: { type: "vec3", value: [...ORIGINAL.skyZenith] },
    cloudTint: { type: "vec3", value: [1, 1, 1] },
    clearSky: { type: "f32", value: 0 }
  },
  transparent: true,
  depthWrite: false
});
export const skySpec = (): CustomSpec => ({
  glsl: { vertex: SKY_VERTEX, fragment: SKY_FRAGMENT },
  wgsl: { vertex: SKY_VERTEX_WGSL, fragment: SKY_FRAGMENT_WGSL },
  uniforms: {
    ...daylightUniforms(),
    windTime: { type: "f32", value: 0 },
    skyHorizon: { type: "vec3", value: [...ORIGINAL.skyHorizon] },
    skyMid: { type: "vec3", value: [...ORIGINAL.skyMid] },
    skyZenith: { type: "vec3", value: [...ORIGINAL.skyZenith] },
    cloudTint: { type: "vec3", value: [1, 1, 1] },
    starAmt: { type: "f32", value: 0 },
    clearSky: { type: "f32", value: 0 },
    skyPainted: { type: "f32", value: 0 }
  },
  depthWrite: false,
  side: "double"
});
export const propSpec = (castShadow = false, receive = true): CustomSpec => ({
  glsl: { vertex: PROP_VERTEX, fragment: PROP_FRAGMENT },
  wgsl: { vertex: PROP_VERTEX_WGSL, fragment: propFragmentWgsl(receive) },
  ...(receive ? { defines: { WIND_SUN_SHADOW: 1 } } : {}),
  ...(castShadow ? { castShadow: true } : {}),
  uniforms: { ...daylightUniforms(), windTime: { type: "f32", value: 0 }, playerPos: { type: "vec3", value: [1e4, 0, 1e4] } },
  side: "double"
});
export const travellerSpec = (): CustomSpec => ({
  glsl: { vertex: TRAVELLER_VERTEX, fragment: PROP_FRAGMENT },
  wgsl: { vertex: TRAVELLER_VERTEX_WGSL, fragment: propFragmentWgsl(false) },
  uniforms: { ...daylightUniforms(),
    windTime: { type: "f32", value: 0 },
    playerPos: { type: "vec3", value: [1e4, 0, 1e4] },
    gait: { type: "f32", value: 0 },
    walkAmt: { type: "f32", value: 0 },
    hopAmt: { type: "f32", value: 0 },
    squash: { type: "f32", value: 0 }
  },
  side: "double"
});
export const glowSpec = (color: Rgb, amount: number, seed: number): CustomSpec => ({
  glsl: { vertex: GLOW_VERTEX, fragment: GLOW_FRAGMENT },
  wgsl: { vertex: GLOW_VERTEX_WGSL, fragment: GLOW_FRAGMENT_WGSL },
  uniforms: { ...daylightUniforms(),
    windTime: { type: "f32", value: 0 },
    glowColor: { type: "color3", value: [...color] },
    glowAmount: { type: "f32", value: amount },
    glowSeed: { type: "f32", value: seed }
  },
  transparent: true,
  depthWrite: false,
  blending: "additive",
  side: "double"
});
export const moteSpec = (): CustomSpec => ({
  glsl: { vertex: MOTE_VERTEX, fragment: MOTE_FRAGMENT },
  wgsl: { vertex: MOTE_VERTEX_WGSL, fragment: MOTE_FRAGMENT_WGSL },
  uniforms: { ...daylightUniforms(), windTime: { type: "f32", value: 0 } },
  transparent: true,
  depthWrite: false,
  blending: "additive",
  side: "double"
});
export const hazeSpec = (phase: number): CustomSpec => ({
  glsl: { vertex: HAZE_VERTEX, fragment: HAZE_FRAGMENT },
  wgsl: { vertex: HAZE_VERTEX_WGSL, fragment: HAZE_FRAGMENT_WGSL },
  uniforms: { ...daylightUniforms(),
    windTime: { type: "f32", value: 0 },
    hazePhase: { type: "f32", value: phase },
    hazeOpacity: { type: "f32", value: 0.34 }
  },
  transparent: true,
  depthWrite: false,
  side: "double"
});
export const streamSpec = (whiteWater = 1): CustomSpec => ({
  glsl: { vertex: HAZE_VERTEX, fragment: STREAM_FRAGMENT },
  wgsl: { vertex: HAZE_VERTEX_WGSL, fragment: STREAM_FRAGMENT_WGSL },
  uniforms: {
    ...daylightUniforms(),
    whiteWater: { type: "f32", value: whiteWater },
    windTime: { type: "f32", value: 0 },
    skyHorizon: { type: "vec3", value: [...ORIGINAL.skyHorizon] },
    skyMid: { type: "vec3", value: [...ORIGINAL.skyMid] },
    skyZenith: { type: "vec3", value: [...ORIGINAL.skyZenith] }
  },
  transparent: true,
  depthWrite: false,
  side: "double"
});
export const shaftSpec = (seed: number, opacity: number): CustomSpec => ({
  glsl: { vertex: HAZE_VERTEX, fragment: SHAFT_FRAGMENT },
  wgsl: { vertex: HAZE_VERTEX_WGSL, fragment: SHAFT_FRAGMENT_WGSL },
  uniforms: { ...daylightUniforms(),
    windTime: { type: "f32", value: 0 },
    shaftSeed: { type: "f32", value: seed },
    shaftOpacity: { type: "f32", value: opacity }
  },
  transparent: true,
  depthWrite: false,
  side: "double"
});
export const blobSpec = (): CustomSpec => ({
  glsl: { vertex: BLOB_VERTEX, fragment: BLOB_FRAGMENT },
  wgsl: { vertex: BLOB_VERTEX_WGSL, fragment: BLOB_FRAGMENT_WGSL },
  uniforms: { shadowOpacity: { type: "f32", value: 0.5 } },
  transparent: true,
  depthWrite: false,
  side: "double"
});
export const bellRippleSpec = (): CustomSpec => ({
  glsl: { vertex: BLOB_VERTEX, fragment: RIPPLE_FRAGMENT },
  wgsl: { vertex: BLOB_VERTEX_WGSL, fragment: RIPPLE_FRAGMENT_WGSL },
  uniforms: {
    rippleMap: { type: "texture2d", value: bellRippleAtlas().texture },
    windTime: { type: "f32", value: 0 },
    rippleAlpha: { type: "f32", value: 0.72 }
  },
  transparent: true,
  depthWrite: false,
  blending: "additive",
  side: "double"
});
export const threadSpec = (): CustomSpec => ({
  glsl: { vertex: THREAD_VERTEX, fragment: THREAD_FRAGMENT },
  wgsl: { vertex: THREAD_VERTEX_WGSL, fragment: THREAD_FRAGMENT_WGSL },
  uniforms: {
    ...daylightUniforms(),
    windTime: { type: "f32", value: 0 },
    threadAnchor: { type: "vec3", value: [START.x + 0.25, 2.2, START.z] },
    threadTip: { type: "vec3", value: [START.x + 3.5, 6.2, START.z - 2.0] },
    threadSag: { type: "f32", value: 0.45 }
  },
  transparent: true,
  depthWrite: false,
  side: "double"
});

interface FoliageCards {
  positions: number[];
  normals: number[];
  uvs: number[];
  indices: number[];
  tint: number[];
  sway: number[];
  phase: number[];
  kind: number[];
}

const FOLIAGE_KIND = { grass: 0, flower: 1, fern: 2, reed: 3, shrub: 4, rosette: 5, spike: 6 } as const;

function pushCard(f: FoliageCards, cx: number, cy: number, cz: number, w: number, h: number, yaw: number, color: Rgb, sway: number, phase: number, kind: number): void {
  const base = f.positions.length / 3;
  const cs = Math.cos(yaw), sn = Math.sin(yaw);
  for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]] as const) {
    const lx = (u - 0.5) * w;
    f.positions.push(cx + lx * cs, cy + v * h, cz - lx * sn);
    f.normals.push(0, 1, 0);
    f.uvs.push(u, v);
    f.tint.push(color[0], color[1], color[2]);
    f.sway.push(sway);
    f.phase.push(phase);
    f.kind.push(kind);
  }
  f.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

export interface WorldRuntime {
  update(state: WindState, dtSeconds: number, timeSeconds: number, aspect: number): void;
  reset(): void;
  /** Jump the follow camera to the traveller (capture and teleport hooks). */
  snap(state: WindState): void;
  /** Presentation-only voyage after the bell: seconds since it began, or null for the normal follow camera. */
  setEpilogue(seconds: number | null): void;
  /** The next voyage frame frames the boat at the jetty at once (autoplay: the result card never shows the old view). */
  cutToVoyage(): void;
  readonly nodeCount: number;
  /** The sim's rails plus this world's solid scenery (colliders.ts); `stepFrame` resolves the keeper against them. */
  readonly rails: readonly (readonly Vec2[])[];
  readonly foliageCards: number;
  readonly stats: { trees: number; propTriangles: number; foliageTriangles: number; terrainTriangles: number };
  /** The bell's current swing angle (radians about z), for QA. */
  readonly bellAngle: number;
  /** The daylight frame on screen (WW47-L1). */
  readonly daylight: DaylightFrame;
  /** WW47-C1: start a camera sequence (no-op under reduced motion or ?look=original), or skip the running one. */
  playSequence(id: SequenceId): void;
  skipSequence(): void;
  readonly sequence: SequenceId | null;
}

/**
 * The bell's swing about its yoke: a strong, decaying swing every 6 s once it has rung, a slow sway before. The model bell
 * hangs in a narrow frame, so its swing is scaled down to stay inside the posts. `motion` scales everything (reduced motion).
 */
export function bellSwing(time: number, complete: boolean, amplitude = 1, motion = 1): number {
  const a = complete ? 0.32 * Math.sin(time * 5.2) * Math.exp(-((time % 6) * 0.35)) + 0.06 * Math.sin(time * 2.1) : 0.025 * Math.sin(time * 1.3);
  return a * amplitude * motion;
}
/** The model bell's frame is about 0.5 file units wide around a 0.35-wide bell: about a third of the procedural swing fits. */
export const MODEL_BELL_AMPLITUDE = 0.32;
/** Engine sky-fill intensity (the painted programs carry their own hemisphere term at 0.92). */
export const HEMI_INTENSITY = 0.6;
/** Lantern point light: peak intensity at the key's full `lanterns` level, and range in metres (WW47-L5). */
export const LANTERN_PEAK = 5;
export const LANTERN_RANGE = 9;
/** The brass point inside the bell: base level after the bell rings, plus a pulse with the swing. */
export function bellLightIntensity(complete: boolean, swing: number, lanterns: number): number {
  if (!complete) return 0;
  return 1.5 * lanterns + 4 * Math.min(1, Math.abs(swing) / 0.32);
}
/**
 * WW47-P2 per key: the golden shafts follow the daylight `godRays` value (0.12 at 15:30 rising to 0.24 at golden hour,
 * 0 on the moonlit voyage, where the stage is switched off). `null` = disabled. The authored strength stays low and fixed;
 * only the shaft density (`godRayDensity`, clamped to the engine's 0.05..1) moves with the sun.
 */
export const SHAFT_INTENSITY = 0.22;
/** Golden-hour screen-space god-rays stage (uses `effects.godRays`, never `volumetric-fog`). */
export const SHAFTS_ENABLED: boolean = true;
/** WW47-P4: a shallow lens reserved for the title and voyage. */
export const STORY_DOF = { focusDistance: 16, fStop: 2.8, focalLength: 50, maxBlur: 6 } as const;
export function shaftPatch(godRays: number): { intensity: number; godRayDensity: number } | null {
  if (!(godRays > 0.02)) return null;
  return { intensity: SHAFT_INTENSITY, godRayDensity: Math.round(Math.min(1, Math.max(0.05, godRays)) * 1000) / 1000 };
}
/**
 * WW47-C2 storybook composition (presentation only). The sim's CAMERA_OFFSET defines the input axes (D8), so its xz is
 * kept and only the drawn camera changes: 0.9 m lower (y 4.5 -> 3.6) and a lead of up to 1.2 m in the walk direction.
 */
export const STORYBOOK_CAMERA_Y = 3.6;
/** `?camview=side|back|three` pins a close hero-relative camera for motion captures (presentation only; the sim and the default follow camera are untouched). */
const CAPTURE_CAMVIEW = typeof location === "undefined" ? null : new URLSearchParams(location.search).get("camview");
function captureView(view: string, x: number, y: number, z: number): { position: [number, number, number]; target: [number, number, number]; fov: number } {
  const target: [number, number, number] = [x, y + 1.35, z];
  const position: [number, number, number] = view === "side" ? [x, y + 1.5, z + 7.5] : view === "back" ? [x - 7.5, y + 1.9, z] : [x - 5.5, y + 2.6, z + 5.5];
  return { position, target, fov: 34 };
}
export const STORYBOOK_LEAD = 1.2;
export function storybookOffset(): { x: number; y: number; z: number } {
  return { x: CAMERA_OFFSET.x, y: STORYBOOK_CAMERA_Y, z: CAMERA_OFFSET.z };
}
/** Eases `lead` toward STORYBOOK_LEAD along the traveller's last step (to 0 when standing); reduced motion eases about 3x slower. */
export function storybookLead(lead: { x: number; z: number; px: number; pz: number }, x: number, z: number, dt: number, motion = 1): void {
  const dx = x - lead.px, dz = z - lead.pz;
  lead.px = x; lead.pz = z;
  const step = Math.hypot(dx, dz);
  // a step longer than 1 m in one frame is a reset or snap, not a walk: drop the lead
  if (step > 1) { lead.x = 0; lead.z = 0; return; }
  const moving = dt > 0 && step / dt > 0.3;
  const gx = moving ? (dx / step) * STORYBOOK_LEAD : 0, gz = moving ? (dz / step) * STORYBOOK_LEAD : 0;
  const k = 1 - Math.exp(-1.2 * motion * dt);
  lead.x += (gx - lead.x) * k;
  lead.z += (gz - lead.z) * k;
}
/**
 * GU47 phase 3: the storybook framing is kept for the dusk and night keys (the views the blind panel chose); daylight uses
 * the 4.6 follow height and lens (the lower camera put the canopy and a signboard into the top corners). `amount` 0..1
 * eases between them over about 3 s, so the bell does not cut the camera.
 */
export function followFraming(amount: number, aspect: number): { y: number; fov: number; lead: number } {
  const a = Math.max(0, Math.min(1, amount));
  return { y: CAMERA_OFFSET.y + (STORYBOOK_CAMERA_Y - CAMERA_OFFSET.y) * a, fov: aspect < 1 ? PORTRAIT_FOLLOW_FOV : 43 + (40 - 43) * a, lead: a };
}
/**
 * Portrait (aspect < 1) framing (owner GPU QA 2026-11-18 at 390x844: the keeper walked out of the narrow frame). The
 * landscape follow aims 2 m beside her and trails her by ~1.3 m; a portrait frame is only ~25 degrees wide, so it aims
 * almost at her (`PORTRAIT_LATERAL` of the side offset and the storybook lead), follows faster and opens the lens.
 */
export const PORTRAIT_FOLLOW_FOV = 54;
export const PORTRAIT_LATERAL = 0.2;
export const PORTRAIT_FOLLOW_RATE = 4;
export const LANDSCAPE_FOLLOW_RATE = 2.5;
/** The follow camera's look target for the keeper standing at (x, y, z), hop excluded (world.ts follow; tests project through it). */
export function followTargetFor(x: number, yHop: number, z: number, lead: { x: number; z: number }, leadAmt: number, aspect: number): [number, number, number] {
  const lat = aspect < 1 ? PORTRAIT_LATERAL : 1;
  return [x + (2 + lead.x * leadAmt) * lat, yHop + 1.8, z - 3.5 + lead.z * leadAmt];
}
/** Portrait voyage: aim at the keeper in the boat from close behind and a little east (clear of the sails at the jetty). */
export const PORTRAIT_VOYAGE = { side: 2, rise: 4.4, back: 9.6, lookUp: 1.5, fov: 52 } as const;
/** The voyage look target (before easing) and the lens offset from it, by aspect. */
export function voyageFraming(b: { x: number; y: number; z: number }, e: number, aspect: number, motion = 1): { target: [number, number, number]; offset: [number, number, number]; fov: number } {
  if (aspect < 1) return { target: [b.x, b.y + PORTRAIT_VOYAGE.lookUp, b.z], offset: [PORTRAIT_VOYAGE.side, PORTRAIT_VOYAGE.rise, PORTRAIT_VOYAGE.back], fov: PORTRAIT_VOYAGE.fov };
  const k = Math.min(1, e / 6);
  return { target: [b.x - 4 * (1 - k), b.y + 2.2, b.z - 2], offset: [-9 + 4 * motion * Math.sin(e * 0.05), EPILOGUE_CAMERA_RISE, 14], fov: 45 };
}
/** Applies one look post (DAY_POST / DUSK_POST) through the runtime post surface. */
function applyLookPost(app: AuraApp, post: LookPost, high: boolean, dusk = false): void {
  app.post?.setEffect?.("bloom", { ...post.bloom });
  app.post?.setEffect?.("colorGrade", { ...post.grade, temperature: dusk ? 0.12 : 0.07 });
  app.post?.setEffect?.("vignette", { ...post.vignette });
  // grain and the paper pass exist on High only; patching grain on Low would add the effect
  if (!high) return;
  app.post?.setEffect?.("filmGrain", { intensity: post.grain });
  app.post?.setPassUniform?.("wind-gouache-paper", "u_paper", post.paper);
}
/** Epilogue camera height above its look target. */
export const EPILOGUE_CAMERA_RISE = 6.4;

export interface World {
  readonly scene: Scene;
  readonly foliageCards: number;
  bind(app: AuraApp): WorldRuntime;
}

const FACING_YAW: Record<string, number> = { front: 0, frontRight: Math.PI / 4, right: Math.PI / 2, backRight: (3 * Math.PI) / 4, back: Math.PI, backLeft: (-3 * Math.PI) / 4, left: -Math.PI / 2, frontLeft: -Math.PI / 4 };

const dynamic = (m: Mesh, withLimb = false) => geometry.dynamic(toGeometryInput(m, withLimb, !withLimb));

export interface BuildWorldOptions {
  density?: number;
  models?: boolean;
  reducedMotion?: () => boolean;
  /** `original` is the 4.6 look (`?look=original`): fixed midday constants, no engine lights, the 4.6 post. */
  look?: "gu47" | "original";
  /** Pins the daylight key (`?found=0..3|epilogue`, capture variants); null follows the story. */
  daylightKey?: number | null;
  /** `low` drops shadows, god rays, particles and the paper pass (PRD §6.4). */
  quality?: "low" | "high";
  /** WW47-C1 camera sequences (intro crane, bell finale); off for captures (`manual=1`, `start=1`). */
  sequences?: boolean;
  /** Presentation-only title state; keeps depth of field out of normal play. */
  titleVisible?: () => boolean;
}

export function buildWorld(options: BuildWorldOptions = {}): World {
  const density = options.density ?? 1;
  const original = options.look === "original";
  /** Every node drawn with a COMMON-based program: each gets the daylight uniforms every frame. */
  const daylightIds: string[] = [];
  const lit = (id: string): string => { daylightIds.push(id); return id; };
  /** WW47-L2: the engine sun casts on High; Low and the original look draw no shadow rows (PRD §6.4). */
  const shadows = !original && options.quality !== "low";
  /** GU47 phase 4: strength of the shader-traced traveller shadow (the engine shadow map does not reach the meadow). */
  /**
   * GU47 phase 4 (4.7.2): the shadow receive, the traced traveller shadow, the shaded meadow cards, the lake's treeline
   * reflection and the kite. Every boot view takes them except the bell dusk view, which lost the blind panel with them
   * (g23p4r4b, 0/3/0) and so boots exactly as in 4.7.1.
   */
  const bellKey = DAYLIGHT_KEYS[options.daylightKey ?? 0]?.id === "bell";
  const phase4 = !original && !bellKey;
  const heroShadow = shadows ? (phase4 ? 0.85 : bellKey ? 0.45 : 0) : 0;
  /** Reduced motion: smaller bell swing, slower grass and leaf sway, a gentler voyage camera. */
  const motion = (): number => (options.reducedMotion?.() ? 0.3 : 1);
  const rand = lehmer(20261022);
  const none: ModelSet = { letter: false, bell: false, cottage: false, trees: false, hero: false, wisp: false, boat: false, stones: false, shrubs: false };
  const set: ModelSet = options.models === false ? none : availableModels();
  const sc = buildScenery(4242, { bell: set.bell, cottage: set.cottage, trees: set.trees, stones: set.stones, shrubs: set.shrubs });
  // the keeper collides with what this world draws (trees, rocks, signs, villagers, lanterns, shrine, fences, walls, bridge)
  const sceneColliders = buildSceneColliders(sc, { modelSet: set.cottage, stones: set.stones, idol: IDOL_MODELS });
  const builder: Scene = scene()
    .background(original ? "#b8d0bd" : "#cbe4e0")
    .camera(camera.perspective({ ...labCameraOptions(readLabFlags(), "reversed"), position: [START.x + CAMERA_OFFSET.x, 6.7, 21], target: [START.x, 2.2, 0.5], fov: 43, near: 0.15, far: 900 }));

  /* ---- GU47 WW47-L2/L3/L4/L5: one engine sun matching the daylight key, a matching sky fill and an IBL for the GLBs ---- */
  if (!original) {
    const k0 = frameOfKey(DAYLIGHT_KEYS[options.daylightKey ?? 0] ?? DAYLIGHT_KEYS[0]!);
    const d = k0.sunDir;
    builder.add(lights.directional({
      name: "valley sun",
      position: [START.x + d[0] * 60, d[1] * 60, START.z + d[2] * 60],
      target: [START.x, 0, START.z],
      color: linearToHex(k0.sunColor),
      intensity: k0.engineSunIntensity,
      // GU47 phase 4: one cascade with calibrated 5.7.2 softness (2.2 texels) for painterly penumbra.
      shadow: shadows ? (phase4 ? { cascades: 1, mapSize: 2048, filter: "pcss", softness: 2.2, maxDistance: 60 } : { cascades: 2, mapSize: 2048, filter: "pcss", softness: 2.2, maxDistance: 70 }) : false
    }).runtime({ id: "sun" }));
    builder.add(lights.hemisphere({ name: "valley sky fill", skyColor: linearToHex(k0.hemiSky), groundColor: linearToHex(k0.hemiGround), intensity: HEMI_INTENSITY }).runtime({ id: "sky-fill" }));
    builder.add(environments.hdri({ name: "valley ibl", url: VALLEY_IBL_URL, intensity: VALLEY_IBL_INTENSITY, background: false }));
    sc.lanterns.forEach((p, i) => builder.add(lights.point({ name: `lantern ${i}`, position: [p.x, p.y, p.z], color: "#ffbf66", intensity: 0, distance: LANTERN_RANGE }).runtime({ id: `lantern-light-${i}` })));
    builder.add(lights.point({ name: "traveller fill", position: [START.x, 2.3, START.z + TRAVELLER_FILL.toward], color: TRAVELLER_FILL.color, intensity: isDuskKey(options.daylightKey ?? 0) ? 0 : TRAVELLER_FILL.intensity, distance: TRAVELLER_FILL.distance }).runtime({ id: "traveller-fill" }));
    builder.add(lights.point({ name: "bell brass", position: [sc.bellHang.x, sc.bellHang.y - 0.45, sc.bellHang.z + 0.25], color: "#ffd488", intensity: 0, distance: 7.5 }).runtime({ id: "bell-light" }));
  }

  /* ---- terrain with baked shadows ---- */
  const terrain = buildTerrain(0.8, sc.blobs);
  builder.add(geometry.custom(geometry.dynamic({
    positions: terrain.positions,
    normals: terrain.normals,
    indices: terrain.indices,
    attributes: { tint: { itemSize: 3, data: terrain.tint } }
  }), { name: "terrain", material: material.custom(paintSpec(phase4)) }).runtime({ id: lit("terrain") }));

  /* ---- sea ---- */
  const S = 360;
  builder.add(geometry.custom(geometry.dynamic({
    positions: f32([-S, SEA_LEVEL, -S, S, SEA_LEVEL, -S, S, SEA_LEVEL, S, -S, SEA_LEVEL, S]),
    normals: f32([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
    indices: [0, 2, 1, 0, 3, 2],
    attributes: { tint: { itemSize: 3, data: f32([0.3, 0.55, 0.6, 0.3, 0.55, 0.6, 0.3, 0.55, 0.6, 0.3, 0.55, 0.6]) } }
  }), { name: "sea", material: material.custom(seaSpec(phase4)) }).runtime({ id: lit("sea") }));

  /* ---- sky dome (follows the camera) ---- */
  {
    const rings = 20, seg = 36, R = 520;
    const pos: number[] = [], idx: number[] = [], nrm: number[] = [];
    for (let j = 0; j <= rings; j++) {
      const pol = (j / rings) * Math.PI;
      for (let i = 0; i <= seg; i++) {
        const az = (i / seg) * Math.PI * 2;
        pos.push(Math.cos(az) * Math.sin(pol) * R, Math.cos(pol) * R, Math.sin(az) * Math.sin(pol) * R);
        nrm.push(0, -1, 0);
      }
    }
    for (let j = 0; j < rings; j++) for (let i = 0; i < seg; i++) {
      const a = j * (seg + 1) + i, b = a + 1, c = a + seg + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    builder.add(geometry.custom(geometry.dynamic({ positions: f32(pos), normals: f32(nrm), indices: new Uint32Array(idx) }), { name: "sky", material: material.custom(skySpec()) }).runtime({ id: lit("sky") }));
  }

  /* ---- foliage cards: one merged mesh, one wind material ---- */
  const f: FoliageCards = { positions: [], normals: [], uvs: [], indices: [], tint: [], sway: [], phase: [], kind: [] };
  const inStream = (x: number, z: number, r = 2.5): boolean => streamInfo(x, z).dist < r;
  const blocked = (x: number, z: number, pad = 0): boolean =>
    sc.keepClear.some((k) => Math.hypot(x - k.x, z - k.z) < k.r + pad) || Math.hypot(x - START.x, z - START.z) < 1.4;
  const grassCols: Rgb[] = ["#367f30", "#45963a", "#58aa42", "#2f702b", "#6ab448", "#7dbe4c", "#98be4a"].map(lin);
  const flowerCols: Rgb[] = ["#f5db4c", "#faf4e6", "#7aa8f5", "#f08fb4", "#ad8ce6", "#f5a242", "#eb6856"].map(lin);
  const rosetteCols: Rgb[] = ["#327536", "#3e8940", "#2a6734", "#4f9c44"].map(lin);
  const spikeCols: Rgb[] = ["#5b7be0", "#8a63d6", "#c05ad0", "#e8e8f2", "#4f8ae8"].map(lin);
  const shrubCols: Rgb[] = ["#327236", "#2d6432", "#488a3d", "#3b7c38"].map(lin);
  let cardCount = 0;
  const lowX = (x: number): boolean => x > -58 && x < 58;
  const put = (x: number, z: number, w: number, h: number, color: Rgb, sway: number, kind: number, phaseOverride?: number): void => {
    const y = terrainHeight(x, z) - 0.04;
    const yaw = rand() * Math.PI;
    const phase = phaseOverride ?? rand() * 6.28;
    // GU47 phase 4: the painted tree and cottage shadows the terrain bakes also darken the meadow cards standing in them
    // (the grass hides the ground), so the cast shadows read on the High GU47 look; no rand() draw, so placement is unchanged
    if (shadows && phase4) {
      const occ = blobOcclusion(sc.blobs, x, z);
      if (occ < 1) color = [color[0] * occ, color[1] * occ, color[2] * (occ * 0.5 + 0.5 * Math.sqrt(occ))];
    }
    pushCard(f, x, y, z, w, h, yaw, color, sway, phase, kind);
    pushCard(f, x, y, z, w, h, yaw + Math.PI / 2 + (rand() - 0.5) * 0.4, color, sway, phase + 0.7, kind);
    cardCount += 2;
  };
  const scatter = (count: number, region: { x0: number; x1: number; z0: number; z1: number }, fn: (x: number, z: number) => void, minH = SEA_LEVEL + 0.35, pad = 0.2, streamOk = false): void => {
    let made = 0, tries = 0;
    const n = Math.round(count * density);
    while (made < n && tries++ < n * 8) {
      const x = region.x0 + rand() * (region.x1 - region.x0), z = region.z0 + rand() * (region.z1 - region.z0);
      if (!lowX(x) || terrainHeight(x, z) < minH || blocked(x, z, pad) || (!streamOk && inStream(x, z))) continue;
      fn(x, z);
      made++;
    }
  };
  const onPath = (x: number, z: number, r = 1.0): boolean => Math.abs(z - pathZ(x)) < r && x > -52 && x < 58;
  // grass: slender organic highland meadow tufts, the worn path stays open
  scatter(6500, { x0: -60, x1: 60, z0: -15, z1: 24 }, (x, z) => {
    if (onPath(x, z) && rand() < 0.8) return;
    const tall = 0.8 + 0.45 * Math.sin(x * 0.17) * Math.cos(z * 0.21);
    put(x, z, 0.78 + rand() * 0.44, (0.50 + rand() * 0.44) * tall, grassCols[Math.floor(rand() * grassCols.length)]!, 0.14, FOLIAGE_KIND.grass);
  });
  // low ground-hugging botanical fern & clover herb cover (compact silhouette, zero cardboard wedges)
  scatter(1300, { x0: -60, x1: 60, z0: -15, z1: 24 }, (x, z) => {
    if (onPath(x, z, 0.8)) return;
    put(x, z, 0.64 + rand() * 0.34, 0.36 + rand() * 0.24, rosetteCols[Math.floor(rand() * rosetteCols.length)]!, 0.05, FOLIAGE_KIND.rosette);
  });
  // wild flowers in drifts
  for (let c = 0; c < 85; c++) {
    const cx = -56 + rand() * 112, cz = -12 + rand() * 33;
    const col = flowerCols[Math.floor(rand() * flowerCols.length)]!;
    const alt = flowerCols[Math.floor(rand() * flowerCols.length)]!;
    const r = 2 + rand() * 3.5;
    for (let i = 0; i < Math.round(15 * density); i++) {
      const a = rand() * 6.28, d = Math.sqrt(rand()) * r;
      const x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d * 0.8;
      if (!lowX(x) || terrainHeight(x, z) < SEA_LEVEL + 0.5 || blocked(x, z, 0.1) || inStream(x, z) || onPath(x, z, 0.8)) continue;
      put(x, z, 0.85 + rand() * 0.45, 0.85 + rand() * 0.6, rand() < 0.75 ? col : alt, 0.1, FOLIAGE_KIND.flower);
    }
  }
  // tall flower spikes in a few stands
  for (let c = 0; c < 36; c++) {
    const cx = -56 + rand() * 112, cz = -12 + rand() * 33;
    const col = spikeCols[Math.floor(rand() * spikeCols.length)]!;
    for (let i = 0; i < Math.round(13 * density); i++) {
      const a = rand() * 6.28, d = Math.sqrt(rand()) * 2.4;
      const x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d * 0.8;
      if (!lowX(x) || terrainHeight(x, z) < SEA_LEVEL + 0.5 || blocked(x, z, 0.1) || inStream(x, z) || onPath(x, z, 0.8)) continue;
      put(x, z, 0.8 + rand() * 0.3, 1.5 + rand() * 0.9, col, 0.1, FOLIAGE_KIND.spike);
    }
  }
  scatter(150, { x0: -60, x1: -30, z0: -14, z1: 24 }, (x, z) => put(x, z, 1.05 + rand() * 0.45, 0.68 + rand() * 0.36, grassCols[Math.floor(rand() * 3)]!, 0.11, FOLIAGE_KIND.fern));
  scatter(150, { x0: 36, x1: 60, z0: -12, z1: 24 }, (x, z) => put(x, z, 1.05 + rand() * 0.45, 0.68 + rand() * 0.36, grassCols[Math.floor(rand() * 3)]!, 0.11, FOLIAGE_KIND.fern));
  // reeds along the lake edge and the stream banks
  scatter(160, { x0: -58, x1: 58, z0: -21, z1: -11 }, (x, z) => put(x, z, 0.8 + rand() * 0.4, 1.8 + rand() * 0.9, grassCols[Math.floor(rand() * grassCols.length)]!, 0.16, FOLIAGE_KIND.reed), SEA_LEVEL - 0.15, 0, true);
  for (let i = 0; i < Math.round(160 * density); i++) {
    const seg = Math.floor(rand() * (STREAM_POINTS.length - 1)), u = rand();
    const [ax, az] = STREAM_POINTS[seg]!, [bx, bz] = STREAM_POINTS[seg + 1]!;
    const side = rand() < 0.5 ? -1 : 1, off = 1.2 + rand() * 0.9;
    const x = ax + (bx - ax) * u, z = az + (bz - az) * u + side * off;
    if (blocked(x, z, 0)) continue;
    put(x, z, 0.8 + rand() * 0.4, 1.5 + rand() * 0.9, grassCols[Math.floor(rand() * grassCols.length)]!, 0.16, rand() < 0.65 ? FOLIAGE_KIND.reed : FOLIAGE_KIND.rosette);
  }
  // highland heather & golden gorse clusters: compact low-profile botanical sprays across the meadow
  scatter(330, { x0: -58, x1: 58, z0: -14, z1: 22 }, (x, z) => {
    if (onPath(x, z, 1.4)) return;
    put(x, z, 0.74 + rand() * 0.36, 0.56 + rand() * 0.32, shrubCols[Math.floor(rand() * shrubCols.length)]!, 0.09, FOLIAGE_KIND.shrub);
  }, SEA_LEVEL + 0.4, 1.0);
  const foliageGeometry = geometry.dynamic({
    positions: f32(f.positions),
    normals: f32(f.normals),
    uvs: f32(f.uvs),
    indices: new Uint32Array(f.indices),
    attributes: {
      tint: { itemSize: 3, data: f32(f.tint) }, sway: { itemSize: 1, data: f32(f.sway) }, phase: { itemSize: 1, data: f32(f.phase) }, kind: { itemSize: 1, data: f32(f.kind) }
    }
  });
  builder.add(geometry.custom(foliageGeometry, { name: "foliage", material: material.custom(windSpec(phase4)) }).runtime({ id: lit("foliage") }));

  // Living-world highland meadow: 14,000-blade interactive GPU grass + botanical multi-species groves + soaring bird flock
  const botanicalIds: string[] = [];
  const interactiveGrass = !original ? createMeadowInteractiveGrass(density) : null;
  const birdFlock = !original ? createHighlandBirdFlock(Math.max(8, Math.round(18 * density))) : null;
  const livingWorlds = createBellkeeperLivingWorlds(density);
  if (interactiveGrass) {
    builder.add(interactiveGrass.node);
    for (const groveNode of buildHillsideGroveNodes(options.reducedMotion?.() === true, shadows, botanicalIds)) {
      builder.add(groveNode);
    }
  }
  if (birdFlock) {
    builder.add(birdFlock.node);
  }
  for (const livingNode of livingWorlds.nodes) {
    builder.add(livingNode);
  }
  const initialDaylight = frameOfKey(DAYLIGHT_KEYS[options.daylightKey ?? 0] ?? DAYLIGHT_KEYS[0]!);
  const valleyV64 = !original
    ? createValleyV64Enhancements({
        sunDir: initialDaylight.sunDir,
        lanterns: sc.lanterns,
        quality: options.quality ?? "high"
      })
    : null;
  if (valleyV64) {
    for (const v64Node of valleyV64.nodes) {
      builder.add(v64Node);
    }
  }

  /* ---- the stream: a ribbon of water laid in the carved bed ---- */
  {
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    streamRibbon().forEach((s, i) => {
      const nx = -s.dz * s.halfWidth, nz = s.dx * s.halfWidth;
      pos.push(s.x - nx, s.y, s.z - nz, s.x + nx, s.y, s.z + nz);
      uv.push(0, s.run, 1, s.run);
      if (i > 0) { const b = (i - 1) * 2; idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); }
    });
    builder.add(geometry.custom(geometry.dynamic({ positions: f32(pos), normals: f32(pos.map((_, i) => (i % 3 === 1 ? 1 : 0))), uvs: f32(uv), indices: new Uint32Array(idx) }), { name: "stream", material: material.custom(streamSpec(original ? 0 : 1)) }).runtime({ id: lit("stream") }));
  }

  /* ---- white water at the stream's stones, splashes and footprints ---- */
  const trail = original ? null : createWaterTrail(terrain, material.custom(paintSpec(phase4)), { low: options.quality === "low", reducedMotion: options.reducedMotion?.() === true });
  if (trail) {
    addStreamStones(sc.props);
    lit(PRINTS_ID);
    for (const trailNode of trail.nodes) builder.add(trailNode);
  }
  /* ---- petals and grass thrown up by her steps ---- */
  const kick = trail ? new MeadowKick(trail.water.tier) : null;
  if (kick) builder.add(kick.node());

  /* ---- merged scenery ---- */
  builder.add(geometry.custom(dynamic(sc.props), { name: "scenery", material: material.custom(propSpec(false, phase4)) }).runtime({ id: lit("props") }));
  if (set.cottage) {
    builder.add((IDOL_MODELS ? idolSailsNode("sails", [sc.windmillHub.x, sc.windmillHub.y, sc.windmillHub.z], shadows, shadows) : null)
      ?? createWindmillSailsNode({ name: "windmill-sails", id: "sails", position: [sc.windmillHub.x, sc.windmillHub.y, sc.windmillHub.z], castShadow: shadows, receiveShadow: shadows }));
  } else {
    builder.add(geometry.custom(dynamic(sc.sails), { name: "windmill-sails", material: material.custom(propSpec(shadows, phase4)) }).runtime({ id: lit("sails") }));
  }
  builder.add(geometry.custom(dynamic(sc.bellMesh), { name: "bell", material: material.custom(propSpec(false, phase4)) }).runtime({ id: lit("bell") }));
  if (!set.boat) builder.add(geometry.custom(dynamic(sc.boat), { name: "boat", material: material.custom(propSpec(false, phase4)) }).runtime({ id: lit("boat") }));
  addStaticModels(builder, sc, set, shadows, !original, botanicalIds);
  LETTERS.forEach((_, i) => {
    if (!set.letter) builder.add(geometry.custom(dynamic(sc.envelope), { name: `letter-${i}`, material: material.custom(propSpec(false, phase4)) }).runtime({ id: lit(`letter-${i}`) }));
    builder.add(geometry.custom(geometry.dynamic(quad(1.5)), { name: `letter-glow-${i}`, material: material.custom(glowSpec(lin("#ffe9a0"), 1.5, i * 2.1)) }).runtime({ id: lit(`letter-glow-${i}`) }));
    builder.add(geometry.custom(geometry.dynamic(beam(0.5, 12)), { name: `letter-beam-${i}`, material: material.custom(shaftSpec(i * 3.7, 0.2)) }).runtime({ id: lit(`letter-beam-${i}`) }));
  });
  builder.add(geometry.custom(geometry.dynamic(quad(2.4)), { name: "bell-glow", material: material.custom(glowSpec(lin("#ffd37a"), 0.0, 4.2)) }).runtime({ id: lit("bell-glow") }));
  sc.lanterns.forEach((_, i) => {
    builder.add(geometry.custom(geometry.dynamic(quad(1.5)), { name: `lantern-glow-${i}`, material: material.custom(glowSpec(lin("#ffbf66"), 1.0, 1.3 + i)) }).runtime({ id: lit(`lantern-glow-${i}`) }));
  });

  /* ---- traveller and contact shadow ---- */
  if (!set.hero) builder.add(geometry.custom(dynamic(sc.traveller, true), { name: "traveller", material: material.custom(travellerSpec()) }).runtime({ id: lit("traveller") }));
  builder.add(geometry.custom(geometry.dynamic(ground(0.8)), { name: "traveller-shadow", material: material.custom(blobSpec()) }).runtime({ id: "shadow" }));
  // WW47-A1 (GU47 phase 4): the GU47 look flies the WP-36 paper kite in place of the wisp; `?look=original` keeps the wisp
  const kite = phase4 && set.kite === true;
  if (!set.wisp && !kite) builder.add(geometry.custom(dynamic(sc.wisp), { name: "wisp", material: material.custom(propSpec(false, phase4)) }).runtime({ id: lit("wisp") }));
  addAnimatedModels(builder, { ...set, kite }, LETTERS.length, shadows, !original);
  if (kite) {
    builder.add(geometry.custom(geometry.dynamic(threadRibbon(16)), { name: "kite-thread", material: material.custom(threadSpec()) }).runtime({ id: lit("kite-thread") }));
  } else {
    builder.add(geometry.custom(geometry.dynamic(quad(1.1)), { name: "wisp-glow", material: material.custom(glowSpec(lin("#b78cff"), 1.1, 2.7)) }).runtime({ id: lit("wisp-glow") }));
  }

  /* ---- golden-hour raking meadow shafts & bell harmonic resonance shimmer (High GU47 only) ---- */
  const hasHighVfx = !original && options.quality !== "low";
  const MEADOW_SHAFTS: readonly [number, number, number][] = [[-18, 9.2, -2.5], [11, 9.6, 1.5], [41, 10.2, 2.2]];
  if (hasHighVfx) {
    MEADOW_SHAFTS.forEach((pos, i) => {
      builder.add(geometry.custom(geometry.dynamic(beam(2.4, 16)), {
        name: `meadow-shaft-${i}`,
        position: pos,
        rotation: [0.08, 0.36 - i * 0.08, -0.44],
        material: material.custom(shaftSpec(1.1 + i * 2.4, 0.04))
      }).runtime({ id: lit(`meadow-shaft-${i}`) }));
    });
    builder.add(effects.flipbook({
      name: "bell-resonance-ripple",
      sprite: "ring-thin",
      frameRate: 18,
      size: 3.4,
      intensity: 1.25,
      loop: true,
      blend: "additive",
      color: "#ffe29a",
      position: [sc.bellHang.x, sc.bellHang.y - 0.38, sc.bellHang.z + 0.16]
    }).runtime({ id: "bell-ripple" }));
    builder.add(geometry.custom(geometry.dynamic(ground(2.3)), {
      name: "bell-ripple-ground",
      position: [BELL.x, terrainHeight(BELL.x, BELL.z) + 0.08, BELL.z],
      material: material.custom(bellRippleSpec())
    }).runtime({ id: "bell-ripple-ground" }));
  }

  /* ---- floating sunlit dandelion seeds & golden pollen motes ---- */
  {
    const n = Math.round(380 * density);
    const pos: number[] = [], uv: number[] = [], tint: number[] = [], idx: number[] = [];
    for (let i = 0; i < n; i++) {
      const x = -56 + rand() * 112, z = -14 + rand() * 36;
      const y = Math.max(terrainHeight(x, z), SEA_LEVEL) + 0.55 + rand() * 7.5;
      const seed = rand();
      const size = seed > 0.56 ? 0.20 + rand() * 0.22 : 0.11 + rand() * 0.16;
      const b = pos.length / 3;
      for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]] as const) { pos.push(x, y, z); uv.push(u, v); tint.push(seed, size, 0); }
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    builder.add(geometry.custom(geometry.dynamic({ positions: f32(pos), normals: f32(pos.map(() => 0)), uvs: f32(uv), indices: new Uint32Array(idx), attributes: { tint: { itemSize: 3, data: f32(tint) } } }), { name: "pollen", material: material.custom(moteSpec()) }).runtime({ id: lit("motes") }));
  }

  /* ---- post ---- */
  if (original) {
    // the 4.6 post: a gentle bloom for the glow, a saturated grade and a light vignette
    builder
      .add(effects.bloom({ name: "bloom", intensity: 0.32, threshold: 1.05, scatter: 0.55 }))
      .add(effects.colorGrade({ name: "grade", contrast: 1.12, saturation: 1.28 }))
      .add(effects.vignette({ name: "vignette", intensity: 0.1, smoothness: 0.8 }));
  } else {
    // WW47-P1: dusk and night keep the softer gouache palette (warm bloom on the glows, umber vignette); phase 3 gives
    // daylight a clean post (lookPostFor). The scene authors the boot key's post; `bind` patches it when the light crosses.
    const post = lookPostFor(options.daylightKey ?? 0);
    const duskBoot = isDuskKey(options.daylightKey ?? 0);
    builder
      // Luminous alpine valley aerial perspective (starts at 95 m so the far ridges recede cleanly in blue-gold air without milky wash)
      .add(effects.fog({ name: "valley-fog", mode: "linear", color: "#a8cde0", near: 95, far: 500, maxOpacity: 0.28 }))
      .add(effects.bloom({ name: "bloom", ...post.bloom, knee: 0.35, clampLuminance: 8 }))
      .add(effects.colorGrade({ name: "grade", ...post.grade, temperature: duskBoot ? 0.12 : 0.06, shadows: [0.95, 0.97, 1.05], highlights: [1.04, 1.01, 0.96] }))
      .add(effects.vignette({ name: "vignette", ...post.vignette }));
    if (options.quality !== "low") {
      // 6.0 uplift: production-strength grounding (contact shadows, GTAO on the cottage, fences, props and grass roots)
      builder.add(effects.contactShadows({ length: 0.6, thickness: 0.12, steps: 16, intensity: 1, lights: "sun" }));
      builder.add(effects.ambientOcclusion({ name: "valley-ao", intensity: 1.5, radius: 1.4, falloff: 0.8, multiBounce: false }));
      builder.add(effects.screenSpaceReflections({ name: "tarn-ssr", intensity: 0.3, maxDistance: 32, roughness: 0.16, thickness: 0.25 }));
      const bootShafts = shaftPatch(DAYLIGHT_KEYS[options.daylightKey ?? 0]?.godRays ?? 0);
      if (bootShafts) {
        builder.add(effects.godRays({ name: "meadow-shafts", source: "sun", intensity: bootShafts.intensity, decay: 0.94, samples: 48, color: "#ffe7bd", density: bootShafts.godRayDensity, medium: 0.16 }));
      }
      builder.add(effects.filmGrain({ name: "paper grain", intensity: post.grain }));
    }
  }

  const propTriangles = sc.props.indices.length / 3;
  return {
    scene: builder,
    foliageCards: cardCount,
    bind(app: AuraApp): WorldRuntime {
      const handles = new Map<string, ReturnType<AuraApp["nodes"]["require"]>>();
      const node = (id: string) => {
        let h = handles.get(id);
        if (!h) handles.set(id, (h = app.nodes.require(id)));
        return h;
      };
      const heroAnim = set.hero ? createHeroAnimator(app) : null;
      // the rigged Idol hero plays captured clips whose hips already bob, lean and sway in step: no node-level stride motion
      const idolHeroMotion = Boolean(heroAnim && app.nodes.get?.("hero-idol"));
      // WW47-AN2: procedural Bellkeeper head gaze turns gently toward nearby letters and the sanctuary bell.
      const heroActor = !original && set.hero ? node("hero") as ReturnType<typeof node> & { readonly animation?: AuraActorAnimationApi } : null;
      let gazeTarget: string | null = null;
      let disposeGaze: (() => void) | null = null;
      let gazeYaw = 0, gazePitch = 0;
      const clearGaze = (): void => { disposeGaze?.(); disposeGaze = null; gazeTarget = null; gazeYaw = 0; gazePitch = 0; };
      const updateGaze = (state: WindState, hy: number, curYaw: number, dtSec: number, onBoat: boolean): void => {
        const near = !original && !onBoat ? nearbyInteraction(state.pos, state.found) : { letter: -1, bell: false };
        const id = near.letter >= 0 ? `letter-${near.letter}` : near.bell ? "bell" : null;
        let goalYaw = 0, goalPitch = 0;
        if (id) {
          const letter = near.letter >= 0 ? LETTERS[near.letter] : undefined;
          const target: [number, number, number] = letter
            ? [letter.x, terrainHeight(letter.x, letter.z) + 1.35, letter.z]
            : [sc.bellHang.x, sc.bellHang.y, sc.bellHang.z];
          const dx = target[0] - state.pos.x;
          const dy = target[1] - (hy + 2.25);
          const dz = target[2] - state.pos.z;
          let relYaw = Math.atan2(dx, dz) - curYaw;
          while (relYaw > Math.PI) relYaw -= Math.PI * 2;
          while (relYaw < -Math.PI) relYaw += Math.PI * 2;
          if (Math.abs(relYaw) < 1.95) {
            goalYaw = Math.max(-0.62, Math.min(0.62, relYaw * 0.72));
            goalPitch = Math.max(-0.32, Math.min(0.32, -Math.atan2(dy, Math.max(0.4, Math.hypot(dx, dz))) * 0.65));
          }
          if (id !== gazeTarget) {
            disposeGaze?.();
            disposeGaze = null;
            const animation = heroActor?.animation;
            if (animation?.ik && animation.socket("neck").valid && animation.socket("Head").valid && animation.socket("headfront").valid) {
              disposeGaze = animation.ik.add({
                kind: "look-at", target, forwardAxis: "+y", yawLimitDeg: 175, pitchLimitDeg: 35,
                bones: [{ bone: "neck", weight: 0.2 }, { bone: "Head", weight: 0.8 }, { bone: "headfront", weight: 0 }],
                halfLife: options.reducedMotion?.() ? 0.45 : 0.15
              });
            }
            gazeTarget = id;
          }
        } else if (gazeTarget !== null) {
          disposeGaze?.();
          disposeGaze = null;
          gazeTarget = null;
        }
        const halfLife = options.reducedMotion?.() ? 0.45 : 0.15;
        const gk = dtSec > 0 ? 1 - Math.pow(0.5, dtSec / halfLife) : 1;
        gazeYaw += (goalYaw - gazeYaw) * gk;
        gazePitch += (goalPitch - gazePitch) * gk;
      };
      if (set.bell) node("bell").setVisible(false);
      if (hasHighVfx) {
        node("bell-ripple").setVisible(false);
        node("bell-ripple-ground").setVisible(false);
      }
      const impactRig = createImpactRig({ reducedMotion: options.reducedMotion?.() === true });
      const handMat = new Float32Array(16);
      const cam = app.camera;
      if (!cam) throw new Error("where-the-wind-wanders-port: the app exposes no camera controller");
      const look = { x: START.x + 2, y: 2.2, z: START.z - 3.5 };
      // WW47-C2: the eased walk lead (world xz) and the previous traveller position it is measured from
      const lead = { x: 0, z: 0, px: START.x, pz: START.z };
      // follow-camera boom fraction kept clear of the cottages and windmill (GU47 look only; presentation)
      // buildings and tree crowns: the lens pulls in rather than sit in a crown (shore letter GPU QA)
      const camFixed = [...structureObstacles(), ...sailObstacles(sc.windmillHub)];
      const camCrowns = canopyObstacles(sc.canopies);
      let crownRise = 0;
      // the voyage camera keeps out of the tower and from in front of the turning sails (results card GPU QA); it rides
      // EPILOGUE_CAMERA_RISE above the tree tops already, so crowns are left out (they would flicker the pull-in)
      const voyageObstacles = [...structureObstacles(), ...sailObstacles(sc.windmillHub, VOYAGE_SAIL_KEEP_OUT)];
      // the portrait voyage rides lower (closer to the keeper), so it keeps clear of the crowns too
      const portraitVoyageObstacles = [...voyageObstacles, ...canopyObstacles(sc.canopies)];
      let voyageCut = false;
      let voyageEye: [number, number, number] | null = null;
      let boomFrac = 1;
      let lastFound = -1;
      let bodyDrive = 0, footCell = -1;
      let yaw = 0, gait = 0, walkAmt = 0, lastX = START.x, lastZ = START.z, lastStep = -1, lastStepTime = -1;
      let epilogue: number | null = null;
      let bellAngle = 0, bellRingAt = -1, wasBellComplete = false;
      let swayTime = 0, lastTime = 0;
      const wisp = { x: START.x - 1.1, y: 2.4, z: START.z + 0.6 };
      /** WW47-A1/AN1: the kite rides downwind of the traveller, its face turned toward the view, bobbing and rolling with the gust; a catenary linen thread links RightHand to the kite bridle. */
      const kitePos = { x: Number.NaN, y: 0, z: 0 };
      const poseKite = (hx: number, hy: number, hz: number, t: number, onBoat: boolean): void => {
        node("kite").setVisible(!onBoat);
        const thread = node("kite-thread");
        thread.setVisible(!onBoat);
        if (onBoat) return;
        const g = gustAt(hx, hz, t);
        const m = motion();
        const reach = KITE_FLIGHT.downwind * (0.85 + 0.1 * g);
        const tx = hx + WIND_DIR[0] * reach + 0.5 * m * Math.sin(t * 0.7);
        const tz = hz + WIND_DIR[1] * reach;
        const ty = hy + KITE_FLIGHT.up + 0.35 * m * Math.sin(t * 1.3) + 0.25 * (g - 1);
        if (Number.isNaN(kitePos.x)) { kitePos.x = tx; kitePos.y = ty; kitePos.z = tz; }
        else { kitePos.x += (tx - kitePos.x) * 0.06; kitePos.y += (ty - kitePos.y) * 0.06; kitePos.z += (tz - kitePos.z) * 0.06; }
        const upwindYaw = Math.atan2(-WIND_DIR[0], -WIND_DIR[1]);
        const yawK = upwindYaw + Math.sign(-upwindYaw) * (KITE_FLIGHT.towardViewDeg * Math.PI) / 180 + 0.1 * m * Math.sin(t * 0.9);
        const [krx, kry, krz] = eulerZYXFromYawPitchRoll(
          yawK,
          -0.35 - 0.06 * m * Math.sin(t * 1.7),
          0.14 * m * Math.sin(t * 1.1 + 0.4 * g)
        );
        node("kite").setPosition(kitePos.x, kitePos.y, kitePos.z).setRotation(krx, kry, krz);
        const handLocal = heroAnim ? ((IDOL_MODELS ? idolBellkeeperRightHand() : null) ?? computeBellkeeperRightHandLocal(heroAnim.pose)) : [-0.28, 1.48, 0.22] as const;
        let ax = hx + handLocal[0] * Math.cos(yaw) + handLocal[2] * Math.sin(yaw);
        let ay = hy + handLocal[1];
        let az = hz - handLocal[0] * Math.sin(yaw) + handLocal[2] * Math.cos(yaw);
        const handSock = heroActor?.animation?.socket("RightHand");
        if (handSock?.valid) {
          const m4 = handSock.worldMatrix(handMat);
          ax = m4[12]!;
          ay = m4[13]!;
          az = m4[14]!;
        }
        const sag = Math.max(0.18, 0.5 + 0.12 * m * Math.sin(t * 1.4) - 0.12 * (g - 1));
        thread.setPosition(hx, hy, hz);
        thread.setUniform?.("windTime", t);
        thread.setUniform?.("threadAnchor", [ax, ay, az]);
        thread.setUniform?.("threadTip", [kitePos.x, kitePos.y - 0.1, kitePos.z]);
        thread.setUniform?.("threadSag", sag);
      };
      const allUniformNodes = ["foliage", "sea", "sky", "props", "motes", "stream", "terrain", ...(trail ? [PRINTS_ID] : [])];
      // WW47-L1: one daylight state for every painted program, eased over 6 s between story keys
      const daylight = createDaylightDriver({ original });
      daylight.snap(options.daylightKey ?? 0);
      if (!original) {
        node("sky").setUniform?.("skyPainted", 1);
        node("foliage").setUniform?.("gustAmt", 1);
        for (const id of daylightIds) node(id).setUniform?.("paintAmt", 1);
      }
      // WW47-V1..V3: the wind's particles and the event bursts (none on Low or under ?look=original)
      const vfx = original ? null : createWindVfx(app, { low: options.quality === "low", reducedMotion: () => motion() < 1, reducedFlash: () => motion() < 1, chimney: sc.chimney ? [sc.chimney.x, sc.chimney.y, sc.chimney.z] : null });
      const sequencer = createCameraSequencer({ reducedMotion: () => original || options.sequences !== true || motion() < 1 });
      let seqComplete = false;
      let vfxFound = 0, vfxComplete = false, vfxHop = "idle", vfxTime = -1, vfxLantern = 1, sailAngle = 0;
      let feelFound = 0, feelComplete = false;
      // Portrait only (phoneView.ts): shorter sails, calmer grass, and no tree between the lens and the keeper.
      let phoneShown = false, cottagesToned = false;
      /** False while a cottage is still loading: a model takes a tint only once it is there. */
      const toneCottages = (on: boolean): boolean => {
        const models = sc.placements.cottages.map((_, i) => app.nodes.get(`cottage-${i}`)?.materials);
        if (models.some((m) => !m || m.inspectMaterials().length === 0)) return false;
        for (const m of models) m!.setMaterialOverrides(on ? [{ color: COTTAGE_TINT, colorMode: "multiply" }] : []);
        return true;
      };
      const pathTrees = botanicalIds.filter((id) => id.startsWith("flora-botanical-"));
      const clearTrees = (toKeeper: number): void => { for (const id of pathTrees) app.nodes.get(id)?.setUniform?.("u_nearClear", toKeeper); };
      let trailHop: WindState["hop"]["phase"] = "idle";
      let shownDaylight: DaylightFrame | null = null;
      // phase 3: dusk-ness of the shown light (post table and storybook framing), and the eased framing amount
      let shownDusk = isDuskKey(options.daylightKey ?? 0);
      let story = shownDusk ? 1 : 0;
      // WP-27: depthOfField and motionBlur stay disabled across title, play, and epilogue for crisp sculpted silhouettes.
      const applyStoryPost = (_eye: readonly number[], _target: readonly number[]): void => {};
      // WW47-P2: raking meadow shafts follow the daylight `godRays` level on High (off on the moonlit voyage)
      const shafts = SHAFTS_ENABLED && !original && options.quality !== "low";
      let shownShaft: string | null = null;
      const applyDaylight = (f: DaylightFrame): void => {
        if (f === shownDaylight) return;
        shownDaylight = f;
        for (const id of daylightIds) writeDaylightUniforms(node(id), f);
        const sky = node("sky");
        sky.setUniform?.("skyHorizon", f.skyHorizon);
        sky.setUniform?.("skyMid", f.skyMid);
        sky.setUniform?.("skyZenith", f.skyZenith);
        sky.setUniform?.("cloudTint", f.cloudTint);
        sky.setUniform?.("starAmt", f.stars);
        if (!original) sky.setUniform?.("clearSky", f.clearSky);
        const sea = node("sea");
        sea.setUniform?.("skyHorizon", f.skyHorizon);
        sea.setUniform?.("skyMid", f.skyMid);
        sea.setUniform?.("skyZenith", f.skyZenith);
        sea.setUniform?.("cloudTint", f.cloudTint);
        if (!original) sea.setUniform?.("clearSky", f.clearSky);
        const stream = node("stream");
        stream.setUniform?.("skyHorizon", f.skyHorizon);
        stream.setUniform?.("skyMid", f.skyMid);
        stream.setUniform?.("skyZenith", f.skyZenith);
        syncBotanicalTreeDaylight(app, botanicalIds, f);
        if (original) return;
        // WW47-L4: the engine sun follows the day (E-B setLight); its direction is the uniform's, negated (light travel)
        node("sun").setLight?.({ direction: [-f.sunDir[0], -f.sunDir[1], -f.sunDir[2]], color: linearToHex(f.sunColor), intensity: f.engineSunIntensity });
        node("sky-fill").setLight?.({ color: linearToHex(f.hemiSky), intensity: HEMI_INTENSITY });
        app.lighting?.setEnvironmentIntensity?.(f.envIntensity / VALLEY_IBL_INTENSITY);
        const dusk = isDuskKey(daylight.target);
        if (dusk !== shownDusk) {
          shownDusk = dusk;
          applyLookPost(app, lookPostFor(daylight.target), options.quality !== "low", dusk);
          node("traveller-fill").setLight?.({ intensity: dusk ? 0 : TRAVELLER_FILL.intensity });
        }
        if (shafts && hasHighVfx) {
          const patch = shaftPatch(f.godRays);
          const token = patch ? patch.godRayDensity.toFixed(2) : "off";
          if (token !== shownShaft) {
            for (let i = 0; i < MEADOW_SHAFTS.length; i++) {
              const shaftNode = node(`meadow-shaft-${i}`);
              shaftNode.setVisible(patch !== null);
              if (patch) shaftNode.setUniform?.("shaftOpacity", (0.22 + 0.04 * i) * f.godRays);
            }
            shownShaft = token;
          }
        }
        sc.lanterns.forEach((_, i) => {
          node(`lantern-light-${i}`).setLight?.({ intensity: LANTERN_PEAK * f.lanterns });
          // the halo ramps with the light: 0.5 in daylight to 1.6 at dusk (WW47-L5 lantern crop >= 1.5x found 0)
          node(`lantern-glow-${i}`).setUniform?.("glowAmount", 0.5 + 1.1 * f.lanterns);
        });
      };
      return {
        foliageCards: cardCount,
        rails: sceneColliders.rails,
        stats: { trees: sc.treeCount, propTriangles, foliageTriangles: f.indices.length / 3, terrainTriangles: terrain.indices.length / 3 },
        get nodeCount() { return handles.size; },
        get bellAngle() { return bellAngle; },
        setEpilogue(seconds) { epilogue = seconds; if (seconds === null) voyageEye = null; },
        cutToVoyage() { voyageCut = true; },
        snap(state) { sequencer.skip(); clearGaze(); impactRig.reset(); bellRingAt = -1; wasBellComplete = state.complete; heroAnim?.reset(state.pos.x, state.pos.z); look.x = state.pos.x + 2; look.y = terrainHeight(state.pos.x, state.pos.z) + 1.8; look.z = state.pos.z - 3.5; lead.x = 0; lead.z = 0; lead.px = state.pos.x; lead.pz = state.pos.z; boomFrac = 1; epilogue = null; },
        get daylight() { return daylight.frame; },
        get sequence() { return sequencer.active; },
        playSequence(id) { sequencer.start(id); },
        skipSequence() { sequencer.skip(); },
        reset() {
          daylight.snap(options.daylightKey ?? 0);
          clearGaze();
          impactRig.reset();
          if (hasHighVfx) {
            node("bell-ripple").setVisible(false);
            node("bell-ripple-ground").setVisible(false);
          }
          interactiveGrass?.reset();
          trail?.reset();
          kick?.reset();
          sequencer.skip(); seqComplete = false;
          vfxFound = 0; vfxComplete = false; vfxHop = "idle"; vfxTime = -1;
          feelFound = 0; feelComplete = false; bellRingAt = -1; wasBellComplete = false;
          look.x = START.x + 2; look.y = 2.2; look.z = START.z - 3.5;
          lastFound = -1; lastX = START.x; lastZ = START.z; lastStep = -1; lastStepTime = -1; heroAnim?.reset(START.x, START.z, 0); bodyDrive = 0; footCell = -1; gait = 0; walkAmt = 0; yaw = 0; epilogue = null; wisp.x = START.x - 1.1; wisp.y = 2.4; wisp.z = START.z + 0.6;
        },
        update(state, dt, time, aspect) {
          applyDaylight(daylight.update(options.daylightKey ?? daylightKeyFor({ found: state.found.length, complete: state.complete, epilogue: epilogue !== null }), dt));
          const { x, z } = state.pos;
          const y = terrainHeight(x, z);
          const hop = state.hop.height;
          if (state.complete && !wasBellComplete) bellRingAt = time;
          wasBellComplete = state.complete;
          // gait follows distance travelled; the contact shadow stays on the ground
          const moved = Math.hypot(x - lastX, z - lastZ);
          if (state.step !== lastStep) {
            // the time since the previous step change, not the frame time: a frame may be shorter than a step on a 120 Hz display
            const sinceStep = lastStepTime < 0 ? dt : time - lastStepTime;
            const speed = sinceStep > 0 ? moved / sinceStep : 0;
            walkAmt += ((speed > 0.4 ? 1 : 0) - walkAmt) * Math.min(1, sinceStep * 10);
            lastX = x; lastZ = z; lastStep = state.step; lastStepTime = time;
          }

          gait = state.stride * Math.PI * 2;
          const targetYaw = FACING_YAW[state.facing] ?? 0;
          let dy = targetYaw - yaw;
          while (dy > Math.PI) dy -= Math.PI * 2;
          while (dy < -Math.PI) dy += Math.PI * 2;
          yaw += dy * Math.min(1, dt * 14);
          const air = state.hop.phase === "air" ? 1 : state.hop.phase === "takeoff" ? 0.4 : 0;
          const squash = state.hop.phase === "takeoff" ? -0.08 : state.hop.phase === "landing" ? -0.1 : state.hop.phase === "air" ? 0.06 : 0;
          const onBoat = epilogue !== null;
          // wind sway runs on its own clock so reduced motion can slow it without touching the sim or the camera
          swayTime += Math.max(0, Math.min(0.25, time - lastTime)) * motion();
          if (time < lastTime) swayTime = time;
          lastTime = time;
          updateGaze(state, y + hop, yaw, Math.max(0, Math.min(0.25, dt)), onBoat);
          const bellRingAmt = bellRingAt >= 0 && time >= bellRingAt ? Math.max(0, 1 - (time - bellRingAt) / 2.6) : 0;

          const tr = node(set.hero ? "hero" : "traveller");
          if (onBoat) {
            const b = boatPose(epilogue!);
            tr.setPosition(b.x, b.y + 0.55, b.z - 0.3).setRotation(0, b.yaw, 0);
            syncIdolBellkeeperBody((id) => app.nodes.get?.(id), [b.x, b.y + 0.55, b.z - 0.3], [0, b.yaw, 0]);
            if (!heroAnim) tr.setUniform?.("windTime", time);
            node("shadow").setPosition(b.x, -10, b.z);
          } else {
            // secondary motion from the stride phase (bob, lean, roll), on the hero node only; the sim position is untouched
            bodyDrive = followDrive(bodyDrive, heroAnim && state.hop.phase === "idle" ? heroAnim.speed / STRIDE_SPEED.Walk : 0, dt);
            const bm = heroAnim && !original && !idolHeroMotion ? bodyMotion(heroAnim.cycle, bodyDrive) : NO_MOTION;
            const [hrx, hry, hrz] = eulerZYXFromYawPitchRoll(yaw, bm.pitch, bm.roll);
            tr.setPosition(x, y + hop + bm.bob, z).setRotation(hrx, hry, hrz);
            // the rigged Idol body is top-level (a skinned node ignores the moving group): it takes the same world pose
            syncIdolBellkeeperBody((id) => app.nodes.get?.(id), [x, y + hop + bm.bob, z], [hrx, hry, hrz]);
            node("shadow").setPosition(x, y + 0.06, z).setScale((1 - 0.35 * Math.min(1, hop / 1.2)) * (1 + 0.5 * bm.bob));
            // a foot plants: a few grass specks at the heel (same footfall cell as the footstep sound)
            const cell = footstepCell(state.stride);
            if (vfx && heroAnim && !original && state.moved && state.hop.phase === "idle" && cell !== footCell && footCell >= 0) vfx.footfall([x, y + 0.05, z], streamInfo(x, z).dist < 1.6 || y < SEA_LEVEL + 0.15);
            if (trail && state.moved && state.hop.phase === "idle" && cell !== footCell && footCell >= 0) { trail.step(x, z, targetYaw); kick?.kick(x, z, targetYaw); }
            footCell = cell;
            if (!original) node("traveller-fill").setPosition(x, y + hop + TRAVELLER_FILL.up, z + TRAVELLER_FILL.toward);
          }
          if (heroAnim) {
            heroAnim.update({
              x,
              z,
              airborne: state.hop.phase !== "idle",
              onBoat,
              time,
              windTime: swayTime,
              gust: gustAt(x, z, swayTime),
              hopPhase: state.hop.phase,
              bellRing: bellRingAmt * motion(),
              lookYaw: gazeYaw,
              lookPitch: gazePitch
            });
          } else tr.setScale(1.3);
          if (!heroAnim) {
            tr.setUniform?.("gait", gait);
            tr.setUniform?.("walkAmt", onBoat ? 0 : walkAmt);
            tr.setUniform?.("hopAmt", air);
            tr.setUniform?.("squash", squash);
            tr.setUniform?.("windTime", time);
          }
          for (const id of allUniformNodes) node(id).setUniform?.("windTime", id === "foliage" || id === "props" ? swayTime : time);
          if (hasHighVfx) {
            for (let i = 0; i < MEADOW_SHAFTS.length; i++) node(`meadow-shaft-${i}`).setUniform?.("windTime", time);
          }
          node("foliage").setUniform?.("playerPos", [x, y, z]);
          node("props").setUniform?.("playerPos", [x, y, z]);
          if (interactiveGrass && !onBoat) {
            const walkDx = Math.sin(yaw);
            const walkDz = Math.cos(yaw);
            interactiveGrass.update(app, x, z, walkDx, walkDz, state.moved || moved > 0.01, dt, swayTime, daylight.frame);
          }
          birdFlock?.update(app, swayTime, motion(), daylight.frame);
          livingWorlds.update(app, dt, motion(), daylight.frame);
          // GU47 phase 4: the traveller's traced shadow on the grass and the ground (High GU47 look only; 0 keeps 4.6)
          node("terrain").setUniform?.("playerPos", [x, y, z]);
          node("foliage").setUniform?.("heroShadowAmt", heroShadow);
          node("terrain").setUniform?.("heroShadowAmt", heroShadow);
          // the companion wisp drifts after the traveller
          const wk = 1 - Math.exp(-3.5 * dt);
          wisp.x += (x - 1.1 - wisp.x) * wk; wisp.z += (z + 0.6 - wisp.z) * wk; wisp.y += (y + hop * 0.6 + 2.0 + 0.18 * Math.sin(time * 2.4) - wisp.y) * wk;
          if (kite) poseKite(x, y + hop * 0.4, z, swayTime, onBoat);
          else {
            node("wisp").setPosition(wisp.x, wisp.y, wisp.z);
            const wg = node("wisp-glow");
            wg.setPosition(wisp.x, wisp.y, wisp.z);
            wg.setUniform?.("windTime", time);
          }
          // WW47-AN1: the sails turn with the gust at the hub (calm 0.38 rad/s, up to 2.5x in a gust; 0.3x under reduced motion)
          if (original) sailAngle = time * 0.38;
          else sailAngle += Math.max(0, Math.min(0.25, dt)) * 0.38 * gustAt(sc.windmillHub.x, sc.windmillHub.z, time) * motion();
          node("sails").setPosition(sc.windmillHub.x, sc.windmillHub.y, sc.windmillHub.z).setRotation(0, 0, sailAngle);
          if (!original && phoneShown !== isPortrait(aspect)) {
            phoneShown = isPortrait(aspect);
            if (set.cottage && IDOL_MODELS) node("sails").setScale(phoneShown ? PORTRAIT_SAIL_SCALE : 1);
            for (const id of ["foliage", "meadow-interactive-grass"]) app.nodes.get(id)?.setUniform?.("turfCalm", phoneShown ? TURF_CALM : 0);
            if (!phoneShown) clearTrees(0);
            trail?.setPhone(phoneShown);
            if (kick) kick.petalShade = phoneShown ? PETAL_SHADE : 1;
          }
          if (cottagesToned !== phoneShown && set.cottage && IDOL_MODELS && toneCottages(phoneShown)) cottagesToned = phoneShown;
          // Visual-only harmonic resonance feel on real frame dt (sim state is untouched)
          if (!original) {
            if (state.found.length > feelFound) impactRig.trigger({ trauma: 0.045, fovKickDeg: 0.45 });
            if (state.complete && !feelComplete) impactRig.trigger({ freezeSeconds: 0.035, trauma: 0.16, fovKickDeg: 1.8 });
            feelFound = state.found.length;
            feelComplete = state.complete;
          }
          const impact = !original ? impactRig.step(Math.max(0, Math.min(0.25, dt))) : null;
          if (trail) {
            if (state.hop.phase === "landing" && trailHop !== "landing") { trail.land(x, z); kick?.kick(x, z, targetYaw, 2); }
            trailHop = state.hop.phase;
            node(PRINTS_ID).setUniform?.("playerPos", [x, y, z]);
            node(PRINTS_ID).setUniform?.("heroShadowAmt", heroShadow);
            trail.frame(app.nodes, x, z, Math.max(0, Math.min(0.1, dt)));
            kick?.frame(app.nodes, Math.max(0, Math.min(0.1, dt)));
          }
          if (vfx) {
            if (state.found.length > vfxFound) { const l = LETTERS[state.found[state.found.length - 1]!]; if (l) vfx.letterFound([l.x, terrainHeight(l.x, l.z) + 1.3, l.z]); }
            if (state.complete && !vfxComplete) vfx.bellRing([sc.bellHang.x, sc.bellHang.y - 0.4, sc.bellHang.z]);
            if (state.hop.phase === "landing" && vfxHop !== "landing") vfx.hopLanding([x, y + 0.05, z], streamInfo(x, z).dist < 1.6 || y < SEA_LEVEL + 0.15);
            if (vfxTime >= 0 && time > vfxTime) vfx.update([x, y, z], time, time - vfxTime);
            // each lantern flares once as dusk lights it
            const lv = daylight.frame.lanterns;
            if (lv >= 0.5 && vfxLantern < 0.5) sc.lanterns.forEach((p) => vfx.lanternFlare([p.x, p.y, p.z]));
            vfxLantern = lv;
            vfxFound = state.found.length; vfxComplete = state.complete; vfxHop = state.hop.phase; vfxTime = time;
          }
          const complete = state.complete;
          if (hasHighVfx) {
            node("bell-ripple").setVisible(complete);
            const rg = node("bell-ripple-ground");
            rg.setVisible(complete);
            if (complete) rg.setUniform?.("windTime", time);
          }
          if (set.bellModel) {
            bellAngle = bellSwing(time, complete, MODEL_BELL_AMPLITUDE, motion());
            node("bell-model").setRotation(0, 0, bellAngle);
          } else {
            bellAngle = bellSwing(time, complete, 1, motion());
            node("bell").setPosition(sc.bellHang.x, sc.bellHang.y, sc.bellHang.z).setRotation(0, 0, bellAngle);
          }
          if (!original) node("bell-light").setLight?.({ intensity: bellLightIntensity(complete, bellAngle, daylight.frame.lanterns) });
          node("bell-glow").setPosition(sc.bellHang.x, sc.bellHang.y - 0.55, sc.bellHang.z + 0.2);
          const bg = node("bell-glow");
          bg.setUniform?.("windTime", time);
          bg.setUniform?.("glowAmount", complete ? 1.4 : state.found.length === 3 ? 0.55 : 0);
          // letters float and spin until picked up
          if (state.found.length !== lastFound) {
            lastFound = state.found.length;
            LETTERS.forEach((_, i) => {
              const gone = state.found.includes(i);
              node(`letter-${i}`).setVisible(!gone);
              node(`letter-glow-${i}`).setVisible(!gone);
              node(`letter-beam-${i}`).setVisible(!gone);
            });
          }
          LETTERS.forEach((l, i) => {
            if (state.found.includes(i)) return;
            const ly = terrainHeight(l.x, l.z) + 1.35 + 0.14 * Math.sin(time * 2 + i);
            node(`letter-${i}`).setPosition(l.x, ly, l.z).setRotation(0.25 * Math.sin(time * 1.3 + i), time * 0.7 + i, 0.1);
            const g = node(`letter-glow-${i}`);
            g.setPosition(l.x, ly, l.z);
            g.setUniform?.("windTime", time);
            node(`letter-beam-${i}`).setPosition(l.x, terrainHeight(l.x, l.z) + 0.5, l.z + 0.2).setUniform?.("windTime", time);
          });
          sc.lanterns.forEach((p, i) => {
            const g = node(`lantern-glow-${i}`);
            g.setPosition(p.x, p.y, p.z);
            g.setUniform?.("windTime", time);
          });
          // the boat bobs at its mooring, or sails on the epilogue (writing a gentle V-wake behind the stern)
          const bp = epilogue !== null ? boatPose(epilogue) : { x: sc.boatMoor.x, y: sc.boatMoor.y, z: sc.boatMoor.z, yaw: 0.06 };
          const [brx, bry, brz] = eulerZYXFromYawPitchRoll(bp.yaw, 0.03 * Math.sin(time * 0.9), 0.04 * Math.sin(time * 1.1));
          node("boat").setPosition(bp.x, bp.y + 0.05 * Math.sin(time * 1.3), bp.z).setRotation(brx, bry, brz);
          const wakeStrength = epilogue !== null && epilogue > 4 ? Math.min(1, (epilogue - 4) / 4) : 0;
          node("sea").setUniform?.("boatWake", [bp.x, bp.z, bp.yaw, wakeStrength]);

          if (epilogue !== null) {
            // slow voyage: pull back over the jetty, then follow the boat towards the far isle
            const e = epilogue;
            const b = boatPose(e);
            const vf = voyageFraming(b, e, aspect, motion());
            if (phoneShown) clearTrees(0);
            const [tx, ty, tz] = vf.target;
            look.x += (tx - look.x) * (1 - Math.exp(-1.5 * dt));
            look.y += (ty - look.y) * (1 - Math.exp(-1.5 * dt));
            look.z += (tz - look.z) * (1 - Math.exp(-1.5 * dt));
            // 6.4 above the look target clears every tree top on the way from the bell to the jetty and out to sea
            const cutNow = voyageCut;
            if (voyageCut) { look.x = tx; look.y = ty; look.z = tz; voyageCut = false; }
            const goal = voyageLens([look.x, look.y, look.z], [look.x + vf.offset[0], look.y + vf.offset[1], look.z + vf.offset[2]], aspect < 1 ? portraitVoyageObstacles : voyageObstacles, terrainHeight);
            // a pull-in past the sails eases instead of snapping
            if (!voyageEye || cutNow) voyageEye = goal;
            else { const ka = 1 - Math.exp(-5 * dt); voyageEye = [voyageEye[0] + (goal[0] - voyageEye[0]) * ka, voyageEye[1] + (goal[1] - voyageEye[1]) * ka, voyageEye[2] + (goal[2] - voyageEye[2]) * ka]; }
            const ep: [number, number, number] = [voyageEye[0], voyageEye[1], voyageEye[2]];
            node("sky").setPosition(ep[0], ep[1], ep[2]);
            valleyV64?.update(app, ep, time);
            cam.setPose({ position: ep, target: [look.x, look.y, look.z], up: [0, 1, 0], fov: vf.fov }, { cut: false });
            applyStoryPost(ep, [look.x, look.y, look.z]);
            return;
          }
          // camera follow: the look target eases toward the traveller (original: lerp 1 - exp(-2.5 dt))
          if (!original) storybookLead(lead, x, z, dt, motion());
          story += ((shownDusk ? 1 : 0) - story) * (1 - Math.exp(-dt / 1.2));
          const framing = original ? null : followFraming(story, aspect);
          const leadAmt = framing ? framing.lead : 0;
          // the look target ignores the hop: easing up into a hop and lagging on the landing dropped her feet out of frame
          const [tx, ty, tz] = followTargetFor(x, y, z, lead, leadAmt, aspect);
          const k = 1 - Math.exp(-(aspect < 1 ? PORTRAIT_FOLLOW_RATE : LANDSCAPE_FOLLOW_RATE) * dt);
          look.x += (tx - look.x) * k;
          look.y += (ty - look.y) * k;
          look.z += (tz - look.z) * k;
          const off = framing ? { x: CAMERA_OFFSET.x, y: framing.y, z: CAMERA_OFFSET.z } : CAMERA_OFFSET;
          // F3 GPU QA: the drawn follow camera comes in to FOLLOW_ZOOM of the offset so the keeper reads in the meadow
          let cp: [number, number, number] = [look.x + off.x * FOLLOW_ZOOM, look.y + off.y * FOLLOW_ZOOM_Y, look.z + off.z * FOLLOW_ZOOM];
          let followTarget: [number, number, number] = [look.x, look.y, look.z];
          if (!original) {
            // pull the lens in along the traveller -> lens line when a building stands between them (same view direction)
            const chest: [number, number, number] = [x, y + hop + CLEARANCE_CHEST, z];
            const crown = crownClearance(chest, cp, camCrowns);
            boomFrac = easeBoom(boomFrac, Math.min(followCameraClearance(chest, cp, camFixed), crown.frac), dt);
            if (boomFrac < 0.999) { const cleared = clearedFollowPose(chest, cp, [look.x, look.y, look.z], boomFrac); cp = cleared.position; followTarget = cleared.target; }
            // over any tree crown on the sight line (rises fast, settles over ~0.5 s) ...
            const preLiftY = cp[1];
            crownRise += (crown.lift - crownRise) * (1 - Math.exp(-(crown.lift > crownRise ? 10 : 2) * dt));
            cp = raiseLensKeepingDistance(chest, cp, crownRise);
            // ... and never under a bank, hill or cliff lip: the lens and its sight line stay above the ground
            cp = raiseLensKeepingDistance(chest, cp, liftLensOverGround(chest, cp, terrainHeight)[1] - cp[1]);
            cp = liftLensOverGround(chest, cp, terrainHeight);
            followTarget = aimForLift(followTarget, chest, cp[1] - preLiftY);
          }
          // WW47-C1: the bell's finale orbit starts when it rings; a running sequence overrides the follow pose
          if (state.complete && !seqComplete) sequencer.start("finale");
          seqComplete = state.complete;
          // WW47-C2 (part): a storybook 40-degree lens on landscape; portrait keeps 50 so the traveller stays in frame
          const follow = { position: cp, target: followTarget, fov: framing ? framing.fov : aspect < 1 ? PORTRAIT_FOLLOW_FOV : 43 };
          const shownSeq = sequencer.update(dt, follow) ?? follow;
          // Presentation-only title framing: shift target gently left/down so the Bellkeeper frames unobstructed beside
          // the desktop card and above the compact mobile bottom-sheet card while titleVisible() is true.
          const onTitle = Boolean(options.titleVisible?.()) && !CAPTURE_CAMVIEW;
          const titlePose = onTitle
            ? {
                position: [
                  shownSeq.position[0] + (aspect < 1 ? 0.35 : -1.15),
                  shownSeq.position[1] + (aspect < 1 ? 0.35 : -0.18),
                  shownSeq.position[2]
                ] as [number, number, number],
                target: [
                  shownSeq.target[0] + (aspect < 1 ? 0.2 : -1.45),
                  shownSeq.target[1] + (aspect < 1 ? -0.65 : -0.25),
                  shownSeq.target[2]
                ] as [number, number, number],
                fov: shownSeq.fov
              }
            : shownSeq;
          const shown = CAPTURE_CAMVIEW ? captureView(CAPTURE_CAMVIEW, x, y + hop, z) : titlePose;
          const eyePos: [number, number, number] = impact && !CAPTURE_CAMVIEW
            ? [shown.position[0] + impact.shakeOffset[0] * 0.35, shown.position[1] + impact.shakeOffset[1] * 0.35, shown.position[2] + impact.shakeOffset[2] * 0.35]
            : shown.position;
          const eyeFov = impact && !CAPTURE_CAMVIEW ? shown.fov + impact.fovDeltaDeg : shown.fov;
          if (phoneShown) clearTrees(Math.min(TREE_CLEAR_REACH, Math.hypot(eyePos[0] - x, eyePos[1] - y - hop - CLEARANCE_CHEST, eyePos[2] - z)));
          node("sky").setPosition(eyePos[0], eyePos[1], eyePos[2]);
          valleyV64?.update(app, eyePos, time);
          cam.setPose({
            position: eyePos,
            target: shown.target,
            up: [0, 1, 0],
            fov: eyeFov
          }, { cut: false });
          applyStoryPost(eyePos, shown.target);
        }
      };
      function boatPose(e: number): { x: number; y: number; z: number; yaw: number } {
        // idle at the mooring for 4 s, then sail along a gentle curve to Stillwater Isle
        const t = Math.max(0, e - 4);
        const u = Math.min(1, t / 80);
        const ease = u * u * (3 - 2 * u);
        const sx = sc.boatMoor.x, sz = sc.boatMoor.z, ex = -22, ez = -108;
        const bx = sx + (ex - sx) * ease + 6 * Math.sin(ease * Math.PI), bz = sz + (ez - sz) * ease;
        const dx = (ex - sx) + 6 * Math.PI * Math.cos(ease * Math.PI), dz = ez - sz;
        return { x: bx, y: SEA_LEVEL + 0.02, z: bz, yaw: t > 0 ? Math.atan2(-dx, -dz) + Math.PI : 0.06 };
      }
    }
  };
}

let cachedBellRipple: ReturnType<typeof createFlipbookAtlas> | null = null;
function bellRippleAtlas() {
  return (cachedBellRipple ??= createFlipbookAtlas("ripple", [255, 214, 130]));
}

function threadRibbon(segments: number): { positions: Float32Array; normals: Float32Array; uvs: Float32Array; indices: number[] } {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const s = i / segments;
    const bx = (s - 0.5) * 12;
    const by = s * 8;
    const bz = (0.5 - s) * 10;
    pos.push(bx - 0.1, by, bz, bx + 0.1, by, bz);
    nrm.push(0, 1, 0, 0, 1, 0);
    uv.push(0, s, 1, s);
    if (i < segments) {
      const b = i * 2;
      idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
    }
  }
  return { positions: f32(pos), normals: f32(nrm), uvs: f32(uv), indices: idx };
}

function quad(size: number): { positions: Float32Array; normals: Float32Array; uvs: Float32Array; indices: number[] } {
  const s = size;
  return { positions: f32([-s, -s, 0, s, -s, 0, s, s, 0, -s, s, 0]), normals: f32([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), uvs: f32([0, 0, 1, 0, 1, 1, 0, 1]), indices: [0, 1, 2, 0, 2, 3] };
}

function beam(halfWidth: number, height: number): { positions: Float32Array; normals: Float32Array; uvs: Float32Array; indices: number[] } {
  return {
    positions: f32([-halfWidth, height, 0, halfWidth, height, 0, halfWidth, 0, 0, -halfWidth, 0, 0]),
    normals: f32([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uvs: f32([0, 0, 1, 0, 1, 1, 0, 1]),
    indices: [0, 1, 2, 0, 2, 3]
  };
}

function ground(r: number): { positions: Float32Array; normals: Float32Array; uvs: Float32Array; indices: number[] } {
  return { positions: f32([-r, 0, -r, r, 0, -r, r, 0, r, -r, 0, r]), normals: f32([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), uvs: f32([0, 0, 1, 0, 1, 1, 0, 1]), indices: [0, 2, 1, 0, 3, 2] };
}
