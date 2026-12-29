// Wonder World stage (PRD 04 A10, B07, B09, D01-D13; PRD 5.5.1 §3-§6): the
// StageAdapter the app drives. One `createGame` (from `@aura3d/engine/game`)
// owns the canvas with WebGPU-first live rendering (`backend: "auto"`, clean
// WebGL2 fallback, and synchronous `"webgl2"` under `?manual=1` / software CI).
// Every story mounts synchronously on Frame 0 from first-party sculpted
// procedural craft rigs (`PROCEDURAL_RIGS`, zero external `.glb` files, zero
// network preloads, zero programmer-art stand-ins).
//
// Child-safety rules this module enforces:
// - Fixed child camera: authored framings only, eased (no whip pans), cuts in
//   reduced motion. No orbit, no shake, no juice, no camera punch.
// - Calm looks with an HDRI environment, gradient sky dome, close-range contact
//   shadows, no vignette, `warmPrograms(app)` before a scene is shown (a soft
//   veil covers swaps).
// - Highlights are slow breathing rings, never flashing; at most two rings.
// - Every motion is driven by `update(dt)` from the app clock (deterministic);
//   reduced motion drops secondary motion and keeps the semantic action.
// - "Talking" is a gentle jaw/body pulse while a line plays, never phoneme lip sync.
//
// Mirror (PRD 05 E01). When a story has a `mirror` prop and Momo in its cast,
// the mirror's glass shows Momo's reflection: a smaller, flattened copy of her
// procedural rig, tinted cooler and dimmer, facing out of the mirror, playing
// Momo's gestures and articulated sub-parts as a mirror image, sized to stay
// inside the frame, and shown only while both the mirror and Momo are shown.

import {
  animation,
  camera,
  material,
  primitives,
  raycastFirst,
  scene,
  type AuraApp,
  type AuraNodeBuilder,
  type AuraRuntimeNodeHandle,
  type AuraSceneBuilder,
  type AuraSceneNode,
  type SceneQueryTarget
} from "@aura3d/engine";
import { createGame, warmPrograms, type Prd09Game } from "@aura3d/engine/game";
import { AUDIO_MANIFEST } from "../audio-manifest.js";
import type { ModelKey } from "../aura-assets.js";
import { CHARACTERS, isGesture } from "../characters/character-registry.js";
import { SONGS, songCueTimesMs, songLengthSec } from "../content/songs.js";
import { calmGesture, createAnimationDirector, propAnimationProfile, type AnimationDirector } from "../runtime/animation-director.js";
import type {
  CameraPresetId,
  CharacterId,
  EpisodeSpec,
  Gesture,
  MoveStyle,
  ObjectAction,
  SegmentTransition,
  SongId,
  SpotId,
  StageAction,
  StageAdapter,
  StorySpec,
  VisemeCode,
  WorldId
} from "../types.js";
import {
  mergePartPoses,
  mirrorPartPoses,
  propActionSubParts,
  resolveHierarchicalPartTransform,
  sampleCharacterSubParts,
  speechSubParts,
  visemeSubParts,
  type ActiveCharacterPropAction,
  type ArticulatedPoseMap,
  type SubPartId
} from "./articulated-actors.js";
import { detectMobileThermalProfile, lookAppOptions, worldLook, worldLookNodes } from "./looks.js";
import {
  DOOR_OPEN_ANGLE,
  INITIAL_OBJECT_STATE,
  LIFT_CAB_HEIGHT_M,
  LIFT_STEP_M,
  NEUTRAL_POSE,
  TOPPLE_ANGLE,
  Tweened,
  addPose,
  approachAngle,
  breathe,
  clamp,
  composeRotation,
  distance3,
  ease,
  hingeSwingOffset,
  lerpVec3,
  mirrorPoseOffset,
  moveDurationSec,
  placePiece,
  planObjectAction,
  rollAngle,
  rotateYaw,
  runningPose,
  sampleMove,
  sampleObjectParts,
  sampleTransient,
  scalePoseTranslation,
  tipEdgeOffset,
  wrapAngle,
  yawTowards,
  type ObjectState,
  type PoseOffset,
  type StagePose,
  type TransientKind,
  type Vec3
} from "./motion.js";
import {
  craftMaterial,
  mountProceduralAsset,
  type MountedRigPiece
} from "./procedural-rigs/index.js";
import {
  CAMERA_EASE_SEC,
  DEFAULT_CAMERA_PRESET,
  SPOTS,
  boxToCssRect,
  cssToNdc,
  defaultEntrySpot,
  frameCamera,
  isOffStage,
  lerpCameraPose,
  placeAtSpot,
  planSafePath,
  projectToNdc,
  resolveLayout,
  sameCameraPose,
  standingBox,
  type Box3,
  type CameraPose,
  type LayoutEntry,
  type Occupant,
  type PathCollider
} from "./spots.js";
import { clampYawTowardCamera, dollyPose, panPose } from "./spots.js";
import { FACE_CLAMP_RAD, NO_FOCUS, isOffStagePosition, resolveSightlines, subjectFramedPose, sightViolations, type BeatFocus, type MovableActor, type SightState, type SightViolation } from "./sightlines.js";
import {
  ASSET_TRAITS,
  defaultHeightM,
  footprintM,
  type AssetTraits,
  type StageAssetKey
} from "./stand-ins.js";
import {
  WONDER_FLIPBOOK_NODE_IDS,
  buildWonderFlipbookNodes,
  createWonderVfxEmitter,
  flipbookChannelForVfx,
  flipbookDurationSec,
  isSleepyStarWorld,
  registerWonderVfxPresets,
  targetRippleMaterial,
  type WonderFlipbookChannel,
  type WonderVfxEmitter
} from "./vfx-presets.js";
import { SoftFootprints, buildFootprintNodes, footprintTier, hasSoftFloor } from "./soft-footprints.js";
import { WaterSplash, buildSplashNodes, splashTier, storyHasWater } from "./water-splash.js";
import { buildWorldNodes, worldGroundElevation, worldStaticObstacles, type BuiltWorld } from "./worlds.js";

// ---------------------------------------------------------------- public types

export interface StageOptions {
  /**
   * Element (or selector) the canvas mounts into; give it a definite size.
   * `null` mounts headless (no canvas, nothing drawn): node tests and tooling only.
   */
  readonly target: HTMLElement | string | null;
  readonly reducedMotion: boolean;
  /** Renderer backend preference (`"auto"` tries WebGPU first with WebGL2 fallback). */
  readonly backend?: "auto" | "webgpu" | "webgl2";
  /** Passed straight to `createGame({ sound })` (the audio mixer's `gameSoundOptions()`). */
  readonly sound?: unknown;
  /** Bound on each wait for a scene mount or a first drawn frame. Default 20000 ms. */
  readonly mountTimeoutMs?: number;
  /** Deterministic QA mode (`?manual=1`): pauses background rAF after warm-up so `app.step(0)` draws on demand. */
  readonly manualClock?: boolean;
  /**
   * Called once each time a song line's cues have been applied (07 B20), with the actions applied. The stage
   * plays no sound itself: the app routes the cue's `sfx` and `music` actions to the mixer, as it does for a
   * beat's own actions.
   */
  readonly onSongCue?: (cue: SongCueEvent) => void;
  /**
   * Sightline staging (default on): when a beat's focus is set, cast members who are not what the line is about
   * step aside so they hide none of its subjects, and characters looking at something stay turned toward the
   * camera. `false` turns both off (used only to measure the staging before the rules).
   */
  readonly sightlines?: boolean;
  /** Called for every sightline step-aside (QA and the sightline gate). */
  readonly onSightlineMove?: (move: { readonly id: string; readonly to: SpotId }) => void;
}

/** A song line's cues, as applied by the stage. */
export interface SongCueEvent {
  readonly song: SongId;
  /** The lyric line (0-based). */
  readonly line: number;
  /** Optional positive millisecond offset relative to `line` start (PRD 09 E.8). */
  readonly offsetMs?: number;
  readonly actions: readonly StageAction[];
}

export interface StageDiagnostics {
  readonly drawCalls: number;
  readonly nodes: number;
  readonly renderPath?: string;
  readonly storyId: string | null;
  readonly world: WorldId | null;
  readonly proceduralNodes: number;
  readonly warmed: boolean;
  readonly swapCount: number;
  readonly warnings: readonly string[];
}

export interface TargetRect {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface StageNodeSnapshot {
  readonly id: string;
  readonly visible: boolean;
  /** Where it stands as drawn: under the middle of its body, at its bottom (metres). */
  readonly position: Vec3;
  readonly drawnAs: "procedural";
  readonly gesture: string | null;
  readonly moving: boolean;
}

/** The song choreography running on the stage clock. */
export interface StageSongSnapshot {
  readonly id: SongId;
  /** The lyric line that started last (0-based). */
  readonly line: number;
  /** Lyric lines in the song. */
  readonly lines: number;
  readonly performers: readonly string[];
}

/** A character's reflection drawn in a mirror's glass. */
export interface StageReflectionSnapshot {
  /** Runtime id of the reflection (`<mirror id>~reflection`). */
  readonly id: string;
  /** The character it reflects. */
  readonly of: string;
  /** The mirror it is drawn in. */
  readonly in: string;
  /** Shown: the mirror and the character are both shown. */
  readonly visible: boolean;
  readonly drawnAs: "procedural";
  /** The reflected character's gesture, which the reflection plays as a mirror image. */
  readonly gesture: string | null;
}

/** Plain data for QA hooks and tests. No child data. */
export interface StageSnapshot {
  readonly storyId: string | null;
  readonly world: WorldId | null;
  readonly camera: CameraPresetId;
  readonly reducedMotion: boolean;
  readonly targets: readonly string[];
  readonly talking: string | null;
  readonly nodes: readonly StageNodeSnapshot[];
  /** The running song choreography, until the song's length has passed; null when none runs. */
  readonly song: StageSongSnapshot | null;
  readonly reflections: readonly StageReflectionSnapshot[];
}

export interface StageSpatialNodeState {
  readonly id: string;
  readonly asset: StageAssetKey;
  readonly role: "actor" | "prop";
  readonly visible: boolean;
  /** World-space bottom-centre [x, floorY, z] in metres. */
  readonly position: Vec3;
  /** Drawn width, height, depth in metres. */
  readonly size: Vec3;
  readonly yaw: number;
  readonly open: boolean;
  readonly openProgress: number;
  readonly pendingClose: boolean;
  readonly carriedBy: string | null;
  readonly moving: boolean;
  readonly toppled: boolean;
}

export interface WonderStage extends StageAdapter {
  load(story: StorySpec, options?: { readonly nightVeil?: boolean }): Promise<void>;
  swapSegment(story: StorySpec, transition: SegmentTransition, options?: { readonly nightVeil?: boolean }): Promise<void>;
  loadLullabyScene(world: WorldId): Promise<void>;
  setRenderPaused(paused: boolean): void;
  setSpeechViseme(viseme: VisemeCode | null, openness?: number | null): void;
  /** Resolves when the current scene (first mount or the last load) is warmed and shown. */
  ready(): Promise<void>;
  diagnostics(): StageDiagnostics;
  /** CSS-px rectangles (relative to the canvas) of the active, visible touch targets: the generous hit areas. */
  targetRects(): TargetRect[];
  /** Viewport CSS-px rectangles of the drawn bounds of the given nodes and reflections (shown ones only): QA region captures. */
  nodeRects(ids: readonly string[]): TargetRect[];
  /** The mounted `createGame` handle. */
  game(): Prd09Game<string, string>;
  snapshot(): StageSnapshot;
  /** Detailed world-space bounds, yaw, door/gate open progress, and carry state for spatial physics tests. */
  spatialState(): readonly StageSpatialNodeState[];
  /** What the current beat is about (see `sightlines.ts`); moves hosts out of its way. Null clears it. */
  setFocus(focus: BeatFocus | null): void;
  /** Sightline rules the staging breaks right now (settled positions, current camera preset, both screens). */
  sightlineViolations(): readonly SightViolation[];
  /** The nodes the sightline rules judge, at their settled positions (QA and the sightline gate). */
  sightlineStates(): readonly SightState[];
  /** No-op on procedural rigs (all 66 unit geometries are memoized in memory with zero network fetches). */
  prefetch(story: StorySpec): void;
}

// ---------------------------------------------------------------- constants

/** Hit boxes are inflated this much around a target's bounds. */
const HIT_INFLATE = 1.4;
/** Smallest hit box edge in metres. */
const HIT_MIN_SIZE_M = 0.5;
/** Screen-space hit radius floor in CSS px (a tap this close to a target's centre picks it). */
const HIT_RADIUS_PX = 64;
const MAX_HIGHLIGHTS = 2;
const RING_IDS = ["__ring-0", "__ring-1"] as const;
const HALO_IDS = ["__halo-0", "__halo-1"] as const;
const TURN_RATE = 4.5;
const SHOW_SEC = 0.35;
const HIDE_SEC = 0.3;
const VEIL_MS = 320;
export const VEIL_TRAIN_MS = 180;
const MOUNT_TIMEOUT_MS = 20_000;
const WARM_OPTIONS = { environmentTimeoutMs: 8000, textureTimeoutMs: 8000, maxFrames: 6 } as const;
const PARTIAL_TURN_LIMIT = 1.15;
/** A highlight ring opens from 60% to full size over this long when its target is set. */
const RING_OPEN_SEC = 0.45;
/** A glow halo never drops faster than from full to nothing over this long, even when its glow is cut short. */
const HALO_FADE_SEC = 0.6;
/** A raised object that topples lands this many times its old height sideways, clear of the stack it fell from. */
const TUMBLE_SPREAD = 1.25;
export const VEIL_COLOR = "#FBF6EC";
export const VEIL_NIGHT_COLOR = "#161120";
export const VEIL_TRAIN_COLOR = "#F3DCB3";

/**
 * Every procedural rig in `PROCEDURAL_RIGS` is authored natively facing `+Z`
 * (including `gogo`, `gogoCarriage`, and `car`), so zero yaw patches are needed.
 */
export const MODEL_FRONT_YAW: Readonly<Partial<Record<ModelKey, number>>> = {};

/** The character a mirror reflects (E01, "Mirror Momo"). */
const REFLECTED_CHARACTER: CharacterId = "momo";
/** The reflection's height over the glass radius: small enough to stay inside the frame while it moves. */
const REFLECTION_FILL = 1.0;
/** The reflection keeps this fraction of its depth, so it lies on the glass like an image instead of standing out of it. */
const REFLECTION_DEPTH = 0.25;
/** Gap between the glass and the back of the reflection, as a fraction of the mirror's height. */
const REFLECTION_GAP = 0.006;
/** Multiplied into the reflection's colours: a little cooler and dimmer than the character, so it reads as a reflection. */
export const REFLECTION_TINT = "#B4C2E2";
/** Squash and stretch the gesture shift bound leaves room for (Momo's gestures stretch or widen her by at most 15%). */
const REFLECTION_SCALE_HEADROOM = 1.15;

// ---------------------------------------------------------------- internal state

interface MoveRun {
  readonly style: MoveStyle;
  readonly from: Vec3;
  readonly to: Vec3;
  readonly waypoints: readonly Vec3[];
  readonly waitSec: number;
  readonly totalDistance: number;
  readonly duration: number;
  readonly hideOnArrival: boolean;
  readonly rollStart: number;
  elapsed: number;
}

interface TransientRun {
  readonly kind: TransientKind;
  readonly duration: number;
  readonly hideAtEnd: boolean;
  readonly halo: boolean;
  elapsed: number;
}

interface AppearRun {
  readonly showing: boolean;
  readonly duration: number;
  elapsed: number;
}

/** One lyric line of a running song: what its performers play when it starts. */
interface SongLineRun {
  readonly motion: Gesture | null;
}

/** A scheduled cue on the song clock, supporting `offsetMs >= 0` relative to `startsMs[line]`. */
interface SongScheduledCue {
  readonly line: number;
  readonly offsetMs: number;
  readonly atMs: number;
  readonly order: number;
  readonly actions: readonly StageAction[];
}

/** A song choreography on the stage clock (07 B20, 09 E.8). */
interface SongRun {
  readonly song: SongId;
  readonly performers: readonly string[];
  /** Start of each lyric line (ms after the song action). */
  readonly startsMs: readonly number[];
  readonly lines: readonly SongLineRun[];
  readonly scheduledCues: readonly SongScheduledCue[];
  /** The song's length: the recorded duration, else the generated length. */
  readonly totalMs: number;
  /** The next line to start. */
  next: number;
  /** The next scheduled cue to fire. */
  nextCue: number;
  elapsedMs: number;
}

interface StageNode {
  readonly id: string;
  readonly role: "actor" | "prop";
  readonly characterId: CharacterId | null;
  readonly asset: StageAssetKey;
  readonly modelKey: ModelKey | null;
  readonly heightM: number;
  /** Width, height, depth in metres (unscaled). */
  readonly size: Vec3;
  readonly traits: AssetTraits;
  readonly drawnAs: "procedural";
  readonly pieces: readonly MountedRigPiece[];
  readonly partAnchorsM: Partial<Readonly<Record<SubPartId, Vec3>>>;
  readonly tintableIds: readonly string[];
  /** Units of the height, in the node's own frame: where a carried item rides. */
  readonly carryOffset: Vec3;
  readonly defaultStyle: MoveStyle;
  /** The spot it was placed on or last sent to ("stack" builds on the blocks at this spot). */
  home: SpotId;
  base: Vec3;
  visible: boolean;
  /** Stage time of the last "show" (a block shown and stacked in one step drops onto the stack). */
  shownAt: number;
  /** Glow halo strength drawn last frame (it fades out softly even when its glow is cut short). */
  haloShown: number;
  yaw: number;
  faceYaw: number;
  faceTarget: string | null;
  heading: number;
  rollAngle: number;
  /** Cumulative arc-length travelled in metres (drives continuous wheel spin). */
  travelledDistance: number;
  move: MoveRun | null;
  transient: TransientRun | null;
  appear: AppearRun | null;
  object: ObjectState;
  readonly lift: Tweened;
  readonly scaleMul: Tweened;
  readonly topple: Tweened;
  readonly open: Tweened;
  /** Normalized 0..1 open progress for hinged doors, lids, barn leaves, cab doors and lifts. */
  readonly openProgress: Tweened;
  /** True when a door/gate `"close"` is waiting for an actor in its swing zone to step clear. */
  pendingClose: boolean;
  pendingCloseSec: number;
  carriedBy: string | null;
  carrying: string | null;
  /** Smooth 0..1 pickup blend from world pickup position into the carrier socket. */
  carryFrom: Vec3 | null;
  carryBlend: number;
  tint: string | null;
  /** The pose drawn last frame. */
  drawn: StagePose;
  /** Middle of its body as drawn last frame (a toppled block's too): rings, halos, picking and snapshots read it. */
  center: Vec3;
}

/** A character's reflection in a mirror's glass: drawn every frame from the mirror's pose and the character's gesture. */
interface Reflection extends ReflectionLayout {
  readonly id: string;
  readonly mirrorId: string;
  readonly actorId: string;
  readonly drawnAs: "procedural";
  readonly pieces: readonly MountedRigPiece[];
  readonly partAnchorsM: Partial<Readonly<Record<SubPartId, Vec3>>>;
  /** The pose drawn last frame (null before the first). */
  drawn: StagePose | null;
}

interface BuiltStory {
  readonly story: StorySpec;
  readonly builder: AuraSceneBuilder;
  readonly nodes: readonly StageNode[];
  readonly reflections: readonly Reflection[];
  readonly world: BuiltWorld;
  /** Washing water, in the stories that have a sink. */
  readonly splash: WaterSplash | null;
  /** Footprints, in the worlds with a soft cloud floor. */
  readonly footprints: SoftFootprints | null;
}

interface WrittenTransform {
  px: number; py: number; pz: number;
  rx: number; ry: number; rz: number;
  sx: number; sy: number; sz: number;
  visible: boolean;
}

// ---------------------------------------------------------------- helpers

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | "timeout"> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve("timeout"), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      () => { clearTimeout(timer); resolve("timeout"); }
    );
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolveTarget(target: HTMLElement | string | null): HTMLElement | null {
  if (target === null || typeof document === "undefined") return null;
  if (typeof target !== "string") return target;
  const found = document.querySelector(target);
  return found instanceof HTMLElement ? found : null;
}

/** Detects CPU software WebGL2 (`SwiftShader`/`llvmpipe`) so CI containers avoid 2048-PCSS + SSAO stalls while real GPUs keep full diorama settings. */
function detectSoftwareWebGL(host: HTMLElement | null): boolean {
  if (host === null || typeof document === "undefined") return false;
  try {
    const probe = document.createElement("canvas");
    probe.width = 1;
    probe.height = 1;
    const gl = probe.getContext("webgl2");
    if (!gl) return false;
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = String(
      (ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null) ??
        gl.getParameter(gl.RENDERER) ??
        ""
    );
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return /SwiftShader|llvmpipe|Software|Subzero/i.test(renderer);
  } catch {
    return false;
  }
}

const MOUNT_FAILURE = /failed to mount|renderer-mount-failed|RENDERER_MOUNT_FAILED/i;

function mountFailed(app: AuraApp): boolean {
  return mountFailureMessage(app) !== null;
}

/** The engine's mount-failure message for the current scene, or null when it mounted. */
function mountFailureMessage(app: AuraApp): string | null {
  try {
    return app.diagnostics().errors.find((message) => MOUNT_FAILURE.test(message)) ?? null;
  } catch {
    return null;
  }
}

const ARTICULATED_CREATURE_ASSETS: ReadonlySet<string> = new Set<string>([
  "momo",
  "lulu",
  "sheru",
  "gogo",
  "lumi",
  "peeko",
  "tiko",
  "teddy",
  "robot",
  "cow",
  "sheep",
  "duck",
  "horse",
  "bird",
  "butterfly"
]);

const BIPED_CARRIER_ASSETS: ReadonlySet<string> = new Set<string>([
  "momo",
  "lulu",
  "tiko",
  "teddy",
  "robot"
]);

const ANCHORED_STRUCTURE_ASSETS: ReadonlySet<StageAssetKey> = new Set<StageAssetKey>([
  "lift",
  "house",
  "barn",
  "station",
  "tunnel",
  "gogo",
  "gogoCarriage",
  "colourMachine",
  "sink",
  "bed",
  "cradle",
  "table"
]);

function idleProfileFor(traits: AssetTraits): ReturnType<typeof propAnimationProfile> {
  return propAnimationProfile(traits.idle);
}

