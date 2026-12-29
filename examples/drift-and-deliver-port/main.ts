/**
 * Gridlock Courier on Aura3D: boot, fixed-step loop, input, HUD, scene and capture hooks.
 *
 * The driving model lives in `sim.ts` (pure, deterministic), the city and pickups in
 * `world.ts`, the chase camera in `chase.ts`. This file renders them through the public `@aura3d/engine`
 * surface only, and installs the deterministic QA surface (`__sim`, `__tp`, `__game`, `__gameEntities`,
 * `__dbg.nearSolids`) for replay verification.
 */
import { createAuraApp, createAuraRouteHealthSnapshot, createFixedStepLoop, geometry, installQaHooks, material, primitives, text3D, type AuraApp, type AuraPhotometricProfile } from "@aura3d/engine";
import "../../apps/showcase-port-shared/hud-tokens.css";
import "../../apps/showcase-port-shared/quickbar.css";
import { createCameraClearance, createImpactRig, createSnapshotInterpolator, drawCanvasMinimap, summarizeTextureUpgrade, warmPrograms } from "@aura3d/engine/game";
import { SNAP_DISTANCE, blendPresentedInto, createPresented, type Presented } from "./presentation";
import { buildLook, coinMatInto, createShiftGradingLut, mat, matInto, type LookRig } from "./look";
import { furnitureSolids } from "./city";
import { createShift, formatClock, recordBest, stepShift, type ShiftEvent } from "./shift";
import { mountTouchControls } from "./touch";
import { drivingKey, keyAction } from "./input";
import { chaseFraming, setChaseFraming, setReducedMotion } from "./chase";
import { parseAt, parseLook, phaseAt, todSeconds } from "./phases";
import { SkidMarks, COURIER_TEAL } from "./fx";
import { beaconMaterial, createShiftRuntime, padMaterial, ringMaterial, shiftSceneNodes, type ShiftRuntime } from "./shiftRuntime";
import { shiftCrops } from "./qa";
import { createAudio } from "./audio";
import { applyMotorsportHudTheme, districtLayers, drawDial, slamStamp, ticketText } from "./hud";
import { BOARD, boardPose, textOrigin, textWidth } from "./board";
import { bannerNodes } from "./banners";
import { INTRO, SIDE_SHOT, headlightFlare, introPose, introWanted, orbitPose, sideShotPose, sideShotWanted, warmIntroViews, type CarPose } from "./cinema";
import { courierBraking, createPitch, placeHalos, stepPitch } from "./brakes";
import { createBlackFrameWatch, healParams, healStage, type BlackFrameWatch } from "@aura3d/debug";
import { createLoadingProgress } from "../shared/loading-progress";
import { labAppOptions, labRenderWorker, readLabFlags } from "../shared/lab-flags";
import {
  HERO_COURIER_WHEEL_POSES,
  HERO_COURIER_WHEEL_RADIUS,
  buildHeroCourierRigNode,
  buildHeroCourierWheelNode
} from "./vehicles";
import { buildDropoffParcelKioskNode, dropoffKioskPose, kioskSolid } from "./art/proceduralModels";
import { idolCourierNode, idolEnabled } from "./idol";
import { IDOL_WHEEL_LAYOUT, TRAFFIC_WHEEL_IDS, advanceShownSpin, courierWheelPlacement, idolCourierWheelPoses, stepTrafficWheels } from "./wheels";
import { WALKER_POOL, placeWalkers, walkerNodes, warmWalkerPalettes } from "./walkers";
import { toArrays } from "./mesh";
import { snapChase, stepChase, type ChaseState } from "./chase";
import { beamGeometry, beamSpec } from "./headlights";
import { createAutopilot } from "./autopilot";
import { installSpeedStreaks, type SpeedStreaks } from "./speedStreaks";
import { MotionComfort } from "../shared/motion-comfort";
import { createRoadSpray, type RoadSpray } from "../../apps/showcase-teleoperator/src/roadSpray";
import { detectSplashTier } from "../shared/liquid-splash";
import { puddleAt } from "./wet";
import { courierSightTargets, createOccluderFader, takeFadeLayers, type OccluderFader } from "./occluderFade";
import { CONFIG, NO_KEYS, createCar, stateVector, stepCar, teleport, type Footprint, type Keys, type Solid } from "./sim";
import {
  PITCH,
  buildBlocks,
  buildBuildings,
  buildPickups,
  buildTraffic,
  buildingSolids,
  clearPickups,
  collectPickups,
  stepTraffic,
  tickCombo,
  trafficContact
} from "./world";

const HEAL_STORAGE_KEY = "drift-heal-stage";
const params = new URLSearchParams(location.search);
for (const [key, value] of Object.entries(healParams(healStage(undefined, undefined, HEAL_STORAGE_KEY)))) if (!params.has(key)) params.set(key, value);
const config = {
  manual: params.get("manual") === "1",
  /** `?autoplay=1` (owner standard, Nov 18; `?autopilot=1` / `?demo=1` are aliases): the computer drives the shift hands-free. */
  autoplay: ["autoplay", "autopilot", "demo"].some((k) => params.get(k) === "1"),
  autostart: params.get("autostart") === "1" || params.get("manual") === "1" || ["autoplay", "autopilot", "demo"].some((k) => params.get(k) === "1"),
  quality: (params.get("quality") === "low" ? "low" : "high") as "high" | "low",
  /** diagnostics switches: `ao=1` turns screen-space AO on, `env=0` drops the HDRI light, `shadow=0` drops the sun's shadows */
  /** `models=0` falls back to the code-built car shells (diagnostics) */
  models: params.get("models") !== "0",
  /** Idol pass (image-to-3D courier, traffic, people, landmarks, street props); `?idol=0` shows the procedural kit */
  idol: params.get("models") !== "0" && idolEnabled(),
  ao: params.get("ao") !== "0",
  env: params.get("env") !== "0",
  shadow: params.get("shadow") !== "0",
  fog: params.get("fog") !== "0",
  post: params.get("post") !== "0",
  /** `aa=0` drops anti-aliasing only; `tm=aces|neutral|none|...` overrides the default AgX tone-mapping operator */
  aa: params.get("aa") !== "0",
  tm: params.get("tm") ?? "agx",
  heal: params.get("heal") !== "0",
  /** `warm=0` skips the program warm-up so the first frames can miss draws (diagnostics for the first-frame regression spec) */
  warm: params.get("warm") !== "0",
  /** `warmenv=0` skips waiting for the environment HDRI in the warm-up (diagnostics for the first-frames regression spec) */
  warmEnv: params.get("warmenv") !== "0",
  /** `warmtex=0` skips waiting for pending texture upgrades in the warm-up (diagnostics for the first-frames regression spec) */
  warmTex: params.get("warmtex") !== "0",
  /** how long the warm-up waits for the environment HDRI and for texture upgrades; the regression spec raises it for a slow software-GL runner */
  warmEnvMs: Math.max(0, Number(params.get("warmenvms")) || 30_000),
  healFrames: Number(params.get("healframes")) || undefined,
  sky: params.get("sky") !== "0",
  /** `roadcells=N` splits the road plane into N x N cells (default one per 60 m tile; diagnostics for the road-flip investigation) */
  roadCells: Number(params.get("roadcells")) ? Math.max(1, Math.min(64, Math.floor(Number(params.get("roadcells"))))) : undefined,
  exposure: Number(params.get("exposure") ?? "1.12") || 1.12,
  sun: Number(params.get("sun") ?? "4.4") || 4.4,
  /** `skyfill=N` overrides the hemisphere fill intensity (diagnostics for the LIGHT-05 retune; default from `SKY_FILL`) */
  skyFill: params.has("skyfill") ? Number(params.get("skyfill")) : undefined,
  /** `neutral=N` overrides the neutral-room fill on the lights-only path (`env=0`; default `LIGHTS_ONLY_NEUTRAL`) */
  neutral: params.has("neutral") ? Number(params.get("neutral")) : undefined,
  /** `shift=N`: shift length in seconds (default 180; probes shorten it to reach the results screen) */
  shiftSeconds: Math.max(5, Number(params.get("shift")) || 180),
  /** `props=0` leaves the street furniture without colliders (diagnostics) */
  props: params.get("props") !== "0",
  /** GU47 WP-28: `look=original` keeps the 4.6.1 look; default is the time-of-day shift look */
  look: parseLook(params.get("look"), params.get("env") !== "0", parseAt(params.get("at"))),
  /** GU47 WP-28: `at=N` pins the time-of-day clock at N seconds of 180 (visual only; golden 10, sunset 120, bluehour 170) */
  at: parseAt(params.get("at")),
  /** `flash=reduced` caps the delivery flash (PRD §6.3 reduced flash); reduced motion implies it */
  reducedFlash: params.get("flash") === "reduced",
  /** Measured IES low-beam profile on the headlight spot (`?ies=1` or `?lights=ies` opts in; OFF by default). */
  ies: params.get("ies") === "1" || params.get("lights") === "ies"
};
const shiftLook = config.look === "shift";
const skid = new SkidMarks();
let shiftRuntime: ShiftRuntime | null = null;
const BEST_KEY = "gridlock-courier-best";

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`drift-and-deliver-port: #${id} is missing`);
  return el as T;
};
const canvas = $<HTMLCanvasElement>("world");
const STEP = 1 / 60;
/** Measured from the original's car model (`footprint`), see evidence/crayon-capture. */
const FOOTPRINT: Footprint = { halfW: 0.9954000015020373, halfD: 2.14200003592372 };

/* ------------------------------------------------------------------ world data */

const blocks = buildBlocks();
const buildings = buildBuildings(blocks);
const solids: Solid[] = buildingSolids(buildings);
const pickups = buildPickups();
// two of the seeded stars and hearts land inside a wall: push every pickup 1.5 m clear of the buildings
clearPickups(pickups, solids, 1.5);
const traffic = buildTraffic();
const trafficStart = traffic.map((t) => ({ ...t }));
const car = createCar();
/** `intro` (GU47 WP-28 GC-C1): the 6 s camera intro after Start; the sim does not step until it ends or is skipped. */
type Phase = "splash" | "intro" | "playing" | "paused" | "results";
const game = { phase: "splash" as Phase, score: 0, collected: 0 };
let shift = createShift(config.shiftSeconds);
const audio = config.manual ? null : createAudio();
const keys: Keys = { ...NO_KEYS };
/** Autoplay driver (autopilot.ts): it feeds the same Keys path a player does; I toggles it in play. */
const pilot = createAutopilot();
let autoplayOn = config.autoplay && !config.manual;
const AUTOPLAY_RESULTS_MS = 3500;
const pilotWorld = { get job() { return shift.job; }, pickups, traffic };
const camState: ChaseState = snapChase({ x: car.x, z: car.z, y: 0, heading: car.heading, speed: 0, boosting: false, shake: 0 });

