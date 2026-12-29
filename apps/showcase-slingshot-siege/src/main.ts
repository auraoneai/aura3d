/**
 * Slingshot Siege — route entry.
 *
 * Wires the scene pool, standalone physics.world sim, slingshot input,
 * camera state machine, DOM HUD shell, persistence, demo mode and evidence
 * globals into one frame loop. All dynamic pose state flows through
 * `app.nodes` handles — no setScene remounts.
 */
import {
  createGameApp,
  material,
  type AuraModelMaterialHandle,
  type AuraModelMaterialOverride,
  type AuraOutputOptions,
  type AuraRuntimeNodeHandle,
  type AuraSceneSnapshot,
  type AuraTrailHandle,
  type AuraVec3
} from "@aura3d/engine";
import { labAppOptions, readLabFlags } from "../../showcase-port-shared/lab-flags";
import { MotionComfort } from "../../../examples/shared/motion-comfort";
import { createLoadingProgress } from "../../showcase-port-shared/loading-progress";
import { AMMO, type AmmoId } from "./game/ammo";
import { siegeAudio } from "./game/audio";
import { SiegeHud, starRating, type ModeId } from "./game/hud";
import {
  assignPoolSlots,
  fitHalfWidth,
  flightPoseEulerZYX,
  orbitAround,
  quatToEulerZYX,
  raiderPoseEulerZYX,
  rotQ,
  type PoolSlot
} from "./game/layout";
import { CHAPTERS, isLevelUnlocked, levelById, LEVELS, type LevelSpec } from "./game/levels";
import { SiegeSim, groundTopAt, linearSpeed2, onLand, type VisualUpdate } from "./game/sim";
import type { SiegeMaterialId } from "./game/materials";
import { DECOR_COLLIDERS, FLAG_MAST } from "./game/decorLayout";
import {
  PULL_MAX, SLING_REST, createAutopilot, launchVelocity, pouchAt, solveDraw, type AimSolution
} from "./game/autopilot";
import {
  ALL_FAR_PIECES, ammoGullLook, barrelNodeId, bladeNodeId, blastNodeId, blockLook, blockNodeId, buildScene,
  cliffRockMaterial, crateNodeId, debrisLook, debrisNodeId, dotNodeId, farPieceNodeId, getSeaWaterHandle, getSiegeV64Runtime, gullPartId, millHubNodeId, millPoleNodeId,
  plankNodeId, plumeNodeId, pooledNodeIds, projectileNodeId, PROP_IDS, POOL, SEA_LEVEL, seaGloss, SLING_IDS,
  SOLID_BLOCK_MATERIALS, solidBlockMaterial, type SierraWaterHandle
} from "./game/stage";
import { BlockInstancePool, PropInstancePool } from "./game/blockInstances";
import { islandSurface, warmIslandViews } from "./art/surfaces";
import { coastalSeaSpec, elasticBandMaterial } from "./game/shaders";
import { sanitizeRenderParams } from "./game/urlGuard";
import { SettlingDebris } from "../../showcase-port-shared/settlingDebris";
import { GROUND_DEBRIS_LIMIT, GROUND_DEBRIS_NODE_ID, GroundHitWatch, blastDebris, breakDebris, groundDebrisLimit } from "./game/groundDebris";
import { AMMO_TRAIL_COLOR, FlipbookBurstController, SIEGE_VFX, abilityPreset, breakPreset, registerSiegeVfx } from "./game/vfx";
import {
  SiegeImpactChunkPool,
  stepCoastalSeagullFlock,
  stepImpactShockwaves,
  triggerImpactShockwave
} from "./game/coastalVisuals";
import { SiegeDestructibleStructure } from "./game/destructible";
import { chapterLook, sunDirection, useOriginalLook } from "./game/look";
import { buildSceneOriginal } from "./game/stageOriginal";
import { SIGN_PARK, signTextNodeId, signTextPlacement } from "./game/sign";
import {
  INTRO_SECONDS, QA_WORLD_BOXES, bandChanged, boxCorners, introEnabled, introShot, releaseKick, screenCrop, tiltShiftBand,
  type QaCrop, type TiltShiftBand
} from "./game/presentation";
import { installBlackFrameGuard } from "@aura3d/debug";
import {
  createAutoplayHarness,
  createGradingLut,
  createImpactRig,
  createSnapshotInterpolator,
  installGameBeacon,
  readAutoplayFlag,
  warmPrograms
} from "@aura3d/engine/game";
import { BIRD_NODES, WINDMILL_SAILS_ID, birdFlapAngle, birdWingIds, birdWingPoses, raiderWobble, windmillSailPose } from "./art/idolModels";
import { createWorkerRendererWorker } from "@aura3d/engine/worker";

sanitizeRenderParams();
installBlackFrameGuard();

// ---------------------------------------------------------------- params --

const params = new URLSearchParams(location.search);
const DEMO = params.get("demo") === "1" || params.get("demo") === "true";
// `?autoplay=1` (alias `?autopilot=1` / `?demo=1`): standardized 5.7.0 reader from `@aura3d/engine/game`.
let autoPlay = readAutoplayFlag(params) || DEMO;
let appReady = false;
const SEED = (Number(params.get("seed")) || 0x51e9e) >>> 0;
const START_LEVEL = Math.min(Math.max(0, Number(params.get("level")) || 0), LEVELS.length - 1);
const REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches || params.get("still") === "1";
/** `?ao=0`: evidence switch for the AO-on/off capture pair (LIGHT-06). */
const AO = params.get("ao") !== "0";
/** `?surfaces=0` opts out; WP-12 enables CC0 sand/turf/wet-rock grain detail maps by default. */
const SURFACES = params.get("surfaces") !== "0";

// ---------------------------------------------------------- persistence --

interface Persisted { stars: Record<number, number>; bandColor: string; flagColor: string; bestLevel: number }
const STORE_KEY = "slingshot-siege-v1";
function loadPersisted(): Persisted {
  const base: Persisted = { stars: {}, bandColor: "#d94f30", flagColor: "#ff4d5a", bestLevel: 0 };
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) return Object.assign(base, JSON.parse(raw) as Partial<Persisted>);
  } catch { /* fresh profile */ }
  return base;
}
const saved = loadPersisted();
function persist(): void {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(saved)); } catch { /* private mode */ }
}

// ------------------------------------------------------------------- app --

const chapter = CHAPTERS[levelById(START_LEVEL).chapter]!;
/** GU47 blind-panel fix pass: the 4.6.2 look on chapters the panel did not judge better (`?look=original|gu47`). */
const ORIGINAL_LOOK = useOriginalLook(chapter.id, params.get("look"));
/** Sierra physical harbor cove water (`world.water`), enabled by default on GU47 chapters (`?water=flat` opts out). */
const SIERRA_WATER = !ORIGINAL_LOOK && params.get("water") !== "flat";
/** GU47 phase 3: block pieces are rounded solid blocks (the sim's exact box) on look rows with `solidBlocks`. */
const SOLID_BLOCKS = !ORIGINAL_LOOK && chapterLook(chapter.id).solidBlocks;
/** W-8 lab flags (?backend=, ?gamut=). WebGPU by default (backend "auto", WebGL2 fallback kept; real-GPU check 2026-11-08 after WebGPU perf round 2: same frame, >= 0.9x WebGL2 fps); ?backend=webgl2 opts out. */
const LAB = labAppOptions(readLabFlags(), { backend: "auto", createWorker: createWorkerRendererWorker });
/** A1: shared readiness tracker; publishes the fraction on `body[data-aura3d-loading]` (no visible UI). */
const loadingVeil = document.getElementById("loading-veil");
const loading = createLoadingProgress({
  ...(document.getElementById("loading-bar") ? { element: document.getElementById("loading-bar") as HTMLElement } : {}),
  onProgress: (f) => { document.body.dataset.aura3dLoading = f.toFixed(2); }
});
/** Visible bar while the stage mounts: real milestones plus an eased creep (capped below 0.9) so the bar moves during the GLB fetch. */
loading.set(0.08, "boot");
const loadingCreep = window.setInterval(() => { loading.set(Math.min(0.9, loading.fraction + (0.9 - loading.fraction) * 0.06)); }, 120);
const runtimeOutputPreset = (post: ReturnType<typeof chapterLook>["post"]) =>
  post === "cinematic-film" ? "daylight-outdoor" : post;

const bootLook = chapterLook(chapter.id);
const gradingLut = createGradingLut(bootLook.chapter === 3 || bootLook.chapter === 4 ? "cinema-warm" : "broadcast-crisp", 16);

const IS_TOUCH = matchMedia("(pointer: coarse)").matches;
const isDocumentHidden = (): boolean => document.visibilityState === "hidden" || document.hidden;

const gameApp = createGameApp("#app", {
  ...(IS_TOUCH ? { pixelRatio: Math.min(window.devicePixelRatio || 1, 1.35) } : {}),
  diagnostics: { overlay: false, performancePanel: false },
  renderer: { qualityProfile: "production", ...(LAB.renderer ?? {}) },
  output: {
    preset: runtimeOutputPreset(bootLook.post),
    toneMapping: "agx",
    exposure: 1.04,
    dither: true,
    lut: { ...gradingLut, intensity: bootLook.chapter === 5 ? 0.14 : 0.24 },
    ...(LAB.output ?? {})
  } as AuraOutputOptions,
  ...(LAB.worker ? { worker: LAB.worker } : {}),
  qualityRebuild: { flags: ["game"] },
  input: {
    actions: {
      ability: ["Space", "KeyQ", "Enter"],
      reset: ["KeyR"],
      pause: ["KeyP", "Escape"],
      map: ["Tab", "KeyM"]
    },
    bufferMs: 90,
    gamepad: false,
    touch: true
  },
  loop: { fixedDt: 1 / 60, maxSubSteps: 2 },
  scene: ORIGINAL_LOOK
    ? buildSceneOriginal(chapter.id, { reducedMotion: REDUCED, ambientOcclusion: AO })
    : buildScene(chapter, { reducedMotion: REDUCED, ambientOcclusion: AO, surfaceMaps: SURFACES, worldWater: SIERRA_WATER })
});
const app = gameApp.app;
const input = gameApp.input;
const audio = siegeAudio();
// GU47 SS47-V1/V2: the runtime VFX preset pack (material breaks, boar hits, sea splashes, launch dust, abilities).
registerSiegeVfx(app.effects, { reducedMotion: REDUCED, reducedFlash: REDUCED });
const stageEl = document.getElementById("app")!;

let pausedByHidden = false;
function syncDocumentVisibility(): void {
  if (isDocumentHidden()) {
    if (!pausedByHidden) {
      pausedByHidden = true;
      gameApp.pause();
    }
  } else if (pausedByHidden) {
    pausedByHidden = false;
    gameApp.resume();
  }
}
const routeLifetime = new AbortController();
/** Softens the flags, crates and grass the follow camera sweeps past behind a shot (flash safety, WCAG 2.3.1). */
const comfort = new MotionComfort(app);
const routeListeners = { signal: routeLifetime.signal };
app.onRenderTermination?.((event) => {
  if (event.state !== "disposed") return;
  routeLifetime.abort();
  groundDebris.dispose();
  comfort.dispose();
  window.clearInterval(loadingCreep);
});
document.addEventListener("visibilitychange", syncDocumentVisibility, routeListeners);
if (isDocumentHidden()) syncDocumentVisibility();

// --------------------------------------------------------------- handles --

const H = new Map<string, AuraRuntimeNodeHandle>();
const POOLED_IDS = pooledNodeIds();
const animCache = new Map<string, string>();
/**
 * GU47 phase 7 (4.7.6, Task B): on solid-block rows the `v-block-<i>` ids address slots of the per-family instanced
 * blocks (blockInstances.ts); `node()` hands out the pool's block handle and the frame loop flushes it after syncVisuals.
 */
const BLOCK_POOL = SOLID_BLOCKS ? new BlockInstancePool(POOL.blocks, SOLID_BLOCK_MATERIALS, (id) => app.nodes.get(id) as AuraRuntimeNodeHandle | undefined) : null;
const BLOCK_IDS = new Set(Array.from({ length: POOL.blocks }, (_, i) => blockNodeId(i)));
const PROP_POOL = !ORIGINAL_LOOK
  ? new PropInstancePool(
      { crate: POOL.crates, barrel: POOL.barrels, plank: POOL.planks, debris: POOL.debris },
      (id) => app.nodes.get(id) as AuraRuntimeNodeHandle | undefined
    )
  : null;
