/**
 * Aura Diamond 3D — broadcast-grade 3D baseball on the Aura3D engine.
 *
 * LOOK BRIEF (art-direction §sports/diamond):
 *   Warm americana-meets-neon: deep dusk keys, stadium floods, chalk lines
 *   glowing. Six ballparks — Harbor Sandlot (golden hour), Midtown Skyline
 *   (night rooftop, window targets), Canyon Rim (overcast, deep alleys),
 *   Ivy Classic (brick + vines), Typhoon Dome (indoor), Lunar Park
 *   (polar-night, 1/6 gravity, 500-ft moonshots).
 *
 * ARCHITECTURE
 *   The pure rules (pitch flight, swing timing, ball flight, count/outs/mercy/walk-off, the bracket and the set-dressing
 *   layout) live in rules.ts with unit tests; this file runs them on a fixed 1/120 s step: a deterministic baseball sim (pitch
 *   movement curves → PCI×timing contact → launch/exit-velo ball flight →
 *   fence/field interaction), a full 3-inning game state machine with extras
 *   and a +10 mercy rule, Derby/Bullpen labs, a 32-team World Classic bracket
 *   and Player Studio cosmetics. The scene is rebuilt per ballpark through
 *   `app.setScene`; runtime node handles are re-bound after each rebuild.
 *   Athletes are typed catalog GLBs with team-colour caps and belts riding
 *   their Head and Hips bones; bases, mound, walls and the ball are authored
 *   field geometry. The DOM HUD is wired every frame to the ids in index.html.
 */
import {
  createAuraApp,
  createFixedStepLoop,
  createGameAudio,
  effects,
  game,
  installQaHooks,
  material
} from "@aura3d/engine";
import {
  createJuice,
  createHitStop,
  createOverlayDriver,
  createSnapshotInterpolator,
  createRumbleDriver,
  createTweenEngine,
  createFxParticlePass,
  installGameBeacon,
  attachToBone,
  boneWorldPosition,
  createImpactRig,
  createGradingLut,
  HUD_THEMES,
  type AttachableActor
} from "@aura3d/engine/game";
import { publishBackendReport } from "../../showcase-port-shared/backend-report";
import { labAppOptions, readLabFlags } from "../../showcase-port-shared/lab-flags";
import { createLoadingProgress } from "../../showcase-port-shared/loading-progress";
import "../../showcase-port-shared/hud-tokens.css";
import { assets } from "./aura-assets.route";
import { batContact, boundedBlend } from "./contact";
import { AUTOPLAY_MENU_SEC, AUTOPLAY_TOGGLE_KEY, AutoplayWatchdog, autoplayLeavesResults, autoplayRequested, finishAfterSec, nextAutoplayPark } from "./autoplay";
import {
  clamp,
  lerp,
  makeRng,
  MOUND_Z,
  MOUND_TOP,
  RELEASE_PT,
  ZONE_HW,
  ZONE_CY,
  ZONE_HH,
  FOUL_DEG,
  CONTACT_PLANE_T,
  WINDUP_RELEASE_T,
  PLAYER_SWING_PRE,
  SIM_STEP,
  PARKS,
  PARK_ORDER,
  PITCHES,
  PITCH_KEYS,
  WAVER_COUNT,
  CLASSIC_ROUND_NAMES,
  fenceRadius,
  fencePoint,
  pitchPosAt,
  zoneCoords,
  inZone,
  timeToContactPlane,
  swingTimingError,
  gradeSwing,
  stepFlight,
  predictLanding,
  halfEndDecision,
  isWalkoff,
  isMidInningMercy,
  sacFlyScores,
  createBracket,
  advanceBracket,
  shouldResumeClassic,
  currentFixture,
  crowdPlacements,
  countAfterPitch,
  ballFloorY,
  clampInsideFence,
  separateBodies,
  COACH_SPOTS,
  FIELDER_FENCE_MARGIN,
  PLAYER_MIN_SEP,
  type SepBody,
  type Vec3,
  type ParkId,
  type ParkSpec,
  type PitchId,
  type PitchSpec,
  type BracketState
} from "./rules";
import "../../showcase-port-shared/quickbar.css";
import { installBlackFrameGuard } from "@aura3d/debug";

let gameBeacon: ReturnType<typeof installGameBeacon> | undefined;
const publishBeacon = (evidence: object): void => {
  gameBeacon ??= installGameBeacon({ route: "showcase-aura-diamond-3d", evidenceGlobals: ["__AURA3D_GAME_EVIDENCE__"] });
  gameBeacon.publishEvidence(evidence);
};

installBlackFrameGuard();

/* ================================================================== *
 *  Types + small math helpers                                         *
 * ================================================================== */

type AnyHandle = any;

type ModeId = "quick" | "derby" | "bullpen" | "classic" | "studio";
type DiffId = "rookie" | "pro" | "legend";
type Phase =
  | "menu"
  | "between"
  | "windup"
  | "pitch"
  | "batted"
  | "runners"
  | "pitchSelect"
  | "pitchMeter"
  | "gameover";
/** `sequence`: a GU47 broadcast shot between plays (art/cameraDirector.ts). */
type CamMode = "menuOrbit" | "batting" | "pitching" | "track" | "celebrate" | "sequence";

const smoothstep = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const mix3 = (a: Vec3, b: Vec3, t: number): Vec3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const mphToMs = (mph: number): number => mph * 0.44704;
const mToFt = (m: number): number => m * 3.28084;

/** Signed jitter in [-1,1] from a uniform rng. */
const jitter = (rng: () => number): number => rng() + rng() - 1;

/* ================================================================== *
 *  Field geometry (metres, compact-but-proportional diamond)          *
 * ================================================================== */

// The scene builders and the field constants they share with the sim live in ./scene (moved unchanged, GU47 WP-18).
import {
  BASES,
  TRAIL_COUNT,
  HIDDEN_SCALE,
  FIELDER_IDS,
  CAP_ROUGHNESS,
  GLOVE_OWNERS,
  KIT_OWNERS,
  CAP_ATTACH_POS,
  BELT_ATTACH_POS,
  FIELDER_SPOTS,
  buildParkScene,
  clayFinish,
  type DiamondSceneContext
} from "./scene";
import { PARK_LOOKS, TURF_NORMAL_SCALE, hudAccent, lookPlan, parkLookVariant, resolveDiamondTier, resolveSkyMode } from "../art/look";
import { FAN_MODEL, fanModelYaw, fanSeats, type FanSeat } from "../art/crowd";
import { BoardThrottle, boardModel, homeRunPhase } from "../art/board";
import { cheerHop, earthYaw } from "../art/ambient";
import { boardTexture } from "./boardTexture";
import { getActiveDiamondLiving } from "./livingDiamond";
import { DiamondV64Runtime, snapDiamondVsm } from "./diamondV64";
import { InfieldDirt } from "./infieldDirt";
import { turfTextures } from "./turfTextures";
import { pageGroundFxTier } from "../../../examples/shared/ground-fx";
import { isDiamondVfxKind, juiceFxKind, landingFxKind, registerDiamondVfx, type DiamondVfxKind } from "../art/vfx";
import { CameraDirector, halfInningShot, homeRunShot, introShot, walkupShot, type Shot } from "../art/cameraDirector";
import { diamondCrops } from "../art/qaCrops";

const HOME_PLATE: Vec3 = [0, 0.05, 0.4];

import {
  RIG,
  ACTOR_FIT,
  BAT_PHYSICS_WEIGHT,
  BAT_SPRAY_MAX_DELTA_DEG,
  BAT_LAUNCH_MAX_DELTA_DEG,
  SWING_TOTAL,
  SWING_CONTACT_T,
  qMul,
  qAxis,
  qRot,
  unit3,
  rotY,
  sampleBatterTarget,
  type SwingKey,
  STANCE_KEY,
  CONTACT_DIR,
  POLE_STANCE_R,
  BATTER_YAW,
  poseBonesForEngine,
  solveTwoBone,
  BAT_ATTACH_ROT,
  KNOB_HALF,
  FIT_GROUND_N,
  GLOVE_ATTACH_POS,
  qToEulerZYX,
  solveBatterPose,
  type ContactConfig,
  buildContactConfig
} from "./batter-pose";
import {
  BASEBALL_ACCENT_PART_SUFFIXES,
  BASEBALL_PLAYER_BONES,
  applyBaseballPoseStateless,
  computeBaseballBoneMatrices,
  computeBaseballRolePose,
  computeBaseballSocketWorldTRS,
  poseArticulatedBallparkWaver,
  roleForBaseballActorId,
  type BaseballBoneName,
  type BaseballPoseBonesInput
} from "./art/proceduralModels";
import { createWorkerRendererWorker } from "@aura3d/engine/worker";
import { warmPrograms } from "@aura3d/engine/game";
import { stageDiamondField, warmContactPrograms } from "./contactWarm";
import { IDOL_GRIP, headgearKind, idolHeadgearFit, idolHeadgearWorld, idolKeyForActor, idolPoseForActor, type IdolAthleteKey, type IdolHeadgearFit } from "./idol/drive";
import type { IdolPoseResult } from "./idol/athlete";
import { PoseSmoother, batterMotion, diamondMotionPose, headingFix, mocapClipFor, mocapGamePose } from "./idol/mocap";
import { BallSpin } from "../art/ballSpin";
import { idolAthletesEnabled } from "./idol/drive";

/* ================================================================== *
 *  Clubs + pitcher repertoires + pitch specs                          *
 * ================================================================== */

interface ClubSpec {
  readonly id: string;
  readonly name: string;
  readonly abbr: string;
  readonly color: string;
  readonly tag: string;
  readonly rep: readonly PitchId[];
  readonly power: number;
  readonly contact: number;
  readonly pitching: number;
}

const CLUBS: readonly ClubSpec[] = [
  { id: "wash", name: "Harbor Wash", abbr: "HBW", color: "#2a86a0", tag: "Patient contact club — a line-drive machine.", rep: ["fourseam", "changeup", "curve"], power: 0.42, contact: 0.8, pitching: 0.6 },
  { id: "liners", name: "Midtown Skyliners", abbr: "MSC", color: "#ffb03a", tag: "Window-shattering power bats.", rep: ["fourseam", "slider", "changeup"], power: 0.88, contact: 0.56, pitching: 0.64 },
  { id: "riders", name: "Canyon Rim Riders", abbr: "CRR", color: "#a8593a", tag: "Gap hunters — they live in the deep alleys.", rep: ["curve", "slider", "fourseam"], power: 0.62, contact: 0.7, pitching: 0.68 },
  { id: "classics", name: "Ivy Classics", abbr: "IVC", color: "#2e6b3f", tag: "Small-ball artisans. Death by a thousand singles.", rep: ["curve", "changeup"], power: 0.36, contact: 0.86, pitching: 0.56 },
  { id: "zephyrs", name: "Typhoon Zephyrs", abbr: "TYZ", color: "#35d6ff", tag: "Ace factory — filthiest bullpen on the circuit.", rep: ["fourseam", "slider", "curve", "changeup"], power: 0.62, contact: 0.62, pitching: 0.92 },
  { id: "orbiters", name: "Lunar Orbiters", abbr: "LNO", color: "#c8cfe0", tag: "Moon-ball power — every swing opens a launch window.", rep: ["fourseam", "curve"], power: 0.95, contact: 0.46, pitching: 0.55 },
  { id: "comets", name: "Neon Comets", abbr: "NEC", color: "#ff42c8", tag: "Speed demons — legs turn singles into doubles.", rep: ["slider", "changeup"], power: 0.55, contact: 0.72, pitching: 0.62 },
  { id: "seals", name: "Golden Bay Seals", abbr: "GBS", color: "#d4b06a", tag: "Golden-hour heroes — the balanced nine.", rep: ["fourseam", "curve", "changeup"], power: 0.6, contact: 0.66, pitching: 0.62 }
];

const clubById = (id: string): ClubSpec => CLUBS.find((c) => c.id === id) ?? CLUBS[7]!;

interface DiffSpec {
  readonly label: string;
  readonly pciScale: number;
  readonly cpuVeloMul: number;
  readonly cpuContactSigma: number;
  readonly cpuChase: number;
  readonly cpuPower: number;
  readonly sweetWiden: number;
}

const DIFFS: Record<DiffId, DiffSpec> = {
  rookie: { label: "ROOKIE", pciScale: 1.28, cpuVeloMul: 0.9, cpuContactSigma: 0.11, cpuChase: 0.3, cpuPower: 0.55, sweetWiden: 1.4 },
  pro: { label: "PRO", pciScale: 1.0, cpuVeloMul: 1.0, cpuContactSigma: 0.08, cpuChase: 0.2, cpuPower: 0.72, sweetWiden: 1.0 },
  legend: { label: "LEGEND", pciScale: 0.82, cpuVeloMul: 1.07, cpuContactSigma: 0.055, cpuChase: 0.12, cpuPower: 0.88, sweetWiden: 0.72 }
};

/* ================================================================== *
 *  Player Studio options                                              *
 * ================================================================== */

const STUDIO_COLORS: readonly { id: string; label: string; color: string }[] = [
  { id: "amber", label: "Amber Home", color: "#ffb03a" },
  { id: "cyan", label: "Comet Teal", color: "#35d6ff" },
  { id: "crimson", label: "Crimson Sox", color: "#e5484d" },
  { id: "ivy", label: "Ivy Green", color: "#3fae62" },
  { id: "midnight", label: "Midnight Navy", color: "#4a6fd8" },
  { id: "chalk", label: "Chalk White", color: "#f2eee3" }
];

const STUDIO_BATS: readonly { id: string; label: string; color: string; emissive: number; wood: "ash" | "maple" | "ember" | null }[] = [
  { id: "ash", label: "Lacquered Ash", color: "#dfc49e", emissive: 0, wood: "ash" },
  { id: "blackout", label: "Blackout Maple", color: "#1d2028", emissive: 0, wood: null },
  { id: "ember", label: "Torched Maple", color: "#c2542a", emissive: 0.12, wood: "ember" },
  { id: "neon", label: "Neon Teal", color: "#35d6ff", emissive: 0.9, wood: null },
  { id: "lunar", label: "Golden Maple", color: "#d6a468", emissive: 0, wood: "maple" },
  { id: "gilded", label: "Gilded Barrel", color: "#ffd76a", emissive: 0.42, wood: null }
];

const STUDIO_FLAIR: readonly { id: string; label: string }[] = [
  { id: "fireworks", label: "Fireworks" },
  { id: "spark", label: "Spark Storm" },
  { id: "bass", label: "Bass Drop" },
  { id: "moondust", label: "Moon Dust" },
  { id: "none", label: "No Flair" }
];

/* ================================================================== *
 *  World Classic — 32 national squads                                 *
 * ================================================================== */

interface ClassicTeam {
  readonly name: string;
  readonly abbr: string;
  readonly rating: number;
}

const WORLD_TEAMS: readonly ClassicTeam[] = [
  { name: "Aura Select", abbr: "AUR", rating: 0.72 },
  { name: "Harbor City", abbr: "HBC", rating: 0.66 },
  { name: "Midtown", abbr: "MID", rating: 0.78 },
  { name: "Canyon Rim", abbr: "CYN", rating: 0.7 },
  { name: "Ivy Borough", abbr: "IVY", rating: 0.6 },
  { name: "Typhoon Bay", abbr: "TYP", rating: 0.82 },
  { name: "Tranquility Base", abbr: "TRQ", rating: 0.86 },
  { name: "Neon District", abbr: "NEO", rating: 0.68 },
  { name: "Santo Domingo", abbr: "SDO", rating: 0.84 },
  { name: "Osaka", abbr: "OSK", rating: 0.83 },
  { name: "Seoul", abbr: "SEO", rating: 0.77 },
  { name: "Havana", abbr: "HAV", rating: 0.74 },
  { name: "San Juan", abbr: "SJU", rating: 0.73 },
  { name: "Caracas", abbr: "CAR", rating: 0.71 },
  { name: "Monterrey", abbr: "MTY", rating: 0.69 },
  { name: "Taipei City", abbr: "TPE", rating: 0.67 },
  { name: "Sydney", abbr: "SYD", rating: 0.62 },
  { name: "Amsterdam", abbr: "AMS", rating: 0.58 },
  { name: "Roma", abbr: "ROM", rating: 0.55 },
  { name: "Berlin", abbr: "BER", rating: 0.52 },
  { name: "London", abbr: "LDN", rating: 0.57 },
  { name: "Paris", abbr: "PAR", rating: 0.5 },
  { name: "Cape Town", abbr: "CAP", rating: 0.54 },
  { name: "Auckland", abbr: "AKL", rating: 0.56 },
  { name: "Toronto", abbr: "TOR", rating: 0.65 },
  { name: "México City", abbr: "MEX", rating: 0.72 },
  { name: "Panamá", abbr: "PAN", rating: 0.61 },
  { name: "Managua", abbr: "MAN", rating: 0.59 },
  { name: "Curaçao", abbr: "CUR", rating: 0.63 },
  { name: "Melbourne", abbr: "MEL", rating: 0.53 },
  { name: "Vancouver", abbr: "VAN", rating: 0.51 },
  { name: "Reykjavík", abbr: "REY", rating: 0.48 }
];

/* ================================================================== *
 *  Pitch + contact sim types                                          *
 * ================================================================== */

interface LivePitch {
  type: PitchId;
  spec: PitchSpec;
  t: number;
  flightSec: number;
  mph: number;
  start: Vec3;
  target: Vec3; // pre-break target on the plate plane (z=0)
  breakX: number;
  breakY: number;
  releaseQ: number; // release-meter quality 0..1
  resolved: boolean;
  swung: boolean;
  /** The CPU batter has made its one take-or-swing decision for this pitch. */
  cpuDecided?: boolean;
  /** Autoplay batting for the player's club: its one take-or-swing decision, aim and timing for this pitch. */
  auto?: { swing: boolean; pciX: number; pciY: number; timingErr: number };
}

interface BattedBall {
  pos: Vec3;
  vel: Vec3;
  evMph: number;
  launchDeg: number;
  sprayDeg: number;
  hangT: number;
  landPos: Vec3;
  landDist: number;
  landTheta: number;
  maxY: number;
  crossedFence: boolean;
  hrCrossed: boolean;
  wallHit: boolean;
  /** The landing prediction's fence flags. The live flight starts with its own flags false and sets them as it reaches the wall. */
  predicted: { crossedFence: boolean; hrCrossed: boolean; wallHit: boolean };
  /** Outcome rolled at contact so a fielder can be sent to a catch in time (C8); null for fouls and assisted catches. */
  plannedOutcome: string | null;
  outcome: string | null;
  dead: boolean;
  age: number;
  resolveAt: number;
  fromCpu: boolean;
  catchable: boolean;
  catchFielder: number;
  catchProb: number;
  windowHit: boolean;
}

/* ================================================================== *
 *  Boot                                                               *
 * ================================================================== */

const getEl = <T extends HTMLElement>(id: string): T | null => document.getElementById(id) as T | null;