function buildPartAnchorsMap(pieces: readonly MountedRigPiece[]): Partial<Readonly<Record<SubPartId, Vec3>>> {
  const map: Partial<Record<SubPartId, Vec3>> = {};
  for (const piece of pieces) {
    if (map[piece.part] === undefined) {
      map[piece.part] = piece.anchorM;
    }
  }
  return map;
}

function scaleArticulatedPoses(poses: ArticulatedPoseMap | undefined, k: number): ArticulatedPoseMap | undefined {
  if (!poses || Math.abs(k - 1) < 1e-6) return poses;
  const scaled: Partial<Record<SubPartId, { readonly offset?: Vec3; readonly rotation?: Vec3; readonly scale?: Vec3 }>> = {};
  for (const [partKey, delta] of Object.entries(poses)) {
    if (!delta) continue;
    const nextDelta = {
      ...(delta.offset ? { offset: [delta.offset[0] * k, delta.offset[1] * k, delta.offset[2] * k] as const } : {}),
      ...(delta.rotation ? { rotation: delta.rotation } : {}),
      ...(delta.scale ? { scale: delta.scale } : {})
    };
    const subKey = findSubPartKey(partKey, poses);
    if (subKey) scaled[subKey] = nextDelta;
  }
  return scaled;
}

function findSubPartKey(raw: string, poses: ArticulatedPoseMap): SubPartId | undefined {
  const known: readonly SubPartId[] = [
    "body", "head", "armL", "armR", "footL", "footR", "tail", "wingL", "wingR", "tuft",
    "earL", "earR", "legFL", "legFR", "legBL", "legBR", "wheelFL", "wheelFR", "wheelRL", "wheelRR",
    "chimney", "cabDoorL", "cabDoorR", "eyelidL", "eyelidR", "jaw", "beakLower", "cheekPuff",
    "hingeLeaf", "hingeLeafR", "lid", "liftCab", "liftGate", "petals"
  ];
  for (const candidate of known) {
    if (candidate === raw && Object.prototype.hasOwnProperty.call(poses, candidate)) return candidate;
  }
  return undefined;
}

// ---------------------------------------------------------------- mirror reflection (pure)

/** Where a mirror's glass is, in units of the mirror's height, in its own frame (+Z is its front). */
export interface MirrorGlass {
  /** Height of the middle of the glass. */
  readonly centerY: number;
  /** Depth of the front of the glass. */
  readonly frontZ: number;
  /** Radius of the glass inside the frame. */
  readonly radius: number;
}

/**
 * The procedural `mirror` rig (`PROCEDURAL_RIGS.mirror`): oval wooden mirror frame on a pegged cheval stand
 * with a `glassCoat` disc centred `0.627` up, front face at `0.030`, and clear inner radius `>= 0.305`.
 */
export const MODEL_MIRROR_GLASS: MirrorGlass = { centerY: 0.627, frontZ: 0.03, radius: 0.305 };

/** Identical to `MODEL_MIRROR_GLASS` since all mirrors draw from `PROCEDURAL_RIGS.mirror`. */
export const STAND_IN_MIRROR_GLASS: MirrorGlass = MODEL_MIRROR_GLASS;

/** Size and place of a reflection, in metres, in the mirror's own frame (unscaled). */
export interface ReflectionLayout {
  /** Drawn height at rest. */
  readonly heightM: number;
  /** Width, height and depth at rest, before the depth is flattened. */
  readonly size: Vec3;
  /** Reflection height over the character's: the character's gesture moves scale by this. */
  readonly k: number;
  readonly glassCenterY: number;
  readonly glassRadius: number;
  /** Depth of the reflection's feet: its back just clears the glass. */
  readonly baseZ: number;
  /** The largest gesture shift that keeps it inside the glass. */
  readonly maxShift: number;
}

/** Lays out the reflection of a character (asset and fitted height) in the procedural mirror's glass. */
export function reflectionLayout(
  mirror: { readonly drawnAs?: "procedural" | "model" | "stand-in"; readonly heightM: number },
  actor: { readonly asset: StageAssetKey; readonly heightM: number }
): ReflectionLayout {
  const glass = MODEL_MIRROR_GLASS;
  const glassRadius = glass.radius * mirror.heightM;
  const heightM = REFLECTION_FILL * glassRadius;
  const size = footprintM(actor.asset, heightM);
  const halfDiagonal = Math.hypot(size[0] / 2, size[1] / 2) * REFLECTION_SCALE_HEADROOM;
  return {
    heightM,
    size,
    k: heightM / Math.max(0.01, actor.heightM),
    glassCenterY: glass.centerY * mirror.heightM,
    glassRadius,
    baseZ: (glass.frontZ + REFLECTION_GAP) * mirror.heightM + (size[2] / 2) * REFLECTION_DEPTH,
    maxShift: Math.max(0, glassRadius - halfDiagonal)
  };
}

/**
 * Where a reflection draws: inside the glass of a mirror drawn at `mirror`, facing out of it, moved by the
 * character's gesture `offset` as a mirror image scaled to the reflection's size (the shift kept inside the
 * glass), flattened onto the glass, and shrunk by `presence` (the character's own soft show and hide).
 */
export function reflectionPose(mirror: StagePose, layout: ReflectionLayout, offset: PoseOffset, presence = 1): StagePose {
  const p = scalePoseTranslation(mirrorPoseOffset(offset), layout.k);
  const grow = clamp(presence, 0, 1);
  let dx = p.dx;
  let dy = p.dy;
  const shift = Math.hypot(dx, dy);
  if (shift > layout.maxShift) {
    const keep = shift > 0 ? layout.maxShift / shift : 0;
    dx *= keep;
    dy *= keep;
  }
  // The middle of its body stays on the middle of the glass as it grows or shrinks.
  const local: Vec3 = [dx, layout.glassCenterY - (layout.heightM / 2) * grow + dy, layout.baseZ];
  return {
    base: placePiece(mirror, local),
    rotation: composeRotation(mirror.rotation, [p.rx, p.ry, p.rz]),
    scale: [mirror.scale[0] * p.sx * grow, mirror.scale[1] * p.sy * grow, mirror.scale[2] * p.sz * grow * REFLECTION_DEPTH],
    pivot: "base",
    centerHeight: layout.heightM / 2
  };
}

/** Channel-wise product of two `#RRGGBB` colours. */
export function multiplyColor(color: string, tint: string): string {
  const parse = (hex: string): readonly [number, number, number] => {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
    const v = m?.[1] ? Number.parseInt(m[1], 16) : 0xffffff;
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  };
  const a = parse(color);
  const b = parse(tint);
  const channel = (i: 0 | 1 | 2): string => Math.round((a[i] * b[i]) / 255).toString(16).padStart(2, "0");
  return `#${channel(0)}${channel(1)}${channel(2)}`.toUpperCase();
}

/**
 * Builds the reflection of `actor` in `mirror`: a scaled copy of the actor's procedural rig,
 * tinted cooler and dimmer (`REFLECTION_TINT`), casting and receiving no shadows.
 */
function buildReflection(
  mirror: StageNode,
  actor: StageNode
): { readonly nodes: readonly AuraNodeBuilder<AuraSceneNode>[]; readonly reflection: Reflection } {
  const id = `${mirror.id}~reflection`;
  const layout = reflectionLayout(mirror, actor);
  const rest = reflectionPose(
    { base: mirror.base, rotation: [0, 0, 0], scale: [1, 1, 1], pivot: "base", centerHeight: mirror.heightM / 2 },
    layout,
    NEUTRAL_POSE
  );
  const built = mountProceduralAsset({
    id,
    key: actor.asset,
    heightM: layout.heightM,
    tintAll: REFLECTION_TINT,
    castShadowOverride: false,
    receiveShadowOverride: false,
    rootTags: ["reflection", actor.asset],
    partTags: ["reflection", actor.asset],
    interactive: true
  });
  const partAnchorsM = buildPartAnchorsMap(built.pieces);
  const placedNodes = built.nodes.map((node, idx) => {
    const piece = built.pieces[idx];
    if (!piece) return node;
    const xform = resolveHierarchicalPartTransform(
      rest,
      undefined,
      piece.part,
      piece.anchorM,
      partAnchorsM,
      piece.parent
    );
    return node
      .position(xform.position)
      .rotate(xform.rotation[0], xform.rotation[1], xform.rotation[2])
      .scale(xform.scale);
  });
  return {
    nodes: placedNodes,
    reflection: {
      ...layout,
      id,
      mirrorId: mirror.id,
      actorId: actor.id,
      drawnAs: "procedural",
      pieces: built.pieces,
      partAnchorsM,
      drawn: null
    }
  };
}

// ---------------------------------------------------------------- scene building

interface NodeSeedInput {
  readonly id: string;
  readonly role: "actor" | "prop";
  readonly characterId: CharacterId | null;
  readonly asset: StageAssetKey;
  readonly modelKey: ModelKey | null;
  readonly at: SpotId;
  readonly hidden: boolean;
  readonly heightM: number;
  readonly tint: string | null;
  readonly carryOffset: Vec3;
  readonly defaultStyle: MoveStyle;
}

function layoutEntryFor(seed: NodeSeedInput): LayoutEntry {
  const traits = ASSET_TRAITS[seed.asset];
  const size = footprintM(seed.asset, seed.heightM);
  return {
    id: seed.id,
    spot: seed.at,
    role: seed.role === "actor" ? "actor" : traits.layout,
    asset: seed.asset,
    width: size[0],
    depth: size[2],
    height: size[1],
    ...(traits.restAt !== undefined ? { restHeight: traits.restAt * seed.heightM } : {}),
    hidden: seed.hidden
  };
}

function nodeSeeds(story: StorySpec): NodeSeedInput[] {
  const seeds: NodeSeedInput[] = [];
  for (const member of story.cast) {
    const profile = CHARACTERS[member.id];
    seeds.push({
      id: member.id,
      role: "actor",
      characterId: member.id,
      asset: profile.modelKey,
      modelKey: profile.modelKey,
      at: member.at,
      hidden: member.hidden === true,
      heightM: profile.heightM,
      tint: null,
      carryOffset: profile.carryOffset,
      defaultStyle: profile.defaultStyle
    });
  }
  for (const prop of story.props) {
    const asset: StageAssetKey = prop.asset;
    const traits = ASSET_TRAITS[asset];
    const heightM = prop.size !== undefined && prop.size > 0 ? prop.size : defaultHeightM(asset);
    seeds.push({
      id: prop.id,
      role: "prop",
      characterId: null,
      asset,
      modelKey: asset === "bubble" ? null : asset,
      at: prop.at,
      hidden: prop.hidden === true,
      heightM,
      tint: prop.tint ?? null,
      carryOffset: [0, traits.restAt ?? 1, 0],
      defaultStyle: traits.defaultStyle
    });
  }
  return seeds;
}

function ringNode(id: string): AuraNodeBuilder<AuraSceneNode> {
  return primitives.plane({
    name: id,
    size: [1, 1, 1],
    position: [0, -10, 0],
    material: targetRippleMaterial(),
    castShadow: false,
    receiveShadow: false
  }).runtime({ id, tags: ["highlight"], mutable: true });
}

function haloNode(id: string): AuraNodeBuilder<AuraSceneNode> {
  return primitives.sphere({
    name: id,
    size: [1, 1, 1],
    position: [0, -10, 0],
    material: material.pbr({ color: "#FFF3C4", emissive: "#FFE7A0", emissiveIntensity: 0.35, practical: true, roughness: 1, metallic: 0, opacity: 0.22 }),
    castShadow: false,
    receiveShadow: false
  }).runtime({ id, tags: ["halo"], mutable: true });
}

function newNode(
  seed: NodeSeedInput,
  base: Vec3,
  pieces: readonly MountedRigPiece[],
  tintableIds: readonly string[],
  initialYaw = 0
): StageNode {
  const traits = ASSET_TRAITS[seed.asset];
  const size = footprintM(seed.asset, seed.heightM);
  return {
    id: seed.id,
    role: seed.role,
    characterId: seed.characterId,
    asset: seed.asset,
    modelKey: seed.modelKey,
    heightM: seed.heightM,
    size,
    traits,
    drawnAs: "procedural",
    pieces,
    partAnchorsM: buildPartAnchorsMap(pieces),
    tintableIds,
    carryOffset: seed.carryOffset,
    defaultStyle: seed.defaultStyle,
    home: seed.at,
    base,
    visible: !seed.hidden,
    shownAt: -1,
    haloShown: 0,
    yaw: initialYaw,
    faceYaw: initialYaw,
    faceTarget: null,
    heading: initialYaw,
    rollAngle: 0,
    travelledDistance: 0,
    move: null,
    transient: null,
    appear: null,
    object: INITIAL_OBJECT_STATE,
    lift: new Tweened(0),
    scaleMul: new Tweened(1),
    topple: new Tweened(0),
    open: new Tweened(0),
    openProgress: new Tweened(0),
    pendingClose: false,
    pendingCloseSec: 0,
    carriedBy: null,
    carrying: null,
    carryFrom: null,
    carryBlend: 1,
    tint: seed.tint,
    drawn: { base, rotation: [0, initialYaw, 0], scale: [1, 1, 1], pivot: "base", centerHeight: seed.heightM / 2 },
    center: [base[0], base[1] + seed.heightM / 2, base[2]]
  };
}

function buildStory(
  story: StorySpec,
  cameraPose: CameraPose,
  reducedMotion = false,
  softwareRenderer = false,
  mobile = false
): BuiltStory {
  const look = worldLook(story.world);
  const builder = scene().background(look.background);
  for (const node of worldLookNodes(story.world, { reducedMotion, softwareRenderer, mobile })) builder.add(node);
  const world = buildWorldNodes(story.world, { reducedMotion, mobile });
  builder.addMany(world.nodes);

  const seeds = nodeSeeds(story);
  const layout = resolveLayout(seeds.map(layoutEntryFor));
  const nodes: StageNode[] = [];
  const seen = new Set<string>();

  for (const seed of seeds) {
    if (seen.has(seed.id)) continue;
    seen.add(seed.id);
    const rawBase = layout.get(seed.id) ?? SPOTS[seed.at];
    const traits = ASSET_TRAITS[seed.asset];
    const groundY = !traits.floats && rawBase[1] < 0.03 ? worldGroundElevation(story.world, rawBase[0], rawBase[2], seed.asset) : 0;
    const base: Vec3 = groundY > rawBase[1] ? [rawBase[0], groundY, rawBase[2]] : rawBase;
    const onStationTrack = story.world === "station" && Math.abs(base[2] - (-1.6)) <= 0.48;
    const initialYaw =
      onStationTrack && (seed.asset === "tunnel" || seed.asset === "gogo" || seed.asset === "gogoCarriage")
        ? Math.PI / 2
        : 0;
    const built = mountProceduralAsset({
      id: seed.id,
      key: seed.asset,
      heightM: seed.heightM,
      ...(seed.tint ? { tint: seed.tint } : {}),
      rootTags: ["wonder-node", seed.id, seed.role, seed.asset],
      partTags: ["wonder-node-part", seed.id, seed.role, seed.asset],
      interactive: true
    });
    const initPose: StagePose = {
      base,
      rotation: [0, initialYaw, 0],
      scale: [1, 1, 1],
      pivot: "base",
      centerHeight: seed.heightM / 2
    };
    const placedNodes = built.nodes.map((node, idx) => {
      const piece = built.pieces[idx];
      if (!piece) return node;
      const resolved = resolveHierarchicalPartTransform(
        initPose,
        undefined,
        piece.part,
        piece.anchorM,
        buildPartAnchorsMap(built.pieces),
        piece.parent
      );
      return node.position([resolved.position[0], resolved.position[1], resolved.position[2]]).rotation([
        resolved.rotation[0],
        resolved.rotation[1],
        resolved.rotation[2]
      ]);
    });
    builder.addMany(placedNodes);
    nodes.push(newNode(seed, base, built.pieces, built.tintableIds, initialYaw));
  }

  // E01's mirror shows Momo's reflection (a cast member, never a prop that happens to share the asset).
  const reflections: Reflection[] = [];
  const reflected = nodes.find((n) => n.role === "actor" && n.characterId === REFLECTED_CHARACTER);
  if (reflected) {
    for (const mirror of nodes) {
      if (mirror.role !== "prop" || mirror.asset !== "mirror") continue;
      const built = buildReflection(mirror, reflected);
      builder.addMany(built.nodes);
      reflections.push(built.reflection);
    }
  }
  for (const id of RING_IDS) builder.add(ringNode(id));
  for (const id of HALO_IDS) builder.add(haloNode(id));
  builder.addMany(buildWonderFlipbookNodes(reducedMotion));
  const waterTier = splashTier({ reducedMotion, mobile });
  const splash = storyHasWater(story) && waterTier !== "off" ? new WaterSplash(waterTier) : null;
  if (splash) builder.addMany(buildSplashNodes(waterTier));
  const printTier = footprintTier({ reducedMotion, mobile });
  const footprints = hasSoftFloor(story.world) && printTier !== "off" ? new SoftFootprints(printTier, story.world) : null;
  if (footprints) {
    for (const n of nodes) footprints.addWalker(n.id, n.pieces, n.heightM);
    builder.addMany(buildFootprintNodes(printTier));
  }
  builder.camera(camera.perspective({
    position: cameraPose.position,
    target: cameraPose.target,
    fov: cameraPose.fov,
    near: cameraPose.near,
    far: cameraPose.far
  }));
  return { story, builder, nodes, reflections, world, splash, footprints };
}

/** A reflection a story's scene draws (QA and tests). */
export interface StorySceneReflection {
  readonly id: string;
  /** The character it reflects and the mirror it is drawn in. */
  readonly of: string;
  readonly in: string;
  readonly drawnAs: "procedural";
  /** Runtime ids of its drawn pieces. */
  readonly pieceIds: readonly string[];
  readonly layout: ReflectionLayout;
}

/** Scene build of one story for QA and tests: the snapshot, plus synchronous procedural placement metadata. */
export interface StorySceneBuild {
  readonly builder: AuraSceneBuilder;
  /** Runtime ids of the story's actors and props, in build order. */
  readonly nodeIds: readonly string[];
  /** Every runtime id the stage moves (procedural sub-parts, reflections, highlight rings and halos included). */
  readonly runtimeIds: readonly string[];
  readonly drawnAs: ReadonlyMap<string, "procedural">;
  /** Rest positions after shared-spot layout. */
  readonly positions: ReadonlyMap<string, Vec3>;
  readonly reflections: readonly StorySceneReflection[];
  readonly dressing: { readonly proceduralProps: number };
}

/** Builds a story's scene exactly as `load` does (no mount). */
export function buildStoryScene(
  story: StorySpec,
  options: { readonly modelAvailable?: (key: ModelKey) => boolean; readonly aspect?: number } = {}
): StorySceneBuild {
  const built = buildStory(story, frameCamera(DEFAULT_CAMERA_PRESET, options.aspect ?? 16 / 9));
  return {
    builder: built.builder,
    nodeIds: built.nodes.map((n) => n.id),
    runtimeIds: [
      ...built.nodes.flatMap((n) => n.pieces.map((p) => p.runtimeId)),
      ...built.reflections.flatMap((r) => r.pieces.map((p) => p.runtimeId)),
      ...RING_IDS,
      ...HALO_IDS
    ],
    drawnAs: new Map(built.nodes.map((n) => [n.id, n.drawnAs])),
    positions: new Map(built.nodes.map((n) => [n.id, n.base])),
    reflections: built.reflections.map((r) => ({
      id: r.id,
      of: r.actorId,
      in: r.mirrorId,
      drawnAs: r.drawnAs,
      pieceIds: r.pieces.map((p) => p.runtimeId),
      layout: {
        heightM: r.heightM,
        size: r.size,
        k: r.k,
        glassCenterY: r.glassCenterY,
        glassRadius: r.glassRadius,
        baseZ: r.baseZ,
        maxShift: r.maxShift
      }
    })),
    dressing: { proceduralProps: built.world.proceduralProps }
  };
}

// ---------------------------------------------------------------- picking (pure)

/** A touch target as drawn this frame: its base point and size in metres. */
export interface PickCandidate {
  readonly id: string;
  readonly base: Vec3;
  readonly size: Vec3;
}

/** The generous hit box of a target: its bounds inflated 1.4x, at least 0.5 m on every edge. */
export function hitBox(candidate: PickCandidate): Box3 {
  return standingBox(candidate.base, candidate.size, HIT_INFLATE, HIT_MIN_SIZE_M);
}

/**
 * Which target a tap at CSS px (x, y) on a width x height canvas picks: a ray
 * through the tap (the engine's `raycastFirst`, nearest box wins) against every
 * hit box, else the target whose projected centre is nearest, when it lies
 * within 64 CSS px or 1.4x the target's own on-screen half-size.
 */
export function pickTargetAt(
  candidates: readonly PickCandidate[],
  cameraPose: CameraPose,
  x: number,
  y: number,
  width: number,
  height: number
): string | null {
  if (candidates.length === 0 || !(width > 0) || !(height > 0)) return null;
  const aspect = width / height;
  const targets: SceneQueryTarget[] = candidates.map((c) => {
    const box = hitBox(c);
    const size: Vec3 = [box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]];
    const center: Vec3 = [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2];
    return { nodeName: c.id, bounds: { min: box.min, max: box.max, center, size, floorY: box.min[1] } };
  });
  const hit = raycastFirst(
    {
      camera: {
        position: cameraPose.position,
        target: cameraPose.target,
        fov: cameraPose.fov,
        aspect,
        near: cameraPose.near,
        far: cameraPose.far,
        up: [0, 1, 0]
      },
      ndc: cssToNdc(x, y, width, height)
    },
    { targets }
  );
  if (hit?.nodeName) return hit.nodeName;
  // Screen-space fallback: a tap within 64 CSS px (or 1.4x the target's own half-size) of its centre counts.
  let best: string | null = null;
  let bestDistance = Infinity;
  for (const c of candidates) {
    const box = standingBox(c.base, c.size, 1, 0);
    const center: Vec3 = [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2];
    const projected = projectToNdc(center, cameraPose, aspect);
    if (!projected) continue;
    const cx = ((projected[0] + 1) / 2) * width;
    const cy = ((1 - projected[1]) / 2) * height;
    const rect = boxToCssRect(box, cameraPose, aspect, width, height);
    const radius = Math.max(HIT_RADIUS_PX, rect ? (Math.max(rect.w, rect.h) / 2) * HIT_INFLATE : 0);
    const distance = Math.hypot(x - cx, y - cy);
    if (distance <= radius && distance < bestDistance) {
      best = c.id;
      bestDistance = distance;
    }
  }
  return best;
}