const CRATE_IDS = new Set(Array.from({ length: POOL.crates }, (_, i) => crateNodeId(i)));
const BARREL_IDS = new Set(Array.from({ length: POOL.barrels }, (_, i) => barrelNodeId(i)));
const PLANK_IDS = new Set(Array.from({ length: POOL.planks }, (_, i) => plankNodeId(i)));
const DEBRIS_IDS = new Set(Array.from({ length: POOL.debris }, (_, i) => debrisNodeId(i)));
function isInstancedPropId(id: string): boolean {
  return PROP_POOL !== null && (CRATE_IDS.has(id) || BARREL_IDS.has(id) || PLANK_IDS.has(id) || DEBRIS_IDS.has(id));
}
function node(id: string): AuraRuntimeNodeHandle | undefined {
  if (BLOCK_POOL && BLOCK_IDS.has(id)) return BLOCK_POOL.handle(id) as unknown as AuraRuntimeNodeHandle;
  if (PROP_POOL) {
    if (CRATE_IDS.has(id)) return PROP_POOL.handle(id, "crate") as unknown as AuraRuntimeNodeHandle;
    if (BARREL_IDS.has(id)) return PROP_POOL.handle(id, "barrel") as unknown as AuraRuntimeNodeHandle;
    if (PLANK_IDS.has(id)) return PROP_POOL.handle(id, "plank") as unknown as AuraRuntimeNodeHandle;
    if (DEBRIS_IDS.has(id)) return PROP_POOL.handle(id, "debris") as unknown as AuraRuntimeNodeHandle;
  }
  if (!H.has(id)) {
    const h = app.nodes.get(id) as AuraRuntimeNodeHandle | undefined;
    if (h) H.set(id, h);
  }
  return H.get(id);
}
function flushInstancePools(): void {
  BLOCK_POOL?.flush();
  PROP_POOL?.flush();
}
function setNodeAnim(id: string, clip: string, speed = 1): void {
  if (!ORIGINAL_LOOK) return;
  const h = node(id);
  if (!h) return;
  const key = `${clip}:${speed.toFixed(2)}`;
  if (animCache.get(id) === key) return;
  animCache.set(id, key);
  try { h.setAnimation({ clip, loop: true, speed }); } catch { /* procedural multi-material group */ }
}
function setPose(id: string, u: VisualUpdate, scale?: number | readonly [number, number, number]): void {
  const h = node(id);
  if (!h) return;
  h.setPosition(u.position[0], u.position[1], u.position[2]);
  const e = quatToEulerZYX(u.rotation);
  h.setRotation(e[0], e[1], e[2]);
  if (scale !== undefined) h.setScale(scale as number | [number, number, number]);
  h.setVisible(u.visible);
}

/**
 * GLB looks for pooled model nodes go through the node's `materials` handle
 * (C-15 overrides, re-applied from the authored snapshot, so they never
 * accumulate). A model node's `setMaterial` only seeds the load-time look, so
 * the old glass-only `setMaterial` never reset a pooled node. Each node
 * remembers its look key; nodes whose GLB has not loaded yet are retried from
 * the frame loop.
 */
const lookKeys = new Map<string, string>();
const pendingLooks = new Map<string, readonly AuraModelMaterialOverride[]>();
function modelMaterials(id: string): AuraModelMaterialHandle | undefined {
  let h = app.nodes.get(id) as unknown as { materials?: AuraModelMaterialHandle } | undefined;
  let m = h?.materials;
  // The handle binds its actor when first read; a read before the GLB loaded keeps an empty
  // handle, so drop it and let the registry rebuild it against the loaded actor.
  if (h && m && m.inspectMaterials().length === 0) {
    delete h.materials;
    h = app.nodes.get(id) as unknown as { materials?: AuraModelMaterialHandle } | undefined;
    m = h?.materials;
  }
  return m && m.inspectMaterials().length > 0 ? m : undefined;
}
function applyLook(id: string, key: string, overrides: readonly AuraModelMaterialOverride[]): void {
  if (!ORIGINAL_LOOK || isInstancedPropId(id)) return;
  if (lookKeys.get(id) === key && !pendingLooks.has(id)) return;
  lookKeys.set(id, key);
  const m = modelMaterials(id);
  if (!m) { pendingLooks.set(id, overrides); return; }
  pendingLooks.delete(id);
  m.setMaterialOverrides(overrides);
}
function flushPendingLooks(): void {
  for (const [id, overrides] of pendingLooks) {
    const m = modelMaterials(id);
    if (!m) continue;
    pendingLooks.delete(id);
    m.setMaterialOverrides(overrides);
  }
}

// ------------------------------------------------------------------- sim --

// The GU47 / Idol stage's solid decor is solid in the sim too (./game/decorLayout.ts); the original look draws other decor.
const sim = await SiegeSim.createAsync({ level: levelById(START_LEVEL), seed: SEED, decor: ORIGINAL_LOOK ? [] : DECOR_COLLIDERS });
sim.slowmoEnabled = !REDUCED;
const avbdDestructible = new SiegeDestructibleStructure(levelById(START_LEVEL));
const FIXED_DT = 1 / 60;
let simAccum = 0;

interface GullPoseSnap {
  readonly pos: readonly [number, number, number];
  readonly rot: readonly [number, number, number, number];
  readonly alive: boolean;
  readonly squashAge: number;
}
interface WindmillPoseSnap {
  readonly pos: readonly [number, number, number];
  readonly rot: readonly [number, number, number, number];
  readonly bladeLength: number;
}
interface SimVisualSnapshot {
  readonly updates: ReadonlyMap<string, VisualUpdate>;
  readonly gulls: readonly GullPoseSnap[];
  readonly windmills: readonly WindmillPoseSnap[];
}

function nlerpQuat(
  a: readonly [number, number, number, number],
  b: readonly [number, number, number, number],
  t: number
): readonly [number, number, number, number] {
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const sign = dot < 0 ? -1 : 1;
  const x = a[0] + (b[0] * sign - a[0]) * t;
  const y = a[1] + (b[1] * sign - a[1]) * t;
  const z = a[2] + (b[2] * sign - a[2]) * t;
  const w = a[3] + (b[3] * sign - a[3]) * t;
  const len = Math.hypot(x, y, z, w) || 1;
  return [x / len, y / len, z / len, w / len];
}

function blendVec3(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  t: number
): readonly [number, number, number] {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  if (dx * dx + dy * dy + dz * dz > 6.25) return b;
  return [a[0] + dx * t, a[1] + dy * t, a[2] + dz * t];
}

function captureSimVisualSnapshot(): SimVisualSnapshot {
  const updates = new Map<string, VisualUpdate>();
  for (const u of sim.forEachVisual()) {
    updates.set(u.id, {
      id: u.id,
      position: [u.position[0], u.position[1], u.position[2]],
      rotation: [u.rotation[0], u.rotation[1], u.rotation[2], u.rotation[3]],
      visible: u.visible
    });
  }
  const gulls: GullPoseSnap[] = sim.gullList().map((rec) => {
    const p = rec.alive ? rec.body.position : rec.squashAt;
    const r = rec.alive ? rec.body.rotation : ([0, 0, 0, 1] as const);
    return {
      pos: [p[0], p[1], p[2]],
      rot: [r[0], r[1], r[2], r[3]],
      alive: rec.alive,
      squashAge: rec.squashAge
    };
  });
  const windmills: WindmillPoseSnap[] = sim.windmillList().map((wm) => ({
    pos: [wm.rotor.position[0], wm.rotor.position[1], wm.rotor.position[2]],
    rot: [wm.rotor.rotation[0], wm.rotor.rotation[1], wm.rotor.rotation[2], wm.rotor.rotation[3]],
    bladeLength: wm.bladeLength
  }));
  return { updates, gulls, windmills };
}

const presenter = createSnapshotInterpolator<SimVisualSnapshot>({
  snapshot: captureSimVisualSnapshot,
  blend: (a, b, t) => {
    if (t <= 0) return a;
    if (t >= 1) return b;
    const updates = new Map<string, VisualUpdate>();
    for (const [id, ub] of b.updates) {
      const ua = a.updates.get(id);
      if (!ua || ua.visible !== ub.visible || !ub.visible) {
        updates.set(id, ub);
      } else {
        updates.set(id, {
          id,
          position: blendVec3(ua.position, ub.position, t),
          rotation: nlerpQuat(ua.rotation, ub.rotation, t),
          visible: true
        });
      }
    }
    const gulls: GullPoseSnap[] = b.gulls.map((gb, i) => {
      const ga = a.gulls[i];
      if (!ga || ga.alive !== gb.alive) return gb;
      return {
        pos: blendVec3(ga.pos, gb.pos, t),
        rot: nlerpQuat(ga.rot, gb.rot, t),
        alive: gb.alive,
        squashAge: gb.squashAge >= 0 && ga.squashAge >= 0 ? ga.squashAge + (gb.squashAge - ga.squashAge) * t : gb.squashAge
      };
    });
    const windmills: WindmillPoseSnap[] = b.windmills.map((wb, i) => {
      const wa = a.windmills[i];
      if (!wa) return wb;
      return {
        pos: blendVec3(wa.pos, wb.pos, t),
        rot: nlerpQuat(wa.rot, wb.rot, t),
        bladeLength: wb.bladeLength
      };
    });
    return { updates, gulls, windmills };
  }
});

const flipbooks = new FlipbookBurstController(
  Array.from({ length: POOL.plumes }, (_, i) => plumeNodeId(i)),
  Array.from({ length: POOL.blasts }, (_, i) => blastNodeId(i)),
  (id) => node(id),
  REDUCED
);
const impactChunks = new SiegeImpactChunkPool((id) => node(id), REDUCED);
const groundDebris = new SettlingDebris({
  capacity: GROUND_DEBRIS_LIMIT.full,
  limit: () => groundDebrisLimit(params.get("tier") === "low" || app.quality?.tier === "low", app.backend === "webgpu" && !IS_TOUCH),
  resolve: () => node(GROUND_DEBRIS_NODE_ID),
  groundAt: groundTopAt,
  lostBelow: SEA_LEVEL - 0.1,
  reducedMotion: () => REDUCED,
  seed: SEED
});
const groundHits = new GroundHitWatch();
/** Read-only watcher over the live shots: one that slams into the turf or the beach throws clods. */
function watchGroundHits(): void {
  for (const shot of sim.projectileList()) {
    if (shot.dead) continue;
    const clods = groundHits.check(shot.body.id, shot.body.position, shot.body.velocity, AMMO[shot.ammo].radius);
    if (clods) groundDebris.burst(clods);
  }
}
const impactRig = createImpactRig({ reducedMotion: REDUCED });
let lastImpactState = impactRig.step(0);
let collapseSlowMoT = 0;
let bossToppleTimer = 0;
let bossToppleAt: [number, number, number] = [7.2, 1.5, 0];

function impactDirectionFor(at: readonly number[]): readonly [number, number, number] {
  const proj = sim.activeProjectile();
  if (proj) {
    const v = proj.body.velocity;
    const mag = Math.hypot(v[0], v[1], v[2]);
    if (mag > 0.6) return [v[0] / mag, Math.max(0.22, v[1] / mag), v[2] / mag];
  }
  const dx = (at[0] ?? 7) - SLING_REST[0];
  const dz = (at[2] ?? 0);
  const len = Math.hypot(dx, dz) || 1;
  return [dx / len, 0.42, dz / len];
}

let level = sim.level;
let activeChapterId = chapter.id;
let activeLookRow = chapterLook(chapter.id);
let shotsUsed = 0;
let levelScore = 0;
let resultOpen = false;
/** The open result card is a clear (autoplay: Next) rather than a fail (autoplay: Try Again once). */
let resultWon = false;
let mode: ModeId = "siege";
let paused = false;
let muted = audio.muted;
let realLevelId = level.id;
let settledSinceEmpty = 0;
/** Seconds since the last gull fell with no shot in flight (late-topple win check). */
let clearedSinceSettle = 0;
/** Pool node per piece index, for the current level. */
let pieceSlots: (PoolSlot | null)[] = [];

type PieceVisual = { nodeId: string; scale: number | readonly [number, number, number]; pulse: number };
const pieceVisuals = new Map<number, PieceVisual>();
let gullVisualCount = 0;
const tweenList: { id: string; t: number; dur: number; base: readonly [number, number, number]; kind: "squash" | "hop" }[] = [];

/** 5.0.3: idle projectile nodes are hidden below the stage like every other pooled node. */
function parkProjectile(id: string): void {
  node(id)?.setPosition(0, -120, 0).setVisible(false);
}

function assignPieceVisuals(): void {
  pieceVisuals.clear();
  // Park AND hide every pooled piece/projectile/debris/puff node, including ones never touched yet
  // (never hide static stage/sling/prop nodes). Gull rigs and windmills are toggled below.
  for (const id of POOLED_IDS) {
    node(id)?.setPosition(0, -120, 0).setVisible(false);
  }
  const pieces = sim.pieceList();
  pieceSlots = assignPoolSlots(pieces.map((p) => p.spec), POOL);
  pieces.forEach((p, i) => {
    const slot = pieceSlots[i];
    if (!slot) {
      lastError = `pool overflow: level ${level.id} piece ${i} has no node`;
      return;
    }
    const visual = p.spec.visual ?? "block";
    let id: string;
    let scale: number | [number, number, number];
    if (slot.kind === "crate") id = crateNodeId(slot.slot);
    else if (slot.kind === "barrel") id = barrelNodeId(slot.slot);
    else if (slot.kind === "plank") id = plankNodeId(slot.slot);
    else id = blockNodeId(slot.slot);
    if (visual === "crate") scale = 0.38;
    else if (visual === "barrel") scale = 0.42;
    else if (visual === "plank") scale = [Math.max(0.4, p.spec.hx * 1.1), Math.max(0.4, p.spec.hy * 2.4), Math.max(0.35, p.spec.hz * 0.9)];
    else if (SOLID_BLOCKS || !ORIGINAL_LOOK) scale = [p.spec.hx * 2, p.spec.hy * 2, p.spec.hz * 2];
    else scale = [Math.max(0.28, p.spec.hx * 1.15), Math.max(0.28, p.spec.hy * 1.45), Math.max(0.28, p.spec.hz * 1.25)];
    pieceVisuals.set(i, { nodeId: id, scale, pulse: 0 });
    // Every assignment sets the look, so a pooled node never keeps the last level's material.
    const mat = visual === "block" ? p.spec.material : "authored";
    if ((SOLID_BLOCKS || !ORIGINAL_LOOK) && visual === "block") {
      if (lookKeys.get(id) !== `solid:${mat}`) {
        lookKeys.set(id, `solid:${mat}`);
        node(id)?.setMaterial(solidBlockMaterial(p.spec.material));
      }
    } else {
      applyLook(id, `piece:${mat}`, visual === "block" ? blockLook(p.spec.material) : []);
    }
    node(id)?.setScale(scale).setVisible(true);
  });
  // gulls
  gullVisualCount = sim.gullList().length;
  for (let g = 0; g < POOL.gullRigs; g += 1) {
    const on = g < gullVisualCount;
    for (const part of ["body", "head", "beak", "wingL", "wingR", "tail"] as const) {
      node(gullPartId(g, part))?.setVisible(on);
    }
  }
  // windmills
  sim.windmillList().forEach((wm, m) => {
    node(millPoleNodeId(m))?.setPosition(wm.anchor[0], wm.anchor[1] - 0.9, wm.anchor[2] - 0.15).setScale(0.95).setVisible(true);
    node(millHubNodeId(m))?.setVisible(true);
    for (let b = 0; b < POOL.windmillBlades; b += 1) {
      node(bladeNodeId(m, b))?.setScale([0.22, wm.bladeLength * 1.1, 0.12]).setVisible(true);
    }
  });
  for (let m = sim.windmillList().length; m < POOL.windmills; m += 1) {
    node(millPoleNodeId(m))?.setVisible(false);
    node(millHubNodeId(m))?.setVisible(false);
    for (let b = 0; b < POOL.windmillBlades; b += 1) node(bladeNodeId(m, b))?.setVisible(false);
  }
}