const cell = (v: number): number => Math.floor(v / 24);
type Grid<T extends { x: number; z: number; hw: number; hd: number }> = Map<string, T[]>;
function insert<T extends { x: number; z: number; hw: number; hd: number }>(grid: Grid<T>, s: T): void {
  for (let cx = cell(s.x - s.hw); cx <= cell(s.x + s.hw); cx++) {
    for (let cz = cell(s.z - s.hd); cz <= cell(s.z + s.hd); cz++) {
      const k = `${cx},${cz}`;
      const list = grid.get(k) ?? [];
      list.push(s);
      grid.set(k, list);
    }
  }
}
function query<T extends { x: number; z: number; hw: number; hd: number }>(grid: Grid<T>, x: number, z: number): T[] {
  const out: T[] = [];
  const seen = new Set<T>();
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      for (const s of grid.get(`${cell(x) + dx},${cell(z) + dz}`) ?? []) if (!seen.has(s)) { seen.add(s); out.push(s); }
    }
  }
  return out;
}
/** Building-only grid: the original's world, used by its QA surface (`__sim`, `__dbg.nearSolids`). */
const grid: Grid<Solid> = new Map();
for (const s of solids) insert(grid, s);
/** Gameplay grid: buildings plus the street furniture colliders (filled when the scene is built). */
const playGrid: Grid<Solid> = new Map();
for (const s of solids) insert(playGrid, s);
let propSolidCount = 0;
/** Buildings with heights, for the chase camera's clearance test. */
const buildingGrid: Grid<(typeof buildings)[number]> = new Map();
for (const b of buildings) insert(buildingGrid, b);
function nearSolids(x: number, z: number): Solid[] {
  return query(grid, x, z);
}
/** Collision candidates near the car: the original queries a spatial grid; the port passes the nearby subset. */
const solidsNear = (): Solid[] => {
  const near = query(playGrid, car.x, car.z);
  const kiosk = kioskSolid(shift.job);
  return kiosk && Math.abs(kiosk.x - car.x) < 24 && Math.abs(kiosk.z - car.z) < 24 ? [...near, kiosk] : near;
};
const buildingSolidsNear = (): Solid[] => nearSolids(car.x, car.z);
/** True when a camera point is inside a building (with a 0.4 m skin) or under the street. */
/**
 * Camera-only top of each building: the dressed roof (full-run QA, Nov 18: the bird's-eye eye looked through a red gable
 * that rises up to 2.5 m over `height`, so the courier vanished behind it at a corner). Filled after each look build.
 */
const cameraTops = new Map<object, number>();
function cameraBlocked(x: number, y: number, z: number): boolean {
  if (y < 0.3) return true;
  for (const b of query(buildingGrid, x, z)) {
    if (y < (cameraTops.get(b) ?? b.height + 0.3) && Math.abs(x - b.x) < b.hw + 0.65 && Math.abs(z - b.z) < b.hd + 0.65) return true;
  }
  return false;
}
const clearance = createCameraClearance();
let shownEye: [number, number, number] = [0, 0, 0];

/* ------------------------------------------------------------------ scene */

const beam = beamGeometry();
const shellGeometry = (m: LookRig["playerShell"]["paint"]) => {
  const a = toArrays(m);
  return geometry.define({ positions: a.positions, normals: a.normals, uvs: a.uvs, colors: a.colors, indices: a.indices });
};
let look: LookRig;

/** True on coarse-pointer / narrow mobile viewports (`pixelRatio <= 1.25`). */
const isCoarseMobile = (): boolean =>
  typeof matchMedia === "function" &&
  (matchMedia("(pointer: coarse)").matches ||
    matchMedia("(any-pointer: coarse)").matches ||
    Math.min(window.innerWidth || 9999, window.innerHeight || 9999) <= 560);

/** Coarse-pointer mobile handset tier (`>=60 FPS` on iPhone while keeping desktop & QA captures at full High). */
const mobileHandset =
  !params.has("quality") &&
  !config.manual &&
  typeof matchMedia === "function" &&
  (matchMedia("(pointer: coarse)").matches || matchMedia("(any-pointer: coarse)").matches) &&
  Math.min(window.innerWidth || 9999, window.innerHeight || 9999) <= 920;

/** Set in `boot()` before `buildScene()` when `?lights=ies` (dynamic import keeps the IES parser out of the default bundle). */
let iesProfile: AuraPhotometricProfile | undefined;
let deferredWalkerBatches: unknown[][] = [];
let deferredTextBatch: unknown[] = [];
function buildScene() {
  const row = phaseAt(todSeconds(shift.elapsed, shift.length, config.at));
  const deferTier1 = !config.manual;
  takeFadeLayers();
  look = buildLook({ blocks, buildings, traffic, pickups }, { models: config.models, quality: config.quality, ao: config.ao, env: config.env, shadow: config.shadow, fog: config.fog, post: config.post, aa: config.aa, sky: config.sky, sun: config.sun, skyFill: config.skyFill, neutral: config.neutral, roadCells: config.roadCells, start: { x: car.x, z: car.z }, look: config.look, row, mobileTrim: mobileHandset, idol: config.idol, deferTier1, reducedMotion: (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) || params.get("motion") === "reduced", ...(iesProfile ? { headlightProfile: iesProfile } : {}) });
  cameraTops.clear();
  buildings.forEach((b, i) => {
    const roof = look.roofs?.[i];
    // gables rise up to 2.2 m (+ overhang); flat caps carry up to 2.3 m of roof clutter
    cameraTops.set(b, Math.max(b.height + 0.3, roof ? roof.y + (roof.flat ? 2.4 : 2.6) : 0));
  });
  // Owner QA (Nov 18): trees, palms and lamp posts between the camera and the courier fade to ghosts (presentation only)
  occluderFader = params.get("fade") === "0" ? null : createOccluderFader(takeFadeLayers());
  // Normal street-level chase is the default camera; pressing C toggles the secondary bird's-eye view (`?cam=bird`).
  setChaseFraming(params.get("cam") === "bird" ? "bird" : (look.shift ? "close" : "close-original"));
  Object.assign(camState, snapChase({ x: car.x, z: car.z, y: 0, heading: car.heading, speed: 0, boosting: false, shake: 0 }));
  const s = look.builder;
  if (look.shift) for (const n of shiftSceneNodes(skid, { reducedFlash: config.reducedFlash })) s.add(n);
  // The shift look's streets are wet: tyres trail mist and throw the painted puddles up. Slot 0 is the courier.
  if (look.shift && !config.manual) {
    const calm = config.quality === "low" || document.body.classList.contains("reduced-motion");
    roadSpray = createRoadSpray({ id: "courier-spray", tier: detectSplashTier(calm), vehicles: 1 + traffic.length, inPuddle: puddleAt, mist: SPRAY_MIST.day, drag: 0.3, rearm: 0.45 });
    s.addMany([...roadSpray.nodes]);
  }
  deferredWalkerBatches = [];
  deferredTextBatch = [];
  if (config.models && config.idol) {
    // Idol courier: wheel-less body + the procedural hero wheels at its measured arches (spin by speed, front pair steers)
    s.add(idolCourierNode("car-rig", true, look.shift ? "YXZ" : "ZYX"));
    for (const w of IDOL_COURIER_WHEELS) s.add(buildHeroCourierWheelNode(w.id, w.side, look.shift));
    // Idol walkers: 16 pooled rigged people strolling / idling on the sidewalks around the courier (render only)
    const walkers = walkerNodes();
    if (deferTier1) {
      // Group 4 pooled slots per variant (1 unique GLB per batch of 4) so walkers stream without blocking Frame 1
      for (let i = 0; i < walkers.length; i += 4) deferredWalkerBatches.push(walkers.slice(i, i + 4));
    } else {
      for (const n of walkers) s.add(n);
    }
  } else if (config.models) {
    s.add(buildHeroCourierRigNode("car-rig", true, look.shift ? "YXZ" : "ZYX"));
    for (const w of HERO_COURIER_WHEEL_POSES) {
      s.add(buildHeroCourierWheelNode(w.id, w.side, look.shift));
    }
  } else {
    s.add(geometry.custom(shellGeometry(look.playerShell.paint), { name: "car-paint", material: material.carPaint({ color: "#f2ac24", roughness: 0.22, metallic: 0.18, clearcoat: 0.95, clearcoatRoughness: 0.05, envMapIntensity: 1.4 }), castShadow: true, receiveShadow: true }).runtime({ id: "car-paint" }));
    s.add(geometry.custom(shellGeometry(look.playerShell.detail), { name: "car-detail", material: material.pbr({ color: "#ffffff", roughness: 0.4, metallic: 0.1, texture: look.palette as never }), castShadow: true, receiveShadow: true }).runtime({ id: "car-detail" }));
    s.add(primitives.box({ name: "car-light-l", size: [0.4, 0.14, 0.1], position: [-0.6, 0.62, 2.1], material: material.emissive({ color: "#eaf1ff", emissive: "#dfe9ff", emissiveIntensity: 3.4 }) }).runtime({ id: "car-light-l" }));
    s.add(primitives.box({ name: "car-light-r", size: [0.4, 0.14, 0.1], position: [0.6, 0.62, 2.1], material: material.emissive({ color: "#eaf1ff", emissive: "#dfe9ff", emissiveIntensity: 3.4 }) }).runtime({ id: "car-light-r" }));
  }
  s.add(geometry.custom(geometry.dynamic({ positions: beam.positions, normals: beam.normals, uvs: beam.uvs, indices: beam.indices }), { name: "car-beams", material: material.custom(beamSpec(headlightAmount)) }).runtime({ id: "car-beams" }));
  // delivery drop-off: a glowing pad, sculpted parcel locker kiosk, and tall paired GLSL+WGSL energy-field beacon + objective ring in courier teal
  s.add(primitives.cylinder({ name: "dropoff-pad", size: [2 * DROP_PAD_RADIUS, 0.06, 2 * DROP_PAD_RADIUS], position: [car.x, -60, car.z], material: look.shift ? padMaterial() : material.emissive({ color: "#5ce1ff", emissive: "#2fc9ff", emissiveIntensity: 1.4 }), castShadow: false, receiveShadow: false }).runtime({ id: "dropoff-pad" }));
  s.add(buildDropoffParcelKioskNode("dropoff-kiosk"));
  s.add(primitives.cylinder({ name: "dropoff-beacon", size: look.shift ? [1.6, 70, 1.6] : [0.9, 70, 0.9], position: [car.x, -60, car.z], material: look.shift ? beaconMaterial(row.beacon) : material.emissive({ color: "#9cefff", emissive: "#46d6ff", emissiveIntensity: 1.8 }), castShadow: false, receiveShadow: false }).runtime({ id: "dropoff-beacon" }));
  if (look.shift) s.add(primitives.torus({ name: "dropoff-ring", size: [2 * DROP_PAD_RADIUS + 1.2, 0.5, 2 * DROP_PAD_RADIUS + 1.2], position: [car.x, -60, car.z], rotation: [Math.PI / 2, 0, 0], material: ringMaterial(), castShadow: false, receiveShadow: false }).runtime({ id: "dropoff-ring" }));
  // GC-H2: three SDF district banners over the avenues (static, +6 draws); defer SDF text3D atlas rasterization past Frame 1 on live boot
  if (look.shift) {
    if (deferTier1) deferredTextBatch.push(...bannerNodes());
    else for (const n of bannerNodes()) s.add(n);
  }
  if (look.shift) {
    // GC-V2 address board: an SDF "DROP-OFF" sign on a dark teal panel by the pillar, turned to the camera (+2 draws)
    s.add(primitives.box({ name: "dropoff-board", size: [BOARD.panel[0], BOARD.panel[1], BOARD.panel[2]], position: [car.x, -60, car.z], material: material.emissive({ color: "#123c40", emissive: "#0c2f33", emissiveIntensity: 0.6 }), castShadow: false, receiveShadow: false }).runtime({ id: "dropoff-board" }));
    const boardTextNode = text3D(BOARD.text, { name: "dropoff-board-text", size: BOARD.size, depth: 0.06, backend: "sdf", material: material.emissive({ color: "#efe3cf", emissive: "#efe3cf", emissiveIntensity: 1.6 }), castShadow: false, receiveShadow: false }).position(car.x, -60, car.z).runtime({ id: "dropoff-board-text" });
    if (deferTier1) deferredTextBatch.push(boardTextNode);
    else s.add(boardTextNode);
  }
  if (config.props) {
    const extra = [...furnitureSolids(look.furniture), ...look.propSolids];
    for (const sol of extra) insert(playGrid, sol);
    propSolidCount = extra.length;
  }
  return s;
}
const DROP_PAD_RADIUS = 6;