/** The CSS-px rectangle of a target's hit area: its hit box on screen, at least 128 px square, kept inside the canvas. */
export function targetRectFor(
  candidate: PickCandidate,
  cameraPose: CameraPose,
  width: number,
  height: number
): TargetRect | null {
  if (!(width > 0) || !(height > 0)) return null;
  const rect = boxToCssRect(hitBox(candidate), cameraPose, width / height, width, height);
  if (!rect) return null;
  const minSide = HIT_RADIUS_PX * 2;
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const w = Math.min(Math.max(rect.w, minSide), width);
  const h = Math.min(Math.max(rect.h, minSide), height);
  return { id: candidate.id, x: clamp(cx - w / 2, 0, width - w), y: clamp(cy - h / 2, 0, height - h), w, h };
}

function resolveVeilColor(
  next: StorySpec,
  loadOptions?: { readonly nightVeil?: boolean }
): string {
  if (
    loadOptions?.nightVeil === true ||
    next.sleepCategory === "bedtime" ||
    next.world === "moonlit-nursery" ||
    next.world === "starlight-cloud"
  ) {
    return VEIL_NIGHT_COLOR;
  }
  return VEIL_COLOR;
}

/**
 * Resolves the transition veil colour for `swapSegment` (PRD 09 B3.3):
 * - `"none"` / `"cut"`: `null` (no veil fade; swaps directly with `<= 1` transition frame).
 * - `"train"`: warm station-amber `#F3DCB3` (or starlight navy `#161120` for night/bedtime worlds).
 * - `"fade"`: calm pastel `#FBF6EC` or starlight navy `#161120` — never harsh `#000000` black.
 */
export function resolveTransitionVeilColor(
  next: StorySpec,
  transition: SegmentTransition,
  loadOptions?: { readonly nightVeil?: boolean }
): string | null {
  if (transition === "none" || transition === "cut") {
    return null;
  }
  if (transition === "train") {
    if (
      loadOptions?.nightVeil === true ||
      next.sleepCategory === "bedtime" ||
      next.world === "moonlit-nursery" ||
      next.world === "starlight-cloud"
    ) {
      return VEIL_NIGHT_COLOR;
    }
    return VEIL_TRAIN_COLOR;
  }
  return resolveVeilColor(next, loadOptions);
}

function buildLullabyEpisodeSpec(world: WorldId): EpisodeSpec {
  return {
    id: `lullaby-${world}`,
    kind: "episode",
    version: 1,
    phase: "P2",
    number: 21,
    sleepCategory: "bedtime",
    host: "lumi",
    titleKey: "e01.title",
    world,
    cast: [
      { id: "lumi", at: "highLeft" },
      { id: "momo", at: "center" }
    ],
    props: [
      { id: "teddy", asset: "teddy", at: "left" },
      { id: "bed", asset: "bed", at: "backRight" },
      { id: "cushion", asset: "cushion", at: "frontLeft" }
    ],
    targetWords: [],
    supportWords: [],
    offlinePlayKey: "e01.offline",
    caregiverBridgeKey: "e01.bridge",
    review: {
      language: "approved",
      rights: "approved",
      reviewer: "stage",
      date: "2026-11-12"
    },
    beats: [],
    estimatedDurationSec: 180
  };
}

/** The calm scene shown before the first story loads: a world with no cast. */
function buildIdleScene(
  world: WorldId,
  cameraPose: CameraPose,
  reducedMotion = false,
  softwareRenderer = false,
  mobile = false
): { readonly builder: AuraSceneBuilder; readonly world: BuiltWorld } {
  const look = worldLook(world);
  const builder = scene().background(look.background);
  for (const node of worldLookNodes(world, { reducedMotion, softwareRenderer, mobile })) builder.add(node);
  const builtWorld = buildWorldNodes(world, { reducedMotion, mobile });
  builder.addMany(builtWorld.nodes);
  builder.camera(camera.perspective({
    position: cameraPose.position,
    target: cameraPose.target,
    fov: cameraPose.fov,
    near: cameraPose.near,
    far: cameraPose.far
  }));
  return { builder, world: builtWorld };
}

function createMobileFramePacer(
  win: Window | null,
  minIntervalMsForTick: () => number
): {
  readonly requestFrame: (callback: (time: number) => void) => number;
  readonly cancelFrame: (handle: number) => void;
} | null {
  if (!win || typeof win.requestAnimationFrame !== "function" || typeof win.cancelAnimationFrame !== "function") {
    return null;
  }
  let nextLogicalId = 1;
  let lastDispatchedMs = -1_000_000;
  const activeNativeByLogical = new Map<number, number>();
  return {
    requestFrame(callback) {
      const logicalId = nextLogicalId;
      nextLogicalId += 1;
      const onRaf = (nowMs: number): void => {
        if (!activeNativeByLogical.has(logicalId)) return;
        const minInterval = minIntervalMsForTick();
        if (minInterval > 0 && nowMs - lastDispatchedMs < minInterval) {
          const rescheduled = win.requestAnimationFrame(onRaf);
          activeNativeByLogical.set(logicalId, rescheduled);
          return;
        }
        activeNativeByLogical.delete(logicalId);
        lastDispatchedMs = nowMs;
        callback(nowMs);
      };
      const initial = win.requestAnimationFrame(onRaf);
      activeNativeByLogical.set(logicalId, initial);
      return logicalId;
    },
    cancelFrame(logicalId) {
      const nativeId = activeNativeByLogical.get(logicalId);
      activeNativeByLogical.delete(logicalId);
      if (nativeId !== undefined) {
        win.cancelAnimationFrame(nativeId);
      }
    }
  };
}

// ---------------------------------------------------------------- the stage