/** SS47-H1: the wooden sign shows the current chapter's name; the other chapter texts stay parked under the island. */
function showLevelSign(chapterId: number): void {
  for (const ch of CHAPTERS) {
    const h = node(signTextNodeId(ch.id));
    if (!h) continue;
    if (ch.id === chapterId) h.setPosition(...signTextPlacement(ch.name.toUpperCase()).position).setVisible(true);
    else h.setPosition(...SIGN_PARK).setVisible(false);
  }
}

/** WP-12: live 6-chapter sky, fog, post, water, limestone strata cliff, and far-horizon set-piece swaps on level change. */
function syncChapterAtmosphere(chapterId: number): void {
  if (ORIGINAL_LOOK || chapterId === activeChapterId) return;
  activeChapterId = chapterId;
  const row = chapterLook(chapterId);
  activeLookRow = row;
  lastBand = null;

  try { app.atmosphere?.setSky(row.sky, { transitionSeconds: 0.45 }); } catch { /* presentation only */ }
  try {
    app.atmosphere?.setFog(
      { color: row.fog.color, near: row.fog.near, far: row.fog.far },
      { transitionSeconds: 0.45, overrideSceneFog: true }
    );
  } catch { /* presentation only */ }
  try {
    app.setOutput?.({
      preset: runtimeOutputPreset(row.post),
      toneMapping: "agx",
      exposure: 1.04,
      dither: true,
      ...(LAB.output ?? {})
    });
    app.post?.setEffect("depthOfField", { enabled: false, maxBlur: 0 });
    app.post?.setEffect("bloom", { threshold: row.bloom.threshold, intensity: row.bloom.intensity });
    app.post?.setEffect("vignette", { intensity: row.vignette });
    app.post?.setEffect("colorGrade", {
      contrast: row.grade.contrast,
      saturation: row.grade.saturation,
      temperature: row.grade.temperature,
      tint: row.grade.tint
    });
  } catch { /* presentation only */ }

  node("stage-ground")?.setMaterial(islandSurface("turf", row.terrain.turf, 0.78, SURFACES));
  node("stage-ground-rim")?.setMaterial(islandSurface("wetRock", row.terrain.lip, 0.88, SURFACES));
  node("stage-far-ground")?.setMaterial(islandSurface("sand", row.terrain.sand, 0.92, SURFACES));
  node("stage-shallows")?.setMaterial(seaGloss(row.terrain.shallows, row.seaReflection));

  const ocean = node("stage-ocean");
  const waterUniforms = coastalSeaSpec(row, REDUCED).uniforms ?? {};
  if (ocean) {
    for (const [uKey, uEntry] of Object.entries(waterUniforms)) {
      if (uEntry && typeof uEntry === "object" && "value" in uEntry) {
        try { ocean.setUniform?.(uKey, uEntry.value as number | readonly number[]); } catch { /* shader uniform */ }
      }
    }
  }

  node(PROP_IDS.cliffs)?.setMaterial(cliffRockMaterial(row));

  for (const { chapter: onlyChapter, piece } of ALL_FAR_PIECES) {
    const fh = node(farPieceNodeId(piece.key));
    if (!fh) continue;
    const active = onlyChapter === null || onlyChapter === chapterId;
    if (active) fh.setPosition(piece.position[0], piece.position[1], piece.position[2]).setVisible(true);
    else fh.setPosition(0, -160, 0).setVisible(false);
  }
}

function loadLevel(id: number, opts: { announce?: boolean } = {}): void {
  // The Trajectory Range sandbox (id 99) is not a campaign level: levelById would clamp it to level 30.
  level = id === SANDBOX_LEVEL.id ? SANDBOX_LEVEL : levelById(id);
  sim.loadLevel(level);
  simAccum = 0;
  presenter.reset();
  impactRig.reset();
  bossToppleTimer = 0;
  shotsUsed = 0;
  levelScore = 0;
  resultOpen = false;
  settledSinceEmpty = 0;
  clearedSinceSettle = 0;
  clearRuntimeVfx();
  avbdDestructible.rebuild(level);
  syncChapterAtmosphere(level.chapter);
  assignPieceVisuals();
  flushInstancePools();
  hud.setCoach(showCoach());
  hud.hideResult();
  hud.setPaused(false);
  paused = false;
  showLevelSign(level.chapter);
  if (opts.announce !== false) {
    const ch = CHAPTERS[level.chapter]!;
    hud.showBanner(`${ch.name}`, `Level ${level.slot + 1} — ${level.name}`);
  }
  aim.state = "idle";
  aim.pullX = 0;
  aim.pullY = 0;
  snap.t = -1;
  visualPullX = 0;
  visualPullY = 0;
}

// ---------------------------------------------------------------- camera --

type CamState = "orbit" | "aim" | "follow" | "result";
let camState: CamState = "aim";
/** "Drag empty sky to orbit": yaw/pitch offsets around the current target, eased back to 0 after release. */
let orbitYaw = 0;
let orbitPitch = 0;
const ORBIT_YAW_MAX = 0.75;
const ORBIT_PITCH_MIN = -0.18;
const ORBIT_PITCH_MAX = 0.45;
let camPos: [number, number, number] = [-2.5, 4.0, 15.5];
let camTgt: [number, number, number] = [-0.5, 1.5, 0];
let panToFort = false;
let trauma = 0;
let orbitT = 0;
/** SS47-C1: the 3 s opening move (fort wide, cut to the sling); any key or pointer skips it. Camera only. */
const intro = { t: 0, done: !introEnabled({ reducedMotion: REDUCED, demo: DEMO || autoPlay, param: params.get("intro") }), skipped: false, shot: "aim" as string };
/** The next camera update cuts instead of easing (after the intro). */
let cutNext = false;
/**
 * GU47 phase 2: wall-clock start of the intro (first frame with time). The intro used only the summed frame dt, and
 * on a slow device (software WebGL2, about 2 M triangles) the clamped dt kept it on the fort wide for over 60 s.
 */
let introStartMs: number | null = null;
function finishIntro(skipped: boolean): void {
  if (intro.done) return;
  intro.done = true;
  intro.skipped = skipped;
  intro.shot = "aim";
  cutNext = true;
}
/** SS47-C1 release kick (FOV degrees, pull-back metres), decayed every frame; zero on reduced motion. */
const KICK = releaseKick(REDUCED);
let kick = 0;

const CAM: Record<CamState, { pos: [number, number, number]; tgt: [number, number, number] }> = {
  orbit: { pos: [-2.6, 4.1, 15.4], tgt: [-0.5, 1.5, 0] },
  aim: { pos: [-2.5, 4.0, 15.5], tgt: [-0.5, 1.5, 0] },
  follow: { pos: [-4, 3, 7], tgt: [0, 1, 0] },
  result: { pos: [0.8, 3.8, 11.8], tgt: [6.4, 1.55, 0] }
};