/* ------------------------------------------------------------------ frame */

let app: AuraApp | undefined;
let ready = false;
let disposed = false;
let warmResult: Awaited<ReturnType<typeof warmPrograms>> | null = null;
let renderTime = 0;
let frames = 0;
let blackWatch: BlackFrameWatch | undefined;
let manualInput: Keys | null = null;
let hudTimer = 0;
let renderFailed = false;
/** GU47 phase 2: shift-look scale of the additive beam cone (presentation only; the spot light keeps full strength). */
// phase 3: 0.15 (at 0.35 the rubric and the panel still read the cone as a white slab over the roof)
// GU47 phase 4: 0.15 -> 0.06 (judge g18p4r1: "the headlight beam is a pale flat translucent slab" at blue hour; the spot light pools the road)
const SHIFT_BEAM_VOLUME = 0.06;
/** Headlight beam strength 0..1 (the original ties it to night; `L` toggles it here). */
let beamsUncullable = false;
let headlightAmount = Math.max(0, Math.min(1, Number(new URLSearchParams(location.search).get("beams") ?? 0) || 0));
/** GU47 WP-28 GC-L5: in the shift look the beams come on with the street lamps (from sunset); `L` still forces them on. */
let headlightForced = params.has("beams");
const beamAmount = (lampsOn: number): number => (shiftLook && !headlightForced ? Math.max(headlightAmount, Math.min(1, lampsOn * 1.4)) : headlightAmount);
/** True once the full warm-up (environment HDRI and texture upgrades) has finished; `ready` only needs the programs. */
let settled = false;
const handles = new Map<string, ReturnType<AuraApp["nodes"]["require"]>>();
const node = (id: string) => {
  let h = handles.get(id);
  if (!h) handles.set(id, (h = app!.nodes.require(id)));
  return h;
};
const optNode = (id: string) => {
  let h = handles.get(id);
  if (!h) {
    const found = app?.nodes.get(id);
    if (found) handles.set(id, (h = found));
  }
  return h;
};
const noopHandle = { setPosition() { return noopHandle; }, setRotation() { return noopHandle; }, setVisible() { return noopHandle; }, setAnimation() { return noopHandle; } };
const walkerNode = (id: string) => optNode(id) ?? noopHandle;
const kmh = (): number => Math.round(3.6 * Math.abs(car.speed));
const pickupState = () => ({ collected: game.collected, score: game.score, combo: car.combo, comboTimer: car.comboTimer, boost: car.boost });

const impactRig = createImpactRig();
let wasImpactDrifting = false;
let wasImpactBoosting = false;
let boostKickCooldown = 0;
let driftKickCooldown = 0;
/** Idol courier wheel nodes at the wheel-less body's measured arches (scaled hero wheels). */
const IDOL_COURIER_WHEELS = idolCourierWheelPoses();
/** The occluder fade (occluderFade.ts) and the eye the camera was last posed at this frame. */
let occluderFader: OccluderFader | null = null;
let posedEye: [number, number, number] = [0, 0, 0];
/** Where the camera was last aimed and its lens, for the speed streaks (speedStreaks.ts: they keep fast streets from flashing). */
let posedLook: [number, number, number] = [0, 0, 1];
let posedFov = 62;
let speedStreaks: SpeedStreaks | null = null;
/** The shared motion fade (examples/shared/motion-comfort.ts): softens what crosses the screen fast; the courier stays sharp. */
let motionComfort: MotionComfort | null = null;
let roadSpray: RoadSpray | null = null;
/** Linear colour of the tyre mist by day and at blue hour, and the step between them that is shown. */
const SPRAY_MIST = { day: [0.4, 0.42, 0.46], night: [0.12, 0.14, 0.2] } as const;
let mistShown = 0;
/** Traffic further from the courier than this throws nothing, metres. */
const SPRAY_RANGE = 70;
function placeSpray(dt: number, shown: Presented, live: boolean): void {
  if (!app || !roadSpray) return;
  if (live) {
    const c = shown.car;
    roadSpray.vehicle(0, dt, c.x, c.z, Math.sin(c.heading), Math.cos(c.heading), c.speed, 2 * FOOTPRINT.halfW, 2 * FOOTPRINT.halfD);
    for (let i = 0; i < traffic.length; i++) {
      const x = shown.traffic[3 * i]!, z = shown.traffic[3 * i + 1]!, yaw = shown.traffic[3 * i + 2]!;
      roadSpray.vehicle(1 + i, dt, x, z, Math.sin(yaw), Math.cos(yaw), traffic[i]!.v, 2, 4.4, Math.max(0, 1 - Math.hypot(x - c.x, z - c.z) / SPRAY_RANGE));
    }
  }
  roadSpray.frame(app.nodes, dt);
  const dusk = Math.round(10 * Math.max(0, Math.min(1, (shiftRuntime?.row().windows ?? 0) - 0.45))) / 10;
  if (dusk === mistShown) return;
  mistShown = dusk;
  app.nodes.get("courier-spray-mist")?.setUniform?.("puffTint", SPRAY_MIST.day.map((v, i) => v + (SPRAY_MIST.night[i]! - v) * dusk));
}
let wheelSpin = 0;

function simulateStep(input: Keys): void {
  stepCar(car, STEP, input, solidsNear(), FOOTPRINT);
  stepTraffic(traffic, STEP);
  const struck = trafficContact(traffic, car);
  const ps = pickupState();
  const picked = collectPickups(pickups, car, ps);
  tickCombo(ps, STEP);
  if (audio) {
    if (struck) audio.thud();
    for (const e of picked) audio.chime(e.kind, ps.combo);
  }
  boostKickCooldown = Math.max(0, boostKickCooldown - STEP);
  driftKickCooldown = Math.max(0, driftKickCooldown - STEP);
  if (!config.manual && game.phase === "playing") {
    if (struck) impactRig.trigger({ freezeSeconds: 0.026, trauma: 0.42, fovKickDeg: -1.8 });
    if (car.drifting && !wasImpactDrifting && Math.abs(car.speed) > 10 && driftKickCooldown <= 0) {
      driftKickCooldown = 0.35;
      impactRig.trigger({ trauma: 0, fovKickDeg: 1.2 });
    }
    if (car.boosting && !wasImpactBoosting && car.boost > 0.14 && boostKickCooldown <= 0) {
      boostKickCooldown = 0.45;
      impactRig.trigger({ trauma: 0, fovKickDeg: 1.6 });
    }
  }
  wasImpactDrifting = car.drifting;
  wasImpactBoosting = car.boosting;
  if (shiftRuntime && !config.manual) {
    if (struck) shiftRuntime.bump(car.x, car.z);
    for (const e of picked) shiftRuntime.pickup(e.kind, pickups[e.index]!.x, pickups[e.index]!.z);
  }
  for (const e of picked) popup(`+${e.score}${ps.combo > 1 ? `  x${ps.combo}` : ""}`, e.kind);
  game.collected = ps.collected;
  game.score = ps.score;
  car.combo = ps.combo;
  car.comboTimer = ps.comboTimer;
  car.boost = ps.boost;
  if (game.phase === "playing") for (const e of stepShift(shift, STEP, car, { combo: car.combo, collected: game.collected, total: pickups.length })) onShiftEvent(e);
  syncQa();
}

function onShiftEvent(e: ShiftEvent): void {
  if (e.kind === "delivered") {
    if (!config.manual) {
      shiftRuntime?.delivered(e.job.x, e.job.z);
      impactRig.trigger({ trauma: 0, fovKickDeg: 2.4 });
    }
    if (sideShotWanted(look.shift, shift.deliveries, config.manual, config.autostart, document.body.classList.contains("reduced-motion"))) sideShotTime = 0;
    game.score += e.score;
    if (shiftLook && !config.manual) slamStamp(hud.stamp, `DELIVERED  +${e.score}`);
    else popup(`DELIVERED  +${e.score}`, "job");
    audio?.delivered();
  } else if (e.kind === "missed") popup("JOB MISSED", "miss");
  else if (e.kind === "drift") {
    game.score += e.score;
    popup(`DRIFT  +${e.score}`, "drift");
  } else if (e.kind === "job") placeDropoff();
  else if (e.kind === "over") endShift();
}