function boot(): void {
  const mountPoint = document.getElementById("app");
  const renderError = getEl("render-error");
  // GU47 (WP-18): `?look=original` keeps the 4.6.2 look, `?tier=` forces the quality tier, `?sky=hdri` the HDRI sky.
  const bootSearch = window.location.search;
  // Boot straight into the `?park=` park so a park link fetches only its own HDRI (DIA-E1), not Harbor's first.
  const bootParkParam = new URLSearchParams(bootSearch).get("park") as ParkId | null;
  const bootPark: ParkId = bootParkParam && PARKS[bootParkParam] ? bootParkParam : "sandlot";
  // GU47 phase 2: the look variant follows the park (Lunar Park plays in its 4.6.2 look; an explicit `?look=` wins), and
  // is re-resolved on every park switch (setPark), so every `sceneCtx.variant` read sees the current park's look.
  const isCoarsePointer = window.matchMedia?.("(pointer: coarse)")?.matches ?? false;
  const isPortrait = (): boolean => window.innerHeight > window.innerWidth;
  let sceneCtx: DiamondSceneContext = {
    variant: parkLookVariant(bootPark, bootSearch),
    tier: resolveDiamondTier(bootSearch, isCoarsePointer, window.innerWidth),
    skyMode: resolveSkyMode(bootSearch),
    reducedMotion: new URLSearchParams(bootSearch).has("reducedMotion") || (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false),
    coarsePointer: isCoarsePointer,
    portrait: isPortrait(),
    sierraWater: new URLSearchParams(bootSearch).get("water") !== "plane"
  };
  const DIAMOND_LUTS = {
    "cinema-warm": createGradingLut("cinema-warm", 16),
    "broadcast-crisp": createGradingLut("broadcast-crisp", 16),
    "cyber-neon": createGradingLut("cyber-neon", 16)
  } as const;
  for (const lut of Object.values(DIAMOND_LUTS)) {
    lut.texture.wrapS = "clamp";
    lut.texture.wrapT = "clamp";
    lut.texture.minFilter = "linear";
    lut.texture.magFilter = "linear";
  }
  const parkLutFor = (id: ParkId) => {
    const preset = id === "skyline" || id === "dome" || id === "lunar" ? "cyber-neon" : id === "ivy" || id === "canyon" ? "broadcast-crisp" : "cinema-warm";
    return DIAMOND_LUTS[preset];
  };
  for (const [k, v] of Object.entries(HUD_THEMES["sports-broadcast"])) {
    document.documentElement.style.setProperty(k, v);
  }
  let auraApp: ReturnType<typeof createAuraApp>;
  const labFlags = readLabFlags();
  // WebGPU by default: it draws 0.98 times the WebGL2 frames here (real GPU, 2026-12-24); WebGL2 is the fallback and ?backend=webgl2 opts out.
  const lab = labAppOptions(labFlags, { backend: "auto", createWorker: createWorkerRendererWorker });
  try {
    const bootPlan = lookPlan(bootPark, sceneCtx.variant, sceneCtx.tier, sceneCtx.skyMode);
    const bootLut = parkLutFor(bootPark);
    const bootOutput =
      lab.output ??
      (bootPlan.output
        ? ({
            preset: bootPlan.output.preset,
            toneMapping: bootPlan.output.toneMapping,
            exposure: bootPlan.output.exposure,
            dither: true,
            lut: { texture: bootLut.texture, size: bootLut.size, intensity: 0.28 }
          } as any)
        : undefined);
    auraApp = createAuraApp("#app", {
      scene: buildParkScene(PARKS[bootPark], sceneCtx),
      // `post` is default-on since 4.5; named so `diagnostics().post.stagesRan` is reported whatever the defaults (DIA-P1).
      qualityRebuild: { flags: ["game", "animation", "post"] },
      renderer: { quality: sceneCtx.tier, ...lab.renderer },
      ...(bootOutput ? { output: bootOutput } : {}),
      // `?worker=1` (lab, default off): render in a worker; the game loop stays on the main thread. Fallback kept.
      ...(lab.worker ? { worker: lab.worker } : {})
    });
  } catch (err) {
    if (renderError) {
      renderError.hidden = false;
      renderError.textContent = `Aura Diamond 3D failed to start: ${String(err)}`;
    }
    return;
  }
  if (!mountPoint) return;
  const app = auraApp;

  /**
   * The park's broadcast output (DIA-P1 + WP-03): AgX on day/golden-hour parks (`sandlot`, `ivy`) and calibrated ACES on
   * night/dome/lunar venues, with dithered HDR film output and DOF disabled during live play.
   */
  function applyParkLook(id: ParkId): void {
    const plan = lookPlan(id, sceneCtx.variant, sceneCtx.tier, sceneCtx.skyMode);
    // DIA-H1: the HUD accent (index.html --amber: count pill, linescore, chips) follows the park.
    document.documentElement.style.setProperty("--amber", hudAccent(id, sceneCtx.variant));
    // Older runtimes still support the lens itself. Request scratch reuse
    // separately so an unsupported cache hint never disables the camera shot.
    try {
      app.post?.setEffect("depth-of-field", { keepTargetsWarm: sceneCtx.variant === "gu47" && sceneCtx.tier === "high" });
    } catch { /* optional on earlier runtimes */ }
    if (!plan.output) return;
    try {
      if (!lab.output) {
        const parkLut = parkLutFor(id);
        const outSpec = {
          preset: plan.output.preset === "cinematic-film" ? ("daylight-outdoor" as const) : plan.output.preset,
          toneMapping: plan.output.toneMapping,
          exposure: plan.output.exposure,
          dither: true,
          lut: { texture: parkLut.texture, size: parkLut.size, intensity: 0.28 }
        };
        if (typeof (app as any).output?.setOutput === "function") (app as any).output.setOutput(outSpec);
        else (app as any).setOutput?.(outSpec);
      }
      (app as any).post?.setEffectEnabled?.("depth-of-field", false);
      (app as any).effects?.setEffectEnabled?.("depth-of-field", false);
    } catch {
      /* output is presentation only; a missing surface keeps the default output */
    }
  }
  applyParkLook(bootPark);

  /* ---------- DOM refs ---------- */
  const el = {
    hud: getEl("hud"),
    mode: getEl("h-mode"),
    linescore: getEl("h-linescore"),
    count: getEl("h-count"),
    inn: getEl("h-inn"),
    half: getEl("h-half"),
    matchup: getEl("h-matchup"),
    pitcherRep: getEl("h-pitcher-rep"),
    pitchChip: getEl("h-pitch-chip"),
    zone: getEl("h-zone"),
    pciDot: getEl("hz-pci"),
    aimDot: getEl("hz-aim"),
    pitchDot: getEl("hz-pitch"),
    meter: getEl("h-meter"),
    needle: getEl("h-meter-needle"),
    contact: getEl("h-contact"),
    contactGrade: getEl("h-contact-grade"),
    contactData: getEl("h-contact-data"),
    ctEv: getEl("h-ct-ev"),
    ctLa: getEl("h-ct-la"),
    ctDist: getEl("h-ct-dist"),
    catchPrompt: getEl("h-catch-prompt"),
    derbyCard: getEl("h-derby-card"),
    derbyHr: getEl("h-derby-hr"),
    derbyOuts: getEl("h-derby-outs"),
    derbyLong: getEl("h-derby-long"),
    derbyTotal: getEl("h-derby-total"),
    bullpenCard: getEl("h-bullpen-card"),
    bullpenScore: getEl("h-bullpen-score"),
    bullpenStreak: getEl("h-bullpen-streak"),
    bullpenRound: getEl("h-bullpen-round"),
    msg: getEl("h-msg"),
    msgBig: getEl("h-msg-big"),
    msgSmall: getEl("h-msg-small"),
    banner: getEl("h-banner"),
    ticker: getEl("event-ticker"),
    menu: getEl("menu"),
    menuParks: getEl("menu-parks"),
    menuClubs: getEl("menu-clubs"),
    menuDiff: getEl("menu-diff"),
    studioColors: getEl("studio-colors"),
    studioBats: getEl("studio-bats"),
    studioFlair: getEl("studio-flair"),
    studioSection: getEl("studio-section"),
    bracketPanel: getEl("bracket-panel"),
    menuPlay: getEl("menu-play"),
    menuClose: getEl("menu-close"),
    goCard: getEl("gameover-card"),
    goTitle: getEl("go-title"),
    goLine: getEl("go-line"),
    tbQuick: getEl("tb-quick"),
    tbDerby: getEl("tb-derby"),
    tbAuto: getEl("tb-auto"),
    tbMenu: getEl("tb-menu"),
    controlsHint: getEl("controls-hint"),
    timingNeedle: getEl("h-timing-needle"),
    timingMs: getEl("h-timing-ms"),
    timing: getEl("h-timing"),
    pitchPad: getEl("h-pitch-pad"),
    touchDeck: getEl("h-touch-deck"),
    touchPad: getEl("h-touch-pad"),
    touchDot: getEl("h-touch-dot"),
    touchPadLabel: getEl("h-touch-pad-lbl"),
    touchAction: getEl("h-touch-action"),
    touchActionMain: getEl("h-touch-act-main"),
    touchActionSub: getEl("h-touch-act-sub"),
    srResult: getEl("sr-result"),
    goBox: getEl("go-box"),
    goBests: getEl("go-bests"),
    tbMute: getEl("tb-mute")
  };
  const countDots = {
    b: [0, 1, 2, 3].map((i) => getEl(`cd-b${i}`)),
    s: [0, 1, 2].map((i) => getEl(`cd-s${i}`)),
    o: [0, 1, 2].map((i) => getEl(`cd-o${i}`))
  };
  const baseDots = [getEl("hb-1"), getEl("hb-2"), getEl("hb-3")];

  /* ---------- Systems ---------- */
  const eventLog = game.eventLog({ label: "aura-diamond events", maxEvents: 48 });
  const tryReq = (id: string): AnyHandle => {
    try {
      return app.nodes.require(id);
    } catch {
      return null;
    }
  };

  let H: Record<string, AnyHandle> = {};
  const kitVisible = new Map<string, boolean>();
  const lastClipByActor = new Map<string, string>();
  const lastSpeedByActor = new Map<string, number>();

  function setActorAnimation(id: string, handle: AnyHandle, clip: string, speed = 1.0): void {
    if (!handle) return;
    const prevClip = lastClipByActor.get(id);
    const prevSpeed = lastSpeedByActor.get(id) ?? 1.0;
    if (prevClip === clip && Math.abs(prevSpeed - speed) < 0.05) return;
    lastClipByActor.set(id, clip);
    lastSpeedByActor.set(id, speed);
    try {
      if (typeof handle.setAnimation === "function") {
        handle.setAnimation({ clip, loop: true, speed });
      } else if (typeof handle.crossFadeTo === "function") {
        handle.crossFadeTo(clip, 0.16, { loop: true, timeScale: speed });
      } else if (typeof handle.play === "function") {
        handle.play(clip, { loop: true, timeScale: speed });
      }
    } catch {
      /* best-effort animation switch */
    }
  }

  const ALL_ATHLETE_IDS = [...KIT_OWNERS, "coach-1b", "coach-3b"] as const;
  let actorJoints: Record<string, Partial<Record<BaseballBoneName, AnyHandle>>> = {};
  let actorBoneMats: Record<string, Record<BaseballBoneName | "Root", number[]>> = {};
  /**
   * Idol pass: actors whose body is a rigged Idol GLB (`<id>-idol`). The game rig still solves every pose (bat grip, gloves,
   * sockets); driveIdolActor retargets it onto the GLB skeleton each frame. Their joint handles are stubs so every
   * "rig is bound" check keeps passing.
   */
  const idolActors = new Map<string, { body: AnyHandle; key: IdolAthleteKey; fit: IdolHeadgearFit; pose: IdolPoseResult | null }>();
  const IDOL_JOINT_STUB = { setRotation() { return IDOL_JOINT_STUB; }, setPosition() { return IDOL_JOINT_STUB; } };
  /**
   * `display`: a pose to show instead of the rig's (the batter's clip body); its palms are still put on the rig's palms
   * (`actorBoneMats`, the grip solve the bat is placed from).
   */
  function driveIdolActor(id: string, display?: BaseballPoseBonesInput): void {
    const actor = idolActors.get(id);
    const mats = actorBoneMats[id];
    if (!actor || !mats) return;
    try {
      const pose = idolPoseForActor(actor.key, display ? computeBaseballBoneMatrices(display) : mats, id === "batter" ? IDOL_GRIP.bat : IDOL_GRIP.relaxed, display ? mats : undefined);
      actor.body?.setAnimationPose?.({ bones: pose.bones, morphTargets: {} });
      actor.pose = pose;
    } catch (err) {
      console.error(`[aura-diamond] idol pose failed for ${id}: ${String((err as Error)?.message ?? err).slice(0, 200)}`);
    }
  }
  let waverArmsL: AnyHandle[] = [];
  let waverArmsR: AnyHandle[] = [];
  let cachedStandPark: ParkId | null = null;
  let cachedStandTier: string | null = null;
  let cachedStandSeats: readonly FanSeat[] = [];
  let standFanMatrices: Float32Array | null = null;
  let windowFlashed = false;
  let diamondV64 = new DiamondV64Runtime(PARKS[bootPark]);
  const WINDOW_FLASH_MAT = material.emissive({ color: "#ffd76a", emissive: "#ffd76a", emissiveIntensity: 2.2, practical: true });
  const WINDOW_IDLE_MAT = material.emissive({ color: "#16324a", emissive: "#35d6ff", emissiveIntensity: 0.55, practical: true });

  function bindHandles(): void {
    diamondV64.bindHandles(app);
    windowFlashed = false;
    kitVisible.clear();
    lastClipByActor.clear();
    lastSpeedByActor.clear();
    const req = tryReq;
    H = {
      ball: req("ball"),
      ballShadow: req("ball-shadow"),
      bat: req("bat"),
      batCal: tryReq("bat-cal"),
      pci: req("pci-ring"),
      aim: req("aim-dot"),
      landRing: req("land-ring"),
      zoneFrame: req("zone-frame"),
      pitcher: req("pitcher"),
      batter: req("batter"),
      coach1b: tryReq("coach-1b"),
      coach3b: tryReq("coach-3b"),
      catcherMitt: tryReq("catcher-mitt"),
      confetti: tryReq("confetti"),
      hrBurst: tryReq("hr-burst"),
      flairBurst: tryReq("flair-burst"),
      lunarEarth: tryReq("lunar-earth"),
      harborWater: tryReq("harbor-water"),
      standFans: tryReq("meshy-stand-fans"),
      livingCrowd: tryReq("diamond-living-crowd"),
      livingFlock: tryReq("diamond-sky-flock"),
      vfxDust: tryReq("vfx-plate-dust"),
      vfxSparks: tryReq("vfx-bat-sparks")
    };
    for (const id of FIELDER_IDS) H[id] = req(id);
    for (const id of GLOVE_OWNERS) H[`glove-${id}`] = tryReq(`glove-${id}`);
    for (let i = 0; i < 3; i++) H[`runner-${i}`] = req(`runner-${i}`);
    for (const id of KIT_OWNERS) {
      H[`${id}-cap`] = tryReq(`${id}-cap`);
      H[`${id}-belt`] = tryReq(`${id}-belt`);
    }
    actorJoints = {};
    actorBoneMats = {};
    for (const id of ALL_ATHLETE_IDS) {
      const joints: Partial<Record<BaseballBoneName, AnyHandle>> = {};
      for (const bone of BASEBALL_PLAYER_BONES) joints[bone] = tryReq(`${id}-${bone}`);
      actorJoints[id] = joints;
      actorBoneMats[id] = computeBaseballBoneMatrices();
      for (const suffix of BASEBALL_ACCENT_PART_SUFFIXES) {
        H[`${id}-${suffix}`] = tryReq(`${id}-${suffix}`);
      }
    }
    idolActors.clear();
    for (const id of ALL_ATHLETE_IDS) {
      const body = tryReq(`${id}-idol`);
      if (!body) continue;
      const key = idolKeyForActor(id);
      idolActors.set(id, { body, key, fit: idolHeadgearFit(key, headgearKind(id)), pose: null });
      actorJoints[id] = Object.fromEntries(BASEBALL_PLAYER_BONES.map((bone) => [bone, IDOL_JOINT_STUB])) as Partial<Record<BaseballBoneName, AnyHandle>>;
      driveIdolActor(id);
    }
    H.wavers = Array.from({ length: WAVER_COUNT }, (_, i) => tryReq(`waver-${i}`));
    waverArmsL = Array.from({ length: WAVER_COUNT }, (_, i) => tryReq(`waver-${i}-arm-l`));
    waverArmsR = Array.from({ length: WAVER_COUNT }, (_, i) => tryReq(`waver-${i}-arm-r`));
    H.trail = Array.from({ length: TRAIL_COUNT }, (_, i) => tryReq(`ball-trail-${i}`));
    H.windows = Array.from({ length: 4 }, (_, i) => tryReq(`window-target-${i}`));
  }
  bindHandles();

  /* ---------- Input ---------- */
  const input = app.input({
    actions: {
      swing: ["Space", "Enter", "KeyE", "KeyJ"],
      pitch1: ["Digit1", "Numpad1"],
      pitch2: ["Digit2", "Numpad2"],
      pitch3: ["Digit3", "Numpad3"],
      pitch4: ["Digit4", "Numpad4"],
      pciL: ["KeyA", "ArrowLeft"],
      pciR: ["KeyD", "ArrowRight"],
      pciU: ["KeyW", "ArrowUp"],
      pciD: ["KeyS", "ArrowDown"],
      menu: ["Escape"]
    },
    bufferMs: { swing: 160 } as any
  });
  const heldKeys = new Set<string>();
  const justPressedKeys = new Set<string>();
  window.addEventListener("keydown", (e) => {
    if (!heldKeys.has(e.code)) {
      justPressedKeys.add(e.code);
    }
    heldKeys.add(e.code);
  });
  window.addEventListener("keyup", (e) => {
    heldKeys.delete(e.code);
  });
  // C10: a key released while the window was not focused never sends keyup; drop every held and fresh key on blur or hide.
  const dropKeys = (): void => {
    heldKeys.clear();
    justPressedKeys.clear();
  };
  window.addEventListener("blur", dropKeys);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) dropKeys();
  });

  /* ---------- Audio ---------- */
  // ElevenLabs pack (apps/showcase-aura-diamond-3d/audio/elevenlabs.spec.json); `{format}` resolves to .opus.webm or .m4a.
  const pack = (id: string) => ({ url: `/packs/aura-diamond-3d/${id}.{format}` });
  const audio = createGameAudio({
    browserContext: true,
    request: { credentials: "omit" },
    cues: {
      crack: { id: "crack", asset: pack("bat-crack"), volume: 0.8 },
      contact: { id: "contact", asset: pack("bat-contact"), volume: 0.5 },
      pitch: { id: "pitch", asset: pack("pitch-whoosh"), volume: 0.4 },
      pop: { id: "pop", asset: pack("mitt-pop"), volume: 0.55 },
      foul: { id: "foul", asset: pack("foul"), volume: 0.5 },
      strikeout: { id: "strikeout", asset: pack("strikeout"), volume: 0.6 },
      homer: { id: "homer", asset: pack("homer"), volume: 0.8 },
      homerBig: { id: "homerBig", asset: pack("homer-big"), volume: 0.85 },
      quad: { id: "quad", asset: pack("grand-slam"), volume: 0.8 },
      crowd: { id: "crowd", asset: pack("crowd-bed"), volume: 0.3, loop: true },
      uiClick: { id: "uiClick", asset: pack("ui-click"), volume: 0.4 },
      uiConfirm: { id: "uiConfirm", asset: pack("ui-confirm"), volume: 0.5 },
      swing: { id: "swing", asset: pack("bat-swing"), volume: 0.5 },
      win: { id: "win", asset: pack("pa-sting"), volume: 0.75 },
      lose: { id: "lose", asset: pack("lose-groan"), volume: 0.65 },
      walk: { id: "walk", asset: pack("walk"), volume: 0.5 },
      music: { id: "music", bus: "music", asset: pack("music-bed"), volume: 0.36, loop: true }
    },
    buses: [{ id: "sfx" } as any]
  } as any);
  const unlockAudio = () => { void audio.unlock(); void (audio as any).cue("music"); };
  window.addEventListener("pointerdown", unlockAudio, { once: true });
  window.addEventListener("keydown", unlockAudio, { once: true });
  const cue = (id: string) => {
    try {
      void (audio as any).cue(id);
    } catch {
      /* audio is best-effort */
    }
  };

  /* ---------- Juice / FX ---------- */
  const params = new URLSearchParams(window.location.search);
  /**
   * `?hold=1`: a settled first-play view for captures. Quick Play starts as usual, then the sim clock is held at the
   * opening 0-0 "between" beat (no CPU pitch is delivered) and the broadcast sequences are skipped, so the camera rests
   * on the game's own batting view. `window.__AURA_DIAMOND_HOLD__` becomes `{ frames }` (rendered frames since the hold
   * began). Without the parameter nothing changes.
   */
  const holdPlay = params.get("hold") === "1";
  const qaFinishAfter = finishAfterSec(window.location.search);
  let qaPlayT = 0;
  const reducedMotion = params.has("reducedMotion") || (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false);
  const reducedFlash = params.has("reducedFlash") || (window.matchMedia?.("(prefers-reduced-flash: reduce)")?.matches ?? false);

  let fxLayer = document.getElementById("fx-layer");
  if (!fxLayer) {
    fxLayer = document.createElement("div");
    fxLayer.id = "fx-layer";
    fxLayer.setAttribute("aria-hidden", "true");
    fxLayer.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:26;background:transparent;";
    document.body.appendChild(fxLayer);
  }
  void createHitStop;
  const impactRig = createImpactRig({ reducedMotion });
  let lastImpactFrame: ReturnType<typeof impactRig.step> = {
    simDt: 0.016,
    frozen: false,
    shakeOffset: [0, 0, 0],
    shakeRoll: 0,
    fovDeltaDeg: 0
  };
  let flipbookDustUntil = 0;
  let flipbookSparksUntil = 0;
  function triggerFlipbookBurst(kind: "dust" | "sparks", pos: Vec3, dur = 0.36): void {
    if (sceneCtx.variant !== "gu47" || reducedFlash) return;
    const nowSec = performance.now() / 1000;
    if (kind === "dust") {
      H.vfxDust?.setPosition(pos[0], Math.max(0.12, pos[1]), pos[2]).setVisible(true);
      flipbookDustUntil = nowSec + dur;
    } else {
      H.vfxSparks?.setPosition(pos[0], pos[1], pos[2]).setVisible(true);
      flipbookSparksUntil = nowSec + dur;
    }
  }
  /** GU47 DIA-V2: time of the last home run, for the board's 2 s HOME RUN card. */
  let boardHrAt = -Infinity;
  const fxCtl = (game as any).effects({ app, reducedMotion, reducedFlash });
  const FX_KIND: Record<string, string> = {
    spark: "hit-spark",
    dust: "ground-dust",
    ring: "ring-shockwave",
    streak: "dash-trail",
    burst: "aura-burst",
    flash: "super-flash"
  };
  /**
   * GU47 DIA-V1: the park's preset pack (art/vfx.ts) on `app.effects`, re-registered on every park switch. Bursts use their
   * own seed counter (never G.rng) and leave the camera to the juice. `?look=original` keeps the 4.6.2 effects.
   */
  const appFx = (app as any).effects as
    | {
        burst?: (kind: string, at: readonly number[], o?: Record<string, unknown>) => unknown;
        registerPreset?: (kind: string, spec: unknown) => void;
        trail?: (target: string, o: { width: number; life: number; color?: string; widthOverSpeed?: readonly [number, number] }) => { clear(): void; stop(o?: { immediate?: boolean }): void };
      }
    | undefined;
  let gu47Fx = sceneCtx.variant === "gu47";
  let vfxSeed = 1;
  function registerParkVfx(id: ParkId): void {
    if (!gu47Fx || typeof appFx?.registerPreset !== "function") return;
    try {
      registerDiamondVfx({ registerPreset: (kind, spec) => appFx.registerPreset!(kind, spec) }, id, { reducedMotion, reducedFlash });
    } catch {
      /* fx best-effort */
    }
  }
  registerParkVfx(bootPark);
  /**
   * GU47 DIA-V1: one runtime ribbon on the ball (E-F `app.effects.trail`), restarted after every scene build. It is zero
   * width below 8 m/s, so a held or rolling ball leaves nothing; `noteBallForTrail` clears it on every teleport.
   */
  let ballTrail: { clear(): void; stop(o?: { immediate?: boolean }): void } | null = null;
  let ballTrailShown = false;
  let ballTrailLast: Vec3 = [0, -60, 0];
  function restartBallTrail(): void {
    if (!gu47Fx || typeof appFx?.trail !== "function") return;
    try {
      ballTrail?.stop({ immediate: true });
      ballTrail = appFx.trail("ball", { width: 0.08, life: 0.28, color: "#f5f1e4", widthOverSpeed: [8, 34] });
    } catch {
      ballTrail = null;
    }
  }
  restartBallTrail();
  /** A ball shown or hidden, or moved more than 6 m in one frame, restarts the ribbon (no streak ever crosses the field). */
  function noteBallForTrail(at: Vec3): void {
    const shown = at[1] > -30;
    if (ballTrail && (shown !== ballTrailShown || Math.hypot(at[0] - ballTrailLast[0], at[1] - ballTrailLast[1], at[2] - ballTrailLast[2]) > 6)) {
      try {
        ballTrail.clear();
      } catch {
        /* fx best-effort */
      }
    }
    ballTrailShown = shown;
    ballTrailLast = at;
  }
  function burstVfx(kind: DiamondVfxKind, at: Vec3): void {
    if (!gu47Fx || typeof appFx?.burst !== "function") return;
    try {
      appFx.burst(kind, at, { seed: vfxSeed++, camera: false });
    } catch {
      /* fx best-effort */
    }
  }
  /** Infield dirt that reacts to the ball and the players (infieldDirt.ts), rebuilt for each park; GU47 look only. */
  const dirt = new InfieldDirt(app as any);
  let dirtHalf: string | null = null;
  let dirtGame = -1;
  function mountDirt(): void {
    try {
      const { turf } = PARK_LOOKS[G.park];
      const tier = pageGroundFxTier((app as any).diagnostics?.()?.backend);
      const low = sceneCtx.tier === "low" && tier !== "off" ? "minimal" : tier;
      const maps = turfTextures(), normalScale = turf.normalScale?.clay ?? TURF_NORMAL_SCALE.clay;
      const { color: clay = turf.clay, ...finish } = clayFinish(G.park, sceneCtx);
      const surface = {
        roughness: turf.clayRoughness ?? 0.88, metallic: 0, clearcoat: G.park === "skyline" ? 0.24 : 0.06, clearcoatRoughness: 0.62,
        ...(maps ? { texture: maps.clayColor as any } : {}),
        ...(maps && normalScale > 0 ? { normal: maps.clayNormal as any, normalScale, roughnessMap: maps.clayRoughness as any } : {}),
        ...finish
      };
      dirt.mount({ clay, chalk: turf.chalk, night: park().night, gravity: park().gravity, surface }, gu47Fx ? low : "off", reducedMotion);
    } catch (err) {
      console.warn("[diamond] infield dirt unavailable", err);
    }
  }
  /** Reads this frame's drawn positions; the sim never sees the dirt. */
  function updateDirt(dt: number): void {
    if (!dirt.mounted) return;
    if (G.half !== dirtHalf || G.gameNo !== dirtGame) {
      if (dirtHalf !== null) dirt.rake();
      dirtHalf = G.half;
      dirtGame = G.gameNo;
    }
    for (const id in athleteState) {
      const { pos } = athleteState[id]!;
      dirt.player(id, pos[0], pos[2], kitVisible.get(id) !== false, dt);
    }
    const st = athleteState["batter"], mats = actorBoneMats.batter;
    const ankle = (bone: BaseballBoneName): Vec3 | null => {
      const m = mats?.[bone];
      return m && st ? worldFromActor([m[12]!, m[13]!, m[14]!], st.pos, st.yaw) : null;
    };
    const left = ankle("LeftFoot"), right = ankle("RightFoot");
    dirt.batter(left && right && kitVisible.get("batter") !== false ? [left, right] : null, st?.yaw ?? 0, dt);
    dirt.update(dt);
  }
  let warmingWalkup = false;
  let warmPose: 0 | 1 | null = null;
  const walkupCameras = walkupShot().keys;
  let warmCamera: { readonly eye: Vec3; readonly target: Vec3; readonly fov: number } | null = null;
  const warmFocusDist = (cam: { readonly eye: Vec3; readonly target: Vec3 }): number =>
    Math.hypot(cam.eye[0] - cam.target[0], cam.eye[1] - cam.target[1], cam.eye[2] - cam.target[2]);
  let warmingField = false;
  let warmingOverlays = false;
  /**
   * The first contact and the first home run used to blank the field for a frame (real GPU: the crack and home-run flash
   * lights and the first spark flipbook compile new programs, and their draws are skipped meanwhile; src/contactWarm.ts).
   * Fired once per scene while it is still held (boot, park switch), behind a still of the last frame: the crack at the
   * camera's target (its particles are gone before the still lifts), the park's celebration light below the field, and
   * both flipbooks for 0.2 s.
   */
  function warmContactVariants(): Promise<unknown> {
    // Resolve the loaded park's own handles and socket the kit before drawing
    // a runner. A hidden helmet otherwise misses the first presentation.
    bindHandles();
    applyUniforms();
    attachBatSocket();
    const warmDof = gu47Fx && sceneCtx.tier === "high" && !holdPlay;
    const warmField = idolAthletesEnabled() && !holdPlay;
    const warmOverlays = !holdPlay;
    if ((!gu47Fx || reducedFlash) && !warmDof && !warmField && !warmOverlays) return Promise.resolve();
    const pk = park();
    const hrCamera = homeRunShot(pk, [0, 0, -pk.fenceCenter]).keys[0]!;
    const restoreOverlays = () => {
      H.aim?.setVisible(false);
      H.landRing?.setVisible(false);
      H.confetti?.setPosition(0, 4, 0).setVisible(false);
      H.hrBurst?.setPosition(0, 1.2, -2).setVisible(false);
      H.flairBurst?.setPosition(-0.8, 1.4, 0.4).setVisible(false);
      H.vfxDust?.setVisible(false);
      H.vfxSparks?.setVisible(false);
      const win = (H.windows as AnyHandle[]) ?? [];
      if (win.length && windowFlashed) {
        windowFlashed = false;
        win.forEach((w) => w?.setMaterial(WINDOW_IDLE_MAT));
      }
    };
    return warmContactPrograms(app as any, () => {
      if (!gu47Fx || reducedFlash) return;
      const at: Vec3 = [G.cam.target[0], Math.max(0.3, G.cam.target[1]), G.cam.target[2]];
      burstVfx(juiceFxKind("crack", G.park), at);
      burstVfx(juiceFxKind("homer", G.park), [0, -40, 0]);
      triggerFlipbookBurst("sparks", at, 0.2);
      triggerFlipbookBurst("dust", at, 0.2);
    }, document, (pass, covered) => {
      const isShotPass = pass === "walkup" || pass === "walkup-close" || pass === "homerun";
      const clearWarmTrail = warmingField && (pass === null || isShotPass);
      warmingField = covered && warmField && pass !== null && !isShotPass;
      warmingOverlays = covered && warmOverlays && pass !== null && !isShotPass;
      warmPose = warmingField && typeof pass === "number" ? pass : null;
      warmingWalkup = (isShotPass || pass === "contact") && warmDof;
      if (warmingOverlays) {
        const [tx, ty, tz] = G.cam.target;
        const vy = Math.max(0.4, ty);
        H.aim?.setPosition(tx, vy, tz).setVisible(true);
        H.landRing?.setPosition(tx, 0.06, tz).setVisible(true);
        H.confetti?.setPosition(tx, vy + 0.5, tz).setVisible(true);
        H.hrBurst?.setPosition(tx, vy, tz).setVisible(true);
        H.flairBurst?.setPosition(tx, vy, tz).setVisible(true);
        H.vfxDust?.setPosition(tx, Math.max(0.14, vy), tz).setVisible(true);
        H.vfxSparks?.setPosition(tx, vy, tz).setVisible(true);
        const win = (H.windows as AnyHandle[]) ?? [];
        if (win.length && pass === 1 && !windowFlashed) {
          windowFlashed = true;
          win.forEach((w) => w?.setMaterial(WINDOW_FLASH_MAT));
        }
      } else if (pass === null) {
        restoreOverlays();
      }
      if (pass === "walkup") {
        warmCamera = walkupCameras[0]!;
        applyShotDof(warmDof, warmFocusDist(warmCamera));
      } else if (pass === "walkup-close") {
        warmCamera = walkupCameras[1] ?? walkupCameras[0]!;
        applyShotDof(warmDof, warmFocusDist(warmCamera));
      } else if (pass === "homerun") {
        warmCamera = hrCamera;
        applyShotDof(warmDof, warmFocusDist(hrCamera));
      } else if (pass === "contact") {
        warmCamera = null;
        applyShotDof(warmingWalkup, 3);
      } else {
        warmCamera = null;
        applyShotDof(false, 0);
      }
      if (clearWarmTrail) ballTrail?.clear();
    }, [0, 1, "walkup", "walkup-close", "homerun"]).catch(() => undefined).finally(() => {
      warmingField = false;
      warmingOverlays = false;
      warmPose = null;
      warmingWalkup = false;
      warmCamera = null;
      restoreOverlays();
      applyShotDof(false, 0);
    });
  }
  const fx = createFxParticlePass({
    burst: (kind: string, position: any, o: any) => {
      try {
        // Juice events mapped onto the pack fire the registered preset (its own counts); the rest use the game effects.
        if (isDiamondVfxKind(kind)) {
          burstVfx(kind, position as Vec3);
          return;
        }
        fxCtl.spawn(FX_KIND[kind] ?? "hit-spark", position, { radius: Math.max(0.2, (o?.count ?? 10) / 24), color: o?.color, intensity: 1 });
      } catch {
        /* fx best-effort */
      }
    }
  } as any);
  // The crack and home-run juice effects follow the current park's look variant (re-applied by setPark).
  function crackFx(id: ParkId): Record<string, unknown> {
    return gu47Fx ? { kind: juiceFxKind("crack", id) } : { kind: "spark", count: 14, color: "#ffd76a", speed: 4 };
  }
  function homerFx(): Record<string, unknown> | undefined {
    return gu47Fx ? undefined : { kind: "ring", count: 26, color: "#ffb03a", speed: 6.5 };
  }
  const JUICE_EVENTS: Record<string, any> = {
    // GU47: the crack is the signature splinter flash; the home-run celebration is fired at the ball (fireHrBurst).
    crack: { fx: crackFx(bootPark), cue: "crack", shake: 0.35, punch: { fovDeg: 2.4, ms: 200 }, rumble: { ms: 50, strong: 0.5, weak: 0.8 } },
    homer: { fx: homerFx(), cue: "homer", hitStop: 0.09, shake: 0.55, punch: { fovDeg: 3.6, dolly: -0.5, ms: 320 }, flash: { color: "#ffb03a", peak: 0.22, ms: 180 } },
    strikeout: { cue: "strikeout", flash: { color: "#ff5252", peak: 0.12, ms: 130 } },
    pop: { cue: "pop", punch: { fovDeg: 1.2, ms: 140 } },
    foul: { cue: "foul", flash: { color: "#ff9f47", peak: 0.1, ms: 110 } },
    pitch: { cue: "pitch" },
    swing: { cue: "swing", punch: { fovDeg: 0.8, ms: 100 } },
    walkoff: { cue: "homerBig", shake: 0.5, punch: { fovDeg: 3.2, ms: 380 }, flash: { color: "#ffd76a", peak: 0.24, ms: 260 } },
    win: { cue: "win", shake: 0.4, flash: { color: "#5be37d", peak: 0.2, ms: 220 } },
    lose: { cue: "lose", flash: { color: "#ff5252", peak: 0.16, ms: 200 } },
    flair: { fx: { kind: "burst", count: 18, color: "#35d6ff", speed: 3 }, cue: "quad" }
  };
  const juice = createJuice({
    events: JUICE_EVENTS as any,
    camera: (app as any).camera,
    session: {
      reducedMotion,
      reducedFlash,
      hitStop: (s: number) => impactRig.trigger({ freezeSeconds: s, trauma: 0.45, fovKickDeg: 2.2 }),
      slowMo: () => {}
    } as any,
    fx,
    overlay: createOverlayDriver({ domElement: fxLayer }),
    tweens: createTweenEngine(),
    rumble: createRumbleDriver(),
    sound: { cue }
  } as any);
  const juiceFire = (ev: string, at?: Record<string, unknown>) => {
    try {
      (juice as any).fire(ev, at);
    } catch {
      /* juice best-effort */
    }
  };

  /**
   * GU47 DIA-C1 / DIA-P2: broadcast sequences between plays (art/cameraDirector.ts) with letterbox bars for the home run
   * and depth of field in the walk-up and home-run shots (High tier). Any key or tap skips a shot; the game reads the same
   * input as before. Never on `?look=original`.
   */
  const director = new CameraDirector(reducedMotion);
  const playShot = (shot: Shot): void => {
    if (sceneCtx.variant === "gu47") director.play(shot, performance.now() / 1000);
  };
  const cineBars = document.createElement("div");
  cineBars.id = "diamond-cine-bars";
  cineBars.setAttribute("aria-hidden", "true");
  cineBars.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:25;";
  const barTop = document.createElement("div");
  const barBottom = document.createElement("div");
  for (const [bar, edge] of [[barTop, "top"], [barBottom, "bottom"]] as const) {
    bar.style.cssText = `position:absolute;left:0;right:0;${edge}:0;height:0;background:#000;`;
    cineBars.appendChild(bar);
  }
  document.body.appendChild(cineBars);
  let barsShown = -1;
  function applyCineBars(amount: number): void {
    const v = Math.round(amount * 100) / 100;
    if (v === barsShown) return;
    barsShown = v;
    const h = `${(v * 11).toFixed(2)}vh`;
    barTop.style.height = h;
    barBottom.style.height = h;
  }
  let shotDofOn = false;
  let shotDofFocus = 0;
  function applyShotDof(on: boolean, focus: number): void {
    const want = on && sceneCtx.tier === "high" && sceneCtx.variant === "gu47";
    try {
      if (want && (!shotDofOn || Math.abs(focus - shotDofFocus) > 0.25)) {
        (app as any).post?.setEffect?.("depth-of-field", { focusDistance: focus });
        shotDofFocus = focus;
      }
      if (want !== shotDofOn) (app as any).post?.setEffectEnabled?.("depth-of-field", want);
    } catch {
      /* post is presentation only */
    }
    shotDofOn = want;
  }
  const skipShot = (): void => {
    if (director.active) director.skip();
  };
  window.addEventListener("keydown", (e) => {
    if (e.code === "Space" || e.code === "Enter" || e.code === "Escape") skipShot();
  });
  window.addEventListener("pointerdown", skipShot);

  let touchControls: { update?: () => void; evidence?: () => object } | null = null;

  /* ---------- Game state ---------- */
  interface GameState {
    mode: ModeId;
    pendingMode: ModeId;
    phase: Phase;
    park: ParkId;
    diff: DiffId;
    playerClub: string;
    cpuClub: string;
    autopilot: boolean;
    inning: number;
    inningsTotal: number;
    half: "top" | "bottom";
    outs: number;
    balls: number;
    strikes: number;
    bases: [boolean, boolean, boolean];
    score: { player: number; cpu: number };
    linescore: { player: number[]; cpu: number[] };
    pitchNo: number;
    pitch: LivePitch | null;
    batted: BattedBall | null;
    phaseT: number;
    pci: [number, number];
    aim: [number, number];
    selPitch: PitchId;
    meterNeedle: number;
    meterDir: number;
    charging: boolean;
    batterStepTimer: number;
    batterAimX: number;
    batterAimZ: number;
    fielderThrowTimer: number;
    activeThrowerId: string;
    lastTimingErr: number | null;
    lastGrade: string;
    lastEV: number;
    lastLA: number;
    lastDistFt: number;
    lastBallPos: Vec3;
    derby: { outs: number; hrs: number; longest: number; totalFt: number; done: boolean };
    bullpen: { round: number; correct: number; streak: number; bestStreak: number; guess: PitchId | null; queue: PitchId[]; done: boolean };
    studio: { color: string; bat: string; flair: string; swings: number };
    classic: BracketState | null;
    catchPrompt: { fielder: string; pos: Vec3 } | null;
    runnersAnim: { node: number; from: Vec3; to: Vec3; t: number }[];
    runnerBase: number[];
    batterRunning: boolean;
    pushUsed: boolean;
    pendingOutSlot: number;
    windowFlash: number;
    gameNo: number;
    bannerT: number;
    msgT: number;
    cam: { mode: CamMode; eye: Vec3; target: Vec3; fov: number; orbit: number };
    seed: number;
    rng: () => number;
    over: boolean;
    result: string;
    lastBatColor: string;
    lastFieldColor: string;
    /** Fielder holding a caught fly ball during the runners beat. */
    caughtBy: string | null;
    hits: { player: number; cpu: number };
    longestFt: number;
    /** WORLD_TEAMS index of the current World Classic opponent (HUD names, C20). */
    classicOpp: number;
  }

  const G: GameState = {
    mode: "quick",
    pendingMode: "quick",
    phase: "menu",
    park: bootPark,
    diff: "pro",
    playerClub: "seals",
    cpuClub: "liners",
    // `?autoplay=1` (aliases `?autopilot=1`, `?demo=1`): the CPU plays the player's side hands-free (src/autoplay.ts).
    autopilot: autoplayRequested(window.location.search),
    inning: 1,
    inningsTotal: 3,
    half: "top",
    outs: 0,
    balls: 0,
    strikes: 0,
    bases: [false, false, false],
    score: { player: 0, cpu: 0 },
    linescore: { player: [], cpu: [] },
    pitchNo: 0,
    pitch: null,
    batted: null,
    phaseT: 0,
    pci: [0, 0],
    aim: [0, 0],
    selPitch: "fourseam",
    meterNeedle: 0,
    meterDir: 1,
    charging: false,
    batterStepTimer: 0,
    batterAimX: 0,
    batterAimZ: 0,
    fielderThrowTimer: 0,
    activeThrowerId: "",
    lastTimingErr: null,
    lastGrade: "",
    lastEV: 0,
    lastLA: 0,
    lastDistFt: 0,
    lastBallPos: [0, -60, 0],
    derby: { outs: 0, hrs: 0, longest: 0, totalFt: 0, done: false },
    bullpen: { round: 0, correct: 0, streak: 0, bestStreak: 0, guess: null, queue: [], done: false },
    studio: { color: "#ffb03a", bat: "ash", flair: "fireworks", swings: 0 },
    classic: null,
    catchPrompt: null,
    runnersAnim: [],
    runnerBase: [-1, -1, -1],
    batterRunning: false,
    pushUsed: false,
    pendingOutSlot: -1,
    windowFlash: 0,
    gameNo: 0,
    bannerT: 0,
    msgT: 0,
    cam: { mode: "menuOrbit", eye: [0, 26, 42], target: [0, 1, -14], fov: 42, orbit: 0 },
    seed: 0xd1a03d,
    rng: makeRng(0xd1a03d),
    over: false,
    result: "",
    lastBatColor: "",
    lastFieldColor: "",
    caughtBy: null,
    hits: { player: 0, cpu: 0 },
    longestFt: 0,
    classicOpp: -1
  };

  const park = (): ParkSpec => PARKS[G.park];
  /** Display abbreviation of a side: in the World Classic the national squads, otherwise the clubs (C20). */
  function clubAbbr(side: "player" | "cpu"): string {
    if (G.mode === "classic" && G.classic) {
      if (side === "player") return WORLD_TEAMS[G.classic.player]?.abbr ?? "AUR";
      if (G.classicOpp >= 0) return WORLD_TEAMS[G.classicOpp]?.abbr ?? clubById(G.cpuClub).abbr;
    }
    return clubById(side === "player" ? G.playerClub : G.cpuClub).abbr;
  }
  const battingIsPlayer = (): boolean => G.half === "top";
  const battingClub = (): ClubSpec => (battingIsPlayer() ? clubById(G.playerClub) : clubById(G.cpuClub));
  const fieldingClub = (): ClubSpec => (battingIsPlayer() ? clubById(G.cpuClub) : clubById(G.playerClub));
  const battingTeamKey = (): "player" | "cpu" => (battingIsPlayer() ? "player" : "cpu");
  const playerPitchingTurn = (): boolean => (G.mode === "quick" || G.mode === "classic") && G.half === "bottom";

  /* ---------- Event ticker + banners ---------- */
  function tick(label: string, severity: "info" | "success" | "warning" = "info", value?: number): void {
    const rec = eventLog.push({ type: "game", label, severity, value, time: performance.now() / 1000, frame: framesRendered });
    const t = el.ticker;
    if (t) {
      const item = document.createElement("div");
      item.className = `tick${severity === "success" ? " tick-success" : severity === "warning" ? " tick-warn" : ""}`;
      item.textContent = rec.label;
      t.prepend(item);
      const maxTicks = window.innerWidth <= 760 ? 2 : 4;
      while (t.children.length > maxTicks) t.lastElementChild?.remove();
      requestAnimationFrame(() => item.classList.add("show"));
    }
  }

  /** Polite screen-reader announcement of at-bat results (C19); banners carry every at-bat result. */
  function announce(text: string): void {
    if (el.srResult) el.srResult.textContent = text;
  }

  /** Early/late bar and ms readout after a player's swing (C22). */
  function showTiming(timingErr: number | null): void {
    if (!el.timing) return;
    if (timingErr === null) {
      el.timing.style.display = "none";
      if (el.timingMs) el.timingMs.textContent = "";
      return;
    }
    el.timing.style.display = "";
    const ms = Math.round(timingErr * 1000);
    if (el.timingNeedle) el.timingNeedle.style.left = `${50 + clamp(timingErr / 0.155, -1, 1) * 50}%`;
    if (el.timingMs) el.timingMs.textContent = Math.abs(ms) <= 15 ? `ON TIME (${ms >= 0 ? "+" : ""}${ms} MS)` : `${ms < 0 ? "EARLY" : "LATE"} ${Math.abs(ms)} MS`;
  }

  function showBanner(text: string, dur = 1.8): void {
    announce(text);
    if (el.banner) {
      el.banner.textContent = text;
      el.banner.classList.add("show");
    }
    G.bannerT = dur;
  }

  function showMsg(big: string, small: string, dur = 2.2): void {
    if (el.msgBig) el.msgBig.textContent = big;
    if (el.msgSmall) el.msgSmall.textContent = small;
    el.msg?.classList.add("show");
    G.msgT = dur;
  }

  let contactHideAt = 0;
  let lastCross: [number, number] | null = null;
  let lastCrossUntil = 0;
  let pitchChipHideAt = 0;
  let flairOnUntil = 0;
  let confettiUntil = 0;
  let hrBurstUntil = 0;

  function showContact(
    grade: string,
    data: string,
    dur = 1.4,
    metrics?: { evMph: number; launchDeg: number; distFt: number }
  ): void {
    if (el.contactGrade) {
      el.contactGrade.textContent = grade;
      el.contactGrade.className = `grade ${grade.toLowerCase().replace(/\s.*/, "")}`;
    }
    if (el.contactData) el.contactData.textContent = data;
    if (el.ctEv) el.ctEv.textContent = metrics ? metrics.evMph.toFixed(1) : "—";
    if (el.ctLa) el.ctLa.textContent = metrics ? `${metrics.launchDeg >= 0 ? "+" : ""}${metrics.launchDeg.toFixed(0)}°` : "—";
    if (el.ctDist) el.ctDist.textContent = metrics ? String(metrics.distFt) : "—";
    el.contact?.classList.toggle("has-metrics", Boolean(metrics));
    el.contact?.classList.add("show");
    contactHideAt = performance.now() / 1000 + dur;
  }

  function showPitchChip(text: string, cls = "", dur = 1.7): void {
    const c = el.pitchChip;
    if (!c) return;
    c.textContent = text;
    c.className = `chip show ${cls}`.trim();
    pitchChipHideAt = performance.now() / 1000 + dur;
  }

  /* ---------- Linescore ---------- */
  let linescoreCache = "";
  function renderLinescore(): void {
    const table = el.linescore;
    if (!table) return;
    const cols = Math.max(3, G.inningsTotal, G.inning);
    const head = `<tr><th></th>${Array.from({ length: cols }, (_, i) => `<th>${i + 1}</th>`).join("")}<th>R</th></tr>`;
    const rowFor = (key: "player" | "cpu") => {
      const batting = battingTeamKey() === key && !G.over ? " class=\"batting\"" : "";
      const cells = Array.from({ length: cols }, (_, i) => {
        const v = G.linescore[key][i];
        // Unplayed innings stay blank in broadcast convention; a spent
        // scoreless inning is a stored 0 and still reads as 0.
        return `<td${i === G.inning - 1 && batting ? " class=\"cur\"" : ""}>${v ?? "–"}</td>`;
      }).join("");
      return `<tr${batting}><td class="tname">${clubAbbr(key)}</td>${cells}<td class="runs">${G.score[key]}</td></tr>`;
    };
    const html = head + rowFor("player") + rowFor("cpu");
    if (html !== linescoreCache) {
      linescoreCache = html;
      table.innerHTML = html;
    }
  }

  /* ---------- Game flow ---------- */
  function resetCount(): void {
    G.balls = 0;
    G.strikes = 0;
  }

  function resetField(): void {
    G.bases = [false, false, false];
    G.runnerBase = [-1, -1, -1];
    G.batted = null;
    G.pitch = null;
    G.catchPrompt = null;
    G.batterRunning = false;
    G.pushUsed = false;
    G.pendingOutSlot = -1;
    G.runnersAnim = [];
    resetCount();
  }

  function resetMatch(mode: ModeId): void {
    G.gameNo += 1;
    G.rng = makeRng((G.seed + G.gameNo * 7919) >>> 0);
    G.inning = 1;
    G.half = "top";
    G.inningsTotal = mode === "classic" ? 1 : 3;
    G.outs = 0;
    G.score = { player: 0, cpu: 0 };
    G.linescore = { player: [], cpu: [] };
    G.pitchNo = 0;
    G.derby = { outs: 0, hrs: 0, longest: 0, totalFt: 0, done: false };
    G.bullpen = { round: 0, correct: 0, streak: 0, bestStreak: 0, guess: null, queue: [], done: false };
    G.studio.swings = 0;
    G.hits = { player: 0, cpu: 0 };
    G.longestFt = 0;
    G.over = false;
    G.result = "";
    resetField();
    if (mode === "bullpen") {
      const pool: PitchId[] = ["fourseam", "curve", "slider", "changeup"];
      const q = Array.from({ length: 12 }, (_, i) => pool[i % 4]!);
      for (let i = q.length - 1; i > 0; i--) {
        const j = Math.floor(G.rng() * (i + 1));
        [q[i], q[j]] = [q[j]!, q[i]!];
      }
      G.bullpen.queue = q;
    }
  }

  const WORLD_RATINGS = WORLD_TEAMS.map((t) => t.rating);

  function startClassicBracket(): void {
    G.classic = createBracket(WORLD_TEAMS.length, makeRng(0xc1a551 + G.gameNo * 131));
  }

  /** Resolve the player's classic game result + advance (or end) the bracket. */
  function advanceClassicRound(playerWon: boolean, playerScore: number, cpuScore: number): void {
    if (G.classic) advanceBracket(G.classic, playerWon, playerScore, cpuScore, WORLD_RATINGS, G.rng);
  }

  function renderBracket(): void {
    const panel = el.bracketPanel;
    const b = G.classic;
    if (!panel) return;
    if (!b || G.pendingMode !== "classic") {
      panel.classList.remove("show");
      return;
    }
    const cols = b.rounds
      .map((round, r) => {
        const gamesHtml = round
          .map((g) => {
            const ta = WORLD_TEAMS[g.a]!;
            const tb = WORLD_TEAMS[g.b]!;
            const score = g.played ? ` ${g.scoreA}·${g.scoreB}` : "";
            const wAbbr = g.played ? WORLD_TEAMS[g.winner]!.abbr : "";
            const cls = `bp-game${g.me ? " me" : ""}`;
            return `<div class="${cls}">${g.played ? `<span class="w">${wAbbr}</span> ` : ""}${ta.abbr} v ${tb.abbr}${score}</div>`;
          })
          .join("");
        return `<div class="bp-round"><div class="r-name">${CLASSIC_ROUND_NAMES[r] ?? `R${r}`}</div>${gamesHtml}</div>`;
      })
      .join("");
    const status =
      b.champion !== null && b.champion !== undefined && b.champion >= 0
        ? `<div class="bp-round"><div class="r-name">CHAMPION</div><div class="bp-game me"><span class="w">${WORLD_TEAMS[b.champion]!.abbr}</span> ${WORLD_TEAMS[b.champion]!.name}</div></div>`
        : "";
    panel.innerHTML = `<div class="bp-rounds">${cols}${status}</div>`;
    panel.classList.add("show");
  }

  /* ---------- Mode + menu plumbing ---------- */
  const MODE_TAGS: Record<ModeId, string> = {
    quick: "QUICK PLAY",
    derby: "DERBY LAB",
    bullpen: "BULLPEN LAB",
    classic: "WORLD CLASSIC",
    studio: "PLAYER STUDIO"
  };

  function setModeTag(): void {
    if (el.mode) el.mode.textContent = MODE_TAGS[G.mode];
  }

  function startMode(mode: ModeId): void {
    // World Classic continuity: if a bracket is mid-run and the player is
    // still alive, the next game picks up the pending fixture.
    // C2: an explicit flag set by advanceBracket when the player wins a round (the old check read the result text and never matched).
    const resumeClassic = mode === "classic" && shouldResumeClassic(G.classic);
    G.mode = mode;
    G.pendingMode = mode;
    if (mode === "classic" && !resumeClassic) startClassicBracket();
    resetMatch(mode);
    setModeTag();
    if (mode === "classic") {
      const b = G.classic;
      const fixture = b ? currentFixture(b) : null;
      const oppIdx = fixture ? fixture.opponent : 1;
      const opp = WORLD_TEAMS[oppIdx]!;
      G.classicOpp = oppIdx;
      // The CPU still needs a club for its pitch repertoire and colours; the HUD names the national squad (clubAbbr).
      const others = CLUBS.filter((c) => c.id !== G.playerClub);
      G.cpuClub = others[Math.floor(G.rng() * others.length)]!.id;
      showMsg("WORLD CLASSIC", `${CLASSIC_ROUND_NAMES[b?.round ?? 0]} — AUR vs ${opp.abbr}`, 2.6);
      tick(`world classic — ${(CLASSIC_ROUND_NAMES[b?.round ?? 0] ?? "").toLowerCase()} vs ${opp.name}`, "info");
      renderBracket();
    } else if (mode === "derby") {
      showMsg("DERBY LAB", `${park().name} — 10 OUTS`, 2.4);
      tick("derby lab — chase the fence", "info");
    } else if (mode === "bullpen") {
      showMsg("BULLPEN LAB", "READ 12 PITCHES — CALL 1-4", 2.6);
      tick("bullpen lab — pitch recognition", "info");
    } else if (mode === "studio") {
      showMsg("PLAYER STUDIO", "FREE SWINGS — SHOW THE LOOK", 2.4);
      tick(`studio session — flair: ${G.studio.flair}`, "info");
    } else {
      const others = CLUBS.filter((c) => c.id !== G.playerClub);
      G.cpuClub = others[Math.floor(G.rng() * others.length)]!.id;
      showMsg("PLAY BALL", `${clubById(G.playerClub).abbr} vs ${clubById(G.cpuClub).abbr} — ${park().name}`, 2.4);
      tick(`quick play — ${clubById(G.playerClub).name} vs ${clubById(G.cpuClub).name}`, "info");
    }
    applyUniforms();
    el.menu?.classList.add("hidden");
    el.hud?.classList.add("on");
    el.goCard?.classList.remove("show");
    setPhase("between");
    // GU47 DIA-C1: the park intro rail opens every match (it ends when the first pitch is under way).
    playShot(introShot(park()));
    cue("uiConfirm");
    cue("crowd");
    if (mode === "studio") fireFlair();
  }

  function openMenu(): void {
    el.menu?.classList.remove("hidden");
    // Open at the top so the results card (shown first after a game) is in view.
    if (el.menu) el.menu.scrollTop = 0;
    el.hud?.classList.remove("on");
    renderBracket();
  }

  function closeMenu(): void {
    el.menu?.classList.add("hidden");
    if (!G.over) el.hud?.classList.add("on");
  }

  function endGame(playerWon: boolean | null, reason: string): void {
    G.over = true;
    G.result = reason;
    setPhase("gameover");
    const isDerby = G.mode === "derby";
    const isBullpen = G.mode === "bullpen";
    if (el.goTitle) {
      el.goTitle.textContent = isDerby ? "DERBY COMPLETE" : isBullpen ? "BULLPEN COMPLETE" : G.mode === "studio" ? "SESSION WRAP" : G.mode === "classic" && playerWon === null ? "BRACKET UPDATE" : playerWon === null ? "FINAL" : playerWon ? "YOU WIN" : "FINAL — DEFEAT";
    }
    if (el.goLine) {
      if (isDerby) {
        el.goLine.textContent = `${G.derby.hrs} HR · LONGEST ${G.derby.longest} FT · ${G.derby.totalFt} FT TOTAL — ${park().name}`;
      } else if (isBullpen) {
        el.goLine.textContent = `${G.bullpen.correct}/12 READS · BEST STREAK ${G.bullpen.bestStreak} — ${park().name}`;
      } else if (G.mode === "studio") {
        el.goLine.textContent = `${G.studio.swings} swings logged — look: ${G.studio.color} / ${G.studio.bat} / ${G.studio.flair}`;
      } else if (G.mode === "classic") {
        const b = G.classic;
        el.goLine.textContent =
          b?.champion === b?.player ? `CHAMPIONS — ${reason}. The Classic is yours.` : b?.champion !== null && b?.champion !== undefined ? `${reason} — ${WORLD_TEAMS[b.champion]?.name ?? "the field"} takes the crown` : `${reason}`;
      } else {
        el.goLine.textContent = `${clubById(G.playerClub).name} ${G.score.player} — ${G.score.cpu} ${clubById(G.cpuClub).name} · ${reason}`;
      }
    }
    renderBoxScore();
    renderBests();
    el.goCard?.classList.add("show");
    renderBracket();
    openMenu();
    if (playerWon === true) {
      cue("win");
      juiceFire("win", {});
      fireConfetti();
    } else if (playerWon === false) {
      cue("lose");
      juiceFire("lose", {});
    }
    tick(reason, playerWon === true ? "success" : playerWon === false ? "warning" : "info");
  }

  /** Results card box score: runs per inning, R and H, and the longest drive (C22). */
  function renderBoxScore(): void {
    const box = el.goBox;
    if (!box) return;
    if (G.mode !== "quick" && G.mode !== "classic") {
      box.innerHTML = "";
      return;
    }
    const cols = Math.max(G.inningsTotal, G.inning);
    const head = `<tr><th></th>${Array.from({ length: cols }, (_, i) => `<th>${i + 1}</th>`).join("")}<th>R</th><th>H</th></tr>`;
    const row = (k: "player" | "cpu") => `<tr><td class="tname">${clubAbbr(k)}</td>${Array.from({ length: cols }, (_, i) => `<td>${G.linescore[k][i] ?? "–"}</td>`).join("")}<td>${G.score[k]}</td><td>${G.hits[k]}</td></tr>`;
    box.innerHTML = `${head}${row("player")}${row("cpu")}<tr><td class="tname" colspan="${cols + 3}">LONGEST DRIVE ${G.longestFt > 0 ? `${G.longestFt} FT` : "—"}</td></tr>`;
  }

  /** Derby, Bullpen and World Classic bests kept in localStorage (C22). */
  const BESTS_KEY = "aura-diamond-3d.bests";
  function readBests(): { derbyHr: number; derbyLongest: number; bullpen: number; classicRound: number } {
    try {
      return { derbyHr: 0, derbyLongest: 0, bullpen: 0, classicRound: 0, ...JSON.parse(localStorage.getItem(BESTS_KEY) ?? "{}") };
    } catch {
      return { derbyHr: 0, derbyLongest: 0, bullpen: 0, classicRound: 0 };
    }
  }
  function renderBests(): void {
    const best = readBests();
    if (G.mode === "derby") {
      best.derbyHr = Math.max(best.derbyHr, G.derby.hrs);
      best.derbyLongest = Math.max(best.derbyLongest, G.derby.longest);
    } else if (G.mode === "bullpen") {
      best.bullpen = Math.max(best.bullpen, G.bullpen.correct);
    } else if (G.mode === "classic" && G.classic) {
      const reached = G.classic.champion === G.classic.player ? CLASSIC_ROUND_NAMES.length : G.classic.round;
      best.classicRound = Math.max(best.classicRound, reached);
    }
    try {
      localStorage.setItem(BESTS_KEY, JSON.stringify(best));
    } catch {
      /* storage unavailable (private mode): bests are session-only */
    }
    if (!el.goBests) return;
    el.goBests.textContent =
      G.mode === "derby" ? `BEST: ${best.derbyHr} HR · LONGEST ${best.derbyLongest} FT`
      : G.mode === "bullpen" ? `BEST: ${best.bullpen}/12 READS`
      : G.mode === "classic" ? `BEST RUN: ${best.classicRound >= CLASSIC_ROUND_NAMES.length ? "CHAMPIONS" : CLASSIC_ROUND_NAMES[best.classicRound] ?? "ROUND OF 32"}`
      : "";
  }

  /* ---------- Park switching ---------- */
  function setPark(id: ParkId): void {
    if (!PARKS[id] || G.park === id) return;
    G.park = id;
    try {
      // GU47 phase 2: the park's own look variant (Lunar Park in its 4.6.2 look), then the effects that follow it.
      sceneCtx = { ...sceneCtx, variant: parkLookVariant(id, bootSearch), portrait: isPortrait() };
      gu47Fx = sceneCtx.variant === "gu47";
      JUICE_EVENTS.crack.fx = crackFx(id);
      JUICE_EVENTS.homer.fx = homerFx();
      if (sceneCtx.variant !== "gu47") applyShotDof(false, 0);
      app.setScene(buildParkScene(PARKS[id], sceneCtx));
      diamondV64 = new DiamondV64Runtime(PARKS[id]);
      // A new park brings new Idol set pieces: hold the sim (appReady false keeps actors and camera posed) until they load
      // and their programs are warm.
      if (appReady) {
        appReady = false;
        void Promise.resolve((app as any).ready?.())
          .then(async () => {
            mountDirt();
            warmResult = await warmPrograms(app as any, { environmentTimeoutMs: 4500, textureTimeoutMs: 5500, maxFrames: 8 });
            await warmContactVariants();
          })
          .finally(() => { appReady = true; });
      }
      applyParkLook(id);
      registerParkVfx(id);
      bindHandles();
      restartBallTrail();
      G.lastBatColor = "";
      G.lastFieldColor = "";
      applyUniforms();
      // Scene rebuilds recreate the actors — re-socket the bat to the new rig (retried until the new rig has loaded).
      batSocket.retries = 0;
      attachBatSocket();
      tick(`ballpark — ${PARKS[id].name.toLowerCase()}`, "info");
      showBanner(PARKS[id].name, 1.8);
      if (G.phase !== "menu") playShot(introShot(PARKS[id]));
    } catch (err) {
      console.warn("[diamond] park rebuild failed", err);
    }
    document.querySelectorAll<HTMLButtonElement>("[data-park]").forEach((b) => b.classList.toggle("active", b.dataset.park === id));
    document.querySelectorAll<HTMLButtonElement>("#menu-parks .pill").forEach((b) => b.classList.toggle("active", (b as HTMLElement).dataset.parkId === id));
  }

  /* ---------- Uniforms / studio ---------- */
  const uniformCache = new Map<string, unknown>();
  function uniformMaterial(color: string, isCap = true, isHardHelmet = false): any {
    const key = `${color}:${isCap ? (isHardHelmet ? "helmet" : "cap") : "belt"}:${sceneCtx.variant}`;
    let m = uniformCache.get(key);
    if (!m) {
      m =
        sceneCtx.variant === "gu47"
          ? isCap
            ? isHardHelmet
              ? material.clearcoatPaint({ color, roughness: CAP_ROUGHNESS, clearcoat: 1, clearcoatRoughness: 0.06 })
              : material.fabric({ color, roughness: 0.60, clearcoat: 0, envMapIntensity: 0.10, sheen: 0.58, sheenRoughness: 0.5 })
            : material.physical({ color, roughness: 0.56, clearcoat: 0, envMapIntensity: 0.12 })
          : material.pbr({ color, roughness: isCap && !isHardHelmet ? 0.60 : CAP_ROUGHNESS });
      uniformCache.set(key, m);
    }
    return m;
  }

  function accentFabricMaterial(color: string): any {
    const key = `${color}:accent`;
    let m = uniformCache.get(key);
    if (!m) {
      m = material.fabric({ color, roughness: 0.60, clearcoat: 0, envMapIntensity: 0.10, sheen: 0.6, sheenRoughness: 0.48 });
      uniformCache.set(key, m);
    }
    return m;
  }

  function studioBatMaterial(batId: string): any {
    const key = `bat:${batId}`;
    let m = uniformCache.get(key);
    if (!m) {
      const batSpec = STUDIO_BATS.find((b) => b.id === batId) ?? STUDIO_BATS[0]!;
      m =
        batSpec.emissive > 0.3
          ? material.emissive({ color: batSpec.color, emissive: batSpec.color, emissiveIntensity: batSpec.emissive, practical: true })
          : material.physical({
              color: batSpec.color,
              roughness: batSpec.id === "blackout" ? 0.28 : 0.22,
              metallic: batSpec.id === "gilded" ? 0.65 : 0.04,
              clearcoat: 0.92,
              clearcoatRoughness: 0.08,
              ...(batSpec.emissive > 0 ? { emissive: batSpec.color, emissiveIntensity: batSpec.emissive } : {})
            });
      uniformCache.set(key, m);
    }
    return m;
  }

  function applyUniforms(): void {
    const batterColor = G.mode === "studio" ? G.studio.color : battingClub().color;
    const fieldColor = fieldingClub().color;
    const fieldAccent = accentFabricMaterial(fieldColor);
    const batterAccent = accentFabricMaterial(batterColor);
    for (const id of ["pitcher", ...FIELDER_IDS]) {
      H[`${id}-cap`]?.setMaterial(uniformMaterial(fieldColor, true, id === "f-c"));
      H[`${id}-belt`]?.setMaterial(uniformMaterial(fieldColor, false));
      for (const suffix of BASEBALL_ACCENT_PART_SUFFIXES) H[`${id}-${suffix}`]?.setMaterial(fieldAccent);
    }
    for (const id of ["batter", "runner-0", "runner-1", "runner-2", "coach-1b", "coach-3b"]) {
      H[`${id}-cap`]?.setMaterial(uniformMaterial(batterColor, true, id === "batter" || id.startsWith("runner-")));
      H[`${id}-belt`]?.setMaterial(uniformMaterial(batterColor, false));
      for (const suffix of BASEBALL_ACCENT_PART_SUFFIXES) H[`${id}-${suffix}`]?.setMaterial(batterAccent);
    }
    G.lastBatColor = batterColor;
    G.lastFieldColor = fieldColor;
    H.bat?.setMaterial(studioBatMaterial(G.studio.bat));
  }

  /** Keep uniforms honest when the half flips (batter takes fielding colors). */
  function refreshUniformsByHalf(): void {
    const batterColor = G.mode === "studio" ? G.studio.color : battingClub().color;
    const fieldColor = fieldingClub().color;
    if (batterColor !== G.lastBatColor || fieldColor !== G.lastFieldColor) applyUniforms();
  }

  function fireFlair(): void {
    if (G.studio.flair === "none") return;
    H.flairBurst?.setVisible(true);
    flairOnUntil = performance.now() / 1000 + 2.2;
    juiceFire("flair", { position: [-0.8, 1.4, 0.4] });
    if (G.studio.flair === "bass") cue("quad");
  }

  function fireConfetti(): void {
    confettiUntil = performance.now() / 1000 + 5;
    H.confetti?.setVisible(true);
  }
  /**
   * Home-run celebration. GU47 (DIA-V1): the park's own beat from the pack, where the crowd sees it: fireworks over the
   * wall the ball cleared, confetti from the Dome roof, regolith thrown up where the moonshot lands. The 4.6.2 fountain
   * at the plate stays for `?look=original`.
   */
  function fireHrBurst(landPos?: Vec3): void {
    boardHrAt = performance.now() / 1000;
    impactRig.trigger({ freezeSeconds: 0.068, trauma: 0.76, fovKickDeg: 3.4 });
    if (gu47Fx && landPos) {
      const kind = juiceFxKind("homer", G.park);
      const at: Vec3 =
        kind === "diamond-dome-confetti" ? [0, 24, -26]
        : kind === "diamond-regolith-arc" ? [landPos[0], 0.2, landPos[2]]
        : [landPos[0] * 0.8, 16, landPos[2] * 0.8];
      burstVfx(kind, at);
      triggerFlipbookBurst("sparks", [landPos[0] * 0.45, 8.5, landPos[2] * 0.45], 0.48);
      return;
    }
    hrBurstUntil = performance.now() / 1000 + 2.4;
    H.hrBurst?.setVisible(true);
  }

  /* ---------- Pitch construction ---------- */
  function makePitch(type: PitchId, aimX: number, aimY: number, opts: { meatball?: boolean; releaseQ?: number } = {}): LivePitch {
    const spec = PITCHES[type];
    const rng = G.rng;
    const diffMul = opts.meatball ? 0.72 : DIFFS[G.diff].cpuVeloMul;
    const mph = (spec.mph[0] + rng() * (spec.mph[1] - spec.mph[0])) * diffMul;
    const dist = Math.abs(RELEASE_PT[2]);
    const flightSec = dist / mphToMs(mph);
    return {
      type,
      spec,
      t: 0,
      flightSec,
      mph,
      start: [...RELEASE_PT],
      target: [aimX * ZONE_HW, ZONE_CY + aimY * ZONE_HH, 0],
      breakX: opts.meatball ? spec.breakX * 0.3 : spec.breakX * (0.85 + rng() * 0.3) * (battingIsPlayer() ? 1 : -1),
      breakY: opts.meatball ? spec.breakY * 0.3 : spec.breakY * (0.85 + rng() * 0.3),
      releaseQ: opts.releaseQ ?? 1,
      resolved: false,
      swung: false
    };
  }

  /* ---------- CPU pitch selection ---------- */
  function cpuChoosePitch(): void {
    const rep = fieldingClub().rep;
    const rng = G.rng;
    const ahead = G.strikes >= 2 || G.strikes > G.balls;
    let aimX = 0;
    let aimY = 0;
    const meatball = G.mode === "derby" || G.mode === "studio";
    if (meatball) {
      aimX = jitter(rng) * 0.3;
      aimY = jitter(rng) * 0.35;
    } else if (ahead) {
      const corner = Math.floor(rng() * 4);
      aimX = (corner % 2 === 0 ? -1 : 1) * (0.85 + rng() * 0.45);
      aimY = corner < 2 ? -0.95 - rng() * 0.4 : 0.95 + rng() * 0.35;
    } else {
      aimX = jitter(rng) * 0.75;
      aimY = jitter(rng) * 0.6;
      if (G.diff === "rookie" && rng() < 0.3) {
        aimX *= 0.4;
        aimY *= 0.4;
      }
    }
    const weights = rep.map((_, i) => Math.pow(0.62, i));
    let pick = rep[0]!;
    let roll = rng() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < rep.length; i++) {
      roll -= weights[i]!;
      if (roll <= 0) {
        pick = rep[i]!;
        break;
      }
    }
    if (meatball) pick = "fourseam";
    if (G.mode === "bullpen") {
      pick = G.bullpen.queue[G.bullpen.round % Math.max(1, G.bullpen.queue.length)] ?? "fourseam";
      aimX = jitter(rng) * 0.6;
      aimY = jitter(rng) * 0.55;
    }
    G.pitch = makePitch(pick, aimX, aimY, { meatball });
    G.pitchNo += 1;
    setPhase("windup");
  }

  /* ---------- Contact + batted-ball resolution ---------- */
  function resolveSwing(p: LivePitch, timingErr: number, pciX: number, pciY: number, power: number, isPlayer: boolean): void {
    p.swung = true;
    p.resolved = true;
    const cross = pitchPosAt(p, 1);
    const [bx, by] = zoneCoords(cross);
    const pciScale = isPlayer ? DIFFS[G.diff].pciScale : 1;
    const radius = (power > 0.5 ? 0.85 : 1.0) * pciScale;
    const dist = Math.hypot(pciX - bx, pciY - by);
    const graded = gradeSwing(timingErr, dist, radius);
    const q = graded.q;

    lastCross = [bx, by];
    lastCrossUntil = performance.now() / 1000 + 1.6;
    showTiming(isPlayer ? timingErr : null);
    if (graded.grade === "WHIFF") {
      G.lastGrade = "WHIFF";
      G.lastTimingErr = timingErr;
      showContact("WHIFF", `${p.mph.toFixed(0)} MPH ${p.spec.name}`, 1.0);
      tick("swing and a miss", "warning");
      cue("swing");
      registerStrike();
      return;
    }

    const grade: string = graded.grade;
    G.lastGrade = grade;

    const qualityBonus = grade === "PERFECT" ? 1 : grade === "GOOD" ? 0.78 : 0.55;
    const club = battingClub();
    const evMph = clamp(58 + q * 34 + qualityBonus * 12 + power * 11 + (isPlayer ? club.power * 8 : DIFFS[G.diff].cpuPower * 10) + jitter(G.rng) * 6, 48, 118);
    const vDiff = pciY - by; // pci above ball → top contact → grounder
    let la = clamp(26 + vDiff * -30 + (grade === "PERFECT" ? 6 : 0) + power * 5 + jitter(G.rng) * 7, -4, 54);
    let spray = clamp(timingErr * 340 + jitter(G.rng) * 9, -58, 58);
    if (grade === "EARLY") spray -= 8;
    if (grade === "LATE") spray += 8;
    // The bat decides part of where the ball goes: reflect the pitch about the swinging bat's face at the sweet spot.
    const batAxis = unit3([swingEvidence.batTipWorld[0] - swingEvidence.sweetWorld[0], swingEvidence.batTipWorld[1] - swingEvidence.sweetWorld[1], swingEvidence.batTipWorld[2] - swingEvidence.sweetWorld[2]]);
    const batHit = batContact({ axis: batAxis, sweetVelocity: swingEvidence.sweetVel, ballVelocity: [0, 0, mphToMs(p.mph)] });
    if (batHit) {
      const sprayBat = clamp(batHit.sprayDeg, -58, 58);
      const laBat = clamp(batHit.launchDeg, -4, 54);
      const blendedSpray = boundedBlend(spray, sprayBat, BAT_PHYSICS_WEIGHT, BAT_SPRAY_MAX_DELTA_DEG);
      const blendedLa = boundedBlend(la, laBat, BAT_PHYSICS_WEIGHT, BAT_LAUNCH_MAX_DELTA_DEG);
      swingEvidence.lastContact = {
        normal: batHit.normal.map((v) => Number(v.toFixed(3))) as Vec3,
        sprayDeg: Number(sprayBat.toFixed(1)),
        launchDeg: Number(laBat.toFixed(1)),
        normalBatSpeed: Number(batHit.normalBatSpeed.toFixed(1)),
        blendedSprayDeg: Number(blendedSpray.toFixed(1)),
        blendedLaunchDeg: Number(blendedLa.toFixed(1))
      };
      spray = blendedSpray;
      la = blendedLa;
    } else {
      swingEvidence.lastContact = null;
    }
    let foul = Math.abs(spray) > FOUL_DEG;
    const contactPos: Vec3 = [clamp(pciX, -1.4, 1.4) * 0.28 + cross[0] * 0.4, clamp(cross[1] - timingErr * 1.4, 0.45, 1.9), 0.35 - timingErr * 1.2];

    const ev = mphToMs(evMph);
    const laRad = (la * Math.PI) / 180;
    const sprayRad = (spray * Math.PI) / 180;
    const vel: Vec3 = [ev * Math.cos(laRad) * Math.sin(sprayRad), ev * Math.sin(laRad), -ev * Math.cos(laRad) * Math.cos(sprayRad)];

    const ball = simBattedLanding(contactPos, vel);
    // A ball that clips a foul pole above the wall is fair, a home run (rules.ts stepFlight), even from a spray just past the line.
    if (foul && ball.predicted.hrCrossed) foul = false;
    ball.evMph = evMph;
    ball.launchDeg = la;
    ball.sprayDeg = spray;
    ball.fromCpu = !isPlayer;
    G.lastEV = evMph;
    G.lastLA = la;
    G.lastDistFt = Math.round(mToFt(ball.landDist));
    G.lastTimingErr = timingErr;

    // Assist-catch eligibility: only on the player's fielding turn.
    if (!isPlayerHitBallEligible(ball)) {
      ball.catchable = false;
    }
    if (!isPlayer && ball.catchable) {
      let best = 0;
      let bestD = Infinity;
      FIELDER_IDS.forEach((id, i) => {
        const s = FIELDER_SPOTS[id]!;
        const d = Math.hypot(s[0] - ball.landPos[0], s[2] - ball.landPos[2]);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      });
      ball.catchFielder = best;
    }

    const distFt = Math.round(mToFt(ball.landDist));
    showContact(
      grade,
      `${evMph.toFixed(1)} MPH · ${la.toFixed(0)}° · ${distFt} FT`,
      foul ? 1.15 : 2.1,
      { evMph, launchDeg: la, distFt }
    );
    cue(isPlayer ? "crack" : "contact");
    juiceFire("crack", { position: contactPos });
    diamondV64.sampleCrackAndFlight(
      contactPos,
      [ball.vel[0], ball.vel[1], ball.vel[2]],
      G.cam.eye,
      performance.now() / 1000,
      true
    );
    if (grade === "PERFECT" || evMph >= 100) {
      impactRig.trigger({ freezeSeconds: 0.048, trauma: 0.62, fovKickDeg: 2.8 });
      triggerFlipbookBurst("sparks", contactPos, 0.28);
    } else if (grade === "GOOD" || evMph >= 88) {
      impactRig.trigger({ freezeSeconds: 0.028, trauma: 0.34, fovKickDeg: 1.4 });
      triggerFlipbookBurst("sparks", contactPos, 0.22);
    }
    triggerFlipbookBurst("dust", [-0.72 + G.batterAimX, 0.14, 0.34 + G.batterAimZ], 0.34);

    G.batted = ball;
    G.batterRunning = true; // sprint to first during the flight
    if (foul) {
      ball.outcome = "foul";
      ball.resolveAt = Math.min(ball.hangT, 1.4);
    } else {
      ball.plannedOutcome = rollOutcome(ball);
      if (ball.plannedOutcome === "flyout") ball.catchFielder = nearestFielder(ball.landPos);
    }
    setPhase("batted");
    tick(`${isPlayer ? "you" : club.abbr} put it in play — ${evMph.toFixed(0)} mph`, "info");
  }

  /** Index into FIELDER_IDS of the fielder (not the catcher) closest to a landing spot. */
  function nearestFielder(at: Vec3): number {
    let best = 6;
    let bestD = Infinity;
    FIELDER_IDS.forEach((id, i) => {
      if (id === "f-c") return;
      const sp = FIELDER_SPOTS[id]!;
      const d = Math.hypot(sp[0] - at[0], sp[2] - at[2]);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  }

  /** Catch-assist eligibility: CPU hit, fair, catchable hang time, in play. */
  function isPlayerHitBallEligible(ball: BattedBall): boolean {
    if (!ball.fromCpu) return false;
    if (Math.abs(ball.landTheta) > FOUL_DEG || ball.predicted.hrCrossed || ball.predicted.wallHit) {
      ball.catchable = false;
      return true;
    }
    const fair = Math.abs(ball.landTheta) <= FOUL_DEG;
    const inPlay = fair && ball.landDist < fenceRadius(park(), ball.landTheta) - 2;
    ball.catchable = inPlay && ball.hangT > 1.3 && ball.landDist > 20;
    return true;
  }

  /**
   * Predict a batted ball's landing with the fixed-step integrator, and return the live ball. The live flight starts with its
   * fence flags false (C4): it replays the same 1/120 s steps in stepBatted and sets crossedFence / hrCrossed / wallHit itself
   * when it reaches the wall, so a ball predicted to hit the wall bounces off it on screen instead of passing through.
   */
  function simBattedLanding(pos0: Vec3, vel0: Vec3): BattedBall {
    const pr = predictLanding(pos0, vel0, park());
    return {
      pos: [...pos0],
      vel: [...vel0],
      evMph: 0,
      launchDeg: 0,
      sprayDeg: 0,
      hangT: pr.hangT,
      landPos: pr.landPos,
      landDist: pr.landDist,
      landTheta: pr.landTheta,
      maxY: pr.maxY,
      crossedFence: false,
      hrCrossed: false,
      wallHit: false,
      predicted: { crossedFence: pr.crossedFence, hrCrossed: pr.hrCrossed, wallHit: pr.wallHit },
      plannedOutcome: null,
      outcome: null,
      dead: false,
      age: 0,
      resolveAt: pr.hangT,
      fromCpu: false,
      catchable: false,
      catchFielder: -1,
      catchProb: 0,
      windowHit: false
    };
  }

  /** Roll the outcome from the landing prediction (called at contact, so a fielder can be sent to a catch in time). */
  function rollOutcome(ball: BattedBall): string {
    const p = park();
    const theta = ball.landTheta;
    // Checked before the foul line: a ball off a foul pole is a home run wherever its rebound lands.
    if (ball.predicted.hrCrossed) return "homerun";
    if (Math.abs(theta) > FOUL_DEG) return "foul";
    if ((ball.landDist >= fenceRadius(p, theta) - 1 && ball.maxY > p.wallH && ball.hangT > 2.0)) return "homerun";
    if (ball.predicted.wallHit || ball.landDist >= fenceRadius(p, theta) - 3) return "double";
    if (ball.landDist < 26 || ball.launchDeg < 10) return G.rng() < 0.66 ? "groundout" : "single";
    const pCatch = clamp(0.16 + (ball.hangT - 1.1) * 0.3 - Math.max(0, ball.evMph - 82) * 0.009, 0.04, 0.93);
    ball.catchProb = pCatch;
    if (G.rng() < pCatch) return "flyout";
    return ball.landDist > 0.72 * fenceRadius(p, theta) ? (G.rng() < 0.14 ? "triple" : "double") : "single";
  }

  function classifyBatted(ball: BattedBall): void {
    if (ball.outcome) return;
    ball.outcome = ball.plannedOutcome ?? rollOutcome(ball);
  }

  /* ---------- Count / outs / inning ---------- */
  function nextBatter(next: Phase = "between"): void {
    resetCount();
    G.pitch = null;
    G.batted = null;
    G.catchPrompt = null;
    G.charging = false;
    G.batterRunning = false;
    G.pendingOutSlot = -1;
    if (!G.over) setPhase(next);
  }

  /** Same batter stays up — count preserved (foul balls, mid-count pitches). */
  function continueAtBat(): void {
    G.pitch = null;
    G.batted = null;
    G.catchPrompt = null;
    G.charging = false;
    if (!G.over) setPhase("between");
  }

  function registerStrike(): void {
    // Lab modes don't track a traditional count
    if (G.mode === "derby") {
      G.derby.outs += 1;
      showBanner(`OUT ${G.derby.outs}/10`, 1.4);
      tick(`derby out ${G.derby.outs} — swing and a miss`, "warning");
      cue("strikeout");
      if (G.derby.outs >= 10) {
        endGame(null, `derby: ${G.derby.hrs} HR, longest ${G.derby.longest} ft`);
        return;
      }
      nextBatter();
      return;
    }
    if (G.mode === "studio") {
      nextBatter();
      return;
    }
    const next = countAfterPitch({ balls: G.balls, strikes: G.strikes }, "strike");
    G.strikes = next.strikes;
    if (next.ends === "strikeout") {
      recordOut(battingIsPlayer() ? "STRUCK OUT" : "STRIKEOUT — YOU GOT HIM");
      cue("strikeout");
      juiceFire("strikeout", {});
      showBanner("STRIKEOUT", 1.5);
      nextBatter();
      return;
    }
    // Ball rides through to the mitt — the pitch stays alive visually.
    showBanner("STRIKE", 0.9);
  }

  function registerBall(): void {
    if (G.mode === "derby" || G.mode === "studio") {
      // pitch rides to the mitt; cleanup happens in stepPitch
      return;
    }
    const next = countAfterPitch({ balls: G.balls, strikes: G.strikes }, "ball");
    G.balls = next.balls;
    if (next.ends === "walk") {
      tick("ball four — take your base", "info");
      cue("walk");
      showBanner("WALK", 1.4);
      applyRunnerPlan(planRunnerMoves("walk"));
      nextBatter("runners");
      maybeWalkoff();
      return;
    }
    showBanner("BALL", 0.9);
  }

  function recordOut(label: string): void {
    G.outs += 1;
    tick(`${label.toLowerCase()} — out ${G.outs}`, "warning");
    if (G.outs >= 3) endHalf();
  }

  function endHalf(): void {
    const key = battingTeamKey();
    G.linescore[key][G.inning - 1] = G.linescore[key][G.inning - 1] ?? 0;
    // rules.ts halfEndDecision: the player is the visiting side (bats in the top), the CPU is home (C7).
    const decision = halfEndDecision(G.half, G.inning, G.inningsTotal, scoreline());
    if (decision === "mercy") {
      concludeMatch(G.score.player > G.score.cpu, `mercy rule — ${Math.max(G.score.player, G.score.cpu)}-${Math.min(G.score.player, G.score.cpu)} after ${G.half === "top" ? "the top of " : ""}${G.inning}`);
      return;
    }
    if (decision === "final") {
      finishRegulation();
      return;
    }
    if (decision === "next-inning") {
      // extras: keep playing until someone leads after a full inning
      G.inning += 1;
      G.half = "top";
    } else {
      G.half = "bottom";
    }
    G.outs = 0;
    G.bases = [false, false, false];
    G.runnerBase = [-1, -1, -1];
    resetCount();
    refreshUniformsByHalf();
    showBanner(`${G.half === "top" ? "TOP" : "BOTTOM"} ${G.inning} — ${clubAbbr("player")} ${G.score.player} · ${clubAbbr("cpu")} ${G.score.cpu}`, 2.0);
    setPhase("between");
  }

  const scoreline = () => ({ away: G.score.player, home: G.score.cpu });

  /**
   * After any run scores: a home lead in the bottom of the last (or an extra) inning ends the game as a walk-off, and a home lead
   * of the mercy margin in a bottom half ends it at once (C7). Returns true when the game ended.
   */
  function maybeWalkoff(): boolean {
    if (G.over || (G.mode !== "quick" && G.mode !== "classic")) return false;
    const s = scoreline();
    if (isWalkoff(G.half, G.inning, G.inningsTotal, s)) {
      juiceFire("walkoff", {});
      showBanner("WALK-OFF", 2.4);
      concludeMatch(false, `walk-off — ${clubAbbr("cpu")} ${G.score.cpu}-${G.score.player} in the ${G.inning > G.inningsTotal ? "extra " : ""}${G.inning}`);
      return true;
    }
    if (isMidInningMercy(G.half, s)) {
      concludeMatch(false, `mercy rule — ${G.score.cpu}-${G.score.player} in the bottom of ${G.inning}`);
      return true;
    }
    return false;
  }

  function finishRegulation(): void {
    concludeMatch(G.score.player > G.score.cpu, `final after ${G.inning}`);
  }

  /** Route game end through the World Classic bracket when applicable. */
  function concludeMatch(playerWon: boolean, reason: string): void {
    const b = G.classic;
    if (G.mode === "classic" && b) {
      // Capture the opponent *before* advancing — the next round has no me-game.
      const meGame = b.rounds[b.round]?.find((g) => g.me);
      const oppIdx = meGame ? (meGame.a === b.player ? meGame.b : meGame.a) : -1;
      advanceClassicRound(playerWon, G.score.player, G.score.cpu);
      if (b.champion !== null) {
        endGame(b.champion === b.player, b.champion === b.player ? "world classic champions" : `${WORLD_TEAMS[b.champion]?.name ?? "field"} takes the crown`);
        return;
      }
      if (!playerWon) {
        endGame(false, `${(oppIdx >= 0 ? WORLD_TEAMS[oppIdx]?.abbr : null) ?? "opponent"} bounced you ${G.score.cpu}-${G.score.player}`);
        return;
      }
      endGame(null, `${reason} — advanced, ${CLASSIC_ROUND_NAMES[b.round] ?? "next round"} awaits`);
      G.over = false; // bracket stays open; menu offers the next round
      return;
    }
    endGame(playerWon, reason);
  }

  /* ---------- Bases / scoring ---------- */
  function addRun(n = 1): void {
    const key = battingTeamKey();
    G.score[key] += n;
    G.linescore[key][G.inning - 1] = (G.linescore[key][G.inning - 1] ?? 0) + n;
  }

  /** Where the batter-runner is now: he has been sprinting toward first during the flight (C8), so his run starts there. */
  function batterRunnerFrom(): Vec3 {
    const st = athleteState["batter"];
    if (G.batterRunning && st) return [st.pos[0], HOME_PLATE[1], st.pos[2]];
    return HOME_PLATE;
  }

  /** Compute runner moves (batter → bases) for an outcome; returns anim list. */
  function planRunnerMoves(outcome: string): { node: number; from: Vec3; to: Vec3; t: number }[] {
    const b = G.bases;
    const prev = [...b];
    const moves: { node: number; from: Vec3; to: Vec3; t: number }[] = [];
    const bw = (baseIdx: number): Vec3 => [...BASES[baseIdx]!] as Vec3;
    const slotFor = (baseIdx: number): number => G.runnerBase.indexOf(baseIdx);
    const pushMove = (fromIdx: number, toIdx: number) => {
      if (fromIdx >= 0 && prev[fromIdx]) moves.push({ node: slotFor(fromIdx), from: bw(fromIdx), to: toIdx === 3 ? HOME_PLATE : bw(toIdx), t: 0 });
      else if (fromIdx === -1) moves.push({ node: -1, from: toIdx === 3 ? HOME_PLATE : batterRunnerFrom(), to: toIdx === 3 ? HOME_PLATE : bw(toIdx), t: 0 });
    };

    switch (outcome) {
      case "single": {
        const [r1, r2, r3] = [b[0], b[1], b[2]];
        if (r3) addRun();
        const r2Scores = r2 && G.rng() < 0.55;
        if (r2Scores) addRun();
        b[0] = true; // batter takes 1B
        b[1] = r1; // runner on 1B takes 2B
        b[2] = r2 && !r2Scores; // runner on 2B scores or holds at 3B
        if (r3) pushMove(2, 3);
        if (r2) pushMove(1, r2Scores ? 3 : 2);
        if (r1) pushMove(0, 1);
        pushMove(-1, 0);
        break;
      }
      case "double": {
        const [r1, r2, r3] = [b[0], b[1], b[2]];
        if (r3) addRun();
        if (r2) addRun();
        const r1Scores = r1 && G.rng() < 0.5;
        if (r1Scores) addRun();
        b[0] = false;
        b[1] = true; // batter takes 2B
        b[2] = r1 && !r1Scores; // runner on 1B scores or holds at 3B
        if (r3) pushMove(2, 3);
        if (r2) pushMove(1, 3);
        if (r1) pushMove(0, r1Scores ? 3 : 2);
        pushMove(-1, 1);
        break;
      }
      case "triple": {
        addRun((b[0] ? 1 : 0) + (b[1] ? 1 : 0) + (b[2] ? 1 : 0));
        for (let i = 0; i < 3; i++) if (prev[i]) pushMove(i, 3);
        b[0] = false;
        b[1] = false;
        b[2] = true;
        pushMove(-1, 2);
        break;
      }
      case "homerun": {
        addRun((b[0] ? 1 : 0) + (b[1] ? 1 : 0) + (b[2] ? 1 : 0) + 1);
        for (let i = 0; i < 3; i++) if (prev[i]) pushMove(i, 3);
        pushMove(-1, 3);
        b[0] = false;
        b[1] = false;
        b[2] = false;
        break;
      }
      case "walk": {
        const [r1, r2, r3] = [b[0], b[1], b[2]];
        const loaded = r1 && r2 && r3;
        if (loaded) addRun();
        if (loaded) pushMove(2, 3);
        if (r1 && r2) pushMove(1, 2);
        if (r1) pushMove(0, 1);
        b[0] = true;
        b[1] = r2 || r1;
        b[2] = (r1 && r2) || r3;
        pushMove(-1, 0);
        break;
      }
      case "flyout": {
        // Tag-up sac fly: the runner on 3rd scores on a deep fly only when the catch is not the third out (C6).
        if (sacFlyScores(b[2], G.batted?.landDist ?? 0, G.outs)) {
          addRun();
          b[2] = false;
          pushMove(2, 3);
          showBanner("SACRIFICE FLY", 1.6);
        }
        break;
      }
      default:
        break;
    }
    return moves;
  }

  function applyRunnerPlan(moves: { node: number; from: Vec3; to: Vec3; t: number }[]): void {
    // Runner slots are persistent identities — track slot→base through each move.
    const slotBase = [...G.runnerBase];
    G.runnersAnim = [];
    for (const m of moves) {
      const toIdx = m.to === HOME_PLATE ? 3 : BASES.findIndex((b) => b[0] === m.to[0] && b[2] === m.to[2]);
      let slot = m.node;
      if (slot < 0) {
        // The batter claims the first free runner slot for his trip around.
        slot = slotBase.findIndex((b) => b < 0);
        if (slot < 0) continue;
      }
      if (m.from[0] !== m.to[0] || m.from[2] !== m.to[2]) {
        G.runnersAnim.push({ node: slot, from: m.from, to: m.to, t: 0 });
      }
      slotBase[slot] = toIdx >= 3 || toIdx < 0 ? -1 : toIdx;
    }
    G.runnerBase = slotBase;
    G.pushUsed = false;
  }

  /* ---------- Pitch outcome resolution ---------- */
  function resolvePitchAtPlate(p: LivePitch): void {
    if (p.resolved) return;
    p.resolved = true;
    const cross = pitchPosAt(p, 1);
    if (G.mode === "bullpen") {
      const g = G.bullpen;
      const guess = g.guess;
      const correct = guess === p.type;
      g.round += 1;
      if (guess) {
        if (correct) {
          g.correct += 1;
          g.streak += 1;
          g.bestStreak = Math.max(g.bestStreak, g.streak);
        } else {
          g.streak = 0;
        }
      }
      // C19: the result is in the text, not only in the chip colour.
      showPitchChip(`IT WAS ${p.spec.name} · ${p.mph.toFixed(0)} MPH${guess ? (correct ? " — CORRECT" : " — MISS") : " — NO CALL"}`, guess ? (correct ? "guess-correct" : "guess-wrong") : "", 1.8);
      announce(`It was ${p.spec.name}. ${guess ? (correct ? "Correct." : "Miss.") : "No call."}`);
      tick(correct ? `read: ${p.spec.name.toLowerCase()} — correct` : `it was ${p.spec.name.toLowerCase()}`, correct ? "success" : "warning");
      cue(correct ? "uiConfirm" : "foul");
      if (g.round >= 12) {
        endGame(null, `bullpen complete — ${g.correct}/12`);
        return;
      }
      g.guess = null;
      G.pitch = null;
      setPhase("between");
      return;
    }
    lastCross = zoneCoords(cross);
    lastCrossUntil = performance.now() / 1000 + 1.6;
    if (inZone(cross)) {
      tick(`called strike — ${p.spec.name.toLowerCase()} ${p.mph.toFixed(0)}mph`, "warning");
      registerStrike();
    } else {
      tick(`ball — ${p.spec.name.toLowerCase()} ${p.mph.toFixed(0)}mph`, "info");
      registerBall();
    }
  }

  /* ---------- CPU batting ---------- */
  function cpuDecideSwing(p: LivePitch): void {
    if (p.resolved || p.swung || p.cpuDecided) return;
    // One decision per pitch: rolling every step made the CPU swing at nearly everything.
    p.cpuDecided = true;
    const diff = DIFFS[G.diff];
    const cross = pitchPosAt(p, 1);
    const [zx, zy] = zoneCoords(cross);
    const inZ = Math.abs(zx) <= 1 && Math.abs(zy) <= 1;
    const swingP = inZ ? 0.66 : diff.cpuChase;
    if (G.rng() < swingP) {
      // The swing animation leads the contact resolution: compress the
      // pre-contact phases so the barrel arrives with the ball.
      const remaining = (CONTACT_PLANE_T - p.t) * p.flightSec;
      const sigma = diff.cpuContactSigma;
      const timingErr = jitter(G.rng) * sigma * (inZ ? 1 : 1.8);
      const pciOff = 0.45 * (1.15 - diff.cpuPower);
      const started = startBatterSwing({
        pitch: p,
        power: 0.25,
        isPlayer: false,
        timingErr,
        pciX: zx + jitter(G.rng) * pciOff * 2,
        pciY: zy + jitter(G.rng) * pciOff * 2,
        durPre: clamp(remaining, 0.12, SWING_CONTACT_T * SWING_TOTAL),
        durPost: (1 - SWING_CONTACT_T) * SWING_TOTAL
      });
      if (started) p.swung = true;
    }
  }

  /**
   * Autoplay batting reads the pitch like a good human hitter, not a machine: it decides once per pitch (swings at most
   * strikes, chases some pitches just off the plate, takes the rest), and its contact point and timing carry a human-sized
   * error, so it strikes out, grounds out and flies out as well as it hits. (The old autopilot put the PCI exactly on the
   * ball with ±18 ms timing: every swing was a perfect home run, the top of the 1st never ended.) Autoplay only.
   */
  function autoBatPlan(p: LivePitch): { swing: boolean; pciX: number; pciY: number; timingErr: number } {
    if (p.auto) return p.auto;
    const [zx, zy] = zoneCoords(pitchPosAt(p, 1));
    const off = Math.max(Math.abs(zx), Math.abs(zy));
    const swingP = off <= 1 ? 0.8 : off <= 1.3 ? 0.3 : 0.04;
    const swing = G.rng() < swingP;
    const aimErr = 0.6;
    p.auto = {
      swing,
      pciX: clamp(zx + jitter(G.rng) * aimErr, -1.1, 1.1),
      pciY: clamp(zy + jitter(G.rng) * aimErr, -1.1, 1.1),
      timingErr: jitter(G.rng) * 0.1
    };
    return p.auto;
  }

  /**
   * Autopilot swing: start it so the swing's contact phase lands exactly when
   * the pitch reaches the plane. Fast flights need the load to begin during
   * the windup (delay > 0); slow flights start in flight.
   */
  function maybeStartAutoSwing(p: LivePitch, zx: number, zy: number, delay = 0): void {
    const timeToPlane = delay + (CONTACT_PLANE_T - p.t) * p.flightSec;
    if (timeToPlane > SWING_CONTACT_T * SWING_TOTAL + 1e-4) return; // too early — wait
    const started = startBatterSwing({
      pitch: p,
      power: 0.72,
      isPlayer: true,
      timingErr: autoBatPlan(p).timingErr,
      pciX: zx,
      pciY: zy,
      durPre: clamp(timeToPlane, 0.15, SWING_CONTACT_T * SWING_TOTAL),
      durPost: (1 - SWING_CONTACT_T) * SWING_TOTAL
    });
    if (started) p.swung = true;
  }

  /* ---------- Outcome application ---------- */
  function applyOutcome(ball: BattedBall): void {
    const isPlayerHit = battingIsPlayer();
    const o = ball.outcome ?? "single";
    const distFt = Math.round(mToFt(ball.landDist));
    G.lastDistFt = distFt;

    if (G.mode === "derby") {
      if (o === "homerun") {
        G.derby.hrs += 1;
        G.derby.longest = Math.max(G.derby.longest, distFt);
        G.derby.totalFt += distFt;
        showBanner(`HOME RUN — ${distFt} FT`, 2.2);
        cue(distFt > 420 ? "homerBig" : "homer");
        juiceFire("homer", { position: ball.landPos });
        fireHrBurst(ball.landPos);
        playShot(homeRunShot(park(), ball.landPos));
        tick(`derby HR #${G.derby.hrs} — ${distFt} ft`, "success", distFt);
      } else {
        G.derby.outs += 1;
        showBanner(`OUT ${G.derby.outs}/10`, 1.4);
        tick(`derby out ${G.derby.outs} — ${o}`, "warning");
        cue("foul");
      }
      if (G.derby.outs >= 10) {
        endGame(null, `derby: ${G.derby.hrs} HR, longest ${G.derby.longest} ft`);
        return;
      }
      nextBatter();
      return;
    }

    if (G.mode === "studio") {
      G.studio.swings += 1;
      if (o === "homerun") {
        showBanner(`${distFt} FT MOONSHOT`, 2.0);
        cue("homer");
        fireHrBurst(ball.landPos);
        playShot(homeRunShot(park(), ball.landPos));
      }
      nextBatter();
      return;
    }

    const landDist = ball.landDist;
    const landPos = ball.landPos;
    const crossed = ball.crossedFence;
    if (o === "single" || o === "double" || o === "triple" || o === "homerun") {
      G.hits[battingTeamKey()] += 1;
      G.longestFt = Math.max(G.longestFt, distFt);
    }
    switch (o) {
      case "homerun": {
        const runs = 1 + G.bases.filter(Boolean).length;
        showBanner(`HOME RUN — ${distFt} FT`, 2.6);
        cue(distFt > 420 || park().id === "lunar" ? "homerBig" : "homer");
        juiceFire("homer", { position: landPos });
        fireHrBurst(landPos);
        getActiveDiamondLiving()?.triggerCheerWave();
        playShot(homeRunShot(park(), landPos));
        applyRunnerPlan(planRunnerMoves("homerun"));
        tick(`${isPlayerHit ? "you" : clubById(G.cpuClub).abbr} go deep — ${distFt} ft (${runs} RBI)`, "success", distFt);
        if (park().id === "skyline" && ball.landTheta > -30 && ball.landTheta < 30 && crossed) {
          G.windowFlash = performance.now() / 1000 + 2;
          showBanner("WINDOW SHOT — GLASS RAINING IN MIDTOWN", 2.4);
          tick("window shot! the skyline notices", "success");
        }
        nextBatter("runners");
        break;
      }
      case "triple":
        showBanner("TRIPLE", 2.0);
        applyRunnerPlan(planRunnerMoves("triple"));
        cue("pop");
        tick(`triple — ${distFt} ft into the alley`, "success");
        nextBatter("runners");
        break;
      case "double":
        showBanner("DOUBLE", 1.8);
        applyRunnerPlan(planRunnerMoves("double"));
        cue("pop");
        tick(`double — ${distFt} ft`, "success");
        nextBatter("runners");
        break;
      case "single":
        showBanner("SINGLE", 1.5);
        applyRunnerPlan(planRunnerMoves("single"));
        cue("pop");
        tick(`single — ${distFt} ft`, "success");
        nextBatter("runners");
        break;
      case "groundout":
        showBanner("GROUND OUT", 1.6);
        cue("pop");
        G.fielderThrowTimer = 0.65;
        G.activeThrowerId = "f-ss";
        recordOut(isPlayerHit ? "grounded out" : "ground ball — out at first");
        nextBatter("runners");
        break;
      case "flyout":
        showBanner("FLY OUT", 1.6);
        applyRunnerPlan(planRunnerMoves("flyout"));
        cue("pop");
        G.fielderThrowTimer = 0.65;
        G.activeThrowerId = FIELDER_IDS[ball.catchFielder >= 0 ? ball.catchFielder : 6] ?? "f-cf";
        recordOut(isPlayerHit ? "fly out" : "fly ball — tracked down");
        nextBatter(G.over ? "between" : "runners");
        break;
      case "foul":
        showBanner("FOUL", 1.1);
        cue("foul");
        juiceFire("foul", {});
        G.strikes = countAfterPitch({ balls: G.balls, strikes: G.strikes }, "foul").strikes;
        tick("fouled back", "warning");
        continueAtBat();
        break;
      default:
        nextBatter();
        break;
    }
    void landDist;
    maybeWalkoff();
  }

  /* ---------- Phase machine ---------- */
  let appReady = false;
  /** The last boot / park-switch warm-up (`window.__DIAMOND_WARM__`). */
  let warmResult: Awaited<ReturnType<typeof warmPrograms>> | null = null;
  (window as unknown as { __DIAMOND_WARM__?: () => typeof warmResult }).__DIAMOND_WARM__ = () => warmResult;
  let evidenceDue = true;
  let framesRendered = 0;
  let simTime = 0;
  let lastManualInputAt = -10;
  const isAutopilotActive = (): boolean => G.autopilot;

  /*
   * Presses are latched once per rendered frame and consumed by the first fixed sim step that runs (C14), so a frame that runs
   * several 1/120 s steps cannot read one key press several times (for example confirm a pitch and release it in one frame).
   */
  const edges = { swing: false, digit: -1 };
  let touchPitchPress = -1;
  function captureEdges(): void {
    // Latched until a sim step consumes them: a frame that runs no step (hit-stop) keeps the press for the next frame.
    edges.swing ||=
      input.pressed("swing") ||
      justPressedKeys.has("Space") ||
      justPressedKeys.has("Enter") ||
      justPressedKeys.has("KeyE") ||
      justPressedKeys.has("KeyJ");
    const digit = input.pressed("pitch1") || justPressedKeys.has("Digit1") ? 0
      : input.pressed("pitch2") || justPressedKeys.has("Digit2") ? 1
      : input.pressed("pitch3") || justPressedKeys.has("Digit3") ? 2
      : input.pressed("pitch4") || justPressedKeys.has("Digit4") ? 3
      : -1;
    if (digit >= 0) edges.digit = digit;
    else if (touchPitchPress >= 0) edges.digit = touchPitchPress;
    touchPitchPress = -1;
  }
  function consumeEdges(): void {
    edges.swing = false;
    edges.digit = -1;
  }
  const isSwingPressed = (): boolean => edges.swing;
  const digitPressed = (): number => edges.digit;

  const getManualMoveAxis = (): [number, number] => {
    let ax = input.axis("pciMoveX", "pciL", "pciR");
    let ay = input.axis("pciMoveY", "pciD", "pciU");
    if (heldKeys.has("KeyA") || heldKeys.has("ArrowLeft")) ax = Math.min(ax, -1);
    if (heldKeys.has("KeyD") || heldKeys.has("ArrowRight")) ax = Math.max(ax, 1);
    if (heldKeys.has("KeyS") || heldKeys.has("ArrowDown")) ay = Math.min(ay, -1);
    if (heldKeys.has("KeyW") || heldKeys.has("ArrowUp")) ay = Math.max(ay, 1);
    return [ax, ay];
  };

  function setPhase(p: Phase): void {
    G.phase = p;
    G.phaseT = 0;
    if (p !== "runners") G.caughtBy = null;
  }

  /**
   * The player's swing (C1). The bat reaches the contact plane PLAYER_SWING_PRE seconds after the press; the timing error is
   * that arrival minus the ball's own arrival, measured at the moment of the press. The pitch is never moved, the break is
   * never scaled, and the PCI is the player's own. Contact is resolved when the swing reaches the plane (updateActors).
   */
  function triggerSwing(power = 0.84): void {
    lastManualInputAt = simTime;
    cue("swing");
    triggerFlipbookBurst("dust", [-0.78 + G.batterAimX, 0.12, 0.32 + G.batterAimZ], 0.24);
    const p = G.pitch;
    if (p && !p.swung && !p.resolved && (G.phase === "windup" || G.phase === "pitch")) {
      const toPlane = timeToContactPlane(G.phase, G.phaseT, p.t, p.flightSec);
      const timingErr = swingTimingError(toPlane);
      const started = startBatterSwing({ pitch: p, power, isPlayer: true, timingErr, pciX: G.pci[0], pciY: G.pci[1], durPre: PLAYER_SWING_PRE, durPost: (1 - SWING_CONTACT_T) * SWING_TOTAL });
      if (started) p.swung = true;
    } else if (!p) {
      // Practice swing between pitches.
      startBatterSwing({ power, isPlayer: true, durPre: 0.42, durPost: 0.45 });
    }
  }

  /* ---------- Dedicated Baseball Mobile Touch Deck (PCI/AIM Pad + Primary Trigger) ---------- */
  {
    let padPtrId: number | null = null;
    let touchCount = 0;
    const applyPadPointer = (clientX: number, clientY: number): void => {
      const pad = el.touchPad;
      if (!pad) return;
      const rect = pad.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = clamp(((clientX - rect.left) / rect.width - 0.5) * 2.5, -1.25, 1.25);
      const ny = clamp((0.5 - (clientY - rect.top) / rect.height) * 2.5, -1.25, 1.25);
      lastManualInputAt = simTime;
      if (playerPitchingTurn() && (G.phase === "pitchSelect" || G.phase === "pitchMeter")) {
        G.aim = [clamp(nx, -1.2, 1.2), clamp(ny, -1.2, 1.2)];
      } else {
        G.pci = [nx, ny];
      }
    };
    if (el.touchPad) {
      el.touchPad.addEventListener("pointerdown", (e: PointerEvent) => {
        e.preventDefault();
        e.stopPropagation();
        padPtrId = e.pointerId;
        touchCount += 1;
        try {
          el.touchPad?.setPointerCapture(e.pointerId);
        } catch {
          /* capture optional */
        }
        applyPadPointer(e.clientX, e.clientY);
      });
      el.touchPad.addEventListener("pointermove", (e: PointerEvent) => {
        if (padPtrId !== e.pointerId) return;
        e.preventDefault();
        applyPadPointer(e.clientX, e.clientY);
      });
      const releasePad = (e: PointerEvent): void => {
        if (padPtrId === e.pointerId) padPtrId = null;
      };
      el.touchPad.addEventListener("pointerup", releasePad);
      el.touchPad.addEventListener("pointercancel", releasePad);
    }
    if (el.touchAction) {
      el.touchAction.addEventListener("pointerdown", (e: PointerEvent) => {
        e.preventDefault();
        e.stopPropagation();
        touchCount += 1;
        edges.swing = true;
        lastManualInputAt = simTime;
        try {
          if ((navigator as unknown as { userActivation?: { hasBeenActive?: boolean } }).userActivation?.hasBeenActive) {
            navigator.vibrate?.(12);
          }
        } catch {
          /* haptics optional */
        }
      });
      el.touchAction.addEventListener("pointercancel", () => {});
    }
    touchControls = {
      update: () => {
        const menuOpen = !(el.menu?.classList.contains("hidden") ?? true);
        const showDeck = G.phase !== "menu" && !G.over && !menuOpen;
        el.touchDeck?.classList.toggle("show", showDeck);
        if (!showDeck) return;
        const pitching = playerPitchingTurn() && (G.phase === "pitchSelect" || G.phase === "pitchMeter");
        const coords = pitching ? G.aim : G.pci;
        if (el.touchDot) {
          el.touchDot.style.left = `${(clamp(coords[0], -1.25, 1.25) / 2.5 + 0.5) * 100}%`;
          el.touchDot.style.top = `${(0.5 - clamp(coords[1], -1.25, 1.25) / 2.5) * 100}%`;
        }
        if (el.touchPadLabel) {
          const padLbl = pitching ? "AIM ZONE" : "PCI ZONE";
          if (el.touchPadLabel.textContent !== padLbl) el.touchPadLabel.textContent = padLbl;
        }
        if (el.touchActionMain && el.touchActionSub) {
          let mainLbl = "SWING";
          let subLbl = "CONTACT";
          if (G.catchPrompt && G.phase === "batted") {
            mainLbl = "CATCH";
            subLbl = "WEB GEM";
          } else if (G.phase === "runners" && !G.pushUsed && G.runnerBase.some((x) => x >= 0)) {
            mainLbl = "ADVANCE";
            subLbl = "EXTRA BASE";
          } else if (playerPitchingTurn() && G.phase === "pitchSelect") {
            mainLbl = "PITCH";
            subLbl = PITCHES[G.selPitch].short;
          } else if (playerPitchingTurn() && G.phase === "pitchMeter") {
            mainLbl = "RELEASE";
            subLbl = "SNAP METER";
          } else if (G.phase === "between" && battingIsPlayer()) {
            mainLbl = "SWING";
            subLbl = "CALL PITCH";
          }
          if (el.touchActionMain.textContent !== mainLbl) el.touchActionMain.textContent = mainLbl;
          if (el.touchActionSub.textContent !== subLbl) el.touchActionSub.textContent = subLbl;
        }
      },
      evidence: () => ({
        preset: "diamond-pci-deck",
        coarse: window.matchMedia?.("(pointer: coarse)")?.matches ?? false,
        touches: touchCount,
        padActive: padPtrId !== null
      })
    };
  }

  /** Seconds of stance before the CPU pitcher delivers when the player does not ask for the pitch. */
  const MANUAL_PITCH_WAIT = 2.0;

  function stepBetween(dt: number): void {
    G.phaseT += dt;
    const [ax, ay] = getManualMoveAxis();
    const moveActive = Math.abs(ax) > 0.01 || Math.abs(ay) > 0.01;
    const swingHit = isSwingPressed();
    const digitHit = digitPressed() >= 0;

    if (playerPitchingTurn()) {
      // The player pitches: any input (or autopilot after a beat) opens pitch selection. Space never swings the CPU batter (C15).
      if (!isAutopilotActive() && !moveActive && !swingHit && !digitHit) return;
      if (isAutopilotActive() && !moveActive && !swingHit && !digitHit && G.phaseT < 0.85) return;
      setPhase("pitchSelect");
      G.selPitch = clubById(G.playerClub).rep[0] ?? "fourseam";
      G.aim = [0, 0];
      showBanner("YOUR PITCH — 1-4 SELECT · WASD AIM · SPACE", 2.4);
      return;
    }

    if (moveActive && battingIsPlayer()) {
      lastManualInputAt = simTime;
      G.batterAimX = clamp(G.batterAimX + ax * dt * 1.35, -0.36, 0.36);
      G.batterAimZ = clamp(G.batterAimZ - ay * dt * 1.15, -0.32, 0.32);
      G.batterStepTimer = 0.34;
    }

    if (isAutopilotActive()) {
      // ≥1.5 s of readable stance before the next pitch sequence begins
      const wait = G.mode === "bullpen" ? 1.5 : 1.4;
      if (G.phaseT < wait) return;
      cpuChoosePitch();
      return;
    }

    // Manual play: Space asks for the pitch now (it does not swing); otherwise the pitcher delivers after a short stance.
    // Movement and digit presses never start a pitch or queue a swing.
    if (swingHit) lastManualInputAt = simTime;
    if (swingHit || G.phaseT >= MANUAL_PITCH_WAIT) cpuChoosePitch();
  }

  function stepWindup(dt: number): void {
    G.phaseT += dt;
    const [ax, ay] = getManualMoveAxis();
    const moveActive = Math.abs(ax) > 0.01 || Math.abs(ay) > 0.01;
    if (moveActive && battingIsPlayer()) {
      lastManualInputAt = simTime;
      G.batterAimX = clamp(G.batterAimX + ax * dt * 1.35, -0.36, 0.36);
      G.batterAimZ = clamp(G.batterAimZ - ay * dt * 1.15, -0.32, 0.32);
      G.batterStepTimer = 0.32;
    }
    // A press before release is a real (and very early) swing: it is graded like any other.
    if (battingIsPlayer() && G.mode !== "bullpen" && isSwingPressed() && !isAutopilotActive()) triggerSwing(0.84);
    // Autopilot batting: fast flights need the load to start BEFORE release so
    // the swing's contact phase lands with the ball at the plate.
    if (isAutopilotActive() && battingIsPlayer() && G.mode !== "bullpen" && G.pitch && !swingDrive.active) {
      const preNeed = SWING_CONTACT_T * SWING_TOTAL;
      const earlyStart = clamp(preNeed - CONTACT_PLANE_T * G.pitch.flightSec, 0, 0.25);
      if (G.phaseT >= WINDUP_RELEASE_T - earlyStart) {
        const plan = autoBatPlan(G.pitch);
        if (plan.swing) {
          G.pci = [plan.pciX, plan.pciY];
          maybeStartAutoSwing(G.pitch, plan.pciX, plan.pciY, Math.max(0, WINDUP_RELEASE_T - G.phaseT));
        }
      }
    }
    if (G.phaseT >= WINDUP_RELEASE_T && G.pitch && G.phase === "windup") {
      setPhase("pitch");
      cue("pitch");
      juiceFire("pitch", {});
      if (G.mode === "bullpen") {
        showPitchChip("READ THE RELEASE — CALL 1-4", "", 0.9);
      } else if (battingIsPlayer()) {
        showPitchChip(`${G.pitch.spec.name} · ${G.pitch.mph.toFixed(0)} MPH`, "", 1.2);
      }
    }
  }

  function stepPitch(dt: number): void {
    const p = G.pitch;
    if (!p) {
      setPhase("between");
      return;
    }
    p.t += dt / p.flightSec;
    G.phaseT += dt;
    const [ax, ay] = getManualMoveAxis();
    const moveActive = Math.abs(ax) > 0.01 || Math.abs(ay) > 0.01;
    if (moveActive && battingIsPlayer()) {
      lastManualInputAt = simTime;
      G.batterAimX = clamp(G.batterAimX + ax * dt * 1.35, -0.36, 0.36);
      G.batterAimZ = clamp(G.batterAimZ - ay * dt * 1.15, -0.32, 0.32);
      G.batterStepTimer = 0.28;
    }
    if (battingIsPlayer() && G.mode !== "bullpen") {
      if (isSwingPressed() && !p.swung && !p.resolved && !isAutopilotActive()) triggerSwing(0.84);
      // Smart autopilot batting only when autopilot is explicitly enabled
      if (isAutopilotActive() && !p.swung && !p.resolved) {
        const plan = autoBatPlan(p);
        const trackRate = clamp(dt * 8.5, 0, 1);
        G.pci = [lerp(G.pci[0], plan.pciX, trackRate), lerp(G.pci[1], plan.pciY, trackRate)];
        if (plan.swing && !swingDrive.active) maybeStartAutoSwing(p, plan.pciX, plan.pciY);
      }
      // A swung pitch is settled by the swing reaching the plane; only a take is called at the plate.
      if (p.t >= 1.0 && !p.resolved && !p.swung) resolvePitchAtPlate(p);
    } else if (G.mode === "bullpen") {
      const g = G.bullpen;
      if (g.guess === null) {
        const idx = digitPressed();
        if (idx >= 0) {
          lastManualInputAt = simTime;
          g.guess = PITCH_KEYS[idx]!;
          showPitchChip(`YOUR CALL: ${PITCHES[g.guess].name}?`, "", 0.8);
          cue("uiClick");
        } else if (isAutopilotActive() && p.t >= 0.68) {
          g.guess = p.type;
          showPitchChip(`AUTO READ: ${PITCHES[g.guess].name}`, "", 0.8);
          cue("uiClick");
        }
      }
      if (p.t >= 1.0 && !p.resolved) resolvePitchAtPlate(p);
    } else {
      if (p.t >= 0.3 && !p.swung && !swingDrive.active) {
        cpuDecideSwing(p);
      }
      if (p.t >= 1.0 && !p.resolved && !p.swung) resolvePitchAtPlate(p);
    }
    // Resolved pitches ride through to the mitt, then the next beat starts.
    if (p.resolved && p.t > 1.22) {
      G.pitch = null;
      if (!G.over && G.phase === "pitch") setPhase("between");
    } else if (!p.resolved && p.t > 2.2) {
      // Safety net: a swing that never reached the plane (it should not happen) is scored as a miss.
      if (p.swung) {
        p.resolved = true;
        registerStrike();
      } else {
        resolvePitchAtPlate(p);
      }
      G.pitch = null;
      if (!G.over && G.phase === "pitch") setPhase("between");
    }
  }

  function stepBatted(dt: number): void {
    const ball = G.batted;
    if (!ball) {
      setPhase("between");
      return;
    }
    ball.age += dt;
    // Same fixed step and the same wall rule as the landing prediction (rules.ts stepFlight), so the live ball follows it.
    const { r, fenceR } = stepFlight(ball, park(), dt);
    if (ball.pos[1] > ball.maxY) ball.maxY = ball.pos[1];
    // Skyline window target check
    if (park().id === "skyline" && ball.crossedFence && !ball.windowHit && !ball.dead) {
      for (let i = 0; i < 4; i++) {
        const tp = fencePoint(park(), -24 + i * 16, 0);
        if (Math.hypot(ball.pos[0] - tp[0] * 1.18, ball.pos[2] - (tp[2] * 1.18 - 3)) < 5 && ball.pos[1] > 6 && ball.pos[1] < 16) {
          ball.windowHit = true;
          G.windowFlash = performance.now() / 1000 + 2;
          showBanner("WINDOW SHOT — MIDTOWN PAYS", 2.2);
          tick("window shot! glass rains on midtown", "success");
          cue("quad");
        }
      }
    }
    // Assist-catch prompt
    if (ball.fromCpu && !ball.dead && ball.catchable) {
      const tLand = ball.resolveAt - ball.age;
      if (tLand < 0.85 && tLand > 0 && !G.catchPrompt) {
        G.catchPrompt = { fielder: FIELDER_IDS[ball.catchFielder] ?? "f-cf", pos: ball.landPos };
      }
    }
    // A planned fly-out is caught when the ball comes down to glove height; the fielder has run to the spot (C8).
    if (ball.plannedOutcome === "flyout" && !ball.dead && !G.catchPrompt && ball.vel[1] < 0 && ball.pos[1] <= 1.7 && ball.age > 0.3) {
      ball.outcome = "flyout";
      ball.dead = true;
      const catcherId = FIELDER_IDS[ball.catchFielder >= 0 ? ball.catchFielder : 6] ?? "f-cf";
      cue("pop");
      applyOutcome(ball);
      G.caughtBy = catcherId;
      return;
    }
    if (G.catchPrompt && (isSwingPressed() || (isAutopilotActive() && ball.resolveAt - ball.age < 0.35))) {
      if (isSwingPressed()) lastManualInputAt = simTime;
      ball.outcome = "flyout";
      ball.dead = true;
      el.catchPrompt?.classList.remove("show");
      showBanner("CAN'T MISS — WEB GEM", 1.8);
      cue("pop");
      tick("you tracked it down — assist catch", "success");
      G.catchPrompt = null;
      applyOutcome(ball);
      return;
    }
    // The ground is raised on the mound (rules.ts ballFloorY), so a ball landing there stops on its surface, not inside it.
    const floorY = ballFloorY(ball.pos[0], ball.pos[2]);
    const landed = ball.pos[1] <= floorY + 0.005 || ball.age >= ball.resolveAt + 0.6 || (ball.crossedFence && ball.wallHit === false && ball.pos[1] <= park().wallH * 0.5 && ball.vel[1] < 0 && r >= fenceR + 4);
    if (landed && !ball.dead) {
      // DIA-V1: what a ball landing in the park kicks up (clay, chalk on a foul line, canyon dust, regolith). Reads the
      // ball only; the sim state and G.rng are untouched.
      if (ball.pos[1] <= floorY + 0.005 && !ball.crossedFence) {
        burstVfx(landingFxKind(G.park, ball.landTheta, FOUL_DEG), [ball.pos[0], floorY + 0.005, ball.pos[2]]);
        triggerFlipbookBurst("dust", [ball.pos[0], floorY + 0.095, ball.pos[2]], 0.38);
        dirt.landing(ball.pos[0], ball.pos[2], ball.vel[0], ball.vel[1], ball.vel[2]);
      }
      ball.dead = true;
      classifyBatted(ball);
      el.catchPrompt?.classList.remove("show");
      G.catchPrompt = null;
      applyOutcome(ball);
    }
  }

  function stepRunners(dt: number): void {
    G.phaseT += dt;
    for (const m of G.runnersAnim) m.t = Math.min(1, m.t + dt / 0.95);
    // SPACE = send the lead runner for an extra base (risk/reward)
    if (isSwingPressed() && !G.pushUsed && G.runnerBase.some((x) => x >= 0)) {
      lastManualInputAt = simTime;
      G.pushUsed = true;
      let slot = -1;
      let idx = -1;
      for (let i = 0; i < 3; i++) {
        const b = G.runnerBase[i]!;
        if (b > idx) {
          idx = b;
          slot = i;
        }
      }
      if (slot >= 0) {
        const toIdx = Math.min(3, idx + 1);
        G.runnersAnim.push({ node: slot, from: [...BASES[idx]!] as Vec3, to: toIdx === 3 ? HOME_PLATE : ([...BASES[toIdx]!] as Vec3), t: 0 });
        if (G.rng() < 0.78) {
          if (toIdx === 3) {
            addRun();
            G.runnerBase[slot] = -1;
            G.bases[idx] = false;
            showBanner("EXTRA BASE — RUN SCORES", 1.7);
            tick("aggressive running — took home", "success");
            maybeWalkoff();
          } else {
            G.runnerBase[slot] = toIdx;
            G.bases[idx] = false;
            G.bases[toIdx] = true;
            showBanner("TOOK THE EXTRA BASE", 1.4);
            tick("aggressive running — extra 90 feet", "success");
          }
        } else {
          // He slides in — the out call lands when the play ends
          G.pendingOutSlot = slot;
          G.bases[idx] = false;
          showBanner("THROWN OUT STRETCHING", 1.6);
          recordOut("gunned down stretching");
          tick("thrown out stretching", "warning");
        }
      }
    }
    if (G.phaseT >= 1.35) {
      if (G.pendingOutSlot >= 0) {
        G.runnerBase[G.pendingOutSlot] = -1;
        G.pendingOutSlot = -1;
      }
      G.runnersAnim = [];
      if (!G.over) setPhase("between");
    }
  }

  function stepPitchSelect(dt: number): void {
    G.phaseT += dt;
    const rep = clubById(G.playerClub).rep;
    const idx = digitPressed();
    if (idx >= 0) {
      lastManualInputAt = simTime;
      G.selPitch = rep[idx % rep.length] ?? "fourseam";
      cue("uiClick");
    }
    const [ax, ay] = getManualMoveAxis();
    const moveActive = Math.abs(ax) > 0.01 || Math.abs(ay) > 0.01;
    if (moveActive) lastManualInputAt = simTime;
    G.aim = [clamp(G.aim[0] + ax * dt * 1.6, -1.35, 1.35), clamp(G.aim[1] + ay * dt * 1.6, -1.35, 1.35)];
    if (isSwingPressed() || (moveActive && G.phaseT > 0.35) || (isAutopilotActive() && G.phaseT > 0.85)) {
      if (isSwingPressed() || moveActive) lastManualInputAt = simTime;
      else {
        // Autoplay pitching works the count like a pitcher with a plan: a mixed repertoire, the edges early, a pitch off
        // the plate to chase when ahead, and the fat part of the zone when a walk looms.
        G.selPitch = rep[Math.floor(G.rng() * rep.length) % rep.length] ?? "fourseam";
        const ahead = G.strikes > G.balls;
        const r = G.balls >= 3 ? 0.35 + G.rng() * 0.3 : ahead && G.rng() < 0.6 ? 1.12 + G.rng() * 0.2 : 0.7 + G.rng() * 0.3;
        const a = G.rng() * Math.PI * 2;
        G.aim = [clamp(Math.cos(a) * r, -1.35, 1.35), clamp(Math.sin(a) * r, -1.35, 1.35)];
      }
      setPhase("pitchMeter");
      G.meterNeedle = 0;
      G.meterDir = 1;
      cue("uiClick");
    }
  }

  function stepPitchMeter(dt: number): void {
    G.phaseT += dt;
    G.meterNeedle += G.meterDir * dt * 1.9;
    if (G.meterNeedle >= 1) {
      G.meterNeedle = 1;
      G.meterDir = -1;
    } else if (G.meterNeedle <= 0) {
      G.meterNeedle = 0;
      G.meterDir = 1;
    }
    const [ax, ay] = getManualMoveAxis();
    const moveActive = Math.abs(ax) > 0.01 || Math.abs(ay) > 0.01;
    const autoRelease = (isAutopilotActive() || moveActive) && G.phaseT > 0.22 && Math.abs(G.meterNeedle - 0.5) < 0.09;
    if (isSwingPressed() || autoRelease || (isAutopilotActive() && G.phaseT > 3.4)) {
      if (isSwingPressed() || moveActive) lastManualInputAt = simTime;
      const off = Math.abs(G.meterNeedle - 0.5);
      const q = clamp(1 - off / (0.08 * DIFFS[G.diff].sweetWiden * 3.4), 0, 1);
      const jitterAmt = (1 - q) * 0.8;
      G.pitch = makePitch(G.selPitch, G.aim[0] + jitter(G.rng) * jitterAmt, G.aim[1] + jitter(G.rng) * jitterAmt, { releaseQ: q });
      G.pitchNo += 1;
      setPhase("windup");
      if (q > 0.82) {
        showBanner("PERFECT RELEASE", 1.1);
        cue("uiConfirm");
      }
    }
  }

  /* ---------- Athlete visuals ---------- */
  const athleteState: Record<string, { pos: Vec3; yaw: number }> = {};
  /** Live bat/swing evidence, refreshed every frame by the socketed swing driver. */
  const batState = {
    position: [0, -60, 0] as Vec3,
    socketed: false,
    swingT: 0,
    poseApplied: false,
    poseError: null as string | null,
    bones: {} as Record<string, Vec3 | null>,
    animState: null as string | null,
    knobWorld: null as Vec3 | null,
    knobToHand: null as number | null,
    solverJoints: null as Record<string, Vec3> | null,
    solverActor: null as Record<string, Vec3> | null,
    sockFit: null as { s: number; n: Vec3 } | null
  };
  const swingEvidence = {
    phase: "stance" as "stance" | "load" | "stride" | "contact" | "follow-through" | "recover",
    t: 0,
    dur: 0,
    batTipWorld: [0, 0, 0] as Vec3,
    sweetWorld: [0, 0, 0] as Vec3,
    palmWorld: [0, 0, 0] as Vec3,
    /** Last frame's palm: the engine writes the bat after this frame's pose, so the grip distance compares against it. */
    palmPrev: [0, 0, 0] as Vec3,
    /** World velocity of the sweet spot (finite difference of the live bat, m/s). */
    sweetVel: [0, 0, 0] as Vec3,
    lastContact: null as null | { normal: Vec3; sprayDeg: number; launchDeg: number; normalBatSpeed: number; blendedSprayDeg: number; blendedLaunchDeg: number }
  };

  /**
   * Idol pass motion capture (src/idol/mocap.ts): the clip that fits this actor's state (pitch delivery, sprint, coach idle,
   * catcher squat) replaces or mixes into the procedural pose; the pitcher's delivery runs on the sim's own clock (windup
   * phaseT, pitch t) so the release frame lands on the sim's release. Every state switch cross-fades. `?idol=0` keeps the
   * procedural motion untouched.
   */
  const motionSmoother = new PoseSmoother();
  const ballSpin = new BallSpin();
  const clipStartAt = new Map<string, { clip: string; at: number }>();
  function motionPose(id: string, role: string, clip: string, speed: number, nowSec: number, procedural: BaseballPoseBonesInput): BaseballPoseBonesInput {
    if (!idolAthletesEnabled()) return procedural;
    let start = clipStartAt.get(id);
    if (!start || start.clip !== clip) {
      start = { clip, at: nowSec };
      clipStartAt.set(id, start);
    }
    const localT = role === "pitcher" && clip === "Telegraph" ? G.phaseT : role === "pitcher" && clip === "Release" && G.pitch ? G.pitch.t : nowSec - start.at;
    const pose = diamondMotionPose({ id, role, clip, localT, speed, procedural });
    return motionSmoother.apply(id, mocapClipFor(role, clip) ?? `solve:${clip}`, pose, nowSec);
  }

  function setAthlete(id: string, x: number, y: number, z: number, yaw: number, clip = "Crouch_Idle_Loop", speed = 1.0, nowSec = performance.now() / 1000): void {
    const h = H[id];
    if (!h) return;
    h.setPosition(x, y, z).setRotation(0, yaw, 0).setVisible(true);
    setKitVisible(id, true);
    setActorAnimation(id, h, clip, speed);
    athleteState[id] = { pos: [x, y, z], yaw };
    if (id !== "batter" || clip === "Sprint_Loop") {
      const seedPhase = (id.charCodeAt(id.length - 1) ?? 0) * 0.37;
      const role = roleForBaseballActorId(id);
      const rolePose = motionPose(id, role, clip, speed, nowSec, computeBaseballRolePose(role, clip, nowSec, seedPhase, speed));
      applyBaseballPoseStateless(actorJoints[id] ?? {}, rolePose);
      actorBoneMats[id] = computeBaseballBoneMatrices(rolePose);
      driveIdolActor(id);
    }
  }

  function hideAthlete(id: string): void {
    H[id]?.setVisible(false);
    setKitVisible(id, false);
  }

  const attachedGloves = new Set<string>();
  const attachedCaps = new Set<string>();
  const attachedBelts = new Set<string>();
  let mittAttached = false;
  const posedWavers = new Set<number>();

  function refreshEquipmentVisibility(id: string): void {
    const on = kitVisible.get(id) === true;
    H[`${id}-cap`]?.setVisible(on && attachedCaps.has(id));
    H[`${id}-belt`]?.setVisible(on && attachedBelts.has(id));
    if (H[`glove-${id}`]) {
      H[`glove-${id}`]?.setVisible(on && attachedGloves.has(id));
    }
  }

  function setKitVisible(id: string, on: boolean): void {
    if (kitVisible.get(id) === on) return;
    kitVisible.set(id, on);
    refreshEquipmentVisibility(id);
  }

  /* ---------- Bat socket + swing driver ---------- */

  /** Right elbow in actor scene space under the STANCE overlay (calibration anchor). */
  function stanceElbowActor(): Vec3 {
    const sr = rotY(STANCE_KEY.phi, RIG.shoulderR);
    const shoulder: Vec3 = [RIG.chestBind[0] + sr[0], RIG.chestBind[1] + sr[1], RIG.chestBind[2] + sr[2]];
    return solveTwoBone(shoulder, STANCE_KEY.K, POLE_STANCE_R, RIG.upperArm, RIG.foreHand);
  }

  /**
   * Bat placement. The solver's palms match the engine's bone matrices to a millimetre at every swing time, so the bat is placed from
   * the same solve that poses the arms (knob at the right palm, direction from the forearm and the grip's fixed bat rotation). The
   * engine's bone attachment is not used for the bat: it lagged the hands during fast segments and left the bat 25 to 75 cm away.
   * The catcher's mitt, fielders' gloves, caps, and belts ride their rig bones through `attachToBone` per actor as each GLB finishes loading.
   */
  const batSocket = {
    stage: "idle" as "idle" | "attaching" | "attached" | "failed",
    error: null as string | null,
    frames: 0,
    s: ACTOR_FIT,
    n: [0, 0, 0] as Vec3,
    disposeBat: null as (() => void) | null,
    disposeCal: null as (() => void) | null,
    disposeMitt: null as (() => void) | null,
    disposeGloves: [] as Array<() => void>,
    disposeKit: [] as Array<() => void>,
    retries: 0,
    retryAtFrame: -1,
    kitSyncFrames: 0
  };

  function syncEquipmentSockets(): void {
    if (H.catcherMitt && actorJoints["f-c"]?.LeftForearm) {
      mittAttached = true;
      H.catcherMitt.setVisible(kitVisible.get("f-c") !== false);
    }
    for (const id of GLOVE_OWNERS) {
      if (H[`glove-${id}`] && actorJoints[id]?.LeftForearm) {
        attachedGloves.add(id);
        refreshEquipmentVisibility(id);
      }
    }
    for (const id of KIT_OWNERS) {
      if (H[`${id}-cap`] && actorJoints[id]?.Head) {
        attachedCaps.add(id);
        refreshEquipmentVisibility(id);
      }
      // Idol athletes wear their belt in the GLB texture; the procedural belt stays hidden.
      if (H[`${id}-belt`] && actorJoints[id]?.Hips && !idolActors.has(id)) {
        attachedBelts.add(id);
        refreshEquipmentVisibility(id);
      }
    }
  }

  function updateProceduralEquipmentTransforms(): void {
    const catcherSt = athleteState["f-c"];
    const catcherMats = actorBoneMats["f-c"];
    if (mittAttached && H.catcherMitt && catcherSt && catcherMats && kitVisible.get("f-c") !== false) {
      const trs = computeBaseballSocketWorldTRS(catcherMats, "LeftForearm", catcherSt.pos, catcherSt.yaw, GLOVE_ATTACH_POS, [-0.5, 2.9, 0.15]);
      H.catcherMitt.setPosition(trs.position[0], trs.position[1], trs.position[2]).setRotation(trs.rotation[0], trs.rotation[1], trs.rotation[2]);
    }
    for (const id of GLOVE_OWNERS) {
      const st = athleteState[id];
      const mats = actorBoneMats[id];
      const h = H[`glove-${id}`];
      if (!h || !st || !mats || !attachedGloves.has(id) || kitVisible.get(id) !== true) continue;
      const trs = computeBaseballSocketWorldTRS(mats, "LeftForearm", st.pos, st.yaw, GLOVE_ATTACH_POS, [-0.5, 2.9, 0.15]);
      h.setPosition(trs.position[0], trs.position[1], trs.position[2]).setRotation(trs.rotation[0], trs.rotation[1], trs.rotation[2]);
    }
    for (const id of KIT_OWNERS) {
      const st = athleteState[id];
      const mats = actorBoneMats[id];
      if (!st || !mats || kitVisible.get(id) !== true) continue;
      const idol = idolActors.get(id);
      if (attachedCaps.has(id) && H[`${id}-cap`] && idol?.pose) {
        const cap = idolHeadgearWorld(idol.pose, idol.fit, st.pos, st.yaw);
        const e = qToEulerZYX([...cap.quaternion] as [number, number, number, number]);
        H[`${id}-cap`].setPosition(cap.position[0], cap.position[1], cap.position[2]).setRotation(e[0], e[1], e[2]);
      } else if (attachedCaps.has(id) && H[`${id}-cap`]) {
        const capTrs = computeBaseballSocketWorldTRS(mats, "Head", st.pos, st.yaw, CAP_ATTACH_POS, [0, 0, 0]);
        H[`${id}-cap`].setPosition(capTrs.position[0], capTrs.position[1], capTrs.position[2]).setRotation(capTrs.rotation[0], capTrs.rotation[1], capTrs.rotation[2]);
      }
      if (attachedBelts.has(id) && H[`${id}-belt`]) {
        const beltTrs = computeBaseballSocketWorldTRS(mats, "Hips", st.pos, st.yaw, BELT_ATTACH_POS, [0, 0, 0]);
        H[`${id}-belt`].setPosition(beltTrs.position[0], beltTrs.position[1], beltTrs.position[2]).setRotation(beltTrs.rotation[0], beltTrs.rotation[1], beltTrs.rotation[2]);
      }
    }
  }

  function allEquipmentAttached(): boolean {
    if (H.catcherMitt && !mittAttached) return false;
    for (const id of GLOVE_OWNERS) if (H[`glove-${id}`] && !attachedGloves.has(id)) return false;
    for (const id of KIT_OWNERS) {
      if (H[`${id}-cap`] && !attachedCaps.has(id)) return false;
      if (H[`${id}-belt`] && !attachedBelts.has(id) && !idolActors.has(id)) return false;
    }
    return true;
  }

  function attachBatSocket(): void {
    batSocket.disposeBat?.();
    batSocket.disposeCal?.();
    batSocket.disposeMitt?.();
    for (const dispose of batSocket.disposeGloves) dispose();
    batSocket.disposeGloves = [];
    for (const dispose of batSocket.disposeKit) dispose();
    batSocket.disposeKit = [];
    batSocket.disposeBat = null;
    batSocket.disposeCal = null;
    batSocket.disposeMitt = null;
    mittAttached = false;
    attachedGloves.clear();
    attachedCaps.clear();
    attachedBelts.clear();
    posedWavers.clear();
    batSocket.kitSyncFrames = 0;
    H.catcherMitt?.setVisible(false);
    for (const id of GLOVE_OWNERS) H[`glove-${id}`]?.setVisible(false);
    for (const id of KIT_OWNERS) {
      H[`${id}-cap`]?.setVisible(false);
      H[`${id}-belt`]?.setVisible(false);
    }
    batSocket.stage = "attaching";
    batSocket.error = null;
    batSocket.frames = 0;
    batSocket.s = ACTOR_FIT;
    batSocket.n = [...FIT_GROUND_N] as Vec3;
    try {
      if (!H.batter || !actorJoints.batter?.RightForearm || !actorJoints.batter?.LeftForearm) {
        throw new Error("ATTACH_ACTOR_MISSING: procedural batter rig handles are not available");
      }
      syncEquipmentSockets();
      H.batCal?.setVisible(false);
      batSocket.stage = "attached";
    } catch (err) {
      failBatSocket(String((err as Error)?.message ?? err));
    }
  }

  function failBatSocket(message: string): void {
    batSocket.stage = "failed";
    batSocket.error = message.slice(0, 240);
    console.error(`[aura-diamond] bat socket failed: ${batSocket.error}`);
  }

  /** QA evidence: where the batter's arm bones and the bat knob are in world space (metres). */
  function measureBatGrip(): void {
    const bat = H.bat;
    const mats = actorBoneMats.batter;
    const st = athleteState["batter"];
    if (!mats || !st || !bat) return;
    const round = (v: readonly number[]): Vec3 => [Number(v[0]!.toFixed(3)), Number(v[1]!.toFixed(3)), Number(v[2]!.toFixed(3))];
    const bones: Record<string, Vec3 | null> = {};
    for (const name of ["Chest", "RightUpperArm", "RightForearm", "LeftForearm"] as const) {
      const m = mats[name];
      bones[name] = m ? round(worldFromActor([m[12]!, m[13]!, m[14]!], st.pos, st.yaw)) : null;
    }
    bones.RightHand = null;
    bones.LeftHand = null;
    batState.bones = bones;
    batState.animState = "procedural-14-bone";
    const r = bat.rotation as unknown as Vec3;
    const q = qMul(qAxis([0, 0, 1], r[2]), qMul(qAxis([0, 1, 0], r[1]), qAxis([1, 0, 0], r[0])));
    const dir = qRot(q, [1, 0, 0]);
    const c = bat.position as unknown as Vec3;
    const half = 0.51;
    const knob: Vec3 = [c[0] - dir[0] * half, c[1] - dir[1] * half, c[2] - dir[2] * half];
    batState.knobWorld = round(knob);
    const palm = swingEvidence.palmWorld;
    batState.knobToHand = Number(Math.hypot(knob[0] - palm[0], knob[1] - palm[1], knob[2] - palm[2]).toFixed(3));
  }


  /** QA probe: true palm positions from the procedural bone matrices vs the placed bat axis (metres, world). */
  function gripProbe(): Record<string, unknown> | null {
    const bat = H.bat;
    const mats = actorBoneMats.batter;
    const st = athleteState["batter"];
    if (!mats || !st || !bat) return null;
    const palmOf = (bone: BaseballBoneName, local: Vec3): Vec3 | null => {
      const m = mats[bone];
      if (!m) return null;
      const actorPt: Vec3 = [m[0]! * local[0] + m[4]! * local[1] + m[8]! * local[2] + m[12]!, m[1]! * local[0] + m[5]! * local[1] + m[9]! * local[2] + m[13]!, m[2]! * local[0] + m[6]! * local[1] + m[10]! * local[2] + m[14]!];
      return worldFromActor(actorPt, st.pos, st.yaw);
    };
    const pr = palmOf("RightForearm", RIG.palmR);
    const pl = palmOf("LeftForearm", RIG.palmL);
    const feet = (["LeftFoot", "RightFoot", "Hips", "Head"] as const).map((b) => [b, palmOf(b, [0, 0, 0])] as const);
    const r = bat.rotation as unknown as Vec3;
    const q = qMul(qAxis([0, 0, 1], r[2]), qMul(qAxis([0, 1, 0], r[1]), qAxis([1, 0, 0], r[0])));
    const dir = qRot(q, [1, 0, 0]);
    const c = bat.position as unknown as Vec3;
    const knob: Vec3 = [c[0] - dir[0] * 0.51, c[1] - dir[1] * 0.51, c[2] - dir[2] * 0.51];
    const tip: Vec3 = [c[0] + dir[0] * 0.51, c[1] + dir[1] * 0.51, c[2] + dir[2] * 0.51];
    const axisDist = (p: Vec3 | null): number | null => {
      if (!p) return null;
      const d: Vec3 = [p[0] - knob[0], p[1] - knob[1], p[2] - knob[2]];
      const cr: Vec3 = [d[1] * dir[2] - d[2] * dir[1], d[2] * dir[0] - d[0] * dir[2], d[0] * dir[1] - d[1] * dir[0]];
      return Number(Math.hypot(cr[0], cr[1], cr[2]).toFixed(4));
    };
    const along = (p: Vec3 | null): number | null => (p ? Number(((p[0] - knob[0]) * dir[0] + (p[1] - knob[1]) * dir[1] + (p[2] - knob[2]) * dir[2]).toFixed(4)) : null);
    const dist = (a: Vec3 | null, b: Vec3): number | null => (a ? Number(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]).toFixed(4)) : null);
    const rd = (v: Vec3 | null) => (v ? (v.map((x) => Number(x.toFixed(3))) as Vec3) : null);
    return {
      phase: swingEvidence.phase,
      t: swingEvidence.t,
      rightPalm: rd(pr),
      leftPalm: rd(pl),
      knob: rd(knob),
      tip: rd(tip),
      rightPalmToAxis: axisDist(pr),
      leftPalmToAxis: axisDist(pl),
      rightPalmAlong: along(pr),
      leftPalmAlong: along(pl),
      knobToRightPalm: dist(pr, knob),
      knobMinusRightPalm: pr ? rd([knob[0] - pr[0], knob[1] - pr[1], knob[2] - pr[2]]) : null,
      calibration: { s: Number(batSocket.s.toFixed(4)), n: rd(batSocket.n) },
      palmsApart: pr && pl ? dist(pl, pr) : null,
      camera: { eye: [...G.cam.eye], target: [...G.cam.target], fov: G.cam.fov },
      canvas: (() => { const c = document.querySelector("#app canvas") as HTMLCanvasElement | null; return c ? { w: c.clientWidth, h: c.clientHeight } : null; })(),
      boneWorldY: Object.fromEntries(feet.map(([b, v]) => [b, v ? Number(v[1].toFixed(3)) : null])),
      poseApplied: batState.poseApplied
    };
  }

  /** The bat needs no calibration any more: it is placed from the solver in the batter node's own frame. */
  function stepBatSocketCalibration(_batterPos: Vec3, _batterYaw: number): void {
    if (batSocket.stage !== "attaching") return;
    batSocket.frames += 1;
    batSocket.s = ACTOR_FIT;
    batSocket.n = [...FIT_GROUND_N] as Vec3;
    H.batCal?.setVisible(false);
    batSocket.stage = "attached";
  }

  const actorFromWorld = (p: Vec3, pos: Vec3, yaw: number): Vec3 => {
    const d: Vec3 = [p[0] - pos[0], p[1] - pos[1], p[2] - pos[2]];
    const loc = rotY(-yaw, d);
    return [loc[0] / batSocket.s - batSocket.n[0], loc[1] / batSocket.s - batSocket.n[1], loc[2] / batSocket.s - batSocket.n[2]];
  };
  const worldFromActor = (p: Vec3, pos: Vec3, yaw: number): Vec3 => {
    const sc: Vec3 = [(p[0] + batSocket.n[0]) * batSocket.s, (p[1] + batSocket.n[1]) * batSocket.s, (p[2] + batSocket.n[2]) * batSocket.s];
    const r = rotY(yaw, sc);
    return [pos[0] + r[0], pos[1] + r[1], pos[2] + r[2]];
  };

  /** Swing state — the pose driver reads this every frame. */
  const swingDrive = {
    active: false,
    t: 0,
    ratePre: 2, // t per second before contact (1/durPre)
    ratePost: 2, // t per second after contact (1/durPost)
    resolved: true,
    holdT: 0,
    recover: 0,
    hold: null as number | null,
    contact: null as ContactConfig | null,
    power: 0.84,
    isPlayer: true,
    timingErr: 0,
    pciX: 0,
    pciY: 0,
    pitch: null as LivePitch | null,
    prevTau: 0,
    prevTauL: 0,
    prevGamma: 0,
    predictedBallWorld: [0.18, ZONE_CY + 0.01, 0.32] as Vec3
  };

  /** Nominal contact anchor for practice swings (zone-centre pitch crossing). */
  const nominalContactWorld = (): Vec3 => [0.18, ZONE_CY + 0.01, 0.32];

  function startBatterSwing(opts: { pitch?: LivePitch | null; power?: number; isPlayer?: boolean; timingErr?: number; pciX?: number; pciY?: number; durPre?: number; durPost?: number }): boolean {
    if (swingDrive.active && swingDrive.t < SWING_CONTACT_T + 0.2) return false;
    const pitch = opts.pitch ?? null;
    let ballWorld: Vec3 = nominalContactWorld();
    if (pitch) {
      // Predict the pitch's position when it reaches the contact plane (z≈0.32).
      ballWorld = pitchPosAt(pitch, CONTACT_PLANE_T);
    }
    swingDrive.predictedBallWorld = ballWorld;
    const ballActor = actorFromWorld(ballWorld, [-0.82 + G.batterAimX, 0, 0.28 + G.batterAimZ], BATTER_YAW);
    const hipY = -clamp((0.121 - ballActor[1]) * 0.9 + 0.03, 0.03, 0.18);
    swingDrive.contact = buildContactConfig(ballActor, hipY);
    swingDrive.pitch = pitch;
    swingDrive.power = opts.power ?? 0.84;
    swingDrive.isPlayer = opts.isPlayer ?? true;
    swingDrive.timingErr = opts.timingErr ?? 0;
    swingDrive.pciX = opts.pciX ?? 0;
    swingDrive.pciY = opts.pciY ?? 0;
    const durPre = clamp(opts.durPre ?? SWING_CONTACT_T * SWING_TOTAL, 0.1, 0.6);
    const durPost = clamp(opts.durPost ?? (1 - SWING_CONTACT_T) * SWING_TOTAL, 0.35, 0.8);
    swingDrive.ratePre = SWING_CONTACT_T / durPre;
    swingDrive.ratePost = (1 - SWING_CONTACT_T) / durPost;
    swingDrive.active = true;
    swingDrive.t = 0;
    swingDrive.resolved = !pitch;
    swingDrive.holdT = 0;
    swingDrive.recover = 0;
    swingDrive.prevTau = 0;
    swingDrive.prevTauL = 0;
    swingDrive.prevGamma = 0;
    // Batter back-foot dig-in chalk-dust impact puff right at the batter's box line on every swing
    if (gu47Fx && !reducedFlash) {
      const boxPos: Vec3 = [-0.76 + G.batterAimX, 0.08, 0.34 + G.batterAimZ];
      burstVfx("diamond-chalk-puff", boxPos);
      triggerFlipbookBurst("dust", boxPos, 0.28);
      dirt.swing(boxPos[0], boxPos[2], BATTER_YAW);
    }
    return true;
  }

  /**
   * Drive the batter pose for this frame and report bat geometry (world).
   * Returns null when the overlay should be cleared (running / hidden).
   */
  let batterStepBlend = 0;
  /** heading that lines the stance clip up with the solved stance (measured on the first stance frame) */
  let batterYawFix: number | undefined;
  function updateBatterPose(dt: number, now: number, batterPos: Vec3, batterYaw: number): { tipWorld: Vec3; sweetWorld: Vec3; palmWorld: Vec3 } | null {
    if (!H.batter || !actorJoints.batter) return null;
    const sampled = sampleBatterTarget(swingDrive, now);
    // Walking up to the plate the clip owns the legs: ease the crouch out and back so the hips and feet do not pop.
    batterStepBlend = clamp(batterStepBlend + (G.batterStepTimer > 0 ? dt : -dt) / 0.3, 0, 1);
    const keep = 1 - batterStepBlend;
    const hipEff: Vec3 = [sampled.hip[0] * keep, sampled.hip[1] * keep, sampled.hip[2] * keep];
    const handsK: Vec3 = [sampled.K[0] - sampled.hip[0] * batterStepBlend, sampled.K[1] - sampled.hip[1] * batterStepBlend, sampled.K[2] - sampled.hip[2] * batterStepBlend];
    const pose = solveBatterPose(handsK, sampled.D, sampled.phi, hipEff, sampled.pole, swingDrive.prevTau, swingDrive.prevTauL, swingDrive.prevGamma, sampled.stride, batterStepBlend <= 0);
    swingDrive.prevTau = pose.tau;
    swingDrive.prevTauL = pose.tauL;
    swingDrive.prevGamma = pose.gamma;
    try {
      const bonesInput = pose.bones as unknown as BaseballPoseBonesInput;
      applyBaseballPoseStateless(actorJoints.batter, bonesInput);
      actorBoneMats.batter = computeBaseballBoneMatrices(bonesInput);
      // Idol pass: the stance / swing clip moves the legs, hips and half the torso; the arms stay this grip solve, warped so
      // the clip's contact frame lands on the sim's contact (src/idol/mocap.ts batterMotion).
      if (idolAthletesEnabled() && batterStepBlend <= 0) {
        if (!swingDrive.active) batterYawFix ??= headingFix(bonesInput);
        const display = batterMotion(bonesInput, { swinging: swingDrive.active, swingT: swingDrive.t, stanceT: now, yaw: batterYawFix ?? 0 });
        driveIdolActor("batter", motionSmoother.apply("batter", swingDrive.active ? "Swing" : "BatStance", display, now));
      } else {
        driveIdolActor("batter");
      }
      batState.poseApplied = true;
    } catch (err) {
      batState.poseApplied = false;
      batState.poseError = String((err as Error)?.message ?? err).slice(0, 200);
    }

    // Bat from the same solve: knob at the right palm, centre half a bat along the bat axis, rotated like the hand-held bat.
    if (batSocket.stage === "attached" && H.bat) {
      const centre = worldFromActor([pose.palmActor[0] + pose.batDir[0] * KNOB_HALF, pose.palmActor[1] + pose.batDir[1] * KNOB_HALF, pose.palmActor[2] + pose.batDir[2] * KNOB_HALF], batterPos, batterYaw);
      const e = qToEulerZYX(qMul(qAxis([0, 1, 0], batterYaw), qMul(pose.qFa, BAT_ATTACH_ROT)));
      H.bat.setPosition(centre[0], centre[1], centre[2]).setRotation(e[0], e[1], e[2]);
    }

    const w = (v: Vec3): Vec3 => worldFromActor(v, batterPos, batterYaw).map((x) => Number(x.toFixed(3))) as Vec3;
    batState.solverActor = { Chest: pose.chestActor, RightUpperArm: pose.shoulderActor, RightForearm: pose.elbow, palm: pose.palmActor };
    batState.sockFit = { s: batSocket.s, n: batSocket.n };
    batState.solverJoints = { Chest: w(pose.chestActor), RightUpperArm: w(pose.shoulderActor), RightForearm: w(pose.elbow), palm: w(pose.palmActor) };
    return {
      tipWorld: worldFromActor(pose.tipActor, batterPos, batterYaw),
      sweetWorld: worldFromActor(pose.sweetActor, batterPos, batterYaw),
      palmWorld: worldFromActor(pose.palmActor, batterPos, batterYaw)
    };
  }

  /** Where the simulation puts the ball right now (before render interpolation). */
  function simBallWorld(): Vec3 {
    if (G.phase === "pitch" && G.pitch) return pitchPosAt(G.pitch, G.pitch.t);
    if (G.phase === "windup" && G.pitch) return [RELEASE_PT[0], RELEASE_PT[1] - Math.sin(clamp(G.phaseT / 0.62, 0, 1) * Math.PI) * 0.3, RELEASE_PT[2]];
    if ((G.phase === "batted" || G.phase === "runners") && G.batted) return [G.batted.pos[0], Math.max(0.075, G.batted.pos[1]), G.batted.pos[2]];
    if (G.phase === "between" || G.phase === "pitchSelect" || G.phase === "pitchMeter") return [0.3, MOUND_TOP + 1.1, MOUND_Z + 0.4]; // in the pitcher's glove
    return G.lastBallPos;
  }
  const presenter = createSnapshotInterpolator<{ ball: Vec3; pci: [number, number] }>({
    snapshot: () => ({ ball: simBallWorld(), pci: [G.pci[0], G.pci[1]] }),
    // A jump of more than 4 m in one step is a new pitch or a reset: show it, do not smear across it.
    snap: { distance: 4, position: (s) => s.ball },
    blend: (a, b, t) => ({
      ball: mix3(a.ball, b.ball, t),
      pci: [lerp(a.pci[0], b.pci[0], t), lerp(a.pci[1], b.pci[1], t)]
    })
  });
  let presentedPci: [number, number] = [0, 0];

  /** Sim-side timers and the swing clock: one fixed step (C14). Contact resolves exactly when the bat meets the plane. */
  function stepSwingClock(dt: number): void {
    G.batterStepTimer = Math.max(0, G.batterStepTimer - dt);
    G.fielderThrowTimer = Math.max(0, G.fielderThrowTimer - dt);
    // Advance the swing timeline; resolve contact exactly when the bat meets the ball.
    if (swingDrive.active && swingDrive.hold !== null) {
      // QA hold (`holdSwingAt`): freeze the swing clock so a frame can be measured and captured at an exact t.
      swingDrive.t = clamp(swingDrive.hold, 0, 1);
      swingDrive.resolved = true;
    } else if (swingDrive.active) {
      const prevT = swingDrive.t;
      swingDrive.t = clamp(swingDrive.t + dt * (swingDrive.t < SWING_CONTACT_T ? swingDrive.ratePre : swingDrive.ratePost), 0, 1);
      if (prevT < SWING_CONTACT_T && swingDrive.t >= SWING_CONTACT_T && !swingDrive.resolved) {
        swingDrive.resolved = true;
        const p = swingDrive.pitch;
        if (p && !p.resolved && G.pitch === p) {
          resolveSwing(p, swingDrive.timingErr, swingDrive.pciX, swingDrive.pciY, swingDrive.power, swingDrive.isPlayer);
        }
      }
      if (swingDrive.t >= 1) {
        swingDrive.holdT += dt;
        if (swingDrive.holdT > 0.22) swingDrive.recover = clamp(swingDrive.recover + dt / 0.35, 0, 1);
        if (swingDrive.recover >= 1) {
          swingDrive.active = false;
          swingDrive.contact = null;
        }
      }
    }

  }

  function updateActors(dt: number, t: number): void {
    const pk = park();
    if (batSocket.stage === "idle" && batSocket.retryAtFrame >= 0 && framesRendered >= batSocket.retryAtFrame) {
      batSocket.retryAtFrame = -1;
      bindHandles();
      applyUniforms();
      attachBatSocket();
    }
    if ((batSocket.stage === "attaching" || batSocket.stage === "attached") && !allEquipmentAttached() && batSocket.kitSyncFrames < 600) {
      batSocket.kitSyncFrames += 1;
      syncEquipmentSockets();
    }
    const playerBatting = battingIsPlayer();

    // Batter at the plate; completes the swing follow-through at home plate, then sprints down the 1B line
    const batterX = -0.82 + G.batterAimX;
    const batterZ = 0.28 + G.batterAimZ;
    if (qaRunT !== null) qaRunT += dt;
    const sprintingToFirst = qaRunT !== null || (G.phase === "batted" && Boolean(G.batted) && G.batterRunning && G.batted!.age >= 0.22);
    let batGeom: { tipWorld: Vec3; sweetWorld: Vec3; palmWorld: Vec3 } | null = null;
    // Where the batter stands this frame (null while hidden): a solid body the fielders keep clear of.
    let batterGround: [number, number] | null = null;
    if (sprintingToFirst && (G.batted || qaRunT !== null)) {
      const b = G.batted;
      const runAge = qaRunT !== null ? qaRunT : Math.max(0, b!.age - 0.22);
      const prog = clamp(runAge / (qaRunT !== null ? 2.4 : Math.max(0.45, b!.resolveAt * 0.55)), 0, 1);
      const dest = BASES[0]!;
      const bx = lerp(batterX, dest[0], prog * 0.92);
      const bz = lerp(batterZ, dest[2], prog * 0.92);
      const runYaw = Math.atan2(dest[0] - batterX, dest[2] - batterZ);
      setAthlete("batter", bx, 0, bz, runYaw, prog < 0.98 ? "Sprint_Loop" : "Crouch_Idle_Loop", prog < 0.98 ? 1.5 : 1.0);
      batterGround = [bx, bz];
      try {
        H.batter?.setAnimationPose?.(undefined);
      } catch {
        /* clearing the pose is best-effort */
      }
    } else if (G.phase === "runners" && G.batterRunning) {
      hideAthlete("batter");
    } else {
      // Stance/swing: the clip only animates the legs; the overlay owns the grip.
      const batterClip = G.batterStepTimer > 0 ? "Walk_Loop" : "Idle_Loop";
      const batterSpeed = G.batterStepTimer > 0 ? 1.25 : 1.0;
      setAthlete("batter", batterX, 0, batterZ, BATTER_YAW, batterClip, batterSpeed);
      batterGround = [batterX, batterZ];
      stepBatSocketCalibration([batterX, 0, batterZ], BATTER_YAW);
      batGeom = updateBatterPose(dt, t, [batterX, 0, batterZ], BATTER_YAW);
    }

    // Bat — the engine owns its transform while socketed; the route only toggles visibility.
    const batVisible = !sprintingToFirst && G.phase !== "menu" && G.phase !== "gameover" && !(G.phase === "runners" && G.batterRunning);
    H.bat?.setVisible(batVisible);
    const liveBatPos = H.bat?.position;
    if (liveBatPos && batSocket.stage !== "idle") {
      batState.position = [Number(liveBatPos[0].toFixed(3)), Number(liveBatPos[1].toFixed(3)), Number(liveBatPos[2].toFixed(3))];
    }
    batState.socketed = batSocket.stage === "attached";
    batState.swingT = swingDrive.active ? Number(swingDrive.t.toFixed(3)) : swingDrive.recover > 0 ? 1 : 0;
    if (evidenceDue) measureBatGrip();
    swingEvidence.phase = !swingDrive.active
      ? "stance"
      : swingDrive.t < 0.26
        ? "load"
        : swingDrive.t < 0.4
          ? "stride"
          : swingDrive.t < 0.56
            ? "contact"
            : swingDrive.recover > 0
              ? "recover"
              : "follow-through";
    swingEvidence.t = Number(swingDrive.t.toFixed(3));
    swingEvidence.dur = Number((SWING_CONTACT_T / swingDrive.ratePre + (1 - SWING_CONTACT_T) / swingDrive.ratePost).toFixed(3));
    if (batGeom) {
      swingEvidence.batTipWorld = batGeom.tipWorld.map((v) => Number(v.toFixed(3))) as Vec3;
      if (dt > 1e-4) {
        const prev = swingEvidence.sweetWorld;
        swingEvidence.sweetVel = [(batGeom.sweetWorld[0] - prev[0]) / dt, (batGeom.sweetWorld[1] - prev[1]) / dt, (batGeom.sweetWorld[2] - prev[2]) / dt];
      }
      swingEvidence.sweetWorld = batGeom.sweetWorld.map((v) => Number(v.toFixed(3))) as Vec3;
      swingEvidence.palmPrev = swingEvidence.palmWorld;
      swingEvidence.palmWorld = batGeom.palmWorld.map((v) => Number(v.toFixed(3))) as Vec3;
    }

    // Pitcher — windup Telegraph, brief pitch Release (<0.32), else athletic Crouch_Idle_Loop set on the mound (never stiff Ready A-pose)
    let pitcherClip = "Crouch_Idle_Loop";
    let pitcherSpeed = 0.96;
    if (G.phase === "windup") {
      pitcherClip = "Telegraph";
      pitcherSpeed = 1.25;
    } else if (G.phase === "pitch" && G.pitch && G.pitch.t < 0.32) {
      pitcherClip = "Release";
      pitcherSpeed = 1.4;
    }
    setAthlete("pitcher", 0.1, MOUND_TOP, MOUND_Z - 0.1, 0, pitcherClip, pitcherSpeed);

    // 1B & 3B base coaches grounded at y = 0 in athletic ready crouch (never stiff bind A-pose).
    if (H.coach1b) {
      H.coach1b.setPosition(COACH_SPOTS["coach-1b"][0], 0, COACH_SPOTS["coach-1b"][1]).setRotation(0, -Math.PI * 0.72, 0).setVisible(true);
      const p1 = motionPose("coach-1b", "coach", "Crouch_Idle_Loop", 0.92, t, computeBaseballRolePose("coach", "Crouch_Idle_Loop", t, 0.4, 0.92));
      applyBaseballPoseStateless(actorJoints["coach-1b"] ?? {}, p1);
      actorBoneMats["coach-1b"] = computeBaseballBoneMatrices(p1);
      driveIdolActor("coach-1b");
    }
    if (H.coach3b) {
      H.coach3b.setPosition(COACH_SPOTS["coach-3b"][0], 0, COACH_SPOTS["coach-3b"][1]).setRotation(0, Math.PI * 0.72, 0).setVisible(true);
      const p3 = motionPose("coach-3b", "coach", "Crouch_Idle_Loop", 0.96, t, computeBaseballRolePose("coach", "Crouch_Idle_Loop", t, 1.9, 0.96));
      applyBaseballPoseStateless(actorJoints["coach-3b"] ?? {}, p3);
      actorBoneMats["coach-3b"] = computeBaseballBoneMatrices(p3);
      driveIdolActor("coach-3b");
    }

    // Fielders — active fielder chasing a live batted ball sprints (Sprint_Loop); all stationary fielders hold athletic Crouch_Idle_Loop
    const b = G.batted;
    let activeFielderId: string | null = b && !b.dead && (b.catchable || b.plannedOutcome === "flyout") && b.catchFielder >= 0 ? FIELDER_IDS[b.catchFielder] ?? null : null;
    if (!activeFielderId && G.phase === "batted" && b && !b.dead) {
      let bestDist = Infinity;
      for (const fid of FIELDER_IDS) {
        if (fid === "f-c") continue;
        const sp = FIELDER_SPOTS[fid]!;
        const d = Math.hypot(sp[0] - b.landPos[0], sp[2] - b.landPos[2]);
        if (d < bestDist) {
          bestDist = d;
          activeFielderId = fid;
        }
      }
    }
    // Fielder poses are planned first and placed after the runners, so overlapping players can be pushed apart (runners keep
    // their line, fielders yield).
    const fielderPlan: { id: string; x: number; y: number; z: number; yaw: number; clip: string; speed: number; rank: number }[] = [];
    FIELDER_IDS.forEach((id, idx) => {
      const spot = FIELDER_SPOTS[id]!;
      let x = spot[0];
      let z = spot[2];
      const y = spot[1];
      let yaw = Math.atan2(-x, -z);
      const isInfielder = id === "f-1b" || id === "f-2b" || id === "f-ss" || id === "f-3b";
      const isOutfielder = id === "f-lf" || id === "f-cf" || id === "f-rf";
      const pitchDelivery = G.phase === "windup" || G.phase === "pitch";
      // All 8 fielders stay in de-synchronized athletic Crouch_Idle_Loop stances so no fielder ever drops into a stiff A-pose.
      let clip = "Crouch_Idle_Loop";
      let speed = id === "f-c" ? 1.0 : isInfielder ? (pitchDelivery ? 1.08 : 0.91) + (idx % 4) * 0.05 : isOutfielder ? 0.86 + (idx - 5) * 0.08 : 1.0;

      const distToLanding = b ? Math.hypot(spot[0] - b.landPos[0], spot[2] - b.landPos[2]) : Infinity;
      const shouldChase = G.phase === "batted" && b && !b.dead && id !== "f-c" && (id === activeFielderId || distToLanding < 22);
      if (shouldChase && b) {
        const isPrimary = id === activeFielderId;
        // C8: the fielder who will make a catch reaches the landing spot a beat before the ball and reaches up for it.
        const catching = isPrimary && b.plannedOutcome === "flyout";
        const chaseScale = catching ? 1 : isPrimary ? 0.78 : 0.35;
        const rawProgress = b.age / Math.max(0.25, b.resolveAt);
        const drift = clamp(catching ? rawProgress / 0.85 : rawProgress, 0, 1) * chaseScale;
        x = lerp(spot[0], b.landPos[0], drift);
        z = lerp(spot[2], b.landPos[2], drift);
        // Never through the wall, into foul ground, the dugouts or the coaches: a home run or a ball off the wall is chased to
        // the warning track, a foul down the line to the foul line (rules.ts clampInsideFence).
        [x, z] = clampInsideFence(pk, x, z, FIELDER_FENCE_MARGIN);
        const stillMoving = (catching ? drift < 0.999 : rawProgress < 0.98) && distToLanding > 1.2;
        clip = stillMoving ? "Sprint_Loop" : catching ? "Contest" : "Crouch_Idle_Loop";
        speed = stillMoving ? (isPrimary ? 1.45 : 1.28) : 1.0;
        if (distToLanding > 0.5) {
          yaw = Math.atan2(b.landPos[0] - spot[0], b.landPos[2] - spot[2]);
        }
      } else if (G.caughtBy === id && G.phase === "runners") {
        // Holding the catch where it was made.
        const st = athleteState[id];
        if (st) {
          x = st.pos[0];
          z = st.pos[2];
          yaw = st.yaw;
        }
        clip = "Contest";
      } else if (G.fielderThrowTimer > 0 && G.activeThrowerId === id) {
        clip = "Release";
        speed = 1.35;
      } else if (isInfielder && pitchDelivery && !reducedMotion) {
        const creep = G.phase === "pitch" ? 0.22 : clamp(G.phaseT / WINDUP_RELEASE_T, 0, 1) * 0.16;
        const inv = 1 / Math.max(1, Math.hypot(x, z));
        x -= x * inv * creep;
        z -= z * inv * creep;
      } else if (isOutfielder && !reducedMotion) {
        yaw += Math.sin(t * 1.35 + idx * 1.9) * 0.035;
      }
      // The catcher never moves; the fielder making the play outranks the others.
      fielderPlan.push({ id, x, y, z, yaw, clip, speed, rank: id === "f-c" ? Infinity : id === activeFielderId ? 2 : 1 });
    });

    // Runners on bases — advancing runners play Sprint_Loop while moving, standing runners hold athletic lead-off Crouch_Idle_Loop
    const runnerPlan: { id: string; pos: Vec3; yaw: number; advancing: boolean }[] = [];
    G.runnerBase.forEach((baseIdx, i) => {
      const h = H[`runner-${i}`];
      if (!h) return;
      const anim = G.runnersAnim.find((m) => m.node === i);
      if (baseIdx < 0 && !anim) {
        // Each skinned runner uploads its own geometry, textures and helmet on first draw.
        // Render unused slots near the camera target behind the loading still, without
        // inserting them into the simulation, base occupancy or collision separation.
        if (warmingField) {
          const [x, y, z] = G.cam.target;
          setAthlete(`runner-${i}`, x + (i - 1) * 1.25, y - 0.9, z, 0, "Sprint_Loop", 1.45);
        } else hideAthlete(`runner-${i}`);
        return;
      }
      const pos: Vec3 = anim ? mix3(anim.from, anim.to, smoothstep(anim.t)) : [...BASES[baseIdx]!];
      const isAdvancing = Boolean(anim && anim.t < 0.98) || (G.phase === "batted" && Boolean(G.batted && !G.batted.dead && G.batted.age < G.batted.resolveAt));
      const yaw = anim ? Math.atan2(anim.to[0] - anim.from[0], anim.to[2] - anim.from[2]) : Math.atan2(-pos[0], -pos[2]);
      runnerPlan.push({ id: `runner-${i}`, pos, yaw, advancing: isAdvancing });
    });

    // No two players overlap: runners, the batter, the pitcher and the coaches hold their spots; fielders step aside
    // deterministically and stay inside the fence (rules.ts separateBodies, clampInsideFence).
    const bodies: SepBody[] = [
      ...fielderPlan.map((f) => ({ x: f.x, z: f.z, rank: f.rank })),
      ...runnerPlan.map((r) => ({ x: r.pos[0], z: r.pos[2], rank: Infinity })),
      { x: 0.1, z: MOUND_Z - 0.1, rank: Infinity },
      { x: COACH_SPOTS["coach-1b"][0], z: COACH_SPOTS["coach-1b"][1], rank: Infinity },
      { x: COACH_SPOTS["coach-3b"][0], z: COACH_SPOTS["coach-3b"][1], rank: Infinity },
      ...(batterGround ? [{ x: batterGround[0], z: batterGround[1], rank: Infinity }] : [])
    ];
    separateBodies(bodies, PLAYER_MIN_SEP, (i, nx, nz) => (i < fielderPlan.length ? clampInsideFence(pk, nx, nz, FIELDER_FENCE_MARGIN) : [nx, nz]));
    fielderPlan.forEach((f, i) => setAthlete(f.id, bodies[i]!.x, f.y, bodies[i]!.z, f.yaw, f.clip, f.speed));
    for (const r of runnerPlan) setAthlete(r.id, r.pos[0], r.pos[1], r.pos[2], r.yaw, r.advancing ? "Sprint_Loop" : "Crouch_Idle_Loop", r.advancing ? 1.45 : 0.98);

    // Catcher's mitt stays hidden until `syncEquipmentSockets` binds it to the crouched catcher's left forearm.
    H.catcherMitt?.setVisible(mittAttached && kitVisible.get("f-c") !== false);

    updateProceduralEquipmentTransforms();

    // Waver crowd — front-row procedural spectators grounded at y = 0 with animated arm waves
    const crowd = crowdPlacements(pk);
    const nowSec = performance.now() / 1000;
    const hrAge = nowSec - boardHrAt;
    ((H.wavers as AnyHandle[]) ?? []).forEach((w, i) => {
      if (!w) return;
      const c = crowd[i];
      const hop = sceneCtx.variant === "gu47" ? cheerHop(i, hrAge, reducedMotion) : 0;
      if (c) w.setPosition(c.x, hop, c.z).setRotation(0, c.yaw, 0);
      poseArticulatedBallparkWaver(waverArmsL[i], waverArmsR[i], i, t, hop, reducedMotion);
    });
    // Animated grandstand fans — rolling stadium wave + subtle rhythmic cheer hops across all 588 seated fans (zero per-frame allocations)
    const standFansHandle = H.standFans as AnyHandle | undefined;
    if (sceneCtx.variant === "gu47" && standFansHandle && !reducedMotion && typeof standFansHandle.setInstanceMatrices === "function") {
      if (cachedStandPark !== pk.id || cachedStandTier !== sceneCtx.tier) {
        cachedStandPark = pk.id;
        cachedStandTier = sceneCtx.tier;
        cachedStandSeats = fanSeats(pk, sceneCtx.tier);
        standFanMatrices = new Float32Array(cachedStandSeats.length * 16);
      }
      if (standFanMatrices && cachedStandSeats.length > 0) {
        const s = 0.85;
        const cheerBoost = hrAge >= 0 && hrAge < 4.5 ? Math.max(0, 1 - hrAge / 4.5) : 0;
        for (let i = 0; i < cachedStandSeats.length; i++) {
          const seat = cachedStandSeats[i]!;
          const yaw = fanModelYaw(seat.yaw);
          const cy = Math.cos(yaw);
          const sy = Math.sin(yaw);
          const waveAngle = Math.atan2(seat.position[0], -seat.position[2]);
          const wave = Math.pow(0.5 + 0.5 * Math.sin(t * 2.1 - waveAngle * 3.4 - seat.section * 0.45), 5.0);
          const bob = Math.abs(Math.sin(t * (2.8 + (i % 7) * 0.31) + i * 0.93)) * (0.045 + 0.16 * cheerBoost);
          const lift = wave * (0.08 + 0.18 * cheerBoost) + bob;
          const off = i * 16;
          standFanMatrices[off] = cy * s;      standFanMatrices[off + 1] = 0;  standFanMatrices[off + 2] = -sy * s; standFanMatrices[off + 3] = 0;
          standFanMatrices[off + 4] = 0;       standFanMatrices[off + 5] = s;  standFanMatrices[off + 6] = 0;       standFanMatrices[off + 7] = 0;
          standFanMatrices[off + 8] = sy * s;  standFanMatrices[off + 9] = 0;  standFanMatrices[off + 10] = cy * s; standFanMatrices[off + 11] = 0;
          standFanMatrices[off + 12] = seat.position[0];
          standFanMatrices[off + 13] = seat.position[1] - FAN_MODEL.height * FAN_MODEL.seat + lift;
          standFanMatrices[off + 14] = seat.position[2];
          standFanMatrices[off + 15] = 1;
        }
        standFansHandle.setInstanceMatrices(standFanMatrices, cachedStandSeats.length);
      }
    }
    if (sceneCtx.variant === "gu47" && pk.id === "lunar") (H.lunarEarth as AnyHandle)?.setRotation(0, earthYaw(nowSec, reducedMotion), 0);

    // Ball + shadow + trail dots: drawn between the last two sim steps (fixed-step presenter, C14).
    const presented = presenter.present(simLoop, appReady && !simLoop.manual && !simPaused());
    presentedPci = presented.pci;
    let ballWorld: Vec3 = presented.ball;
    if (G.caughtBy && G.phase === "runners") {
      const glove = H[`glove-${G.caughtBy}`]?.position as Vec3 | undefined;
      if (glove) ballWorld = [glove[0], glove[1], glove[2]];
    }
    if (qaBall) ballWorld = qaBall;
    G.lastBallPos = ballWorld;
    H.ball?.setPosition(ballWorld[0], ballWorld[1], ballWorld[2]).setVisible(ballWorld[1] > -30);
    // Idol pass GPU QA: the ball rolls with its travel so the red seams read as spin (art/ballSpin.ts).
    const spin = ballSpin.step(ballWorld, dt, Boolean(G.caughtBy && G.phase === "runners"));
    H.ball?.setRotation(spin[0], spin[1], spin[2]);
    noteBallForTrail(ballWorld);
    const shScale = clamp(1.15 - ballWorld[1] * 0.02, 0.4, 1.1);
    // C17: the key light already casts the ball's real shadow near the ground; the fake disc only marks a high fly ball's spot.
    H.ballShadow?.setPosition(ballWorld[0], 0.04, ballWorld[2]).setScale([shScale, 1, shScale]).setVisible(ballWorld[1] > 3 && ballWorld[1] < 60);

    ((H.trail as AnyHandle[]) ?? []).forEach((th, i) => {
      if (!th) return;
      const ageT = i / TRAIL_COUNT;
      if (G.phase === "batted" && G.batted && ballWorld[1] > -30) {
        const back = ageT * 0.55;
        const px = ballWorld[0] - G.batted.vel[0] * back;
        const py = Math.max(0.05, ballWorld[1] - G.batted.vel[1] * back + 4.9 * back * back);
        const pz = ballWorld[2] - G.batted.vel[2] * back;
        const s = Math.max(0.2, 1 - ageT);
        th.setPosition(px, py, pz).setScale([s, s, s]).setVisible(true);
      } else if (G.phase === "pitch" && G.pitch) {
        const pt = clamp(G.pitch.t - ageT * 0.3, 0, 1.2);
        const pp = pitchPosAt(G.pitch, pt);
        const s = Math.max(0.2, 0.8 - ageT * 0.6);
        th.setPosition(pp[0], pp[1], pp[2]).setScale([s, s, s]).setVisible(true);
      } else {
        th.setScale(HIDDEN_SCALE).setVisible(false);
      }
    });

    // PCI ring (batting) + aim dot (pitching) + landing ring + zone frame
    const pciVisible = (playerBatting && (G.phase === "pitch" || G.phase === "between" || G.phase === "windup") && G.mode !== "bullpen") || G.mode === "studio" || G.mode === "derby";
    const pciX = clamp(presentedPci[0], -1.25, 1.25) * ZONE_HW;
    const pciY = ZONE_CY + clamp(presentedPci[1], -1.25, 1.25) * ZONE_HH;
    H.pci?.setPosition(pciX, pciY, 0.06).setRotation(0, 0, 0).setVisible(pciVisible);
    const aimVisible = warmingOverlays || (playerPitchingTurn() && (G.phase === "pitchSelect" || G.phase === "pitchMeter"));
    H.aim?.setPosition(G.aim[0] * ZONE_HW, ZONE_CY + G.aim[1] * ZONE_HH, 0.08).setVisible(aimVisible);
    const landVisible = G.phase === "batted" && G.batted && !G.batted.dead && Math.abs(G.batted.landTheta) <= FOUL_DEG;
    if (warmingField || warmingOverlays) {
      // The first fly ball / celebration otherwise uploads its overlay & VFX pipelines mid-play.
      const [x, y, z] = G.cam.target;
      const vy = Math.max(0.4, y);
      H.aim?.setPosition(x, vy, z).setVisible(true);
      H.landRing?.setPosition(x, 0.06, z).setVisible(true);
      H.ballShadow?.setPosition(x, 0.04, z).setVisible(true);
      if (warmingOverlays) {
        H.confetti?.setPosition(x, vy + 0.5, z).setVisible(true);
        H.hrBurst?.setPosition(x, vy, z).setVisible(true);
        H.flairBurst?.setPosition(x, vy, z).setVisible(true);
        H.vfxDust?.setPosition(x, Math.max(0.14, vy), z).setVisible(true);
        H.vfxSparks?.setPosition(x, vy, z).setVisible(true);
      }
    } else if (landVisible && G.batted) {
      H.landRing?.setPosition(G.batted.landPos[0], 0.06, G.batted.landPos[2]).setRotation(Math.PI / 2, t * 2, 0).setVisible(true);
    } else {
      H.landRing?.setVisible(false);
    }
    H.zoneFrame?.setVisible(pciVisible || aimVisible);

    // Skyline window flash on a target hit (guarded so steady-state allocates zero textures/materials)
    const win = (H.windows as AnyHandle[]) ?? [];
    const wantWindowFlash = warmingOverlays ? windowFlashed : G.windowFlash > performance.now() / 1000;
    if (wantWindowFlash !== windowFlashed && win.length && win[0]) {
      windowFlashed = wantWindowFlash;
      const winMat = wantWindowFlash ? WINDOW_FLASH_MAT : WINDOW_IDLE_MAT;
      win.forEach((w) => w?.setMaterial(winMat));
    }

    // Particle toggles
    const now = performance.now() / 1000;
    if (confettiUntil && now > confettiUntil) {
      H.confetti?.setVisible(false);
      confettiUntil = 0;
    }
    if (hrBurstUntil && now > hrBurstUntil) {
      H.hrBurst?.setVisible(false);
      hrBurstUntil = 0;
    }
    if (flairOnUntil && now > flairOnUntil) {
      H.flairBurst?.setVisible(false);
      flairOnUntil = 0;
    }
    if (flipbookDustUntil && now > flipbookDustUntil) {
      H.vfxDust?.setVisible(false);
      flipbookDustUntil = 0;
    }
    if (flipbookSparksUntil && now > flipbookSparksUntil) {
      H.vfxSparks?.setVisible(false);
      flipbookSparksUntil = 0;
    }

    if (warmingField) {
      if (warmPose !== null) {
        // Sample an independent clip directly. The held simulation, actor
        // blend clocks and gameplay grip solve remain on their opening pose.
        const pose = mocapGamePose("Sprint", warmPose * 0.12, true);
        for (const id of idolActors.keys()) driveIdolActor(id, pose);
      }
      stageDiamondField(H, FIELDER_IDS, G.cam.target, framesRendered);
    }
    if (el.catchPrompt) el.catchPrompt.classList.toggle("show", !!G.catchPrompt && G.phase === "batted");

    void dt;
  }

  /* ---------- Camera director ---------- */
  let qaBall: Vec3 | null = null;
  let qaRunT: number | null = null;
  let qaCam: { eye: Vec3; target: Vec3; fov: number } | null = null;
  let lastCamPhase: Phase = G.phase;
  let lastCamHalf: "top" | "bottom" = G.half;
  let lastSeqActive = false;
  function updateCamera(dt: number): void {
    const c = G.cam;
    const pk = park();
    let eye: Vec3 = c.eye;
    let target: Vec3 = c.target;
    let fov = 42;
    if (G.phase === "menu" || (G.over && G.phase === "gameover")) {
      c.mode = G.over ? "celebrate" : "menuOrbit";
      c.orbit += dt * (G.over ? 0.3 : 0.1);
      if (G.over) {
        eye = [Math.sin(c.orbit) * 16, 6.5, Math.cos(c.orbit) * 16 + 2];
        target = [0, 1.4, -4];
        fov = 44;
      } else {
        const r = pk.fenceCenter * 0.62;
        eye = [Math.sin(c.orbit) * r, 20 + Math.sin(c.orbit * 0.6) * 4, Math.cos(c.orbit) * r * 0.7 + 14];
        target = [0, 2, -18];
        fov = 40;
      }
    } else if (G.phase === "batted" && G.batted) {
      c.mode = "track";
      const bp = G.batted.pos;
      eye = [clamp(bp[0] * 0.22, -6, 6), 10.5, 17.5];
      target = [clamp(bp[0] * 0.35, -8, 8), 1.2, clamp(bp[2] * 0.32, -22, -10)];
      fov = 48;
    } else if (playerPitchingTurn() && (G.phase === "pitchSelect" || G.phase === "pitchMeter" || G.phase === "windup" || (G.phase === "pitch" && G.pitch && !G.pitch.swung))) {
      c.mode = "pitching";
      eye = [G.aim[0] * 2.2, 4.6, -27.5];
      target = [G.aim[0] * 0.5, 1.2, 2];
      fov = 47;
    } else {
      c.mode = "batting";
      const drift = clamp(presentedPci[0] * 0.9, -1.2, 1.2);
      const pitchPush = G.phase === "pitch" && G.pitch ? G.pitch.t * 1.4 : 0;
      // Frames the WHOLE batter and bat through the swing: the follow-through
      // tip reaches y≈2.4 m, x≈[-1.8, 0.5] — NDC extents stay under ±0.3 x /
      // ±0.65 y at fov 40°, ~3x inside the frustum at this 11.6 m standoff.
      eye = [drift - 0.5, 6.4 - pitchPush * 0.35, 11.6 - pitchPush * 0.8];
      target = [-0.5 + drift * 0.4, 1.28 + (G.pitch?.t ?? 0) * 0.1, -7.2];
      fov = 40;
    }
    // GU47 DIA-C1: broadcast sequences between plays. A new half-inning opens with the wide, a new at-bat (0-0 count) with
    // the walk-up; the home run and the park intro are started where they happen. Menus, the final whistle and every
    // interactive phase keep the game's own camera.
    if (G.phase !== "menu" && !G.over) {
      if (G.half !== lastCamHalf) playShot(halfInningShot());
      else if (G.phase === "between" && lastCamPhase !== "between" && G.balls === 0 && G.strikes === 0) playShot(walkupShot());
    }
    lastCamHalf = G.half;
    lastCamPhase = G.phase;
    const gameCam = G.phase === "menu" || G.over || G.phase === "windup" || G.phase === "pitch" || G.phase === "batted" || G.phase === "pitchSelect" || G.phase === "pitchMeter";
    const seq = holdPlay ? null : director.update(performance.now() / 1000, gameCam);
    if (seq) {
      c.mode = "sequence";
      eye = seq.pose.eye;
      target = seq.pose.target;
      fov = seq.pose.fov;
    }
    applyCineBars(seq?.bars ?? 0);
    if (!warmingWalkup && warmPose === null && !warmCamera) {
      applyShotDof(seq?.dof ?? false, seq ? Math.hypot(eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]) : 0);
    }
    // Reduced motion (PRD 6.3): entering or leaving a sequence is a cut, not an eased move.
    const cut = reducedMotion && (seq !== null) !== lastSeqActive;
    lastSeqActive = seq !== null;
    if (qaCam) {
      eye = qaCam.eye;
      target = qaCam.target;
      fov = qaCam.fov;
    }
    const k = qaCam || cut ? 1 : 1 - Math.pow(0.001, dt);
    c.eye = mix3(c.eye, eye, k);
    c.target = mix3(c.target, target, k);
    c.fov = lerp(c.fov, fov, k);
    const sh = qaCam ? ([0, 0, 0] as const) : lastImpactFrame.shakeOffset;
    const fovPunch = qaCam ? 0 : lastImpactFrame.fovDeltaDeg;
    const poseEye: Vec3 = [c.eye[0] + sh[0] * 0.22, c.eye[1] + sh[1] * 0.22, c.eye[2] + sh[2] * 0.14];
    const poseTarget: Vec3 = [c.target[0] + sh[0] * 0.08, c.target[1] + sh[1] * 0.08, c.target[2]];
    try {
      if (warmCamera && !warmingField && !qaCam) {
        (app as any).camera?.setPose?.({ position: warmCamera.eye, target: warmCamera.target, fov: warmCamera.fov });
        return;
      }
      (app as any).camera?.setPose?.({ position: poseEye, target: poseTarget, fov: clamp(c.fov - fovPunch * 0.45, 28, 62) });
      snapDiamondVsm(poseEye);
      if (G.phase === "batted" && G.batted && !G.batted.dead) {
        diamondV64.sampleCrackAndFlight(
          G.batted.pos,
          G.batted.vel,
          poseEye,
          performance.now() / 1000,
          false
        );
      }
    } catch {
      /* camera override best-effort */
    }
  }

  /* ---------- HUD ---------- */
  const hudCache: Record<string, string> = {};
  const setText = (elRef: HTMLElement | null, key: string, v: string) => {
    if (!elRef) return;
    if (hudCache[key] === v) return;
    hudCache[key] = v;
    elRef.textContent = v;
  };

  /* ---------- GU47 DIA-V2 outfield board ---------- */
  // The live linescore canvas on the scoreboard screen (read-only game values), repainted only on change and at most
  // 4 times a second, with a 2 s HOME RUN card (steady under reduced flash). Never on ?look=original.
  const boardThrottle = new BoardThrottle();
  function updateBoard(now: number): void {
    if (sceneCtx.variant !== "gu47") return;
    const board = boardTexture();
    if (!board) return;
    const model = boardModel({
      parkName: park().name,
      teams: { away: clubAbbr("player"), home: clubAbbr("cpu") },
      linescore: { away: G.linescore.player, home: G.linescore.cpu },
      runs: { away: G.score.player, home: G.score.cpu },
      hits: { away: G.hits.player, home: G.hits.cpu },
      inning: G.inning,
      inningsTotal: G.inningsTotal,
      half: G.half,
      balls: G.balls,
      strikes: G.strikes,
      outs: G.outs
    });
    const hr = homeRunPhase(now - boardHrAt, reducedFlash);
    if (!boardThrottle.due(now, model.key, hr)) return;
    board.paint(model, {
      accent: PARK_LOOKS[G.park].accent,
      font: '"DIN Pro", "Whitney", sans-serif',
      ...(G.park === "ivy" ? { background: "#173e2a" } : {})
    }, hr);
    boardThrottle.painted(now, model.key, hr);
  }

  function updateHud(dt: number): void {
    updateBoard(performance.now() / 1000);
    diamondV64.updateOutfieldBoard(
      clubAbbr("player"),
      clubAbbr("cpu"),
      G.score.player,
      G.score.cpu,
      G.inning,
      G.half,
      G.balls,
      G.strikes
    );
    const inGame = G.phase !== "menu" && !G.over;
    el.hud?.classList.toggle("on", inGame);
    renderLinescore();
    setText(el.count, "count", `${G.balls}-${G.strikes}`);
    countDots.b.forEach((d, i) => d?.classList.toggle("on", i < G.balls));
    countDots.s.forEach((d, i) => d?.classList.toggle("on", i < G.strikes));
    countDots.o.forEach((d, i) => d?.classList.toggle("on", i < G.outs));
    setText(el.inn, "inn", String(G.inning));
    setText(el.half, "half", G.half === "top" ? "▲" : "▼");
    baseDots.forEach((d, i) => d?.classList.toggle("on", G.bases[i] ?? false));
    const fc = fieldingClub();
    setText(el.matchup, "matchup", `${clubAbbr(battingTeamKey())} vs ${clubAbbr(battingIsPlayer() ? "cpu" : "player")}`);
    setText(el.pitcherRep, "prep", fc.rep.map((p) => PITCHES[p].short).join(" · "));
    if (el.pitchChip && performance.now() / 1000 > pitchChipHideAt) el.pitchChip.classList.remove("show");
    const showZone = (battingIsPlayer() && (G.phase === "pitch" || G.phase === "between" || G.phase === "windup") && G.mode !== "bullpen") || (playerPitchingTurn() && (G.phase === "pitchSelect" || G.phase === "pitchMeter"));
    el.zone?.classList.toggle("show", showZone);
    if (showZone) {
      const toPct = (zx: number, zy: number): [string, string] => [`${(clamp(zx, -1.3, 1.3) / 2.6 + 0.5) * 100}%`, `${(0.5 - clamp(zy, -1.3, 1.3) / 2.6) * 100}%`];
      const [pl, pt] = toPct(G.pci[0], G.pci[1]);
      if (el.pciDot) {
        el.pciDot.style.left = pl;
        el.pciDot.style.top = pt;
        el.pciDot.style.display = battingIsPlayer() && G.mode !== "bullpen" ? "" : "none";
      }
      const [al, at] = toPct(G.aim[0], G.aim[1]);
      if (el.aimDot) {
        el.aimDot.style.left = al;
        el.aimDot.style.top = at;
        el.aimDot.style.display = playerPitchingTurn() ? "" : "none";
      }
      if (el.pitchDot && G.pitch && G.phase === "pitch") {
        const pp = pitchPosAt(G.pitch, Math.min(G.pitch.t, 1));
        const [zx, zy] = zoneCoords(pp);
        const [dl, dt2] = toPct(zx, zy);
        el.pitchDot.style.left = dl;
        el.pitchDot.style.top = dt2;
        el.pitchDot.style.display = "";
      } else if (el.pitchDot && lastCross && performance.now() / 1000 < lastCrossUntil) {
        // C22: keep the crossing point on the zone for a moment after the pitch.
        const [dl, dt2] = toPct(lastCross[0], lastCross[1]);
        el.pitchDot.style.left = dl;
        el.pitchDot.style.top = dt2;
        el.pitchDot.style.display = "";
      } else if (el.pitchDot) {
        el.pitchDot.style.display = "none";
      }
    }
    // C9: on-screen pitch buttons during pitch selection and Bullpen reads.
    const padMode = playerPitchingTurn() && G.phase === "pitchSelect" ? "select" : G.mode === "bullpen" && G.phase === "pitch" && G.bullpen.guess === null ? "bullpen" : "";
    el.pitchPad?.classList.toggle("show", padMode !== "");
    if (padMode && el.pitchPad) {
      const rep = clubById(G.playerClub).rep;
      const labels = padMode === "select" ? [0, 1, 2, 3].map((i) => PITCHES[rep[i % rep.length]!].short) : PITCH_KEYS.map((k) => PITCHES[k].short);
      const active = padMode === "select" ? G.selPitch : G.bullpen.guess;
      el.pitchPad.querySelectorAll<HTMLButtonElement>("[data-pitch-idx]").forEach((b, i) => {
        const label = labels[i] ?? "";
        if (b.textContent !== label) b.textContent = label;
        const id = padMode === "select" ? rep[i % rep.length] : PITCH_KEYS[i];
        b.classList.toggle("active", id === active);
      });
    }
    el.meter?.classList.toggle("show", G.phase === "pitchMeter");
    if (el.needle && G.phase === "pitchMeter") el.needle.style.left = `${G.meterNeedle * 100}%`;
    if (el.contact && performance.now() / 1000 > contactHideAt) el.contact.classList.remove("show");
    el.derbyCard?.classList.toggle("show", G.mode === "derby");
    if (G.mode === "derby") {
      setText(el.derbyHr, "dhr", String(G.derby.hrs));
      setText(el.derbyOuts, "douts", String(G.derby.outs));
      setText(el.derbyLong, "dlong", G.derby.longest > 0 ? `${G.derby.longest} FT` : "—");
      setText(el.derbyTotal, "dtotal", String(G.derby.totalFt));
    }
    el.bullpenCard?.classList.toggle("show", G.mode === "bullpen");
    if (G.mode === "bullpen") {
      setText(el.bullpenScore, "bps", `${G.bullpen.correct}/${Math.max(1, G.bullpen.round)}`);
      setText(el.bullpenStreak, "bpst", String(G.bullpen.streak));
      setText(el.bullpenRound, "bpr", String(Math.min(12, G.bullpen.round + 1)));
    }
    // Banner timers count real seconds, not frames (C14).
    if (G.bannerT > 0) {
      G.bannerT -= dt;
      if (G.bannerT <= 0) el.banner?.classList.remove("show");
    }
    if (G.msgT > 0) {
      G.msgT -= dt;
      if (G.msgT <= 0) el.msg?.classList.remove("show");
    }
  }

  /* ---------- Menus ---------- */
  function buildMenuDom(): void {
    if (el.menuParks) {
      el.menuParks.innerHTML = PARK_ORDER.map((id) => `<button type="button" class="pill${id === G.park ? " active" : ""}" data-park-id="${id}">${PARKS[id].short}</button>`).join("");
      el.menuParks.querySelectorAll<HTMLButtonElement>("[data-park-id]").forEach((b) => b.addEventListener("click", () => setPark(b.dataset.parkId as ParkId)));
    }
    if (el.menuClubs) {
      el.menuClubs.innerHTML = CLUBS.map(
        (c) =>
          `<button type="button" class="club-card${c.id === G.playerClub ? " active" : ""}" data-club="${c.id}"><div class="cc-name"><span class="cc-dot" style="background:${c.color}"></span>${c.name}</div><div class="cc-tag">${c.tag}</div><div class="cc-rep">${c.rep.map((p) => PITCHES[p].short).join(" · ")} · PWR ${(c.power * 100) | 0} · CON ${(c.contact * 100) | 0}</div></button>`
      ).join("");
      el.menuClubs.querySelectorAll<HTMLButtonElement>("[data-club]").forEach((b) =>
        b.addEventListener("click", () => {
          G.playerClub = b.dataset.club ?? G.playerClub;
          el.menuClubs?.querySelectorAll(".club-card").forEach((x) => x.classList.toggle("active", (x as HTMLElement).dataset.club === G.playerClub));
          const others = CLUBS.filter((c) => c.id !== G.playerClub);
          G.cpuClub = others[Math.floor(G.rng() * others.length)]!.id;
          applyUniforms();
          cue("uiClick");
        })
      );
    }
    if (el.studioColors) {
      el.studioColors.innerHTML = STUDIO_COLORS.map((c) => `<button type="button" class="pill${c.color === G.studio.color ? " active" : ""}" data-sc="${c.id}" style="border-color:${c.color}55">${c.label}</button>`).join("");
      el.studioColors.querySelectorAll<HTMLButtonElement>("[data-sc]").forEach((b) =>
        b.addEventListener("click", () => {
          const c = STUDIO_COLORS.find((x) => x.id === b.dataset.sc);
          if (c) {
            G.studio.color = c.color;
            applyUniforms();
            el.studioColors?.querySelectorAll("[data-sc]").forEach((x) => x.classList.toggle("active", (x as HTMLElement).dataset.sc === c.id));
            cue("uiClick");
          }
        })
      );
    }
    if (el.studioBats) {
      el.studioBats.innerHTML = STUDIO_BATS.map((b2) => `<button type="button" class="pill${b2.id === G.studio.bat ? " active" : ""}" data-sb="${b2.id}">${b2.label}</button>`).join("");
      el.studioBats.querySelectorAll<HTMLButtonElement>("[data-sb]").forEach((b) =>
        b.addEventListener("click", () => {
          G.studio.bat = b.dataset.sb ?? G.studio.bat;
          applyUniforms();
          el.studioBats?.querySelectorAll("[data-sb]").forEach((x) => x.classList.toggle("active", (x as HTMLElement).dataset.sb === G.studio.bat));
          cue("uiClick");
        })
      );
    }
    if (el.studioFlair) {
      el.studioFlair.innerHTML = STUDIO_FLAIR.map((f) => `<button type="button" class="pill${f.id === G.studio.flair ? " active" : ""}" data-sf="${f.id}">${f.label}</button>`).join("");
      el.studioFlair.querySelectorAll<HTMLButtonElement>("[data-sf]").forEach((b) =>
        b.addEventListener("click", () => {
          G.studio.flair = b.dataset.sf ?? G.studio.flair;
          el.studioFlair?.querySelectorAll("[data-sf]").forEach((x) => x.classList.toggle("active", (x as HTMLElement).dataset.sf === G.studio.flair));
          cue("uiClick");
          fireFlair();
        })
      );
    }
    document.querySelectorAll<HTMLButtonElement>(".mode-card[data-mode]").forEach((b) => {
      b.classList.toggle("active", b.dataset.mode === G.pendingMode);
      b.addEventListener("click", () => {
        G.pendingMode = (b.dataset.mode as ModeId) ?? "quick";
        document.querySelectorAll<HTMLButtonElement>(".mode-card[data-mode]").forEach((x) => x.classList.toggle("active", x === b));
        if (G.pendingMode === "studio") el.studioSection?.scrollIntoView({ behavior: "smooth", block: "center" });
        if (G.pendingMode === "classic" && !G.classic) startClassicBracket();
        renderBracket();
        cue("uiClick");
      });
    });
    el.menuDiff?.querySelectorAll<HTMLButtonElement>("[data-diff]").forEach((b) => {
      b.classList.toggle("active", b.dataset.diff === G.diff);
      b.addEventListener("click", () => {
        G.diff = (b.dataset.diff as DiffId) ?? "pro";
        el.menuDiff?.querySelectorAll("[data-diff]").forEach((x) => x.classList.toggle("active", x === b));
        cue("uiClick");
      });
    });
  }

  /* ---------- Wiring ---------- */
  window.addEventListener(
    "click",
    (e) => {
      const target = e.target as HTMLElement | null;
      if (target && target.closest("button")) {
        (target.closest("button") as HTMLButtonElement).blur();
      }
    },
    true
  );

  const syncAutoBtn = (): void => {
    if (!el.tbAuto) return;
    el.tbAuto.classList.toggle("active", G.autopilot);
    el.tbAuto.textContent = G.autopilot ? "Auto: ON" : "Auto";
  };
  syncAutoBtn();

  el.tbQuick?.addEventListener("click", () => startMode("quick"));
  el.tbDerby?.addEventListener("click", () => startMode("derby"));
  // C19: mute toggle, remembered across visits.
  let muted = false;
  try {
    muted = localStorage.getItem("aura-diamond-3d.muted") === "1";
  } catch {
    /* storage unavailable */
  }
  const syncMute = (): void => {
    try {
      (audio as any).setMuted?.(muted);
    } catch {
      /* audio is best-effort */
    }
    if (el.tbMute) {
      el.tbMute.textContent = muted ? "Sound: Off" : "Sound: On";
      el.tbMute.setAttribute("aria-pressed", String(muted));
    }
  };
  syncMute();
  el.tbMute?.addEventListener("click", () => {
    muted = !muted;
    try {
      localStorage.setItem("aura-diamond-3d.muted", muted ? "1" : "0");
    } catch {
      /* storage unavailable */
    }
    syncMute();
  });
  el.pitchPad?.querySelectorAll<HTMLButtonElement>("[data-pitch-idx]").forEach((b) => {
    b.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      touchPitchPress = Number(b.dataset.pitchIdx);
    });
  });

  const toggleAutopilot = (): void => {
    G.autopilot = !G.autopilot;
    autoWatch.reset();
    autoMenuT = 0;
    syncAutoBtn();
    showBanner(G.autopilot ? "CPU AUTOPILOT ON" : "MANUAL CONTROLS ACTIVE", 1.4);
    cue("uiClick");
  };
  el.tbAuto?.addEventListener("click", toggleAutopilot);
  el.tbMenu?.addEventListener("click", () => {
    if (el.menu?.classList.contains("hidden")) openMenu();
    else closeMenu();
    cue("uiClick");
  });
  document.querySelectorAll<HTMLButtonElement>(".aura3d-top-bar [data-park]").forEach((b) => {
    b.classList.toggle("active", b.dataset.park === G.park);
    b.addEventListener("click", () => setPark(b.dataset.park as ParkId));
  });
  el.menuPlay?.addEventListener("click", () => startMode(G.pendingMode));
  el.menuClose?.addEventListener("click", closeMenu);
  window.addEventListener("keydown", (e) => {
    if (e.code === "Escape") {
      if (el.menu?.classList.contains("hidden")) openMenu();
      else closeMenu();
    }
    // P toggles hands-free autoplay (the CPU bats, pitches and fields for the player's club).
    if (e.code === AUTOPLAY_TOGGLE_KEY && !e.repeat) toggleAutopilot();
  });

  buildMenuDom();
  applyUniforms();

  const urlPark = params.get("park") as ParkId | null;
  if (urlPark && PARKS[urlPark]) setPark(urlPark);
  const urlMode = params.get("mode") as ModeId | null;
  const validModes: ModeId[] = ["quick", "derby", "bullpen", "classic", "studio"];
  const initialMode: ModeId = urlMode && validModes.includes(urlMode) ? urlMode : "quick";
  // Autoplay never waits on the menu: `?menu=1&autoplay=1` still starts play by itself.
  if (params.get("menu") === "1" && !G.autopilot) {
    openMenu();
  } else {
    startMode(initialMode);
  }

  // Wait for all GLB assets and textures to finish loading before marking ready or ticking simulation
  // A1: the shared loading helper tracks readiness and exposes progress as a data attribute (no visible UI).
  const loading = createLoadingProgress({ element: document.getElementById("boot-loading") ?? undefined, onProgress: (f) => { document.body.dataset.aura3dLoading = f.toFixed(2); } });
  loading.set(0.25, "scene");
  void loading.track(Promise.resolve((app as any).ready?.()), 1, "assets").then(async () => {
    // Idol pass (lessons R2, artifacts/idol/FIRST-SECONDS.md): every park GLB (athletes, scoreboard, landmarks) is mounted by
    // now; settle the HDRI, the Idol texture upgrades and their program variants before the sim ticks or the loading screen
    // hides, so the first pitch never lands on a frozen clear-colour frame while programs compile.
    loading.set(0.95, "warming");
    mountDirt();
    warmResult = await warmPrograms(app as any, { environmentTimeoutMs: 4500, textureTimeoutMs: 5500, maxFrames: 8 });
    await warmContactVariants();
    loading.done("ready");
    // A2: publish `backendSelection` and `readiness` for `?diag=1` and the QA hooks.
    void publishBackendReport(app as any, (window as any).__AURA3D_GAME_DIAMOND__ ?? undefined);
    updateActors(0.016, simTime);
    updateCamera(0.016);
    updateHud(0.016);
    appReady = true;
    if (holdPlay) {
      simLoop.manual = true;
      (window as any).__AURA_DIAMOND_HOLD__ = { frames: 0 };
    }
    document.body.dataset.aura3dReady = "true";
    document.querySelector("#app canvas")?.setAttribute("data-ready", "true");
  });

  /* ---------- QA hooks (?qa=1 only) ---------- */
  function qaHooks(): Record<string, unknown> {
    const runUntil = (done: () => boolean, max = 6000): number => {
      let n = 0;
      while (!done() && n < max) {
        simLoop.advance(1);
        n++;
      }
      return n;
    };
    return {
      /**
       * Deliver one CPU pitch to the player with the sim stepped by hand, press swing when the timing error would be `offset`
       * seconds (negative = early), or take the pitch when `offset` is null. With `aimAtBall` the contact point is put on
       * the ball's crossing point first (what a player who reads the pitch does with the stick). Returns what the game decided.
       */
      qaSwingAt: (offset: number | null, aimAtBall = false) => {
        const wasManual = simLoop.manual;
        simLoop.manual = true;
        try {
          runUntil(() => G.phase === "between" || G.over);
          if (G.over || !battingIsPlayer()) return { error: "player not batting", phase: G.phase, half: G.half };
          const before = { balls: G.balls, strikes: G.strikes, outs: G.outs };
          G.lastGrade = "";
          G.lastTimingErr = null;
          cpuChoosePitch();
          const p = G.pitch!;
          const cross = pitchPosAt(p, 1);
          if (aimAtBall) {
            const [zx, zy] = zoneCoords(cross);
            G.pci = [clamp(zx, -1.3, 1.3), clamp(zy, -1.3, 1.3)];
          }
          let pressed = offset === null;
          runUntil(() => {
            if (p.resolved || G.pitch !== p) return true;
            if (!pressed && (G.phase === "windup" || G.phase === "pitch")) {
              // Press on the step where the bat would arrive `offset` seconds after the ball (one step = SIM_STEP).
              const toPlane = timeToContactPlane(G.phase, G.phaseT + SIM_STEP, G.phase === "pitch" ? p.t + SIM_STEP / p.flightSec : p.t, p.flightSec);
              if (swingTimingError(toPlane) >= (offset ?? 0) - SIM_STEP / 2) {
                edges.swing = true;
                pressed = true;
              }
            }
            return false;
          }, 4000);
          return { offset, aimAtBall, pitch: p.spec.name, inZone: inZone(cross), grade: G.lastGrade || null, timingErrMs: G.lastTimingErr === null ? null : Math.round(G.lastTimingErr * 1000), planned: G.batted?.plannedOutcome ?? null, before, after: { balls: G.balls, strikes: G.strikes, outs: G.outs }, phase: G.phase };
        } finally {
          simLoop.manual = wasManual;
        }
      },
      qaFinish: (playerWon: boolean) => {
        endGame(playerWon, `final after ${G.inning}`);
      },
      qaStep: (n: number) => simLoop.advance(n),
      /** Cap and belt heights above each athlete's ground point, and their horizontal offset (metres). */
      qaKit: () =>
        Object.fromEntries(
          KIT_OWNERS.map((id) => {
            const st = athleteState[id];
            const cap = H[`${id}-cap`]?.position as Vec3 | undefined;
            const belt = H[`${id}-belt`]?.position as Vec3 | undefined;
            const rel = (v: Vec3 | undefined) => (v && st ? { up: Number((v[1] - st.pos[1]).toFixed(3)), off: Number(Math.hypot(v[0] - st.pos[0], v[2] - st.pos[2]).toFixed(3)) } : null);
            return [id, { cap: rel(cap), belt: rel(belt), visible: kitVisible.get(id) ?? null }];
          })
        ),
      qaLayout: () => ({ crowd0: crowdPlacements(park())[0], drawCalls: (app as any).diagnostics?.()?.drawCalls ?? null })
    };
  }

  /* ---------- Autoplay loop (src/autoplay.ts) ---------- */
  const autoplayParkPinned = params.get("park") !== null;
  const autoWatch = new AutoplayWatchdog();
  let autoMenuT = 0;
  /**
   * Last-resort autoplay watchdog: the progress signature covers the phase, the count, outs, score, the pitch number and
   * the ball in flight; if none of it moves for AUTOPLAY_STALL_SEC the play is cleared back to the next pitch.
   */
  function autoplayWatch(h: number): void {
    const b = G.batted;
    const sig = `${G.mode}|${G.phase}|${G.inning}${G.half}|${G.outs}|${G.balls}-${G.strikes}|${G.score.player}-${G.score.cpu}|${G.pitchNo}|${G.gameNo}|${b && !b.dead ? b.pos.map((v) => v.toFixed(1)).join(",") : ""}|${G.pitch ? G.pitch.t.toFixed(2) : ""}`;
    if (!autoWatch.note(sig, h) || G.phase === "gameover") return;
    tick("autoplay: play reset after a stall", "warning");
    G.pitch = null;
    G.batted = null;
    G.catchPrompt = null;
    G.runnersAnim = [];
    G.batterRunning = false;
    setPhase("between");
  }

  /* ---------- Main loop ---------- */
  /** One fixed 1/120 s simulation step (C14): the phase machine, the PCI and the swing clock. */
  function simStep(h: number): void {
    simTime += h;
    // `?finishAfter=<sec>` (src/autoplay.ts): end the match on its current score after that much live play, card held.
    if (qaFinishAfter !== null && !G.over && G.phase !== "menu" && G.phase !== "gameover") {
      qaPlayT += h;
      if (qaPlayT >= qaFinishAfter) {
        const { player, cpu } = G.score;
        endGame(G.mode === "derby" || G.mode === "bullpen" || player === cpu ? null : player > cpu, `final after ${G.inning}`);
      }
    }
    // Autoplay never sits on the menu: after a beat it starts the pending mode.
    if (G.phase === "menu" && isAutopilotActive()) {
      autoMenuT += h;
      if (autoMenuT >= AUTOPLAY_MENU_SEC) {
        autoMenuT = 0;
        startMode(G.pendingMode);
      }
    }
    if (G.phase !== "menu") {
      switch (G.phase) {
        case "between": stepBetween(h); break;
        case "windup": stepWindup(h); break;
        case "pitch": stepPitch(h); break;
        case "batted": stepBatted(h); break;
        case "runners": stepRunners(h); break;
        case "pitchSelect": stepPitchSelect(h); break;
        case "pitchMeter": stepPitchMeter(h); break;
        case "gameover":
          G.phaseT += h;
          // Autoplay: the results card holds ~3 s, then the next ballpark (or the pinned `?park=`) plays the same mode.
          if (autoplayLeavesResults(G.phaseT, isAutopilotActive(), qaFinishAfter !== null)) {
            setPark(nextAutoplayPark(G.park, autoplayParkPinned));
            startMode(G.mode);
          }
          break;
        default: break;
      }
      if (isAutopilotActive()) autoplayWatch(h);
      // PCI move (batting phases)
      if (battingIsPlayer() && (G.phase === "between" || G.phase === "windup" || G.phase === "pitch")) {
        const [ax, ay] = getManualMoveAxis();
        if (Math.abs(ax) > 0.01 || Math.abs(ay) > 0.01) lastManualInputAt = simTime;
        G.pci = [clamp(G.pci[0] + ax * h * 1.7, -1.3, 1.3), clamp(G.pci[1] + ay * h * 1.7, -1.3, 1.3)];
      }
    }
    stepSwingClock(h);
    consumeEdges();
    presenter.afterStep();
  }

  const simLoop = createFixedStepLoop({ step: (h) => simStep(h), stepSeconds: SIM_STEP, maxCatchUpSteps: 6, maxFrameSeconds: 0.05 });
  /** Sim clock in ms: real frame time, slowed during hit-stop. */
  let simClockMs = 0;

  /** C10: the sim waits while the menu is open over a live game or the tab is hidden. */
  const simPaused = (): boolean =>
    (typeof document !== "undefined" && document.hidden) || (!(el.menu?.classList.contains("hidden") ?? true) && G.phase !== "gameover" && G.phase !== "menu");

  const qaMode = params.get("qa") === "1";
  let lastEvidenceAt = -Infinity;

  app.onFrame(({ dt: rawDt }) => {
    const dt = clamp(rawDt, 0.001, 0.05);
    const now = performance.now() / 1000;
    framesRendered += 1;
    if (holdPlay && appReady) (window as any).__AURA_DIAMOND_HOLD__.frames += 1;

    if (!appReady) {
      updateActors(0.016, simTime);
      updateCamera(0.016);
      updateHud(0.016);
      return;
    }

    input.update(dt);
    lastImpactFrame = impactRig.step(dt);
    captureEdges();
    if (simPaused()) {
      consumeEdges();
    } else if (!simLoop.manual) {
      simClockMs += (lastImpactFrame.frozen ? Math.max(dt * 0.08, lastImpactFrame.simDt) : dt) * 1000;
      simLoop.tick(simClockMs);
    }

    // Evidence (and the per-frame grip probe that feeds it) is built at 4 Hz, or every frame with ?qa=1 (C12).
    evidenceDue = qaMode || now - lastEvidenceAt >= 0.25;
    updateActors(dt, simTime);
    getActiveDiamondLiving()?.step(
      dt,
      simTime,
      { crowd: H.livingCrowd, flock: H.livingFlock },
      Boolean(sceneCtx.reducedMotion)
    );
    updateDirt(dt);
    updateCamera(dt);
    // HUD timers run on wall-clock seconds (capped at 1 s for a stalled tab), not on the clamped sim frame.
    updateHud(clamp(rawDt, 0, 1));
    touchControls?.update?.();
    justPressedKeys.clear();
    if (!evidenceDue) return;
    lastEvidenceAt = now;

    const p = G.pitch;
    const evidence = {
      route: "showcase-aura-diamond-3d",
      engine: "@aura3d/engine",
      ready: appReady && framesRendered > 2,
      framesRendered,
      autopilot: G.autopilot,
      look: park().look,
      // GU47 (WP-18): which look is mounted, on which quality tier and with which sky.
      lookVariant: sceneCtx.variant,
      lookTier: sceneCtx.tier,
      lookSky: sceneCtx.skyMode,
      // DIA-C1 QA: the running broadcast sequence and how many of each played (>= 4 per QA match).
      sequence: { active: director.active, played: { ...director.played } },
      mode: G.mode,
      phase: G.phase,
      cameraMode: G.cam.mode,
      park: G.park,
      gravity: park().gravity,
      inning: G.inning,
      half: G.half,
      outs: G.outs,
      count: `${G.balls}-${G.strikes}`,
      bases: [...G.bases],
      score: { ...G.score },
      pitchType: p?.spec.name ?? null,
      pitchMph: p ? Number(p.mph.toFixed(1)) : null,
      pitchT: p ? Number(p.t.toFixed(3)) : null,
      pci: [Number(G.pci[0].toFixed(3)), Number(G.pci[1].toFixed(3))],
      aim: [Number(G.aim[0].toFixed(3)), Number(G.aim[1].toFixed(3))],
      selPitch: G.selPitch,
      lastGrade: G.lastGrade,
      lastTimingErrMs: G.lastTimingErr !== null ? Number((G.lastTimingErr * 1000).toFixed(1)) : null,
      exitVelo: G.lastEV ? Number(G.lastEV.toFixed(1)) : null,
      launchDeg: G.lastLA ? Number(G.lastLA.toFixed(1)) : null,
      lastDistFt: G.lastDistFt,
      derbyOuts: G.derby.outs,
      derbyHrs: G.derby.hrs,
      derbyLongest: G.derby.longest,
      bullpen: { round: G.bullpen.round, correct: G.bullpen.correct, streak: G.bullpen.streak, bestStreak: G.bullpen.bestStreak },
      classic: G.classic ? { round: G.classic.round, alive: G.classic.alive, champion: G.classic.champion } : null,
      clubs: { player: G.playerClub, cpu: G.cpuClub },
      difficulty: G.diff,
      over: G.over,
      result: G.result,
      bat: {
        position: [...batState.position],
        socketed: batState.socketed,
        socketStage: batSocket.stage,
        socketError: batSocket.error,
        swingT: batState.swingT,
        poseApplied: batState.poseApplied,
        poseError: batState.poseError,
        bones: batState.bones,
        solverJoints: batState.solverJoints,
        solverActor: batState.solverActor,
        sockFit: batState.sockFit,
        animState: batState.animState,
        knobWorld: batState.knobWorld ? [...batState.knobWorld] : null,
        knobToHand: batState.knobToHand
      },
      swing: {
        phase: swingEvidence.phase,
        t: swingEvidence.t,
        dur: swingEvidence.dur,
        batTipWorld: [...swingEvidence.batTipWorld],
        palmWorld: [...swingEvidence.palmWorld],
        sweetVelocity: swingEvidence.sweetVel.map((v) => Number(v.toFixed(2))),
        lastContact: swingEvidence.lastContact,
        sweetSpotWorld: [...swingEvidence.sweetWorld],
        predictedContactWorld: [...swingDrive.predictedBallWorld],
        // Only meaningful mid-swing: a resolved flag carried from a finished
        // swing must not read as "contact met" while the batter is back in stance.
        contactMet: swingDrive.active && swingDrive.resolved
      },
      ball: {
        position: G.lastBallPos.map((n) => Number(n.toFixed(3))),
        inPlay: G.phase === "batted" && Boolean(G.batted && !G.batted.dead)
      },
      athleteClips: Object.fromEntries(lastClipByActor.entries()),
      athletes: Object.fromEntries(
        Object.entries(athleteState).map(([k, v]) => [
          k,
          {
            pos: v.pos.map((n) => Number(n.toFixed(3))),
            yaw: Number(v.yaw.toFixed(3)),
            clip: lastClipByActor.get(k) ?? "Crouch_Idle_Loop"
          }
        ])
      ),
      eventLog: eventLog.snapshot(),
      deterministic: { rng: "lcg-32", seed: G.seed + G.gameNo * 7919 },
      audio: (audio as any).evidence ? { unlocked: (audio as any).evidence.unlocked, cueCount: (audio as any).evidence.cueCount, playedCueCount: (audio as any).evidence.playedCueCount } : null,
      v64: diamondV64.telemetry(),
      touch: touchControls?.evidence?.() ?? null
    };
    publishBeacon(evidence);
  });

  // GU47 QA crops (E-I crop contract): infield, outfield-wall, board, batter and sky rects, recomputed from the current
  // broadcast camera every time the steady-state capture asks (a function, so they follow the camera).
  // Standard QA hooks (window.__AURA_AURA_DIAMOND_3D__: ready, state, frame, pixels, info) with the crops as an extra;
  // the steady-state capture reads crops from every `__AURA_<NAME>__` hook.
  {
    const crops = () => {
      const canvas = document.querySelector("#app canvas") as HTMLCanvasElement | null;
      const aspect = canvas && canvas.clientHeight > 0 ? canvas.clientWidth / canvas.clientHeight : window.innerWidth / Math.max(1, window.innerHeight);
      return diamondCrops(park(), { eye: G.cam.eye, target: G.cam.target, fov: G.cam.fov }, aspect);
    };
    installQaHooks("aura-diamond-3d", {
      ready: () => appReady && framesRendered > 2,
      app: () => app as any,
      state: () => ({ mode: G.mode, phase: G.phase, park: G.park, lookVariant: sceneCtx.variant, inning: G.inning, half: G.half, outs: G.outs, balls: G.balls, strikes: G.strikes, bases: [...G.bases], score: { ...G.score } }),
      extras: { crops }
    });
  }

  {
    (window as any).__AURA3D_GAME_DIAMOND__ = {
      start: (m: ModeId) => startMode(m),
      setPark,
      triggerSwing,
      holdSwingAt: (t: number | null) => { if (t === null) { swingDrive.hold = null; return; } triggerSwing(0.84); swingDrive.hold = t; },
      gripProbe,
      /** QA: show the walk-up (batter stepping) or the run to first, to frame those states from the owner's camera. */
      qaWalk: (sec: number) => {
        G.batterStepTimer = sec;
      },
      qaRun: (on: boolean) => {
        qaRunT = on ? 0 : null;
      },
      /** QA: every batter joint's world matrix (skeleton frame) plus the node transform, so a spec can skin the mesh on the CPU and measure the drawn hand. */
      jointMatrices: (names: string[]) => {
        const actor = H.batter?.animation as { socket?: (b: string) => { valid: boolean; worldMatrix: (o?: Float32Array) => Float32Array } } | undefined;
        const st = athleteState["batter"];
        if (!actor?.socket || !st) return null;
        const mats: Record<string, number[] | null> = {};
        for (const n of names) {
          const sock = actor.socket(n);
          mats[n] = sock.valid ? Array.from(sock.worldMatrix()) : null;
        }
        return { mats, pos: st.pos, yaw: st.yaw, s: batSocket.s, n: batSocket.n };
      },
      predictedContact: () => [...swingDrive.predictedBallWorld] as Vec3,
      setQaBall: (v: Vec3 | null) => {
        qaBall = v;
      },
      /** QA: which half is batting (`bottom` puts the CPU club at bat, to frame the AI batter). */
      setHalf: (h: "top" | "bottom") => {
        G.half = h;
      },
      setCamOverride: (o: { eye: Vec3; target: Vec3; fov: number } | null) => {
        qaCam = o;
      },
      state: () => ({ mode: G.mode, phase: G.phase, park: G.park, inning: G.inning, half: G.half, score: { ...G.score }, outs: G.outs, bases: [...G.bases], balls: G.balls, strikes: G.strikes, pitchNo: G.pitchNo, hits: { ...G.hits }, gameNo: G.gameNo, over: G.over, autopilot: G.autopilot, autoplayRecoveries: autoWatch.recoveries, simTime, lastGrade: G.lastGrade, lastEV: G.lastEV, lastDistFt: G.lastDistFt, batted: G.batted ? { outcome: G.batted.outcome, planned: G.batted.plannedOutcome, dead: G.batted.dead } : null }),
      ...(qaMode ? qaHooks() : {})
    };
  }
  // C18: the second boot block that started `?mode=` a second time (and ignored `?menu=1`) is gone; the URL is read once above.

  // Boot flourish
  setTimeout(() => {
    if (G.phase === "menu") showMsg("AURA DIAMOND 3D", "SIX BALLPARKS — ONE CROWN", 3.2);
  }, 600);
}

if (typeof window !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
}