function updateCamera(dt: number, elapsed: number): void {
  if (!intro.done) {
    if (dt > 0 && introStartMs === null) introStartMs = performance.now();
    const wall = introStartMs === null ? 0 : (performance.now() - introStartMs) / 1000;
    intro.t = Math.max(intro.t + dt, wall);
    if (intro.t >= INTRO_SECONDS || camState !== "aim") {
      finishIntro(false);
    } else {
      const shot = introShot(intro.t);
      intro.shot = shot.shot;
      camPos = shot.pos;
      camTgt = shot.tgt;
      app.camera?.setPose({ position: camPos, target: camTgt, fov: shot.fov });
      const live = app.scene.camera as unknown as Record<string, unknown>;
      live.mode = "perspective";
      live.position = camPos;
      live.target = camTgt;
      live.fov = shot.fov;
      return;
    }
  }
  const spec = CAM[camState === "follow" ? "follow" : camState];
  let dp = spec.pos;
  let dtg = spec.tgt;

  const proj = sim.activeProjectile();
  if (bossToppleTimer > 0 && !REDUCED) {
    bossToppleTimer = Math.max(0, bossToppleTimer - dt);
  }
  // The camera follows a live shot while it is over the island; a spent bird (down and slow) or a shot heading out
  // over the sea is left to finish on its own while the camera holds on the fort (real-GPU audit: the camera trailed
  // a bird rolling back along the ground, then an egg shell flying out over open water, for seconds).
  const followable = !!proj && !proj.dead &&
    !(sim.projectileDowned(proj) && linearSpeed2(proj.body) < 1.5) &&
    (onLand(proj.body.position[0], proj.body.position[2]) || proj.body.position[0] < 0);
  if (camState === "follow" && !followable && !(bossToppleTimer > 0)) {
    // No followable shot: hold where the camera is until the shot settles.
    dp = camPos;
    dtg = camTgt;
  } else if (camState === "follow" && proj && followable) {
    const p = proj.body.position;
    const v = proj.body.velocity;
    const apexLift = Math.max(0, Math.min(2.2, p[1] * 0.35));
    dp = [p[0] - Math.max(3, v[0] * 0.18) - 1.5, Math.max(2.1, p[1] + 2.0 + apexLift * 0.25), p[2] + 8.9];
    dtg = [p[0] + v[0] * 0.22, p[1] + 0.3, p[2]];
  } else if (bossToppleTimer > 0 && camState !== "result") {
    dp = [bossToppleAt[0] - 3.6, Math.max(2.2, bossToppleAt[1] + 1.8), bossToppleAt[2] + 7.6];
    dtg = [bossToppleAt[0], bossToppleAt[1] + 0.2, bossToppleAt[2]];
  } else if (camState === "orbit") {
    orbitT += dt * 0.14;
    dp = [-2.5 + Math.sin(orbitT) * 1.6, 4.1 + Math.cos(orbitT * 0.7) * 0.3, 15.3 + Math.cos(orbitT) * 0.9];
    dtg = [-0.5, 1.5, 0];
  } else if (camState === "aim") {
    if (panToFort) {
      dp = [2.4, 3.6, 11.8];
      dtg = [6.6, 1.7, 0];
    } else {
      dp = [-2.5 + Math.sin(elapsed * 0.3) * 0.4, 4.0, 15.5];
      dtg = [-0.5, 1.5, 0];
    }
  }

  // Portrait phones (390x844): auto-frame wide enough to keep BOTH launcher (x -7.8) and fortress (x +8.4) comfortably on screen.
  const aspect = (stageEl.clientWidth || 1) / (stageEl.clientHeight || 1);
  if ((camState === "aim" && !panToFort) || camState === "orbit") {
    dtg = [0.2, 1.65, 0];
    dp = fitHalfWidth([dp[0] + 2.7, dp[1], dp[2]], dtg, 55, aspect, aspect < 1 ? 10.1 : 10.6, true);
  } else if (aspect < 1) {
    if (camState === "result") {
      dp = fitHalfWidth(dp, dtg, 55, aspect, 4.0);
    } else {
      dp = fitHalfWidth(dp, dtg, 50, aspect, 5.2);
    }
  }
  // Sky-drag orbit offsets (eased home once the drag ends).
  if (aim.state !== "orbiting") {
    const back = Math.exp(-dt * 1.6);
    orbitYaw *= back;
    orbitPitch *= back;
  }
  if (Math.abs(orbitYaw) > 1e-4 || Math.abs(orbitPitch) > 1e-4) dp = orbitAround(dp, dtg, orbitYaw, orbitPitch);

  const k = cutNext ? 1 : 1 - Math.exp(-dt * (camState === "follow" ? 7 : bossToppleTimer > 0 ? 5.5 : 3.2));
  cutNext = false;
  camPos = [camPos[0] + (dp[0] - camPos[0]) * k, camPos[1] + (dp[1] - camPos[1]) * k, camPos[2] + (dp[2] - camPos[2]) * k];
  camTgt = [camTgt[0] + (dtg[0] - camTgt[0]) * k, camTgt[1] + (dtg[1] - camTgt[1]) * k, camTgt[2] + (dtg[2] - camTgt[2]) * k];

  trauma = Math.max(0, trauma - dt * 1.9);
  const sh = REDUCED ? 0 : trauma * trauma * 0.35;
  // deterministic shake — hash of the frame counter, no Math.random (repo rule)
  const n = (lane: number): number => {
    let h = Math.imul(frames | 0, 0x27d4eb2d) ^ Math.imul((lane + SEED) | 0, 0x165667b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h ^= h >>> 13;
    return (h >>> 0) / 4294967296 - 0.5;
  };
  // Release punch + ImpactRig real-dt shake & FOV kick.
  kick = Math.max(0, kick - dt * 2.8);
  const kk = kick * kick;
  const vx = camPos[0] - camTgt[0], vy = camPos[1] - camTgt[1], vz = camPos[2] - camTgt[2];
  const vl = Math.hypot(vx, vy, vz) || 1;
  const pb = (KICK.punch * kk) / vl;
  const rigShake = lastImpactState.shakeOffset;
  const px = camPos[0] + n(0) * sh + rigShake[0] + vx * pb;
  const py = camPos[1] + n(1) * sh + rigShake[1] + vy * pb;
  const pz = camPos[2] + n(2) * sh + rigShake[2] + vz * pb;
  const fov = (camState === "follow" ? 50 : 55) + KICK.fovDeg * kk + lastImpactState.fovDeltaDeg;

  app.camera?.setPose({ position: [px, py, pz], target: camTgt, fov });
  /*
   * Mutate the live spec in place: replacing `app.scene.camera` swaps the
   * object the camera lane binds against while the renderer keeps its own
   * reference, and `refreshVp` below reads the spec for world→screen.
   */
  const cam = app.scene.camera as unknown as Record<string, unknown>;
  cam.mode = "perspective";
  cam.position = [px, py, pz];
  cam.target = camTgt;
  cam.fov = fov;
  flipbooks.step(dt, [px, py, pz]);
  void elapsed;
}

// ------------------------------------------------------------------ aim --

/** Fork prong tips (world) — the band anchors. The prongs themselves never move. */
const FORK_TIPS: readonly (readonly [number, number, number])[] = [[-7.79, 1.89, -0.22], [-7.79, 1.89, 0.22]];
// SLING_REST, LAUNCH_PIVOT, PULL_POWER, PULL_MAX, DRAW_SAG, POUCH_FLOOR_Y and the launch solver live in
// ./game/autopilot.ts, shared with the headless autoplay test.
/** Unstretched band length (fork tip → seated pouch) — the taper reference. */
const BAND_REST_LEN = 0.47;
/** Snap-back spring: critically-under-damped decay — crosses rest at ~130ms,
 *  overshoots ~20% forward, settles by ~320ms. */
const SNAP_DAMP = 6.5;
const SNAP_FREQ = 12;
const SNAP_DUR = 0.32;

const aim = {
  state: "idle" as "idle" | "dragging" | "orbiting",
  pullX: 0,
  pullY: 0,
  pointerId: -1,
  downX: 0,
  downY: 0,
  downT: 0,
  orbiting: false,
  lastX: 0,
  lastY: 0
};
/** Release spring: t >= 0 while the empty pouch is snapping back to rest. */
const snap = { t: -1, px: 0, py: 0 };
/** The pull the pouch is visually at this frame (draw value or snap spring). */
let visualPullX = 0;
let visualPullY = 0;

/** Clamp a raw pull into a legal draw: behind the fork plane, never far above
 *  it, length ≤ full draw. Forward/up drags flatten against the fork instead
 *  of pushing the pouch through it (which used to launch shots backwards). */
function clampPull(x: number, y: number): [number, number] {
  const px = Math.min(0, x);
  const py = Math.min(0.12, Math.max(-1.1, y));
  const len = Math.hypot(px, py);
  if (len > PULL_MAX) return [px * (PULL_MAX / len), py * (PULL_MAX / len)];
  return [px, py];
}

function aimSolution(): AimSolution {
  return solveDraw(aim.pullX, aim.pullY);
}

/** Begin the band snap-back from the current draw. */
function beginSnap(): void {
  snap.t = 0;
  snap.px = aim.pullX;
  snap.py = aim.pullY;
}

/** Advance the release spring; returns the visual pull for this frame. */
function updateSnap(dt: number): void {
  if (snap.t < 0) {
    visualPullX = aim.pullX;
    visualPullY = aim.pullY;
    return;
  }
  snap.t += dt;
  if (snap.t >= SNAP_DUR) {
    snap.t = -1;
    visualPullX = 0;
    visualPullY = 0;
    return;
  }
  const f = Math.max(-0.22, Math.exp(-SNAP_DAMP * snap.t) * Math.cos(SNAP_FREQ * snap.t));
  visualPullX = snap.px * f;
  visualPullY = snap.py * f;
}

function currentAmmo(): AmmoId | null {
  return level.ammo[shotsUsed] ?? null;
}

/** First-level onboarding: show the coach card until the player's first launch. */
function showCoach(): boolean {
  return mode === "siege" && level.id === 0 && shotsUsed === 0 && !DEMO && !autoPlay && Object.keys(saved.stars).length === 0;
}

function canAim(): boolean {
  return mode === "siege" && !paused && !resultOpen && !sim.isShotActive() && currentAmmo() !== null;
}

// world→screen: same view→projection the camera spec implies (buffers reused every frame)
const vpMat = new Float32Array(16);
const vpView = new Float64Array(16);
const vpProj = new Float64Array(16);
function refreshVp(): void {
  const w = stageEl.clientWidth || 1;
  const h = stageEl.clientHeight || 1;
  const cam = (app.scene as AuraSceneSnapshot & { camera: { position?: readonly number[]; target?: readonly number[]; fov?: number } }).camera;
  const eye = (cam.position ?? camPos) as readonly [number, number, number] | number[];
  const tgt = (cam.target ?? camTgt) as readonly [number, number, number] | number[];
  const fov = ((cam.fov ?? 46) * Math.PI) / 180;

  // lookAt
  const fx = (tgt[0] ?? 0) - (eye[0] ?? 0);
  const fy = (tgt[1] ?? 0) - (eye[1] ?? 0);
  const fz = (tgt[2] ?? 0) - (eye[2] ?? 0);
  const fl = Math.hypot(fx, fy, fz) || 1;
  const f0 = fx / fl, f1 = fy / fl, f2 = fz / fl;
  // s = f × up(0,1,0)
  const sx = -f2;
  const sz = f0;
  const sl = Math.hypot(sx, sz) || 1;
  const s0 = sx / sl, s1 = 0, s2 = sz / sl;
  const f = [f0, f1, f2] as const;
  const s = [s0, s1, s2] as const;
  const u = [s1 * f2 - s2 * f1, s2 * f0 - s0 * f2, s0 * f1 - s1 * f0] as const;
  const ex = eye[0] ?? 0; const ey = eye[1] ?? 0; const ez = eye[2] ?? 0;
  // column-major view matrix
  const view = vpView;
  view[0] = s[0]!; view[1] = u[0]!; view[2] = -f[0]!; view[3] = 0;
  view[4] = s[1]!; view[5] = u[1]!; view[6] = -f[1]!; view[7] = 0;
  view[8] = s[2]!; view[9] = u[2]!; view[10] = -f[2]!; view[11] = 0;
  view[12] = -(s[0]! * ex + s[1]! * ey + s[2]! * ez); view[13] = -(u[0]! * ex + u[1]! * ey + u[2]! * ez); view[14] = f[0]! * ex + f[1]! * ey + f[2]! * ez; view[15] = 1;
  const t = 1 / Math.tan(fov / 2);
  const aspect = w / h;
  const nf = 1 / (0.1 - 400);
  const proj = vpProj;
  proj.fill(0);
  proj[0] = t / aspect; proj[5] = t; proj[10] = (400 + 0.1) * nf; proj[11] = -1; proj[14] = 2 * 400 * 0.1 * nf;
  // vp = proj * view (column-major)
  for (let c = 0; c < 4; c += 1) {
    for (let r = 0; r < 4; r += 1) {
      vpMat[c * 4 + r] =
        proj[r]! * view[c * 4]! + proj[4 + r]! * view[c * 4 + 1]! +
        proj[8 + r]! * view[c * 4 + 2]! + proj[12 + r]! * view[c * 4 + 3]!;
    }
  }
}
function projectWorld(p: readonly [number, number, number]): { x: number; y: number; behind: boolean } {
  const m = vpMat;
  const cx = m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2] + m[12]!;
  const cy = m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2] + m[13]!;
  const cw = m[3]! * p[0] + m[7]! * p[1] + m[11]! * p[2] + m[15]!;
  const w = stageEl.clientWidth || 1;
  const h = stageEl.clientHeight || 1;
  return { x: ((cx / cw) * 0.5 + 0.5) * w, y: ((1 - cy / cw) * 0.5) * h, behind: cw <= 0 };
}

stageEl.addEventListener("pointerdown", (ev) => {
  autoPlay = false;
  finishIntro(true);
  void audio.unlock();
  refreshVp();
  const rect = stageEl.getBoundingClientRect();
  const px = ev.clientX - rect.left;
  const py = ev.clientY - rect.top;
  aim.downX = px; aim.downY = py; aim.downT = performance.now();
  aim.pointerId = ev.pointerId;

  if (canAim()) {
    const pouch = projectWorld(SLING_REST);
    const grabR = IS_TOUCH ? 190 : 140;
    const dist = Math.hypot(px - pouch.x, py - pouch.y);
    const leftThird = px < rect.width * 0.4;
    if (dist < grabR || leftThird) {
      aim.state = "dragging";
      camState = "aim";
      capturePointer(ev);
      ev.preventDefault();
      return;
    }
  }
  aim.state = "orbiting";
  aim.lastX = ev.clientX; aim.lastY = ev.clientY;
  capturePointer(ev);
}, routeListeners);

/** Keep pointermove/up on the stage while a drag leaves it (so a release outside still lands here). */
function capturePointer(ev: PointerEvent): void {
  try { stageEl.setPointerCapture(ev.pointerId); } catch { /* synthetic pointers have no capture */ }
}

const heldKeys = new Set<string>();
const justPressedKeys = new Set<string>();
window.addEventListener("keydown", (ev) => {
  if (ev.code === "KeyO" && !ev.repeat && !(ev.target instanceof HTMLInputElement)) {
    autoPlay = !autoPlay;
    finishIntro(true);
    if (!autoPlay) { aim.state = "idle"; aim.pullX = 0; aim.pullY = 0; }
    hud.toast(autoPlay ? "AUTOPLAY ON" : "AUTOPLAY OFF");
    return;
  }
  autoPlay = false;
  finishIntro(true);
  // A key press is a user gesture too: keyboard-only players get sound (and the wind loop).
  void audio.unlock();
  // Space launches; keep it from scrolling the page. Tab is left alone so keyboard focus still moves.
  if (ev.code === "Space" && !(ev.target instanceof HTMLButtonElement || ev.target instanceof HTMLInputElement)) ev.preventDefault();
  if (!heldKeys.has(ev.code)) justPressedKeys.add(ev.code);
  heldKeys.add(ev.code);
}, routeListeners);
window.addEventListener("keyup", (ev) => {
  heldKeys.delete(ev.code);
}, routeListeners);

stageEl.addEventListener("pointermove", (ev) => {
  if (ev.pointerId !== aim.pointerId) return;
  if (aim.state === "dragging") {
    const rect = stageEl.getBoundingClientRect();
    const dx = ev.clientX - rect.left - aim.downX;
    const dy = ev.clientY - rect.top - aim.downY;
    // screen-space drag → world draw: left/back drags the pouch behind the fork,
    // down drags it DOWN below the fork plane (screen +y is world -y here) —
    // the pouch follows the finger and the launch is the exact opposite.
    const [px, py] = clampPull(dx * 0.0095, -dy * 0.0095);
    aim.pullX = px;
    aim.pullY = py;
  } else if (aim.state === "orbiting") {
    orbitYaw = Math.min(ORBIT_YAW_MAX, Math.max(-ORBIT_YAW_MAX, orbitYaw - (ev.clientX - aim.lastX) * 0.005));
    orbitPitch = Math.min(ORBIT_PITCH_MAX, Math.max(ORBIT_PITCH_MIN, orbitPitch + (ev.clientY - aim.lastY) * 0.004));
    aim.lastX = ev.clientX; aim.lastY = ev.clientY;
  }
}, routeListeners);

function endPointer(ev: PointerEvent): void {
  if (ev.pointerId !== aim.pointerId) return;
  const wasDrag = aim.state === "dragging";
  const quickTap = performance.now() - aim.downT < 300;
  aim.pointerId = -1;
  if (wasDrag) {
    const len = Math.hypot(aim.pullX, aim.pullY);
    if (len > 0.22) {
      fireShot();
    } else {
      // cancelled draw — the bands still spring home
      beginSnap();
      aim.pullX = 0; aim.pullY = 0;
    }
    aim.state = "idle";
    return;
  }
  aim.state = "idle";
  if (quickTap && sim.isShotActive()) fireAbility();
}
/** The browser took the pointer (scroll, gesture, lost capture): drop the draw, never fire it. */
function cancelPointer(ev: PointerEvent): void {
  if (ev.pointerId !== aim.pointerId) return;
  aim.pointerId = -1;
  if (aim.state === "dragging") {
    beginSnap();
    aim.pullX = 0; aim.pullY = 0;
  }
  aim.state = "idle";
}
stageEl.addEventListener("pointerup", endPointer, routeListeners);
stageEl.addEventListener("pointercancel", cancelPointer, routeListeners);

function fireShot(): void {
  const ammo = currentAmmo();
  if (!ammo || !canAim()) {
    // paused, result card open or a shot still flying: release the draw without launching
    beginSnap();
    aim.pullX = 0; aim.pullY = 0;
    return;
  }
  const sol = aimSolution();
  const v = launchVelocity(sol);
  if (sol.speed > 0.5 && sim.launch(ammo, sol.pouch, v)) {
    shotsUsed += 1;
    camState = "follow";
    audio.cue("launch");
    hud.setCoach(false);
  }
  // fired or refused — either way the draw releases and the bands snap home
  beginSnap();
  aim.pullX = 0; aim.pullY = 0;
}