/** Allocation-free 5.7.2 snapshot interpolator: pools 4 buffers and snaps cleanly across teleports/wraps. */
function writePresented(out?: Presented): Presented {
  const dst = out ?? createPresented(traffic.length);
  const tr = dst.traffic;
  traffic.forEach((t, i) => { tr[3 * i] = t.x; tr[3 * i + 1] = t.z; tr[3 * i + 2] = t.yaw; });
  const c = dst.car;
  c.x = car.x; c.z = car.z; c.heading = car.heading; c.lean = car.lean; c.steer = car.steer; c.speed = car.speed;
  return dst;
}
const presenter = createSnapshotInterpolator<Presented>({
  create: () => createPresented(traffic.length),
  snapshot: writePresented,
  blend: (a, b, t, out) => blendPresentedInto(out!, a, b, t),
  snap: { distance: SNAP_DISTANCE, position: (p) => [p.car.x, p.car.z] }
});

function simulate(steps: number, input: Keys = keys): void {
  for (let i = 0; i < steps; i++) simulateStep(input);
}

function followCamera(steps: number): void {
  for (let i = 0; i < steps; i++) stepChase(camState, { x: car.x, z: car.z, y: 0, heading: car.heading, speed: car.speed, boosting: car.boosting, shake: car.shake }, STEP);
}

const beamWorldPositions = new Float32Array(beam.positions.length);
const beamWorldNormals = new Float32Array(beam.normals.length);

/** The beams live in world space (their node stays at the origin): the cone is rotated and translated here each frame. */
function placeBeams(yaw: number, carX: number, carZ: number): void {
  const s = Math.sin(yaw);
  const c = Math.cos(yaw);
  for (let i = 0; i < beam.positions.length; i += 3) {
    const lx = beam.positions[i]!, ly = beam.positions[i + 1]!, lz = beam.positions[i + 2]!;
    beamWorldPositions[i] = carX + lx * c + lz * s;
    beamWorldPositions[i + 1] = ly;
    beamWorldPositions[i + 2] = carZ - lx * s + lz * c;
    const nx = beam.normals[i]!, ny = beam.normals[i + 1]!, nz = beam.normals[i + 2]!;
    beamWorldNormals[i] = nx * c + nz * s;
    beamWorldNormals[i + 1] = ny;
    beamWorldNormals[i + 2] = -nx * s + nz * c;
  }
  const h = node("car-beams");
  h.updateAttribute?.("position", { array: beamWorldPositions });
  h.updateAttribute?.("normal", { array: beamWorldNormals });
}