export async function createStage(options: StageOptions): Promise<WonderStage> {
  let reducedMotion = options.reducedMotion;
  const manualClock = options.manualClock === true;
  const director: AnimationDirector = createAnimationDirector({ reducedMotion });
  const mountTimeoutMs = options.mountTimeoutMs !== undefined && options.mountTimeoutMs > 0 ? options.mountTimeoutMs : MOUNT_TIMEOUT_MS;
  const host = resolveTarget(options.target);
  const hostWin = host?.ownerDocument?.defaultView ?? null;
  const softwareRenderer = detectSoftwareWebGL(host);
  const mobileProfile = host !== null && !softwareRenderer && detectMobileThermalProfile(hostWin);
  const warnings: string[] = [];
  const warn = (message: string): void => {
    if (!warnings.includes(message)) {
      warnings.push(message);
      if (warnings.length > 40) warnings.shift();
    }
  };

  // ---- soft veil & freeze-frame cover over scene swaps (a calm transition, never a blue flash or debug rings)
  let veil: HTMLDivElement | null = null;
  let freezeCanvas: HTMLCanvasElement | null = null;
  if (host && typeof document !== "undefined") {
    if (getComputedStyle(host).position === "static") host.style.position = "relative";
    freezeCanvas = document.createElement("canvas");
    freezeCanvas.className = "ww-stage-freeze";
    freezeCanvas.setAttribute("aria-hidden", "true");
    freezeCanvas.style.cssText =
      "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:1;opacity:0;display:none;";
    host.appendChild(freezeCanvas);
    veil = document.createElement("div");
    veil.className = "ww-stage-veil";
    veil.setAttribute("aria-hidden", "true");
    veil.style.cssText = `position:absolute;inset:0;pointer-events:none;z-index:2;background:${VEIL_COLOR};opacity:1;`;
    host.appendChild(veil);
  }
  const setVeil = async (opacity: number, durationMs = VEIL_MS): Promise<void> => {
    if (!veil) return;
    const instant = reducedMotion || durationMs <= 0;
    veil.style.transition = instant ? "none" : `opacity ${durationMs}ms ease-in-out`;
    veil.style.opacity = String(opacity);
    if (!instant) await sleep(durationMs + 20);
  };
  const captureFreezeFrame = (): boolean => {
    if (!freezeCanvas || !gameHandle) return false;
    const src = gameHandle.app.canvas;
    if (!src || src.width <= 0 || src.height <= 0) return false;
    try {
      // Draw one synchronous frame right before copying so non-preserved WebGL2/WebGPU backbuffers hold pixels.
      gameHandle.app.step(0);
      if (freezeCanvas.width !== src.width || freezeCanvas.height !== src.height) {
        freezeCanvas.width = src.width;
        freezeCanvas.height = src.height;
      }
      const ctx = freezeCanvas.getContext("2d");
      if (!ctx) return false;
      ctx.clearRect(0, 0, freezeCanvas.width, freezeCanvas.height);
      ctx.drawImage(src, 0, 0, freezeCanvas.width, freezeCanvas.height);
      const cx = Math.max(0, Math.floor(freezeCanvas.width * 0.5) - 1);
      const cy = Math.max(0, Math.floor(freezeCanvas.height * 0.5) - 1);
      const sample = ctx.getImageData(cx, cy, 2, 2).data;
      const hasOpaquePixels = (sample[3] ?? 0) > 16 || (sample[7] ?? 0) > 16 || (sample[11] ?? 0) > 16 || (sample[15] ?? 0) > 16;
      if (!hasOpaquePixels) return false;
      freezeCanvas.style.transition = "none";
      freezeCanvas.style.display = "block";
      freezeCanvas.style.opacity = "1";
      return true;
    } catch {
      return false;
    }
  };
  const clearFreezeFrame = async (crossfadeMs = 0): Promise<void> => {
    if (!freezeCanvas || freezeCanvas.style.display === "none") return;
    const fadeMs = reducedMotion ? 0 : crossfadeMs;
    if (fadeMs > 0) {
      freezeCanvas.style.transition = `opacity ${fadeMs}ms ease-out`;
      freezeCanvas.style.opacity = "0";
      await sleep(fadeMs + 20);
    } else {
      freezeCanvas.style.transition = "none";
      freezeCanvas.style.opacity = "0";
    }
    freezeCanvas.style.display = "none";
  };

  // ---- first mount: a calm world with no cast
  let gameHandle: Prd09Game<string, string> | null = null;
  const aspectNow = (): number => {
    const canvas = gameHandle?.app.canvas;
    const w = canvas?.clientWidth || host?.clientWidth || 16;
    const h = canvas?.clientHeight || host?.clientHeight || 9;
    return w > 0 && h > 0 ? w / h : 16 / 9;
  };
  const initialWorld: WorldId = "meadow";
  const initialIdle = buildIdleScene(
    initialWorld,
    frameCamera(DEFAULT_CAMERA_PRESET, aspectNow()),
    reducedMotion,
    softwareRenderer,
    mobileProfile
  );
  let currentWorld: BuiltWorld | null = initialIdle.world;
  let activeWorldForPacer: WorldId = initialWorld;

  // Desktop live sessions select `"auto"` (WebGPU-first with clean WebGL2 fallback);
  // handheld iOS/Android devices default to `"webgl2"` (hardware depth24 shadow maps, zero
  // WebGPU pushErrorScope IPC sync or rgba16f shadow bandwidth), and deterministic `?manual=1` /
  // software CI also run synchronous `"webgl2"`. Explicit `?backend=webgpu|webgl2` always wins.
  const explicitBackend =
    options.backend === "webgpu" || options.backend === "webgl2" ? options.backend : undefined;
  const resolvedBackend: "auto" | "webgpu" | "webgl2" =
    host === null
      ? (options.backend ?? "auto")
      : (explicitBackend ?? (manualClock || softwareRenderer || mobileProfile ? "webgl2" : "auto"));

  const mobileFramePacer =
    mobileProfile && !manualClock
      ? createMobileFramePacer(hostWin, () =>
          reducedMotion || isSleepyStarWorld(activeWorldForPacer) ? 31.5 : 15.2
        )
      : null;

  const lookOpts = lookAppOptions(initialWorld, { mobile: mobileProfile, softwareRenderer });
  const gameOptions = {
    id: "wonder-world",
    target: options.target,
    scene: () => initialIdle.builder,
    autoStart: true,
    qualityRebuild: { flags: ["game"] },
    ...lookOpts,
    ...(mobileFramePacer ? { loop: mobileFramePacer } : {}),
    output:
      mobileProfile || softwareRenderer
        ? {
            toneMapping: "neutral" as const,
            neutralCurve: "khronos" as const
          }
        : {
            preset: "product-studio" as const,
            toneMapping: "neutral" as const,
            neutralCurve: "khronos" as const
          },
    renderer: {
      ...lookOpts.renderer,
      backend: resolvedBackend,
      allowFallback: true,
      ...(softwareRenderer || mobileProfile ? { antialias: false } : {}),
      morph: "gpu" as const
    },
    ...(options.sound !== undefined ? { sound: options.sound } : {})
  };
  const created = createGame<string, string>(gameOptions);
  gameHandle = created;
  const app = created.app;
  created.start();

  let disposed = false;
  const isAppDisposed = (): boolean =>
    disposed || app.renderTermination?.()?.state === "disposed" || created.runtime.disposed;

  let renderPaused = false;
  let sleepyStarsCooldown = 0;
  const flipbookTimers = new Map<WonderFlipbookChannel, number>();

  const parkFlipbooks = (): void => {
    if (isAppDisposed()) return;
    for (const channel of ["ripple", "sparks", "dust"] as const) {
      flipbookTimers.delete(channel);
      const id = WONDER_FLIPBOOK_NODE_IDS[channel];
      const h = handle(id);
      if (h) {
        try {
          h.setPosition(0, -10, 0);
          h.setVisible(false);
        } catch {
          // Node absent in reducedMotion scenes.
        }
      }
    }
  };

  const triggerFlipbook = (channel: WonderFlipbookChannel, at: Vec3): void => {
    if (isAppDisposed() || reducedMotion || renderPaused || host === null) return;
    const id = WONDER_FLIPBOOK_NODE_IDS[channel];
    const h = handle(id);
    if (!h) return;
    try {
      h.setPosition(at[0], at[1], at[2]);
      h.setVisible(true);
      flipbookTimers.set(channel, flipbookDurationSec(channel));
    } catch {
      // Ignore if node is mid-swap.
    }
  };

  let vfx: WonderVfxEmitter | null = null;
  if (app.effects) {
    try {
      registerWonderVfxPresets(app.effects);
      const rawVfx = createWonderVfxEmitter(app.effects, () => reducedMotion || renderPaused || host === null);
      vfx = {
        fire(kind, at, color) {
          rawVfx.fire(kind, at, color);
          const channel = flipbookChannelForVfx(kind);
          if (channel !== null) {
            triggerFlipbook(channel, [at[0], at[1], at[2]]);
          }
        },
        resetSeed() {
          rawVfx.resetSeed();
          parkFlipbooks();
        }
      };
    } catch (error) {
      warn(`vfx: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const syncEffectsRuntime = (): void => {
    if (isAppDisposed() || !app.effects) return;
    app.effects.runtime = host !== null && !reducedMotion && !renderPaused ? "on" : "off";
  };
  const warmOptions = () => ({
    ...WARM_OPTIONS,
    // Headless Node tests (`host === null`) have no HTTP server or GPU canvas for HDRI/texture fetches.
    frames: host !== null ? 1 : 0,
    stableFrames: softwareRenderer || mobileProfile ? 2 : 3,
    maxFrames: host !== null ? (softwareRenderer || mobileProfile ? 3 : WARM_OPTIONS.maxFrames) : 2,
    waitForEnvironment: host !== null,
    waitForTextures: host !== null
  });

  // ---- live state
  let mounted = false;
  let warming = false;
  let warmed = false;
  let swapCount = 0;
  let loadSeq = 0;
  let story: StorySpec | null = null;
  let worldId: WorldId | null = null;
  let speechViseme: VisemeCode | null = null;
  let speechVisemeOpenness: number | null = null;
  let rawSpeechEnergy: number | null = null;
  const faceRigs = new Map<string, ReturnType<typeof animation.faceRig>>();
  const faceRigSlot = new Map<string, number>();
  let nodes = new Map<string, StageNode>();
  let order: StageNode[] = [];
  let reflections: Reflection[] = [];
  let splash: WaterSplash | null = null;
  let footprints: SoftFootprints | null = null;
  let songRun: SongRun | null = null;
  let activeTargets: string[] = [];
  let time = 0;
  let cameraPreset: CameraPresetId = DEFAULT_CAMERA_PRESET;
  let cameraFrom: CameraPose | null = null;
  let cameraElapsed = 0;
  let cameraDuration = 0;
  let cameraApplied: CameraPose | null = null;
  const written = new Map<string, WrittenTransform>();
  const lastPartsByNode = new Map<string, ArticulatedPoseMap | undefined>();
  const vocalTimers = new Map<string, { remainingSec: number; durationSec: number }>();
  const propActionTimers = new Map<
    string,
    { action: ActiveCharacterPropAction; remainingSec: number; durationSec: number; targetId?: string }
  >();
  /** Which target each highlight ring circles, and since when (stage time), for the soft opening. */
  const ringOwner: (string | null)[] = RING_IDS.map(() => null);
  const ringSince: number[] = RING_IDS.map(() => 0);
  let proceduralNodeCount = 0;

  const startVocalBurst = (nodeId: string, durationSec = 0.95): void => {
    vocalTimers.set(nodeId, { remainingSec: durationSec, durationSec });
  };

  const startPropAction = (
    actorId: string,
    action: ActiveCharacterPropAction,
    durationSec: number,
    targetId?: string
  ): void => {
    propActionTimers.set(actorId, {
      action,
      remainingSec: durationSec,
      durationSec,
      ...(targetId !== undefined ? { targetId } : {})
    });
  };

  const nearestShownHostActor = (nearPos?: Vec3): StageNode | undefined => {
    let best: StageNode | undefined;
    let bestDist = Infinity;
    for (const candidate of order) {
      if (candidate.role !== "actor" || !isShown(candidate) || isOffStage(candidate.home)) continue;
      if (!BIPED_CARRIER_ASSETS.has(candidate.asset) && candidate.characterId === null) continue;
      if (!nearPos) return candidate;
      const d = distance3(currentPosition(candidate), nearPos);
      if (d < bestDist) {
        bestDist = d;
        best = candidate;
      }
    }
    return best;
  };

  const handle = (id: string): AuraRuntimeNodeHandle | undefined => {
    if (isAppDisposed()) return undefined;
    try {
      return app.nodes.get(id);
    } catch {
      return undefined;
    }
  };

  /** Pull-back (1 = none) and sideways slide that keep the beat's subjects on screen; eased so the camera never jumps. */
  let fitDolly = 1;
  let fitDollyGoal = 1;
  let fitPan = 0;
  let fitPanGoal = 0;
  const cameraPoseNow = (): CameraPose => {
    const to = dollyPose(panPose(frameCamera(cameraPreset, aspectNow()), fitPan), fitDolly);
    if (cameraFrom && cameraElapsed < cameraDuration) {
      return lerpCameraPose(cameraFrom, to, ease("inOutSine", cameraElapsed / cameraDuration));
    }
    return to;
  };

  const applyCamera = (pose: CameraPose, cut: boolean): void => {
    if (isAppDisposed()) return;
    if (!cut && cameraApplied && sameCameraPose(pose, cameraApplied)) return;
    try {
      app.camera?.setPose(
        { position: pose.position, target: pose.target, fov: pose.fov, near: pose.near, far: pose.far, up: [0, 1, 0] },
        cut ? { cut: true } : undefined
      );
      cameraApplied = pose;
    } catch (error) {
      warn(`camera: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  let lastObservedAspect = aspectNow();
  const reframeForViewport = (): void => {
    if (isAppDisposed() || warming) return;
    const nextAspect = aspectNow();
    if (Math.abs(nextAspect - lastObservedAspect) < 1e-4 && cameraApplied !== null) return;
    lastObservedAspect = nextAspect;
    applyCamera(cameraPoseNow(), cameraElapsed >= cameraDuration);
    if (manualClock && mounted && !renderPaused) {
      try {
        app.step(0);
      } catch {
        // Headless or lost-context fallback.
      }
    }
  };

  const resizeCleanups: Array<() => void> = [];
  if (host && typeof window !== "undefined") {
    const onWinResize = (): void => reframeForViewport();
    window.addEventListener("resize", onWinResize, { passive: true });
    window.addEventListener("orientationchange", onWinResize, { passive: true });
    resizeCleanups.push(() => {
      window.removeEventListener("resize", onWinResize);
      window.removeEventListener("orientationchange", onWinResize);
    });
    const vv = window.visualViewport;
    if (vv) {
      vv.addEventListener("resize", onWinResize, { passive: true });
      resizeCleanups.push(() => vv.removeEventListener("resize", onWinResize));
    }
    if (typeof ResizeObserver === "function") {
      const observer = new ResizeObserver(() => reframeForViewport());
      observer.observe(host);
      if (app.canvas && app.canvas !== host) observer.observe(app.canvas);
      resizeCleanups.push(() => observer.disconnect());
    }
  }

  /**
   * Stops the engine's own frames until the returned function runs (07 B41), preventing rAF overlap
   * with `warmPrograms` device leases behind the opaque veil.
   */
  const pauseDrawing = (): (() => void) => {
    const runtime = gameHandle?.runtime;
    if (!runtime || !runtime.running) return () => undefined;
    try {
      runtime.pause();
    } catch {
      return () => undefined;
    }
    return () => {
      if (disposed || manualClock || renderPaused || runtime.disposed || !runtime.paused) return;
      try {
        runtime.resume();
      } catch {
        // disposed meanwhile: nothing to draw
      }
    };
  };

  const settleFirstMount = async (): Promise<void> => {
    await withTimeout(app.ready(), mountTimeoutMs);
    const failure = host !== null && !disposed ? mountFailureMessage(app) : null;
    if (failure !== null) {
      throw new Error(`The 3D renderer could not start: ${failure.slice(0, 200)}`);
    }
    const presented = await withTimeout(created.ready(), mountTimeoutMs);
    if (presented === "timeout") warn(`first frame: no drawn frame within ${mountTimeoutMs} ms; continuing`);
    if (app.effects) app.effects.runtime = "off";
    applyCamera(frameCamera(DEFAULT_CAMERA_PRESET, aspectNow()), true);
    const resumeFirstWarm = pauseDrawing();
    try {
      await warmPrograms(app, warmOptions());
    } catch (error) {
      warn(`warmPrograms: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      resumeFirstWarm();
    }
    syncEffectsRuntime();
    if (manualClock && !disposed) {
      try {
        if (created.runtime.running) created.runtime.pause();
        app.step(0);
      } catch {
        // Headless or lost-context fallback.
      }
    }
    if (!disposed) await setVeil(0);
  };
  let readyPromise: Promise<void> = settleFirstMount();
  try {
    await readyPromise;
  } catch (error) {
    disposed = true;
    void created.dispose().catch(() => undefined);
    throw error;
  }

  // ---- node lookup and placement
  const groundYAt = (x: number, z: number, asset?: StageAssetKey): number =>
    worldGroundElevation(worldId, x, z, asset);

  const occupantsFor = (mover: StageNode | null): Occupant[] => {
    const out: Occupant[] = [];
    for (const other of order) {
      if ((mover !== null && other.id === mover.id) || !other.visible || other.carriedBy) continue;
      if (other.object.gone || (other.appear !== null && !other.appear.showing)) continue;
      const liftM =
        other.asset === "lift"
          ? (other.lift.target / LIFT_STEP_M) * LIFT_CAB_HEIGHT_M
          : other.lift.target;
      out.push({
        id: other.id,
        position: other.move ? other.move.to : other.base,
        role: other.role === "actor" ? "actor" : other.traits.layout,
        asset: other.asset,
        width: other.size[0],
        depth: other.size[2],
        height: other.size[1],
        open: other.object.open,
        openProgress: other.openProgress.value,
        yaw: other.yaw,
        liftM,
        ...(other.traits.restAt !== undefined ? { restHeight: other.traits.restAt * other.heightM } : {})
      });
    }
    return out;
  };

  const collidersFor = (mover: StageNode): PathCollider[] => {
    const list: PathCollider[] = [];
    for (const other of order) {
      if (other.id === mover.id || !other.visible || other.carriedBy) continue;
      if (other.object.gone || (other.appear !== null && !other.appear.showing)) continue;
      // Moving actors with an active route reserve their target; stationary ones reserve their current base.
      const p = other.move ? other.move.to : other.base;
      const cosY = Math.abs(Math.cos(other.yaw));
      const sinY = Math.abs(Math.sin(other.yaw));
      const effW = cosY * other.size[0] + sinY * other.size[2];
      const effD = sinY * other.size[0] + cosY * other.size[2];
      list.push({
        id: other.id,
        asset: other.asset,
        x: p[0],
        y: p[1],
        z: p[2],
        halfW: effW * 0.5,
        halfD: effD * 0.5,
        height: other.size[1],
        door: other.traits.door === true,
        open: other.object.open,
        openProgress: other.openProgress.value,
        yaw: other.yaw
      });
    }
    for (const obs of worldStaticObstacles(worldId)) {
      list.push({
        id: `world:${obs.id}`,
        x: obs.x,
        y: 0,
        z: obs.z,
        halfW: obs.halfW,
        halfD: obs.halfD,
        height: obs.height
      });
    }
    return list;
  };

  /** Drawn and touchable: visible, not popped or eaten, and not riding a hidden carrier. */
  const isShown = (n: StageNode): boolean => {
    if (!n.visible || n.object.gone) return false;
    if (!n.carriedBy) return true;
    const carrier = nodes.get(n.carriedBy);
    return carrier === undefined || carrier.visible;
  };

  const currentPosition = (n: StageNode): Vec3 => {
    if (n.move) {
      const t = n.move.duration > 0 ? n.move.elapsed / n.move.duration : 1;
      return sampleMove(n.move.style, n.move.from, n.move.to, t, n.move.elapsed, reducedMotion, {
        waypoints: n.move.waypoints,
        waitSec: n.move.waitSec,
        totalDurationSec: n.move.duration
      }).position;
    }
    return n.base;
  };

  const detach = (item: StageNode): void => {
    if (!item.carriedBy) return;
    const carrier = nodes.get(item.carriedBy);
    item.base = item.drawn.base;
    item.carriedBy = null;
    item.carryFrom = null;
    item.carryBlend = 1;
    if (carrier && carrier.carrying === item.id) {
      carrier.carrying = null;
      director.setCarrying(carrier.id, false);
    }
  };

  const startMove = (n: StageNode, spot: SpotId, style: MoveStyle | undefined, hideOnArrival: boolean): void => {
    detach(n);
    n.home = spot;
    const from = currentPosition(n);
    const toRaw = placeAtSpot(
      spot,
      {
        id: n.id,
        role: n.role === "actor" ? "actor" : n.traits.layout,
        asset: n.asset,
        width: n.size[0],
        depth: n.size[2],
        height: n.size[1],
        floats: n.traits.floats === true,
        from
      },
      occupantsFor(n)
    );
    const elev = !n.traits.floats && toRaw[1] < 0.04 ? groundYAt(toRaw[0], toRaw[2], n.asset) : 0;
    const to: Vec3 = elev > toRaw[1] ? [toRaw[0], elev, toRaw[2]] : toRaw;
    const moveStyle = style ?? n.defaultStyle;
    const safe = planSafePath(
      from,
      to,
      {
        id: n.id,
        asset: n.asset,
        width: n.size[0],
        depth: n.size[2],
        height: n.size[1],
        floats: n.traits.floats === true
      },
      collidersFor(n)
    );
    n.base = from;
    if (safe.totalDistance < 0.01 && safe.waitSec <= 0) {
      n.move = null;
      n.base = to;
      director.setLocomotion(n.id, null);
      if (hideOnArrival) hide(n);
      return;
    }
    const travelSec = moveDurationSec(moveStyle, safe.totalDistance);
    n.move = {
      style: moveStyle,
      from,
      to,
      waypoints: safe.waypoints,
      waitSec: safe.waitSec,
      totalDistance: safe.totalDistance,
      duration: safe.waitSec + travelSec,
      hideOnArrival,
      rollStart: n.rollAngle,
      elapsed: 0
    };
    director.setLocomotion(n.id, moveStyle);
  };

  const show = (n: StageNode): void => {
    const wasHidden = !n.visible || n.object.gone || (n.appear !== null && !n.appear.showing);
    n.visible = true;
    if (wasHidden) n.shownAt = time;
    if (n.object.gone) {
      n.object = { ...n.object, gone: false };
      n.scaleMul.jump(Math.max(n.scaleMul.target, 0.35));
    }
    n.transient = n.transient?.hideAtEnd ? null : n.transient;
    if (wasHidden) n.appear = reducedMotion ? null : { showing: true, duration: SHOW_SEC, elapsed: 0 };
  };

  const hide = (n: StageNode): void => {
    if (!n.visible || (n.appear !== null && !n.appear.showing)) return;
    if (n.move) {
      n.travelledDistance += n.move.totalDistance;
      director.setDistanceTravelled(n.id, n.travelledDistance);
      n.base = n.move.to;
      n.move = null;
      director.setLocomotion(n.id, null);
    }
    if (reducedMotion) {
      n.visible = false;
      n.appear = null;
      return;
    }
    n.appear = { showing: false, duration: HIDE_SEC, elapsed: 0 };
  };

  const applyTint = (n: StageNode, tint: string): void => {
    n.tint = tint;
    try {
      for (const piece of n.pieces) {
        if (!n.tintableIds.includes(piece.runtimeId)) continue;
        const nextColor = n.traits.tintMode === "multiply" ? multiplyColor(piece.baseColor, tint) : tint;
        handle(piece.runtimeId)?.setMaterial(
          craftMaterial(piece.craft, nextColor, {
            ...(piece.craftTexture ? { craftTexture: piece.craftTexture } : {}),
            ...(piece.emissive !== undefined ? { emissive: piece.emissive } : {}),
            ...(piece.emissiveIntensity !== undefined ? { emissiveIntensity: piece.emissiveIntensity } : {})
          })
        );
      }
    } catch (error) {
      warn(`tint ${n.id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  /** Four-stage PBR car wash material progression for `splashy-car-wash` (`g06`). */
  const applyCarWashState = (state: "muddy" | "wet" | "foamy" | "gleaming"): void => {
    const car = nodes.get("car");
    if (!car) return;
    const palette: Record<typeof state, { readonly color: string; readonly roughness: number }> = {
      muddy: { color: "#A6896E", roughness: 0.88 },
      wet: { color: "#A4D2FF", roughness: 0.16 },
      foamy: { color: "#EEF8FF", roughness: 0.54 },
      gleaming: { color: "#FFFFFF", roughness: 0.12 }
    };
    const spec = palette[state];
    try {
      for (const piece of car.pieces) {
        if (!car.tintableIds.includes(piece.runtimeId)) continue;
        const nextColor = multiplyColor(piece.baseColor, spec.color);
        handle(piece.runtimeId)?.setMaterial(
          craftMaterial(piece.craft, nextColor, {
            ...(piece.craftTexture ? { craftTexture: piece.craftTexture } : {}),
            roughness: spec.roughness
          })
        );
      }
    } catch {
      // Material polish is best-effort.
    }
  };

  /** Gentle time-of-day bounce-fill shift for `"home-nook"` (`momos-day` & bedtime stories). */
  const shiftHomeNookTimeOfDay = (phase: "morning" | "midday" | "bedtime"): void => {
    if (story?.world !== "home-nook") return;
    const palette: Record<typeof phase, { readonly color: string; readonly intensity: number }> = {
      morning: { color: "#F6FAFF", intensity: 0.36 },
      midday: { color: "#F8FAFF", intensity: 0.34 },
      bedtime: { color: "#FFCF96", intensity: 0.32 }
    };
    const next = palette[phase];
    try {
      handle("home-nook bounce fill")?.setLight?.({ color: next.color, intensity: next.intensity });
    } catch {
      // Optional light transition.
    }
  };

  const stackOnSpot = (n: StageNode, appearing: boolean): void => {
    detach(n);
    const here = currentPosition(n);
    const to = placeAtSpot(
      n.home,
      { id: n.id, role: "stackable", width: n.size[0], height: n.size[1], from: here },
      occupantsFor(n)
    );
    const distance = distance3(here, to);
    if (appearing) {
      if (distance > 0.01) {
        n.move = null;
        n.base = to;
      }
      return;
    }
    n.transient = null;
    if (distance > 0.01) {
      n.move = {
        style: "hop",
        from: here,
        to,
        waypoints: [here, to],
        waitSec: 0,
        totalDistance: distance,
        duration: moveDurationSec("hop", distance),
        hideOnArrival: false,
        rollStart: n.rollAngle,
        elapsed: 0
      };
      n.base = here;
    }
  };

  const actorInDoorwayZone = (doorNode: StageNode): boolean => {
    const dp = currentPosition(doorNode);
    const swingReach = doorNode.traits.door ? 0.56 * doorNode.heightM : doorNode.size[2] * 0.65;
    for (const other of order) {
      if (other.id === doorNode.id || !isShown(other) || other.carriedBy) continue;
      if (other.traits.floats === true) continue;
      const op = currentPosition(other);
      const halfX = doorNode.size[0] * 0.6 + other.size[0] * 0.42;
      if (doorNode.asset === "lift") {
        // Lift gate slides along the +Z front face (`0.18 * heightM`); a stationary rider inside the cab (`z ~ 0`) clears the gate.
        const gateZ = dp[2] + 0.18 * doorNode.heightM;
        const straddlingGate =
          Math.abs(op[0] - dp[0]) < doorNode.size[0] * 0.48 + other.size[0] * 0.4 &&
          Math.abs(op[2] - gateZ) < other.size[2] * 0.35 + 0.03;
        if (straddlingGate) return true;
        if (other.move) {
          const crossesGate =
            (op[2] - gateZ) * (other.move.to[2] - gateZ) <= 0 &&
            (Math.abs(other.move.to[0] - dp[0]) < halfX || Math.abs(op[0] - dp[0]) < halfX);
          if (crossesGate) return true;
        }
        continue;
      }
      const minZ = dp[2] - (doorNode.size[2] * 0.5 + other.size[2] * 0.45 + 0.08);
      const maxZ = dp[2] + swingReach + other.size[2] * 0.45;
      if (Math.abs(op[0] - dp[0]) < halfX && op[2] > minZ && op[2] < maxZ) {
        return true;
      }
      if (other.move) {
        const fromZ = op[2];
        const toZ = other.move.to[2];
        const crossesThreshold = (fromZ - dp[2]) * (toZ - dp[2]) <= 0 && (Math.abs(other.move.to[0] - dp[0]) < halfX + 0.35 || Math.abs(op[0] - dp[0]) < halfX + 0.35);
        const entersZone = Math.abs(other.move.to[0] - dp[0]) < halfX && toZ > minZ && toZ < maxZ;
        const waypointInZone = other.move.waypoints.some(
          (wp) => Math.abs(wp[0] - dp[0]) < halfX && wp[2] > minZ && wp[2] < maxZ
        );
        if (crossesThreshold || entersZone || waypointInZone) {
          return true;
        }
      }
    }
    return false;
  };

  const executeDeferredClose = (n: StageNode): void => {
    n.pendingClose = false;
    n.pendingCloseSec = 0;
    if (!n.object.open) return;
    const settle = reducedMotion ? 0.35 : (n.traits.door ? 1.0 : 0.62);
    n.object = { ...n.object, open: false };
    if (n.traits.door) n.open.set(0, settle, "inOutSine");
    n.openProgress.set(0, settle, "inOutSine");
  };

  const objectAction = (n: StageNode, action: ObjectAction, tint: string | undefined): void => {
    const position = currentPosition(n);
    if (action === "open") {
      n.pendingClose = false;
      n.pendingCloseSec = 0;
    } else if (
      action === "close" &&
      (n.traits.door === true || n.asset === "barn" || n.asset === "lift") &&
      n.object.open &&
      actorInDoorwayZone(n)
    ) {
      n.pendingClose = true;
      n.pendingCloseSec = 0;
      return;
    }
    const appearing = !isShown(n) || n.shownAt === time || n.appear?.showing === true;
    const plan = planObjectAction(action, n.object, { door: n.traits.door === true, container: n.traits.container === true, x: position[0] });
    const settle = reducedMotion ? Math.min(plan.settleSec, 0.4) : plan.settleSec;
    const previous = n.object;
    n.object = plan.next;
    if (plan.next.lift !== previous.lift) n.lift.set(plan.next.lift, settle, plan.next.lift < previous.lift ? "inOutSine" : "outCubic");
    if (plan.next.scaleMul !== previous.scaleMul) n.scaleMul.set(plan.next.scaleMul, settle, "inOutSine");
    if (plan.next.toppled !== previous.toppled) n.topple.set(plan.next.toppled * TOPPLE_ANGLE, settle, "outCubic");
    if (n.traits.door && plan.next.open !== previous.open) n.open.set(plan.next.open ? DOOR_OPEN_ANGLE : 0, settle, "inOutSine");
    if (plan.next.open !== previous.open) {
      const openSettle = settle > 0 ? settle : (reducedMotion ? 0.32 : 0.62);
      n.openProgress.set(plan.next.open ? 1 : 0, openSettle, "inOutSine");
    }
    if (action === "stack") n.topple.set(0, 0.3, "inOutSine");
    if (plan.transient && !(plan.transient === "lidHop" && ANCHORED_STRUCTURE_ASSETS.has(n.asset))) {
      n.transient = { kind: plan.transient, duration: plan.durationSec, hideAtEnd: plan.hideAtEnd, halo: plan.halo, elapsed: 0 };
    }
    if (plan.stopMove && n.move) {
      n.base = currentPosition(n);
      n.move = null;
      director.setLocomotion(n.id, null);
      if (n.asset === "gogo") {
        for (const other of order) {
          if (other.asset === "gogoCarriage" && other.move) {
            other.base = currentPosition(other);
            other.move = null;
            director.setLocomotion(other.id, null);
          }
        }
      }
    }
    if (plan.rollBy !== 0 && !n.move && !n.carriedBy) {
      const toX = clamp(position[0] + plan.rollBy, -2.6, 2.6);
      const to: Vec3 = [toX, Math.max(position[1], groundYAt(toX, position[2], n.asset)), position[2]];
      const safe = planSafePath(
        position,
        to,
        { id: n.id, asset: n.asset, width: n.size[0], depth: n.size[2], height: n.size[1], floats: n.traits.floats === true },
        collidersFor(n)
      );
      n.move = {
        style: "roll",
        from: position,
        to,
        waypoints: safe.waypoints,
        waitSec: safe.waitSec,
        totalDistance: safe.totalDistance,
        duration: safe.waitSec + moveDurationSec("roll", safe.totalDistance),
        hideOnArrival: false,
        rollStart: n.rollAngle,
        elapsed: 0
      };
      n.base = position;
    }
    if (plan.next.toppled !== 0 && previous.toppled === 0 && !n.carriedBy && n.traits.floats !== true && position[1] > 0.01) {
      const toX = clamp(position[0] - plan.next.toppled * position[1] * TUMBLE_SPREAD, -2.6, 2.6);
      const to: Vec3 = [toX, groundYAt(toX, position[2], n.asset), position[2]];
      const dist = distance3(position, to);
      n.move = {
        style: "slide",
        from: position,
        to,
        waypoints: [position, to],
        waitSec: 0,
        totalDistance: dist,
        duration: Math.max(0.3, settle),
        hideOnArrival: false,
        rollStart: n.rollAngle,
        elapsed: 0
      };
      n.base = position;
    }
    if (action === "stack") stackOnSpot(n, appearing);
    if (action === "tint" && tint) applyTint(n, tint);
    if (action === "stack" && !n.visible) show(n);

    // Calm tactile VFX bursts & scene material cues (auto-muted when reducedMotion is on).
    const fxAt: Vec3 = [position[0], position[1] + n.heightM * 0.55, position[2]];
    if (action === "pop") {
      vfx?.fire("bubblePop", fxAt);
    } else if (action === "eat") {
      vfx?.fire("cookieCrumb", fxAt);
      if (n.asset === "banana") shiftHomeNookTimeOfDay("midday");
      const eater = n.carriedBy ? nodes.get(n.carriedBy) : nearestShownHostActor(position);
      if (eater && director.snapshot(eater.id)?.gesture !== "eat") {
        director.gesture(eater.id, "eat", false);
      }
    } else if (action === "bloom") {
      vfx?.fire("meadowPollen", fxAt);
    } else if (action === "glow") {
      vfx?.fire("starDust", fxAt);
      if (n.asset === "bed") shiftHomeNookTimeOfDay("bedtime");
    } else if (action === "wash") {
      if (story?.id === "splashy-car-wash") {
        const carNode = nodes.get("car");
        const carAt = carNode ? currentPosition(carNode) : fxAt;
        const burstPos: Vec3 = [carAt[0], carAt[1] + 0.45, carAt[2]];
        const washer = n.carriedBy ? nodes.get(n.carriedBy) : nodes.get("momo") ?? nearestShownHostActor(carAt);
        const holdingSponge = washer !== undefined && washer.carrying !== null;
        if (n.asset === "sponge" || holdingSponge) {
          applyCarWashState("foamy");
          vfx?.fire("soapFoam", burstPos);
          if (carNode && !reducedMotion) splash?.soapCar(carNode.drawn, carNode.heightM);
        } else {
          applyCarWashState("wet");
          vfx?.fire("waterDroplets", burstPos);
          const sinkNode = nodes.get("sink");
          if (sinkNode && !reducedMotion) splash?.runTap(sinkNode.drawn, sinkNode.heightM);
          if (carNode && n.id === carNode.id && !reducedMotion) splash?.wetCar(carNode.drawn, carNode.heightM);
        }
        if (washer && isShown(washer) && holdingSponge) {
          startPropAction(washer.id, "scrubTarget", 2.8, "car");
        }
      } else {
        vfx?.fire("waterDroplets", fxAt);
        if (n.asset === "sink") {
          if (!reducedMotion) splash?.runTap(n.drawn, n.heightM);
          const washer = nodes.get("momo") ?? nearestShownHostActor(position);
          if (washer && isShown(washer)) {
            startPropAction(washer.id, "washHands", 2.8, n.id);
          }
        }
      }
      if (n.asset === "sink") shiftHomeNookTimeOfDay("morning");
    } else if (action === "dry") {
      if (story?.id === "splashy-car-wash") {
        const carNode = nodes.get("car");
        const carAt = carNode ? currentPosition(carNode) : fxAt;
        applyCarWashState("gleaming");
        splash?.dryCar();
        vfx?.fire("starDust", [carAt[0], carAt[1] + 0.5, carAt[2]]);
        const dryer = n.carriedBy ? nodes.get(n.carriedBy) : nodes.get("momo") ?? nearestShownHostActor(carAt);
        if (dryer && isShown(dryer)) {
          startPropAction(dryer.id, "dryTarget", 2.6, "car");
        }
      } else {
        const dryer = n.carriedBy ? nodes.get(n.carriedBy) : nodes.get("momo") ?? nearestShownHostActor(position);
        if (dryer && isShown(dryer)) {
          startPropAction(dryer.id, "dryHands", 2.6, n.id);
        }
      }
    } else if (action === "wobble") {
      if (n.asset === "toothbrush") {
        const brusher = n.carriedBy ? nodes.get(n.carriedBy) : nodes.get("momo") ?? nearestShownHostActor(position);
        if (brusher && isShown(brusher)) {
          startPropAction(brusher.id, "brushTeeth", 3.0, n.id);
        }
      } else if (n.asset === "bubbleWand") {
        const blower = n.carriedBy ? nodes.get(n.carriedBy) : nodes.get("momo") ?? nearestShownHostActor(position);
        if (blower && isShown(blower)) {
          startPropAction(blower.id, "blowBubble", 2.2, n.id);
        }
      } else if (n.asset === "shaker") {
        const player = n.carriedBy ? nodes.get(n.carriedBy) : nearestShownHostActor(position);
        if (player && isShown(player)) {
          startPropAction(player.id, "playShaker", 1.8, n.id);
        }
      }
    } else if (action === "ring") {
      vfx?.fire(n.asset === "gogo" ? "steamPuff" : "musicNotes", fxAt);
    } else if (action === "go" && (n.asset === "gogo" || n.asset === "gogoCarriage")) {
      vfx?.fire("steamPuff", [position[0], position[1] + n.heightM * 0.9, position[2]]);
    } else if (action === "topple") {
      vfx?.fire("turfStep", [position[0], Math.max(0.05, position[1]), position[2]]);
    } else if (action === "bounce" && (n.asset === "drum" || n.asset === "toyPiano" || n.asset === "shaker")) {
      vfx?.fire("musicNotes", fxAt);
      const player = n.carriedBy ? nodes.get(n.carriedBy) : nearestShownHostActor(position);
      if (player && isShown(player)) {
        const playKind: ActiveCharacterPropAction =
          n.asset === "shaker" ? "playShaker" : n.asset === "toyPiano" ? "playPiano" : "playDrum";
        startPropAction(player.id, playKind, 1.8, n.id);
      }
    }
  };

  const carry = (carrierId: string, itemId: string | null): void => {
    const carrier = nodes.get(carrierId);
    if (!carrier) {
      warn(`carry: no node "${carrierId}"`);
      return;
    }
    if (itemId === null) {
      const item = carrier.carrying ? nodes.get(carrier.carrying) : undefined;
      carrier.carrying = null;
      director.setCarrying(carrier.id, false);
      propActionTimers.delete(carrier.id);
      if (!item) return;
      item.carriedBy = null;
      item.carryFrom = null;
      item.carryBlend = 1;
      const ahead = Math.max(carrier.carryOffset[2] * carrier.heightM, carrier.size[2] / 2 + item.size[2] / 2 + 0.06);
      const front = rotateYaw(carrier.yaw, [carrier.carryOffset[0] * carrier.heightM, 0, ahead]);
      const at = currentPosition(carrier);
      const dropX = clamp(at[0] + front[0], -2.6, 2.6);
      const dropZ = clamp(at[2] + front[2], -1.9, 1.5);
      const dropGroundY = item.traits.floats === true ? item.drawn.base[1] : groundYAt(dropX, dropZ, item.asset);
      const heldAt = Math.max(0, item.drawn.base[1] - dropGroundY);
      item.base = [dropX, dropGroundY, dropZ];
      item.lift.jump(Math.max(item.object.lift, heldAt));
      item.lift.set(item.object.lift, reducedMotion ? 0.35 : 0.65, reducedMotion ? "inOutSine" : "outBounceSoft");
      return;
    }
    const item = nodes.get(itemId);
    if (!item || item.id === carrier.id) {
      warn(`carry: no node "${itemId}"`);
      return;
    }
    if (carrier.carrying && carrier.carrying !== itemId) carry(carrierId, null);
    const pickupOrigin: Vec3 | null = item.visible ? currentPosition(item) : null;
    detach(item);
    item.move = null;
    director.setLocomotion(item.id, null);
    item.carriedBy = carrier.id;
    item.carryFrom = pickupOrigin;
    item.carryBlend = pickupOrigin && !reducedMotion ? 0 : 1;
    carrier.carrying = item.id;
    director.setCarrying(carrier.id, true);
    if (!item.visible) show(item);
    if (item.asset === "toothbrush") {
      startPropAction(carrier.id, "brushTeeth", 3.2, item.id);
    } else if (item.asset === "towel" && story?.id !== "splashy-car-wash") {
      startPropAction(carrier.id, "dryHands", 2.8, item.id);
    }
  };

  /**
   * Attaches `actorId` onto the seat/bench socket of a vehicle or carrier (`gogo`, `gogoCarriage`, `car`, `lift`),
   * or cleanly dismounts when `onId === null` (PRD 09 E.8). Supports multiple riders across carriages or seats.
   */
  const ride = (actorId: string, onId: string | null): void => {
    const actorNode = nodes.get(actorId);
    if (!actorNode) {
      warn(`ride: no node "${actorId}"`);
      return;
    }
    if (onId === null) {
      const prevCarrier = actorNode.carriedBy ? nodes.get(actorNode.carriedBy) : undefined;
      actorNode.carriedBy = null;
      actorNode.carryFrom = null;
      actorNode.carryBlend = 1;
      actorNode.move = null;
      director.setLocomotion(actorNode.id, null);
      for (const other of order) {
        if (other.carrying === actorNode.id) {
          other.carrying = null;
          director.setCarrying(other.id, false);
        }
      }
      const stepForward = prevCarrier
        ? Math.min(0.55, prevCarrier.size[2] * 0.5 + actorNode.size[2] * 0.4 + 0.06)
        : 0;
      const dismountNudge = prevCarrier ? rotateYaw(prevCarrier.yaw, [0, 0, stepForward]) : ([0, 0, 0] as const);
      const dropX = clamp(actorNode.drawn.base[0] + dismountNudge[0], -2.6, 2.6);
      const dropZ = clamp(actorNode.drawn.base[2] + dismountNudge[2], -1.9, 1.5);
      const dropGroundY =
        actorNode.traits.floats === true ? actorNode.drawn.base[1] : groundYAt(dropX, dropZ, actorNode.asset);
      actorNode.base = [dropX, dropGroundY, dropZ];
      actorNode.lift.jump(actorNode.object.lift);
      actorNode.topple.jump(0);
      return;
    }
    const carrier = nodes.get(onId);
    if (!carrier || carrier.id === actorNode.id || carrier.carriedBy === actorNode.id) {
      warn(`ride: no node "${onId}"`);
      return;
    }
    const boardOrigin: Vec3 | null = actorNode.visible
      ? actorNode.carriedBy
        ? actorNode.drawn.base
        : currentPosition(actorNode)
      : null;
    if (actorNode.carriedBy && actorNode.carriedBy !== carrier.id) {
      const oldCarrier = nodes.get(actorNode.carriedBy);
      if (oldCarrier && oldCarrier.carrying === actorNode.id) {
        oldCarrier.carrying = null;
        director.setCarrying(oldCarrier.id, false);
      }
    }
    actorNode.move = null;
    director.setLocomotion(actorNode.id, null);
    actorNode.lift.jump(0);
    actorNode.topple.jump(0);
    actorNode.carriedBy = carrier.id;
    actorNode.carryFrom = boardOrigin;
    actorNode.carryBlend = boardOrigin !== null && !reducedMotion ? 0 : 1;
    if (carrier.carrying === null && !BIPED_CARRIER_ASSETS.has(carrier.asset)) {
      carrier.carrying = actorNode.id;
    }
    if (!actorNode.visible) show(actorNode);
  };

  /**
   * Moves coupled `gogoCarriage` props in lockstep behind `gogo` when GoGo drives or exits along the track,
   * preserving carriage spacing so seated riders travel smoothly with the train consist.
   */
  const syncCoupledCarriagesMove = (gogoNode: StageNode, gogoFrom: Vec3, hideOnArrival: boolean): void => {
    const run = gogoNode.move;
    if (!run || run.style !== "drive") return;
    const dx = run.to[0] - gogoFrom[0];
    const dz = run.to[2] - gogoFrom[2];
    const travelDist = Math.hypot(dx, dz);
    if (travelDist < 0.01) return;
    for (const other of order) {
      if (other.id === gogoNode.id || other.asset !== "gogoCarriage" || !other.visible || other.carriedBy) continue;
      if (other.move !== null && other.move.elapsed === 0) continue;
      const carFrom = currentPosition(other);
      const hasRider = order.some((r) => r.carriedBy === other.id && r.visible);
      const onSameTrack = Math.abs(carFrom[2] - gogoFrom[2]) <= 0.85;
      if (!hasRider && !onSameTrack) continue;
      const toX = clamp(carFrom[0] + dx, -5.5, 5.5);
      const toZ = clamp(carFrom[2] + dz, -2.4, 2.0);
      const carTo: Vec3 = [toX, groundYAt(toX, toZ, other.asset), toZ];
      other.base = carFrom;
      other.move = {
        style: "drive",
        from: carFrom,
        to: carTo,
        waypoints: [carFrom, carTo],
        waitSec: run.waitSec,
        totalDistance: distance3(carFrom, carTo),
        duration: run.duration,
        hideOnArrival,
        rollStart: other.rollAngle,
        elapsed: 0
      };
      director.setLocomotion(other.id, "drive");
    }
  };

  // ---- actions
  const applyOne = (action: StageAction): void => {
    switch (action.do) {
      case "sfx": {
        const sfxAssetMap: Partial<Readonly<Record<string, readonly StageAssetKey[]>>> = {
          woof: ["sheru"],
          moo: ["cow"],
          baa: ["sheep"],
          quack: ["duck"],
          neigh: ["horse"],
          tweet: ["bird", "peeko"],
          trainChug: ["gogo"],
          whistle: ["gogo"],
          horn: ["gogo"]
        };
        const matchedAssets = sfxAssetMap[action.sound];
        if (matchedAssets) {
          for (const candidate of order) {
            if (isShown(candidate) && matchedAssets.includes(candidate.asset)) {
              startVocalBurst(candidate.id, 1.05);
            }
          }
        } else if (action.sound === "giggle" || action.sound === "yawn") {
          const hostActor = nearestShownHostActor();
          if (hostActor) startVocalBurst(hostActor.id, 0.9);
        } else if (action.sound === "bubbleBlow") {
          const wandNode = order.find((c) => c.asset === "bubbleWand" && c.carriedBy !== null);
          const blower = (wandNode?.carriedBy ? nodes.get(wandNode.carriedBy) : undefined) ?? nodes.get("momo") ?? nearestShownHostActor();
          if (blower && isShown(blower)) startPropAction(blower.id, "blowBubble", 2.1, wandNode?.id);
        } else if (action.sound === "drum" || action.sound === "shaker") {
          const player = nearestShownHostActor();
          if (player) startPropAction(player.id, action.sound === "shaker" ? "playShaker" : "playDrum", 1.6);
        }
        return;
      }
      case "music":
        return;
      case "song":
        startSong(action);
        return;
      case "camera": {
        if (action.preset === cameraPreset) return;
        const current = cameraPoseNow();
        cameraPreset = action.preset;
        if (reducedMotion) {
          cameraFrom = null;
          cameraElapsed = 0;
          cameraDuration = 0;
          applyCamera(frameCamera(action.preset, aspectNow()), true);
          return;
        }
        cameraFrom = current;
        cameraElapsed = 0;
        cameraDuration = CAMERA_EASE_SEC;
        return;
      }
      case "object": {
        const n = nodes.get(action.target);
        if (!n) {
          warn(`object: no node "${action.target}"`);
          return;
        }
        objectAction(n, action.action, action.tint);
        return;
      }
      case "carry":
        carry(action.actor, action.item);
        return;
      case "ride":
        ride(action.actor, action.on);
        return;
    }
    const n = nodes.get(action.actor);
    if (!n) {
      warn(`${action.do}: no node "${action.actor}"`);
      return;
    }
    switch (action.do) {
      case "enter": {
        if (!n.visible || n.object.gone) {
          n.object = { ...n.object, toppled: 0, lift: 0, floating: false };
          n.topple.jump(0);
          n.lift.jump(0);
        }
        const from = action.from ?? defaultEntrySpot(action.at, n.traits.floats === true);
        if (from !== action.at) {
          detach(n);
          const activeWand =
            n.asset === "bubble"
              ? order.find((c) => c.asset === "bubbleWand" && c.carriedBy !== null && isShown(c))
              : undefined;
          if (activeWand && action.from === undefined) {
            n.base = [
              activeWand.drawn.base[0],
              Math.max(0.35, activeWand.drawn.base[1] + activeWand.heightM * 0.78),
              activeWand.drawn.base[2] + 0.1
            ];
          } else {
            const placedFrom = placeAtSpot(
              from,
              {
                id: n.id,
                role: n.role === "actor" ? "actor" : n.traits.layout,
                asset: n.asset,
                width: n.size[0],
                depth: n.size[2],
                height: n.size[1],
                floats: n.traits.floats === true,
                from: SPOTS[from]
              },
              occupantsFor(n)
            );
            const fromElev = !n.traits.floats && placedFrom[1] < 0.04 ? groundYAt(placedFrom[0], placedFrom[2], n.asset) : 0;
            n.base = fromElev > placedFrom[1] ? [placedFrom[0], fromElev, placedFrom[2]] : placedFrom;
          }
          n.move = null;
        }
        show(n);
        startMove(n, action.at, action.style, false);
        return;
      }
      case "exit": {
        const to = action.to ?? defaultEntrySpot(n.home, n.traits.floats === true);
        if (!n.visible) {
          n.home = to;
          n.base = SPOTS[to];
          return;
        }
        const gogoFrom = n.asset === "gogo" ? currentPosition(n) : null;
        startMove(n, to, action.style, true);
        if (gogoFrom !== null) syncCoupledCarriagesMove(n, gogoFrom, true);
        return;
      }
      case "move": {
        show(n);
        const gogoFrom = n.asset === "gogo" ? currentPosition(n) : null;
        startMove(n, action.to, action.style, false);
        if (gogoFrom !== null) syncCoupledCarriagesMove(n, gogoFrom, false);
        return;
      }
      case "gesture":
        director.gesture(n.id, action.gesture, action.loop === true);
        if (action.gesture === "clap") {
          const p = currentPosition(n);
          vfx?.fire("starDust", [p[0], p[1] + n.heightM * 0.55, p[2] + 0.12]);
        } else if (action.gesture === "stomp") {
          const p = currentPosition(n);
          vfx?.fire("turfStep", [p[0], Math.max(0.04, p[1]), p[2]]);
        } else if (action.gesture === "happy" || action.gesture === "cheer") {
          const p = currentPosition(n);
          vfx?.fire("starDust", [p[0], p[1] + n.heightM * 0.85, p[2]]);
        }
        return;
      case "face":
        if (action.toward !== "viewer" && !nodes.has(action.toward)) warn(`face: no node "${action.toward}"`);
        n.faceTarget = action.toward;
        return;
      case "show":
        show(n);
        return;
      case "hide":
        hide(n);
        return;
    }
  };

  /** Applies one action; a failure is a warning, never a throw. */
  const applySafely = (action: StageAction): void => {
    try {
      applyOne(action);
    } catch (error) {
      warn(`apply ${action.do}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  // ---- songs (PRD 04 C06; 07 B20): lyric lines start on the story clock

  const namedNodes = (action: StageAction): string[] => {
    switch (action.do) {
      case "enter":
      case "exit":
      case "move":
      case "gesture":
      case "show":
      case "hide":
        return [action.actor];
      case "face":
        return action.toward === "viewer" ? [action.actor] : [action.actor, action.toward];
      case "carry":
        return action.item === null ? [action.actor] : [action.actor, action.item];
      case "ride":
        return action.on === null ? [action.actor] : [action.actor, action.on];
      case "object":
        return [action.target];
      case "sfx":
      case "music":
      case "camera":
      case "song":
        return [];
    }
  };

  const defaultPerformers = (): string[] =>
    order
      .filter((n) => n.role === "actor" && n.characterId !== null && isShown(n) && !(n.appear !== null && !n.appear.showing) && !isOffStage(n.home))
      .map((n) => n.id);

  const startSongLine = (run: SongRun, index: number): void => {
    const line = run.lines[index];
    if (!line) return;
    if (line.motion !== null) {
      const gesture = reducedMotion ? calmGesture(line.motion) : line.motion;
      for (const id of run.performers) director.gesture(id, gesture, false);
    }
  };

  const fireScheduledCue = (run: SongRun, cue: SongScheduledCue): void => {
    if (cue.actions.length === 0) return;
    for (const action of cue.actions) applySafely(action);
    resolveFocus();
    if (options.onSongCue) {
      try {
        options.onSongCue({
          song: run.song,
          line: cue.line,
          ...(cue.offsetMs > 0 ? { offsetMs: cue.offsetMs } : {}),
          actions: cue.actions
        });
      } catch (error) {
        warn(`onSongCue: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  };

  const advanceSong = (dtMs: number): void => {
    const run = songRun;
    if (!run) return;
    run.elapsedMs += dtMs;
    while (songRun === run) {
      const nextLineMs = run.next < run.lines.length ? (run.startsMs[run.next] ?? Infinity) : Infinity;
      const nextCueMs = run.nextCue < run.scheduledCues.length ? (run.scheduledCues[run.nextCue]?.atMs ?? Infinity) : Infinity;
      const earliestMs = Math.min(nextLineMs, nextCueMs);
      if (earliestMs > run.elapsedMs) break;
      if (nextLineMs <= nextCueMs) {
        const index = run.next;
        run.next += 1;
        startSongLine(run, index);
      } else {
        const cue = run.scheduledCues[run.nextCue];
        run.nextCue += 1;
        if (cue) fireScheduledCue(run, cue);
      }
    }
    const lastCueMs = run.scheduledCues.length > 0 ? (run.scheduledCues[run.scheduledCues.length - 1]?.atMs ?? 0) : 0;
    const endMs = Math.max(run.totalMs, lastCueMs);
    if (songRun === run && run.next >= run.lines.length && run.nextCue >= run.scheduledCues.length && run.elapsedMs >= endMs) {
      songRun = null;
    }
  };

  const startSong = (action: Extract<StageAction, { do: "song" }>): void => {
    songRun = null;
    const tag = `song ${action.song}`;
    if (!Object.prototype.hasOwnProperty.call(SONGS, action.song)) {
      warn(`song: no song "${action.song}"`);
      return;
    }
    const spec = SONGS[action.song];
    const recorded = AUDIO_MANIFEST.songs[action.song]?.durationMs;
    const startsMs = songCueTimesMs(action.song, recorded);
    const totalMs = recorded !== undefined && Number.isFinite(recorded) && recorded > 0 ? recorded : songLengthSec(spec) * 1000;
    const motions: (Gesture | null)[] = spec.lyrics.map((_, index) => {
      const motion = spec.motions[index];
      if (motion !== undefined && isGesture(motion)) return motion;
      warn(`${tag}: line ${index} has no motion that is a gesture (${motion ?? "none"})`);
      return null;
    });
    const cueBuckets = new Map<
      string,
      { line: number; offsetMs: number; atMs: number; order: number; actions: StageAction[] }
    >();
    let cueOrder = 0;
    for (const cue of action.cues ?? []) {
      if (!Number.isInteger(cue.line) || cue.line < 0 || cue.line >= spec.lyrics.length) {
        warn(`${tag}: cue line ${cue.line} is not one of its ${spec.lyrics.length} lyric lines`);
        continue;
      }
      const rawOffset =
        cue.offsetMs !== undefined && Number.isFinite(cue.offsetMs) ? Math.max(0, Math.round(cue.offsetMs)) : 0;
      const key = `${cue.line}:${rawOffset}`;
      let bucket = cueBuckets.get(key);
      if (!bucket) {
        bucket = {
          line: cue.line,
          offsetMs: rawOffset,
          atMs: Math.max(0, (startsMs[cue.line] ?? 0) + rawOffset),
          order: cueOrder,
          actions: []
        };
        cueOrder += 1;
        cueBuckets.set(key, bucket);
      }
      for (const cueAction of cue.stage) {
        if (cueAction.do === "song") {
          warn(`${tag}: a cue on line ${cue.line} starts song "${cueAction.song}"; a cue never starts a song (skipped)`);
          continue;
        }
        const unknown = namedNodes(cueAction).filter((id) => !nodes.has(id));
        for (const id of unknown) warn(`${tag}: a cue on line ${cue.line} (${cueAction.do}) names no node "${id}"`);
        if (unknown.length > 0) continue;
        bucket.actions.push(cueAction);
      }
    }
    const scheduledCues: SongScheduledCue[] = [...cueBuckets.values()]
      .filter((bucket) => bucket.actions.length > 0)
      .sort((a, b) => a.atMs - b.atMs || a.order - b.order);
    let performers: string[];
    if (action.performers === undefined) {
      performers = defaultPerformers();
    } else {
      performers = [];
      for (const id of action.performers) {
        if (!nodes.has(id)) warn(`${tag}: no performer node "${id}"`);
        else if (!performers.includes(id)) performers.push(id);
      }
    }
    songRun = {
      song: action.song,
      performers,
      startsMs,
      lines: motions.map((motion) => ({ motion })),
      scheduledCues,
      totalMs,
      next: 0,
      nextCue: 0,
      elapsedMs: 0
    };
    advanceSong(0);
  };

  // ---- sightlines: hosts step aside so nothing hides what the line is about (sightlines.ts)
  const sightlinesOn = options.sightlines !== false;
  let focus: BeatFocus = NO_FOCUS;

  /** Where a node will stand once its current move ends (carried nodes ride with their carrier). */
  const settledBase = (n: StageNode, depth = 0): Vec3 => {
    if (n.carriedBy) {
      const carrier = nodes.get(n.carriedBy);
      if (!carrier || depth > 3) return n.drawn.base;
      const at = settledBase(carrier, depth + 1);
      // Where it sits once a pickup or boarding blend ends: the carrier's socket, carried along to where the carrier stops.
      let seat: Vec3 = n.drawn.base;
      try {
        seat = carriedSocketTransform(n, carrier).position;
      } catch {
        // keep the drawn base
      }
      return [
        seat[0] - carrier.drawn.base[0] + at[0],
        seat[1] - carrier.drawn.base[1] + at[1],
        seat[2] - carrier.drawn.base[2] + at[2]
      ];
    }
    return n.move ? n.move.to : n.base;
  };

  const sightStates = (): SightState[] => {
    const shown = order.filter((n) => isShown(n) && !(n.appear !== null && !n.appear.showing));
    const bases = new Map(shown.map((n) => [n.id, settledBase(n)]));
    return shown.map((n) => {
      const base = bases.get(n.id)!;
      const attached: string[] = [];
      if (n.carriedBy) attached.push(n.carriedBy);
      if (n.carrying) attached.push(n.carrying);
      // What it rests on or rides inside (a sheep on a cloud, a teddy on a bed or in the lift cab): never counts as hiding it.
      for (const other of shown) {
        if (other.id === n.id) continue;
        const ob = bases.get(other.id)!;
        const over = Math.abs(base[0] - ob[0]) < other.size[0] / 2 + 0.05 && Math.abs(base[2] - ob[2]) < other.size[2] / 2 + 0.05;
        if (!over) continue;
        const restsOn = base[1] > ob[1] + other.size[1] * 0.25;
        const inside = (other.traits.layout === "container" || other.traits.layout === "surface") && n.size[1] <= other.size[1] + 0.05;
        if (restsOn || inside) attached.push(other.id);
      }
      // An open door, gate or barn shows what is in its doorway.
      const seeThrough = n.traits.layout === "occluder" && (n.object.open || n.openProgress.value > 0.5);
      // Leaving: an exit move, a move to an off-stage spot, or riding something that is leaving.
      const leavingNode = (m: StageNode): boolean => m.move !== null && (m.move.hideOnArrival || isOffStagePosition(m.move.to));
      const carrier = n.carriedBy ? nodes.get(n.carriedBy) : undefined;
      const leaving = leavingNode(n) || (carrier !== undefined && leavingNode(carrier));
      const keepInShot = n.role === "actor" && n.characterId !== null && !n.carriedBy;
      return { id: n.id, position: base, size: n.size, visible: true, attachedTo: attached, seeThrough, carriedBy: n.carriedBy, leaving, keepInShot };
    });
  };

  /** Recomputes how far the camera pulls back so the beat's subjects stay on screen (sightlines rule 1). */
  const refitCamera = (): void => {
    if (!sightlinesOn) {
      fitDollyGoal = 1;
      return;
    }
    const aspect = aspectNow();
    const base = frameCamera(cameraPreset, aspect);
    const fitted = subjectFramedPose(sightStates(), focus, cameraPreset, aspect);
    const d0 = Math.hypot(base.position[0] - base.target[0], base.position[1] - base.target[1], base.position[2] - base.target[2]);
    const d1 = Math.hypot(fitted.position[0] - fitted.target[0], fitted.position[1] - fitted.target[1], fitted.position[2] - fitted.target[2]);
    fitDollyGoal = d0 > 1e-6 ? d1 / d0 : 1;
    fitPanGoal = fitted.target[0] - base.target[0];
  };
  let refitTimer = 0;
  const updateFitDolly = (dt: number): void => {
    refitTimer -= dt;
    if (refitTimer <= 0) {
      refitTimer = 0.25;
      refitCamera();
    }
    if (reducedMotion) {
      fitDolly = fitDollyGoal;
      fitPan = fitPanGoal;
      return;
    }
    // About 0.6 s to settle: the same calm move as a preset change.
    const k = Math.min(1, dt * 5);
    fitDolly += (fitDollyGoal - fitDolly) * k;
    fitPan += (fitPanGoal - fitPan) * k;
    if (Math.abs(fitDolly - fitDollyGoal) < 1e-4) fitDolly = fitDollyGoal;
    if (Math.abs(fitPan - fitPanGoal) < 1e-4) fitPan = fitPanGoal;
  };

  const resolveFocus = (): void => {
    if (!sightlinesOn || focus.deliberateHiding || focus.subjects.length === 0) return;
    const subjects = new Set(focus.subjects);
    // Cast members and the creatures and toys that walk like them (teddy, cow, duck, sheep...) may step aside;
    // furniture, doors and small props never move.
    const movable: MovableActor[] = order
      .filter(
        (n) =>
          // ...and a prop the beat itself is moving (a rolling ball) may stop at a clear spot instead.
          (n.role === "actor" || n.traits.layout === "actor" || (n.move !== null && !n.move.hideOnArrival && n.traits.layout === "plain")) &&
          isShown(n) &&
          !n.carriedBy &&
          !isOffStage(n.home) &&
          !(n.move?.hideOnArrival ?? false) &&
          !order.some((o) => o.carrying === n.id)
      )
      .map((n) => ({
        id: n.id,
        role: "actor",
        asset: n.asset,
        width: n.size[0],
        depth: n.size[2],
        height: n.size[1],
        floats: n.traits.floats === true,
        position: settledBase(n),
        subject: subjects.has(n.id),
        authoredMove: n.move !== null
      }));
    if (movable.length === 0) return;
    const moves = resolveSightlines({ nodes: sightStates(), movable, occupants: occupantsFor(null), focus, preset: cameraPreset });
    for (const move of moves) {
      const n = nodes.get(move.id);
      if (n) {
        startMove(n, move.to, undefined, false);
        options.onSightlineMove?.({ id: move.id, to: move.to });
      }
    }
  };

  // ---- per-frame
  const targetYawFor = (n: StageNode, position: Vec3): number => {
    if (n.traits.round) return n.heading;
    if (n.move && n.traits.turns !== "none") {
      const heading = n.heading;
      if (n.traits.turns === "full") return heading;
      return clamp(wrapAngle(heading), -PARTIAL_TURN_LIMIT, PARTIAL_TURN_LIMIT);
    }
    if (n.faceTarget === "viewer") return 0;
    if (n.faceTarget) {
      const target = nodes.get(n.faceTarget);
      if (target) {
        const yaw = yawTowards(position, currentPosition(target));
        // A character looking at something keeps turned toward the child (sightlines rule 4).
        return sightlinesOn && !focus.deliberateHiding ? clampYawTowardCamera(yaw, position, cameraPoseNow(), FACE_CLAMP_RAD) : yaw;
      }
    }
    return n.faceYaw;
  };

  const step = (n: StageNode, dt: number): void => {
    n.lift.step(dt);
    n.scaleMul.step(dt);
    n.topple.step(dt);
    n.open.step(dt);
    n.openProgress.step(dt);
    if (n.carryBlend < 1) {
      n.carryBlend = Math.min(1, n.carryBlend + Math.max(0, dt) / 0.26);
      if (n.carryBlend >= 1) n.carryFrom = null;
    }
    if (n.pendingClose) {
      n.pendingCloseSec += Math.max(0, dt);
      if (!actorInDoorwayZone(n) || n.pendingCloseSec >= 3.6) {
        executeDeferredClose(n);
      }
    }
    if (n.transient) {
      n.transient.elapsed += dt;
      if (n.transient.elapsed >= n.transient.duration) {
        if (n.transient.hideAtEnd) {
          n.visible = false;
          n.scaleMul.jump(n.object.scaleMul);
        }
        n.transient = null;
      }
    }
    if (n.appear) {
      n.appear.elapsed += dt;
      if (n.appear.elapsed >= n.appear.duration) {
        if (!n.appear.showing) n.visible = false;
        n.appear = null;
      }
    }
    if (n.move) {
      n.move.elapsed += dt;
      const run = n.move;
      const t = run.duration > 0 ? run.elapsed / run.duration : 1;
      const sample = sampleMove(run.style, run.from, run.to, t, run.elapsed, reducedMotion, {
        waypoints: run.waypoints,
        waitSec: run.waitSec,
        totalDurationSec: run.duration
      });
      if (sample.heading !== null) n.heading = sample.heading;
      if (n.traits.round) n.rollAngle = run.rollStart + rollAngle(sample.travelled, n.heightM / 2);
      director.setDistanceTravelled(n.id, n.travelledDistance + sample.travelled);
      if (t >= 1) {
        n.travelledDistance += run.totalDistance;
        director.setDistanceTravelled(n.id, n.travelledDistance);
        n.base = run.to;
        n.move = null;
        director.setLocomotion(n.id, null);
        if (n.traits.turns === "full") n.faceYaw = n.heading;
        if (run.hideOnArrival) hide(n);
      }
    }
  };

  const appearScaleOf = (n: StageNode): number => {
    if (!n.appear) return 1;
    const u = n.appear.elapsed / Math.max(0.01, n.appear.duration);
    return n.appear.showing ? 0.6 + 0.4 * ease("outBackSoft", u) : 1 - 0.4 * ease("inOutSine", u);
  };

  const carriedSocketTransform = (
    item: StageNode,
    carrier: StageNode
  ): { readonly position: Vec3; readonly extraRotation: Vec3; readonly yaw: number } => {
    const cb = carrier.drawn.base;
    const h = carrier.heightM;
    const itemH = item.heightM;
    const carrierParts = lastPartsByNode.get(carrier.id);
    const activeProp = propActionTimers.get(carrier.id);
    const k = reducedMotion ? 0.45 : 1;

    // 1. Toothbrush: scrubs horizontally right across the carrier's open teeth during "brushTeeth" (tracked in head space), or rests angled in armR hand.
    if (item.asset === "toothbrush" && BIPED_CARRIER_ASSETS.has(carrier.asset)) {
      if (activeProp?.action === "brushTeeth") {
        const headAnchor = carrier.partAnchorsM.head ?? [0, 0.52 * h, 0];
        const headXform = resolveHierarchicalPartTransform(
          carrier.drawn,
          carrierParts,
          "head",
          headAnchor,
          carrier.partAnchorsM,
          "body"
        );
        const scrub = Math.sin(Math.PI * 2 * 4.4 * time) * 0.034 * k;
        const teethWorld = placePiece(
          { base: headXform.position, rotation: headXform.rotation, scale: headXform.scale, pivot: "base", centerHeight: 0 },
          [scrub, 0.562 * h - headAnchor[1], 0.305 * h - headAnchor[2]]
        );
        const tiltZ = 1.48;
        const headYaw = headXform.rotation[1];
        const bristleTipOffset = rotateYaw(headYaw, [
          -Math.sin(tiltZ) * 0.88 * itemH,
          Math.cos(tiltZ) * 0.88 * itemH,
          -0.09 * itemH
        ]);
        return {
          position: [
            teethWorld[0] - bristleTipOffset[0],
            Math.max(0.14, teethWorld[1] - bristleTipOffset[1]),
            teethWorld[2] - bristleTipOffset[2]
          ],
          extraRotation: [0, Math.PI, tiltZ],
          yaw: headYaw
        };
      }
      const restHand = rotateYaw(carrier.yaw, [0.22 * h, 0.28 * h, 0.24 * h]);
      return {
        position: [cb[0] + restHand[0], Math.max(0.14, cb[1] + restHand[1]), cb[2] + restHand[2]],
        extraRotation: [0.28, 0, 0.25],
        yaw: carrier.yaw
      };
    }

    // 2. Bubble wand: raised to mouth during "blowBubble" so the soap-film ring sits right in front of puffed cheeks.
    if (item.asset === "bubbleWand" && BIPED_CARRIER_ASSETS.has(carrier.asset)) {
      if (activeProp?.action === "blowBubble") {
        const headAnchor = carrier.partAnchorsM.head ?? [0, 0.52 * h, 0];
        const headXform = resolveHierarchicalPartTransform(
          carrier.drawn,
          carrierParts,
          "head",
          headAnchor,
          carrier.partAnchorsM,
          "body"
        );
        const mouthWorld = placePiece(
          { base: headXform.position, rotation: headXform.rotation, scale: headXform.scale, pivot: "base", centerHeight: 0 },
          [0.02 * h, 0.566 * h - headAnchor[1], 0.35 * h - headAnchor[2]]
        );
        const headYaw = headXform.rotation[1];
        const ringTipOffset = rotateYaw(headYaw, [-Math.sin(0.14) * 0.81 * itemH, Math.cos(0.14) * 0.81 * itemH, 0]);
        return {
          position: [
            mouthWorld[0] - ringTipOffset[0],
            Math.max(0.14, mouthWorld[1] - ringTipOffset[1]),
            mouthWorld[2] - ringTipOffset[2]
          ],
          extraRotation: [0, 0, 0.14],
          yaw: headYaw
        };
      }
      const restHand = rotateYaw(carrier.yaw, [0.2 * h, 0.26 * h, 0.25 * h]);
      return {
        position: [cb[0] + restHand[0], Math.max(0.14, cb[1] + restHand[1]), cb[2] + restHand[2]],
        extraRotation: [0.2, 0, -0.18],
        yaw: carrier.yaw
      };
    }

    // 3. Sponge / Towel physically held in outstretched palms right against the car door in G06 (`splashy-car-wash`).
    if (
      (item.asset === "sponge" || item.asset === "towel") &&
      (activeProp?.action === "scrubTarget" || activeProp?.action === "dryTarget")
    ) {
      const sweepZ = Math.sin(Math.PI * 2 * 3.2 * time) * 0.18 * k;
      if (carrier.partAnchorsM.armL && carrier.partAnchorsM.armR) {
        const armL = resolveHierarchicalPartTransform(
          carrier.drawn,
          carrierParts,
          "armL",
          carrier.partAnchorsM.armL,
          carrier.partAnchorsM,
          "body"
        );
        const armR = resolveHierarchicalPartTransform(
          carrier.drawn,
          carrierParts,
          "armR",
          carrier.partAnchorsM.armR,
          carrier.partAnchorsM,
          "body"
        );
        const palmL = placePiece({ base: armL.position, rotation: armL.rotation, scale: armL.scale, pivot: "base", centerHeight: 0 }, [-0.04 * h, -0.19 * h, 0.06 * h]);
        const palmR = placePiece({ base: armR.position, rotation: armR.rotation, scale: armR.scale, pivot: "base", centerHeight: 0 }, [0.04 * h, -0.19 * h, 0.06 * h]);
        const reachNudge = rotateYaw(carrier.yaw, [0, 0, 0.09]);
        return {
          position: [
            (palmL[0] + palmR[0]) * 0.5 + reachNudge[0],
            Math.max(0.16, (palmL[1] + palmR[1]) * 0.5 - itemH * 0.42),
            (palmL[2] + palmR[2]) * 0.5 + reachNudge[2]
          ],
          extraRotation: [0.22, 0, sweepZ],
          yaw: carrier.yaw
        };
      }
    }

    // 4. Towel held between rubbing hands during "dryHands" (`E19`).
    if (item.asset === "towel" && activeProp?.action === "dryHands") {
      const rub = Math.sin(Math.PI * 2 * 3.4 * time) * k;
      const worldOff = rotateYaw(carrier.yaw, [0.03 * rub, 0.42 * h - itemH * 0.45, 0.31 * h]);
      return {
        position: [cb[0] + worldOff[0], Math.max(0.15, cb[1] + worldOff[1]), cb[2] + worldOff[2]],
        extraRotation: [0.18, 0, 0.16 * rub],
        yaw: carrier.yaw
      };
    }

    // 5. Hat perched on Robot's articulated head (`E13`).
    if (item.asset === "hat" && carrier.asset === "robot") {
      const headAnchor = carrier.partAnchorsM.head ?? [0, 0.565 * h, 0];
      const headXform = resolveHierarchicalPartTransform(
        carrier.drawn,
        carrierParts,
        "head",
        headAnchor,
        carrier.partAnchorsM,
        "body"
      );
      const crown = placePiece(
        {
          base: headXform.position,
          rotation: headXform.rotation,
          scale: headXform.scale,
          pivot: "base",
          centerHeight: 0
        },
        [0, 0.835 * h - headAnchor[1], 0]
      );
      return {
        position: [crown[0], Math.max(0.2, crown[1]), crown[2]],
        extraRotation: [headXform.rotation[0], 0, headXform.rotation[2]],
        yaw: headXform.rotation[1]
      };
    }

    // 6. Bipeds (`momo`, `lulu`, `teddy`, `robot`) carrying food, balls, blocks, or shakers between articulated hands!
    if (
      BIPED_CARRIER_ASSETS.has(carrier.asset) &&
      carrier.partAnchorsM.armL &&
      carrier.partAnchorsM.armR &&
      item.characterId === null &&
      !ARTICULATED_CREATURE_ASSETS.has(item.asset)
    ) {
      const armL = resolveHierarchicalPartTransform(
        carrier.drawn,
        carrierParts,
        "armL",
        carrier.partAnchorsM.armL,
        carrier.partAnchorsM,
        "body"
      );
      const armR = resolveHierarchicalPartTransform(
        carrier.drawn,
        carrierParts,
        "armR",
        carrier.partAnchorsM.armR,
        carrier.partAnchorsM,
        "body"
      );
      const palmRelL: Vec3 = [-0.06 * h, -0.205 * h, 0.048 * h];
      const palmRelR: Vec3 = [0.06 * h, -0.205 * h, 0.048 * h];
      const palmL = placePiece({ base: armL.position, rotation: armL.rotation, scale: armL.scale, pivot: "base", centerHeight: 0 }, palmRelL);
      const palmR = placePiece({ base: armR.position, rotation: armR.rotation, scale: armR.scale, pivot: "base", centerHeight: 0 }, palmRelR);
      const forwardNudge = rotateYaw(carrier.yaw, [0, 0, Math.max(0.05, item.size[2] * 0.35)]);
      const midX = (palmL[0] + palmR[0]) * 0.5 + forwardNudge[0];
      const midY = Math.max(cb[1] + 0.16, (palmL[1] + palmR[1]) * 0.5 - itemH * 0.36);
      const midZ = (palmL[2] + palmR[2]) * 0.5 + forwardNudge[2];
      return {
        position: [midX, midY, midZ],
        extraRotation: [0, 0, 0],
        yaw: carrier.yaw
      };
    }

    const coRiders = order.filter((other) => other.carriedBy === carrier.id && other.visible);
    const riderIndex = coRiders.length > 1 ? coRiders.findIndex((other) => other.id === item.id) : -1;
    const centeredSlot = riderIndex >= 0 ? riderIndex - (coRiders.length - 1) * 0.5 : 0;

    // 7a. Passengers riding on `gogo` sit cleanly inside GoGo's rear open cab without clipping boiler or rails!
    if (carrier.asset === "gogo") {
      const cabOff = rotateYaw(carrier.yaw, [centeredSlot * 0.16 * h, 0.32 * h, -0.22 * h]);
      return {
        position: [cb[0] + cabOff[0], cb[1] + cabOff[1], cb[2] + cabOff[2]],
        extraRotation: [0, 0, 0],
        yaw: carrier.yaw
      };
    }

    // 7b. Passengers riding inside `gogoCarriage` (`peeko`, `momo`, `lulu`, `tiko`, `teddy`, `blanket`, letters) sit on the wooden passenger bench!
    if (carrier.asset === "gogoCarriage") {
      const benchOff = rotateYaw(carrier.yaw, [centeredSlot * 0.18 * h, 0.36 * h, -0.04 * h + centeredSlot * 0.08 * h]);
      return {
        position: [cb[0] + benchOff[0], cb[1] + benchOff[1], cb[2] + benchOff[2]],
        extraRotation: [0, 0, 0],
        yaw: carrier.yaw
      };
    }

    // 8. Passengers riding in `car` (`teddy` in `E20`) sit inside the cabin seat without slicing the roof!
    if (carrier.asset === "car") {
      const seatOff = rotateYaw(carrier.yaw, [centeredSlot * 0.16 * h, 0.24 * h, -0.03 * h]);
      return {
        position: [cb[0] + seatOff[0], cb[1] + seatOff[1], cb[2] + seatOff[2]],
        extraRotation: [0, 0, 0],
        yaw: carrier.yaw
      };
    }

    // 8b. Passengers riding on `lift` stand squarely on the moving `liftCab` platform!
    if (carrier.asset === "lift") {
      const cabRestY = cb[1] + (carrier.traits.restAt ?? 0.06) * h;
      const cabDeltaY = (carrier.lift.value / LIFT_STEP_M) * LIFT_CAB_HEIGHT_M;
      const liftOff = rotateYaw(carrier.yaw, [centeredSlot * 0.14 * h, 0, 0]);
      return {
        position: [cb[0] + liftOff[0], cabRestY + cabDeltaY, cb[2] + liftOff[2]],
        extraRotation: [0, 0, 0],
        yaw: carrier.yaw
      };
    }

    // 9. Bipeds hugging/carrying a plush or companion (`teddy` in `E14`) cradle them warmly against their chest!
    if (BIPED_CARRIER_ASSETS.has(carrier.asset) && (item.characterId !== null || ARTICULATED_CREATURE_ASSETS.has(item.asset))) {
      const hugOff = rotateYaw(carrier.yaw, [0, Math.max(0.18, 0.3 * h - itemH * 0.18), 0.22 * h + item.size[2] * 0.25]);
      return {
        position: [cb[0] + hugOff[0], cb[1] + hugOff[1], cb[2] + hugOff[2]],
        extraRotation: [0, 0, 0],
        yaw: carrier.yaw
      };
    }

    // 10. Sheru carrying `ball` (`G03`, `E17`) holds it cleanly in front of the lower jaw without swallowing Sheru's snout!
    if (carrier.asset === "sheru" && item.asset === "ball") {
      const jawOff = rotateYaw(carrier.yaw, [0, Math.max(0.06, 0.34 * h - itemH * 0.45), 0.46 * h + item.size[2] * 0.36]);
      return {
        position: [cb[0] + jawOff[0], cb[1] + jawOff[1], cb[2] + jawOff[2]],
        extraRotation: [0, 0, 0],
        yaw: carrier.yaw
      };
    }

    // 11. Quadrupeds & birds (`cow`, `sheep`, `duck`, `horse`, `peeko`) holding instruments/props in front of chest/wings (`E09`).
    if (ARTICULATED_CREATURE_ASSETS.has(carrier.asset) && carrier.asset !== "lumi") {
      const chestOff = rotateYaw(carrier.yaw, [0, Math.max(0.08, 0.26 * h - itemH * 0.25), carrier.size[2] * 0.48 + item.size[2] * 0.35]);
      return {
        position: [cb[0] + chestOff[0], cb[1] + chestOff[1], cb[2] + chestOff[2]],
        extraRotation: [0, 0, 0],
        yaw: carrier.yaw
      };
    }

    // Fallback (e.g. riders on GoGo, Lumi carryOffset):
    const offset = rotateYaw(
      carrier.yaw,
      [carrier.carryOffset[0] * h, carrier.carryOffset[1] * h, carrier.carryOffset[2] * h]
    );
    return {
      position: [cb[0] + offset[0], Math.max(cb[1], cb[1] + offset[1] - itemH * 0.5), cb[2] + offset[2]],
      extraRotation: [0, 0, 0],
      yaw: carrier.yaw
    };
  };

  const poseOf = (n: StageNode): { pose: StagePose; visible: boolean } => {
    let position: Vec3;
    let moveOffset: PoseOffset = NEUTRAL_POSE;
    let ridingLift = false;
    if (n.move) {
      const t = n.move.duration > 0 ? n.move.elapsed / n.move.duration : 1;
      const sample = sampleMove(n.move.style, n.move.from, n.move.to, t, n.move.elapsed, reducedMotion, {
        waypoints: n.move.waypoints,
        waitSec: n.move.waitSec,
        totalDurationSec: n.move.duration
      });
      position = sample.position;
      moveOffset = sample.pose;
    } else {
      position = n.base;
      // Sync riders standing on a `lift` cab vertically as `liftCab` travels up and down (`G07`).
      if (!n.carriedBy && !n.traits.floats && n.asset !== "lift") {
        const liftHost = order.find(
          (o) =>
            o.asset === "lift" &&
            o.visible &&
            Math.hypot(position[0] - o.base[0], position[2] - o.base[2]) < 0.32 &&
            position[1] >= o.base[1] + 0.04
        );
        if (liftHost) {
          ridingLift = true;
          const cabRestY = liftHost.base[1] + (liftHost.traits.restAt ?? 0.06) * liftHost.heightM;
          const cabDeltaY = (liftHost.lift.value / LIFT_STEP_M) * LIFT_CAB_HEIGHT_M;
          position = [position[0], cabRestY + cabDeltaY, position[2]];
        }
      }
    }
    let carrierYaw: number | null = null;
    let carrierExtraRot: Vec3 = [0, 0, 0];
    let carrierVisible = true;
    if (n.carriedBy) {
      const carrier = nodes.get(n.carriedBy);
      if (carrier) {
        const socket = carriedSocketTransform(n, carrier);
        position =
          n.carryFrom !== null && n.carryBlend < 1
            ? lerpVec3(n.carryFrom, socket.position, ease("outCubic", n.carryBlend))
            : socket.position;
        carrierYaw = socket.yaw;
        carrierExtraRot = socket.extraRotation;
        carrierVisible = carrier.visible;
      }
    }
    const gesture = director.pose(n.id);
    const transient = n.transient ? sampleTransient(n.transient.kind, n.transient.elapsed, n.transient.duration, reducedMotion) : NEUTRAL_POSE;
    const running = n.object.running ? runningPose(time, reducedMotion) : NEUTRAL_POSE;
    const highlighted = activeTargets.slice(0, MAX_HIGHLIGHTS).includes(n.id);
    const breathing = highlighted && !reducedMotion ? breathe(time, 0.045) : 1;
    const appearScale = appearScaleOf(n);
    const p = addPose(gesture, transient, moveOffset, running);
    const yaw = carrierYaw ?? n.yaw;
    const mul = n.scaleMul.value * breathing * appearScale;
    const hasArticulatedLiftCab = n.asset === "lift" && n.pieces.some((piece) => piece.part === "liftCab");
    const liftY = hasArticulatedLiftCab || ridingLift ? 0 : n.lift.value;
    const floorGroundY = !n.traits.floats && !n.carriedBy ? groundYAt(position[0], position[2], n.asset) : -Infinity;
    const clampedDy = !n.traits.floats && !n.carriedBy && position[1] <= floorGroundY + 0.03 ? Math.max(0, p.dy) : p.dy;
    let base: Vec3 = [position[0] + p.dx, Math.max(floorGroundY, position[1] + liftY + clampedDy), position[2] + p.dz];
    let openYaw = 0;
    const hasArticulatedDoorLeaf = n.pieces.some((piece) => piece.part === "hingeLeaf");
    if (n.traits.door && !hasArticulatedDoorLeaf) {
      openYaw = n.open.value;
      const hinge = rotateYaw(yaw, hingeSwingOffset(n.size[0] * mul, openYaw));
      base = [base[0] + hinge[0], base[1], base[2] + hinge[2]];
    }
    const tilt = n.topple.value;
    if (tilt !== 0 && !n.traits.round) {
      const facing = yaw + p.ry + openYaw;
      const halfX = ((Math.abs(Math.cos(facing)) * n.size[0] + Math.abs(Math.sin(facing)) * n.size[2]) / 2) * mul;
      const tip = tipEdgeOffset(halfX, tilt);
      base = [base[0] + tip[0], base[1] + tip[1], base[2] + tip[2]];
    }
    const roll = n.traits.round ? n.rollAngle : 0;
    // Characters and articulated creatures NEVER use non-uniform squash/stretch on their root StagePose
    // so circular heads and circular eyes never pancake-squish on "hide", "eat", "sit", or "sleep".
    const preventRootSquish = n.characterId !== null || ARTICULATED_CREATURE_ASSETS.has(n.asset);
    const baseRot: Vec3 = [p.rx + roll, yaw + p.ry + openYaw, p.rz + n.topple.value];
    const finalRot: Vec3 =
      carrierExtraRot[0] !== 0 || carrierExtraRot[1] !== 0 || carrierExtraRot[2] !== 0
        ? composeRotation(baseRot, carrierExtraRot)
        : baseRot;
    // Grounded base-pivot nodes lift subtly when pitching/rolling so front soles, cowcatchers & outer wheels never dip underground.
    if (!n.traits.round && !n.traits.floats && !n.carriedBy && tilt === 0) {
      const pitchLift = Math.abs(Math.sin(finalRot[0])) * (n.size[2] * mul * 0.36);
      const rollLift = Math.abs(Math.sin(finalRot[2])) * (n.size[0] * mul * 0.36);
      if (pitchLift + rollLift > 1e-4) {
        base = [base[0], base[1] + pitchLift + rollLift, base[2]];
      }
    }
    const drapedBlanket = n.asset === "blanket" && !n.carriedBy && position[1] > 0.08;
    const poseScale: Vec3 = preventRootSquish
      ? [mul, mul, mul]
      : [p.sx * mul, p.sy * mul * (drapedBlanket ? 0.36 : 1), p.sz * mul];
    const pose: StagePose = {
      base,
      rotation: finalRot,
      scale: poseScale,
      pivot: n.traits.round ? "center" : "base",
      centerHeight: n.heightM / 2
    };
    return { pose, visible: n.visible && carrierVisible };
  };

  const write = (id: string, position: Vec3, rotation: Vec3, scale: Vec3, visible: boolean): void => {
    const h = handle(id);
    if (!h) return;
    const last = written.get(id);
    const eps = 1e-5;
    if (last && last.visible === visible && !visible) return;
    try {
      if (!last || last.visible !== visible) h.setVisible(visible);
      if (!visible) {
        written.set(id, { ...(last ?? { px: 0, py: 0, pz: 0, rx: 0, ry: 0, rz: 0, sx: 1, sy: 1, sz: 1 }), visible });
        return;
      }
      if (!last || Math.abs(last.px - position[0]) > eps || Math.abs(last.py - position[1]) > eps || Math.abs(last.pz - position[2]) > eps) {
        h.setPosition(position[0], position[1], position[2]);
      }
      if (!last || Math.abs(last.rx - rotation[0]) > eps || Math.abs(last.ry - rotation[1]) > eps || Math.abs(last.rz - rotation[2]) > eps) {
        h.setRotation(rotation[0], rotation[1], rotation[2]);
      }
      if (!last || Math.abs(last.sx - scale[0]) > eps || Math.abs(last.sy - scale[1]) > eps || Math.abs(last.sz - scale[2]) > eps) {
        h.setScale([scale[0], scale[1], scale[2]]);
      }
      written.set(id, { px: position[0], py: position[1], pz: position[2], rx: rotation[0], ry: rotation[1], rz: rotation[2], sx: scale[0], sy: scale[1], sz: scale[2], visible });
    } catch (error) {
      warn(`write ${id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const render = (n: StageNode, pose: StagePose, visible: boolean, partsPose?: ArticulatedPoseMap): void => {
    n.drawn = pose;
    n.center = placePiece(pose, [0, n.heightM / 2, 0]);
    const activeParts = visible ? partsPose : undefined;
    for (const piece of n.pieces) {
      const resolved = resolveHierarchicalPartTransform(
        pose,
        activeParts,
        piece.part,
        piece.anchorM,
        n.partAnchorsM,
        piece.parent
      );
      write(piece.runtimeId, resolved.position, resolved.rotation, resolved.scale, visible);
    }
  };

  // ---- reflections: drawn after their mirror and character, from this frame's poses
  const reflectionShown = (r: Reflection): boolean => {
    const mirror = nodes.get(r.mirrorId);
    const actor = nodes.get(r.actorId);
    return mirror !== undefined && actor !== undefined && isShown(mirror) && isShown(actor);
  };

  const writeReflection = (r: Reflection, pose: StagePose, partsPose?: ArticulatedPoseMap): void => {
    r.drawn = pose;
    const scaledParts = scaleArticulatedPoses(partsPose, r.k);
    for (const piece of r.pieces) {
      const resolved = resolveHierarchicalPartTransform(
        pose,
        scaledParts,
        piece.part,
        piece.anchorM,
        r.partAnchorsM,
        piece.parent
      );
      write(piece.runtimeId, resolved.position, resolved.rotation, resolved.scale, true);
    }
  };

  const renderReflection = (r: Reflection): void => {
    const mirror = nodes.get(r.mirrorId);
    const actor = nodes.get(r.actorId);
    if (!mirror || !actor || !reflectionShown(r)) {
      for (const piece of r.pieces) write(piece.runtimeId, [0, -10, 0], [0, 0, 0], [1, 1, 1], false);
      return;
    }
    const mirroredParts = mirrorPartPoses(lastPartsByNode.get(actor.id) ?? director.partsPose(actor.id));
    const rawActorPose = director.pose(actor.id);
    const unsquishedActorPose: PoseOffset = { ...rawActorPose, sx: 1, sy: 1, sz: 1 };
    writeReflection(r, reflectionPose(mirror.drawn, r, unsquishedActorPose, appearScaleOf(actor) * actor.scaleMul.value), mirroredParts);
  };

  /** Height of the bottom of a node's body as drawn last frame. */
  const floorOf = (n: StageNode): number => n.center[1] - (n.size[1] * Math.abs(n.drawn.scale[1])) / 2;

  /** A target as drawn last frame (the point under its middle and its scaled size) for picking and rectangles. */
  const candidateOf = (n: StageNode): PickCandidate => {
    const s = n.drawn.scale;
    return {
      id: n.id,
      base: [n.center[0], floorOf(n), n.center[2]],
      size: [n.size[0] * Math.abs(s[0]), n.size[1] * Math.abs(s[1]), n.size[2] * Math.abs(s[2])]
    };
  };

  const renderHighlights = (dt: number): void => {
    const highlighted = activeTargets
      .slice(0, MAX_HIGHLIGHTS)
      .map((id) => nodes.get(id))
      .filter((n): n is StageNode => n !== undefined && isShown(n));
    const ripplePhase = reducedMotion ? 0.35 : (time * 0.45) % 1;
    RING_IDS.forEach((ringId, index) => {
      const n = highlighted[index];
      if (!n) {
        ringOwner[index] = null;
        write(ringId, [0, -10, 0], [0, 0, 0], [1, 1, 1], false);
        return;
      }
      if (ringOwner[index] !== n.id) {
        ringOwner[index] = n.id;
        ringSince[index] = time;
      }
      const c = n.center;
      const floor = floorOf(n);
      const open = reducedMotion ? 1 : 0.6 + 0.4 * ease("outCubic", (time - (ringSince[index] ?? time)) / RING_OPEN_SEC);
      const breath = (reducedMotion ? 1 : breathe(time, 0.07, 2.6)) * open;
      const floating = floor > 0.3 || n.traits.floats === true;
      if (floating) {
        const d = (Math.max(n.size[0], n.size[1]) * 1.3 + 0.3) * breath;
        write(ringId, [c[0], c[1], c[2]], [Math.PI / 2, 0, 0], [d, 1, d], true);
      } else {
        const d = (Math.max(n.size[0], n.size[2]) * 1.25 + 0.35) * breath;
        write(ringId, [c[0], Math.max(0.02, floor + 0.02), c[2]], [0, 0, 0], [d, 1, d], true);
      }
      const ringHandle = handle(ringId);
      if (ringHandle?.setUniform) {
        try {
          ringHandle.setUniform("ripplePhase", ripplePhase);
          ringHandle.setUniform("rippleOpacity", 0.82 * open);
        } catch {
          // Uniform animation is purely cosmetic.
        }
      }
    });
    const glowing: Array<{ n: StageNode; strength: number }> = [];
    for (const n of order) {
      if (!isShown(n)) {
        n.haloShown = 0;
        continue;
      }
      let strength = director.halo(n.id);
      if (n.transient?.halo) {
        const { elapsed, duration } = n.transient;
        const u = elapsed / Math.max(0.01, duration);
        const steady = 0.8 * Math.min(clamp(elapsed / 0.6, 0, 1), clamp((duration - elapsed) / 0.6, 0, 1));
        strength = Math.max(strength, reducedMotion ? steady : Math.sin(Math.PI * clamp(u, 0, 1)));
      }
      strength = Math.max(strength, n.haloShown - dt / HALO_FADE_SEC);
      n.haloShown = strength;
      if (strength > 0.02) glowing.push({ n, strength });
    }
    HALO_IDS.forEach((haloId, index) => {
      const entry = glowing[index];
      if (!entry) {
        write(haloId, [0, -10, 0], [0, 0, 0], [1, 1, 1], false);
        return;
      }
      const { n, strength } = entry;
      const d = Math.max(n.size[0], n.size[1]) * (0.55 + 0.85 * strength);
      write(haloId, [n.center[0], n.center[1], n.center[2]], [0, 0, 0], [d, d, d], true);
    });
  };

  const songSpeechEnergyFor = (n: StageNode): number => {
    const run = songRun;
    if (!run || !isShown(n)) return 0;
    if (SONGS[run.song]?.vocal === "instrumental") return 0;
    const isPerformer =
      run.performers.includes(n.id) ||
      (run.performers.length === 0 && n.role === "actor" && n.characterId !== null && !isOffStage(n.home));
    if (!isPerformer) return 0;
    const lineIndex = run.next - 1;
    if (lineIndex < 0 || lineIndex >= run.startsMs.length) return 0;
    const lineStart = run.startsMs[lineIndex] ?? 0;
    const rawEnd = run.startsMs[lineIndex + 1] ?? run.totalMs;
    const lineEnd = Math.max(lineStart + 320, rawEnd - 180);
    if (run.elapsedMs < lineStart || run.elapsedMs > lineEnd) return 0;
    const u = (run.elapsedMs - lineStart) / Math.max(1, lineEnd - lineStart);
    const edgeFade = Math.min(clamp(u / 0.1, 0, 1), clamp((1 - u) / 0.12, 0, 1));
    return 0.72 * edgeFade;
  };

  const vocalBurstEnergyFor = (n: StageNode): number => {
    const entry = vocalTimers.get(n.id);
    if (!entry || entry.durationSec <= 0) return 0;
    const progress = 1 - clamp(entry.remainingSec / entry.durationSec, 0, 1);
    return 0.84 * Math.sin(Math.PI * progress);
  };

  const partsPoseFor = (n: StageNode): ArticulatedPoseMap | undefined => {
    let baseParts = director.partsPose(n.id);
    // If a companion/animal prop uses a custom node id (e.g. `cow1` with `asset: "cow"`), sample under its canonical asset id.
    if (n.characterId === null && n.id !== n.asset && ARTICULATED_CREATURE_ASSETS.has(n.asset)) {
      const snap = director.snapshot(n.id);
      if (snap) {
        baseParts = sampleCharacterSubParts({
          id: n.asset,
          gesture: snap.gesture,
          gestureElapsedSec: snap.elapsed,
          gestureDurationSec: 1.4,
          loop: snap.loop,
          holding: snap.holding,
          locomotion: snap.locomotion,
          speechEnergy: speechViseme !== null ? 0 : snap.speechEnergy,
          carrying: n.carrying !== null,
          timeSec: time,
          reducedMotion,
          distanceTravelled: n.travelledDistance
        });
      }
    }

    const activeProp = propActionTimers.get(n.id);
    let propOverlay: ArticulatedPoseMap | undefined;
    if (activeProp && activeProp.durationSec > 0) {
      const progress = 1 - clamp(activeProp.remainingSec / activeProp.durationSec, 0, 1);
      const fade = Math.min(clamp(progress / 0.12, 0, 1), clamp((1 - progress) / 0.16, 0, 1));
      propOverlay = propActionSubParts(n.asset, activeProp.action, fade, time, reducedMotion);
      // Strip static `carryParts` arm curl from `baseParts` while `propOverlay` actively choreographs the arms.
      if (propOverlay && baseParts && (propOverlay.armL || propOverlay.armR)) {
        const stripped: Partial<Record<SubPartId, { readonly offset?: Vec3; readonly rotation?: Vec3; readonly scale?: Vec3 }>> = {
          ...baseParts
        };
        if (propOverlay.armL) delete stripped.armL;
        if (propOverlay.armR) delete stripped.armR;
        baseParts = stripped;
      }
    }

    // Timed viseme articulation (PRD 09 B3.6) when `speechViseme` is active for the currently talking actor.
    let visemeOverlay: ArticulatedPoseMap | undefined;
    if (director.talking() === n.id && speechViseme !== null) {
      visemeOverlay = visemeSubParts(
        n.asset,
        speechViseme,
        speechVisemeOpenness ?? 1,
        time,
        reducedMotion
      );
    }

    // Extra mouth articulation during songs & animal SFX calls when `director.talking()` is not already driving `n.id`.
    let extraSpeechParts: ArticulatedPoseMap | undefined;
    if (director.talking() !== n.id) {
      const extraEnergy = Math.max(songSpeechEnergyFor(n), vocalBurstEnergyFor(n));
      if (extraEnergy > 0.025) {
        extraSpeechParts = speechSubParts(n.asset, extraEnergy, time, reducedMotion);
      }
    }

    // Subtle Aura3D 6.4.1 `animation.faceRig` expressive blink + warm cheek smile blendstate for cast actors.
    let faceRigOverlay: ArticulatedPoseMap | undefined;
    if (!reducedMotion && n.characterId !== null) {
      const rig = faceRigs.get(n.id);
      const snap = director.snapshot(n.id);
      if (rig && snap?.gesture !== "sleep") {
        const blinkIdxL = rig.channelNames.indexOf("eyeBlinkLeft");
        const blinkIdxR = rig.channelNames.indexOf("eyeBlinkRight");
        const smileIdxL = rig.channelNames.indexOf("mouthSmileLeft");
        const smileIdxR = rig.channelNames.indexOf("mouthSmileRight");
        const blinkL = blinkIdxL >= 0 ? (rig.weights[blinkIdxL] ?? 0) : 0;
        const blinkR = blinkIdxR >= 0 ? (rig.weights[blinkIdxR] ?? 0) : 0;
        const smile =
          ((smileIdxL >= 0 ? (rig.weights[smileIdxL] ?? 0) : 0) +
            (smileIdxR >= 0 ? (rig.weights[smileIdxR] ?? 0) : 0)) *
          0.5;
        const overlay: Partial<
          Record<SubPartId, { readonly offset?: Vec3; readonly rotation?: Vec3; readonly scale?: Vec3 }>
        > = {};
        if (blinkL > 0.04 && !baseParts?.eyelidL && !visemeOverlay?.eyelidL) {
          overlay.eyelidL = { scale: [1, Math.max(0.14, 1 - blinkL * 0.86), 1] };
        }
        if (blinkR > 0.04 && !baseParts?.eyelidR && !visemeOverlay?.eyelidR) {
          overlay.eyelidR = { scale: [1, Math.max(0.14, 1 - blinkR * 0.86), 1] };
        }
        if (smile > 0.08 && !baseParts?.cheekPuff && !visemeOverlay?.cheekPuff) {
          overlay.cheekPuff = { scale: [1 + smile * 0.055, 1 + smile * 0.04, 1 + smile * 0.04] };
        }
        if (overlay.eyelidL || overlay.eyelidR || overlay.cheekPuff) {
          faceRigOverlay = overlay;
        }
      }
    }

    const objectParts = sampleObjectParts({
      asset: n.asset,
      openProgress: n.openProgress.value,
      liftM: n.lift.value,
      distanceTravelled: n.travelledDistance,
      wheelRadiusM: Math.max(0.06, n.heightM * 0.16),
      running: n.object.running,
      transient: n.transient
        ? { kind: n.transient.kind, elapsedSec: n.transient.elapsed, durationSec: n.transient.duration }
        : null,
      timeSec: time,
      reducedMotion
    });
    return mergePartPoses(baseParts, propOverlay, visemeOverlay, extraSpeechParts, faceRigOverlay, objectParts);
  };

  const frame = (dt: number): void => {
    if (isAppDisposed()) return;
    time += dt;
    if (vocalTimers.size > 0) {
      for (const [key, timer] of vocalTimers) {
        timer.remainingSec -= dt;
        if (timer.remainingSec <= 0) vocalTimers.delete(key);
      }
    }
    if (propActionTimers.size > 0) {
      for (const [key, timer] of propActionTimers) {
        timer.remainingSec -= dt;
        if (timer.remainingSec <= 0) propActionTimers.delete(key);
      }
    }
    advanceSong(dt * 1000);
    director.update(dt);
    if (!reducedMotion && faceRigs.size > 0) {
      const stepDt = dt > 1e-4 ? dt : 1 / 60;
      const talkingId = director.talking();
      for (const n of order) {
        if (n.characterId === null) continue;
        const rig = faceRigs.get(n.id);
        if (!rig) continue;
        const slot = faceRigSlot.get(n.id) ?? 0;
        const snap = director.snapshot(n.id);
        const sleeping = snap?.gesture === "sleep";
        const cycleSec = 4.35 + (slot % 3) * 0.65;
        const phase = (time + slot * 1.15) % cycleSec;
        const blinkPulse = !sleeping && phase < 0.15 ? Math.sin((phase / 0.15) * Math.PI) : 0;
        const happyGesture =
          snap?.gesture === "wave" ||
          snap?.gesture === "clap" ||
          snap?.gesture === "dance" ||
          snap?.gesture === "nod" ||
          snap?.gesture === "eat";
        const smileTarget = sleeping ? 0.12 : talkingId === n.id ? 0.42 : happyGesture ? 0.55 : 0.24;
        rig.setWeight("eyeBlinkLeft", blinkPulse);
        rig.setWeight("eyeBlinkRight", blinkPulse);
        rig.setWeight("mouthSmileLeft", smileTarget);
        rig.setWeight("mouthSmileRight", smileTarget);
        rig.setWeight("cheekSquintLeft", smileTarget * 0.45);
        rig.setWeight("cheekSquintRight", smileTarget * 0.45);
        rig.step(stepDt);
      }
    }
    if (host !== null) currentWorld?.updateWorld(handle, time, reducedMotion);
    if (host !== null && !reducedMotion && !renderPaused && dt > 0 && isSleepyStarWorld(worldId)) {
      sleepyStarsCooldown -= dt;
      if (sleepyStarsCooldown <= 0) {
        sleepyStarsCooldown = 4.2;
        vfx?.fire("sleepyStars", [0, 1.65, -1.1]);
      }
    }
    if (flipbookTimers.size > 0 && dt > 0) {
      for (const [channel, remaining] of flipbookTimers) {
        const next = remaining - dt;
        if (next <= 0 || reducedMotion || renderPaused) {
          flipbookTimers.delete(channel);
          const h = handle(WONDER_FLIPBOOK_NODE_IDS[channel]);
          if (h) {
            try {
              h.setPosition(0, -10, 0);
              h.setVisible(false);
            } catch {
              // Ignore if node is absent during swap.
            }
          }
        } else {
          flipbookTimers.set(channel, next);
        }
      }
    }
    for (const n of order) step(n, dt);
    for (let pass = 0; pass < 2; pass += 1) {
      const wantCarried = pass === 1;
      for (const n of order) {
        if (Boolean(n.carriedBy) !== wantCarried) continue;
        const position = currentPosition(n);
        const target = targetYawFor(n, position);
        n.yaw = reducedMotion ? target : approachAngle(n.yaw, target, TURN_RATE * dt);
        const parts = partsPoseFor(n);
        lastPartsByNode.set(n.id, parts);
        const { pose, visible } = poseOf(n);
        render(n, pose, visible, parts);
        if (footprints && visible && !reducedMotion && !n.carriedBy) footprints.track(n.id, pose, n.move?.style === "hop");
      }
    }
    for (const r of reflections) renderReflection(r);
    footprints?.frame(handle, dt);
    splash?.frame(handle, dt, nodes.get("sink")?.drawn, nodes.get("car")?.drawn);
    renderHighlights(dt);
    if (cameraElapsed < cameraDuration) cameraElapsed = Math.min(cameraDuration, cameraElapsed + dt);
    updateFitDolly(dt);
    applyCamera(cameraPoseNow(), false);
    director.drainClipCommands();
  };

  // ---- warming: everything visible and in frame behind the veil, so hidden and off-stage nodes compile too
  const renderWarmPose = (): void => {
    for (const n of order) {
      const b = n.base;
      const inFrame: Vec3 = [clamp(b[0], -2.4, 2.4), clamp(b[1], 0, 1.9), clamp(b[2], -1.6, 1.2)];
      const pose: StagePose = { base: inFrame, rotation: [0, 0, 0], scale: [1, 1, 1], pivot: "base", centerHeight: n.heightM / 2 };
      n.drawn = pose;
      n.center = placePiece(pose, [0, n.heightM / 2, 0]);
      for (const piece of n.pieces) {
        const resolved = resolveHierarchicalPartTransform(
          pose,
          undefined,
          piece.part,
          piece.anchorM,
          n.partAnchorsM,
          piece.parent
        );
        write(piece.runtimeId, resolved.position, resolved.rotation, resolved.scale, true);
      }
    }
    for (const r of reflections) {
      const mirror = nodes.get(r.mirrorId);
      if (mirror) writeReflection(r, reflectionPose(mirror.drawn, r, NEUTRAL_POSE));
    }
    RING_IDS.forEach((id, index) => write(id, [index === 0 ? -0.6 : 0.6, 0.02, 0.4], [0, 0, 0], [1, 1, 1], true));
    HALO_IDS.forEach((id, index) => write(id, [index === 0 ? -0.6 : 0.6, 0.8, -0.5], [0, 0, 0], [0.8, 0.8, 0.8], true));
  };

  const adopt = (built: BuiltStory): void => {
    director.clear();
    speechViseme = null;
    speechVisemeOpenness = null;
    rawSpeechEnergy = null;
    written.clear();
    lastPartsByNode.clear();
    vocalTimers.clear();
    propActionTimers.clear();
    faceRigs.clear();
    faceRigSlot.clear();
    vfx?.resetSeed();
    ringOwner.fill(null);
    currentWorld = built.world;
    nodes = new Map(built.nodes.map((n) => [n.id, n]));
    order = [...built.nodes];
    reflections = [...built.reflections];
    splash = built.splash;
    footprints = built.footprints;
    songRun = null;
    activeTargets = [];
    proceduralNodeCount = built.nodes.length;
    let castSlot = 0;
    for (const n of built.nodes) {
      const profile = n.characterId ? CHARACTERS[n.characterId] : null;
      director.register({
        id: n.id,
        profile: profile ?? idleProfileFor(n.traits),
        canPlayClips: false,
        initialClip: null
      });
      if (n.characterId !== null) {
        faceRigs.set(n.id, animation.faceRig(n.id, { minCutoff: 1.4, beta: 0.02 }));
        faceRigSlot.set(n.id, castSlot);
        castSlot += 1;
      }
    }
    director.drainClipCommands();
    if (built.story.id === "splashy-car-wash") {
      applyCarWashState("muddy");
    }
    cameraPreset = DEFAULT_CAMERA_PRESET;
    focus = NO_FOCUS;
    fitDolly = 1;
    fitDollyGoal = 1;
    fitPan = 0;
    fitPanGoal = 0;
    cameraFrom = null;
    cameraElapsed = 0;
    cameraDuration = 0;
    cameraApplied = null;
    time = 0;
  };

  const mountScene = async (built: BuiltStory, seq: number): Promise<"ok" | "failed" | "stale"> => {
    mounted = false;
    try {
      await created.setScene(built.builder.toJSON());
    } catch (error) {
      warn(`setScene: ${error instanceof Error ? error.message : String(error)}`);
      return "failed";
    }
    if (seq !== loadSeq || disposed) return "stale";
    const settled = await withTimeout(app.ready(), mountTimeoutMs);
    if (seq !== loadSeq || disposed) return "stale";
    if (settled === "timeout") warn(`mount of ${built.story.id}: renderer not settled within ${mountTimeoutMs} ms`);
    return mountFailed(app) ? "failed" : "ok";
  };

  /** One story load. Loads run one at a time (see `stage.load`); a newer request makes an older one stop at its next check. */
  const load = async (
    next: StorySpec,
    seq: number,
    loadOptions?: { readonly nightVeil?: boolean }
  ): Promise<void> => {
    if (seq !== loadSeq || disposed) return;
    mounted = false;
    if (veil) veil.style.background = resolveVeilColor(next, loadOptions);
    await setVeil(1);
    if (seq !== loadSeq || disposed) return;
    const aspectPose = frameCamera(DEFAULT_CAMERA_PRESET, aspectNow());
    const built = buildStory(next, aspectPose, reducedMotion, softwareRenderer, mobileProfile);
    const result = await mountScene(built, seq);
    if (result === "stale") return;
    if (result === "failed") warn(`mount of ${next.id} reported a renderer error`);
    adopt(built);
    story = next;
    worldId = next.world;
    activeWorldForPacer = next.world;
    sleepyStarsCooldown = 0.6;
    if (next.world === "home-nook" && next.sleepCategory === "bedtime") {
      shiftHomeNookTimeOfDay("bedtime");
    }
    if (app.effects) app.effects.runtime = "off";
    applyCamera(frameCamera(cameraPreset, aspectNow()), true);
    warming = true;
    mounted = true;
    if (!warmed) {
      renderWarmPose();
    } else {
      frame(0);
    }
    const resumeLoadWarm = pauseDrawing();
    try {
      await warmPrograms(app, warmOptions());
      warmed = true;
    } catch (error) {
      warn(`warmPrograms: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      resumeLoadWarm();
    }
    warming = false;
    if (seq !== loadSeq || disposed) return;
    syncEffectsRuntime();
    if (next.world === "home-nook" && next.sleepCategory === "bedtime") {
      shiftHomeNookTimeOfDay("bedtime");
    }
    if (host !== null && !reducedMotion && !renderPaused && isSleepyStarWorld(next.world)) {
      vfx?.fire("sleepyStars", [0, 1.65, -1.1]);
    }
    written.clear();
    frame(0);
    if (host !== null && !renderPaused) {
      try {
        if (manualClock && created.runtime.running) created.runtime.pause();
        app.step(0);
      } catch {
        // Headless or lost-context fallback.
      }
    }
    await setVeil(0);
  };

  /**
   * Swaps from the active segment's `StorySpec` to `next` without reloading the page or recreating WebGL/WebGPU
   * (PRD 09 B3.3). Preserves warm shader state across `"none"` / `"cut"` (holding the outgoing frame on a freeze-frame
   * canvas while the new scene mounts and settles — zero flat-blue flash and zero floating warm-pose rings), warm
   * pastel/starlight `"fade"`, and station-amber + whistle `"train"` transitions.
   */
  const swap = async (
    next: StorySpec,
    transition: SegmentTransition,
    seq: number,
    swapOptions?: { readonly nightVeil?: boolean }
  ): Promise<void> => {
    if (seq !== loadSeq || disposed) return;
    const veilColor = resolveTransitionVeilColor(next, transition, swapOptions);
    let frozeOutgoing = false;
    let usedFallbackVeil = false;
    if (transition === "train") {
      const outgoingGogo = order.find((n) => n.asset === "gogo" && isShown(n));
      if (outgoingGogo && !reducedMotion) {
        const gp = currentPosition(outgoingGogo);
        vfx?.fire("steamPuff", [gp[0], gp[1] + outgoingGogo.heightM * 0.9, gp[2]]);
        startVocalBurst(outgoingGogo.id, 0.45);
      }
      if (veil && veilColor !== null) {
        veil.style.background = veilColor;
        await setVeil(1, VEIL_TRAIN_MS);
      }
    } else if (transition === "fade") {
      if (veil && veilColor !== null) {
        veil.style.background = veilColor;
        await setVeil(1, VEIL_MS);
      }
    } else {
      // On "cut" / "none", hold the outgoing rendered canvas on `freezeCanvas` while the incoming world mounts and
      // warms so the viewer transitions cleanly from Scene A straight into Scene B with zero empty blue-sky pause.
      frozeOutgoing = captureFreezeFrame();
      if (!frozeOutgoing && veil) {
        veil.style.background = resolveVeilColor(next, swapOptions);
        await setVeil(1, 90);
        usedFallbackVeil = true;
      } else {
        await setVeil(0, 0);
      }
    }
    if (seq !== loadSeq || disposed) {
      await clearFreezeFrame(0);
      return;
    }
    const wasWarmed = warmed;
    const prevWorld = worldId;
    const aspectPose = frameCamera(DEFAULT_CAMERA_PRESET, aspectNow());
    const built = buildStory(next, aspectPose, reducedMotion, softwareRenderer, mobileProfile);
    const resumeSwap = pauseDrawing();
    try {
      const result = await mountScene(built, seq);
      if (result === "stale") {
        await clearFreezeFrame(0);
        return;
      }
      if (result === "failed") warn(`mount of ${next.id} reported a renderer error`);
      adopt(built);
      story = next;
      worldId = next.world;
      activeWorldForPacer = next.world;
      sleepyStarsCooldown = 0.6;
      if (next.world === "home-nook" && next.sleepCategory === "bedtime") {
        shiftHomeNookTimeOfDay("bedtime");
      }
      if (app.effects) app.effects.runtime = "off";
      applyCamera(frameCamera(cameraPreset, aspectNow()), true);
      warming = true;
      mounted = true;
      // Place the incoming scene directly in its real opening pose (never expose debug RING_IDS/HALO_IDS at center).
      written.clear();
      frame(0);
      const sameWorld = prevWorld === next.world;
      try {
        const swapWarmOpts = wasWarmed
          ? {
              ...warmOptions(),
              frames: 0,
              stableFrames: 1,
              maxFrames: 1,
              waitForEnvironment: host !== null && !sameWorld,
              waitForTextures: false
            }
          : warmOptions();
        await warmPrograms(app, swapWarmOpts);
        warmed = true;
      } catch (error) {
        warn(`warmPrograms: ${error instanceof Error ? error.message : String(error)}`);
        if (wasWarmed) warmed = true;
      } finally {
        warming = false;
      }
      if (seq !== loadSeq || disposed) {
        await clearFreezeFrame(0);
        return;
      }
      syncEffectsRuntime();
      if (next.world === "home-nook" && next.sleepCategory === "bedtime") {
        shiftHomeNookTimeOfDay("bedtime");
      }
      if (host !== null && !reducedMotion && !renderPaused && isSleepyStarWorld(next.world)) {
        vfx?.fire("sleepyStars", [0, 1.65, -1.1]);
      }
      if (transition === "train" && !reducedMotion) {
        const incomingGogo = order.find((n) => n.asset === "gogo" && isShown(n));
        if (incomingGogo) {
          const gp = currentPosition(incomingGogo);
          vfx?.fire("steamPuff", [gp[0], gp[1] + incomingGogo.heightM * 0.9, gp[2]]);
        }
      }
      written.clear();
      frame(0);
      swapCount += 1;
      if (host !== null && !renderPaused) {
        try {
          if (manualClock && created.runtime.running) created.runtime.pause();
          app.step(0);
        } catch {
          // Headless or lost-context fallback.
        }
      }
    } finally {
      resumeSwap();
    }
    if (seq !== loadSeq || disposed) {
      await clearFreezeFrame(0);
      return;
    }
    if (frozeOutgoing) {
      if (hostWin && typeof hostWin.requestAnimationFrame === "function" && !manualClock) {
        await new Promise<void>((resolveRaf) => {
          hostWin.requestAnimationFrame(() => resolveRaf());
        });
      }
      await clearFreezeFrame(0);
    } else if (veilColor !== null) {
      await setVeil(0, transition === "train" ? VEIL_TRAIN_MS : VEIL_MS);
    } else if (usedFallbackVeil) {
      await setVeil(0, 120);
    }
  };

  // ---- picking and target rectangles
  const canvasCssSize = (): { width: number; height: number } => {
    const canvas = app.canvas;
    if (!canvas) return { width: 0, height: 0 };
    const width = canvas.clientWidth || canvas.getBoundingClientRect().width;
    const height = canvas.clientHeight || canvas.getBoundingClientRect().height;
    return { width, height };
  };

  const pickableTargets = (): StageNode[] =>
    activeTargets.map((id) => nodes.get(id)).filter((n): n is StageNode => n !== undefined && isShown(n));

  const syncDirectorSpeechEnergy = (): void => {
    director.setSpeechEnergy(speechViseme !== null ? 0 : rawSpeechEnergy);
  };

  let loadChain: Promise<void> = readyPromise;

  const stage: WonderStage = {
    load(next, loadOptions) {
      if (isAppDisposed()) return Promise.resolve();
      songRun = null;
      const seq = ++loadSeq;
      const run = loadChain
        .then(() => load(next, seq, loadOptions))
        .catch((error: unknown) => {
          warn(`load ${next.id}: ${error instanceof Error ? error.message : String(error)}`);
          if (seq === loadSeq && !disposed) void setVeil(0);
        });
      loadChain = run;
      readyPromise = run;
      return run;
    },
    swapSegment(next, transition, swapOptions) {
      if (isAppDisposed()) return Promise.resolve();
      songRun = null;
      const seq = ++loadSeq;
      const run = loadChain
        .then(() => swap(next, transition, seq, swapOptions))
        .catch((error: unknown) => {
          warn(`swapSegment ${next.id}: ${error instanceof Error ? error.message : String(error)}`);
          if (seq === loadSeq && !disposed) {
            void clearFreezeFrame(0);
            void setVeil(0);
          }
        });
      loadChain = run;
      readyPromise = run;
      return run;
    },
    async loadLullabyScene(world) {
      if (isAppDisposed()) return;
      const lullabyStory = buildLullabyEpisodeSpec(world);
      await stage.load(lullabyStory, { nightVeil: true });
      if (isAppDisposed() || story?.id !== lullabyStory.id) return;
      stage.apply([
        { do: "gesture", actor: "lumi", gesture: "float", loop: true },
        { do: "gesture", actor: "momo", gesture: "sleep", loop: true },
        { do: "gesture", actor: "teddy", gesture: "sleep", loop: true }
      ]);
      frame(0);
      if (manualClock && !renderPaused && !isAppDisposed()) {
        try {
          app.step(0);
        } catch {
          // Headless or lost-context fallback.
        }
      }
    },
    setRenderPaused(paused) {
      if (isAppDisposed()) {
        if (!disposed) stage.dispose();
        return;
      }
      if (renderPaused === paused) return;
      renderPaused = paused;
      syncEffectsRuntime();
      if (paused) {
        try {
          app.effects?.clear();
        } catch {
          // Best-effort clear.
        }
        try {
          if (created.runtime.running) created.runtime.pause();
        } catch {
          // Headless or lost-context fallback.
        }
      } else if (!manualClock && !warming && !created.runtime.disposed && created.runtime.paused) {
        try {
          created.runtime.resume();
        } catch {
          // Headless or lost-context fallback.
        }
      }
    },
    apply(actions) {
      if (isAppDisposed()) return;
      for (const action of actions) applySafely(action);
    },
    setTalking(actor) {
      const nextActor = actor !== null && nodes.has(actor) ? actor : null;
      director.setTalking(nextActor);
      if (nextActor === null) {
        speechViseme = null;
        speechVisemeOpenness = null;
        syncDirectorSpeechEnergy();
      }
    },
    setSpeechEnergy(energy) {
      rawSpeechEnergy = energy !== null && Number.isFinite(energy) ? clamp(energy, 0, 1) : null;
      syncDirectorSpeechEnergy();
    },
    setSpeechViseme(viseme, openness) {
      speechViseme = viseme;
      speechVisemeOpenness =
        viseme !== null && openness !== undefined && openness !== null && Number.isFinite(openness)
          ? clamp(openness, 0, 1)
          : null;
      syncDirectorSpeechEnergy();
    },
    setTargets(targets) {
      const unique = targets ? [...new Set(targets)] : [];
      if (unique.length > MAX_HIGHLIGHTS) warn(`setTargets: ${unique.length} targets; only the first ${MAX_HIGHLIGHTS} are active`);
      activeTargets = unique.slice(0, MAX_HIGHLIGHTS);
      for (const id of activeTargets) if (!nodes.has(id)) warn(`setTargets: no node "${id}"`);
    },
    pick(x, y) {
      if (isAppDisposed() || !mounted) return null;
      const candidates = pickableTargets();
      if (candidates.length === 0) return null;
      const { width, height } = canvasCssSize();
      return pickTargetAt(candidates.map(candidateOf), cameraPoseNow(), x, y, width, height);
    },
    update(dtSeconds) {
      if (isAppDisposed()) {
        if (!disposed) stage.dispose();
        return;
      }
      if (!mounted || warming || renderPaused) return;
      const dt = Number.isFinite(dtSeconds) ? clamp(dtSeconds, 0, 0.1) : 0;
      frame(dt);
    },
    setReducedMotion(on) {
      reducedMotion = on;
      director.setReducedMotion(on);
      syncEffectsRuntime();
      if (on) {
        splash?.clear();
        footprints?.clear();
        if (!isAppDisposed()) {
          try {
            app.effects?.clear();
          } catch {
            // Best-effort clear.
          }
        }
        cameraElapsed = cameraDuration;
        for (const n of order) {
          if (n.appear !== null && !n.appear.showing) n.visible = false;
          n.appear = null;
        }
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const cleanup of resizeCleanups.splice(0)) cleanup();
      loadSeq += 1;
      mounted = false;
      songRun = null;
      speechViseme = null;
      speechVisemeOpenness = null;
      rawSpeechEnergy = null;
      currentWorld = null;
      splash = null;
      footprints = null;
      director.clear();
      nodes.clear();
      order = [];
      reflections = [];
      activeTargets = [];
      written.clear();
      lastPartsByNode.clear();
      vocalTimers.clear();
      propActionTimers.clear();
      faceRigs.clear();
      faceRigSlot.clear();
      freezeCanvas?.remove();
      veil?.remove();
      veil = null;
      const canvas = app.canvas;
      void created.dispose().catch(() => undefined).then(() => {
        if (canvas && canvas.dataset.aura3dCanvas === "true") canvas.remove();
      });
    },
    ready() {
      return readyPromise;
    },
    diagnostics() {
      let drawCalls = 0;
      let renderPath: string | undefined;
      try {
        const d = app.diagnostics();
        drawCalls = d.drawCalls;
        renderPath = d.renderPath?.path;
      } catch {
        // diagnostics are best effort
      }
      let nodeCount = 0;
      try {
        nodeCount = app.nodes.ids().length;
      } catch {
        nodeCount = 0;
      }
      return {
        drawCalls,
        nodes: nodeCount,
        ...(renderPath !== undefined ? { renderPath } : {}),
        storyId: story?.id ?? null,
        world: worldId,
        proceduralNodes: proceduralNodeCount,
        warmed,
        swapCount,
        warnings: [...warnings]
      };
    },
    targetRects() {
      if (disposed || !mounted) return [];
      const { width, height } = canvasCssSize();
      if (width <= 0 || height <= 0) return [];
      const pose = cameraPoseNow();
      const out: TargetRect[] = [];
      for (const n of pickableTargets()) {
        const rect = targetRectFor(candidateOf(n), pose, width, height);
        if (rect) out.push(rect);
      }
      return out;
    },
    nodeRects(ids) {
      if (disposed || !mounted) return [];
      const { width, height } = canvasCssSize();
      if (width <= 0 || height <= 0) return [];
      const pose = cameraPoseNow();
      const out: TargetRect[] = [];
      for (const id of ids) {
        const n = nodes.get(id);
        let box: Box3;
        if (n) {
          if (!isShown(n)) continue;
          const c = candidateOf(n);
          box = standingBox(c.base, c.size);
        } else {
          const r = reflections.find((candidate) => candidate.id === id);
          if (!r || !r.drawn || !reflectionShown(r)) continue;
          const s = r.drawn.scale;
          const size: Vec3 = [r.size[0] * Math.abs(s[0]), r.size[1] * Math.abs(s[1]), r.size[2] * Math.abs(s[2])];
          const middle = placePiece(r.drawn, [0, r.heightM / 2, 0]);
          box = standingBox([middle[0], middle[1] - size[1] / 2, middle[2]], size);
        }
        const rect = boxToCssRect(box, pose, width / height, width, height);
        if (rect) out.push({ id, x: rect.x, y: rect.y, w: rect.w, h: rect.h });
      }
      return out;
    },
    game() {
      return created;
    },
    snapshot() {
      const round = (v: number): number => Math.round(v * 1000) / 1000;
      return {
        storyId: story?.id ?? null,
        world: worldId,
        camera: cameraPreset,
        reducedMotion,
        targets: [...activeTargets],
        talking: director.talking(),
        nodes: order.map((n) => {
          const anim = director.snapshot(n.id);
          return {
            id: n.id,
            visible: n.visible,
            position: [round(n.center[0]), round(floorOf(n)), round(n.center[2])] as const,
            drawnAs: n.drawnAs,
            gesture: anim?.gesture ?? null,
            moving: n.move !== null
          };
        }),
        song: songRun
          ? { id: songRun.song, line: songRun.next - 1, lines: songRun.lines.length, performers: [...songRun.performers] }
          : null,
        reflections: reflections.map((r) => ({
          id: r.id,
          of: r.actorId,
          in: r.mirrorId,
          visible: reflectionShown(r),
          drawnAs: r.drawnAs,
          gesture: director.snapshot(r.actorId)?.gesture ?? null
        }))
      };
    },
    setFocus(next) {
      if (isAppDisposed()) return;
      focus = next ?? NO_FOCUS;
      resolveFocus();
    },
    sightlineViolations() {
      return sightViolations(sightStates(), focus, cameraPreset);
    },
    sightlineStates() {
      return sightStates();
    },
    spatialState() {
      return order.map((n) => {
        const s = n.drawn.scale;
        const position: Vec3 = [n.center[0], floorOf(n), n.center[2]];
        const size: Vec3 = [n.size[0] * Math.abs(s[0]), n.size[1] * Math.abs(s[1]), n.size[2] * Math.abs(s[2])];
        return {
          id: n.id,
          asset: n.asset,
          role: n.role,
          visible: isShown(n),
          position,
          size,
          yaw: n.drawn.rotation[1],
          open: n.object.open,
          openProgress: n.openProgress.value,
          pendingClose: n.pendingClose,
          carriedBy: n.carriedBy,
          moving: n.move !== null,
          toppled: n.object.toppled !== 0
        };
      });
    },
    prefetch(_next) {
      // No-op: all 66 procedural rigs are synchronously memoized in memory.
    }
  };

  const unsubTermination = app.onRenderTermination?.((event) => {
    if (event.state === "disposed") stage.dispose();
  });
  if (unsubTermination) resizeCleanups.push(unsubTermination);

  return stage;
}