function fireAbility(): void {
  if (sim.ability()) audio.cue("ability");
}

// ------------------------------------------------------------ tweens/fx --

function pulsePiece(index: number): void {
  const pv = pieceVisuals.get(index);
  if (!pv) return;
  if (tweenList.some((tw) => tw.id === pv.nodeId)) return;
  const base: readonly [number, number, number] = typeof pv.scale === "number" ? [pv.scale, pv.scale, pv.scale] : pv.scale;
  tweenList.push({ id: pv.nodeId, t: 0, dur: 0.24, base, kind: "squash" });
}
/** A broken piece is already hidden, so the impact squash plays on the (up to two) nearest standing pieces. */
function pulseNeighbours(at: readonly [number, number, number]): void {
  const near: { i: number; d: number }[] = [];
  sim.pieceList().forEach((p, i) => {
    if (!p.alive) return;
    const q = p.body.position;
    const d = Math.hypot(q[0] - at[0], q[1] - at[1], q[2] - at[2]);
    if (d < 1.6) near.push({ i, d });
  });
  near.sort((a, b) => a.d - b.d);
  for (const n of near.slice(0, 2)) pulsePiece(n.i);
}
const hoppingGulls = new Set<string>();
function hopGull(g: number): void {
  const id = gullPartId(g, "body");
  if (hoppingGulls.has(id)) return;
  hoppingGulls.add(id);
  setNodeAnim(id, "Contest", 1.35);
  tweenList.push({ id, t: 0, dur: 0.22, base: [0.54, 0.54, 0.54], kind: "hop" });
}

function updateTweens(dt: number): void {
  for (let i = tweenList.length - 1; i >= 0; i -= 1) {
    const tw = tweenList[i]!;
    tw.t += dt;
    const t = Math.min(1, tw.t / tw.dur);
    const h = node(tw.id);
    if (h) {
      if (tw.kind === "squash") {
        // squash down then spring back — cartoon impact tween
        const squash = t < 0.4 ? t / 0.4 : Math.max(0, 1 - (t - 0.4) / 0.6);
        h.setScale([tw.base[0] * (1 + squash * 0.55), tw.base[1] * (1 - squash * 0.6), tw.base[2] * (1 + squash * 0.55)]);
      } else {
        const hop = Math.sin(t * Math.PI);
        h.setScale([tw.base[0] * (1 - hop * 0.15), tw.base[1] * (1 + hop * 0.4), tw.base[2] * (1 - hop * 0.15)]);
      }
    }
    if (t >= 1) {
      if (h) h.setScale(tw.base as [number, number, number]);
      if (tw.kind === "hop") hoppingGulls.delete(tw.id);
      tweenList.splice(i, 1);
    }
  }
}

// -------------------------------------------------------------- visuals --

const GULL_PARTS: readonly { part: "body"; off: readonly [number, number, number]; base: readonly [number, number, number] }[] = [
  { part: "body", off: [0, -0.26, 0], base: [0.54, 0.54, 0.54] }
];

function syncGull(g: number): void {
  const rec = sim.gullList()[g];
  if (!rec) return;
  // squashed gulls flatten in place — the body already retired to the graveyard
  const pos = rec.alive ? rec.body.position : rec.squashAt;
  const rot = rec.alive ? rec.body.rotation : ([0, 0, 0, 1] as const);
  // squash tween: flatten into the ground over ~0.15s, hold 0.9s, then hide
  let sy = 1;
  let sxz = 1;
  let sink = 0;
  if (rec.squashAge >= 0) {
    const t = rec.squashAge;
    sy = Math.max(0.1, 1 - Math.min(1, t / 0.14) * 0.9);
    sxz = 1 + Math.min(1, t / 0.14) * 0.6;
    sink = Math.min(1, t / 0.14) * 0.12;
  }
  const hidden = rec.squashAge > 1.05;
  const bodyId = gullPartId(g, "body");
  // While the scare hop plays, its tween owns the clip and the scale.
  const hopping = rec.alive && hoppingGulls.has(bodyId);
  if (!hopping) setNodeAnim(bodyId, rec.alive ? "Idle_Loop" : "Contest", rec.alive ? 0.95 + (g % 3) * 0.08 : 1.4);
  const idleBob = rec.alive ? Math.sin(elapsed * 2.8 + g * 1.3) * 0.035 : 0;
  const idleYaw = rec.alive ? Math.sin(elapsed * 1.9 + g * 0.9) * 0.08 : 0;
  const re = raiderPoseEulerZYX(rot, -Math.PI * 0.45 + idleYaw);
  // Creature pass: living raiders waddle and breathe (presentation only).
  const wob = rec.alive && !REDUCED ? raiderWobble(elapsed, g) : { roll: 0, breathe: 1 };
  for (const spec of GULL_PARTS) {
    const h = node(gullPartId(g, spec.part));
    if (!h) continue;
    const off = rotQ(rot, spec.off);
    h.setPosition(pos[0] + off[0], pos[1] + off[1] - sink + idleBob, pos[2] + off[2]);
    h.setRotation(re[0], re[1], re[2] + wob.roll);
    if (!hopping) h.setScale([spec.base[0] * sxz, spec.base[1] * sy * wob.breathe, spec.base[2] * sxz]);
    h.setVisible(rec.alive ? true : !hidden);
  }
}

function syncWindmill(m: number): void {
  const wm = sim.windmillList()[m];
  if (!wm) return;
  const p = wm.rotor.position;
  const rot = wm.rotor.rotation;
  const e = quatToEulerZYX(rot);
  node(millHubNodeId(m))?.setPosition(p[0], p[1], p[2]).setRotation(e[0], e[1], e[2]);
  for (let b = 0; b < POOL.windmillBlades; b += 1) {
    const angle = (b / POOL.windmillBlades) * Math.PI * 2;
    const local: [number, number, number] = [Math.cos(angle) * wm.bladeLength * 0.5, Math.sin(angle) * wm.bladeLength * 0.5, 0];
    const off = rotQ(rot, local);
    const h = node(bladeNodeId(m, b));
    if (!h) continue;
    h.setPosition(p[0] + off[0], p[1] + off[1], p[2] + off[2]);
    h.setRotation(e[0], e[1], e[2] + angle);
  }
}

function syncSling(dt: number): void {
  updateSnap(dt);
  const pouch = pouchAt(visualPullX, visualPullY);
  const pouchX = pouch[0];
  const pouchY = pouch[1];
  node(SLING_IDS.pouch)?.setPosition(pouchX, pouchY, 0).setRotation(0, 0, 0);
  const loaded = node(SLING_IDS.loaded);
  const ammo = currentAmmo();
  const isPulling = aim.state === "dragging" || snap.t >= 0;
  if (loaded) {
    const showBall = canAim() || aim.state === "dragging";
    loaded.setVisible(showBall && ammo !== null);
    setNodeAnim(SLING_IDS.loaded, isPulling ? "Load" : "Ready", isPulling ? 1.35 : 1.0);
    const bob = isPulling ? 0 : Math.sin(elapsed * 3.2) * 0.025;
    const drawSol = solveDraw(visualPullX, visualPullY);
    const pitchTilt =
      isPulling && drawSol.drawT > 0.02
        ? -Math.atan2(drawSol.dir[1], Math.max(0.2, drawSol.dir[0])) * 0.65
        : 0;
    loaded.setPosition(pouchX, pouchY + 0.04 + bob, 0);
    loaded.setRotation(pitchTilt, Math.PI * 0.5, 0);
    loaded.setScale(0.42 + AMMO[ammo ?? "pebble"].radius * 0.45);
  }
  for (let wIdx = 0; wIdx < 3; wIdx += 1) {
    setNodeAnim(`ammo-wait-${wIdx}`, "Idle_Loop", 0.95 + wIdx * 0.05);
  }
  // bands: two stretched segments, re-aimed every frame from fork tip → pouch.
  // They thin as they elongate so the draw reads as real elastic tension.
  [SLING_IDS.bandL, SLING_IDS.bandR].forEach((id, i) => {
    const h = node(id);
    if (!h) return;
    const tip = FORK_TIPS[i]!;
    const d: [number, number, number] = [pouchX - tip[0], pouchY + 0.06 - tip[1], -tip[2]];
    const len = Math.max(0.05, Math.hypot(d[0], d[1], d[2]));
    const taper = Math.min(1.15, Math.max(0.5, Math.sqrt(BAND_REST_LEN / len)));
    h.setPosition((tip[0] + pouchX) / 2, (tip[1] + pouchY + 0.06) / 2, tip[2] / 2);
    const yaw = Math.atan2(d[0], d[2]);
    const pitch = -Math.asin(Math.max(-1, Math.min(1, d[1] / len)));
    h.setRotation(pitch, yaw, 0);
    h.setScale([0.05 * taper, 0.05 * taper, len]);
  });
  // power meter + live angle/power badge beside pouch + trajectory preview while a draw is live
  const sol = aimSolution();
  const drawing = aim.state === "dragging" && sol.drawT > 0.05;
  if (drawing) {
    const angleDeg = (Math.atan2(sol.dir[1], Math.max(0.05, sol.dir[0])) * 180) / Math.PI;
    const sp = projectWorld(sol.pouch);
    const w = stageEl.clientWidth || 1;
    const h = stageEl.clientHeight || 1;
    hud.setShotMeter(sol.drawT, angleDeg, sp.behind ? undefined : { x: (sp.x / w) * 100, y: (sp.y / h) * 100 });
  } else {
    hud.setShotMeter(0);
  }
  const g = sim.level.gravity ?? [0, -9.81, 0];
  for (let i = 0; i < POOL.dots; i += 1) {
    const h = node(dotNodeId(i));
    if (!h) continue;
    if (!drawing) { h.setVisible(false); continue; }
    // identical solver to fireShot: ballistic from the pouch along the launch dir
    const t = 0.09 + i * 0.11;
    const vx = sol.dir[0] * sol.speed;
    const vy = sol.dir[1] * sol.speed;
    const px = sol.pouch[0] + vx * t;
    const py = sol.pouch[1] + vy * t + 0.5 * g[1] * t * t;
    const fade = 1 - i / POOL.dots;
    h.setPosition(px, py, 0).setScale(0.04 + fade * 0.05).setVisible(py > -0.2);
  }
}

/**
 * Creature pass: every bird body's two wing nodes follow its shoulders each frame. Shots in flight flap, perched and
 * loaded birds keep their wings tucked with a small twitch, and the waiting birds bob on the deck (presentation only).
 */
const waitBase = new Map<string, readonly [number, number, number]>();
/** Projectile nodes whose bird is down (hit something): wings folded, no flapping (filled by syncVisuals). */
const downedBirds = new Set<string>();
function syncBirdWings(): void {
  // Reduced motion keeps the wings attached but still (tucked, no bob).
  let k = 0;
  for (const [id, ammo] of BIRD_NODES) {
    k += 1;
    const body = node(id) as unknown as { position: readonly number[]; rotation: readonly number[]; scale: number | readonly number[]; visible: boolean; setPosition(x: number, y: number, z: number): unknown } | undefined;
    if (!body) continue;
    if (id.startsWith("ammo-wait-") && !REDUCED) {
      if (!waitBase.has(id)) waitBase.set(id, [body.position[0]!, body.position[1]!, body.position[2]!]);
      const b = waitBase.get(id)!;
      body.setPosition(b[0], b[1] + Math.abs(Math.sin(elapsed * 2.6 + k)) * 0.035, b[2]);
    }
    const flying = id.startsWith("v-proj-") && body.visible && !downedBirds.has(id);
    const wings = birdWingPoses(ammo, body, REDUCED ? (flying ? 0.15 : -1.25) : birdFlapAngle(elapsed, flying, k * 0.9));
    birdWingIds(id).forEach((wid, i) => {
      const w = node(wid);
      if (!w) return;
      const p = wings[i]!;
      w.setPosition(p.position[0], p.position[1], p.position[2]).setRotation(p.rotation[0], p.rotation[1], p.rotation[2]).setScale(p.scale).setVisible(body.visible);
    });
  }
}

function syncVisuals(): void {
  downedBirds.clear();
  for (const u of sim.forEachVisual()) {
    if (u.id.startsWith("piece-visual-")) {
      const idx = Number(u.id.slice(13));
      const pv = pieceVisuals.get(idx);
      if (pv) setPose(pv.nodeId, u);
    } else if (u.id.startsWith("projectile-")) {
      // Projectile records are never reused, so slots wrap; the sim yields records oldest first,
      // so a live newer shot always wins its slot over a dead older one.
      const rawIdx = Number(u.id.slice(11));
      const i = rawIdx % POOL.projectiles;
      const pid = projectileNodeId(i);
      if (u.visible) {
        const projRec = sim.projectileList()[rawIdx];
        const h = node(pid);
        if (projRec && sim.projectileDowned(projRec)) downedBirds.add(pid);
        if (h && projRec) {
          const fe = flightPoseEulerZYX(projRec.body.velocity);
          h.setPosition(u.position[0], u.position[1], u.position[2]);
          h.setRotation(fe[0], fe[1], fe[2]);
          h.setScale(0.48);
          h.setVisible(true);
        } else {
          setPose(pid, u, 0.48);
        }
        setNodeAnim(pid, "Jump_Loop", 1.5);
      } else parkProjectile(pid);
    } else if (u.id.startsWith("debris-")) {
      const i = Number(u.id.slice(7));
      const d = sim.debrisList()[i];
      if (d) {
        const h = node(debrisNodeId(i));
        if (h) {
          if (d.active) {
            applyLook(debrisNodeId(i), `debris:${d.matId}`, debrisLook(d.matId));
            setPose(debrisNodeId(i), u, [d.sx * 2.2, d.sy * 2.2, d.sz * 2.2]);
          } else {
            h.setVisible(false);
          }
        }
      }
    }
    // gull-N and windmill handled by dedicated rigs below
  }
  for (let g = 0; g < gullVisualCount; g += 1) syncGull(g);
  for (let m = 0; m < sim.windmillList().length; m += 1) syncWindmill(m);
  // SS47-V1: the sim's puff records are no longer drawn as spheres; consumeEvents fires the runtime VFX pack.
}