function placeTraffic(shown: Float64Array, dt = 1 / 60): void {
  for (const rig of look.traffic) {
    rig.cars.forEach((carIndex, n) => {
      const m = mat(shown[3 * carIndex]!, 0, shown[3 * carIndex + 1]!, shown[3 * carIndex + 2]!, 0, 1, 1, 1);
      rig.paint.setMatrixAt(n, m);
      rig.detail.setMatrixAt(n, m);
    });
  }
  for (const group of look.modelTraffic) {
    let list = trafficTransforms.get(group.id);
    if (!list) trafficTransforms.set(group.id, (list = group.cars.map(() => ({ position: [0, group.lift ?? 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: group.scale }))));
    group.cars.forEach((i, n) => {
      const t = list![n]!;
      t.position[0] = shown[3 * i]!;
      t.position[2] = shown[3 * i + 1]!;
      t.rotation[1] = shown[3 * i + 2]!;
    });
    for (const layerId of group.layerIds ?? [group.id]) {
      optNode(layerId)?.setInstances?.(list);
    }
  }
  // Idol pass: every traffic car's wheels roll by the distance it moved this frame (two instanced draws)
  if (look.trafficWheels) {
    const wheels = stepTrafficWheels(look.trafficWheels, shown, dt);
    optNode(TRAFFIC_WHEEL_IDS.tyre)?.setInstances?.(wheels);
    optNode(TRAFFIC_WHEEL_IDS.rim)?.setInstances?.(wheels);
  }
}
const trafficTransforms = new Map<string, { position: [number, number, number]; rotation: [number, number, number]; scale: number }[]>();

const HIDDEN = mat(0, -50, 0, 0, 0, 0, 0, 0);
/** GC-C2 drift bank, radians. */
const DRIFT_BANK = (3 * Math.PI) / 180;
let bank = 0;
/** GC-AN1 body pitch state and the lit brake halos (QA). */
const pitchState = createPitch();
let brakeLit = 0;
const scratch = new Float32Array(16);
function placePickups(): void {
  look.coins.forEach((p, i) => look.coinMesh.setMatrixAt(i, p.taken ? HIDDEN : coinMatInto(scratch, p.x, 1.15 + 0.18 * Math.sin(2.4 * renderTime + p.spin), p.z, p.spin + renderTime * 2.4, 0.95, 0.14)));
  look.stars.forEach((p, i) => look.starMesh.setMatrixAt(i, p.taken ? HIDDEN : matInto(scratch, p.x, 1.4 + 0.18 * Math.sin(2.4 * renderTime + p.spin), p.z, p.spin + renderTime * 2.4, 0, 1.3, 1.3, 1.3)));
  look.hearts.forEach((p, i) => look.heartMesh.setMatrixAt(i, p.taken ? HIDDEN : matInto(scratch, p.x, 1.3 + 0.18 * Math.sin(2.4 * renderTime + p.spin), p.z, p.spin + renderTime * 2.4, 0, 1.0, 1.0, 1.0)));
}

function placeDropoff(): void {
  if (!app || !ready) return;
  const job = shift.job;
  const y = job ? 0.03 : -60;
  node("dropoff-pad").setPosition(job?.x ?? 0, y, job?.z ?? 0);
  const kioskPose = dropoffKioskPose(job);
  node("dropoff-kiosk").setPosition(kioskPose.x, kioskPose.y, kioskPose.z).setRotation(0, kioskPose.yaw, 0);
  node("dropoff-beacon").setPosition(job?.x ?? 0, job ? 35 : -60, job?.z ?? 0);
  if (look.shift) node("dropoff-ring").setPosition(job?.x ?? 0, job ? 0.35 : -60, job?.z ?? 0);
}

const BOARD_TEXT_W = textWidth(BOARD.text, BOARD.size);
/** GC-V2: the address board faces the shown eye (yaw only); under the road with no open job. */
function placeBoard(eye: readonly [number, number, number]): void {
  const pose = boardPose(shift.job, eye);
  node("dropoff-board").setPosition(pose.x, pose.y, pose.z).setRotation(0, pose.yaw, 0);
  const o = textOrigin(pose, BOARD_TEXT_W, BOARD.size);
  const textHandle = handles.get("dropoff-board-text") ?? app?.nodes.get("dropoff-board-text");
  if (textHandle) {
    handles.set("dropoff-board-text", textHandle);
    textHandle.setPosition(o[0], o[1], o[2]).setRotation(0, pose.yaw, 0);
  }
}

function placeNodes(dt: number, shown: Presented): void {
  const view = shown.car;
  const yaw = view.heading + 0.72 * view.lean;
  const roll = -Math.max(-0.16, Math.min(0.16, view.steer * Math.min(1, Math.abs(view.speed) / 34) * 0.09 + 0.1 * view.lean));
  // GU47 WP-28 GC-AN1 (shift look): nose dips under braking, lifts under throttle, from the presented speed only
  const pitch = look.shift ? stepPitch(pitchState, view.speed, dt, document.body.classList.contains("reduced-motion")) : 0;
  wheelSpin = advanceShownSpin(wheelSpin, view.speed * dt, config.idol ? IDOL_WHEEL_LAYOUT.gcCourier.radius : HERO_COURIER_WHEEL_RADIUS, dt);
  // Convert intrinsic YXZ vehicle pose (R = Ry(ry) * Rx(rx) * Rz(rz)) into exact ZYX Euler angles when targeting ZYX nodes
  const yxzToZyx = (rx: number, ry: number, rz: number): [number, number, number] => {
    const cx = Math.cos(rx), sx = Math.sin(rx);
    const cy = Math.cos(ry), sy = Math.sin(ry);
    const cz = Math.cos(rz), sz = Math.sin(rz);
    const m00 = cy * cz + sy * sx * sz;
    const m01 = -cy * sz + sy * sx * cz;
    const m10 = cx * sz;
    const m11 = cx * cz;
    const m20 = -sy * cz + cy * sx * sz;
    const m21 = sy * sz + cy * sx * cz;
    const m22 = cy * cx;
    const hyp = Math.hypot(m00, m10);
    const ey = Math.atan2(-m20, hyp);
    return hyp > 1e-7 ? [Math.atan2(m21, m22), ey, Math.atan2(m10, m00)] : [0, ey, Math.atan2(-m01, m11)];
  };
  const place = (id: string, ox: number, oy: number, oz: number, useYxz = false, extra: [number, number, number] = [0, 0, 0]) => {
    const rx = pitch + extra[0];
    const ry = yaw + extra[1];
    const rz = roll + extra[2];
    const cx = Math.cos(rx), sx = Math.sin(rx);
    const cy = Math.cos(ry), sy = Math.sin(ry);
    const cz = Math.cos(rz), sz = Math.sin(rz);
    // R = Ry(ry) * Rx(rx) * Rz(rz) applied to local [ox, oy, oz]
    const x1 = ox * cz - oy * sz;
    const y1 = ox * sz + oy * cz;
    const y2 = y1 * cx - oz * sx;
    const z2 = y1 * sx + oz * cx;
    const wx = x1 * cy + z2 * sy;
    const wz = -x1 * sy + z2 * cy;
    const h = node(id);
    h.setPosition(view.x + wx, y2, view.z + wz);
    if (useYxz) {
      h.setRotation(rx, ry, rz);
    } else {
      const [zx, zy, zz] = yxzToZyx(rx, ry, rz);
      h.setRotation(zx, zy, zz);
    }
  };
  if (config.models) {
    place("car-rig", 0, 0, 0, look.shift);
  }
  if (config.models) {
    const steerYaw = view.steer * 0.38;
    const wheelCar = { x: view.x, z: view.z, yaw, pitch, steerYaw };
    for (const w of config.idol ? IDOL_COURIER_WHEELS : HERO_COURIER_WHEEL_POSES) {
      const p = courierWheelPlacement(w, wheelCar, wheelSpin);
      const h = node(w.id).setPosition(p.position[0], p.position[1], p.position[2]).setRotation(p.rotation[0], p.rotation[1], p.rotation[2]);
      if ("scale" in w) {
        const k = (w as { readonly scale: number }).scale;
        h.setScale([k, k, k]);
      }
    }
  } else {
    place("car-paint", 0, 0, 0, false);
    place("car-detail", 0, 0, 0, false);
    place("car-light-l", -0.6, 0.62, 2.1, false);
    place("car-light-r", 0.6, 0.62, 2.1, false);
  }
  placeBeams(yaw, view.x, view.z);
  if (!beamsUncullable) {
    node("car-beams").frustumCulled = false;
    beamsUncullable = true;
  }
  // GU47 phase 2: in the shift look the additive cone runs at SHIFT_BEAM_VOLUME (at full strength the HDR grade and
  // bloom clipped it to a white dome over the courier's roof at sunset and blue hour); the headlight spot stays full
  node("car-beams").setUniform?.("beamAmount", beamAmount(shiftRuntime?.row().lamps ?? 0) * (shiftLook && !headlightForced ? SHIFT_BEAM_VOLUME : 1));
  placeTraffic(shown.traffic, dt);
  placePickups();
  if (look.tailHalos) {
    const halos = look.tailHalos;
    const live = !config.manual && game.phase === "playing";
    brakeLit = placeHalos({ x: view.x, z: view.z, yaw, halfW: FOOTPRINT.halfW, halfD: FOOTPRINT.halfD, braking: live && courierBraking(keys.s, view.speed) }, shown.traffic, traffic, (i, x, y, z, ry, sx, sy, sz) => halos.setMatrixAt(i, matInto(scratch, x, y, z, ry, 0, sx, sy, sz)));
  }
  stepChase(camState, { x: view.x, z: view.z, y: 0, heading: view.heading, speed: view.speed, boosting: car.boosting, shake: car.shake }, dt);
  // never put the eye inside a building at a corner (lesson M9)
  const eye = clearance.update(dt, { focus: [view.x, 1.4, view.z], eye: camState.eye, blocked: cameraBlocked });
  // Visual-only real-dt impact rig: trauma shake + roll + FOV kick (never touches fixed-step sim or replay)
  const impact = impactRig.step(dt);
  const hs = Math.sin(view.heading), hc = Math.cos(view.heading);
  const shakenEye: [number, number, number] = [
    eye[0] + impact.shakeOffset[0] * hc,
    eye[1] + impact.shakeOffset[1],
    eye[2] - impact.shakeOffset[0] * hs
  ];
  const finalEye = cameraBlocked(...shakenEye) ? eye : shakenEye;
  shownEye = finalEye;
  // GU47 WP-28 GC-C2: a 3 deg bank into a drift (shift look; 0 under reduced motion) + impact roll
  const wantBank = look.shift && car.drifting && !document.body.classList.contains("reduced-motion") ? -Math.sign(view.steer) * DRIFT_BANK : 0;
  bank += (wantBank - bank) * (dt > 0 ? 1 - Math.exp(-dt * 4.5) : 0);
  const totalBank = bank + impact.shakeRoll;
  const up: [number, number, number] = [Math.sin(totalBank) * hc, Math.cos(totalBank), -Math.sin(totalBank) * hs];
  if (look.shift) placeBoard(finalEye);
  posedEye = finalEye;
  posedLook = [...camState.look];
  posedFov = camState.fov + impact.fovDeltaDeg;
  app!.camera!.setPose({ position: finalEye, target: [...camState.look], up, fov: camState.fov + impact.fovDeltaDeg }, { cut: false });
}

/** GC-C1: the intro and the results orbit override the chase pose (camera only; a blocked eye falls back to chase). */
function placeCinema(dt: number, shown: Presented): void {
  cinemaTime += dt;
  const carPose = { x: shown.car.x, z: shown.car.z, heading: shown.car.heading };
  const chase = { position: [...shownEye] as [number, number, number], target: [...camState.look] as [number, number, number], fov: camState.fov };
  const reduced = document.body.classList.contains("reduced-motion");
  let pose = game.phase === "intro" ? introPose(cinemaTime, carPose, chase) : orbitPose(cinemaTime, carPose, reduced, cameraBlocked);
  if (cameraBlocked(...pose.position)) pose = chase;
  posedEye = [...pose.position];
  posedLook = [...pose.target];
  posedFov = pose.fov;
  app!.camera!.setPose({ position: pose.position, target: pose.target, fov: pose.fov }, { cut: false });
  if (game.phase === "results") placeFlare(pose.position, carPose);
  if (game.phase === "intro" && cinemaTime >= INTRO.seconds) endIntro();
}

/** GC-C1: first-delivery side shot clock (seconds into the shot; Infinity when none is playing). */
let sideShotTime = Infinity;
function placeSideShot(dt: number, shown: Presented): void {
  sideShotTime += dt;
  if (sideShotTime >= SIDE_SHOT.seconds) {
    sideShotTime = Infinity;
    return;
  }
  const aspect = canvas.clientWidth > 0 && canvas.clientHeight > 0 ? canvas.clientWidth / canvas.clientHeight : 16 / 9;
  const pose = sideShotPose(sideShotTime, { x: shown.car.x, z: shown.car.z, heading: shown.car.heading }, cameraBlocked, aspect);
  if (pose) {
    posedEye = [...pose.position];
    posedLook = [...pose.target];
    posedFov = pose.fov;
    app!.camera!.setPose({ position: pose.position, target: pose.target, fov: pose.fov }, { cut: false });
  }
}

/** GC-L5: the results-orbit headlight flare; `eye` null hides it. Writes only on a change (starts shown, so the first call hides it). */
let flareShown = true;
function placeFlare(eye: [number, number, number] | null, car?: CarPose): void {
  const handle = app?.nodes.get("results-flare");
  if (!handle) return;
  const f = eye && car ? headlightFlare(car, eye, beamAmount(shiftRuntime?.row().lamps ?? 0)) : null;
  const on = Boolean(f?.visible);
  if (on && f) handle.setPosition(...f.position);
  if (on !== flareShown) {
    handle.setVisible(on);
    flareShown = on;
  }
}

/** Idol sidewalk walkers: presentation clock and the clip each pooled slot is playing (re-sent after a scene rebuild). */
let walkerClock = 0;
const walkerClips: (string | null)[] = Array.from({ length: WALKER_POOL }, () => null);

function render(dt: number, alpha = 1): void {
  if (!app || !ready || renderFailed) return;
  try {
    const live = !config.manual && game.phase === "playing";
    const shown = presenter.present({ alpha }, live);
    placeNodes(dt, shown);
    if (config.models && config.idol) {
      // presentation clock only: the walkers never feed back into the sim, solids or replay
      walkerClock += dt;
      placeWalkers(walkerNode, shown.car.x, shown.car.z, walkerClock, walkerClips);
    }
    if (look.shift && (game.phase === "intro" || game.phase === "results")) placeCinema(dt, shown);
    if (look.shift && game.phase !== "results") placeFlare(null);
    if (look.shift && game.phase === "playing" && sideShotTime < Infinity) placeSideShot(dt, shown);
    occluderFader?.update(dt, posedEye, courierSightTargets(shown.car.x, shown.car.z, shown.car.heading), (id, list, colors) => node(id).setInstances?.(list as never, colors as never));
    if (shiftRuntime) {
      // GU47 WP-28: time of day, sodium pool, headlight spot, beacon, VFX (presentation reads only)
      const lampsOn = shiftRuntime.row().lamps;
      shiftRuntime.menu(game.phase === "splash" || game.phase === "results");
      shiftRuntime.frame(dt, shift, { x: shown.car.x, z: shown.car.z, heading: shown.car.heading, speed: shown.car.speed, drifting: car.drifting && live, boosting: car.boosting && live, braking: keys.s }, beamAmount(lampsOn));
    }
    placeSpray(dt, shown, live);
    const aspect = canvas.clientWidth > 0 && canvas.clientHeight > 0 ? canvas.clientWidth / canvas.clientHeight : 16 / 9;
    motionComfort?.update(dt, aspect, { x: shown.car.x, y: 0.8, z: shown.car.z, halfWidth: 1.6, halfHeight: 1.1, halfDepth: 2.6 });
    speedStreaks?.update({ eye: posedEye, look: posedLook, fovDeg: posedFov, aspect, car: { x: shown.car.x, z: shown.car.z, heading: shown.car.heading, speed: game.phase === "playing" || game.phase === "paused" ? shown.car.speed : 0 } });
    // Engine clock follows frame time: the Idol walkers' walk / idle clips run on the engine's pose mixer, which advances by
    // the step dt (`step(0)` froze them in their bind T-pose). QA / captures that render with dt 0 still draw a fixed frame.
    app.step(Math.max(0, Math.min(0.1, dt)));
    frames++;
    blackWatch?.sample(frames);
  } catch (error) {
    renderFailed = true;
    reportError(error);
    throw error;
  }
}

/* ------------------------------------------------------------------ HUD */

const hud = { dial: $<HTMLCanvasElement>("dial"), stamp: $("stamp"), nitro: $("nitro-fill"), speed: $("speed"), score: $("score"), streak: $("streak"), count: $("count"), map: $<HTMLCanvasElement>("minimap"), clock: $("clock"), job: $("job"), drift: $("drift"), popups: $("popups") };
const reducedMotionQuery = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
const applyReducedMotion = (): void => {
  const on = Boolean(reducedMotionQuery?.matches) || params.get("motion") === "reduced";
  setReducedMotion(on);
  document.body.classList.toggle("reduced-motion", on);
};
applyReducedMotion();
applyMotorsportHudTheme(document.documentElement);
reducedMotionQuery?.addEventListener?.("change", applyReducedMotion);

/** Floating score text over the car ('+120  x4', 'DELIVERED  +540'); at most six at a time. */
function popup(text: string, kind: string): void {
  if (config.manual) return;
  const el = document.createElement("div");
  el.className = `popup popup-${kind}`;
  el.textContent = text;
  hud.popups.appendChild(el);
  while (hud.popups.childElementCount > 6) hud.popups.firstElementChild?.remove();
  setTimeout(() => el.remove(), 1100);
}
const MINIMAP_GRID: [number, number, number, number][] = [];
for (let k = -8; k <= 7; k++) {
  const o = k * PITCH + 30;
  MINIMAP_GRID.push([o, -450, o, 506], [-450, o, 506, o]);
}
const RADAR_HALF = 195;
function updateHud(): void {
  hud.nitro.style.width = `${Math.max(0, Math.min(100, 100 * car.boost))}%`;
  hud.nitro.style.background = car.boost < 0.22 ? "linear-gradient(90deg,#ff6a4a,#c0392b)" : "linear-gradient(90deg,#ffd27a,#ff8a2b)";
  hud.speed.textContent = String(kmh());
  hud.score.textContent = String(game.score);
  hud.streak.style.opacity = car.combo > 1 ? "1" : "0";
  hud.streak.textContent = `x${car.combo}  STREAK`;
  hud.count.textContent = `${game.collected} / ${pickups.length}`;
  hud.clock.textContent = formatClock(shift.timeLeft);
  hud.clock.classList.toggle("low", shift.timeLeft <= 20);
  const job = shift.job;
  if (job) {
    const d = Math.hypot(job.x - car.x, job.z - car.z);
    hud.job.textContent = shiftLook ? ticketText(shift.deliveries + shift.missed + 1, d, formatClock(job.timeLeft)) : `DELIVER  ${Math.round(d)} m  ${formatClock(job.timeLeft)}`;
    hud.job.classList.toggle("low", job.timeLeft <= 10);
  } else hud.job.textContent = "";
  hud.drift.style.opacity = shift.drift > 0 ? "1" : "0";
  hud.drift.parentElement?.style.setProperty("opacity", shift.drift > 0 ? "1" : "0");
  hud.drift.textContent = `+${Math.round(shift.drift)}`;
  if (shiftLook) {
    const dial = hud.dial.getContext("2d");
    if (dial) drawDial(dial, hud.dial.width, kmh(), car.boost);
  }
  const ctx = hud.map.getContext("2d");
  if (!ctx) return;
  // Player-centered ±195 m GPS radar window (6.5 x 6.5 avenues instead of 225 tiny blocks)
  const rx0 = shiftLook ? Math.max(MINIMAP_BOUNDS[0], Math.min(MINIMAP_BOUNDS[2] - 2 * RADAR_HALF, car.x - RADAR_HALF)) : MINIMAP_BOUNDS[0];
  const rz0 = shiftLook ? Math.max(MINIMAP_BOUNDS[1], Math.min(MINIMAP_BOUNDS[3] - 2 * RADAR_HALF, car.z - RADAR_HALF)) : MINIMAP_BOUNDS[1];
  const radarBounds: [number, number, number, number] = shiftLook ? [rx0, rz0, rx0 + 2 * RADAR_HALF, rz0 + 2 * RADAR_HALF] : MINIMAP_BOUNDS;
  minimapCoins.length = 0;
  for (const p of pickups) {
    if (!p.taken && p.kind === "coin" && p.x >= radarBounds[0] && p.x <= radarBounds[2] && p.z >= radarBounds[1] && p.z <= radarBounds[3]) {
      minimapCoins.push([p.x, p.z]);
    }
  }
  drawCanvasMinimap(ctx, {
    size: 240,
    bounds: radarBounds,
    background: { fill: "rgba(22,19,20,.88)", radius: 18 },
    layers: [
      ...(shiftLook ? DISTRICT_LAYERS : []),
      { kind: "lines", segments: MINIMAP_GRID, stroke: "rgba(245,224,186,.62)", width: shiftLook ? 4.2 : 2.5 },
      { kind: "rect", rect: [-510, 506, 510, 510], fill: "rgba(70,160,205,.55)" },
      { kind: "points", points: minimapCoins, fill: "#ffd15c", size: shiftLook ? 3.8 : 2.8 }
    ],
    marker: { x: car.x, z: car.z, heading: car.heading, fill: shiftLook ? COURIER_TEAL : "#ff9a2e" }
  });
  const mx = (x: number): number => ((x - radarBounds[0]) / (radarBounds[2] - radarBounds[0])) * 240;
  const mz = (z: number): number => ((z - radarBounds[1]) / (radarBounds[3] - radarBounds[1])) * 240;
  for (const p of pickups) {
    if (p.taken || p.kind === "coin") continue;
    const x = mx(p.x), y = mz(p.z);
    if (x < 8 || x > 232 || y < 8 || y > 232) continue;
    ctx.beginPath();
    if (p.kind === "star") {
      ctx.fillStyle = "#fff4c2";
      ctx.moveTo(x, y - 5.5); ctx.lineTo(x + 4.5, y); ctx.lineTo(x, y + 5.5); ctx.lineTo(x - 4.5, y); ctx.closePath();
    } else {
      ctx.fillStyle = "#ff7aa0";
      ctx.arc(x, y, 4.2, 0, Math.PI * 2);
    }
    ctx.fill();
  }
  if (job) {
    const rawJx = mx(job.x), rawJy = mz(job.z), cx = mx(car.x), cy = mz(car.z);
    const dx = rawJx - cx, dy = rawJy - cy, len = Math.hypot(dx, dy);
    const accent = shiftLook ? COURIER_TEAL : "#5ce1ff";
    const inFrame = rawJx >= 14 && rawJx <= 226 && rawJy >= 14 && rawJy <= 226;
    const bx = inFrame ? rawJx : Math.max(16, Math.min(224, cx + (dx / (len || 1)) * 98));
    const by = inFrame ? rawJy : Math.max(16, Math.min(224, cy + (dy / (len || 1)) * 98));
    ctx.strokeStyle = accent;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(bx, by, inFrame ? 8 : 6.5, 0, Math.PI * 2);
    ctx.stroke();
    if (inFrame) {
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(bx, by, 13, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (len > 22) {
      const ux = dx / len, uy = dy / len;
      const tipX = cx + ux * 24, tipY = cy + uy * 24;
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(tipX - ux * 9 - uy * 5.5, tipY - uy * 9 + ux * 5.5);
      ctx.lineTo(tipX - ux * 9 + uy * 5.5, tipY - uy * 9 - ux * 5.5);
      ctx.closePath();
      ctx.fill();
    }
  }
}
const MINIMAP_BOUNDS: [number, number, number, number] = [-510, -510, 510, 510];
/** GC-H1: district paper tints under the street grid (shift look only, built once). */
const DISTRICT_LAYERS = shiftLook ? districtLayers(blocks) : [];
if (shiftLook) document.body.classList.add("dispatch");
const minimapCoins: [number, number][] = [];

/* ------------------------------------------------------------------ input */

const onKey = (down: boolean) => (e: KeyboardEvent) => {
  if (down && game.phase === "intro") {
    endIntro();
    e.preventDefault();
    return;
  }
  const action = down ? keyAction(e) : undefined;
  if (action === "headlights") {
    headlightAmount = beamAmount(shiftRuntime?.row().lamps ?? 0) > 0 ? 0 : 1;
    headlightForced = true;
  }
  else if (action === "pause") togglePause();
  else if (action === "mute") toggleMute();
  else if (action === "restart" && game.phase === "results") restart();
  if (down && !e.repeat && e.code === "KeyC" && !config.manual) {
    setChaseFraming(chaseFraming() === "bird" ? (look.shift ? "close" : "close-original") : "bird");
    Object.assign(camState, snapChase({ x: car.x, z: car.z, y: 0, heading: car.heading, speed: car.speed, boosting: car.boosting, shake: 0 }));
  }
  if (down && !e.repeat && e.code === "KeyI" && !config.manual) {
    autoplayOn = !autoplayOn;
    if (!autoplayOn) Object.assign(keys, NO_KEYS);
    else if (game.phase === "results") restart();
  }
  const k = drivingKey(e);
  if (k) {
    keys[k] = down;
    e.preventDefault();
  }
};
addEventListener("keydown", onKey(true));
addEventListener("keyup", onKey(false));

function toggleMute(): void {
  if (!audio) return;
  const off = audio.setMuted(!audio.muted);
  $("mute").textContent = off ? "Sound off (M)" : "Sound on (M)";
  $("t-mute").textContent = off ? "SOUND OFF" : "SOUND";
}

const touch = mountTouchControls(document, keys, { pause: () => togglePause(), mute: toggleMute });

function begin(): void {
  if (game.phase !== "splash") return;
  // GC-C1: a player start plays the skippable intro first (QA starts, manual and reduced motion go straight in)
  game.phase = introWanted(shiftLook, config.manual, config.autostart, document.body.classList.contains("reduced-motion")) ? "intro" : "playing";
  cinemaTime = 0;
  sideShotTime = Infinity;
  $("splash").classList.add("hidden");
  audio?.setScreen("play");
  audio?.resume();
}

/** GC-C1: end the intro (its last frame or any key / tap); the shift clock starts on the next fixed step. */
function endIntro(): void {
  if (game.phase !== "intro") return;
  game.phase = "playing";
  cinemaTime = 0;
  loop.resetAccumulator();
  presenter.reset();
}
let cinemaTime = 0;

function silence(): void {
  Object.assign(keys, NO_KEYS);
  touch.release();
  audio?.suspend();
}

function togglePause(): void {
  if (game.phase === "playing") {
    game.phase = "paused";
    silence();
    $("pause").classList.remove("hidden");
    $<HTMLButtonElement>("resume").focus();
  } else if (game.phase === "paused") {
    game.phase = "playing";
    $("pause").classList.add("hidden");
    audio?.resume();
  }
}

/** The shift is over: freeze the sim, record the best score and show the results screen. */
function endShift(): void {
  if (game.phase === "results") return;
  game.phase = "results";
  cinemaTime = 0;
  silence();
  audio?.setScreen("results");
  const { best, isNew } = recordBest(safeStorage(), BEST_KEY, game.score);
  $("r-title").textContent = shift.reason === "cleared" ? "City cleared" : "Shift over";
  $("r-score").textContent = String(game.score);
  $("r-best").textContent = isNew ? `${best} (new best)` : String(best);
  $("r-deliveries").textContent = `${shift.deliveries} delivered, ${shift.missed} missed`;
  $("r-collected").textContent = `${game.collected} / ${pickups.length}`;
  $("r-streak").textContent = `x${shift.bestStreak}`;
  $("r-time").textContent = formatClock(shift.elapsed);
  $("results").classList.remove("hidden");
  $<HTMLButtonElement>("restart").focus();
  syncQa();
  // Autoplay: hold the results ~3.5 s, then start the next shift (loops forever, never parks on this card)
  if (autoplayOn) setTimeout(() => { if (game.phase === "results" && autoplayOn) restart(); }, AUTOPLAY_RESULTS_MS);
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** A fresh shift: car, pickups, traffic, streak, presenter, camera and clock all back to the start. */
function restart(): void {
  pilot.reset();
  Object.assign(car, createCar());
  pickups.forEach((p) => (p.taken = false));
  traffic.forEach((t, i) => Object.assign(t, trafficStart[i]!));
  game.score = 0;
  game.collected = 0;
  shift = createShift(config.shiftSeconds);
  Object.assign(keys, NO_KEYS);
  Object.assign(camState, snapChase({ x: car.x, z: car.z, y: 0, heading: car.heading, speed: 0, boosting: false, shake: 0 }));
  clearance.reset();
  impactRig.reset();
  wasImpactDrifting = false;
  wasImpactBoosting = false;
  boostKickCooldown = 0;
  driftKickCooldown = 0;
  pitchState.speed = 0;
  pitchState.pitch = 0;
  pitchState.accel = 0;
  pitchState.prevSpeed = 0;
  bank = 0;
  loop.resetAccumulator();
  shiftRuntime?.reset();
  roadSpray?.clear();
  presenter.reset();
  placeDropoff();
  $("results").classList.add("hidden");
  $("pause").classList.add("hidden");
  game.phase = "playing";
  audio?.setScreen("play");
  audio?.resume();
  syncQa();
  updateHud();
}

/* ------------------------------------------------------------------ original QA surface + hooks */

const qaState: Record<string, unknown> = { phase: "splash", boost: 1, drifting: false, boosting: false, speed: 0, heading: 0, shake: 0, score: 0, combo: 0, comboTimer: 0, collected: 0, total: pickups.length };
const player = { position: { x: car.x, y: 0, z: car.z }, userData: { footprint: FOOTPRINT } };
/** Runs every fixed step and on every QA read, so the legacy globals never report stale state. */
function syncQa(): void {
  qaState.phase = game.phase;
  qaState.boost = car.boost;
  qaState.drifting = car.drifting;
  qaState.boosting = car.boosting;
  qaState.speed = car.speed;
  qaState.heading = car.heading;
  qaState.shake = car.shake;
  qaState.score = game.score;
  qaState.combo = car.combo;
  qaState.comboTimer = car.comboTimer;
  qaState.collected = game.collected;
  player.position.x = car.x;
  player.position.z = car.z;
}
const qa = window as unknown as Record<string, unknown>;
qa.__game = { state: qaState, CONFIG: { ...CONFIG, PALETTE: ["#f0a02c", "#3c3d45", "#7a9c56", "#4fb0e0", "#f0cfa2"] }, keys, renderer: { toneMapping: 7, toneMappingExposure: 1.34 } };
qa.__gameEntities = { player, obstacles: [] };
qa.__getGameState = () => qaState;
qa.__dbg = { THREE: { REVISION: "aura3d-port" }, camera: { fov: 56, near: 0.4, far: 2400 }, nearSolids, solids };
qa.__crayonGfx = { postfx: "high", ibl: true, iblIntensity: 0.09 };
qa.__diag = () => ({ solids: solids.length, bots: 0, traffic: traffic.length, pickups: pickups.length, blocks: blocks.length, parks: blocks.filter((b) => b.park).length, placements: buildings.length + (look?.stats.trees ?? 0) });
qa.__tp = (x: number, z: number, heading?: number) => {
  teleport(car, x, z, heading);
  Object.assign(camState, snapChase({ x: car.x, z: car.z, y: 0, heading: car.heading, speed: 0, boosting: false, shake: 0 }));
  presenter.reset();
  impactRig.reset();
  syncQa();
};
qa.__sim = (steps: number, input: Partial<Keys> | undefined, dt?: number) => {
  const held = { ...NO_KEYS, ...(input ?? {}) };
  const step = dt ?? STEP;
  const samples: { t: number; x: number; z: number }[] = [];
  for (let i = 0; i < steps; i++) {
    // the original's replay world: buildings only (the reference capture has no furniture colliders)
    stepCar(car, step, held, buildingSolidsNear(), FOOTPRINT);
    syncQa();
    if (i % 10 === 0) samples.push({ t: +(i * step).toFixed(2), x: +car.x.toFixed(2), z: +car.z.toFixed(2) });
  }
  return samples;
};

function status() {
  syncQa();
  return {
    phase: game.phase, state: stateVector(car), score: game.score, collected: game.collected, total: pickups.length, combo: car.combo, boost: car.boost, speedKmh: kmh(), frames, ready, settled, warm: warmResult,
    look: config.look,
    daylight: shiftRuntime?.state() ?? null,
    brakes: { lit: brakeLit, pitch: pitchState.pitch },
    shift: { timeLeft: shift.timeLeft, elapsed: shift.elapsed, deliveries: shift.deliveries, missed: shift.missed, job: shift.job ? { ...shift.job } : null, drift: shift.drift, bestStreak: shift.bestStreak, over: shift.over, reason: shift.reason },
    touch: touch.enabled,
    bootTimings: { ...bootTimings }
  };
}

const hooks = installQaHooks("drift-and-deliver", {
  // a capture waits for the full warm-up (HDRI and textures); a player may start as soon as the programs settle
  ready: () => settled,
  state: status,
  app: () => app,
  begin,
  nodeCount: () => handles.size,
  routeHealth: () => (app ? createAuraRouteHealthSnapshot(app, { parityIds: ["SG-01", "SG-10", "SH-03", "ST-01", "R-23"] }) : null),
  reset() {
    restart();
    if (config.manual) game.phase = "splash";
  },
  /** Run `n` fixed 1/60 s steps with the given keys (default: held keys), then render once. */
  stepFrames(n: number, input?: Partial<Keys>) {
    if (game.phase === "results") return;
    game.phase = "playing";
    manualInput = input ? { ...NO_KEYS, ...input } : keys;
    loop.advance(n);
    manualInput = null;
    updateHud();
    render(0);
  },
  extras: {
    /** resolves once the programs the current view needs are compiled (call after a teleport before capturing a frame) */
    settle() {
      return (app ? warmPrograms(app, { waitForEnvironment: config.warmEnv, environmentTimeoutMs: config.warmEnvMs, waitForTextures: config.warmTex, textureTimeoutMs: config.warmEnvMs }) : Promise.resolve()).then(() => status());
    },
    /** per-node texture upgrade status: textures upload one material at a time after mount, so an early frame shows untextured ground */
    textures: () => summarizeTextureUpgrade(app?.diagnostics()),
    /** the engine's diagnostics snapshot as plain JSON (evidence and specs) */
    diag: () => JSON.parse(JSON.stringify(app?.diagnostics() ?? null, (_k, v) => (typeof v === "function" ? undefined : v))) as unknown,
    applyInput(input: Partial<Keys>) {
      Object.assign(keys, NO_KEYS, input);
    },
    teleport(x: number, z: number, heading?: number) {
      (qa.__tp as (x: number, z: number, h?: number) => void)(x, z, heading);
      return status();
    },
    headlights(amount?: number) {
      if (amount !== undefined) headlightAmount = Math.max(0, Math.min(1, amount));
      return headlightAmount;
    },
    pickups: () => pickups.map((p) => ({ kind: p.kind, x: p.x, z: p.z, taken: p.taken })),
    counts: () => ({ blocks: blocks.length, buildings: buildings.length, trees: look?.stats.trees ?? 0, traffic: traffic.length, pickups: pickups.length, solids: solids.length, propSolids: propSolidCount }),
    /** traffic pose and speed (for the follow and yield specs) */
    traffic: () => traffic.map((t) => ({ x: t.x, z: t.z, horiz: t.horiz, dir: t.dir, v: t.v, wait: t.wait })),
    /** the audio beds' gain targets (zero while paused or hidden) */
    audioBeds: () => audio?.beds() ?? null,
    /** ElevenLabs samples decoded / failed and the current music bed (null before the first gesture) */
    audioSamples: () => audio?.samples() ?? null,
    /** restart the shift (the results screen's Restart button) */
    restart() {
      restart();
      return status();
    },
    /** end the shift now (probes that need the results screen without driving three minutes) */
    endShift() {
      shift.timeLeft = 0;
      shift.elapsed = shift.length;
      shift.over = true;
      shift.reason = "time";
      endShift();
      return status();
    },
    /** the chase eye the rig wanted and the eye shown after the building clearance, and whether each is inside a building */
    /** occluder fade: instances out of their opaque draw per layer, and the eye the camera was posed at */
    faded: () => ({ layers: occluderFader?.faded() ?? [], eye: [...posedEye] }),
    /** occluder fade: per layer the draw ids, whether each is mounted and how many of its instances are parked */
    fadeDraws: () =>
      (occluderFader?.layers() ?? []).map((l) =>
        [...l.opaqueIds, ...l.ghostIds].map((id) => {
          const h = app?.nodes.get(id) as { instances?: readonly { position?: readonly number[] }[] } | undefined;
          return { id, mounted: Boolean(h), instances: h?.instances?.length ?? -1, parked: h?.instances?.filter((t) => (t.position?.[1] ?? 0) < -100).length ?? -1 };
        })
      ),
    camera: () => ({ wanted: [...camState.eye], shown: [...shownEye], wantedBlocked: cameraBlocked(...camState.eye), shownBlocked: cameraBlocked(...shownEye), factor: clearance.factor }),
    /** GU47 WP-28: named QA crops (normalised, top-left) for E-I's capture; also published on window.__AURA_QA__ */
    crops: () => qaCrops(),
    /** move the car onto the current drop-off (delivery probes) */
    toDropoff() {
      if (!shift.job) return status();
      (qa.__tp as (x: number, z: number, h?: number) => void)(shift.job.x, shift.job.z, car.heading);
      return status();
    }
  }
});

function qaCrops() {
  const aspect = canvas.clientWidth > 0 && canvas.clientHeight > 0 ? canvas.clientWidth / canvas.clientHeight : 16 / 9;
  return shiftCrops({ x: car.x, z: car.z, heading: car.heading }, { eye: shownEye, target: camState.look as [number, number, number], fovDeg: camState.fov, aspect }, shift.job ? { x: shift.job.x, z: shift.job.z } : null);
}
(window as unknown as { __AURA_QA__?: Record<string, unknown> }).__AURA_QA__ = { ...((window as unknown as { __AURA_QA__?: Record<string, unknown> }).__AURA_QA__ ?? {}), get crops() { return qaCrops(); } };

/* ------------------------------------------------------------------ boot */

/** Boot phase timings (ms since the module ran), for the L2 probe and the loading panel. */
const bootT0 = performance.now();
const bootTimings: Record<string, number> = {};
const mark = (phase: string): void => { bootTimings[phase] = Math.round(performance.now() - bootT0); };
let bootPhase = "Building blocks, buildings and traffic";
const loadingStatus = document.getElementById("loading-status");
const progressTimer = setInterval(() => {
  if (renderFailed || !loadingStatus) return;
  loadingStatus.textContent = `${bootPhase} (${Math.round((performance.now() - bootT0) / 1000)} s)`;
}, 1000);

/** A1: shared readiness helper; drives the loading panel's progress bar (`--aura3d-loading`, `aria-valuenow`) through the boot phases. */
const loadingProgress = createLoadingProgress({ element: document.getElementById("loading-bar") ?? undefined });
/** WebGPU by default: it draws 0.98 times the WebGL2 frames here (real GPU, 2026-12-24); WebGL2 is the fallback and ?backend=webgl2 opts out. */
const lab = labAppOptions(readLabFlags(), { backend: "auto", createWorker: labRenderWorker });

async function boot(): Promise<void> {
  mark("module");
  if (config.ies) iesProfile = (await import("./headlightProfile")).headlightProfile();
  const gradingLut = shiftLook ? createShiftGradingLut() : null;
  // the engine owns the canvas size: CSS and backing store follow window resizes and phone rotation (lesson R1)
  app = createAuraApp(canvas, {
    autoStart: false,
    resize: true,
    pixelRatio: Math.min(devicePixelRatio || 1, config.quality === "low" ? 1 : mobileHandset || isCoarseMobile() ? 1.25 : 1.5),
    renderer: { mode: "production", qualityProfile: "production", fallback: "safe-basic", ...(config.ies ? { photometricProfiles: true } : {}), ...lab.renderer },
    output: {
      toneMapping: config.tm as "agx",
      exposure: config.exposure,
      dither: true,
      ...(gradingLut ? { lut: { texture: gradingLut.texture, size: gradingLut.size, intensity: 0.42 } } : {}),
      ...lab.output
    },
    ...(lab.worker ? { worker: lab.worker } : {}),
    scene: buildScene()
  });
  // The host can dispose the renderer while the game still owns a queued tick.
  app.onRenderTermination?.(({ state }) => {
    if (state !== "disposed") return;
    disposed = true;
    ready = false;
    settled = false;
    stopTick();
    clearInterval(progressTimer);
    handles.clear();
    shiftRuntime = null;
    speedStreaks = null;
    motionComfort?.dispose();
    motionComfort = null;
    roadSpray = null;
    hooks.uninstall();
    silence();
  });
  loadingProgress.set(0.2);
  bootPhase = "Uploading the city to the GPU";
  await app.ready();
  if (disposed) return;
  mark("appReady");
  loadingProgress.set(0.6);
  bootPhase = "Compiling shaders";
  // a draw whose program is still compiling is skipped: settle the Tier-0 programs so the first frame is crisp.
  // Start unlocks once Tier-0 programs settle; Tier-1 traffic/walkers/landmarks, SDF text & HDRI stream cleanly after Frame 1.
  const deferTier1 = !config.manual;
  if (config.warm) {
    if (deferTier1) {
      const t0 = performance.now();
      await app.precompile?.();
      app.step(STEP);
      warmResult = { passes: 1, frames: 1, settleFrames: 0, settled: true, environmentFrames: 0, environmentReady: true, textureFrames: 0, texturesReady: true, durationMs: performance.now() - t0 };
    } else {
      warmResult = await warmPrograms(app, { waitForEnvironment: false, waitForTextures: false });
    }
  }
  if (disposed) return;
  if (!deferTier1 && config.warm && config.models && config.idol) {
    await warmWalkerPalettes(node, car, app, () => disposed);
    if (disposed) return;
  }
  if (!deferTier1 && config.warm && introWanted(shiftLook, config.manual, config.autostart, document.body.classList.contains("reduced-motion"))) {
    const renderer = app;
    const camera = renderer.camera!;
    const pose = camera.presented();
    if (config.models && config.idol) placeWalkers(node, car.x, car.z, walkerClock, walkerClips);
    warmIntroViews(car, { position: [...pose.position], target: [...pose.target], fov: pose.fov },
      view => camera.setPose(view, { cut: true }), () => renderer.step(STEP));
  }
  mark("programsSettled");
  clearInterval(progressTimer);
  if (look.shift) shiftRuntime = createShiftRuntime(app, look, look.furniture.lamps, skid, { reducedMotion: () => document.body.classList.contains("reduced-motion"), reducedFlash: () => config.reducedFlash || document.body.classList.contains("reduced-motion"), ...(config.at !== undefined ? { at: config.at } : {}), ...(config.ies ? { iesHeadlight: true } : {}) });
  speedStreaks = installSpeedStreaks(app, config.quality === "low" || mobileHandset || isCoarseMobile());
  motionComfort = new MotionComfort(app);
  ready = true;
  blackWatch = createBlackFrameWatch(canvas, { enabled: config.heal, storageKey: HEAL_STORAGE_KEY, ...(config.healFrames ? { fastFrames: config.healFrames } : {}) });
  const start = $<HTMLButtonElement>("start");
  start.disabled = false;
  syncQa();
  placeDropoff();
  render(0);
  updateHud();
  loadingProgress.done();
  $("loading").classList.add("hidden");
  start.focus();
  if (config.autostart) begin();
  // Tier-1 progressive background stream: traffic fleet, sidewalk walkers, pedestrians, distant landmarks, towers, SDF text & HDRI IBL
  if (deferTier1) {
    const allBatches: readonly (readonly unknown[])[] = [
      ...look.tier1Batches,
      ...deferredWalkerBatches,
      ...(deferredTextBatch.length ? [deferredTextBatch] : [])
    ];
    const walkerStartIndex = look.tier1Batches.length;
    const walkerEndIndex = walkerStartIndex + deferredWalkerBatches.length;
    const addNode = app.nodes.add?.bind(app.nodes);
    const envUpgrade = look.deferredEnv;
    void (async () => {
      const yieldBatch = () => new Promise<void>((resolve) => {
        let done = false;
        const finish = () => { if (!done) { done = true; resolve(); } };
        const t = setTimeout(finish, 120);
        requestAnimationFrame(() => setTimeout(() => { clearTimeout(t); finish(); }, 40));
      });
      await yieldBatch();
      if (addNode && allBatches.length > 0) {
        for (let bi = 0; bi < allBatches.length; bi++) {
          if (disposed) return;
          for (const n of allBatches[bi]!) {
            if (disposed) return;
            try { addNode(n as never); } catch { /* node optional */ }
          }
          // Reset walker clips once walkers mount so each newly-added slot starts its walk/idle clip immediately
          if (bi >= walkerStartIndex && bi < walkerEndIndex) walkerClips.fill(null);
          if (bi + 1 < allBatches.length) await yieldBatch();
        }
      }
      if (!disposed && envUpgrade) {
        await yieldBatch();
        if (!disposed) {
          try {
            app?.lighting?.setEnvironment?.(envUpgrade.texture, { intensity: envUpgrade.intensity, rotationDeg: envUpgrade.rotationDeg, background: false, crossfadeSeconds: 0.4 });
          } catch { /* optional */ }
        }
      }
      if (!disposed) {
        mark("fullySettled");
        settled = true;
      }
    })();
    return;
  }
  const envStatus = $("env-status");
  if (config.warm && (config.warmEnv || config.warmTex)) {
    envStatus.classList.remove("hidden");
    const full = await warmPrograms(app, { waitForEnvironment: config.warmEnv, environmentTimeoutMs: config.warmEnvMs, waitForTextures: config.warmTex, textureTimeoutMs: config.warmEnvMs });
    if (disposed) return;
    warmResult = { ...full, durationMs: (warmResult?.durationMs ?? 0) + full.durationMs };
  }
  envStatus.classList.add("hidden");
  mark("fullySettled");
  settled = true;
}

const loop = createFixedStepLoop({
  stepSeconds: STEP,
  maxFrameSeconds: 1 / 24,
  maxCatchUpSteps: 7,
  manual: config.manual,
  isActive: () => ready && game.phase === "playing",
  step() {
    if (manualInput) {
      simulateStep(manualInput);
      followCamera(1);
    } else simulate(1, autoplayOn ? pilot.step(car, pilotWorld, STEP) : keys);
    presenter.afterStep();
  }
});

let lastTick = performance.now();
let rafId = 0;
const isDocumentHidden = (): boolean =>
  document.visibilityState === "hidden" || Boolean(document.hidden);

function scheduleTick(): void {
  if (disposed || rafId !== 0 || isDocumentHidden()) return;
  rafId = requestAnimationFrame(tick);
}

function stopTick(): void {
  if (rafId !== 0) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
}

function tick(now: number): void {
  rafId = 0;
  if (disposed || isDocumentHidden()) return;
  scheduleTick();
  const dt = Math.min(1 / 24, Math.max(0.001, (now - lastTick) / 1000));
  lastTick = now;
  loop.tick(now);
  if (!ready) return;
  renderTime += dt;
  audio?.update(game.phase === "playing" ? car : { speed: 0, drifting: false, boosting: false, boost: car.boost }, game.phase === "playing" && keys.w, dt);
  hudTimer += dt;
  if (hudTimer >= 0.05) {
    updateHud();
    hudTimer = 0;
  }
  render(config.manual ? 0 : dt, loop.accumulator / STEP);
}

$("start").addEventListener("click", begin);
// GC-C1: a tap or click skips the intro in one frame
addEventListener("pointerdown", () => endIntro());
$("resume").addEventListener("click", togglePause);
$("restart").addEventListener("click", restart);
addEventListener("blur", () => {
  if (config.manual || autoplayOn) return;
  if (game.phase === "playing") togglePause();
  else audio?.suspend();
});
// Pause rAF and silence WebAudio immediately while the document is hidden; resume cleanly when visible.
document.addEventListener("visibilitychange", () => {
  if (disposed) return;
  if (isDocumentHidden()) {
    stopTick();
    if (!config.manual) {
      if (game.phase === "playing" && !autoplayOn) togglePause();
      else audio?.suspend();
    }
    return;
  }
  lastTick = performance.now();
  scheduleTick();
});
scheduleTick();

function reportError(error: unknown): void {
  const base = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  const code = (error as { code?: unknown })?.code;
  const details = (error as { details?: unknown })?.details;
  const message = `${base}${typeof code === "string" ? ` [${code}]` : ""}${details ? ` ${JSON.stringify(details).slice(0, 6000)}` : ""}`;
  hooks.reportError(message);
  clearInterval(progressTimer);
  $("loading-status").textContent = `The city could not load: ${message.slice(0, 300)}`;
  $("loading").classList.remove("hidden");
  console.error(error);
}

boot().catch(error => { if (!disposed) reportError(error); });