// --------------------------------------------------------------- vfx -----

/** Runtime VFX (GU47 E-F): presets registered by registerSiegeVfx; a missing effects surface is a no-op. */
function burst(kind: string, at: readonly number[], scale = 1): void {
  try {
    app.effects?.burst(kind, [at[0] ?? 0, at[1] ?? 0, at[2] ?? 0], scale === 1 ? undefined : { scale });
  } catch { /* effects are presentation only */ }
}

/** SS47-V2: ammo-tinted ribbon behind the shot in flight; stopped (and left to fade) when the shot dies. */
let shotTrail: AuraTrailHandle | null = null;
function startShotTrail(ammo: AmmoId): void {
  stopShotTrail();
  let last: string | null = null;
  for (const u of sim.forEachVisual()) if (u.id.startsWith("projectile-") && u.visible) last = u.id;
  if (!last || !app.effects) return;
  try {
    shotTrail = app.effects.trail(projectileNodeId(Number(last.slice(11)) % POOL.projectiles), {
      width: REDUCED ? 0.08 : 0.14, life: REDUCED ? 0.25 : 0.45, color: AMMO_TRAIL_COLOR[ammo], widthOverSpeed: [1, 9]
    });
  } catch { shotTrail = null; }
}
function stopShotTrail(): void {
  try { shotTrail?.stop(); } catch { /* already gone */ }
  shotTrail = null;
}

/** Island footprint (beach ring) in x/z: a body crossing the sea surface outside it splashes (SS47-V1). */
function overSea(x: number, z: number): boolean {
  return ((x - 1.6) / 9.8) ** 2 + ((z + 0.4) / 7.6) ** 2 > 1;
}
function triggerSeaRipple(x: number, z: number, strength = 0.9, radius = 2.0): void {
  let handle: SierraWaterHandle | undefined = getSeaWaterHandle();
  if (!handle) {
    try {
      const worldRuntime = (app as unknown as { world?: { water?: (id: string) => SierraWaterHandle } }).world;
      handle = worldRuntime?.water?.("siege-sea");
    } catch {
      handle = undefined;
    }
  }
  handle?.ripple?.(x, z, strength, radius);
}

const lastHeights = new Map<string | number, number>();
/** Read-only watcher over the sim's live shot and debris: a downward crossing of the sea surface splashes once. */
function watchSplashes(): void {
  const check = (id: string | number, p: AuraVec3, scale: number): void => {
    const prev = lastHeights.get(id);
    lastHeights.set(id, p[1]);
    if (prev !== undefined && prev > SEA_LEVEL + 0.05 && p[1] <= SEA_LEVEL + 0.05 && p[1] > SEA_LEVEL - 2 && overSea(p[0], p[2])) {
      burst(SIEGE_VFX.seaSplash, [p[0], SEA_LEVEL, p[2]], scale);
      triggerSeaRipple(p[0], p[2], 0.55, 1.4);
    }
  };
  // Shots, blocks and gulls splash from the sim's own "sea-splash" event (they sink there); debris splashes here.
  for (const d of sim.debrisList()) if (d.active) check(d.body.id, d.body.position as AuraVec3, 0.5);
}

/** Level loads start clean: no live particles, trails or scorch decals (SS47-V2). */
function clearRuntimeVfx(): void {
  stopShotTrail();
  lastHeights.clear();
  impactChunks.clear();
  groundHits.clear();
  groundDebris.clear();
  groundDebris.gravity = -(level.gravity?.[1] ?? -9.81);
  collapseSlowMoT = 0;
  try { app.effects?.clear(); } catch { /* presentation only */ }
}

// --------------------------------------------------- miniature focus ----

/** The chapter row the scene was built from (the look is chosen at boot from `?level=`). */
const LOOK_ROW = chapterLook(chapter.id);
let lastBand: TiltShiftBand | null = null;
let qaCrops: readonly QaCrop[] = [];

/** World box around the standing fort pieces (read-only over the sim), padded for block size. */
function fortBox(): { min: [number, number, number]; max: [number, number, number] } | null {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (const p of sim.pieceList()) {
    if (!p.alive) continue;
    const q = p.body.position;
    x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); z0 = Math.min(z0, q[2]);
    x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); z1 = Math.max(z1, q[2]);
  }
  if (!Number.isFinite(x0)) return null;
  const pad = 0.4;
  return { min: [x0 - pad, Math.max(0, y0 - pad), z0 - pad], max: [x1 + pad, y1 + pad, z1 + pad] };
}

/**
 * SS47-P1: retarget the signature tilt-shift band to hold the fort, the sling and the live shot, and publish the
 * E-I QA crops (fort, sling, far headland, sand, sea) for the capture. Runs after the camera moved this frame.
 */
function updateMiniatureFocus(): void {
  const w = stageEl.clientWidth || 1;
  const h = stageEl.clientHeight || 1;
  const project = (pts: readonly (readonly [number, number, number])[]) => pts.map((q) => projectWorld(q as [number, number, number]));
  const fort = fortBox();
  const fortPts = fort ? project(boxCorners(fort.min, fort.max)) : [];
  const slingPts = project(boxCorners([SLING_REST[0] - 0.6, 0, -0.5], [SLING_REST[0] + 0.6, SLING_REST[1] + 0.4, 0.5]));
  const ys: number[] = [];
  for (const q of [...fortPts, ...slingPts]) if (!q.behind) ys.push(q.y / h);
  const proj = sim.activeProjectile();
  if (proj && !proj.dead) {
    const q = projectWorld(proj.body.position as [number, number, number]);
    if (!q.behind) ys.push(q.y / h);
  }
  const band = tiltShiftBand(ys, LOOK_ROW.dof.bandWidth);
  // The 4.6.2 look has no tilt-shift node; Low tier disables blur (`maxBlur: 0`), High/Ultra restores miniature tilt-shift.
  const lowTier = params.get("tier") === "low" || app.quality?.tier === "low";
  const dofBlur = lowTier ? 0 : LOOK_ROW.dof.maxBlur;
  if (!ORIGINAL_LOOK && bandChanged(lastBand, band)) {
    lastBand = band;
    try {
      app.post?.setEffectEnabled("depthOfField", dofBlur > 0);
      app.post?.setEffect("depthOfField", {
        maxBlur: dofBlur,
        tiltShift: [band.bandCenter, band.bandWidth, 0]
      });
    } catch { /* post is presentation only */ }
  }
  const crops: QaCrop[] = [];
  const add = (c: QaCrop | null): void => { if (c) crops.push(c); };
  add(screenCrop("fort", fortPts, w, h));
  add(screenCrop("sling", slingPts, w, h));
  add(screenCrop("far-headland", project(boxCorners(QA_WORLD_BOXES.farHeadland.min, QA_WORLD_BOXES.farHeadland.max)), w, h, 0));
  add(screenCrop("sand", project(boxCorners(QA_WORLD_BOXES.sand.min, QA_WORLD_BOXES.sand.max)), w, h, 0));
  add(screenCrop("sea", project(boxCorners(QA_WORLD_BOXES.sea.min, QA_WORLD_BOXES.sea.max)), w, h, 0));
  qaCrops = crops;
  const qaHost = window as unknown as { __AURA_QA__?: Record<string, unknown> };
  const qa = (qaHost.__AURA_QA__ ??= {});
  qa.crops = qaCrops;
  qa.tiltShift = band;
  qa.chapterLook = LOOK_ROW.chapter;
  qa.look = ORIGINAL_LOOK ? "4.6.2" : "gu47";
}

// ------------------------------------------------------------------ hud --

const hud = new SiegeHud(document.getElementById("hud") ?? stageEl, {
  onFireAbility: () => fireAbility(),
  onReset: () => resetLevel(),
  onPause: (p) => { paused = p; hud.setPaused(p); if (!p) hud.setMode(mode); },
  onLevelSelect: (id) => { realLevelId = id; mode = "siege"; hud.setMode(mode); loadLevel(id); },
  onModeChange: (m) => setMode(m),
  onResult: (next) => {
    if (next === "next") {
      // Same star gate the Siege Map enforces.
      const nxt = level.id + 1;
      if (nxt >= LEVELS.length || !isLevelUnlocked(nxt, saved.stars)) return;
      realLevelId = nxt;
      loadLevel(nxt);
    } else if (next === "retry") {
      resetLevel();
    } else {
      setMode("map");
    }
  },
  onBandColor: (c) => {
    saved.bandColor = c; persist();
    const mat = ORIGINAL_LOOK ? material.pbr({ color: c, roughness: 0.6 }) : elasticBandMaterial(c, 0);
    node(SLING_IDS.bandL)?.setMaterial(mat);
    node(SLING_IDS.bandR)?.setMaterial(mat);
  },
  onFlagColor: (c) => {
    saved.flagColor = c; persist();
    node(PROP_IDS.flag)?.setMaterial(
      ORIGINAL_LOOK
        ? material.pbr({ color: c, roughness: 0.7 })
        : material.physical({ name: "banner cloth", color: c, roughness: 0.72, sheen: 0.52, sheenColor: "#ffb8a0" })
    );
  },
  onRangeShot: (ammo, powerPct, angleDeg) => {
    const power = (powerPct / 100) * 16.5;
    const rad = (angleDeg * Math.PI) / 180;
    if (sim.launch(ammo, [-7.4, 1.8, 0], [Math.cos(rad) * power, Math.sin(rad) * power, 0])) audio.cue("launch");
  },
  onMuteToggle: () => { muted = !muted; audio.setMuted(muted); return muted; },
  onQuickPan: () => {
    panToFort = !panToFort;
    if (camState === "aim") cutNext = false;
    hud.setPanLabel(panToFort);
  }
});
hud.setMuted(muted);

/** R, the reset button and the pause card's Restart: replay the level in play (the sandbox in range mode). */
function resetLevel(): void {
  audio.cue("ui-confirm");
  loadLevel(mode === "range" ? SANDBOX_LEVEL.id : level.id);
}

// apply persisted studio colours
{
  const mat = ORIGINAL_LOOK ? material.pbr({ color: saved.bandColor, roughness: 0.6 }) : elasticBandMaterial(saved.bandColor, 0);
  node(SLING_IDS.bandL)?.setMaterial(mat);
  node(SLING_IDS.bandR)?.setMaterial(mat);
  node(PROP_IDS.flag)?.setMaterial(
    ORIGINAL_LOOK
      ? material.pbr({ color: saved.bandColor === "#d94f30" ? saved.flagColor : saved.flagColor, roughness: 0.7 })
      : material.physical({ name: "banner cloth", color: saved.flagColor, roughness: 0.72, sheen: 0.52, sheenColor: "#ffb8a0" })
  );
}

function setMode(m: ModeId): void {
  if (m === "range" && mode !== "range") {
    realLevelId = level.id;
    loadLevel(SANDBOX_LEVEL.id);
  } else if (mode === "range" && m !== "range") {
    loadLevel(realLevelId);
  }
  mode = m;
  hud.setMode(m);
}

// sandbox level for the Trajectory Range — a lone tower + two gulls
const SANDBOX_LEVEL: LevelSpec = {
  id: 99, chapter: 0, slot: 0, name: "Trajectory Range",
  ammo: ["pebble", "pebble", "pebble", "pebble", "pebble", "pebble", "pebble", "pebble"],
  pieces: [
    { x: 7.2, y: 0.17, z: 0, hx: 0.35, hy: 0.17, hz: 0.35, material: "wood" },
    { x: 7.2, y: 0.51, z: 0, hx: 0.35, hy: 0.17, hz: 0.35, material: "wood" },
    { x: 7.2, y: 0.85, z: 0, hx: 0.35, hy: 0.17, hz: 0.35, material: "stone" },
    { x: 7.9, y: 0.3, z: 0.6, hx: 0.3, hy: 0.3, hz: 0.3, material: "wood", visual: "crate" },
    { x: 6.5, y: 0.14, z: -0.7, hx: 0.6, hy: 0.14, hz: 0.16, material: "glass" }
  ],
  gulls: [{ x: 7.2, y: 1.3, z: 0, perch: "perched" }, { x: 7.9, y: 0.9, z: 0.6, perch: "tucked" }],
  windmills: [],
  stars: [1000, 2500, 5000]
};

// -------------------------------------------------------------- events --

let chainCount = 0;
let chainWindowT = 0;

function consumeEvents(): void {
  for (const ev of sim.drainEvents()) {
    switch (ev.kind) {
      case "piece-broke": {
        chainCount = chainWindowT > 0 ? chainCount + 1 : 1;
        chainWindowT = 0.75;
        const chainMult = chainCount >= 6 ? 3 : chainCount >= 3 ? 2 : 1;
        levelScore += ev.points;
        pulseNeighbours(ev.at);
        avbdDestructible.applyImpact(ev.at, ev.material === "stone" || ev.material === "obsidian" ? 1350 : 920, 3.1);
        burst(breakPreset(ev.material), ev.at);
        groundDebris.burst(breakDebris(ev.material as SiegeMaterialId, ev.at, impactDirectionFor(ev.at)));
        flipbooks.spawnPlume(ev.at, ev.material === "stone" || ev.material === "obsidian" ? 1.4 : 1.15);
        impactChunks.spawnDirectional(
          ev.material === "stone" || ev.material === "obsidian" ? "stone" : "wood",
          ev.at,
          impactDirectionFor(ev.at),
          ev.material === "stone" || ev.material === "obsidian" ? 6 : 7
        );
        if (ev.material === "stone" || ev.material === "obsidian" || chainCount === 1 || chainCount % 3 === 0) {
          triggerImpactShockwave(ev.at, (id) => node(id));
        }
        const v64 = getSiegeV64Runtime();
        v64?.triggerDissolve([ev.at[0], ev.at[1], ev.at[2]]);
        v64?.evaluateImpactAcoustics([ev.at[0], ev.at[1], ev.at[2]], camPos);
        trauma = Math.min(1.4, trauma + 0.28);
        const sp = projectWorld(ev.at);
        hud.scorePopup(`+${ev.points}`, (sp.x / stageEl.clientWidth) * 100, (sp.y / stageEl.clientHeight) * 100);
        if (chainCount === 3 || chainCount === 6) {
          hud.toast(`×${chainMult} CHAIN!`, "gold");
        }
        audio.cue(ev.material === "glass" || ev.material === "ice" ? "glass-shatter" : ev.material === "stone" || ev.material === "obsidian" ? "stone-thud" : "wood-crack");
        break;
      }
      case "joint-snapped": {
        levelScore += ev.points;
        break;
      }
      case "gull-squashed": {
        levelScore += ev.points;
        burst(SIEGE_VFX.boarHit, ev.at);
        flipbooks.spawnPlume(ev.at, 1.35);
        flipbooks.spawnBlast(ev.at, ev.lastGull ? 1.85 : 1.45);
        triggerImpactShockwave(ev.at, (id) => node(id));
        trauma = Math.min(1.6, trauma + 0.5);
        const sp = projectWorld(ev.at);
        hud.scorePopup(`+${ev.points} SQUASHED!`, (sp.x / stageEl.clientWidth) * 100, (sp.y / stageEl.clientHeight) * 100, true);
        audio.cue("gull-squash");
        if (ev.lastGull) {
          hud.toast("LAST RAIDER!", "gold");
          bossToppleTimer = 1.1;
          bossToppleAt = [ev.at[0], ev.at[1], ev.at[2]];
          if (!REDUCED) collapseSlowMoT = Math.max(collapseSlowMoT, 0.92);
          impactRig.trigger({ freezeSeconds: 0.068, trauma: 0.56, fovKickDeg: 3.1 });
          impactChunks.spawnDirectional("wood", ev.at, impactDirectionFor(ev.at), 8);
          impactChunks.spawnDirectional("stone", ev.at, impactDirectionFor(ev.at), 6);
        }
        break;
      }
      case "gull-scare": {
        hopGull(ev.gull);
        audio.cue("gull-scare");
        break;
      }
      case "shot-fired": {
        panToFort = false;
        hud.setPanLabel(false);
        chainCount = 0;
        chainWindowT = 0;
        hud.toast(`${AMMO[ev.ammo].name} away!`);
        burst(SIEGE_VFX.launchDust, [SLING_REST[0], 0.62, 0]);
        flipbooks.spawnPlume([SLING_REST[0], 0.72, 0], 0.9);
        kick = 1;
        startShotTrail(ev.ammo);
        break;
      }
      case "ability": {
        burst(abilityPreset(ev.ammo), ev.at);
        if (ev.ammo === "ember") {
          avbdDestructible.applyImpact(ev.at, 1950, 4.5);
          const crater = blastDebris(ev.at);
          if (crater) groundDebris.burst(crater);
        }
        flipbooks.spawnBlast(ev.at, ev.ammo === "ember" ? 2.1 : 1.35);
        triggerImpactShockwave(ev.at, (id) => node(id));
        const sp = projectWorld(ev.at);
        hud.scorePopup(AMMO[ev.ammo].abilityName.toUpperCase() + "!", (sp.x / stageEl.clientWidth) * 100, (sp.y / stageEl.clientHeight) * 100, true);
        break;
      }
      case "windmill-smashed": {
        levelScore += ev.points;
        burst(SIEGE_VFX.windmillSmash, ev.at);
        flipbooks.spawnPlume(ev.at, 1.5);
        flipbooks.spawnBlast(ev.at, 1.5);
        triggerImpactShockwave(ev.at, (id) => node(id));
        impactChunks.spawnDirectional("wood", ev.at, impactDirectionFor(ev.at), 9);
        groundDebris.burst({ ...breakDebris("wood", ev.at, impactDirectionFor(ev.at)), count: 24 });
        trauma = Math.min(1.6, trauma + 0.45);
        audio.cue("windmill-snap");
        hud.toast("WINDMILL SMASHED +150");
        break;
      }
      case "shot-settled": {
        stopShotTrail();
        onShotSettled();
        break;
      }
      case "slowmo": {
        if (!REDUCED) collapseSlowMoT = Math.max(collapseSlowMoT, 0.85);
        impactRig.trigger({ freezeSeconds: 0.062, trauma: 0.46, fovKickDeg: 2.6 });
        if (!REDUCED) hud.toast("SLOW-MO COLLAPSE", "gold");
        break;
      }
      case "sea-splash": {
        // Past the shoreline there is no ground in the sim: the shot, block or gull sinks here.
        burst(SIEGE_VFX.seaSplash, ev.at, ev.what === "projectile" ? 1 : 0.8);
        triggerSeaRipple(ev.at[0], ev.at[2], ev.what === "projectile" ? 1.0 : 0.78, ev.what === "projectile" ? 2.4 : 1.7);
        break;
      }
    }
  }
}

function onShotSettled(): void {
  if (sim.gullsAlive() === 0) { endLevel(true); return; }
  camState = "aim";
  if (shotsUsed >= level.ammo.length) {
    endLevel(false);
  }
}

function endLevel(won: boolean): void {
  if (resultOpen) return;
  // Trajectory Range shots are free practice: no result card, no stars, no unlocks.
  if (mode === "range") return;
  resultOpen = true;
  resultWon = won;
  camState = "result";
  let bonus = 0;
  if (won) {
    for (let i = shotsUsed; i < level.ammo.length; i += 1) bonus += AMMO[level.ammo[i]!].spareBonus;
    levelScore += bonus;
  }
  const stars = won ? Math.max(1, starRating(levelScore, level.stars)) : 0;
  if (won && (saved.stars[level.id] ?? 0) < stars) {
    saved.stars[level.id] = stars;
    saved.bestLevel = Math.max(saved.bestLevel, level.id + 1);
    persist();
  }
  if (won) audio.cue("level-clear"); else audio.cue("level-fail");
  const hasNext = level.id + 1 < LEVELS.length && isLevelUnlocked(level.id + 1, saved.stars);
  hud.showResult({
    won, stars, score: levelScore, bonus,
    levelName: `${CHAPTERS[level.chapter]!.name} · ${level.slot + 1}. ${level.name}`,
    hasNext
  });
  for (let i = 0; i < stars; i += 1) setTimeout(() => audio.cue("star-chime"), 350 + i * 320);
}

// -------------------------------------------------------------- demo ----

/** Autoplay driver (./game/autopilot.ts): aims, draws, releases and fires powers through the normal input path. */
const demo = createAutopilot();
const demoHooks = {
  canAim,
  resultOpen: () => resultOpen,
  resultWon: () => resultWon,
  currentAmmo,
  shotActive: () => sim.isShotActive(),
  abilityUsed: () => sim.activeProjectile()?.abilityUsed ?? true,
  setDraw: (px: number, py: number) => {
    aim.pullX = px;
    aim.pullY = py;
    aim.state = "dragging";
    camState = "aim";
  },
  release: () => {
    fireShot();
    aim.state = "idle";
  },
  ability: fireAbility,
  nextLevel: () => {
    const nxt = (level.id + 1) % LEVELS.length;
    realLevelId = nxt;
    loadLevel(nxt, { announce: false });
  },
  retryLevel: () => {
    loadLevel(level.id, { announce: false });
  }
};

/** Autoplay harness (`@aura3d/engine/game`) + level autopilot driver. */
const autoplayHarness = createAutoplayHarness({
  enabled: autoPlay || DEMO,
  restartDelay: 3.2,
  isFinished: () => resultOpen,
  onRestart: () => {
    if (resultWon) demoHooks.nextLevel();
    else demoHooks.retryLevel();
  }
});

function demoTick(dt: number): void {
  autoplayHarness.enabled = autoPlay || DEMO;
  demo.tick(dt, sim, demoHooks);
  autoplayHarness.tick(dt);
}

// --------------------------------------------------------------- evidence --

let frames = 0;
let lastError: string | null = null;

function evidence(): Record<string, unknown> {
  const parts = sim.scoreParts();
  return {
    schema: "slingshot-siege-evidence/1.0",
    appId: "showcase-slingshot-siege",
    route: "/apps/showcase-slingshot-siege/",
    classification: "showcase",
    publicShowcase: true,
    frames,
    mode,
    demo: DEMO || autoPlay,
    seed: SEED,
    level: { id: level.id, chapter: level.chapter, name: level.name, sandbox: mode === "range" },
    cameraState: camState,
    intro: { done: intro.done, skipped: intro.skipped, shot: intro.shot, t: Math.round(intro.t * 100) / 100 },
    fortFraction: qaCrops.find((c) => c.name === "fort")?.h ?? null,
    score: Math.round(levelScore),
    starsEarned: starRating(levelScore, level.stars),
    shotsUsed,
    shotsLeft: Math.max(0, level.ammo.length - shotsUsed),
    currentAmmo: currentAmmo(),
    aim: (() => {
      // live draw state — a capture can film one full draw-hold-release cycle off this
      const s = solveDraw(visualPullX, visualPullY);
      return {
        drawing: aim.state === "dragging",
        drawT: Number(s.drawT.toFixed(3)),
        pouchPos: [Number(s.pouch[0].toFixed(3)), Number(s.pouch[1].toFixed(3)), Number(s.pouch[2].toFixed(3))] as [number, number, number],
        power: Number(s.speed.toFixed(2)),
        launchDir: [Number(s.dir[0].toFixed(4)), Number(s.dir[1].toFixed(4)), Number(s.dir[2].toFixed(4))] as [number, number, number]
      };
    })(),
    abilityReady: sim.isShotActive() && !!sim.activeProjectile() && !sim.activeProjectile()!.abilityUsed,
    gulls: { alive: sim.gullsAlive(), total: sim.gullList().length },
    // The live shot (capture tooling: follow, sea splash, spent-bird rest): position, linear speed, down after a hit.
    projectile: (() => {
      const p = sim.activeProjectile();
      if (!p) return null;
      const q = p.body.position;
      return { at: [Number(q[0].toFixed(2)), Number(q[1].toFixed(2)), Number(q[2].toFixed(2))], speed: Number(Math.sqrt(linearSpeed2(p.body)).toFixed(2)), downed: sim.projectileDowned(p) };
    })(),
    pieces: { alive: sim.piecesAlive(), total: sim.pieceList().length },
    windmills: sim.windmillList().map((w) => ({ broken: w.broken })),
    bodies: sim.totalBodyCount(),
    joints: sim.jointCount(),
    sleepingPct: sim.sleepingPct(),
    simTime: Number(sim.simTime().toFixed(2)),
    slowmo: sim.inSlowmo(),
    physicsBackend: (() => { try { return (sim.world.snapshot().backend as unknown as { active?: string })?.active ?? "rapier"; } catch { return "rapier"; } })(),
    savedStars: Object.values(saved.stars).reduce((a, b) => a + b, 0),
    resultOpen,
    paused,
    audio: audio.state(),
    pools: { blocks: POOL.blocks, crates: POOL.crates, planks: POOL.planks, unassigned: pieceSlots.filter((x) => x === null).length },
    error: lastError
  };
}

function publishEvidence(): void {
  const ev = evidence();
  const w = window as unknown as Record<string, unknown>;
  w.__SLINGSHOT_SIEGE__ = ev;
  // canonical contract: evidence keyed by route id under the shared beacon
  const bucket = (w.__AURA3D_GAME_EVIDENCE__ ??= {}) as Record<string, unknown>;
  bucket["showcase-slingshot-siege"] = ev;
  w.__AURA3D_ROUTE__ = {
    appId: "showcase-slingshot-siege",
    route: "/apps/showcase-slingshot-siege/",
    classification: "showcase",
    publicShowcase: true
  };
}

// -------------------------------------------------------------- controls --

function refreshHud(): void {
  const proj = sim.activeProjectile();
  hud.update({
    mode,
    level,
    score: levelScore,
    ammo: level.ammo,
    shotsUsed,
    ammoLeft: Math.max(0, level.ammo.length - shotsUsed),
    currentAmmo: proj ? proj.ammo : currentAmmo(),
    abilityReady: sim.isShotActive() && !!proj && !proj.abilityUsed,
    gullsLeft: sim.gullsAlive(),
    gullsTotal: sim.gullList().length,
    stars: saved.stars,
    paused,
    muted,
    unlockedCount: LEVELS.filter((l) => isLevelUnlocked(l.id, saved.stars)).length,
    bandColor: saved.bandColor,
    flagColor: saved.flagColor
  });
}

// -------------------------------------------------------------- frame -----

let elapsed = 0;
try {
  assignPieceVisuals();
  camState = "aim";
  syncVisuals();
  flushInstancePools();
  syncSling(0);
  updateCamera(0, 0);
  refreshVp();
  hud.setMode(mode);
  hud.setCoach(showCoach());
  hud.showBanner(`${CHAPTERS[level.chapter]!.name}`, `Level ${level.slot + 1} — ${level.name}`);
} catch (err) {
  lastError = String(err);
}

gameApp.onFrame(({ dt }) => {
  if (!appReady || isDocumentHidden()) return;
  frames += 1;
  elapsed += dt;
  // Level loads and resets while paused re-slot blocks outside syncVisuals: submit them here too (dirty families only).
  flushInstancePools();
  try {
    // createGameApp already updated the owned input for this frame; a second update() here
    // cleared the pressed edges before they were read, so R/P/M/Q never fired.
    if (input?.pressed("reset")) resetLevel();
    if (input?.pressed("pause")) { paused = !paused; hud.setPaused(paused); if (!paused) hud.setMode(mode); }
    if (input?.pressed("map")) setMode(mode === "map" ? "siege" : "map");

    // Keyboard aiming (WASD / Arrow keys) and launching (Space / Enter / KeyE / KeyF)
    const aimUp = heldKeys.has("KeyW") || heldKeys.has("ArrowUp");
    const aimDown = heldKeys.has("KeyS") || heldKeys.has("ArrowDown");
    const aimLeft = heldKeys.has("KeyA") || heldKeys.has("ArrowLeft");
    const aimRight = heldKeys.has("KeyD") || heldKeys.has("ArrowRight");
    if (canAim() && (aimUp || aimDown || aimLeft || aimRight)) {
      if (aim.pullX === 0 && aim.pullY === 0) {
        aim.pullX = -1.35;
        aim.pullY = -0.52;
      }
      if (aimUp) aim.pullY = Math.max(-1.1, aim.pullY - dt * 1.15);
      if (aimDown) aim.pullY = Math.min(-0.08, aim.pullY + dt * 1.15);
      if (aimLeft) aim.pullX = Math.max(-PULL_MAX, aim.pullX - dt * 1.15);
      if (aimRight) aim.pullX = Math.min(-0.55, aim.pullX + dt * 1.15);
      [aim.pullX, aim.pullY] = clampPull(aim.pullX, aim.pullY);
      aim.state = "dragging";
      camState = "aim";
    }

    const launchPressed =
      justPressedKeys.has("Space") ||
      justPressedKeys.has("Enter") ||
      justPressedKeys.has("KeyE") ||
      justPressedKeys.has("KeyF");
    if (launchPressed) {
      if (sim.isShotActive()) {
        fireAbility();
      } else if (canAim()) {
        if (Math.hypot(aim.pullX, aim.pullY) < 0.35) {
          aim.pullX = -1.45;
          aim.pullY = -0.58;
        }
        fireShot();
        aim.state = "idle";
      }
    } else if (input?.pressed("ability") && sim.isShotActive()) {
      fireAbility();
    }
    justPressedKeys.clear();

    lastImpactState = impactRig.step(dt);
    if (collapseSlowMoT > 0) collapseSlowMoT = Math.max(0, collapseSlowMoT - dt);
    const collapseScale = collapseSlowMoT > 0 && !REDUCED
      ? 0.26 + 0.74 * Math.pow(1 - Math.min(1, collapseSlowMoT / 0.92), 2.2)
      : 1;
    const visualSimDt = lastImpactState.simDt * collapseScale;
    if (chainWindowT > 0) chainWindowT = Math.max(0, chainWindowT - dt);
    if ((DEMO || autoPlay) && !paused) demoTick(dt);
    if (!paused) {
      sim.update(visualSimDt);
      presenter.afterStep();
      consumeEvents();
      const avbdFractures = avbdDestructible.step(visualSimDt);
      if (avbdFractures.length > 0) {
        const cap = Math.min(avbdFractures.length, 3);
        for (let i = 0; i < cap; i += 1) {
          const f = avbdFractures[i]!;
          burst(breakPreset(f.material === "brick" ? "stone" : "wood"), f.anchor, 0.8);
          flipbooks.spawnPlume(f.anchor, f.material === "brick" ? 1.25 : 0.98);
          impactChunks.spawnDirectional(f.material === "brick" ? "stone" : "wood", f.anchor, impactDirectionFor(f.anchor), 3);
        }
        trauma = Math.min(1.4, trauma + 0.08 * cap);
      }
      impactChunks.step(visualSimDt);
      watchGroundHits();
      groundDebris.step(visualSimDt);
      stepImpactShockwaves(dt, (id) => node(id));
      stepCoastalSeagullFlock(REDUCED ? dt * 0.25 : dt, (id) => node(id));
      node("siege-shore-foam")?.setUniform?.("foamClock", elapsed);
      // Visual-only reads of the sim: end the shot ribbon before its node parks below the stage, splash the sea.
      if (shotTrail && !sim.activeProjectile()) stopShotTrail();
      watchSplashes();
      // out-of-ammo + settled watchdog for levels that end without a fresh shot
      if (!sim.isShotActive() && !resultOpen && shotsUsed >= level.ammo.length) {
        settledSinceEmpty += dt;
        if (settledSinceEmpty > 1.6) endLevel(sim.gullsAlive() === 0);
      } else {
        settledSinceEmpty = 0;
      }
      // early-clear: last gull gone while a shot is flying → let the sim settle
      // via its own shot-settled path (slow-mo window) — no early end.
      // Late topple: the last gull falls after the shot already settled, so no
      // shot-settled event is coming. End the level after a short grace period.
      if (!sim.isShotActive() && !resultOpen && mode === "siege" && sim.gullList().length > 0 && sim.gullsAlive() === 0) {
        clearedSinceSettle += dt;
        if (clearedSinceSettle > 1.2) endLevel(true);
      } else {
        clearedSinceSettle = 0;
      }
    }
    if (frames % 30 === 0 && pendingLooks.size > 0) flushPendingLooks();
    updateTweens(dt);
    syncVisuals();
    flushInstancePools();
    syncSling(dt);
    // SS47-AN1: move the existing pennant about its mast without another draw
    // or touching the simulation. The cloth asset/clip is still a separate need.
    if (!ORIGINAL_LOOK && !REDUCED) {
      const yaw = 0.16 * Math.sin(elapsed * 1.7) + 0.04 * Math.sin(elapsed * 3.1);
      node(PROP_IDS.flag)?.setPosition(FLAG_MAST.x + 0.54 * Math.cos(yaw), 5.15, FLAG_MAST.z - 0.54 * Math.sin(yaw)).setRotation(0, yaw, 0);
    }
    syncBirdWings();
    // Idol moving parts: the island windmill's sail cross turns about its axle with game time (presentation only).
    if (!ORIGINAL_LOOK && !REDUCED) {
      const sails = windmillSailPose(elapsed);
      node(WINDMILL_SAILS_ID)?.setPosition(sails.position[0], sails.position[1], sails.position[2]).setRotation(sails.rotation[0], sails.rotation[1], sails.rotation[2]);
    }
    updateCamera(dt, elapsed);
    const shot = camState === "follow" ? sim.activeProjectile() : undefined;
    comfort.update(dt, (stageEl.clientWidth || 1) / (stageEl.clientHeight || 1), shot
      ? { x: shot.body.position[0], y: shot.body.position[1], z: shot.body.position[2], halfWidth: 0.7, halfHeight: 0.7, halfDepth: 0.8 }
      : null);
    getSiegeV64Runtime()?.step(dt, elapsed, camPos, node);
    refreshVp();
    if (frames % 2 === 0) updateMiniatureFocus();
    if (frames % 4 === 0) refreshHud();
    if (frames % 10 === 0) publishEvidence();
  } catch (err) {
    lastError = String(err);
    if (frames % 60 === 0) console.error("[slingshot-siege]", err);
  }
});

/** The boot warm-up (`window.__SS_WARM__`): programs, HDRI and Idol texture upgrades settled before play. */
let warmResult: Awaited<ReturnType<typeof warmPrograms>> | null = null;
(window as unknown as { __SS_WARM__?: () => typeof warmResult }).__SS_WARM__ = () => warmResult;
/** Boot timeline (ms since navigation) for load-time audits: entry evaluated, renderer mounted, warm-up done. */
const bootTimeline: { entry: number; rendererReady: number | null; warmDone: number | null } = { entry: Math.round(performance.now()), rendererReady: null, warmDone: null };
(window as unknown as { __SS_BOOT__?: () => typeof bootTimeline }).__SS_BOOT__ = () => bootTimeline;

// render-error / device-loss surface
{
  const errBox = document.getElementById("render-error");
  const errDetail = document.getElementById("render-error-detail");
  const show = (msg: string) => {
    errBox?.classList.remove("is-hidden");
    if (errDetail) errDetail.textContent = msg;
  };
  const hide = () => errBox?.classList.add("is-hidden");
  try { app.onRendererError?.((e) => show(`Renderer error (${e.code}): ${e.message}`)); } catch { /* optional */ }
  try {
    app.onDeviceLost(() => show("The WebGL context was lost — waiting for it to return…"));
    app.onDeviceRestored(() => hide());
  } catch { /* optional */ }
  if (app.deviceLost?.()) show("The WebGL context was lost during startup.");
  // Idol wow pass (FIRST-SECONDS): every Idol GLB the game uses (birds, raiders, slingshot, landmarks and all six far
  // islands, inactive chapters parked hidden) is mounted with the boot scene, so no chapter switch brings in a new
  // model. Their 1K texture upgrades and program variants are settled here, before the frame loop runs game logic
  // (appReady) and before the loading veil lifts, so no draw is skipped in the first seconds of the first shot.
  const warmed = loading.track(app.ready(), 1, "renderer").then(async () => {
    if (routeLifetime.signal.aborted) return;
    bootTimeline.rendererReady = Math.round(performance.now());
    warmResult = await warmPrograms(app, { environmentTimeoutMs: 20_000, textureTimeoutMs: 30_000, maxFrames: 24 });
    if (routeLifetime.signal.aborted) return;
    if (SURFACES && !ORIGINAL_LOOK) {
      const aspect = (stageEl.clientWidth || 1) / (stageEl.clientHeight || 1);
      await warmIslandViews(app, () => updateCamera(0, 0), routeLifetime.signal, aspect);
      if (routeLifetime.signal.aborted) return;
      warmResult = await warmPrograms(app, { waitForEnvironment: false, textureTimeoutMs: 30_000, maxFrames: 8 });
      if (routeLifetime.signal.aborted) return;
    }
    bootTimeline.warmDone = Math.round(performance.now());
  });
  void warmed.then(() => {
    if (routeLifetime.signal.aborted) return;
    appReady = true;
    loading.done("ready");
    window.clearInterval(loadingCreep);
    loadingVeil?.classList.add("is-done");
    window.setTimeout(() => loadingVeil?.classList.add("is-gone"), 400);
    document.body.dataset.aura3dReady = "true";
    const diag = app.diagnostics?.();
    const errs = (diag as { errors?: readonly { message?: string }[] } | undefined)?.errors ?? [];
    const fatal = errs.find((e) => (e.message ?? "").length > 0);
    if (fatal?.message) show(`Renderer mount reported: ${fatal.message}`);
    flushPendingLooks();
    publishEvidence();
    refreshHud();
  }).catch(() => {
    if (routeLifetime.signal.aborted) return;
    window.clearInterval(loadingCreep);
    loadingVeil?.classList.add("is-gone");
    show("Renderer mount failed — WebGL2 is required.");
  });
}

// deterministic evidence hooks for capture tooling
const w = window as unknown as Record<string, unknown>;
// canonical §7.2.1 beacon: route + app handle + live state getters
installGameBeacon({ route: "showcase-slingshot-siege" }).publishEvidence({
  get app() { return app; },
  get scene() { return app.scene; },
  get state() { return paused ? "paused" : resultOpen ? "result" : sim.isShotActive() ? "shot-in-flight" : "aiming"; },
  get frame() { return frames; },
  get level() { return level.id; },
  get mode() { return mode; },
  get evidence() { return evidence(); }
});
w.__SS_STATE__ = () => evidence();
w.__SS_PUMP__ = (n = 60) => { for (let i = 0; i < n; i += 1) app.advance(1 / 60); return evidence(); };
w.__SS_FIRE__ = (ammo: AmmoId | undefined = currentAmmo() ?? undefined, origin: [number, number, number] = [-7.4, 1.8, 0], velocity: [number, number, number] = [9.5, 7.5, 0]) => {
  if (ammo && sim.launch(ammo, origin, velocity)) camState = "follow";
  return evidence();
};
w.__SS_DEBUG__ = {
  /** Resolved GLB material factors of the first `n` piece nodes (SS-4 / SS-16 evidence). */
  blockLooks(n = 8) {
    const out: { piece: number; node: string; material: string; look: string | undefined; baseColor: readonly number[] | null; pending: boolean }[] = [];
    sim.pieceList().slice(0, n).forEach((p, i) => {
      const id = pieceVisuals.get(i)?.nodeId;
      if (!id) return;
      const info = modelMaterials(id)?.inspectMaterials()[0];
      out.push({ piece: i, node: id, material: p.spec.material, look: lookKeys.get(id), baseColor: info ? [...info.baseColorFactor].map((v) => Number(v.toFixed(3))) : null, pending: pendingLooks.has(id) });
    });
    return out;
  },
  project(p: [number, number, number]) { refreshVp(); return projectWorld(p); },
  /** Live piece centres and half heights (beach-rest audits: a block on the sand sits one half extent above it). */
  pieces() { return sim.pieceList().filter((p) => p.alive).map((p) => ({ at: p.body.position.map((v) => Number(v.toFixed(3))), hy: p.spec.hy })); },
  /** GU47 phase 7: visible blocks per instanced family (solid-block rows; empty on the GLB-block night row). */
  liveBlocks() { return BLOCK_POOL?.liveCounts() ?? {}; }
};
w.__SS_LEVEL__ = (id: number) => { realLevelId = Math.min(Math.max(0, id), LEVELS.length - 1); loadLevel(realLevelId); return evidence(); };

publishEvidence();
refreshHud();
